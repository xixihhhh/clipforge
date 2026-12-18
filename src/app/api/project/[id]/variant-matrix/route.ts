import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { scripts } from "@/lib/db/schema";
import { apiError, errText } from "@/lib/api-error";
import { isCaptionPreset } from "@/lib/caption-presets";
import { defaultVoiceForLang } from "@/lib/tts-voices";
import type { EcommerceOverlayType } from "@/lib/ecommerce-overlays";
import { POST as composePost } from "@/app/api/project/[id]/compose/route";
import {
  compileVariantMatrix,
  type BudgetGateStrategy,
  type VariantCtaInput,
  type VariantHookInput,
  type VariantLanguage,
  type VariantMatrixItem,
  type VariantMatrixShotInput,
  type VariantVoiceInput,
} from "@/lib/variant-matrix";

export const runtime = "nodejs";

const VALID_OVERLAY_PRESETS = new Set<EcommerceOverlayType>([
  "price-drop",
  "spec-bullets",
  "before-after",
  "countdown-bar",
  "cta-pill",
]);

interface QueuedVariantJob {
  variantId: string;
  label: string;
  compositionId: string;
  status: string;
}

interface FailedVariantJob {
  variantId: string;
  label: string;
  httpStatus: number;
  error: string;
}

function buildVoiceoverOverrides(
  baseShots: VariantMatrixShotInput[],
  variant: VariantMatrixItem,
): Array<{ shotId: number; voiceover: string }> {
  const baseById = new Map<number, string>();
  baseShots.forEach((shot, idx) => {
    const sid = typeof shot.shotId === "number" && Number.isFinite(shot.shotId) ? shot.shotId : idx + 1;
    baseById.set(sid, typeof shot.voiceover === "string" ? shot.voiceover : "");
  });
  const overrides: Array<{ shotId: number; voiceover: string }> = [];
  for (const shot of variant.shots) {
    const prev = baseById.get(shot.shotId) ?? "";
    if (shot.voiceover && shot.voiceover !== prev) {
      overrides.push({ shotId: shot.shotId, voiceover: shot.voiceover });
    }
  }
  return overrides;
}

/**
 * Compile (and optionally enqueue) an N×M A/B variant matrix for a project.
 *
 * Loads shots from the project's selected/latest script in SQLite, or accepts inline `shots`
 * for headless/MCP callers that want to compile and budget-check a matrix without DB state.
 * Accepts both `maxBudgetUsd` and `budgetCapUsd` (MCP alias), both `ctaOverlays` and `ctas`,
 * plus `captionPresets` and `overlayPreset`.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    if (!/^[a-zA-Z0-9-]+$/.test(id)) {
      return apiError(req, "无效的项目ID", "Invalid project ID");
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return apiError(req, "请求体必须是合法 JSON 对象", "Request body must be a valid JSON object");
    }

    if (body.scriptId !== undefined && (typeof body.scriptId !== "string" || !/^[a-zA-Z0-9-]+$/.test(body.scriptId))) {
      return apiError(req, "无效的脚本ID", "Invalid script ID");
    }

    let baseShots: VariantMatrixShotInput[] | undefined;
    let source: "inline" | "sqlite" = "sqlite";
    let scriptId: string | null = null;

    if (body.shots !== undefined) {
      if (!Array.isArray(body.shots) || body.shots.length === 0) {
        return apiError(req, "shots 必须是非空数组", "shots must be a non-empty array");
      }
      baseShots = body.shots as VariantMatrixShotInput[];
      source = "inline";
    } else {
      const db = getDb();
      const requestedScriptId = typeof body.scriptId === "string" ? body.scriptId : undefined;
      const rows = await db
        .select()
        .from(scripts)
        .where(
          requestedScriptId
            ? and(eq(scripts.projectId, id), eq(scripts.id, requestedScriptId))
            : eq(scripts.projectId, id),
        )
        .orderBy(desc(scripts.selected), desc(scripts.version))
        .limit(1);

      const script = rows[0];
      if (!script || !Array.isArray(script.shots) || script.shots.length === 0) {
        return apiError(
          req,
          "项目暂无可用脚本分镜，请先生成脚本或在请求中传入 shots",
          "No project script shots found; generate a script first or pass inline shots",
          404,
        );
      }
      baseShots = script.shots;
      scriptId = script.id;
    }

    if (body.maxVariants !== undefined && (typeof body.maxVariants !== "number" || !Number.isFinite(body.maxVariants) || body.maxVariants < 1)) {
      return apiError(req, "maxVariants 必须是正数", "maxVariants must be a positive number");
    }
    if (
      body.estimatedUnitCostUsd !== undefined &&
      (typeof body.estimatedUnitCostUsd !== "number" || !Number.isFinite(body.estimatedUnitCostUsd) || body.estimatedUnitCostUsd < 0)
    ) {
      return apiError(req, "estimatedUnitCostUsd 必须是非负数", "estimatedUnitCostUsd must be a non-negative number");
    }
    if (
      body.maxBudgetUsd !== undefined &&
      (typeof body.maxBudgetUsd !== "number" || !Number.isFinite(body.maxBudgetUsd) || body.maxBudgetUsd < 0)
    ) {
      return apiError(req, "maxBudgetUsd 必须是非负数", "maxBudgetUsd must be a non-negative number");
    }
    if (
      body.budgetCapUsd !== undefined &&
      (typeof body.budgetCapUsd !== "number" || !Number.isFinite(body.budgetCapUsd) || body.budgetCapUsd < 0)
    ) {
      return apiError(req, "budgetCapUsd 必须是非负数", "budgetCapUsd must be a non-negative number");
    }
    if (body.ctaOverlays !== undefined && !Array.isArray(body.ctaOverlays)) {
      return apiError(req, "ctaOverlays 必须是数组", "ctaOverlays must be an array");
    }
    if (body.ctas !== undefined && !Array.isArray(body.ctas)) {
      return apiError(req, "ctas 必须是数组", "ctas must be an array");
    }
    if (body.captionPresets !== undefined) {
      if (
        !Array.isArray(body.captionPresets) ||
        !body.captionPresets.every((v) => typeof v === "string" && isCaptionPreset(v))
      ) {
        return apiError(
          req,
          "captionPresets 必须是合法字幕预设数组（standard / bold / minimal / karaoke）",
          "captionPresets must be an array of valid caption presets (standard, bold, minimal, karaoke)",
        );
      }
    }
    if (
      body.overlayPreset !== undefined &&
      (typeof body.overlayPreset !== "string" || !VALID_OVERLAY_PRESETS.has(body.overlayPreset as EcommerceOverlayType))
    ) {
      return apiError(
        req,
        "overlayPreset 仅支持 price-drop / spec-bullets / before-after / countdown-bar / cta-pill",
        "overlayPreset must be one of price-drop, spec-bullets, before-after, countdown-bar, cta-pill",
      );
    }
    if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
      return apiError(req, "dryRun 必须是布尔值", "dryRun must be a boolean");
    }
    if (body.budgetStrategy !== undefined && body.budgetStrategy !== "prune" && body.budgetStrategy !== "reject") {
      return apiError(req, "budgetStrategy 仅支持 prune 或 reject", "budgetStrategy must be 'prune' or 'reject'");
    }

    const ctaInputs = (body.ctaOverlays !== undefined ? body.ctaOverlays : body.ctas) as VariantCtaInput[] | undefined;
    const captionPresets = Array.isArray(body.captionPresets) ? (body.captionPresets as string[]) : undefined;
    const overlayPreset =
      typeof body.overlayPreset === "string" ? (body.overlayPreset as EcommerceOverlayType) : undefined;

    const plan = compileVariantMatrix({
      shots: baseShots,
      hooks: Array.isArray(body.hooks) ? (body.hooks as VariantHookInput[]) : undefined,
      voices: Array.isArray(body.voices) ? (body.voices as VariantVoiceInput[]) : undefined,
      languages: Array.isArray(body.languages) ? (body.languages as VariantLanguage[]) : undefined,
      ctaOverlays: ctaInputs,
      captionPresets,
      overlayPreset,
      maxVariants: typeof body.maxVariants === "number" ? body.maxVariants : undefined,
      estimatedUnitCostUsd: typeof body.estimatedUnitCostUsd === "number" ? body.estimatedUnitCostUsd : undefined,
      maxBudgetUsd: typeof body.maxBudgetUsd === "number" ? body.maxBudgetUsd : undefined,
      budgetCapUsd: typeof body.budgetCapUsd === "number" ? body.budgetCapUsd : undefined,
      budgetStrategy: body.budgetStrategy as BudgetGateStrategy | undefined,
      dryRun: typeof body.dryRun === "boolean" ? body.dryRun : true,
      sourceRef: typeof body.sourceRef === "string" ? body.sourceRef : id,
    });

    if (!plan.dryRun && plan.budgetGate.status === "refused") {
      return NextResponse.json(
        {
          success: false,
          projectId: id,
          source,
          scriptId,
          dryRun: plan.dryRun,
          executed: false,
          mode: "refused",
          queuedJobs: [] as QueuedVariantJob[],
          error: errText(
            req,
            `预估费用超出预算上限（$${plan.budgetGate.requestedCostUsd.toFixed(2)} > $${plan.maxBudgetUsd?.toFixed(2)}），已拒绝执行`,
            plan.budgetGate.message,
          ),
          budgetExceeded: plan.budgetExceeded,
          budgetGate: plan.budgetGate,
          plan,
        },
        { status: 422 },
      );
    }

    if (plan.dryRun) {
      return NextResponse.json({
        success: true,
        projectId: id,
        source,
        scriptId,
        dryRun: true,
        executed: false,
        mode: "dry_run",
        queuedJobs: [] as QueuedVariantJob[],
        budgetExceeded: plan.budgetExceeded,
        budgetGate: plan.budgetGate,
        plan,
      });
    }

    // dryRun === false: inline shots (no DB project/assets) or explicit execute=false stays honest plan_only
    if (source !== "sqlite" || !scriptId || body.execute === false) {
      return NextResponse.json({
        success: true,
        projectId: id,
        source,
        scriptId,
        dryRun: false,
        executed: false,
        mode: "plan_only",
        queuedJobs: [] as QueuedVariantJob[],
        executionNotice: errText(
          req,
          "仅完成变体矩阵编译（内联 shots 或 execute=false 不具备可渲染的已持久化项目素材，未启动任何渲染任务）",
          "Compiled variant matrix plan only; no renders were queued because shots were supplied inline or execute=false",
        ),
        budgetExceeded: plan.budgetExceeded,
        budgetGate: plan.budgetGate,
        plan,
      });
    }

    // Enqueue each affordable variant through the real /api/project/[id]/compose route (guarded by composeLimiter)
    const queuedJobs: QueuedVariantJob[] = [];
    const failedJobs: FailedVariantJob[] = [];
    const acceptLanguage = req.headers.get("accept-language");

    for (const variant of plan.variants) {
      const voiceoverOverrides = buildVoiceoverOverrides(baseShots, variant);
      const voiceId =
        variant.voice.id && variant.voice.id !== "default"
          ? variant.voice.id
          : defaultVoiceForLang(variant.language);
      const composePayload: Record<string, unknown> = {
        scriptId,
        label: variant.label.slice(0, 60),
        ...(voiceoverOverrides.length > 0 ? { voiceoverOverrides } : {}),
        ...(variant.ctaOverlay.text ? { ctaText: variant.ctaOverlay.text } : {}),
        ...(variant.captionPreset ? { captionPreset: variant.captionPreset } : {}),
        ...(variant.overlayPreset ? { overlayPreset: variant.overlayPreset } : {}),
        ...(body.ecommerceOverlay !== undefined ? { ecommerceOverlay: body.ecommerceOverlay } : {}),
        ...(body.ecommerceOverlays !== undefined ? { ecommerceOverlays: body.ecommerceOverlays } : {}),
        ...(typeof body.platform === "string" ? { platform: body.platform } : {}),
        ...(typeof body.aspectRatio === "string" ? { aspectRatio: body.aspectRatio } : {}),
        ...(typeof body.renderPreset === "string" ? { renderPreset: body.renderPreset } : {}),
        ...(typeof body.resolution === "string" ? { resolution: body.resolution } : {}),
        ...(typeof body.freeBgm === "boolean" ? { freeBgm: body.freeBgm } : {}),
        ...(typeof body.bgmMood === "string" ? { bgmMood: body.bgmMood } : {}),
        ...(typeof body.bgmVolume === "number" ? { bgmVolume: body.bgmVolume } : {}),
        ...(typeof body.aigcBadge === "boolean" ? { aigcBadge: body.aigcBadge } : {}),
        ...(body.ttsConfig && typeof body.ttsConfig === "object"
          ? { ttsConfig: body.ttsConfig }
          : { freeTts: { enabled: true, ...(voiceId ? { voice: voiceId } : {}) } }),
      };

      const composeReq = new NextRequest(new URL(`/api/project/${encodeURIComponent(id)}/compose`, req.url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(acceptLanguage ? { "accept-language": acceptLanguage } : {}),
        },
        body: JSON.stringify(composePayload),
      });

      const composeRes = await composePost(composeReq, { params: Promise.resolve({ id }) });
      const composeData = (await composeRes.json().catch(() => ({}))) as {
        compositionId?: string;
        status?: string;
        error?: string;
      };

      if (composeRes.ok && composeData.compositionId) {
        queuedJobs.push({
          variantId: variant.id,
          label: variant.label,
          compositionId: composeData.compositionId,
          status: composeData.status ?? "composing",
        });
      } else {
        failedJobs.push({
          variantId: variant.id,
          label: variant.label,
          httpStatus: composeRes.status,
          error: composeData.error ?? `Compose enqueue failed (HTTP ${composeRes.status})`,
        });
      }
    }

    const executed = queuedJobs.length > 0;
    const mode = executed ? "queued" : "enqueue_failed";

    return NextResponse.json(
      {
        success: executed,
        projectId: id,
        source,
        scriptId,
        dryRun: false,
        executed,
        mode,
        queuedCount: queuedJobs.length,
        failedCount: failedJobs.length,
        queuedJobs,
        ...(failedJobs.length > 0 ? { failedJobs } : {}),
        ...(!executed
          ? {
              executionNotice: errText(
                req,
                `变体矩阵编译成功，但未能入队任何渲染任务：${failedJobs[0]?.error ?? "请先为项目准备素材"}`,
                `Variant matrix compiled, but no renders could be queued: ${failedJobs[0]?.error ?? "prepare project assets first"}`,
              ),
            }
          : {}),
        budgetExceeded: plan.budgetExceeded,
        budgetGate: plan.budgetGate,
        plan,
      },
      { status: executed ? 202 : 200 },
    );
  } catch (error) {
    console.error("编译变体矩阵失败:", error);
    return NextResponse.json(
      {
        error: errText(
          req,
          "编译变体矩阵失败，请检查参数后重试",
          "Failed to compile variant matrix; check input parameters and retry",
        ),
      },
      { status: 500 },
    );
  }
}
