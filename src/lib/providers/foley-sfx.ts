/**
 * Tactile Product Foley SFX — Opt-In Video-to-Audio Adapter.
 *
 * Adds studio-grade product handling sound effects (pour/fizz, skincare bottle pump/click,
 * unboxing paper crinkle, fabric rustle, appliance click/hum) synchronized to product video frames.
 *
 * Supported engines & backends:
 * - **MMAudio**:
 *   - Cloud `fal-ai`: `fal-ai/mmaudio-v2`
 *   - Cloud `replicate`: `zsxkib/mmaudio`
 *   - Local $0 `comfyui`: `comfyui/mmaudio-v2`
 *   - Local $0 `wangp`: `wangp/mmaudio-v2`
 * - **HunyuanVideo-Foley**:
 *   - Local $0 `comfyui`: `comfyui/hunyuanvideo-foley`
 *
 * Opt-in safety:
 * - Never runs implicitly; caller must explicitly request Foley generation.
 * - Includes cost estimation, spend-cap gating, and local SSRF host validation (`redirect: "error"`).
 */

import { ProviderError } from "./base";
import {
  assertLocalVideoHostAllowed,
  classifyLocalVideoHost,
  type ComfyWorkflowGraph,
} from "./local-video";
import type { TaskStatusEnum } from "./types";

export type FoleyProvider = "fal-ai" | "replicate" | "comfyui" | "wangp";

export type FoleyEngine = "mmaudio" | "hunyuanvideo-foley";

export type ProductFoleyCategory =
  | "beverage"
  | "skincare"
  | "unboxing"
  | "apparel"
  | "appliance"
  | "food"
  | "jewelry"
  | "electronics"
  | "general";

export type FoleyIntensity = "subtle" | "balanced" | "asmr";

export interface FoleyModelSpec {
  id: string;
  name: string;
  engine: FoleyEngine;
  provider: FoleyProvider;
  /** Cloud USD per second of synthesized audio (0 for local $0 backends) */
  pricePerSecUsd: number;
  minChargeUsd: number;
  maxDurationSec: number;
  localZeroCost: boolean;
  minVramGb?: number;
  description: string;
}

export const FOLEY_MODELS: readonly FoleyModelSpec[] = [
  {
    id: "fal-ai/mmaudio-v2",
    name: "fal.ai · MMAudio v2",
    engine: "mmaudio",
    provider: "fal-ai",
    pricePerSecUsd: 0.005,
    minChargeUsd: 0.02,
    maxDurationSec: 30,
    localZeroCost: false,
    description: "Fast video-synchronized tactile Foley SFX via MMAudio v2 on fal.ai.",
  },
  {
    id: "zsxkib/mmaudio",
    name: "Replicate · MMAudio",
    engine: "mmaudio",
    provider: "replicate",
    pricePerSecUsd: 0.008,
    minChargeUsd: 0.03,
    maxDurationSec: 30,
    localZeroCost: false,
    description: "Video-to-audio Foley SFX via MMAudio on Replicate.",
  },
  {
    id: "comfyui/mmaudio-v2",
    name: "ComfyUI · MMAudio v2 (Local $0)",
    engine: "mmaudio",
    provider: "comfyui",
    pricePerSecUsd: 0,
    minChargeUsd: 0,
    maxDurationSec: 60,
    localZeroCost: true,
    minVramGb: 6,
    description: "Zero-cost local ComfyUI MMAudio v2 synchronized video-to-audio Foley.",
  },
  {
    id: "wangp/mmaudio-v2",
    name: "WanGP · MMAudio v2 (Local $0, 6GB VRAM)",
    engine: "mmaudio",
    provider: "wangp",
    pricePerSecUsd: 0,
    minChargeUsd: 0,
    maxDurationSec: 60,
    localZeroCost: true,
    minVramGb: 6,
    description: "Zero-cost low-VRAM WanGP MMAudio v2 Foley generator.",
  },
  {
    id: "comfyui/hunyuanvideo-foley",
    name: "ComfyUI · HunyuanVideo-Foley (Local $0)",
    engine: "hunyuanvideo-foley",
    provider: "comfyui",
    pricePerSecUsd: 0,
    minChargeUsd: 0,
    maxDurationSec: 60,
    localZeroCost: true,
    minVramGb: 8,
    description: "Zero-cost local Tencent HunyuanVideo-Foley for high-fidelity physical object acoustics.",
  },
];

// ==================== E-Commerce Product Foley Prompt Builder ====================

interface CategoryFoleyTemplate {
  cues: string;
  recommendedMixDb: number;
  defaultDurationSec: number;
  keywords: RegExp;
}

const CATEGORY_TEMPLATES: Record<ProductFoleyCategory, CategoryFoleyTemplate> = {
  beverage: {
    cues: "crisp liquid pour into glass, sparkling carbonated fizz and micro-bubbles, clear ice cubes clinking gently, crisp aluminum can tab pop",
    recommendedMixDb: -12,
    defaultDurationSec: 6,
    keywords:
      /\b(coffee|espresso|latte|tea|soda|sparkling|drink|beverage|juice|wine|beer|bottle|pour|fizz|matcha|cola|water)\b|咖啡|拿铁|气泡水|苏打|饮料|果汁|茶叶|冰块|倒水|冲泡|奶茶/i,
  },
  skincare: {
    cues: "frosted glass dropper unscrewing softly, clean airless skincare pump click, delicate cream serum dab, smooth luxury cap snap",
    recommendedMixDb: -14,
    defaultDurationSec: 6,
    keywords:
      /\b(serum|cream|lotion|toner|cleanser|sunscreen|spf|moisturizer|skincare|cosmetic|perfume|dropper|lip|makeup)\b|精华|面霜|乳液|防晒|护肤|香水|口红|粉底|按压泵|滴管|玻色因|烟酰胺/i,
  },
  unboxing: {
    cues: "crisp matte cardboard lid sliding off smoothly, delicate tissue paper crinkle, clean magnetic gift box snap, protective film peel",
    recommendedMixDb: -13,
    defaultDurationSec: 8,
    keywords:
      /\b(unbox|unboxing|package|packaging|box|gift|parcel|wrap|ribbon|seal)\b|开箱|礼盒|包装|拆箱|拆封|雪梨纸|磁吸盒/i,
  },
  apparel: {
    cues: "soft woven cotton and linen fabric rustle, smooth metal zipper glide, gentle garment drape and collar fold",
    recommendedMixDb: -16,
    defaultDurationSec: 6,
    keywords:
      /\b(shirt|dress|jacket|coat|hoodie|jeans|fabric|cotton|linen|silk|wool|sneaker|shoe|apparel|fashion|zipper)\b|连衣裙|衬衫|外套|卫衣|牛仔|面料|纯棉|真丝|穿搭|拉链|球鞋|服装/i,
  },
  appliance: {
    cues: "crisp tactile mechanical button click, quiet brushless motor hum, precision latch lock, subtle clean electronic chime",
    recommendedMixDb: -14,
    defaultDurationSec: 7,
    keywords:
      /\b(blender|dryer|vacuum|espresso machine|kettle|air fryer|toaster|fan|purifier|appliance|motor|steamer)\b|吹风机|吸尘器|空气炸锅|咖啡机|家电|水壶|破壁机|净化器|剃须刀|电机/i,
  },
  food: {
    cues: "crispy golden bite crunch, gentle warm pan sizzle, soft steam hiss, subtle ceramic plate tap",
    recommendedMixDb: -12,
    defaultDurationSec: 6,
    keywords:
      /\b(snack|chocolate|cookie|chips|bread|steak|noodle|sauce|food|crispy|crunch|sizzle)\b|零食|饼干|巧克力|薯片|牛排|烘焙|脆|酥|美食|调味/i,
  },
  jewelry: {
    cues: "delicate metallic clasp click, soft velvet jewelry case closure, faint crystalline chime",
    recommendedMixDb: -16,
    defaultDurationSec: 5,
    keywords:
      /\b(ring|necklace|bracelet|earring|watch|jewelry|diamond|gold|silver|clasp)\b|首饰|项链|戒指|手链|耳环|腕表|手表|珠宝/i,
  },
  electronics: {
    cues: "damped tactile switch click, crisp magnetic snap, anodized aluminum lid opening smoothly, subtle haptic tap",
    recommendedMixDb: -14,
    defaultDurationSec: 6,
    keywords:
      /\b(earbuds|headphones|phone|laptop|keyboard|camera|speaker|charger|magsafe|mouse|watch|tech|gadget)\b|耳机|键盘|相机|手机|充电宝|磁吸|音箱|数码|笔记本/i,
  },
  general: {
    cues: "clean close-mic studio product handling foley, subtle tactile surface contact, crisp natural acoustic room tone",
    recommendedMixDb: -15,
    defaultDurationSec: 6,
    keywords: /$^/,
  },
};

const INTENSITY_MODIFIER: Record<FoleyIntensity, { prefix: string; dbOffset: number }> = {
  subtle: {
    prefix: "Subtle realistic studio background foley,",
    dbOffset: -3,
  },
  balanced: {
    prefix: "Clean natural commercial product foley,",
    dbOffset: 0,
  },
  asmr: {
    prefix: "Hyper-detailed close-mic ASMR tactile product foley, crisp high-frequency transients,",
    dbOffset: +3,
  },
};

export interface ProductFoleyPromptInput {
  category?: ProductFoleyCategory;
  productName?: string;
  actionDescription?: string;
  intensity?: FoleyIntensity;
  /** Exclude human speech/music so Foley layers cleanly underneath voiceover & BGM (default true) */
  excludeSpeech?: boolean;
}

export interface ProductFoleyPromptResult {
  category: ProductFoleyCategory;
  prompt: string;
  negativePrompt: string;
  recommendedMixDb: number;
  recommendedDurationSec: number;
}

/** Infer the best e-commerce Foley category from a product name or visual shot description (EN + ZH). */
export function inferProductFoleyCategory(text?: string): ProductFoleyCategory {
  const sample = (text ?? "").trim();
  if (!sample) return "general";
  const ordered: ProductFoleyCategory[] = [
    "beverage",
    "skincare",
    "unboxing",
    "apparel",
    "appliance",
    "food",
    "jewelry",
    "electronics",
  ];
  for (const cat of ordered) {
    if (CATEGORY_TEMPLATES[cat].keywords.test(sample)) {
      return cat;
    }
  }
  return "general";
}

/**
 * Build a tailored tactile Foley prompt & negative prompt for commerce product shots.
 */
export function buildProductFoleyPrompt(
  input: ProductFoleyPromptInput = {}
): ProductFoleyPromptResult {
  const inferred = inferProductFoleyCategory(
    [input.productName, input.actionDescription].filter(Boolean).join(" ")
  );
  const category: ProductFoleyCategory =
    input.category && input.category !== "general" ? input.category : inferred;

  const template = CATEGORY_TEMPLATES[category] ?? CATEGORY_TEMPLATES.general;
  const intensity: FoleyIntensity = input.intensity ?? "balanced";
  const mod = INTENSITY_MODIFIER[intensity];

  const segments: string[] = [mod.prefix];
  if (input.actionDescription?.trim()) {
    segments.push(input.actionDescription.trim());
  }
  if (input.productName?.trim()) {
    segments.push(`product handling acoustics for ${input.productName.trim()}`);
  }
  segments.push(template.cues);
  segments.push("dry studio acoustic clarity, synced to visual motion");

  const excludeSpeech = input.excludeSpeech !== false;
  const negativePrompt = excludeSpeech
    ? "human speech, talking, voiceover, singing, background music, harsh clipping, wind noise, static hiss, room echo"
    : "harsh clipping, distortion, static hiss, muddy bass, room echo";

  return {
    category,
    prompt: segments.join(", "),
    negativePrompt,
    recommendedMixDb: template.recommendedMixDb + mod.dbOffset,
    recommendedDurationSec: template.defaultDurationSec,
  };
}

// ==================== Model Resolution & Cost Estimation ====================

export function listFoleyModels(filter?: {
  provider?: FoleyProvider;
  engine?: FoleyEngine;
}): FoleyModelSpec[] {
  return FOLEY_MODELS.filter((m) => {
    if (filter?.provider && m.provider !== filter.provider) return false;
    if (filter?.engine && m.engine !== filter.engine) return false;
    return true;
  });
}

export function resolveFoleyModel(params: {
  provider: FoleyProvider;
  engine?: FoleyEngine;
  model?: string;
}): FoleyModelSpec {
  const candidates = FOLEY_MODELS.filter((m) => m.provider === params.provider);
  if (candidates.length === 0) {
    throw new ProviderError(`不支持的音效生成平台: ${params.provider}`, "INVALID_PROVIDER", "foley-sfx");
  }
  if (params.model?.trim()) {
    const norm = params.model.trim().toLowerCase();
    const matched = candidates.find(
      (m) => m.id.toLowerCase() === norm || m.engine.toLowerCase() === norm
    );
    if (!matched) {
      throw new ProviderError(
        `平台 ${params.provider} 不支持音效模型 "${params.model}"。可选: ${candidates.map((c) => c.id).join(", ")}`,
        "UNKNOWN_MODEL",
        params.provider
      );
    }
    return matched;
  }
  if (params.engine) {
    const byEngine = candidates.find((m) => m.engine === params.engine);
    if (!byEngine) {
      throw new ProviderError(
        `引擎 ${params.engine} 不支持平台 ${params.provider}（可选平台: ${FOLEY_MODELS.filter((m) => m.engine === params.engine)
          .map((m) => m.provider)
          .join(", ")}）`,
        "UNSUPPORTED_ENGINE",
        params.provider
      );
    }
    return byEngine;
  }
  return candidates[0];
}

export interface FoleyCostEstimate {
  provider: FoleyProvider;
  engine: FoleyEngine;
  model: string;
  durationSec: number;
  unitUsdPerSec: number;
  estimatedUsd: number;
  maxUsd: number;
  localZeroCost: boolean;
  currency: "USD";
}

function roundUsd(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function estimateFoleyCostUsd(params: {
  provider: FoleyProvider;
  engine?: FoleyEngine;
  model?: string;
  durationSec: number;
}): FoleyCostEstimate {
  const spec = resolveFoleyModel(params);
  const durationSec = Math.max(1, Math.min(spec.maxDurationSec, Number.isFinite(params.durationSec) ? params.durationSec : 8));
  if (spec.localZeroCost) {
    return {
      provider: spec.provider,
      engine: spec.engine,
      model: spec.id,
      durationSec,
      unitUsdPerSec: 0,
      estimatedUsd: 0,
      maxUsd: 0,
      localZeroCost: true,
      currency: "USD",
    };
  }
  const raw = Math.max(spec.minChargeUsd, durationSec * spec.pricePerSecUsd);
  return {
    provider: spec.provider,
    engine: spec.engine,
    model: spec.id,
    durationSec,
    unitUsdPerSec: spec.pricePerSecUsd,
    estimatedUsd: roundUsd(raw),
    maxUsd: roundUsd(raw * 1.15),
    localZeroCost: false,
    currency: "USD",
  };
}

export interface FoleySpendCapCheck {
  allowed: boolean;
  exceeded: boolean;
  capUsd: number;
  estimatedMaxUsd: number;
  reason?: string;
}

export function checkFoleySpendCap(
  estimate: FoleyCostEstimate,
  spendCapUsd?: number,
  acknowledgeOverCap = false
): FoleySpendCapCheck {
  const cap = Number.isFinite(spendCapUsd) && (spendCapUsd ?? 0) > 0 ? Number(spendCapUsd) : 0;
  if (estimate.localZeroCost || cap === 0) {
    return { allowed: true, exceeded: false, capUsd: cap, estimatedMaxUsd: estimate.maxUsd };
  }
  const exceeded = estimate.maxUsd > cap;
  if (exceeded && !acknowledgeOverCap) {
    return {
      allowed: false,
      exceeded: true,
      capUsd: cap,
      estimatedMaxUsd: estimate.maxUsd,
      reason: `Estimated Foley SFX spend up to $${estimate.maxUsd.toFixed(3)} exceeds spend cap $${cap.toFixed(2)}.`,
    };
  }
  return { allowed: true, exceeded, capUsd: cap, estimatedMaxUsd: estimate.maxUsd };
}

// ==================== Request / Runtime / Two-Stage Adapter ====================

export interface FoleySfxRequest {
  provider: FoleyProvider;
  engine?: FoleyEngine;
  model?: string;
  /** Video URL or local filename for synchronized video-to-audio Foley */
  videoUrl: string;
  /** Explicit audio prompt; auto-built from category/productName/actionDescription when omitted */
  prompt?: string;
  negativePrompt?: string;
  category?: ProductFoleyCategory;
  productName?: string;
  actionDescription?: string;
  intensity?: FoleyIntensity;
  excludeSpeech?: boolean;
  durationSec?: number;
  cfgStrength?: number;
  steps?: number;
  seed?: number;
  spendCapUsd?: number;
  acknowledgeOverCap?: boolean;
  /** Optional custom ComfyUI workflow graph override */
  workflowTemplate?: ComfyWorkflowGraph;
}

export interface FoleyRuntimeConfig {
  apiKey?: string;
  baseUrl?: string;
  allowLan?: boolean;
  allowRemoteHost?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface FoleyTaskHandle {
  taskId: string;
  provider: FoleyProvider;
  engine: FoleyEngine;
  model: string;
  prompt: string;
  negativePrompt: string;
  status: TaskStatusEnum;
  statusUrl?: string;
  responseUrl?: string;
  audioUrl?: string;
  videoWithAudioUrl?: string;
  estimate: FoleyCostEstimate;
}

export interface FoleyTaskStatus {
  taskId: string;
  provider: FoleyProvider;
  engine: FoleyEngine;
  model: string;
  status: TaskStatusEnum;
  audioUrl?: string;
  videoWithAudioUrl?: string;
  error?: string;
  errorCode?: string;
}

function isLocalFoleyProvider(provider: FoleyProvider): boolean {
  return provider === "comfyui" || provider === "wangp";
}

function resolveFoleyBaseUrl(provider: FoleyProvider, config: FoleyRuntimeConfig): string {
  if (isLocalFoleyProvider(provider)) {
    const { normalizedBaseUrl } = assertLocalVideoHostAllowed(config.baseUrl, {
      allowLan: config.allowLan,
      allowRemoteHost: config.allowRemoteHost,
    });
    return normalizedBaseUrl.replace(/\/api\/v1\/generate$|\/wangp$/, "");
  }
  const fallback = provider === "fal-ai" ? "https://queue.fal.run" : "https://api.replicate.com/v1";
  const raw = (config.baseUrl?.trim() || fallback).replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ProviderError(`无效的音效服务地址: ${raw}`, "INVALID_BASE_URL", provider);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ProviderError("仅支持 https/http 协议", "INVALID_PROTOCOL", provider);
  }
  if (classifyLocalVideoHost(parsed.hostname) === "metadata_blocked") {
    throw new ProviderError(`目标地址被安全策略禁止 (${parsed.hostname})`, "HOST_BLOCKED", provider);
  }
  return raw;
}

/** Build a clean ComfyUI API graph for local MMAudio v2 or HunyuanVideo-Foley. */
export function buildComfyFoleyWorkflow(
  engine: FoleyEngine,
  params: {
    videoUrl: string;
    prompt: string;
    negativePrompt: string;
    durationSec: number;
    cfgStrength: number;
    steps: number;
    seed: number;
  }
): ComfyWorkflowGraph {
  if (engine === "hunyuanvideo-foley") {
    return {
      "1": {
        class_type: "VHS_LoadVideo",
        _meta: { title: "Source Product Clip" },
        inputs: { video: params.videoUrl },
      },
      "2": {
        class_type: "HunyuanVideoFoleyLoader",
        _meta: { title: "Load HunyuanVideo-Foley Model" },
        inputs: { model_name: "hunyuanvideo_foley_fp16.safetensors", offload_to_cpu: true },
      },
      "3": {
        class_type: "HunyuanVideoFoleySampler",
        _meta: { title: "Synthesize Product Foley" },
        inputs: {
          model: ["2", 0],
          images: ["1", 0],
          prompt: params.prompt,
          negative_prompt: params.negativePrompt,
          duration: params.durationSec,
          cfg_scale: params.cfgStrength,
          steps: params.steps,
          seed: params.seed,
        },
      },
      "4": {
        class_type: "SaveAudio",
        _meta: { title: "Save Foley Track" },
        inputs: { audio: ["3", 0], filename_prefix: "clipforge_hunyuan_foley" },
      },
    };
  }

  return {
    "1": {
      class_type: "VHS_LoadVideo",
      _meta: { title: "Source Product Clip" },
      inputs: { video: params.videoUrl },
    },
    "2": {
      class_type: "MMAudioModelLoader",
      _meta: { title: "Load MMAudio v2 Model" },
      inputs: { mmaudio_model: "mmaudio_large_44k_v2_fp16.safetensors", base_precision: "fp16" },
    },
    "3": {
      class_type: "MMAudioSampler",
      _meta: { title: "MMAudio Synchronized Video-to-Audio" },
      inputs: {
        mmaudio_model: ["2", 0],
        images: ["1", 0],
        prompt: params.prompt,
        negative_prompt: params.negativePrompt,
        duration: params.durationSec,
        cfg: params.cfgStrength,
        steps: params.steps,
        seed: params.seed,
      },
    },
    "4": {
      class_type: "SaveAudio",
      _meta: { title: "Save Foley Track" },
      inputs: { audio: ["3", 0], filename_prefix: "clipforge_mmaudio_foley" },
    },
  };
}

/** Stage 1 of 2: Submit a tactile product Foley SFX generation job. */
export async function submitFoleyTask(
  request: FoleySfxRequest,
  config: FoleyRuntimeConfig = {}
): Promise<FoleyTaskHandle> {
  if (!request.videoUrl?.trim()) {
    throw new ProviderError("缺少源视频地址 (videoUrl)", "MISSING_VIDEO", request.provider);
  }
  const spec = resolveFoleyModel({
    provider: request.provider,
    engine: request.engine,
    model: request.model,
  });

  const builtPrompt = buildProductFoleyPrompt({
    category: request.category,
    productName: request.productName,
    actionDescription: request.actionDescription,
    intensity: request.intensity,
    excludeSpeech: request.excludeSpeech,
  });
  const prompt = request.prompt?.trim() || builtPrompt.prompt;
  const negativePrompt = request.negativePrompt?.trim() || builtPrompt.negativePrompt;
  const durationSec = Math.max(
    1,
    Math.min(spec.maxDurationSec, request.durationSec ?? builtPrompt.recommendedDurationSec)
  );
  const cfgStrength = request.cfgStrength ?? 4.5;
  const steps = request.steps ?? 25;
  const seed = request.seed ?? 42;

  const estimate = estimateFoleyCostUsd({
    provider: spec.provider,
    engine: spec.engine,
    model: spec.id,
    durationSec,
  });
  const capCheck = checkFoleySpendCap(
    estimate,
    request.spendCapUsd,
    request.acknowledgeOverCap === true
  );
  if (!capCheck.allowed) {
    throw new ProviderError(
      capCheck.reason || "Foley SFX spend exceeds cap",
      "SPEND_CAP_EXCEEDED",
      spec.provider
    );
  }

  const baseUrl = resolveFoleyBaseUrl(spec.provider, config);
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 60000;

  if (!isLocalFoleyProvider(spec.provider) && !config.apiKey?.trim()) {
    throw new ProviderError(`云端音效平台 ${spec.provider} 缺少 API Key`, "MISSING_API_KEY", spec.provider);
  }

  // ---- fal.ai (MMAudio v2) ----
  if (spec.provider === "fal-ai") {
    const res = await fetchImpl(`${baseUrl}/${spec.id}`, {
      method: "POST",
      headers: {
        Authorization: `Key ${config.apiKey!.trim()}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        video_url: request.videoUrl,
        prompt,
        negative_prompt: negativePrompt,
        duration: durationSec,
        cfg_strength: cfgStrength,
        num_steps: steps,
        seed,
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ProviderError(
        `fal.ai MMAudio 提交失败: HTTP ${res.status}${detail ? ` - ${detail}` : ""}`,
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
      throw new ProviderError("fal.ai MMAudio 未返回 request_id", "NO_TASK_ID", "fal-ai");
    }
    return {
      taskId: `${spec.id}::${data.request_id}`,
      provider: "fal-ai",
      engine: spec.engine,
      model: spec.id,
      prompt,
      negativePrompt,
      status: "pending",
      statusUrl: data.status_url || `${baseUrl}/${spec.id}/requests/${data.request_id}/status`,
      responseUrl: data.response_url || `${baseUrl}/${spec.id}/requests/${data.request_id}`,
      estimate,
    };
  }

  // ---- Replicate (zsxkib/mmaudio) ----
  if (spec.provider === "replicate") {
    const res = await fetchImpl(`${baseUrl}/models/${spec.id}/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey!.trim()}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        input: {
          video: request.videoUrl,
          prompt,
          negative_prompt: negativePrompt,
          duration: durationSec,
          cfg_strength: cfgStrength,
          num_steps: steps,
          seed,
        },
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ProviderError(
        `Replicate MMAudio 提交失败: HTTP ${res.status}${detail ? ` - ${detail}` : ""}`,
        "API_ERROR",
        "replicate",
        res.status
      );
    }
    const pred = (await res.json()) as { id?: string };
    if (!pred.id) {
      throw new ProviderError("Replicate MMAudio 未返回 prediction id", "NO_TASK_ID", "replicate");
    }
    return {
      taskId: pred.id,
      provider: "replicate",
      engine: spec.engine,
      model: spec.id,
      prompt,
      negativePrompt,
      status: "pending",
      estimate,
    };
  }

  // ---- Local ComfyUI (MMAudio v2 / HunyuanVideo-Foley) ----
  if (spec.provider === "comfyui") {
    const workflow =
      request.workflowTemplate ??
      buildComfyFoleyWorkflow(spec.engine, {
        videoUrl: request.videoUrl,
        prompt,
        negativePrompt,
        durationSec,
        cfgStrength,
        steps,
        seed,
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
        client_id: `clipforge-foley-${crypto.randomUUID().slice(0, 8)}`,
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ProviderError(
        `ComfyUI Foley 提交失败: HTTP ${res.status}${detail ? ` - ${detail}` : ""}`,
        "API_ERROR",
        "comfyui",
        res.status
      );
    }
    const data = (await res.json()) as { prompt_id?: string };
    if (!data.prompt_id) {
      throw new ProviderError("ComfyUI Foley 未返回 prompt_id", "NO_TASK_ID", "comfyui");
    }
    return {
      taskId: data.prompt_id,
      provider: "comfyui",
      engine: spec.engine,
      model: spec.id,
      prompt,
      negativePrompt,
      status: "pending",
      estimate,
    };
  }

  // ---- Local WanGP (MMAudio v2) ----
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
      model: "mmaudio",
      task_type: "video_to_audio",
      video_url: request.videoUrl,
      prompt,
      negative_prompt: negativePrompt,
      duration: durationSec,
      cfg_strength: cfgStrength,
      steps,
      seed,
      quantization: "int8",
      offload_model: true,
    }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new ProviderError(
      `WanGP MMAudio 提交失败: HTTP ${res.status}${detail ? ` - ${detail}` : ""}`,
      "API_ERROR",
      "wangp",
      res.status
    );
  }
  const data = (await res.json()) as {
    task_id?: string;
    id?: string;
    status?: string;
    audio_url?: string;
    video_url?: string;
    output_url?: string;
  };
  const audioUrl = data.audio_url;
  const videoWithAudioUrl = data.video_url ?? data.output_url;
  const taskId = data.task_id ?? data.id ?? (audioUrl || videoWithAudioUrl ? `wangp-foley-${crypto.randomUUID().slice(0, 8)}` : "");
  if (!taskId) {
    throw new ProviderError("WanGP MMAudio 未返回任务 ID", "NO_TASK_ID", "wangp");
  }
  return {
    taskId,
    provider: "wangp",
    engine: spec.engine,
    model: spec.id,
    prompt,
    negativePrompt,
    status:
      (audioUrl || videoWithAudioUrl) &&
      (!data.status || ["completed", "succeeded", "done"].includes(data.status.toLowerCase()))
        ? "completed"
        : "pending",
    ...(audioUrl ? { audioUrl } : {}),
    ...(videoWithAudioUrl ? { videoWithAudioUrl } : {}),
    estimate,
  };
}

/** Stage 2 of 2: Query Foley SFX generation status. */
export async function getFoleyTaskStatus(
  handle: Pick<
    FoleyTaskHandle,
    "taskId" | "provider" | "engine" | "model" | "statusUrl" | "responseUrl" | "audioUrl" | "videoWithAudioUrl"
  >,
  config: FoleyRuntimeConfig = {}
): Promise<FoleyTaskStatus> {
  if (handle.audioUrl || handle.videoWithAudioUrl) {
    return {
      taskId: handle.taskId,
      provider: handle.provider,
      engine: handle.engine,
      model: handle.model,
      status: "completed",
      ...(handle.audioUrl ? { audioUrl: handle.audioUrl } : {}),
      ...(handle.videoWithAudioUrl ? { videoWithAudioUrl: handle.videoWithAudioUrl } : {}),
    };
  }

  const baseUrl = resolveFoleyBaseUrl(handle.provider, config);
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 30000;

  if (handle.provider === "fal-ai") {
    const [modelFromId, reqId] = handle.taskId.includes("::")
      ? handle.taskId.split("::")
      : [handle.model, handle.taskId];
    const statusUrl = handle.statusUrl || `${baseUrl}/${modelFromId}/requests/${reqId}/status`;
    const responseUrl = handle.responseUrl || `${baseUrl}/${modelFromId}/requests/${reqId}`;
    const headers = { Authorization: `Key ${(config.apiKey ?? "").trim()}` };

    const stRes = await fetchImpl(statusUrl, { method: "GET", headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!stRes.ok) {
      throw new ProviderError(`fal.ai Foley 状态查询失败: HTTP ${stRes.status}`, "API_ERROR", "fal-ai", stRes.status);
    }
    const stJson = (await stRes.json()) as { status?: string; error?: string };
    const st = (stJson.status ?? "").toUpperCase();
    if (st === "COMPLETED") {
      const rRes = await fetchImpl(responseUrl, { method: "GET", headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!rRes.ok) {
        throw new ProviderError(`fal.ai Foley 获取结果失败: HTTP ${rRes.status}`, "API_ERROR", "fal-ai", rRes.status);
      }
      const result = (await rRes.json()) as {
        video?: { url?: string };
        audio?: { url?: string };
        audio_url?: string;
        video_url?: string;
      };
      return {
        taskId: handle.taskId,
        provider: "fal-ai",
        engine: handle.engine,
        model: handle.model,
        status: "completed",
        ...(result.audio?.url || result.audio_url ? { audioUrl: result.audio?.url ?? result.audio_url } : {}),
        ...(result.video?.url || result.video_url ? { videoWithAudioUrl: result.video?.url ?? result.video_url } : {}),
      };
    }
    if (st === "FAILED" || st === "ERROR") {
      return {
        taskId: handle.taskId,
        provider: "fal-ai",
        engine: handle.engine,
        model: handle.model,
        status: "failed",
        error: stJson.error || "fal.ai Foley 任务失败",
      };
    }
    return {
      taskId: handle.taskId,
      provider: "fal-ai",
      engine: handle.engine,
      model: handle.model,
      status: st === "IN_QUEUE" ? "pending" : "processing",
    };
  }

  if (handle.provider === "replicate") {
    const res = await fetchImpl(`${baseUrl}/predictions/${encodeURIComponent(handle.taskId)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${(config.apiKey ?? "").trim()}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new ProviderError(`Replicate Foley 查询失败: HTTP ${res.status}`, "API_ERROR", "replicate", res.status);
    }
    const pred = (await res.json()) as {
      status?: string;
      output?: string | string[] | null;
      error?: string | null;
    };
    const st = (pred.status ?? "").toLowerCase();
    if (st === "succeeded") {
      const urls = Array.isArray(pred.output) ? pred.output : pred.output ? [pred.output] : [];
      const audioUrl = urls.find((u) => /\.(wav|mp3|flac|ogg)(\?|$)/i.test(u));
      const videoWithAudioUrl = urls.find((u) => /\.(mp4|webm|mov)(\?|$)/i.test(u)) ?? (!audioUrl ? urls[0] : undefined);
      return {
        taskId: handle.taskId,
        provider: "replicate",
        engine: handle.engine,
        model: handle.model,
        status: "completed",
        ...(audioUrl ? { audioUrl } : {}),
        ...(videoWithAudioUrl ? { videoWithAudioUrl } : {}),
      };
    }
    if (st === "failed" || st === "canceled") {
      return {
        taskId: handle.taskId,
        provider: "replicate",
        engine: handle.engine,
        model: handle.model,
        status: st === "canceled" ? "cancelled" : "failed",
        error: pred.error ?? undefined,
      };
    }
    return {
      taskId: handle.taskId,
      provider: "replicate",
      engine: handle.engine,
      model: handle.model,
      status: st === "starting" ? "pending" : "processing",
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
      throw new ProviderError(`ComfyUI Foley 状态查询失败: HTTP ${res.status}`, "API_ERROR", "comfyui", res.status);
    }
    const history = (await res.json()) as Record<
      string,
      {
        status?: { status_str?: string; completed?: boolean };
        outputs?: Record<
          string,
          {
            audio?: Array<{ filename: string; subfolder?: string; type?: string }>;
            videos?: Array<{ filename: string; subfolder?: string; type?: string }>;
          }
        >;
      }
    >;
    const entry = history[handle.taskId];
    if (!entry) {
      return {
        taskId: handle.taskId,
        provider: "comfyui",
        engine: handle.engine,
        model: handle.model,
        status: "processing",
      };
    }
    if (entry.status?.status_str === "error") {
      return {
        taskId: handle.taskId,
        provider: "comfyui",
        engine: handle.engine,
        model: handle.model,
        status: "failed",
        error: "ComfyUI Foley workflow failed",
      };
    }
    for (const out of Object.values(entry.outputs ?? {})) {
      const audioFile = out.audio?.[0];
      const videoFile = out.videos?.[0];
      if (audioFile?.filename || videoFile?.filename) {
        const makeUrl = (f: { filename: string; subfolder?: string; type?: string }) => {
          const qs = new URLSearchParams({
            filename: f.filename,
            subfolder: f.subfolder ?? "",
            type: f.type ?? "output",
          });
          return `${baseUrl}/view?${qs.toString()}`;
        };
        return {
          taskId: handle.taskId,
          provider: "comfyui",
          engine: handle.engine,
          model: handle.model,
          status: "completed",
          ...(audioFile?.filename ? { audioUrl: makeUrl(audioFile) } : {}),
          ...(videoFile?.filename ? { videoWithAudioUrl: makeUrl(videoFile) } : {}),
        };
      }
    }
    return {
      taskId: handle.taskId,
      provider: "comfyui",
      engine: handle.engine,
      model: handle.model,
      status: "processing",
    };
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
    throw new ProviderError(`WanGP Foley 状态查询失败: HTTP ${res.status}`, "API_ERROR", "wangp", res.status);
  }
  const payload = (await res.json()) as {
    status?: string;
    audio_url?: string;
    video_url?: string;
    output_url?: string;
    error?: string;
  };
  const s = (payload.status ?? "").toLowerCase();
  if (s === "completed" || s === "succeeded" || s === "done") {
    return {
      taskId: handle.taskId,
      provider: "wangp",
      engine: handle.engine,
      model: handle.model,
      status: "completed",
      ...(payload.audio_url ? { audioUrl: payload.audio_url } : {}),
      ...(payload.video_url || payload.output_url
        ? { videoWithAudioUrl: payload.video_url ?? payload.output_url }
        : {}),
    };
  }
  if (s === "failed" || s === "error") {
    return {
      taskId: handle.taskId,
      provider: "wangp",
      engine: handle.engine,
      model: handle.model,
      status: "failed",
      error: payload.error || "WanGP Foley failed",
    };
  }
  return {
    taskId: handle.taskId,
    provider: "wangp",
    engine: handle.engine,
    model: handle.model,
    status: s === "queued" || s === "pending" ? "pending" : "processing",
  };
}

export async function waitForFoleyTask(
  handle: FoleyTaskHandle,
  config: FoleyRuntimeConfig = {},
  options: { intervalMs?: number; maxAttempts?: number } = {}
): Promise<FoleyTaskStatus> {
  const intervalMs = options.intervalMs ?? 2000;
  const maxAttempts = options.maxAttempts ?? 120;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const st = await getFoleyTaskStatus(handle, config);
    if (st.status === "completed" || st.status === "cancelled") return st;
    if (st.status === "failed") {
      const err = new ProviderError(
        `音效生成失败: ${st.error ?? "未知错误"}`,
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
  const err = new ProviderError(`音效轮询超时 (${handle.taskId})`, "POLL_TIMEOUT", handle.provider);
  err.taskId = handle.taskId;
  throw err;
}

/** Full opt-in Video-to-Audio Foley SFX generation helper (submit + poll). */
export async function generateFoleySfx(
  request: FoleySfxRequest,
  config: FoleyRuntimeConfig = {},
  pollOpts?: { intervalMs?: number; maxAttempts?: number }
): Promise<FoleyTaskStatus & { prompt: string; negativePrompt: string; estimate: FoleyCostEstimate }> {
  const handle = await submitFoleyTask(request, config);
  const done = await waitForFoleyTask(handle, config, pollOpts);
  return {
    ...done,
    prompt: handle.prompt,
    negativePrompt: handle.negativePrompt,
    estimate: handle.estimate,
  };
}
