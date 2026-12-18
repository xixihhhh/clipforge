/**
 * Unified Digital-Human Lip-Sync & Multilingual Re-Sync Adapter.
 *
 * Supports TWO production modes:
 * 1. `photo_to_talking` — 1 presenter photo + audio track → unlimited-length (30–90s+) talking-head product pitch.
 * 2. `video_redub_lipsync` — existing video + dubbed audio track → lip-synced multilingual presenter.
 *
 * Supports BOTH Cloud and Local $0 backends:
 * - Cloud (`fal-ai`): `fal-ai/latentsync`, `fal-ai/sync-lipsync/v2`, `fal-ai/kling-video/lipsync/audio-to-video`
 * - Cloud (`atlas-cloud`): `atlas/latentsync`, `atlas/kling-lipsync`, `atlas/infinitetalk`
 * - Local $0 (`comfyui` / `wangp`): `InfiniteTalk`, `LongCat-Video-Avatar-1.5`, `MuseTalk`, `LatentSync`, `EchoMimicV3`
 *
 * Safety & cost guarantees:
 * - Explicit cost estimation (`estimateLipSyncCostUsd`) & spend-cap enforcement BEFORE any billable network call.
 * - Two-stage submit (`submitLipSyncTask`) + poll (`getLipSyncTaskStatus` / `waitForLipSyncTask`).
 * - Strict SSRF host validation for local URLs (`assertLocalVideoHostAllowed` + `redirect: "error"`).
 */

import { ProviderError } from "./base";
import {
  assertLocalVideoHostAllowed,
  classifyLocalVideoHost,
  loadBuiltinComfyWorkflow,
  type ComfyWorkflowGraph,
} from "./local-video";
import type { TaskStatusEnum } from "./types";

export type LipSyncMode = "photo_to_talking" | "video_redub_lipsync";

export type LipSyncProvider = "fal-ai" | "atlas-cloud" | "comfyui" | "wangp";

export type LipSyncResolution = "480p" | "720p" | "1080p";

export interface LipSyncModelSpec {
  id: string;
  name: string;
  aliases?: readonly string[];
  provider: LipSyncProvider;
  modes: readonly LipSyncMode[];
  /** Cloud USD per second at 720p (0 for local zero-cost backends) */
  pricePerSecUsd: number;
  /** Minimum billable charge in USD (0 for local backends) */
  minChargeUsd: number;
  /** Maximum supported audio duration in seconds (null = streaming/unlimited, e.g. 30–90s+) */
  maxDurationSec: number | null;
  localZeroCost: boolean;
  minVramGb?: number;
  comfyModelFilename?: string;
  description: string;
}

const LOCAL_AVATAR_MODELS: ReadonlyArray<Omit<LipSyncModelSpec, "provider">> = [
  {
    id: "infinitetalk",
    name: "InfiniteTalk",
    aliases: ["infinitetalk", "infinite-talk", "wangp/infinitetalk", "comfyui/infinitetalk"],
    modes: ["photo_to_talking", "video_redub_lipsync"],
    pricePerSecUsd: 0,
    minChargeUsd: 0,
    maxDurationSec: null,
    localZeroCost: true,
    minVramGb: 8,
    comfyModelFilename: "infinitetalk_14b_fp8.safetensors",
    description: "Streaming unlimited-length (30–90s+) audio-driven talking-head & lip-sync ($0 local).",
  },
  {
    id: "longcat-video-avatar-1.5",
    name: "LongCat-Video-Avatar-1.5",
    aliases: ["longcat", "longcat-avatar", "longcat-video-avatar-1.5"],
    modes: ["photo_to_talking", "video_redub_lipsync"],
    pricePerSecUsd: 0,
    minChargeUsd: 0,
    maxDurationSec: null,
    localZeroCost: true,
    minVramGb: 12,
    comfyModelFilename: "longcat_video_avatar_1.5_fp8.safetensors",
    description: "Long-horizon expressive talking avatar with natural upper-body gestures ($0 local).",
  },
  {
    id: "musetalk",
    name: "MuseTalk",
    aliases: ["musetalk", "musetalk-1.5"],
    modes: ["video_redub_lipsync"],
    pricePerSecUsd: 0,
    minChargeUsd: 0,
    maxDurationSec: null,
    localZeroCost: true,
    minVramGb: 6,
    comfyModelFilename: "musetalk_v15.safetensors",
    description: "Real-time lightweight video lip-sync for fast multilingual redubbing ($0 local).",
  },
  {
    id: "latentsync",
    name: "LatentSync",
    aliases: ["latentsync", "latentsync-1.6"],
    modes: ["video_redub_lipsync"],
    pricePerSecUsd: 0,
    minChargeUsd: 0,
    maxDurationSec: null,
    localZeroCost: true,
    minVramGb: 8,
    comfyModelFilename: "latentsync_unet_v16.safetensors",
    description: "Audio-conditioned latent diffusion video lip-sync with strong phoneme alignment ($0 local).",
  },
  {
    id: "echomimic-v3",
    name: "EchoMimicV3",
    aliases: ["echomimicv3", "echomimic-v3", "echomimic"],
    modes: ["photo_to_talking"],
    pricePerSecUsd: 0,
    minChargeUsd: 0,
    maxDurationSec: null,
    localZeroCost: true,
    minVramGb: 8,
    comfyModelFilename: "echomimic_v3_fp8.safetensors",
    description: "Single-photo to expressive half-body talking presenter with hand/head motion ($0 local).",
  },
];

export const LIPSYNC_MODELS: readonly LipSyncModelSpec[] = [
  // ---- Cloud: fal.ai ----
  {
    id: "fal-ai/latentsync",
    name: "fal.ai · LatentSync",
    aliases: ["latentsync"],
    provider: "fal-ai",
    modes: ["video_redub_lipsync"],
    pricePerSecUsd: 0.04,
    minChargeUsd: 0.1,
    maxDurationSec: 120,
    localZeroCost: false,
    description: "Cloud LatentSync video-to-video multilingual lip re-sync on fal.ai.",
  },
  {
    id: "fal-ai/sync-lipsync/v2",
    name: "fal.ai · Sync Lipsync v2",
    aliases: ["sync-lipsync", "sync-v2"],
    provider: "fal-ai",
    modes: ["video_redub_lipsync"],
    pricePerSecUsd: 0.08,
    minChargeUsd: 0.2,
    maxDurationSec: 180,
    localZeroCost: false,
    description: "Production studio-grade Sync Lipsync v2 preserving teeth, identity, and lighting.",
  },
  {
    id: "fal-ai/kling-video/lipsync/audio-to-video",
    name: "fal.ai · Kling LipSync Audio-to-Video",
    aliases: ["kling-lipsync"],
    provider: "fal-ai",
    modes: ["photo_to_talking", "video_redub_lipsync"],
    pricePerSecUsd: 0.07,
    minChargeUsd: 0.18,
    maxDurationSec: 90,
    localZeroCost: false,
    description: "Kling audio-driven talking head & video lip-sync with expressive facial motion.",
  },
  // ---- Cloud: Atlas Cloud ----
  {
    id: "atlas/latentsync",
    name: "Atlas Cloud · LatentSync",
    aliases: ["latentsync"],
    provider: "atlas-cloud",
    modes: ["video_redub_lipsync"],
    pricePerSecUsd: 0.04,
    minChargeUsd: 0.1,
    maxDurationSec: 120,
    localZeroCost: false,
    description: "Atlas Cloud LatentSync multilingual video re-sync.",
  },
  {
    id: "atlas/kling-lipsync",
    name: "Atlas Cloud · Kling LipSync",
    aliases: ["kling-lipsync"],
    provider: "atlas-cloud",
    modes: ["photo_to_talking", "video_redub_lipsync"],
    pricePerSecUsd: 0.06,
    minChargeUsd: 0.15,
    maxDurationSec: 90,
    localZeroCost: false,
    description: "Atlas Cloud Kling lip-sync & photo-to-talking presenter.",
  },
  {
    id: "atlas/infinitetalk",
    name: "Atlas Cloud · InfiniteTalk",
    aliases: ["infinitetalk"],
    provider: "atlas-cloud",
    modes: ["photo_to_talking"],
    pricePerSecUsd: 0.05,
    minChargeUsd: 0.15,
    maxDurationSec: 180,
    localZeroCost: false,
    description: "Atlas Cloud hosted InfiniteTalk for 30–90s+ single-photo talking-head product pitches.",
  },
  // ---- Local $0: ComfyUI ----
  ...LOCAL_AVATAR_MODELS.map((m) => ({ ...m, provider: "comfyui" as const })),
  // ---- Local $0: WanGP ("GPU Poor") ----
  ...LOCAL_AVATAR_MODELS.map((m) => ({ ...m, provider: "wangp" as const })),
];

export const LIPSYNC_PROVIDERS: readonly LipSyncProvider[] = [
  "fal-ai",
  "atlas-cloud",
  "comfyui",
  "wangp",
];

export function isLocalLipSyncProvider(provider: LipSyncProvider): provider is "comfyui" | "wangp" {
  return provider === "comfyui" || provider === "wangp";
}

export function listLipSyncModels(filter?: {
  provider?: LipSyncProvider;
  mode?: LipSyncMode;
}): LipSyncModelSpec[] {
  return LIPSYNC_MODELS.filter((m) => {
    if (filter?.provider && m.provider !== filter.provider) return false;
    if (filter?.mode && !m.modes.includes(filter.mode)) return false;
    return true;
  });
}

/**
 * Resolve a lip-sync model for the requested provider + mode and verify mode compatibility.
 */
export function resolveLipSyncModel(
  provider: LipSyncProvider,
  mode: LipSyncMode,
  requestedModel?: string
): LipSyncModelSpec {
  const providerModels = LIPSYNC_MODELS.filter((m) => m.provider === provider);
  if (providerModels.length === 0) {
    throw new ProviderError(`不支持的口型同步平台: ${provider}`, "INVALID_PROVIDER", "lipsync");
  }

  if (requestedModel?.trim()) {
    const norm = requestedModel.trim().toLowerCase();
    const matched = providerModels.find(
      (m) =>
        m.id.toLowerCase() === norm ||
        m.name.toLowerCase() === norm ||
        m.aliases?.some((a) => a.toLowerCase() === norm)
    );
    if (!matched) {
      const available = providerModels.map((m) => m.id).join(", ");
      throw new ProviderError(
        `平台 ${provider} 不存在口型模型 "${requestedModel}"。可选模型: ${available}`,
        "UNKNOWN_MODEL",
        provider
      );
    }
    if (!matched.modes.includes(mode)) {
      const suggestions = providerModels
        .filter((m) => m.modes.includes(mode))
        .map((m) => m.id)
        .join(", ");
      throw new ProviderError(
        `模型 "${matched.id}" 仅支持 ${matched.modes.join("/")}，不支持 ${mode}${
          suggestions ? `（可改用: ${suggestions}）` : ""
        }`,
        "UNSUPPORTED_MODE",
        provider
      );
    }
    return matched;
  }

  const defaultForMode = providerModels.find((m) => m.modes.includes(mode));
  if (!defaultForMode) {
    throw new ProviderError(
      `平台 ${provider} 暂无支持 ${mode} 模式的口型模型`,
      "UNSUPPORTED_MODE",
      provider
    );
  }
  return defaultForMode;
}

export interface LipSyncCostEstimate {
  provider: LipSyncProvider;
  model: string;
  modelName: string;
  mode: LipSyncMode;
  durationSec: number;
  resolution: LipSyncResolution;
  unitUsdPerSec: number;
  estimatedUsd: number;
  minUsd: number;
  maxUsd: number;
  localZeroCost: boolean;
  currency: "USD";
}

const RESOLUTION_MULTIPLIER: Record<LipSyncResolution, number> = {
  "480p": 0.85,
  "720p": 1.0,
  "1080p": 1.35,
};

function roundUsd(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Pure cost estimator for lip-sync / talking-head generation.
 * Local `comfyui` and `wangp` backends always estimate `$0.00`.
 */
export function estimateLipSyncCostUsd(params: {
  provider: LipSyncProvider;
  mode: LipSyncMode;
  model?: string;
  durationSec: number;
  resolution?: LipSyncResolution;
}): LipSyncCostEstimate {
  const spec = resolveLipSyncModel(params.provider, params.mode, params.model);
  const durationSec = Math.max(1, Number.isFinite(params.durationSec) ? params.durationSec : 15);
  const resolution: LipSyncResolution = params.resolution ?? "720p";

  if (spec.localZeroCost) {
    return {
      provider: spec.provider,
      model: spec.id,
      modelName: spec.name,
      mode: params.mode,
      durationSec,
      resolution,
      unitUsdPerSec: 0,
      estimatedUsd: 0,
      minUsd: 0,
      maxUsd: 0,
      localZeroCost: true,
      currency: "USD",
    };
  }

  const mult = RESOLUTION_MULTIPLIER[resolution] ?? 1.0;
  const unitUsdPerSec = roundUsd(spec.pricePerSecUsd * mult);
  const raw = Math.max(spec.minChargeUsd, durationSec * unitUsdPerSec);
  const estimatedUsd = roundUsd(raw);
  const minUsd = roundUsd(Math.max(spec.minChargeUsd, raw * 0.9));
  const maxUsd = roundUsd(raw * 1.15);

  return {
    provider: spec.provider,
    model: spec.id,
    modelName: spec.name,
    mode: params.mode,
    durationSec,
    resolution,
    unitUsdPerSec,
    estimatedUsd,
    minUsd,
    maxUsd,
    localZeroCost: false,
    currency: "USD",
  };
}

export interface LipSyncSpendCapCheck {
  allowed: boolean;
  exceeded: boolean;
  capUsd: number;
  estimatedMaxUsd: number;
  acknowledged: boolean;
  reason?: string;
}

/**
 * Enforce per-run USD spend cap before any billable lip-sync job is submitted.
 * `spendCapUsd <= 0` disables capping; local `$0` backends always pass.
 */
export function checkLipSyncSpendCap(
  estimate: LipSyncCostEstimate,
  spendCapUsd?: number,
  acknowledgeOverCap = false
): LipSyncSpendCapCheck {
  const cap = Number.isFinite(spendCapUsd) && (spendCapUsd ?? 0) > 0 ? Number(spendCapUsd) : 0;
  if (estimate.localZeroCost || cap === 0) {
    return {
      allowed: true,
      exceeded: false,
      capUsd: cap,
      estimatedMaxUsd: estimate.maxUsd,
      acknowledged: acknowledgeOverCap,
    };
  }
  const exceeded = estimate.maxUsd > cap;
  if (exceeded && !acknowledgeOverCap) {
    return {
      allowed: false,
      exceeded: true,
      capUsd: cap,
      estimatedMaxUsd: estimate.maxUsd,
      acknowledged: false,
      reason: `Estimated lip-sync spend up to $${estimate.maxUsd.toFixed(2)} exceeds per-run cap $${cap.toFixed(2)}. Pass acknowledgeOverCap: true or switch to a $0 local backend (comfyui/wangp).`,
    };
  }
  return {
    allowed: true,
    exceeded,
    capUsd: cap,
    estimatedMaxUsd: estimate.maxUsd,
    acknowledged: acknowledgeOverCap,
  };
}

export interface LipSyncRequest {
  mode: LipSyncMode;
  provider: LipSyncProvider;
  model?: string;
  /** Presenter portrait URL or filename (required for `photo_to_talking`) */
  imageUrl?: string;
  /** Source video URL or filename (required for `video_redub_lipsync`) */
  videoUrl?: string;
  /** Speech / dubbed audio URL or filename (required for both modes) */
  audioUrl: string;
  /** Audio duration in seconds (used for cost estimation & chunk planning) */
  durationSec?: number;
  resolution?: LipSyncResolution;
  fps?: number;
  prompt?: string;
  negativePrompt?: string;
  syncMode?: "cut_off" | "loop" | "bounce" | "silence" | "remap";
  seed?: number;
  audioScale?: number;
  spendCapUsd?: number;
  acknowledgeOverCap?: boolean;
  /** Optional custom ComfyUI workflow graph override */
  workflowTemplate?: ComfyWorkflowGraph;
}

export interface LipSyncRuntimeConfig {
  apiKey?: string;
  /** Explicit base URL (required for local `comfyui`/`wangp`; optional override for cloud) */
  baseUrl?: string;
  allowLan?: boolean;
  allowRemoteHost?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface LipSyncPlan {
  dryRun: true;
  mode: LipSyncMode;
  provider: LipSyncProvider;
  model: string;
  modelName: string;
  durationSec: number;
  resolution: LipSyncResolution;
  localZeroCost: boolean;
  estimate: LipSyncCostEstimate;
  spendCap: LipSyncSpendCapCheck;
  readyToSubmit: boolean;
  missingInputs: string[];
  recommendedEndpoint?: string;
}

export interface LipSyncTaskHandle {
  taskId: string;
  provider: LipSyncProvider;
  model: string;
  mode: LipSyncMode;
  status: TaskStatusEnum;
  statusUrl?: string;
  responseUrl?: string;
  videoUrl?: string;
  estimate: LipSyncCostEstimate;
}

export interface LipSyncTaskStatus {
  taskId: string;
  provider: LipSyncProvider;
  model: string;
  status: TaskStatusEnum;
  progress?: number;
  videoUrl?: string;
  error?: string;
  errorCode?: string;
}

/** Validate inputs & build a dry-run lip-sync plan without making any network call. */
export function buildLipSyncPlan(
  request: Partial<LipSyncRequest> & { mode: LipSyncMode; provider: LipSyncProvider },
  opts: { recommendedEndpoint?: string } = {}
): LipSyncPlan {
  const durationSec = Math.max(1, request.durationSec ?? 30);
  const resolution = request.resolution ?? "720p";
  const estimate = estimateLipSyncCostUsd({
    provider: request.provider,
    mode: request.mode,
    model: request.model,
    durationSec,
    resolution,
  });
  const spendCap = checkLipSyncSpendCap(
    estimate,
    request.spendCapUsd,
    request.acknowledgeOverCap === true
  );

  const missingInputs: string[] = [];
  if (!request.audioUrl?.trim()) missingInputs.push("audioUrl");
  if (request.mode === "photo_to_talking" && !request.imageUrl?.trim()) {
    missingInputs.push("imageUrl");
  }
  if (request.mode === "video_redub_lipsync" && !request.videoUrl?.trim()) {
    missingInputs.push("videoUrl");
  }

  return {
    dryRun: true,
    mode: request.mode,
    provider: request.provider,
    model: estimate.model,
    modelName: estimate.modelName,
    durationSec,
    resolution,
    localZeroCost: estimate.localZeroCost,
    estimate,
    spendCap,
    readyToSubmit: missingInputs.length === 0 && spendCap.allowed,
    missingInputs,
    ...(opts.recommendedEndpoint ? { recommendedEndpoint: opts.recommendedEndpoint } : {}),
  };
}

function validateLipSyncInputs(request: LipSyncRequest): void {
  if (!request.audioUrl?.trim()) {
    throw new ProviderError("缺少音频地址 (audioUrl)", "MISSING_AUDIO", request.provider);
  }
  if (request.mode === "photo_to_talking" && !request.imageUrl?.trim()) {
    throw new ProviderError(
      "photo_to_talking 模式需要口播人物照片 (imageUrl)",
      "MISSING_IMAGE",
      request.provider
    );
  }
  if (request.mode === "video_redub_lipsync" && !request.videoUrl?.trim()) {
    throw new ProviderError(
      "video_redub_lipsync 模式需要原始视频地址 (videoUrl)",
      "MISSING_VIDEO",
      request.provider
    );
  }
}

const DEFAULT_CLOUD_URLS: Record<"fal-ai" | "atlas-cloud", string> = {
  "fal-ai": "https://queue.fal.run",
  "atlas-cloud": "https://api.atlascloud.ai/api/v1",
};

function resolveLipSyncBaseUrl(
  provider: LipSyncProvider,
  config: LipSyncRuntimeConfig
): string {
  if (isLocalLipSyncProvider(provider)) {
    const { normalizedBaseUrl } = assertLocalVideoHostAllowed(config.baseUrl, {
      allowLan: config.allowLan,
      allowRemoteHost: config.allowRemoteHost,
    });
    return normalizedBaseUrl.replace(/\/api\/v1\/generate$|\/wangp$/, "");
  }

  const raw = (config.baseUrl?.trim() || DEFAULT_CLOUD_URLS[provider]).replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ProviderError(`无效的云端接口地址: ${raw}`, "INVALID_BASE_URL", provider);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ProviderError("云端接口仅支持 https/http 协议", "INVALID_PROTOCOL", provider);
  }
  if (classifyLocalVideoHost(parsed.hostname) === "metadata_blocked") {
    throw new ProviderError(`目标地址被安全策略禁止 (${parsed.hostname})`, "HOST_BLOCKED", provider);
  }
  return raw;
}

function resolutionDimensions(res: LipSyncResolution): { width: number; height: number } {
  if (res === "480p") return { width: 480, height: 854 };
  if (res === "1080p") return { width: 1080, height: 1920 };
  return { width: 720, height: 1280 };
}

/**
 * Stage 1 of 2: Validate mode/inputs/spend-cap/SSRF host and submit lip-sync task.
 */
export async function submitLipSyncTask(
  request: LipSyncRequest,
  config: LipSyncRuntimeConfig = {}
): Promise<LipSyncTaskHandle> {
  validateLipSyncInputs(request);
  const spec = resolveLipSyncModel(request.provider, request.mode, request.model);
  const durationSec = Math.max(1, request.durationSec ?? 30);
  const resolution = request.resolution ?? "720p";

  const estimate = estimateLipSyncCostUsd({
    provider: request.provider,
    mode: request.mode,
    model: spec.id,
    durationSec,
    resolution,
  });
  const capCheck = checkLipSyncSpendCap(
    estimate,
    request.spendCapUsd,
    request.acknowledgeOverCap === true
  );
  if (!capCheck.allowed) {
    throw new ProviderError(
      capCheck.reason || "Estimated lip-sync cost exceeds per-run spend cap",
      "SPEND_CAP_EXCEEDED",
      request.provider
    );
  }

  const baseUrl = resolveLipSyncBaseUrl(request.provider, config);
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 60000;

  if (!isLocalLipSyncProvider(request.provider) && !config.apiKey?.trim()) {
    throw new ProviderError(
      `云端口型同步平台 ${request.provider} 缺少 API Key`,
      "MISSING_API_KEY",
      request.provider
    );
  }

  // ---- fal.ai ----
  if (request.provider === "fal-ai") {
    const body: Record<string, unknown> =
      spec.id === "fal-ai/kling-video/lipsync/audio-to-video"
        ? {
            audio_url: request.audioUrl,
            ...(request.mode === "photo_to_talking"
              ? { image_url: request.imageUrl }
              : { video_url: request.videoUrl }),
          }
        : {
            video_url: request.videoUrl,
            audio_url: request.audioUrl,
            ...(request.syncMode ? { sync_mode: request.syncMode } : {}),
          };

    const res = await fetchImpl(`${baseUrl}/${spec.id}`, {
      method: "POST",
      headers: {
        Authorization: `Key ${config.apiKey!.trim()}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ProviderError(
        `fal.ai LipSync 提交失败: HTTP ${res.status}${detail ? ` - ${detail}` : ""}`,
        "API_ERROR",
        "fal-ai",
        res.status
      );
    }
    const data = (await res.json()) as {
      request_id?: string;
      status_url?: string;
      response_url?: string;
    };
    if (!data.request_id) {
      throw new ProviderError("fal.ai LipSync 未返回 request_id", "NO_TASK_ID", "fal-ai");
    }
    const taskId = `${spec.id}::${data.request_id}`;
    return {
      taskId,
      provider: "fal-ai",
      model: spec.id,
      mode: request.mode,
      status: "pending",
      statusUrl: data.status_url || `${baseUrl}/${spec.id}/requests/${data.request_id}/status`,
      responseUrl: data.response_url || `${baseUrl}/${spec.id}/requests/${data.request_id}`,
      estimate,
    };
  }

  // ---- Atlas Cloud ----
  if (request.provider === "atlas-cloud") {
    const res = await fetchImpl(`${baseUrl}/model/generateVideo`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey!.trim()}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: spec.id,
        mode: request.mode,
        audio_url: request.audioUrl,
        ...(request.imageUrl ? { image_url: request.imageUrl } : {}),
        ...(request.videoUrl ? { video_url: request.videoUrl } : {}),
        ...(request.prompt ? { prompt: request.prompt } : {}),
        resolution,
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ProviderError(
        `Atlas Cloud LipSync 提交失败: HTTP ${res.status}${detail ? ` - ${detail}` : ""}`,
        "API_ERROR",
        "atlas-cloud",
        res.status
      );
    }
    const json = (await res.json()) as { data?: { id?: string }; id?: string };
    const taskId = json.data?.id ?? json.id;
    if (!taskId) {
      throw new ProviderError("Atlas Cloud LipSync 未返回任务 ID", "NO_TASK_ID", "atlas-cloud");
    }
    return {
      taskId,
      provider: "atlas-cloud",
      model: spec.id,
      mode: request.mode,
      status: "pending",
      estimate,
    };
  }

  // ---- Local ComfyUI ($0) ----
  if (request.provider === "comfyui") {
    const dims = resolutionDimensions(resolution);
    const workflow =
      request.workflowTemplate ??
      loadBuiltinComfyWorkflow("presenter-infinitetalk-lipsync", {
        IMAGE: request.imageUrl ?? "",
        VIDEO: request.videoUrl ?? "",
        AUDIO: request.audioUrl,
        MODEL: spec.comfyModelFilename ?? spec.id,
        ...(request.prompt ? { PROMPT: request.prompt } : {}),
        ...(request.negativePrompt ? { NEGATIVE_PROMPT: request.negativePrompt } : {}),
        WIDTH: dims.width,
        HEIGHT: dims.height,
        FPS: request.fps ?? 25,
        ...(request.audioScale != null ? { AUDIO_SCALE: request.audioScale } : {}),
        ...(request.seed != null ? { SEED: request.seed } : {}),
      });

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(config.apiKey?.trim() ? { Authorization: `Bearer ${config.apiKey.trim()}` } : {}),
    };
    const res = await fetchImpl(`${baseUrl}/prompt`, {
      method: "POST",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        prompt: workflow,
        client_id: `clipforge-lipsync-${crypto.randomUUID().slice(0, 8)}`,
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ProviderError(
        `ComfyUI LipSync 提交失败: HTTP ${res.status}${detail ? ` - ${detail}` : ""}`,
        "API_ERROR",
        "comfyui",
        res.status
      );
    }
    const data = (await res.json()) as { prompt_id?: string };
    if (!data.prompt_id) {
      throw new ProviderError("ComfyUI LipSync 未返回 prompt_id", "NO_TASK_ID", "comfyui");
    }
    return {
      taskId: data.prompt_id,
      provider: "comfyui",
      model: spec.id,
      mode: request.mode,
      status: "pending",
      estimate,
    };
  }

  // ---- Local WanGP ($0, 6–12GB VRAM) ----
  const dims = resolutionDimensions(resolution);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(config.apiKey?.trim() ? { Authorization: `Bearer ${config.apiKey.trim()}` } : {}),
  };
  const res = await fetchImpl(`${baseUrl}/api/v1/generate`, {
    method: "POST",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: spec.id,
      task_type: request.mode,
      audio_url: request.audioUrl,
      ...(request.imageUrl ? { image_url: request.imageUrl } : {}),
      ...(request.videoUrl ? { video_url: request.videoUrl } : {}),
      ...(request.prompt ? { prompt: request.prompt } : {}),
      width: dims.width,
      height: dims.height,
      fps: request.fps ?? 25,
      ...(request.seed != null ? { seed: request.seed } : {}),
      quantization: "int8",
      offload_model: true,
    }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new ProviderError(
      `WanGP LipSync 提交失败: HTTP ${res.status}${detail ? ` - ${detail}` : ""}`,
      "API_ERROR",
      "wangp",
      res.status
    );
  }
  const data = (await res.json()) as {
    task_id?: string;
    id?: string;
    status?: string;
    video_url?: string;
    output_url?: string;
  };
  const videoUrl = data.video_url ?? data.output_url;
  const taskId = data.task_id ?? data.id ?? (videoUrl ? `wangp-sync-${crypto.randomUUID().slice(0, 8)}` : "");
  if (!taskId) {
    throw new ProviderError("WanGP LipSync 未返回任务 ID", "NO_TASK_ID", "wangp");
  }
  return {
    taskId,
    provider: "wangp",
    model: spec.id,
    mode: request.mode,
    status: videoUrl && (!data.status || ["completed", "succeeded", "done"].includes(data.status.toLowerCase()))
      ? "completed"
      : "pending",
    ...(videoUrl ? { videoUrl } : {}),
    estimate,
  };
}

/**
 * Stage 2 of 2: Poll the status of a previously submitted lip-sync task.
 */
export async function getLipSyncTaskStatus(
  handle: Pick<LipSyncTaskHandle, "taskId" | "provider" | "model" | "statusUrl" | "responseUrl" | "videoUrl">,
  config: LipSyncRuntimeConfig = {}
): Promise<LipSyncTaskStatus> {
  if (handle.videoUrl) {
    return {
      taskId: handle.taskId,
      provider: handle.provider,
      model: handle.model,
      status: "completed",
      videoUrl: handle.videoUrl,
    };
  }

  const baseUrl = resolveLipSyncBaseUrl(handle.provider, config);
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 30000;

  if (handle.provider === "fal-ai") {
    const [modelFromId, reqId] = handle.taskId.includes("::")
      ? handle.taskId.split("::")
      : [handle.model, handle.taskId];
    const statusUrl = handle.statusUrl || `${baseUrl}/${modelFromId}/requests/${reqId}/status`;
    const responseUrl = handle.responseUrl || `${baseUrl}/${modelFromId}/requests/${reqId}`;
    const headers = { Authorization: `Key ${(config.apiKey ?? "").trim()}` };

    const stRes = await fetchImpl(statusUrl, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!stRes.ok) {
      throw new ProviderError(`fal.ai 状态查询失败: HTTP ${stRes.status}`, "API_ERROR", "fal-ai", stRes.status);
    }
    const stJson = (await stRes.json()) as { status?: string; progress?: number; error?: string };
    const st = (stJson.status ?? "").toUpperCase();
    if (st === "COMPLETED") {
      const rRes = await fetchImpl(responseUrl, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!rRes.ok) {
        throw new ProviderError(`fal.ai 获取结果失败: HTTP ${rRes.status}`, "API_ERROR", "fal-ai", rRes.status);
      }
      const result = (await rRes.json()) as { video?: { url?: string }; video_url?: string };
      const videoUrl = result.video?.url ?? result.video_url;
      if (!videoUrl) {
        return {
          taskId: handle.taskId,
          provider: "fal-ai",
          model: handle.model,
          status: "failed",
          error: "fal.ai 完成但未返回视频 URL",
          errorCode: "NO_RESULT",
        };
      }
      return { taskId: handle.taskId, provider: "fal-ai", model: handle.model, status: "completed", videoUrl };
    }
    if (st === "FAILED" || st === "ERROR") {
      return {
        taskId: handle.taskId,
        provider: "fal-ai",
        model: handle.model,
        status: "failed",
        error: stJson.error || "fal.ai LipSync 任务失败",
      };
    }
    return {
      taskId: handle.taskId,
      provider: "fal-ai",
      model: handle.model,
      status: st === "IN_QUEUE" ? "pending" : "processing",
      ...(typeof stJson.progress === "number" ? { progress: stJson.progress } : {}),
    };
  }

  if (handle.provider === "atlas-cloud") {
    const res = await fetchImpl(`${baseUrl}/model/prediction/${encodeURIComponent(handle.taskId)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${(config.apiKey ?? "").trim()}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new ProviderError(`Atlas 状态查询失败: HTTP ${res.status}`, "API_ERROR", "atlas-cloud", res.status);
    }
    const raw = (await res.json()) as {
      data?: { status?: string; outputs?: string[]; error?: string };
      status?: string;
      outputs?: string[];
      error?: string;
    };
    const p = raw.data ?? raw;
    const st = (p.status ?? "").toLowerCase();
    if (st === "completed" || st === "succeeded") {
      return {
        taskId: handle.taskId,
        provider: "atlas-cloud",
        model: handle.model,
        status: "completed",
        videoUrl: p.outputs?.[0],
      };
    }
    if (st === "failed" || st === "error" || st === "timeout") {
      return {
        taskId: handle.taskId,
        provider: "atlas-cloud",
        model: handle.model,
        status: "failed",
        error: p.error || `Atlas LipSync failed (${st})`,
      };
    }
    return {
      taskId: handle.taskId,
      provider: "atlas-cloud",
      model: handle.model,
      status: st === "created" ? "pending" : "processing",
    };
  }

  if (handle.provider === "comfyui") {
    const headers: Record<string, string> = config.apiKey?.trim()
      ? { Authorization: `Bearer ${config.apiKey.trim()}` }
      : {};
    const res = await fetchImpl(`${baseUrl}/history/${encodeURIComponent(handle.taskId)}`, {
      method: "GET",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new ProviderError(`ComfyUI 状态查询失败: HTTP ${res.status}`, "API_ERROR", "comfyui", res.status);
    }
    const history = (await res.json()) as Record<
      string,
      {
        status?: { status_str?: string; completed?: boolean };
        outputs?: Record<
          string,
          {
            videos?: Array<{ filename: string; subfolder?: string; type?: string }>;
            gifs?: Array<{ filename: string; subfolder?: string; type?: string }>;
          }
        >;
      }
    >;
    const entry = history[handle.taskId];
    if (!entry) {
      return { taskId: handle.taskId, provider: "comfyui", model: handle.model, status: "processing" };
    }
    if (entry.status?.status_str === "error") {
      return {
        taskId: handle.taskId,
        provider: "comfyui",
        model: handle.model,
        status: "failed",
        error: "ComfyUI LipSync workflow failed",
      };
    }
    for (const out of Object.values(entry.outputs ?? {})) {
      const file = out.videos?.[0] ?? out.gifs?.[0];
      if (file?.filename) {
        const qs = new URLSearchParams({
          filename: file.filename,
          subfolder: file.subfolder ?? "",
          type: file.type ?? "output",
        });
        return {
          taskId: handle.taskId,
          provider: "comfyui",
          model: handle.model,
          status: "completed",
          videoUrl: `${baseUrl}/view?${qs.toString()}`,
        };
      }
    }
    return { taskId: handle.taskId, provider: "comfyui", model: handle.model, status: "processing" };
  }

  // ---- WanGP ----
  const headers: Record<string, string> = config.apiKey?.trim()
    ? { Authorization: `Bearer ${config.apiKey.trim()}` }
    : {};
  const res = await fetchImpl(`${baseUrl}/api/v1/tasks/${encodeURIComponent(handle.taskId)}`, {
    method: "GET",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new ProviderError(`WanGP 状态查询失败: HTTP ${res.status}`, "API_ERROR", "wangp", res.status);
  }
  const payload = (await res.json()) as {
    status?: string;
    progress?: number;
    video_url?: string;
    output_url?: string;
    outputs?: string[];
    error?: string;
  };
  const s = (payload.status ?? "").toLowerCase();
  if (s === "completed" || s === "succeeded" || s === "done") {
    return {
      taskId: handle.taskId,
      provider: "wangp",
      model: handle.model,
      status: "completed",
      videoUrl: payload.video_url ?? payload.output_url ?? payload.outputs?.[0],
    };
  }
  if (s === "failed" || s === "error") {
    return {
      taskId: handle.taskId,
      provider: "wangp",
      model: handle.model,
      status: "failed",
      error: payload.error || "WanGP LipSync failed",
    };
  }
  return {
    taskId: handle.taskId,
    provider: "wangp",
    model: handle.model,
    status: s === "queued" || s === "pending" ? "pending" : "processing",
    ...(typeof payload.progress === "number" ? { progress: payload.progress } : {}),
  };
}

/** Poll until a submitted lip-sync task reaches a terminal state. */
export async function waitForLipSyncTask(
  handle: LipSyncTaskHandle,
  config: LipSyncRuntimeConfig = {},
  options: { intervalMs?: number; maxAttempts?: number } = {}
): Promise<LipSyncTaskStatus> {
  const intervalMs = options.intervalMs ?? 2500;
  const maxAttempts = options.maxAttempts ?? 180;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const st = await getLipSyncTaskStatus(handle, config);
    if (st.status === "completed" || st.status === "cancelled") return st;
    if (st.status === "failed") {
      const err = new ProviderError(
        `口型同步任务失败: ${st.error ?? "未知错误"}`,
        st.errorCode ?? "TASK_FAILED",
        handle.provider
      );
      err.taskId = handle.taskId;
      throw err;
    }
    if (intervalMs > 0) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
  const err = new ProviderError(
    `口型同步轮询超时（已尝试 ${maxAttempts} 次，任务 ${handle.taskId}）`,
    "POLL_TIMEOUT",
    handle.provider
  );
  err.taskId = handle.taskId;
  throw err;
}

/** Convenience wrapper combining submit + poll. */
export async function generateLipSyncVideo(
  request: LipSyncRequest,
  config: LipSyncRuntimeConfig = {},
  pollOpts?: { intervalMs?: number; maxAttempts?: number }
): Promise<LipSyncTaskStatus & { estimate: LipSyncCostEstimate }> {
  const handle = await submitLipSyncTask(request, config);
  const done = await waitForLipSyncTask(handle, config, pollOpts);
  return { ...done, estimate: handle.estimate };
}
