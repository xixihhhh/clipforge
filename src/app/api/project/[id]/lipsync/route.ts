import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { projects, scripts as scriptsTable } from "@/lib/db/schema";
import { apiError, errText } from "@/lib/api-error";
import { ProviderError } from "@/lib/providers/base";
import {
  LIPSYNC_PROVIDERS,
  buildLipSyncPlan,
  getLipSyncTaskStatus,
  submitLipSyncTask,
  waitForLipSyncTask,
  type LipSyncMode,
  type LipSyncProvider,
  type LipSyncResolution,
} from "@/lib/providers/lipsync";

const SAFE_ID = /^[a-zA-Z0-9\-]+$/;
const VALID_MODES = new Set<LipSyncMode>(["photo_to_talking", "video_redub_lipsync"]);
const VALID_PROVIDERS = new Set<LipSyncProvider>(LIPSYNC_PROVIDERS);
const VALID_RESOLUTIONS = new Set<LipSyncResolution>(["480p", "720p", "1080p"]);

const CLIENT_ERROR_CODES = new Set([
  "INVALID_PROVIDER",
  "UNKNOWN_MODEL",
  "UNSUPPORTED_MODE",
  "MISSING_AUDIO",
  "MISSING_IMAGE",
  "MISSING_VIDEO",
  "MISSING_API_KEY",
  "MISSING_BASE_URL",
  "INVALID_BASE_URL",
  "INVALID_PROTOCOL",
  "HOST_BLOCKED",
  "HOST_NOT_ALLOWED",
  "SPEND_CAP_EXCEEDED",
]);

/**
 * POST /api/project/[id]/lipsync — Unified digital-human lip-sync & multilingual re-sync endpoint.
 *
 * Supports:
 * - `dryRun: true`: zero-cost plan, model resolution, cost estimate & spend-cap check (no API key needed).
 * - Real two-stage submission (`submitLipSyncTask`) with mandatory spend-cap enforcement & SSRF host validation.
 * - Optional `wait: true` to poll until completion, or `action: "status"` with `taskId` for stage-2 polling.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id || !SAFE_ID.test(id)) {
    return apiError(req, "无效的项目ID", "Invalid project ID");
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return apiError(req, "请求体必须是合法 JSON", "Request body must be valid JSON");
  }

  const db = getDb();
  const [project] = await db.select().from(projects).where(eq(projects.id, id));
  if (!project) {
    return apiError(req, "项目不存在", "Project not found", 404);
  }

  const provider = (typeof body.provider === "string" ? body.provider.trim() : "") as LipSyncProvider;
  if (!VALID_PROVIDERS.has(provider)) {
    return apiError(
      req,
      `不支持的口型同步平台，请从 ${LIPSYNC_PROVIDERS.join(" / ")} 中选择`,
      `Unsupported lip-sync provider; choose from ${LIPSYNC_PROVIDERS.join(" / ")}`
    );
  }

  const runtimeConfig = {
    apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
    baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined,
    allowLan: typeof body.allowLan === "boolean" ? body.allowLan : undefined,
    allowRemoteHost: typeof body.allowRemoteHost === "boolean" ? body.allowRemoteHost : undefined,
  };

  // Stage-2 status polling via POST body (keeps API keys out of query strings)
  if (body.action === "status" && typeof body.taskId === "string" && body.taskId.trim()) {
    try {
      const status = await getLipSyncTaskStatus(
        {
          taskId: body.taskId.trim(),
          provider,
          model: typeof body.model === "string" ? body.model : "",
          statusUrl: typeof body.statusUrl === "string" ? body.statusUrl : undefined,
          responseUrl: typeof body.responseUrl === "string" ? body.responseUrl : undefined,
        },
        runtimeConfig
      );
      return NextResponse.json({ projectId: id, ...status });
    } catch (error) {
      return handleLipSyncError(req, error);
    }
  }

  const mode = (typeof body.mode === "string" ? body.mode.trim() : "") as LipSyncMode;
  if (!VALID_MODES.has(mode)) {
    return apiError(
      req,
      "mode 必须是 photo_to_talking 或 video_redub_lipsync",
      "mode must be photo_to_talking or video_redub_lipsync"
    );
  }

  const resolution: LipSyncResolution =
    typeof body.resolution === "string" && VALID_RESOLUTIONS.has(body.resolution as LipSyncResolution)
      ? (body.resolution as LipSyncResolution)
      : "720p";

  // Infer durationSec from selected script if caller did not supply an explicit duration
  let durationSec = Number(body.durationSec);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    const projectScripts = await db.select().from(scriptsTable).where(eq(scriptsTable.projectId, id));
    const selected = projectScripts.find((s) => s.selected) ?? projectScripts[projectScripts.length - 1];
    durationSec = selected?.totalDuration && selected.totalDuration > 0 ? selected.totalDuration : 30;
  }

  const rawSpendCap = Number(body.spendCapUsd);
  const spendCapUsd = Number.isFinite(rawSpendCap) && rawSpendCap > 0 ? rawSpendCap : 0;
  const acknowledgeOverCap = body.acknowledgeOverCap === true;
  const dryRun = body.dryRun === true;

  const requestPayload = {
    mode,
    provider,
    model: typeof body.model === "string" ? body.model.trim() || undefined : undefined,
    imageUrl: typeof body.imageUrl === "string" ? body.imageUrl.trim() || undefined : undefined,
    videoUrl: typeof body.videoUrl === "string" ? body.videoUrl.trim() || undefined : undefined,
    audioUrl: typeof body.audioUrl === "string" ? body.audioUrl.trim() : "",
    durationSec,
    resolution,
    fps: typeof body.fps === "number" && Number.isFinite(body.fps) ? body.fps : undefined,
    prompt: typeof body.prompt === "string" ? body.prompt : undefined,
    negativePrompt: typeof body.negativePrompt === "string" ? body.negativePrompt : undefined,
    syncMode:
      typeof body.syncMode === "string"
        ? (body.syncMode as "cut_off" | "loop" | "bounce" | "silence" | "remap")
        : undefined,
    seed: typeof body.seed === "number" && Number.isFinite(body.seed) ? body.seed : undefined,
    audioScale:
      typeof body.audioScale === "number" && Number.isFinite(body.audioScale)
        ? body.audioScale
        : undefined,
    spendCapUsd,
    acknowledgeOverCap,
  };

  let plan;
  try {
    plan = buildLipSyncPlan(requestPayload, {
      recommendedEndpoint: `/api/project/${id}/lipsync`,
    });
  } catch (error) {
    return handleLipSyncError(req, error);
  }

  if (dryRun) {
    return NextResponse.json({
      projectId: id,
      ...plan,
      inputs: {
        hasImageUrl: Boolean(requestPayload.imageUrl),
        hasVideoUrl: Boolean(requestPayload.videoUrl),
        hasAudioUrl: Boolean(requestPayload.audioUrl),
      },
    });
  }

  if (!plan.spendCap.allowed) {
    return NextResponse.json(
      {
        code: "SPEND_CAP_EXCEEDED",
        error: errText(
          req,
          `预估口型同步费用最高 $${plan.estimate.maxUsd.toFixed(2)}，超过单次上限 $${spendCapUsd.toFixed(2)}。请确认超额放行（acknowledgeOverCap: true）或切换 $0 本地模型（comfyui/wangp）。`,
          plan.spendCap.reason || "Estimated lip-sync spend exceeds per-run cap"
        ),
        estimate: plan.estimate,
        spendCap: plan.spendCap,
      },
      { status: 400 }
    );
  }

  try {
    const handle = await submitLipSyncTask(requestPayload, runtimeConfig);
    if (body.wait === true) {
      const done = await waitForLipSyncTask(handle, runtimeConfig);
      return NextResponse.json({
        projectId: id,
        dryRun: false,
        ...done,
        mode: handle.mode,
        estimate: handle.estimate,
      });
    }
    return NextResponse.json({
      projectId: id,
      dryRun: false,
      ...handle,
    });
  } catch (error) {
    return handleLipSyncError(req, error);
  }
}

function handleLipSyncError(req: NextRequest, error: unknown): NextResponse {
  if (error instanceof ProviderError) {
    const status = CLIENT_ERROR_CODES.has(error.code) ? 400 : 502;
    return NextResponse.json({ error: error.message, code: error.code }, { status });
  }
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : errText(req, "口型同步请求失败", "Lip-sync request failed"),
    },
    { status: 500 }
  );
}
