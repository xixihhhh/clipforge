import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { apiError, errText } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { aiTasks, type GatewayOrder } from "@/lib/db/schema";
import { ProviderError } from "@/lib/providers/base";
import { muxGateInput, MuxGateProvider } from "@/lib/providers/muxgate";
import type { TaskStatus, VideoOptions } from "@/lib/providers/types";
import type { GenerationControlSummary } from "@/lib/video-repair-plan";
import { writableShot } from "@/lib/shot-ownership";

type Row = typeof aiTasks.$inferSelect;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const active = (row: Row) => and(eq(aiTasks.id, row.id), inArray(aiTasks.status, ["unknown", "submitted", "processing"]));
const unknownOrderMessage = "订单状态待核实。请查询原订单，未收到编号时请先在网关查单，勿重复提交。";

function unresolved(req: NextRequest, row: Row, error: unknown, taskId = row.taskId) {
  const rejected = error instanceof ProviderError && (error.code === "TASK_FAILED" || (!taskId && (
    ["BAD_PARAMETER", "NOT_SUPPORTED", "BAD_REFERENCE"].includes(error.code) ||
    [400, 401, 402, 403, 404, 405, 422, 429].includes(error.statusCode ?? 0))));
  const message = rejected ? error.message : errText(req, unknownOrderMessage, "Check the original order on MuxGate. Do not submit again.");
  getDb().update(aiTasks).set({
    status: rejected ? "failed" : "unknown", error: message, updatedAt: new Date(),
    ...(rejected && { submissionKey: null, awaitingAsset: false }),
  }).where(active(row)).run();
  return NextResponse.json({ error: message, rowId: row.id, taskId, jobId: taskId, recoverable: !rejected },
    { status: rejected ? 422 : 504 });
}

function reportStatus(row: Row | undefined, state: TaskStatus) {
  const finished = state.status === "completed";
  const failed = state.status === "failed" || state.status === "cancelled";
  const extra = state.extra;
  const simulated = !!row?.gatewayOrder?.simulated || extra?.simulated !== false;
  const urls = state.result && "videoUrls" in state.result ? state.result.videoUrls : undefined;
  if (finished && !urls?.length) throw new Error("Missing video");
  const order = row?.gatewayOrder;
  if (row && order) getDb().update(aiTasks).set({
    status: finished ? "completed" : failed ? "failed" : "processing",
    updatedAt: new Date(), error: failed ? "网关已结束本次生成" : null,
    ...(finished || failed ? { submissionKey: null } : {}),
    ...(failed || simulated ? { awaitingAsset: false } : {}),
    ...(urls && !simulated && { resultUrls: urls }),
    gatewayOrder: {
      ...order, simulated,
      ...(typeof extra?.mode === "string" && { mode: extra.mode }),
      ...(typeof extra?.estimatedUsd === "number" && { estimatedUsd: extra.estimatedUsd }),
      ...(typeof extra?.costUsd === "number" && { costUsd: extra.costUsd }),
    },
  }).where(active(row)).run();
  return NextResponse.json({
    status: finished && simulated ? "simulated" : state.status,
    rowId: row?.id, taskId: state.taskId, jobId: state.taskId, modelId: row?.model ?? extra?.model,
    recoveryRecorded: !!row, mode: extra?.mode, simulated,
    ...(urls && (simulated ? { previewUrls: urls } : { videoUrls: urls })),
    ...(failed && { error: "网关已结束本次生成" }),
    estimatedUsd: extra?.estimatedUsd, costUsd: extra?.costUsd,
  });
}

interface GatewayRequest {
  dryRun?: boolean; requestId?: string; confirmedPreviewKey?: string; projectId?: string;
  shotId?: number; spendCapUsd?: number; budgetCapUsd?: number;
}

export async function submitGatewayVideo(req: NextRequest, provider: MuxGateProvider, body: GatewayRequest,
  owner: string | null, input: VideoOptions, controlPlan?: GenerationControlSummary | null) {
  const { projectId, shotId } = body;
  const caps = [body.spendCapUsd, body.budgetCapUsd, input.maxCostUsd].filter((cap): cap is number => cap !== undefined);
  if (caps.some(cap => !Number.isFinite(cap) || cap < 0)) return apiError(req, "单次预算无效", "Invalid spending cap");
  const limits = caps.filter(cap => cap > 0);
  const maxCostUsd = limits.length ? Math.min(...limits) : undefined;
  const options = { ...input, maxCostUsd };
  const requestId = body.dryRun === true ? randomUUID() : body.requestId;
  if (!requestId || !/^[0-9a-f-]{36}$/i.test(requestId)) {
    return apiError(req, "请先预览并确认本次费用", "Preview and confirm this request first", 409);
  }

  let order: GatewayOrder;
  try {
    const payload = muxGateInput(options, provider.compatible);
    const [mode, models] = await Promise.all([provider.inspectMode(), provider.listModels("video")]);
    const model = models.find(m => m.id === options.modelId);
    if (!model || !model.modes.includes(options.mode)) {
      return apiError(req, "网关未配置此模型或当前输入方式，请更换模型", "This model or input mode is not configured on the gateway");
    }
    const duration = options.duration ?? 5;
    const size = "size" in payload ? payload.size : payload.resolution + " " + payload.aspect_ratio;
    const resolution = "resolution" in payload ? payload.resolution : Math.min(...size.split("x").map(Number)) + "p";
    const unit = model.extra?.perSecond;
    const rates = model.extra?.rates as Record<string, number> | undefined;
    const multiplier = rates?.[resolution] ?? (resolution === "720p" ? 1 : undefined);
    const estimatedUsd = typeof unit === "number" && multiplier && Number.isFinite(unit * multiplier)
      ? Math.round(unit * duration * multiplier * 1e6) / 1e6 : undefined;
    const previewKey = hash([requestId, projectId, owner, shotId, provider.endpoint, payload, mode, estimatedUsd]);
    order = { endpoint: provider.endpoint, previewKey, mode, duration, size, maxCostUsd,
      references: Number(!!options.firstFrameUrl), estimatedUsd, simulated: mode !== "live" };
  } catch (err) {
    return apiError(req, err instanceof ProviderError ? err.message : "请检查网关地址、允许列表和密钥",
      "Check the MuxGate address, access, model and input format.", 400);
  }
  if (body.dryRun === true) return NextResponse.json({ ...order, model: input.modelId, dryRun: true, requestId });
  if (body.confirmedPreviewKey !== order.previewKey) return apiError(req, "参数或报价已变化，请重新确认", "Request or quote changed. Preview again.", 409);
  if (maxCostUsd && order.estimatedUsd !== undefined && order.estimatedUsd > maxCostUsd) {
    return apiError(req, "预估费用超过单次上限，未提交", "Estimate exceeds your spending cap. Nothing submitted.", 402);
  }

  const db = getDb();
  // Primary key protects retries of the same confirmation even after success. The unique
  // active key also prevents a second tab with a fresh preview from reordering this shot.
  const submissionKey = hash(["muxgate", projectId, owner, shotId, shotId == null ? [input.modelId, input.prompt] : null]);
  const row = db.transaction(tx => {
    if (owner && projectId && shotId != null) writableShot(projectId, owner, shotId, tx);
    return tx.insert(aiTasks).values({
      id: requestId, projectId, scriptId: owner, shotId, provider: provider.name, model: input.modelId,
      mode: input.mode, prompt: input.prompt, controlPlan, awaitingAsset: !!owner && shotId != null,
      taskId: "", status: "unknown", submissionKey, gatewayOrder: order, error: unknownOrderMessage,
    }).onConflictDoNothing().returning().get();
  }, { behavior: "immediate" });
  if (!row) {
    const prior = db.select().from(aiTasks).where(and(eq(aiTasks.provider, provider.name),
      or(eq(aiTasks.id, requestId), eq(aiTasks.submissionKey, submissionKey)))).get();
    return NextResponse.json({ error: errText(req, "已有订单，请查询原订单", "An order exists. Check the original job."),
      rowId: prior?.id, taskId: prior?.taskId, jobId: prior?.taskId, recoverable: true }, { status: 409 });
  }

  try {
    const receipt = await provider.submitVideoTask({ ...options, idempotencyKey: row.id });
    row.taskId = receipt.taskId;
    row.model = receipt.modelId;
    row.gatewayOrder = { ...order, simulated: order.simulated || (!!receipt.mode && receipt.mode !== "live") };
    const bound = db.update(aiTasks).set({ taskId: row.taskId, model: row.model, status: "submitted",
      gatewayOrder: row.gatewayOrder, updatedAt: new Date(), error: null })
      .where(and(eq(aiTasks.id, row.id), eq(aiTasks.taskId, ""))).returning().get();
    if (!bound) throw new Error("Order changed during submission");
    return reportStatus(bound, await provider.waitForTask(row.taskId, { interval: 5000 }));
  } catch (err) {
    return unresolved(req, row, err);
  }
}

export async function recoverGatewayVideo(req: NextRequest, provider: MuxGateProvider,
  body: { taskId: string; wait?: boolean; projectId?: string; rowId?: string }) {
  const { taskId, rowId } = body;
  if (typeof taskId !== "string" || !taskId.trim()) return apiError(req, "请填写网关订单号", "Enter a gateway job ID");
  const db = getDb();
  let row = db.select().from(aiTasks).where(and(eq(aiTasks.provider, provider.name),
    rowId ? eq(aiTasks.id, rowId) : eq(aiTasks.taskId, taskId))).get();
  const mismatch = () => apiError(req, "请核对原项目、网关和订单号", "Check the original project, gateway and job ID", 409);
  if ((rowId && !row) || (row && (row.gatewayOrder?.endpoint !== provider.endpoint ||
    (body.projectId && row.projectId !== body.projectId) || (row.taskId && row.taskId !== taskId)))) return mismatch();
  try {
    // A lost acknowledgement has no remote handle. Verify the operator-supplied ID
    // with a read first, then bind it exactly once. This path never calls creation.
    if (row && !row.taskId && !(await provider.verifyOrder(taskId, row.id))) return mismatch();
    let state = await provider.getTaskStatus(taskId);
    if (row && state.extra?.idempotencyKey && row.id !== state.extra.idempotencyKey) return mismatch();
    if (row && !row.taskId) {
      if (row.status !== "unknown" || (row.projectId && row.projectId !== body.projectId)) return mismatch();
      const target = row;
      const bound = db.transaction(tx => {
        const taken = tx.select().from(aiTasks).where(and(eq(aiTasks.provider, provider.name), eq(aiTasks.taskId, taskId))).get();
        if (taken) return undefined;
        return tx.update(aiTasks).set({ taskId, updatedAt: new Date() }).where(
          and(eq(aiTasks.id, target.id), eq(aiTasks.taskId, ""), eq(aiTasks.status, "unknown"))).returning().get();
      }, { behavior: "immediate" });
      if (!bound) return mismatch();
      row = bound;
    }
    if (body.wait && ["pending", "processing"].includes(state.status)) {
      state = await provider.waitForTask(taskId, { interval: 5000 });
    }
    return reportStatus(row, state);
  } catch (err) {
    if (row && row.taskId) return unresolved(req, row, err);
    return apiError(req, "暂时未查到订单，请检查订单号，勿重复提交", "Could not look up this job. Do not submit again.", 502);
  }
}
