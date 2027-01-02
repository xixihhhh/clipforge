/**
 * Zero-Spend Provider Offline Sandbox Preflight (100% Offline, Browser + Node Safe).
 *
 * Built on Wave-6's `OpenAIMediaProvider` / `MediaInputs` contract (`src/lib/providers/openai-media-input.ts`),
 * this module lets users inspect every ClipForge media provider's security posture and dry-run
 * parameter validation completely offline — zero network requests, zero paid API calls:
 *   - Fixed-host domain lock (`lxmone`, `openrouter`, `imagineart`) & SSRF host rules
 *   - Redirect stripping (`redirect: "error"` on dispatch, Bearer stripped on cross-origin signed CDN)
 *   - Billing idempotency protection (`Idempotency-Key`, zero auto-retry on POST, durable `ai_tasks`)
 *   - Exact model parameter ranges & live offline payload compilation via `MediaInputs`
 */
import { LXMONE_BASE_URL, LXMONE_IMAGE_SPECS, LXMONE_VIDEO_SPECS } from "@/lib/lxmone-models";
import { OPENROUTER_BASE_URL, openRouterVideoSpec } from "@/lib/openrouter-models-bridge";
import { ProviderError } from "@/lib/providers/base";
import { cleanHttps, MediaInputs, type OpenAIMediaDefinition } from "@/lib/providers/openai-media-input";
import type { GenerationMode, ImageOptions, MediaType, ModelLifecycle, VideoOptions } from "@/lib/providers/types";

export type HostPolicyKind = "fixed-host" | "https-customizable" | "explicit-gateway" | "local-loopback";

const CATALOG_AS_OF = "2027-01-02";
const SORA_RETIRED_RE = /^(?:openai\/)?sora(?:[-_.:]|$)/i;

export interface SandboxModelSpec {
  id: string;
  name: string;
  mediaType: MediaType;
  modes: GenerationMode[];
  minSeconds?: number;
  maxSeconds?: number;
  defaultSeconds?: number;
  resolutions: string[];
  aspectRatios: string[];
  fps?: number;
  maxRefImages: number;
  maxRefVideos: number;
  maxRefAudios: number;
  maxRefTotal: number;
  allowsBase64Images: boolean;
  audioMode: "toggle" | "always" | "none";
  videoEdit?: boolean;
  videoExtend?: boolean;
  asOf?: string;
  lifecycle?: ModelLifecycle;
  replacementModelId?: string;
  deprecationNote?: { zh: string; en: string };
  notes: { zh: string; en: string };
}

export interface ProviderSandboxProfile {
  id: string;
  displayName: string;
  adapterFamily: "openai-media-base" | "fixed-host-custom" | "gateway" | "standard-rest" | "local-gpu";
  hostPolicy: HostPolicyKind;
  fixedHostLock: boolean;
  pinnedBaseUrl: string;
  redirectPolicy: {
    dispatch: "error";
    contentDownload: "error" | "single-hop-strip-auth";
    stripsBearerOnCrossOrigin: boolean;
    summary: { zh: string; en: string };
  };
  idempotency: {
    idempotencyKeyHeader: boolean;
    autoRetryOnPost: false;
    durableTaskRecovery: boolean;
    keyRedactionInErrors: boolean;
    summary: { zh: string; en: string };
  };
  models: SandboxModelSpec[];
}

export interface ProviderSandboxCheckInput {
  providerId: string;
  mediaType: MediaType;
  modelId: string;
  mode: GenerationMode;
  prompt: string;
  negativePrompt?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  audioEnabled?: boolean;
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  referenceImageUrls?: string[];
  referenceVideoUrls?: string[];
  referenceAudioUrls?: string[];
  customBaseUrl?: string;
  idempotencyKey?: string;
  seed?: number;
  fps?: number;
}

export interface SandboxSecurityCheckItem {
  id: "host-lock" | "redirect-strip" | "idempotency" | "param-validation";
  status: "pass" | "warn" | "blocked" | "fail";
  title: { zh: string; en: string };
  detail: { zh: string; en: string };
}

export interface ProviderSandboxCheckResult {
  ok: boolean;
  sandboxMode: "offline-zero-spend";
  networkCalls: 0;
  estimatedSpendUsd: 0;
  providerId: string;
  modelId: string;
  mediaType: MediaType;
  effectiveEndpoint: string;
  previewFingerprint: string;
  idempotencyKey: string;
  checks: SandboxSecurityCheckItem[];
  compiledPayload?: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: { zh: string; en: string };
}

const LXMONE_DEFINITION: OpenAIMediaDefinition = {
  name: "lxmone",
  displayName: "lxmone.xyz",
  baseUrl: LXMONE_BASE_URL,
  images: LXMONE_IMAGE_SPECS,
  videos: LXMONE_VIDEO_SPECS,
  imageSizes: {
    "1:1": "1024x1024",
    "16:9": "1920x1080",
    "9:16": "1080x1920",
    "4:3": "1440x1080",
    "3:4": "1080x1440",
    "21:9": "2560x1080",
  },
};

const OPENAI_MEDIA_DEFINITIONS: Readonly<Record<string, OpenAIMediaDefinition>> = {
  lxmone: LXMONE_DEFINITION,
};

function lxmoneModels(): SandboxModelSpec[] {
  const images: SandboxModelSpec[] = Object.values(LXMONE_IMAGE_SPECS).map((spec) => ({
    id: spec.id,
    name: spec.name,
    mediaType: "image",
    modes: spec.maxRefImages > 0 ? ["text-to-image", "image-to-image"] : ["text-to-image"],
    resolutions: ["1024x1024", "1920x1080", "1080x1920"],
    aspectRatios: Object.keys(LXMONE_DEFINITION.imageSizes),
    maxRefImages: spec.maxRefImages,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefTotal: spec.maxRefImages,
    allowsBase64Images: spec.allowsBase64Images,
    audioMode: "none",
    asOf: CATALOG_AS_OF,
    lifecycle: "active",
    notes: { zh: spec.description, en: spec.description },
  }));
  const videos: SandboxModelSpec[] = Object.values(LXMONE_VIDEO_SPECS).map((spec) => ({
    id: spec.id,
    name: spec.name,
    mediaType: "video",
    modes: spec.multiReferenceCapable
      ? ["text-to-video", "image-to-video", "video-to-video"]
      : ["text-to-video", "image-to-video"],
    minSeconds: spec.minSeconds,
    maxSeconds: spec.maxSeconds,
    defaultSeconds: spec.defaultSeconds,
    resolutions: [...spec.resolutions],
    aspectRatios: [...spec.aspectRatios],
    maxRefImages: spec.maxRefImages,
    maxRefVideos: spec.maxRefVideos,
    maxRefAudios: spec.maxRefAudios,
    maxRefTotal: spec.maxRefTotal,
    allowsBase64Images: spec.allowsBase64Images,
    audioMode: spec.audioMode,
    asOf: CATALOG_AS_OF,
    lifecycle: "active",
    notes: { zh: spec.description, en: spec.description },
  }));
  return [...images, ...videos];
}

export const PROVIDER_SANDBOX_PROFILES: readonly ProviderSandboxProfile[] = [
  {
    id: "lxmone",
    displayName: "lxmone.xyz",
    adapterFamily: "openai-media-base",
    hostPolicy: "fixed-host",
    fixedHostLock: true,
    pinnedBaseUrl: LXMONE_BASE_URL,
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "single-hop-strip-auth",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "POST/GET 强制 redirect:error；下载成片最多解析 1 跳重定向并校验公网 IP，跨域签名 CDN 自动剥离 Bearer 密钥",
        en: "POST/GET enforce redirect:error; content download resolves at most 1 public HTTPS hop and strips Bearer auth on cross-origin CDNs",
      },
    },
    idempotency: {
      idempotencyKeyHeader: true,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "强制发送 Idempotency-Key、单次提交零自动重试、任务单号写入 ai_tasks 断点恢复、报错自动脱敏密钥",
        en: "Sends Idempotency-Key, zero auto-retry on POST, durable ai_tasks recovery, and redacts API keys from error details",
      },
    },
    models: lxmoneModels(),
  },
  {
    id: "openrouter",
    displayName: "OpenRouter",
    adapterFamily: "fixed-host-custom",
    hostPolicy: "fixed-host",
    fixedHostLock: true,
    pinnedBaseUrl: OPENROUTER_BASE_URL,
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "single-hop-strip-auth",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "固定锁定 https://openrouter.ai/api/v1；认证下载禁止重定向，签名输出地址剥离认证头并过 SSRF 公网校验",
        en: "Pinned to https://openrouter.ai/api/v1; authenticated fetches forbid redirects and signed outputs strip auth with SSRF checks",
      },
    },
    idempotency: {
      idempotencyKeyHeader: false,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "dryRun 预览摘要绑定提交参数、POST 零自动重试、任务编号入库支持恢复查询",
        en: "Binds dry-run preview key to exact request inputs, zero auto-retry on POST, durable ai_tasks lookup",
      },
    },
    models: [
      {
        id: "openai/gpt-image-2",
        name: "GPT Image 2 (OpenRouter)",
        mediaType: "image",
        modes: ["text-to-image", "image-to-image"],
        resolutions: ["1024x1024", "1080x1920", "1920x1080"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 16,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 16,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "支持文生图与最多 16 张参考图编辑", en: "Text-to-image and editing with up to 16 reference images" },
      },
      {
        id: "google/gemini-nano-banana-3",
        name: "Nano Banana 3 (OpenRouter)",
        mediaType: "image",
        modes: ["text-to-image", "image-to-image"],
        resolutions: ["1024x1024", "1080x1920", "1920x1080"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 14,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 14,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "Google 2026-12 新一代生图模型，最多 14 张参考图", en: "Google next-gen image model with up to 14 reference images" },
      },
      {
        id: "alibaba/happywan",
        name: "Alibaba HappyWan (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 45,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"],
        fps: 24,
        maxRefImages: 50,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 50,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "阿里 HappyWan 旗舰：最长 45 秒连续长镜头、480p/720p/1080p 24fps、30+ 语种原生音画，支持首尾帧与最多 50 张参考图（25,000 字 Prompt）",
          en: "Alibaba HappyWan flagship: up to 45s continuous shots, 480p/720p/1080p 24fps, 30+ languages native audio, first/last frames or up to 50 ref images",
        },
      },
      {
        id: "alibaba/happywan-prime",
        name: "Alibaba HappyWan Prime (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 45,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"],
        fps: 24,
        maxRefImages: 50,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 50,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "HappyWan 加速旗舰版，4–45 秒 480p/720p/1080p 24fps 原生音画，最多 50 张参考图",
          en: "Fast HappyWan Prime tier: 4-45s 480p/720p/1080p 24fps native audio, up to 50 ref images",
        },
      },
      {
        id: "meta/muse-video-2",
        name: "Meta Muse Video 2 (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        fps: 24,
        maxRefImages: 20,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 20,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "720p 24fps、$0.08/s、4–30 秒原生音频，支持首尾帧或最多 20 张参考图（强制 720p）",
          en: "720p 24fps ($0.08/s), 4-30s native audio, first/last frames or up to 20 reference images (720p only)",
        },
      },
      {
        id: "bytedance/seedance-2.6",
        name: "Seedance 2.6 (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 30,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 30,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "4–30 秒原生音频，支持首尾帧或最多 30 张参考图", en: "4-30s native audio, first/last frames or up to 30 reference images" },
      },
      {
        id: "bytedance/seedance-2.6-flash",
        name: "Seedance 2.6 Flash (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 10,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 10,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "Seedance 2.6 快速版，4–30 秒，最多 10 张参考图", en: "Fast Seedance 2.6 variant, 4-30s, up to 10 reference images" },
      },
      {
        id: "alibaba/wan-3.0",
        name: "Wan 3.0 (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 5,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 10,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 10,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "万相 3.0，5–30 秒原生音频，支持首尾帧或最多 10 张参考图", en: "Wan 3.0, 5-30s native audio, first/last frames or up to 10 references" },
      },
      {
        id: "google/veo-3.1",
        name: "Veo 3.1 (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 8,
        defaultSeconds: 4,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 2,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 2,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "仅支持 4 / 6 / 8 秒离散时长，支持首尾帧与原生音频", en: "Discrete 4 / 6 / 8 second durations with first/last frame and audio" },
      },
      {
        id: "google/veo-3.1-fast",
        name: "Veo 3.1 Fast (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 8,
        defaultSeconds: 4,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 2,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 2,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "仅支持 4 / 6 / 8 秒离散时长，支持首尾帧", en: "Discrete 4 / 6 / 8 second durations with first/last frame support" },
      },
      {
        id: "bytedance/seedance-2.0",
        name: "Seedance 2.0 (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 15,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 9,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 9,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "legacy",
        replacementModelId: "bytedance/seedance-2.6",
        notes: { zh: "上代 Seedance 2.0（4–15 秒、最多 9 参考图），建议升级 Seedance 2.6", en: "Legacy Seedance 2.0 (4-15s, up to 9 refs); prefer Seedance 2.6" },
      },
      {
        id: "x-ai/grok-imagine-video",
        name: "Grok Imagine Video (OpenRouter)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 1,
        maxSeconds: 15,
        defaultSeconds: 5,
        resolutions: ["720p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 1,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 1,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "legacy",
        replacementModelId: "meta/muse-video-2",
        notes: { zh: "固定 720p，仅支持单首帧（不支持尾帧）", en: "720p only, single first-frame reference (no last frame)" },
      },
    ],
  },
  {
    id: "fal-ai",
    displayName: "fal.ai",
    adapterFamily: "standard-rest",
    hostPolicy: "https-customizable",
    fixedHostLock: false,
    pinnedBaseUrl: "https://queue.fal.run",
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "error",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "队列提交与状态查询走 HTTPS 公网校验；Key 仅发往 queue.fal.run，不跟随跨站重定向",
        en: "Queue dispatch and status polling enforce public HTTPS and reject cross-origin redirects",
      },
    },
    idempotency: {
      idempotencyKeyHeader: false,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "提交前本地拦截参考数与时长超限，POST 零自动重试，request_id 持久化防重复扣费",
        en: "Pre-validates reference quotas and durations offline, zero POST retries, durable request_id recovery",
      },
    },
    models: [
      {
        id: "alibaba/happy-wan/image-to-video",
        name: "Alibaba HappyWan Image/Ref (fal.ai)",
        mediaType: "video",
        modes: ["image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 45,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"],
        fps: 24,
        maxRefImages: 50,
        maxRefVideos: 10,
        maxRefAudios: 10,
        maxRefTotal: 70,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "阿里 HappyWan 旗舰：最长 45 秒、480p/720p/1080p 24fps、30+ 语种原生音画、最高 70 参考（50 图+10 视频+10 音频），支持视频编辑与续拍",
          en: "Alibaba HappyWan flagship: up to 45s, 480p/720p/1080p 24fps, 30+ languages native audio, up to 70 refs (50 img + 10 vid + 10 aud), video-edit & video-extend",
        },
      },
      {
        id: "alibaba/happy-wan/text-to-video",
        name: "Alibaba HappyWan Text-to-Video (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video"],
        minSeconds: 4,
        maxSeconds: 45,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"],
        fps: 24,
        maxRefImages: 0,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 0,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "HappyWan 文生视频，4–45 秒 480p/720p/1080p 24fps 原生音画，25,000 字 Prompt 上限",
          en: "HappyWan text-to-video, 4-45s 480p/720p/1080p 24fps native audio, 25,000-char prompt limit",
        },
      },
      {
        id: "sand-ai/magi-2.5/reference-to-video",
        name: "MAGI-2.5 Reference / Edit (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 8,
        resolutions: ["1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "21:9"],
        fps: 25,
        maxRefImages: 50,
        maxRefVideos: 10,
        maxRefAudios: 10,
        maxRefTotal: 70,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "Sand.ai MAGI-2.5 托管旗舰：4–30s、原生 1080p 25fps、单 pass 同步对白/Foley/环境音/配乐、最高 70 参考（50 图+10 视频+10 音频），支持视频编辑与前后向续拍",
          en: "Sand.ai MAGI-2.5 flagship: 4-30s, native 1080p 25fps, single-pass dialogue/Foley/ambient/score audio, up to 70 refs (50 img + 10 vid + 10 aud), video-edit & video-extend",
        },
      },
      {
        id: "sand-ai/magi-2.5/text-to-video",
        name: "MAGI-2.5 Text-to-Video (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 8,
        resolutions: ["1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "21:9"],
        fps: 25,
        maxRefImages: 0,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 0,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "MAGI-2.5 文生视频，4–30s 原生 1080p 25fps 与同步音频", en: "MAGI-2.5 text-to-video, 4-30s native 1080p 25fps with synced audio" },
      },
      {
        id: "sand-ai/magi-2/reference-to-video",
        name: "MAGI-2 Reference (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 8,
        resolutions: ["1080p"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        fps: 25,
        maxRefImages: 20,
        maxRefVideos: 20,
        maxRefAudios: 20,
        maxRefTotal: 20,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "Sand.ai MAGI-2：4–30s、1080p 25fps、44.1kHz 原生音频，最多 20 个混合参考",
          en: "Sand.ai MAGI-2: 4-30s, 1080p 25fps, 44.1kHz native audio, up to 20 mixed references",
        },
      },
      {
        id: "meta/muse-video-2/image-to-video",
        name: "Meta Muse Video 2 (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        fps: 24,
        maxRefImages: 20,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 20,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "720p 24fps 原生音频，4–30 秒，最多 20 参考图/首尾帧", en: "720p 24fps native audio, 4-30s, up to 20 reference images or first/last frame" },
      },
      {
        id: "fal-ai/veo3.1",
        name: "Veo 3.1 (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 8,
        defaultSeconds: 4,
        resolutions: ["720p", "1080p", "4k"],
        aspectRatios: ["16:9", "9:16"],
        maxRefImages: 2,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 2,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "Google Veo 3.1，4/6/8 秒原生对话与音效，最高 4K", en: "Google Veo 3.1, 4/6/8s native dialogue and audio, up to 4K" },
      },
      {
        id: "alibaba/wan-3.0/text-to-video",
        name: "Wan 3.0 (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 5,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
        maxRefImages: 10,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 10,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "阿里万相 3.0，5–30 秒原生 1080p 音画同步", en: "Alibaba Wan 3.0, 5-30s native 1080p audio-video" },
      },
      {
        id: "fal-ai/ltx-2.5/text-to-video/fast",
        name: "LTX-2.5 Fast (fal.ai · 20s / 1440p / 多镜头)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 20,
        defaultSeconds: 6,
        resolutions: ["720p", "1080p", "1440p"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        maxRefImages: 1,
        maxRefVideos: 0,
        maxRefAudios: 1,
        maxRefTotal: 2,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "Lightricks LTX-2.5 Fast（ltx-2.5-fast）：最高 20 秒、最高 1440p、原生多镜头叙事与 Audio-to-Video 音频驱动",
          en: "Lightricks LTX-2.5 Fast (ltx-2.5-fast): up to 20s, up to 1440p, native multi-shot storytelling & Audio-to-Video",
        },
      },
      {
        id: "fal-ai/ltx-2.5/text-to-video/pro",
        name: "LTX-2.5 Pro (fal.ai · 10s / DFR 精细细节)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 10,
        defaultSeconds: 6,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        maxRefImages: 1,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 1,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "Lightricks LTX-2.5 Pro（ltx-2.5-pro）：最高 10 秒、720p/1080p、DFR 精细细节与高保真画面文字",
          en: "Lightricks LTX-2.5 Pro (ltx-2.5-pro): up to 10s, 720p/1080p, DFR fine detail & legible on-screen text",
        },
      },
      {
        id: "fal-ai/ltx-2/text-to-video/fast",
        name: "LTX-2 Fast (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video"],
        minSeconds: 6,
        maxSeconds: 20,
        defaultSeconds: 6,
        resolutions: ["720p", "1080p", "4k"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        maxRefImages: 0,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 0,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "Lightricks LTX-2 Fast，6–20 秒极速原生音频视频", en: "Lightricks LTX-2 Fast, 6-20s fast native audio-video" },
      },
      {
        id: "fal-ai/veo3",
        name: "Veo 3 (fal.ai)",
        mediaType: "video",
        modes: ["text-to-video"],
        minSeconds: 4,
        maxSeconds: 8,
        defaultSeconds: 4,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["16:9", "9:16"],
        maxRefImages: 0,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 0,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "legacy",
        replacementModelId: "fal-ai/veo3.1",
        notes: { zh: "上代 Veo 3，建议切换至 fal-ai/veo3.1", en: "Legacy Veo 3; upgrade to fal-ai/veo3.1" },
      },
    ],
  },
  {
    id: "volcengine",
    displayName: "火山引擎 (Ark)",
    adapterFamily: "standard-rest",
    hostPolicy: "https-customizable",
    fixedHostLock: false,
    pinnedBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "error",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "方舟 Ark API 仅走 HTTPS 公网校验；不跨站转发 Bearer Key",
        en: "Ark API enforces public HTTPS and never forwards Bearer credentials across origins",
      },
    },
    idempotency: {
      idempotencyKeyHeader: false,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "两阶段 submitVideoTask 先落库任务 ID 再轮询，POST 零自动重试",
        en: "Two-phase submitVideoTask persists task ID before polling with zero POST retries",
      },
    },
    models: [
      {
        id: "doubao-seedance-2-6-261215",
        name: "Seedance 2.6 (Volcengine Ark)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p", "4K"],
        aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        maxRefImages: 30,
        maxRefVideos: 10,
        maxRefAudios: 10,
        maxRefTotal: 50,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "字节旗舰 2.6：4–30s、720p/1080p/4K、原生音频、最高 30 图+10 视频+10 音频参考", en: "Seedance 2.6 flagship: 4-30s, 720p/1080p/4K, native audio, up to 30 img + 10 vid + 10 aud refs" },
      },
      {
        id: "doubao-seedream-5-5-261028",
        name: "Seedream 5.5 (Volcengine Ark)",
        mediaType: "image",
        modes: ["text-to-image", "image-to-image"],
        resolutions: ["2K", "2560x1440", "4096x4096"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 9,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 9,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "豆包图像 5.5 旗舰，中文排版与多图商品编辑", en: "Seedream 5.5 flagship image generation & multi-ref editing" },
      },
      {
        id: "doubao-seedance-2-0-260128",
        name: "Seedance 2.0 (Volcengine Ark)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 15,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        maxRefImages: 9,
        maxRefVideos: 3,
        maxRefAudios: 3,
        maxRefTotal: 15,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "legacy",
        replacementModelId: "doubao-seedance-2-6-261215",
        notes: { zh: "上代 Seedance 2.0（最多 9 图+3 视频+3 音频），建议升级 2.6", en: "Legacy Seedance 2.0 (9 img + 3 vid + 3 aud); prefer Seedance 2.6" },
      },
    ],
  },
  {
    id: "alibaba",
    displayName: "阿里百炼 (DashScope)",
    adapterFamily: "standard-rest",
    hostPolicy: "https-customizable",
    fixedHostLock: false,
    pinnedBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "error",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "百炼异步任务提交与轮询强制公网 HTTPS，拒绝跳向私网/元数据地址",
        en: "DashScope async submission and polling enforce public HTTPS and block SSRF targets",
      },
    },
    idempotency: {
      idempotencyKeyHeader: false,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "两阶段 submitVideoTask 持久化 task_id，POST 零自动重试",
        en: "Two-phase submitVideoTask persists task_id with zero automatic POST retries",
      },
    },
    models: [
      {
        id: "happywan",
        name: "HappyWan (DashScope · 45秒 / 70参考)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 45,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"],
        fps: 24,
        maxRefImages: 50,
        maxRefVideos: 10,
        maxRefAudios: 10,
        maxRefTotal: 70,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "阿里 HappyWan（Wan 4.0 级）：最长 45 秒连续长镜头、480p/720p/1080p 24fps、30+ 语种原生音画、最高 70 参考（50 图+10 视频+10 音频）、25,000 字 Prompt；DashScope 需配工作区专属 Base URL（{WorkspaceId}.{region}.maas.aliyuncs.com）",
          en: "Alibaba HappyWan (Wan 4.0-tier): up to 45s continuous shots, 480p/720p/1080p 24fps, 30+ languages native audio, up to 70 refs (50 img + 10 vid + 10 aud), 25,000-char prompt; requires workspace DashScope Base URL ({WorkspaceId}.{region}.maas.aliyuncs.com)",
        },
      },
      {
        id: "happywan-prime",
        name: "HappyWan Prime (DashScope · 加速版)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 45,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "adaptive"],
        fps: 24,
        maxRefImages: 50,
        maxRefVideos: 10,
        maxRefAudios: 10,
        maxRefTotal: 70,
        allowsBase64Images: true,
        audioMode: "toggle",
        videoEdit: true,
        videoExtend: true,
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: {
          zh: "HappyWan Prime 加速旗舰版，4–45 秒 1080p 24fps、最高 70 参考；DashScope 需配工作区专属 Base URL（{WorkspaceId}.{region}.maas.aliyuncs.com）",
          en: "HappyWan Prime fast tier: 4-45s 1080p 24fps, up to 70 refs; requires workspace DashScope Base URL ({WorkspaceId}.{region}.maas.aliyuncs.com)",
        },
      },
      {
        id: "wan3.0-video",
        name: "万相 3.0 (DashScope)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 5,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
        maxRefImages: 10,
        maxRefVideos: 5,
        maxRefAudios: 5,
        maxRefTotal: 20,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "万相 3.0 旗舰：最高 30 秒 1080p 原生音画，支持文/图/参考生视频", en: "Wan 3.0 flagship: up to 30s 1080p native audio across t2v/i2v/r2v" },
      },
      {
        id: "wan3.0-video-prime",
        name: "万相 3.0 Prime (DashScope)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 5,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
        maxRefImages: 10,
        maxRefVideos: 5,
        maxRefAudios: 5,
        maxRefTotal: 20,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "万相 3.0 Prime 极速版，最高 30 秒 1080p 原生音画", en: "Wan 3.0 Prime fast tier, up to 30s 1080p native audio" },
      },
      {
        id: "wan2.6-i2v",
        name: "万相 2.6 (DashScope)",
        mediaType: "video",
        modes: ["image-to-video"],
        minSeconds: 5,
        maxSeconds: 10,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        maxRefImages: 1,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 1,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "legacy",
        replacementModelId: "wan3.0-video",
        notes: { zh: "上代图生视频模型，建议切换至 wan3.0-video", en: "Legacy i2v model; upgrade to wan3.0-video" },
      },
    ],
  },
  {
    id: "openai",
    displayName: "OpenAI (Image / Retired Sora Guard)",
    adapterFamily: "standard-rest",
    hostPolicy: "https-customizable",
    fixedHostLock: false,
    pinnedBaseUrl: "https://api.openai.com/v1",
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "error",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "仅向配置端点发送 Bearer Key；已停服的 Sora 请求在本地直接拦截，不发外网",
        en: "Bearer auth stays on configured endpoint; retired Sora requests are blocked locally with 0 outbound calls",
      },
    },
    idempotency: {
      idempotencyKeyHeader: false,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "内置 Sora 2026-09-24 停服熔断拦截（MODEL_DEPRECATED），避免旧项目发出必败请求",
        en: "Built-in Sora 2026-09-24 retirement guard (MODEL_DEPRECATED) blocks stale projects locally before any spend",
      },
    },
    models: [
      {
        id: "gpt-image-2",
        name: "GPT Image 2 (OpenAI)",
        mediaType: "image",
        modes: ["text-to-image", "image-to-image"],
        resolutions: ["1024x1024", "1088x1536", "1536x1088"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 16,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 16,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "OpenAI 2026 旗舰生图与多图商品编辑", en: "OpenAI flagship image generation and multi-image editing" },
      },
      {
        id: "gpt-image-1.5",
        name: "GPT Image 1.5 (OpenAI)",
        mediaType: "image",
        modes: ["text-to-image", "image-to-image"],
        resolutions: ["1024x1024", "1024x1536", "1536x1024"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 4,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 4,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "legacy",
        replacementModelId: "gpt-image-2",
        notes: { zh: "上代 GPT Image 模型，建议升级 gpt-image-2", en: "Legacy GPT Image model; prefer gpt-image-2" },
      },
      {
        id: "sora-2",
        name: "Sora 2 (已停服 · Retired 2026-09-24)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 12,
        defaultSeconds: 8,
        resolutions: ["720p"],
        aspectRatios: ["9:16", "16:9"],
        maxRefImages: 1,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 1,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "deprecated",
        replacementModelId: "bytedance/seedance-2.6",
        deprecationNote: {
          zh: "OpenAI Sora API 已于 2026-09-24 正式停服，调用将立即被本地拦截（MODEL_DEPRECATED）。请迁移至 Seedance 2.6、Muse Video 2、MAGI-2.5 / MAGI-2 或 Veo 3.1。",
          en: "OpenAI Sora API was officially shut down on 2026-09-24. Calls are blocked locally (MODEL_DEPRECATED). Migrate to Seedance 2.6, Muse Video 2, MAGI-2.5 / MAGI-2, or Veo 3.1.",
        },
        notes: {
          zh: "仅保留于离线沙箱用于演示停服熔断拦截；真实默认目录已彻底下架",
          en: "Listed in the offline sandbox only to verify retirement interception; removed from live default catalogs",
        },
      },
    ],
  },
  {
    id: "imagineart",
    displayName: "ImagineArt",
    adapterFamily: "fixed-host-custom",
    hostPolicy: "fixed-host",
    fixedHostLock: true,
    pinnedBaseUrl: "https://api.imagine.art/v1",
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "error",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "密钥仅发往 api.imagine.art；签名上传与签名成片下载绝不携带 API Key",
        en: "API key is pinned to api.imagine.art; signed upload & output CDN URLs never carry Bearer auth",
      },
    },
    idempotency: {
      idempotencyKeyHeader: false,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "POST 提交零自动重试，异步 generation ID 入库恢复",
        en: "Zero auto-retry on POST submission; async generation ID persisted for recovery",
      },
    },
    models: [
      {
        id: "imagineart-2.0",
        name: "ImagineArt 2.0",
        mediaType: "image",
        modes: ["text-to-image"],
        resolutions: ["1024x1024", "1080x1920", "1920x1080"],
        aspectRatios: ["1:1", "9:16", "16:9", "4:3", "3:4", "21:9"],
        maxRefImages: 0,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 0,
        allowsBase64Images: false,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "文生图，提示词上限 2000 字符", en: "Text-to-image, 2000-char prompt cap" },
      },
      {
        id: "seedance-2.5",
        name: "Seedance 2.5 (ImagineArt)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 12,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
        maxRefImages: 9,
        maxRefVideos: 0,
        maxRefAudios: 3,
        maxRefTotal: 12,
        allowsBase64Images: false,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "支持首尾帧与参考媒体，本地图先走资产上传再以公网 URL 引用", en: "Frames & reference media via public HTTPS upload URLs" },
      },
    ],
  },
  {
    id: "muxgate",
    displayName: "MuxGate",
    adapterFamily: "gateway",
    hostPolicy: "explicit-gateway",
    fixedHostLock: false,
    pinnedBaseUrl: "https://<your-muxgate>/v1",
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "error",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "强制 redirect:error；远程网关要求 HTTPS + SSRF 公网校验，成片只允许从同源 /assets/ 下载",
        en: "Strict redirect:error; remote gateways require public HTTPS and same-origin /assets/ media download",
      },
    },
    idempotency: {
      idempotencyKeyHeader: true,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "提交强制带 Idempotency-Key + max_cost_usd 预算上限 + verifyOrder 双重订单核验",
        en: "Requires Idempotency-Key, max_cost_usd budget cap, and verifyOrder reconciliation",
      },
    },
    models: [
      {
        id: "muxgate/video",
        name: "MuxGate Video Job",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 1,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 1,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 1,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "仅支持纯文本或单张首帧（不支持尾帧/多图/音视频参考）", en: "Text or single first frame only (no last frame or multi-ref)" },
      },
    ],
  },
  {
    id: "atlas-cloud",
    displayName: "Atlas Cloud",
    adapterFamily: "standard-rest",
    hostPolicy: "https-customizable",
    fixedHostLock: false,
    pinnedBaseUrl: "https://api.atlascloud.ai/api/v1",
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "error",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "结果下载强制公网 SSRF 校验与 redirect:error，拒绝跳向内网/元数据地址",
        en: "Result downloads enforce public SSRF validation and redirect:error",
      },
    },
    idempotency: {
      idempotencyKeyHeader: false,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "BaseProvider 禁止对非幂等 POST 自动重试（仅 429 退避），taskId 写入 ai_tasks 恢复",
        en: "BaseProvider disables auto-retry on non-idempotent POSTs; taskId persisted in ai_tasks",
      },
    },
    models: [
      {
        id: "bytedance/seedance-2.5/reference-to-video",
        name: "Seedance 2.5 Reference (Atlas Cloud)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video", "video-to-video"],
        minSeconds: 4,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
        maxRefImages: 9,
        maxRefVideos: 3,
        maxRefAudios: 3,
        maxRefTotal: 15,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "一键接入默认推荐家族，4–30 秒原生音频，遵循全局单次花费上限", en: "Atlas flagship 4-30s native audio, honors global spendCapUsd" },
      },
      {
        id: "alibaba/wan-3.0/reference-to-video",
        name: "Wan 3.0 Reference (Atlas Cloud)",
        mediaType: "video",
        modes: ["image-to-video", "video-to-video"],
        minSeconds: 2,
        maxSeconds: 30,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4"],
        maxRefImages: 9,
        maxRefVideos: 3,
        maxRefAudios: 3,
        maxRefTotal: 15,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "万相 3.0 高性价比参考生视频，2–30 秒原生 1080p", en: "Wan 3.0 cost-effective reference-to-video, 2-30s native 1080p" },
      },
      {
        id: "bytedance/seedance-2.0",
        name: "Seedance 2.0 (Atlas Cloud)",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 4,
        maxSeconds: 15,
        defaultSeconds: 5,
        resolutions: ["720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 2,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 2,
        allowsBase64Images: true,
        audioMode: "toggle",
        asOf: CATALOG_AS_OF,
        lifecycle: "legacy",
        replacementModelId: "bytedance/seedance-2.5/reference-to-video",
        notes: { zh: "默认 720p 省费档位（上代），建议切换至 Seedance 2.5", en: "Legacy 720p tier; upgrade to Seedance 2.5" },
      },
    ],
  },
  {
    id: "local-video",
    displayName: "Local Video (ComfyUI / LTX-2.5)",
    adapterFamily: "local-gpu",
    hostPolicy: "local-loopback",
    fixedHostLock: false,
    pinnedBaseUrl: "http://127.0.0.1:8188",
    redirectPolicy: {
      dispatch: "error",
      contentDownload: "error",
      stripsBearerOnCrossOrigin: true,
      summary: {
        zh: "默认仅允许本机回环（127.0.0.1 / localhost），全程 redirect:error，绝不静默探测端口",
        en: "Loopback-only by default via assertLocalVideoHostAllowed with redirect:error and zero silent probing",
      },
    },
    idempotency: {
      idempotencyKeyHeader: false,
      autoRetryOnPost: false,
      durableTaskRecovery: true,
      keyRedactionInErrors: true,
      summary: {
        zh: "零 API 费用本机推理，显式配置 baseUrl 后执行，不触发云端计费",
        en: "$0 local GPU execution; requires explicit baseUrl and never bills external APIs",
      },
    },
    models: [
      {
        id: "comfyui/ltx-2.5",
        name: "ComfyUI / LTX-2.5 Local",
        mediaType: "video",
        modes: ["text-to-video", "image-to-video"],
        minSeconds: 2,
        maxSeconds: 20,
        defaultSeconds: 5,
        resolutions: ["480p", "720p", "1080p"],
        aspectRatios: ["9:16", "16:9", "1:1"],
        maxRefImages: 1,
        maxRefVideos: 0,
        maxRefAudios: 0,
        maxRefTotal: 1,
        allowsBase64Images: true,
        audioMode: "none",
        asOf: CATALOG_AS_OF,
        lifecycle: "active",
        notes: { zh: "零云端费用本地显卡生成", en: "Zero-cloud-cost local GPU rendering" },
      },
    ],
  },
];

export function listProviderSandboxProfiles(): readonly ProviderSandboxProfile[] {
  return PROVIDER_SANDBOX_PROFILES;
}

export function getProviderSandboxProfile(providerId: string): ProviderSandboxProfile | undefined {
  return PROVIDER_SANDBOX_PROFILES.find((p) => p.id === providerId);
}

/** Deterministic browser-safe FNV-1a 128-bit hex fingerprint (no Node crypto dependency). */
export function deterministicFingerprint(payload: unknown): string {
  const input = JSON.stringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x01000193) >>> 0;
    h3 = Math.imul(h3 ^ (code ^ 0x5a), 0x01000193) >>> 0;
    h4 = Math.imul(h4 ^ ((code << 3) ^ i), 0x01000193) >>> 0;
  }
  return [h1, h2, h3, h4].map((n) => n.toString(16).padStart(8, "0")).join("");
}

function isPrivateOrMetadataHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1" || h.endsWith(".local")) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(h) || /^fe80:/i.test(h);
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

function evaluateHostPolicy(
  profile: ProviderSandboxProfile,
  customBaseUrl?: string,
): { effectiveEndpoint: string; check: SandboxSecurityCheckItem; blocked: boolean } {
  const trimmed = customBaseUrl?.trim() ?? "";

  if (profile.fixedHostLock) {
    if (!trimmed || trimmed.replace(/\/+$/, "") === profile.pinnedBaseUrl.replace(/\/+$/, "")) {
      return {
        effectiveEndpoint: profile.pinnedBaseUrl,
        blocked: false,
        check: {
          id: "host-lock",
          status: "pass",
          title: { zh: "固定域名锁生效", en: "Fixed-host domain lock active" },
          detail: {
            zh: `API Key 强制锁定发往 ${profile.pinnedBaseUrl}，不支持被自定义代理劫持。`,
            en: `API key is pinned to ${profile.pinnedBaseUrl} and cannot be redirected by custom base URLs.`,
          },
        },
      };
    }
    return {
      effectiveEndpoint: profile.pinnedBaseUrl,
      blocked: true,
      check: {
        id: "host-lock",
        status: "blocked",
        title: { zh: "已拦截自定义域名覆盖", en: "Custom base URL override blocked" },
        detail: {
          zh: `${profile.displayName} 为固定域名锁平台，传入的「${trimmed}」会被拒绝/忽略，凭据只允许发往 ${profile.pinnedBaseUrl}。`,
          en: `${profile.displayName} enforces a fixed-host lock: "${trimmed}" is rejected/ignored and credentials only ever go to ${profile.pinnedBaseUrl}.`,
        },
      },
    };
  }

  if (profile.hostPolicy === "local-loopback") {
    const candidate = trimmed || profile.pinnedBaseUrl;
    try {
      const parsed = new URL(candidate);
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        throw new Error("invalid protocol");
      }
      if (!isLoopbackHost(parsed.hostname)) {
        return {
          effectiveEndpoint: candidate,
          blocked: true,
          check: {
            id: "host-lock",
            status: "blocked",
            title: { zh: "本机回环策略拦截非本地主机", en: "Loopback policy blocked non-local host" },
            detail: {
              zh: `目标主机 ${parsed.hostname} 不是 127.0.0.1 / localhost，默认会被 assertLocalVideoHostAllowed 拒绝（需显式开启 allowLan/allowRemoteHost）。`,
              en: `Host "${parsed.hostname}" is outside loopback (127.0.0.1/localhost) and is blocked by assertLocalVideoHostAllowed unless explicitly allowlisted.`,
            },
          },
        };
      }
      return {
        effectiveEndpoint: candidate,
        blocked: false,
        check: {
          id: "host-lock",
          status: "pass",
          title: { zh: "本机回环地址合规", en: "Local loopback host verified" },
          detail: {
            zh: `本机地址 ${candidate} 通过回环安全校验，不外发任何云端请求。`,
            en: `Loopback endpoint ${candidate} passes local GPU safety checks with zero external traffic.`,
          },
        },
      };
    } catch {
      return {
        effectiveEndpoint: profile.pinnedBaseUrl,
        blocked: true,
        check: {
          id: "host-lock",
          status: "fail",
          title: { zh: "本地服务地址格式无效", en: "Invalid local endpoint URL" },
          detail: {
            zh: "请填写合法的 http://127.0.0.1:8188 或 http://127.0.0.1:8000/v1 地址（不可含账密）。",
            en: "Provide a valid http://127.0.0.1:8188 or http://127.0.0.1:8000/v1 URL without credentials.",
          },
        },
      };
    }
  }

  // Customizable HTTPS or explicit gateway
  const candidate = trimmed || profile.pinnedBaseUrl;
  if (!trimmed && profile.hostPolicy === "explicit-gateway") {
    return {
      effectiveEndpoint: profile.pinnedBaseUrl,
      blocked: false,
      check: {
        id: "host-lock",
        status: "warn",
        title: { zh: "需配置显式网关地址", en: "Explicit gateway URL required" },
        detail: {
          zh: "MuxGate 需填写自有 HTTPS 网关或显式放行的本机网关地址（不提供默认远程主机）。",
          en: "MuxGate requires an explicit HTTPS gateway URL or allowlisted local relay (no default remote host).",
        },
      },
    };
  }

  if (!cleanHttps(candidate)) {
    return {
      effectiveEndpoint: candidate,
      blocked: true,
      check: {
        id: "host-lock",
        status: "blocked",
        title: { zh: "拒绝非 HTTPS 或含内嵌凭据地址", en: "Non-HTTPS or credential-bearing URL blocked" },
        detail: {
          zh: `远程平台必须使用纯 HTTPS 地址且不能包含 user:pass@ 凭据片段（收到：${candidate}）。`,
          en: `Remote endpoints must use clean HTTPS without embedded credentials (got: ${candidate}).`,
        },
      },
    };
  }

  const parsed = new URL(candidate);
  if (isPrivateOrMetadataHost(parsed.hostname)) {
    return {
      effectiveEndpoint: candidate,
      blocked: true,
      check: {
        id: "host-lock",
        status: "blocked",
        title: { zh: "SSRF 规则拦截私网/云元数据地址", en: "SSRF guard blocked private/metadata host" },
        detail: {
          zh: `主机 ${parsed.hostname} 属于回环/内网/169.254 云元数据网段，已被离线 SSRF 策略拦截。`,
          en: `Host "${parsed.hostname}" is a loopback, private, or cloud-metadata address and is blocked by SSRF policy.`,
        },
      },
    };
  }

  return {
    effectiveEndpoint: candidate,
    blocked: false,
    check: {
      id: "host-lock",
      status: "pass",
      title: { zh: "HTTPS 公网端点合规", en: "Public HTTPS endpoint valid" },
      detail: {
        zh: `端点 ${candidate} 通过 HTTPS 与 SSRF 预检。`,
        en: `Endpoint ${candidate} passed HTTPS and SSRF preflight checks.`,
      },
    },
  };
}

function compileAndValidatePayload(
  profile: ProviderSandboxProfile,
  input: ProviderSandboxCheckInput,
): { ok: true; payload: Record<string, unknown> } | { ok: false; code: string; zh: string; en: string } {
  const prompt = input.prompt?.trim() ?? "";

  // 1. Wave-6 OpenAIMediaProvider adapters (real MediaInputs compiler!)
  const mediaDef = OPENAI_MEDIA_DEFINITIONS[profile.id];
  if (mediaDef) {
    const compiler = new MediaInputs(mediaDef);
    try {
      if (input.mediaType === "image") {
        const opts: ImageOptions = {
          modelId: input.modelId,
          mode: input.mode as ImageOptions["mode"],
          prompt,
          negativePrompt: input.negativePrompt,
          width: input.width,
          height: input.height,
          referenceImageUrls: input.referenceImageUrls,
          seed: input.seed,
        };
        return { ok: true, payload: compiler.image(opts) as Record<string, unknown> };
      }
      const opts: VideoOptions = {
        modelId: input.modelId,
        mode: input.mode as VideoOptions["mode"],
        prompt,
        negativePrompt: input.negativePrompt,
        duration: input.durationSec,
        width: input.width,
        height: input.height,
        audioEnabled: input.audioEnabled,
        firstFrameUrl: input.firstFrameUrl,
        lastFrameUrl: input.lastFrameUrl,
        referenceImageUrls: input.referenceImageUrls,
        referenceVideoUrls: input.referenceVideoUrls,
        referenceAudioUrls: input.referenceAudioUrls,
        seed: input.seed,
        fps: input.fps,
      };
      return { ok: true, payload: compiler.video(opts) as Record<string, unknown> };
    } catch (error) {
      const code = error instanceof ProviderError ? error.code : "UNSUPPORTED_INPUT";
      const msg = error instanceof Error ? error.message : "参数校验失败";
      return { ok: false, code, zh: msg, en: msg };
    }
  }

  // 2. Non-OpenAIMediaProvider offline model validation
  // Immediate local retirement guard (e.g. OpenAI Sora shut down 2026-09-24)
  if (SORA_RETIRED_RE.test(input.modelId.trim())) {
    return {
      ok: false,
      code: "MODEL_DEPRECATED",
      zh: `模型 "${input.modelId}" 已停服：OpenAI Sora API 已于 2026-09-24 正式停服，已在本地拦截（0 网络请求）。请迁移至 Seedance 2.6、Muse Video 2、MAGI-2.5 / MAGI-2 或 Veo 3.1。`,
      en: `Model "${input.modelId}" is retired: OpenAI Sora API shut down on 2026-09-24 and is blocked locally (0 network calls). Migrate to Seedance 2.6, Muse Video 2, MAGI-2.5 / MAGI-2, or Veo 3.1.`,
    };
  }
  const normalizedModelId =
    profile.id === "fal-ai"
      ? input.modelId === "ltx-2.5-fast" || input.modelId === "fal-ai/ltx-2.5/fast"
        ? "fal-ai/ltx-2.5/text-to-video/fast"
        : input.modelId === "ltx-2.5-pro" || input.modelId === "fal-ai/ltx-2.5/pro"
          ? "fal-ai/ltx-2.5/text-to-video/pro"
          : input.modelId
      : input.modelId;
  const spec = profile.models.find((m) => m.id === normalizedModelId && m.mediaType === input.mediaType);
  if (spec?.lifecycle === "deprecated") {
    return {
      ok: false,
      code: "MODEL_DEPRECATED",
      zh: spec.deprecationNote?.zh ?? `${spec.id} 已停服下架，请切换替代模型`,
      en: spec.deprecationNote?.en ?? `${spec.id} is deprecated; switch to a replacement model`,
    };
  }
  if (!prompt) {
    return { ok: false, code: "EMPTY_PROMPT", zh: "提示词不能为空", en: "Prompt cannot be empty" };
  }
  if (!spec) {
    return {
      ok: false,
      code: "UNSUPPORTED_MODEL",
      zh: `${profile.displayName} 离线目录中未找到 ${input.mediaType} 模型 "${input.modelId}"`,
      en: `Model "${input.modelId}" (${input.mediaType}) not found in ${profile.displayName} offline catalog`,
    };
  }
  if (!spec.modes.includes(input.mode)) {
    return {
      ok: false,
      code: "UNSUPPORTED_MODE",
      zh: `${spec.id} 不支持模式 "${input.mode}"（支持：${spec.modes.join(", ")}）`,
      en: `${spec.id} does not support mode "${input.mode}" (supported: ${spec.modes.join(", ")})`,
    };
  }

  const refImages = [
    ...(input.firstFrameUrl ? [input.firstFrameUrl] : []),
    ...(input.lastFrameUrl ? [input.lastFrameUrl] : []),
    ...(input.referenceImageUrls ?? []),
  ];
  const refVideos = input.referenceVideoUrls ?? [];
  const refAudios = input.referenceAudioUrls ?? [];
  const refTotal = refImages.length + refVideos.length + refAudios.length;

  if (input.lastFrameUrl && !input.firstFrameUrl) {
    return { ok: false, code: "BAD_REFERENCE", zh: "尾帧必须同时提供首帧", en: "Last frame requires a first frame" };
  }
  if (input.firstFrameUrl && (input.referenceImageUrls?.length ?? 0) > 0) {
    return {
      ok: false,
      code: "BAD_REFERENCE",
      zh: "首尾帧与参考图组不能混用",
      en: "Cannot mix first/last frames with reference image arrays",
    };
  }
  if (input.mode === "image-to-image" && refImages.length === 0) {
    return { ok: false, code: "BAD_REFERENCE", zh: "图生图需要至少 1 张参考图", en: "Image-to-image requires at least 1 reference image" };
  }
  if (input.mode === "image-to-video" && refImages.length === 0) {
    return { ok: false, code: "BAD_REFERENCE", zh: "图生视频需要首帧或参考图", en: "Image-to-video requires a first frame or reference image" };
  }
  if (refImages.length > spec.maxRefImages) {
    return {
      ok: false,
      code: "REF_LIMIT_EXCEEDED",
      zh: `${spec.id} 最多支持 ${spec.maxRefImages} 张参考图，收到 ${refImages.length} 张`,
      en: `${spec.id} allows at most ${spec.maxRefImages} reference image(s), got ${refImages.length}`,
    };
  }
  if (refVideos.length > spec.maxRefVideos || refAudios.length > spec.maxRefAudios) {
    return {
      ok: false,
      code: "REF_LIMIT_EXCEEDED",
      zh: `${spec.id} 超出参考视频/音频数量上限（视频≤${spec.maxRefVideos}、音频≤${spec.maxRefAudios}）`,
      en: `${spec.id} exceeded reference video/audio limits (videos <= ${spec.maxRefVideos}, audios <= ${spec.maxRefAudios})`,
    };
  }
  if (refTotal > spec.maxRefTotal) {
    return {
      ok: false,
      code: "REF_LIMIT_EXCEEDED",
      zh: `${spec.id} 混合参考总数上限为 ${spec.maxRefTotal}，收到 ${refTotal} 个`,
      en: `${spec.id} allows at most ${spec.maxRefTotal} total mixed references, got ${refTotal}`,
    };
  }
  for (const ref of refImages) {
    const isB64 = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(ref);
    if (!cleanHttps(ref) && !(spec.allowsBase64Images && isB64)) {
      return {
        ok: false,
        code: "BAD_REFERENCE",
        zh: spec.allowsBase64Images
          ? `${spec.id} 仅支持公网 HTTPS 图片或 PNG/JPEG/WebP Base64`
          : `${spec.id} 仅支持公网 HTTPS 图片，不支持 Base64`,
        en: spec.allowsBase64Images
          ? `${spec.id} only accepts public HTTPS or PNG/JPEG/WebP Base64 images`
          : `${spec.id} requires public HTTPS images (Base64 is rejected)`,
      };
    }
  }
  for (const ref of [...refVideos, ...refAudios]) {
    if (!cleanHttps(ref)) {
      return {
        ok: false,
        code: "BAD_REFERENCE",
        zh: `${spec.id} 的参考视频与参考音频必须为公网 HTTPS 地址`,
        en: `${spec.id} requires public HTTPS URLs for reference videos and audios`,
      };
    }
  }

  if (input.mediaType === "video") {
    const dur = input.durationSec ?? spec.defaultSeconds ?? 5;
    if (
      !Number.isInteger(dur) ||
      (spec.minSeconds !== undefined && dur < spec.minSeconds) ||
      (spec.maxSeconds !== undefined && dur > spec.maxSeconds)
    ) {
      return {
        ok: false,
        code: "DURATION_OUT_OF_RANGE",
        zh: `${spec.id} 支持 ${spec.minSeconds ?? 1}–${spec.maxSeconds ?? 30} 秒整数时长（收到 ${dur} 秒）`,
        en: `${spec.id} supports integer duration ${spec.minSeconds ?? 1}-${spec.maxSeconds ?? 30}s (got ${dur}s)`,
      };
    }
    const shortSide = Math.min(input.width ?? 720, input.height ?? 1280);
    if (profile.id === "openrouter") {
      const orSpec = openRouterVideoSpec(input.modelId);
      if (orSpec.veo && ![4, 6, 8].includes(dur)) {
        return {
          ok: false,
          code: "DURATION_OUT_OF_RANGE",
          zh: "Veo 3.1 仅支持 4、6 或 8 秒时长",
          en: "Veo 3.1 only accepts 4, 6, or 8 second durations",
        };
      }
      if (orSpec.resolutionOnly720p && shortSide >= 1080) {
        return {
          ok: false,
          code: "RESOLUTION_UNSUPPORTED",
          zh: `${spec.name} 仅支持 720p 分辨率`,
          en: `${spec.name} only supports 720p resolution`,
        };
      }
    }
    if (profile.id === "fal-ai") {
      if (/^fal-ai\/veo3\.1(?:\/|$)/.test(spec.id) && ![4, 6, 8].includes(dur)) {
        return {
          ok: false,
          code: "DURATION_OUT_OF_RANGE",
          zh: "Veo 3.1 仅支持 4、6 或 8 秒时长",
          en: "Veo 3.1 only accepts 4, 6, or 8 second durations",
        };
      }
      if (spec.resolutions.length === 1 && spec.resolutions[0] === "720p" && shortSide >= 1080) {
        return {
          ok: false,
          code: "RESOLUTION_UNSUPPORTED",
          zh: `${spec.name} 仅支持 720p 分辨率`,
          en: `${spec.name} only supports 720p resolution`,
        };
      }
      if (spec.id === "fal-ai/ltx-2.5/text-to-video/pro" && shortSide >= 1440) {
        return {
          ok: false,
          code: "RESOLUTION_UNSUPPORTED",
          zh: `${spec.name} 仅支持 720p / 1080p 分辨率（1440p 请切换 ltx-2.5-fast）`,
          en: `${spec.name} only supports 720p / 1080p (use ltx-2.5-fast for 1440p)`,
        };
      }
    }
    if (spec.audioMode === "none" && input.audioEnabled === true) {
      return { ok: false, code: "AUDIO_UNSUPPORTED", zh: `${spec.id} 不支持生成音频`, en: `${spec.id} does not support generated audio` };
    }
    if (spec.audioMode === "always" && input.audioEnabled === false) {
      return { ok: false, code: "AUDIO_REQUIRED", zh: `${spec.id} 为原生音画同出，不支持关闭音频`, en: `${spec.id} always generates audio and cannot disable it` };
    }

    const w = input.width ?? (spec.resolutions[0] === "1080p" ? 1080 : 720);
    const h = input.height ?? (spec.resolutions[0] === "1080p" ? 1920 : 1280);
    const ratio = w === h ? "1:1" : w / h >= 2.0 && spec.aspectRatios.includes("21:9") ? "21:9" : w > h ? "16:9" : "9:16";
    const resolution =
      Math.min(w, h) >= 2160 && (spec.resolutions.includes("4K") || spec.resolutions.includes("4k"))
        ? (spec.resolutions.find((r) => r.toLowerCase() === "4k") ?? "4K")
        : Math.min(w, h) >= 1440 && spec.resolutions.includes("1440p")
          ? "1440p"
          : Math.min(w, h) >= 1080 && spec.resolutions.includes("1080p")
            ? "1080p"
            : Math.min(w, h) <= 480 && spec.resolutions.includes("480p")
              ? "480p"
              : spec.resolutions.includes("720p")
                ? "720p"
                : spec.resolutions[0] ?? "720p";

    return {
      ok: true,
      payload: {
        model: spec.id,
        mode: input.mode,
        prompt,
        duration: dur,
        resolution,
        ...(spec.fps ? { fps: input.fps ?? spec.fps } : {}),
        aspect_ratio: ratio,
        ...(refImages.length ? { reference_images: refImages } : {}),
        ...(refVideos.length ? { reference_videos: refVideos } : {}),
        ...(refAudios.length ? { reference_audios: refAudios } : {}),
        ...(input.audioEnabled !== undefined ? { generate_audio: input.audioEnabled } : {}),
      },
    };
  }

  return {
    ok: true,
    payload: {
      model: spec.id,
      mode: input.mode,
      prompt,
      width: input.width ?? 1024,
      height: input.height ?? 1024,
      ...(refImages.length ? { reference_images: refImages } : {}),
    },
  };
}

/**
 * Run a 100% offline zero-spend preflight check for any supported provider & model.
 * Never performs network I/O (`networkCalls: 0`, `estimatedSpendUsd: 0`).
 */
export function runProviderSandboxCheck(input: ProviderSandboxCheckInput): ProviderSandboxCheckResult {
  const profile = getProviderSandboxProfile(input.providerId);
  const fallbackKey = input.idempotencyKey?.trim() || `dryrun-${deterministicFingerprint([input.providerId, input.modelId, input.prompt]).slice(0, 16)}`;

  if (!profile) {
    return {
      ok: false,
      sandboxMode: "offline-zero-spend",
      networkCalls: 0,
      estimatedSpendUsd: 0,
      providerId: input.providerId,
      modelId: input.modelId,
      mediaType: input.mediaType,
      effectiveEndpoint: "",
      previewFingerprint: deterministicFingerprint(input),
      idempotencyKey: fallbackKey,
      errorCode: "UNKNOWN_PROVIDER",
      errorMessage: {
        zh: `未知平台 "${input.providerId}"`,
        en: `Unknown provider "${input.providerId}"`,
      },
      checks: [
        {
          id: "host-lock",
          status: "fail",
          title: { zh: "未注册平台", en: "Unregistered provider" },
          detail: { zh: `找不到平台 "${input.providerId}" 的离线安全画像。`, en: `No offline security profile found for "${input.providerId}".` },
        },
      ],
    };
  }

  const hostEval = evaluateHostPolicy(profile, input.customBaseUrl);
  const redirectCheck: SandboxSecurityCheckItem = {
    id: "redirect-strip",
    status: "pass",
    title: { zh: "重定向拦截与认证剥离就绪", en: "Redirect blocking & auth stripping active" },
    detail: profile.redirectPolicy.summary,
  };

  const validKeyFormat = /^[A-Za-z0-9._:-]{6,128}$/.test(fallbackKey);
  const idempotencyCheck: SandboxSecurityCheckItem = {
    id: "idempotency",
    status: validKeyFormat ? "pass" : "warn",
    title: { zh: "幂等键与防重复扣费保护", en: "Idempotency & double-spend guard" },
    detail: validKeyFormat
      ? profile.idempotency.summary
      : {
          zh: "幂等键包含非常规字符，建议使用 6–128 位字母/数字/连字符 UUID。",
          en: "Idempotency key has non-standard characters; use a 6-128 char alphanumeric/UUID token.",
        },
  };

  const paramEval = compileAndValidatePayload(profile, input);
  const paramCheck: SandboxSecurityCheckItem = paramEval.ok
    ? {
        id: "param-validation",
        status: "pass",
        title: { zh: "模型参数范围校验通过", en: "Model parameters validated offline" },
        detail: {
          zh: `已按 ${profile.displayName} 规则编译出精确载荷（零网络请求、零扣费）。`,
          en: `Compiled exact payload under ${profile.displayName} constraints with 0 network calls and $0 spend.`,
        },
      }
    : {
        id: "param-validation",
        status: "fail",
        title: { zh: `参数校验拦截 (${paramEval.code})`, en: `Parameter rejected (${paramEval.code})` },
        detail: { zh: paramEval.zh, en: paramEval.en },
      };

  const checks: SandboxSecurityCheckItem[] = [hostEval.check, redirectCheck, idempotencyCheck, paramCheck];
  const ok = !hostEval.blocked && paramEval.ok && validKeyFormat;
  const fingerprint = deterministicFingerprint([
    hostEval.effectiveEndpoint,
    input.mediaType,
    input.modelId,
    paramEval.ok ? paramEval.payload : paramEval.code,
  ]);

  return {
    ok,
    sandboxMode: "offline-zero-spend",
    networkCalls: 0,
    estimatedSpendUsd: 0,
    providerId: profile.id,
    modelId: input.modelId,
    mediaType: input.mediaType,
    effectiveEndpoint: hostEval.effectiveEndpoint,
    previewFingerprint: fingerprint,
    idempotencyKey: fallbackKey,
    checks,
    ...(paramEval.ok ? { compiledPayload: paramEval.payload } : {}),
    ...(!paramEval.ok
      ? { errorCode: paramEval.code, errorMessage: { zh: paramEval.zh, en: paramEval.en } }
      : hostEval.blocked
        ? { errorCode: "HOST_LOCK_BLOCKED", errorMessage: hostEval.check.detail }
        : {}),
  };
}
