import { createHash, randomUUID } from "node:crypto";
import { OPENROUTER_BASE_URL, openRouterHeaders } from "@/lib/openrouter-headers";
import { openRouterSlug, openRouterVideoSpec } from "@/lib/openrouter-models";
import { assertPublicUrl } from "@/lib/ssrf-guard";
import { BaseProvider, ProviderError } from "./base";
import { downloadProviderVideo } from "./video-download";
import type { ImageOptions, ImageResult, MediaType, Model, ModelLifecycle, ProviderConfig, TaskStatus, VideoOptions, VideoResult } from "./types";

const BASE = OPENROUTER_BASE_URL;
const JOB = /^[a-zA-Z0-9_-]{1,256}$/;
const SLUG = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:-]+$/;
type CatalogItem = {
  id: string; name?: string; description?: string; generate_audio?: boolean; supported_frame_images?: string[];
  supported_durations?: number[]; supported_resolutions?: string[]; supported_aspect_ratios?: string[];
  required_input_modalities?: string[]; supported_parameters?: { input_references?: { min?: number; max?: number } };
  pricing_skus?: Record<string, string>;
  asOf?: string; lifecycle?: ModelLifecycle; replacementModelId?: string; deprecationNote?: string;
};
const fallback: Record<MediaType, CatalogItem[]> = {
  image: [
    {
      id: "openai/gpt-image-2", name: "GPT Image 2",
      supported_parameters: { input_references: { max: 16 } },
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "google/gemini-nano-banana-3", name: "Nano Banana 3",
      supported_parameters: { input_references: { max: 14 } },
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "google/gemini-3.1-flash-image-preview", name: "Nano Banana 2",
      supported_parameters: { input_references: { max: 14 } },
      asOf: "2026-12-31", lifecycle: "legacy", replacementModelId: "google/gemini-nano-banana-3",
    },
  ],
  video: [
    {
      id: "alibaba/happywan", name: "Alibaba HappyWan",
      description: "4–45 秒连续长镜头、480p/720p/1080p 24fps、30+ 语种原生音画，支持首尾帧与最多 50 张参考图",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      supported_resolutions: ["480p", "720p", "1080p"], supported_parameters: { input_references: { max: 50 } },
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "alibaba/happywan-prime", name: "Alibaba HappyWan Prime",
      description: "HappyWan 加速旗舰版，4–45 秒、480p/720p/1080p 24fps 原生音画，支持最多 50 张参考图",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      supported_resolutions: ["480p", "720p", "1080p"], supported_parameters: { input_references: { max: 50 } },
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "meta/muse-video-2", name: "Meta Muse Video 2",
      description: "720p 24fps，$0.08/s，4–30 秒原生音频，支持首尾帧与最多 20 张参考图",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      supported_resolutions: ["720p"], supported_parameters: { input_references: { max: 20 } },
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "bytedance/seedance-2.6", name: "Seedance 2.6",
      description: "4–30 秒原生音频，支持首尾帧与多图参考",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      supported_parameters: { input_references: { max: 30 } },
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "bytedance/seedance-2.6-flash", name: "Seedance 2.6 Flash",
      description: "4–30 秒快速版原生音频视频",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      supported_parameters: { input_references: { max: 10 } },
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "alibaba/wan-3.0", name: "Wan 3.0",
      description: "5–30 秒原生音频，支持首尾帧与参考图",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      supported_parameters: { input_references: { max: 10 } },
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "google/veo-3.1", name: "Veo 3.1",
      description: "4/6/8 秒原生音频，支持首尾帧",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "google/veo-3.1-fast", name: "Veo 3.1 Fast",
      description: "4/6/8 秒快速版原生音频，支持首尾帧",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      asOf: "2026-12-31", lifecycle: "active",
    },
    {
      id: "bytedance/seedance-2.0", name: "Seedance 2.0",
      generate_audio: true, supported_frame_images: ["first_frame", "last_frame"],
      asOf: "2026-12-31", lifecycle: "legacy", replacementModelId: "bytedance/seedance-2.6",
    },
    {
      id: "x-ai/grok-imagine-video", name: "Grok Imagine Video",
      generate_audio: true, supported_frame_images: ["first_frame"],
      asOf: "2026-12-31", lifecycle: "legacy", replacementModelId: "meta/muse-video-2",
    },
  ],
};

function invalid(message: string): never {
  throw new ProviderError(message, "BAD_PARAMETER", "openrouter", 400);
}
function modelSlug(id: string) {
  const model = openRouterSlug(id);
  if (!SLUG.test(model)) invalid("请从 OpenRouter 目录中选择模型");
  return model;
}

function ratio({ width = 720, height = 1280 }: { width?: number; height?: number }) {
  return width === height ? "1:1" : width > height ? "16:9" : "9:16";
}

function imageRef(url: string) {
  if (!/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(url) && !/^https:\/\//i.test(url)) {
    invalid("请使用本地 PNG、JPEG、WebP 图片或 HTTPS 图片地址");
  }
  return { type: "image_url", image_url: { url } };
}

function imageRequest(options: ImageOptions) {
  const { modelId, prompt, count = 1, referenceImageUrl, referenceImageUrls } = options;
  const refs = referenceImageUrls?.length ? referenceImageUrls : referenceImageUrl ? [referenceImageUrl] : [];
  if (options.mode === "image-to-image" && !refs.length) invalid("请先添加参考图");
  if (!Number.isInteger(count) || count < 1 || count > 10 || refs.length > 16) invalid("请检查生成数量和参考图数量");
  return {
    model: modelSlug(modelId), prompt, aspect_ratio: ratio(options),
    ...(count > 1 && { n: count }),
    ...(refs.length && { input_references: refs.map(imageRef) }),
  };
}

function videoRequest(options: VideoOptions) {
  const model = modelSlug(options.modelId);
  const spec = openRouterVideoSpec(model);
  const { firstFrameUrl, lastFrameUrl, referenceImageUrls: refs = [] } = options;
  const duration = options.duration ?? (spec.veo ? 4 : 5);
  const minSeconds = spec.minSeconds ?? (spec.seedance ? 4 : 1);
  if (!Number.isInteger(duration) || duration < minSeconds || duration > (spec.maxSeconds ?? 30) ||
      (spec.veo && ![4, 6, 8].includes(duration))) invalid("此模型不支持所选时长，请调整分镜时长或切换模型");
  if (options.referenceVideoUrl || options.referenceVideoUrls?.length || options.referenceAudioUrls?.length) {
    invalid("此处仅支持首尾帧或参考图，请移除音视频参考");
  }
  if ((options.mode === "image-to-video" && !firstFrameUrl && !refs.length) ||
      (options.mode === "video-to-video" && !refs.length)) invalid("请先添加首帧或参考图");
  if (refs.length > spec.maxReferenceImages || (refs.length && (firstFrameUrl || lastFrameUrl))) invalid("请检查模型的参考图数量，参考图与首尾帧不能混用");
  if (lastFrameUrl && (!spec.lastFrame || !firstFrameUrl)) invalid("此设置不支持尾帧，请改用单首帧");
  const frames = [
    ...(firstFrameUrl ? [{ ...imageRef(firstFrameUrl), frame_type: "first_frame" }] : []),
    ...(lastFrameUrl ? [{ ...imageRef(lastFrameUrl), frame_type: "last_frame" }] : []),
  ];
  const shortSide = Math.min(options.width ?? 720, options.height ?? 1280);
  const resolution = shortSide >= 1080 ? "1080p" : spec.happywan && shortSide <= 480 ? "480p" : "720p";
  if (spec.resolutionOnly720p && resolution !== "720p") invalid("此模型请选择 720p");
  return {
    model, prompt: options.prompt, duration, resolution, aspect_ratio: ratio(options),
    ...(frames.length && { frame_images: frames }),
    ...(refs.length && { input_references: refs.map(imageRef) }),
    ...(options.audioEnabled != null && { generate_audio: options.audioEnabled }),
    ...(options.seed != null && { seed: options.seed }),
  };
}

interface Job {
  id?: string; status?: string; model?: string; progress?: number;
  unsigned_urls?: string[]; urls?: string[];
}

/** Only the fixed API content path can see the key. Even a signed OpenRouter URL
 * is a bearer link of its own. Resolve its 302 without credentials, validate the
 * destination, then let the shared downloader enforce size, media and no redirects. */
async function download(job: Job, taskId: string, headers: Record<string, string>) {
  const content = BASE + "/videos/" + taskId + "/content";
  const raw = job.unsigned_urls?.[0];
  if (!raw && !job.urls?.[0]) return downloadProviderVideo(content, headers);
  if (raw) {
    const url = new URL(raw);
    if (url.origin === new URL(BASE).origin && url.pathname === new URL(content).pathname &&
        !url.username && !url.password && !url.hash && (!url.search || /^\?index=\d+$/.test(url.search))) {
      try {
        return await downloadProviderVideo(url.href, headers);
      } catch (error) {
        // redirect:"error" remains mandatory for authenticated downloads.
        // Only use a separately signed output as a credential-free alternative.
        if (!job.urls?.[0]) throw error;
      }
    }
  }
  const link = new URL(job.urls?.[0] || raw!);
  if (link.protocol !== "https:" || link.username || link.password) invalid("视频下载地址无效");
  await assertPublicUrl(link.href);
  if (link.origin !== new URL(BASE).origin) return downloadProviderVideo(link.href, {});
  const response = await fetch(link.href, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  await response.body?.cancel();
  if (response.ok) return downloadProviderVideo(link.href, {});
  const location = response.headers.get("location");
  if (![301, 302, 303, 307, 308].includes(response.status) || !location) invalid("无法获取视频下载地址");
  const target = new URL(location, link);
  if (target.protocol !== "https:" || target.username || target.password) invalid("视频下载地址无效");
  await assertPublicUrl(target.href);
  return downloadProviderVideo(target.href, {});
}

export class OpenRouterProvider extends BaseProvider {
  readonly name = "openrouter";
  readonly displayName = "OpenRouter";
  catalogMetadata?: { source: "live" | "static"; updatedAt?: string; fallback?: boolean };

  constructor(config: ProviderConfig) {
    // Like the Settings card, never let a custom relay override this credential's destination.
    super({ name: "openrouter", baseUrl: BASE, apiKey: config.apiKey?.trim() ?? "", timeout: config.timeout });
  }

  protected getAuthHeaders() {
    if (!this.config.apiKey) invalid("请先填写 OpenRouter 密钥");
    return { ...openRouterHeaders(BASE), Authorization: "Bearer " + this.config.apiKey };
  }

  /** Bind confirmation to the exact billed inputs. Token-priced jobs are
   * deliberately unknown unless the catalog publishes an unambiguous rate. */
  async preview(type: MediaType, options: VideoOptions | ImageOptions, scope: unknown) {
    const body = type === "image" ? imageRequest(options as ImageOptions) : videoRequest(options as VideoOptions);
    let estimatedUsd: number | undefined;
    if ("duration" in body) {
      const item = (await this.catalog("video").catch(() => [])).find(m => m.id === body.model);
      if ((item?.supported_durations?.length && !item.supported_durations.includes(body.duration)) ||
          (item?.supported_resolutions?.length && !item.supported_resolutions.includes(body.resolution)) ||
          (item?.supported_aspect_ratios?.length && !item.supported_aspect_ratios.includes(body.aspect_ratio)) ||
          (body.frame_images && item?.supported_frame_images !== undefined &&
            body.frame_images.some(frame => !item.supported_frame_images?.includes(frame.frame_type)))) {
        invalid("模型与所选时长、画幅或参考帧不兼容，请调整后再试");
      }
      const rates = item?.pricing_skus;
      if (rates && !body.input_references) {
        const cents = Number(rates["cents_per_video_output_second_" + body.resolution]);
        const imageCents = body.frame_images ? body.frame_images.length * Number(rates.cents_per_image_input) : 0;
        const rate = Number(rates["duration_seconds_" + (body.generate_audio === false ? "without" : "with") + "_audio_" + body.resolution]);
        const amount = cents > 0 ? (cents * body.duration + imageCents) / 100 : rate * body.duration;
        if (Number.isFinite(amount) && amount > 0) estimatedUsd = Math.ceil(amount * 1e6) / 1e6;
      }
    }
    const previewKey = createHash("sha256").update(JSON.stringify([type, scope, body, estimatedUsd])).digest("hex");
    return { dryRun: true, endpoint: BASE, model: body.model, previewKey, estimatedUsd,
      ...("duration" in body ? { duration: body.duration, size: body.resolution + " " + body.aspect_ratio }
        : { count: body.n ?? 1, size: body.aspect_ratio }) };
  }

  private async api<T>(path: string, body?: object) {
    try {
      return await this.request<T>(path, body
        ? { method: "POST", body, idempotent: false, redirect: "error", timeout: this.config.timeout ?? 180_000 }
        : { method: "GET", redirect: "error" });
    } catch (e) {
      // Do not expose echoed credentials, prompts, data URIs or signed URLs in logs/task rows.
      const status = e instanceof ProviderError ? e.statusCode : undefined;
      const uncertain = body && (!status || status >= 500 || status === 408);
      throw new ProviderError("OpenRouter 请求失败" + (status ? " (HTTP " + status + ")" : "") +
        (uncertain ? "，任务可能已受理，请先检查平台记录，不要重复提交" : ""),
        e instanceof ProviderError ? e.code : "NETWORK_ERROR", this.name, status);
    }
  }

  async generateImage(options: ImageOptions): Promise<ImageResult> {
    const body = imageRequest(options);
    const response = await this.api<{ id?: string; data?: { b64_json?: string; media_type?: string; url?: string }[] }>("/images", body);
    const imageUrls = (response.data ?? []).flatMap(item => {
      const mime = item.media_type || "image/png";
      if (!/^image\/(?:png|jpeg|webp)$/.test(mime)) return [];
      if (item.b64_json && /^[a-zA-Z0-9+/=]+$/.test(item.b64_json)) return ["data:" + mime + ";base64," + item.b64_json];
      return item.url?.startsWith("https://") ? [item.url] : [];
    });
    if (!imageUrls.length) throw new ProviderError("OpenRouter 未返回可用图片，请先检查平台记录", "NO_RESULT", this.name);
    return { taskId: response.id ?? randomUUID(), modelId: body.model, imageUrls };
  }

  async submitVideoTask(options: VideoOptions) {
    const body = videoRequest(options);
    const job = await this.api<Job>("/videos", body);
    if (!job.id || !JOB.test(job.id)) throw new ProviderError("未收到任务编号，请先核对 OpenRouter 记录，不要重复提交", "NO_TASK_ID", this.name);
    // Never persist or follow an arbitrary polling_url. The origin and job path are fixed.
    return { taskId: job.id, modelId: body.model };
  }

  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    if (typeof taskId !== "string" || !JOB.test(taskId)) invalid("OpenRouter 任务编号无效");
    const job = await this.api<Job>("/videos/" + taskId);
    if ((job.id && job.id !== taskId) || !["pending", "queued", "processing", "in_progress", "completed", "failed", "cancelled", "canceled", "expired"].includes(job.status ?? "")) invalid("任务编号或状态无效");
    const extra = { model: job.model };
    if (job.status === "completed") {
      let videoUrl: string;
      try {
        videoUrl = await download(job, taskId, this.getAuthHeaders());
      } catch {
        throw new ProviderError("视频下载未完成，请用原任务编号重新查询", "DOWNLOAD_FAILED", this.name);
      }
      return { taskId, extra, status: "completed", progress: 100, result: { taskId, videoUrls: [videoUrl], modelId: job.model ?? "" } };
    }
    if (["failed", "cancelled", "canceled", "expired"].includes(job.status || "")) {
      return { taskId, extra, status: "failed", error: "OpenRouter 视频任务未完成 (" + job.status + ")" };
    }
    return { taskId, extra, status: job.status === "pending" ? "pending" : "processing", progress: job.progress };
  }

  async waitForTask(taskId: string, options: { interval?: number; maxAttempts?: number } = {}) {
    return this.pollTaskStatus(taskId, { ...options, interval: Math.max(10_000, options.interval ?? 0) });
  }

  async generateVideo(options: VideoOptions): Promise<VideoResult> {
    const { taskId, modelId } = await this.submitVideoTask(options);
    const state = await this.waitForTask(taskId);
    return { ...this.requireResult(state.result as VideoResult | undefined), modelId };
  }

  private async catalog(type: MediaType) {
    const response = await fetch(BASE + "/" + type + "s/models", {
      headers: openRouterHeaders(BASE), redirect: "error", signal: AbortSignal.timeout(8000), cache: "no-store",
    });
    if (!response.ok) throw new Error("Catalog unavailable");
    const { data } = await response.json();
    const entries = (Array.isArray(data) ? data as CatalogItem[] : []).filter(entry =>
      entry && typeof entry.id === "string" && SLUG.test(entry.id) &&
      !entry.required_input_modalities?.some(m => m === "video" || m === "audio"));
    if (!entries.length) throw new Error("Empty catalog");
    return entries;
  }

  async listModels(mediaType?: MediaType): Promise<Model[]> {
    const types: MediaType[] = mediaType ? [mediaType] : ["image", "video"];
    let offline = false;
    const groups = await Promise.all(types.map(async type => {
      const entries = await this.catalog(type).catch(() => { offline = true; return fallback[type]; });
      return entries.map((entry): Model => {
        const refs = entry.supported_parameters?.input_references;
        const frames = entry.supported_frame_images?.includes("first_frame");
        return {
          id: entry.id, name: "OpenRouter · " + (typeof entry.name === "string" ? entry.name : entry.id),
          ...(entry.description && { description: entry.description }),
          provider: this.name, mediaType: type,
          modes: type === "image" ? refs?.min ? ["image-to-image"] : refs ? ["text-to-image", "image-to-image"] : ["text-to-image"]
            : entry.required_input_modalities?.includes("image") ? ["image-to-video"] : frames ? ["text-to-video", "image-to-video"] : ["text-to-video"],
          ...(entry.asOf && { asOf: entry.asOf }),
          ...(entry.lifecycle && { lifecycle: entry.lifecycle }),
          ...(entry.replacementModelId && { replacementModelId: entry.replacementModelId }),
          ...(entry.deprecationNote && { deprecationNote: entry.deprecationNote }),
          ...(type === "video" && { supportsAudio: entry.generate_audio === true,
            extra: { durations: entry.supported_durations, resolutions: entry.supported_resolutions, aspectRatios: entry.supported_aspect_ratios } }),
        };
      });
    }));
    this.catalogMetadata = offline ? { source: "static", fallback: true } : { source: "live", updatedAt: new Date().toISOString() };
    return groups.flat();
  }
}
