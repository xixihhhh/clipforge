import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { apiError, errText } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { aiTasks } from "@/lib/db/schema";
import { openRouterSlug } from "@/lib/openrouter-models";
import { ProviderError } from "@/lib/providers/base";
import { OpenAIMediaProvider } from "@/lib/providers/openai-media-base";
import type { OpenRouterProvider } from "@/lib/providers/openrouter";
import type { ImageOptions, MediaType, TaskStatus, VideoOptions } from "@/lib/providers/types";
import { writableShot } from "@/lib/shot-ownership";
import type { GenerationControlSummary } from "@/lib/video-repair-plan";

type MediaProvider = OpenRouterProvider | OpenAIMediaProvider;
type Row = typeof aiTasks.$inferSelect;
interface RequestBody {
  dryRun?: boolean; projectId?: string; scriptId?: string; shotId?: number;
  spendCapUsd?: number; budgetCapUsd?: number; confirmedPreviewKey?: string;
  requestId?: string; acknowledgeUnknownPrice?: boolean;
}

export async function checkMediaSpend(req: NextRequest, provider: MediaProvider, type: MediaType,
  body: RequestBody, options: VideoOptions | ImageOptions) {
  if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") return apiError(req, "预览选项无效", "Invalid preview option");
  const caps = [body.spendCapUsd, body.budgetCapUsd, "maxCostUsd" in options ? options.maxCostUsd : undefined]
    .filter((v): v is number => v !== undefined);
  if (caps.some(v => !Number.isFinite(v) || v < 0)) return apiError(req, "单次预算无效", "Invalid spending cap");
  const cap = Math.min(...caps.filter(v => v > 0));
  // Declarative providers validate locally before reserving a new order, even without a cap.
  if (!(provider instanceof OpenAIMediaProvider) && body.dryRun === undefined && !body.confirmedPreviewKey && !body.requestId && !Number.isFinite(cap)) return;
  const requestId = body.dryRun === true ? randomUUID() : body.requestId;
  if (requestId !== undefined && !/^[0-9a-f-]{36}$/i.test(requestId)) return apiError(req, "确认编号无效", "Invalid confirmation");
  const preview = await provider.preview(type, options, [requestId, body.projectId, body.scriptId, body.shotId, cap]);
  if (body.dryRun === true) return NextResponse.json({ ...preview, requestId });
  const confirmed = requestId && body.confirmedPreviewKey === preview.previewKey;
  if ((requestId || body.confirmedPreviewKey) && !confirmed) {
    return apiError(req, "参数或报价已变化，请重新确认", "Request or quote changed. Preview again.", 409);
  }
  if (Number.isFinite(cap) && (preview.estimatedUsd == null ? !confirmed || body.acknowledgeUnknownPrice !== true : preview.estimatedUsd > cap)) {
    return apiError(req, "无法确认费用在上限内，未提交。请核价后再试。", "Cannot confirm this is within your cap. Check the price first.", 402);
  }
}

const pending = (row: Row) => and(eq(aiTasks.id, row.id), inArray(aiTasks.status, ["submitted", "processing", "unknown"]));

function unresolved(req: NextRequest, row: Row, e: unknown) {
  const rejected = e instanceof ProviderError && (e.code === "TASK_FAILED" ||
    (!row.taskId && [400, 401, 402, 403, 404, 422, 429].includes(e.statusCode ?? 0)));
  const error = rejected ? e.message : errText(req,
    "请在素材页查询原任务。若未收到编号，请先到原平台核对，勿重复提交。",
    "Resume in Assets. If the ID is missing, check your provider history. Do not resubmit.");
  getDb().update(aiTasks).set({ status: rejected ? "failed" : "unknown", error, updatedAt: new Date(),
    ...(rejected && { submissionKey: null, awaitingAsset: false }) }).where(pending(row)).run();
  return NextResponse.json({ error, taskId: row.taskId, modelId: row.model, rowId: row.id, recoverable: !rejected },
    { status: rejected ? e.statusCode ?? 422 : 504 });
}

function report(row: Row, state: TaskStatus, details?: { duration: number; hasAudio: boolean; processingTime: number }) {
  const urls = state.result && "videoUrls" in state.result ? state.result.videoUrls : undefined;
  const completed = state.status === "completed";
  if (completed && !urls?.length) throw new Error("Missing video");
  const failed = state.status === "failed" || state.status === "cancelled";
  getDb().update(aiTasks).set({
    status: completed ? "completed" : failed ? "failed" : "processing",
    error: state.error ?? null, updatedAt: new Date(), ...(urls && { resultUrls: urls }),
    ...(failed && { awaitingAsset: false }), ...((failed || completed) && { submissionKey: null }),
  }).where(pending(row)).run();
  return NextResponse.json({ rowId: row.id, taskId: row.taskId, modelId: row.model, recoveryRecorded: true,
    status: state.status, videoUrls: urls, error: state.error, ...details });
}

export async function submitMediaVideo(req: NextRequest, provider: MediaProvider, body: RequestBody,
  owner: string | null, input: VideoOptions, controlPlan?: GenerationControlSummary | null) {
  const check = await checkMediaSpend(req, provider, "video", body, input);
  if (check) return check;
  const { projectId, shotId } = body;
  const id = body.requestId ?? randomUUID();
  const db = getDb();
  // Reserve before dispatch. A lost POST acknowledgement must survive restart too.
  const submissionKey = createHash("sha256").update(JSON.stringify([provider.name, projectId, owner, shotId,
    shotId == null ? [input.modelId, input.prompt] : null])).digest("hex");
  const row = db.transaction(tx => {
    if (projectId && owner && shotId != null) writableShot(projectId, owner, shotId, tx);
    return tx.insert(aiTasks).values({
      id, projectId, shotId, scriptId: owner, provider: provider.name, model: provider.name === "openrouter" ? openRouterSlug(input.modelId) : input.modelId.trim(),
      prompt: input.prompt, mode: input.mode, controlPlan, submissionKey, awaitingAsset: !!owner && shotId != null,
      status: "unknown", taskId: "", error: `请先查找 ${provider.displayName} 原任务，不要重复提交`,
    }).onConflictDoNothing().returning().get();
  }, { behavior: "immediate" });
  if (!row) {
    const prior = db.select().from(aiTasks).where(and(eq(aiTasks.provider, provider.name),
      or(eq(aiTasks.id, id), eq(aiTasks.submissionKey, submissionKey)))).get();
    return NextResponse.json({ error: errText(req, "已有任务，请查询原任务", "Resume the existing job"),
      taskId: prior?.taskId, rowId: prior?.id, recoverable: true }, { status: 409 });
  }
  try {
    const start = Date.now();
    const receipt = await provider.submitVideoTask(provider instanceof OpenAIMediaProvider ? { ...input, idempotencyKey: id } : input);
    row.taskId = receipt.taskId;
    const bound = db.update(aiTasks).set({ taskId: receipt.taskId, model: receipt.modelId, status: "submitted",
      updatedAt: new Date(), error: null }).where(and(eq(aiTasks.id, id), eq(aiTasks.taskId, ""))).returning().get();
    if (!bound) throw new Error("Order changed");
    // No status request can run until the provider ID has committed to ai_tasks.
    const state = await provider.waitForTask(receipt.taskId);
    const spec = provider instanceof OpenAIMediaProvider ? provider.videoSpec(receipt.modelId) : undefined;
    return report(bound, state, spec ? {
      duration: input.duration ?? spec.defaultSeconds,
      hasAudio: spec.audioMode === "always" || !!input.audioEnabled,
      processingTime: Date.now() - start,
    } : undefined);
  } catch (e) {
    return unresolved(req, row, e);
  }
}

export async function recoverMediaVideo(req: NextRequest, provider: MediaProvider,
  body: { taskId: string; wait?: boolean; projectId?: string; rowId?: string }) {
  const db = getDb();
  const { taskId, rowId, projectId } = body;
  const row = db.select().from(aiTasks).where(and(eq(aiTasks.provider, provider.name),
    rowId ? eq(aiTasks.id, rowId) : eq(aiTasks.taskId, taskId))).get();
  const mismatch = () => apiError(req, "请核对原项目和任务编号", "Check your project and job ID", 409);
  if (!row || row.purpose || (projectId && row.projectId !== projectId) || (row.taskId && row.taskId !== taskId) ||
      (!row.taskId && (row.status !== "unknown" || (row.projectId && row.projectId !== projectId)))) return mismatch();
  try {
    let state = await provider.getTaskStatus(taskId);
    if (!row.taskId) {
      // Only a user-supplied ID verified with a read may fill a missing acknowledgement.
      if (state.extra?.model && state.extra.model !== row.model) return mismatch();
      const bound = db.transaction(tx => {
        if (tx.select().from(aiTasks).where(and(eq(aiTasks.provider, provider.name), eq(aiTasks.taskId, taskId))).get()) return;
        return tx.update(aiTasks).set({ taskId, updatedAt: new Date() }).where(and(eq(aiTasks.id, row.id),
          eq(aiTasks.taskId, ""), eq(aiTasks.status, "unknown"))).returning().get();
      }, { behavior: "immediate" });
      if (!bound) return mismatch();
      row.taskId = taskId;
    }
    if (body.wait && (state.status === "pending" || state.status === "processing")) state = await provider.waitForTask(taskId);
    return report(row, state);
  } catch (e) {
    return unresolved(req, row, e);
  }
}
