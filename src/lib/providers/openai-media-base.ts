import { createHash, randomUUID } from "node:crypto";
import { assertPublicUrl } from "@/lib/ssrf-guard";
import { BaseProvider, ProviderError } from "./base";
import { cleanHttps, MediaInputs, type OpenAIMediaDefinition } from "./openai-media-input";
import type { ImageOptions, ImageResult, MediaType, Model, ProviderConfig, TaskStatus, TaskStatusEnum, VideoOptions, VideoResult } from "./types";
import { downloadProviderVideo } from "./video-download";

type ImageReply = { id?: string; data?: Array<{ url?: string; b64_json?: string; media_type?: string }> };
type VideoReply = {
  id?: string; task_id?: string; request_id?: string; model?: string; status?: string; progress?: number;
  metadata?: { direct_url?: string }; video_url?: string; output_url?: string; url?: string;
  urls?: unknown[]; videos?: Array<string | { url?: string }>;
  error?: string | { message?: string }; message?: string;
};

const statuses = new Map<string, TaskStatusEnum>([
  ["queued", "pending"], ["pending", "pending"],
  ["processing", "processing"], ["in_progress", "processing"], ["running", "processing"],
  ["completed", "completed"], ["succeeded", "completed"],
  ["failed", "failed"], ["unverified", "failed"], ["cancelled", "failed"],
  ["canceled", "failed"], ["expired", "failed"], ["rejected", "failed"],
]);

class PollBackoff extends ProviderError {
  retryAfterMs?: number;
}

function retryAfter(header: string | null) {
  if (!header?.trim()) return 15_000;
  const ms = /^\d+(?:\.\d+)?$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(1_000, Math.min(60_000, Math.round(ms))) : 15_000;
}

/** Fixed-host JSON media protocol. The caller supplies credentials, never destinations or extra headers. */
export class OpenAIMediaProvider extends BaseProvider {
  readonly name: string;
  readonly displayName: string;
  private readonly base: string;
  private readonly inputs: MediaInputs;

  constructor(config: ProviderConfig, private readonly definition: OpenAIMediaDefinition) {
    const { name, displayName, baseUrl } = definition;
    if (!cleanHttps(baseUrl) || baseUrl !== new URL(baseUrl).origin + "/v1") {
      throw new ProviderError("请为平台配置固定的 HTTPS /v1 地址", "INVALID_ENDPOINT", name);
    }
    super({ name, baseUrl, apiKey: config.apiKey?.trim() ?? "", timeout: config.timeout });
    this.name = name;
    this.displayName = displayName;
    this.base = baseUrl;
    this.inputs = new MediaInputs(definition);
  }

  videoSpec(modelId: string) {
    const id = typeof modelId === "string" ? modelId.trim() : "";
    return Object.hasOwn(this.definition.videos, id) ? this.definition.videos[id] : undefined;
  }

  protected getAuthHeaders() {
    if (!this.config.apiKey) throw new ProviderError(`请先填写 ${this.displayName} API Key`, "AUTH_REQUIRED", this.name, 401);
    return { Authorization: "Bearer " + this.config.apiKey };
  }

  private redact(value: string) {
    const key = this.config.apiKey;
    return (key ? value.replaceAll(key, "[REDACTED]").replaceAll(encodeURIComponent(key), "[REDACTED]") : value).slice(0, 200);
  }

  private validTaskId(value: unknown): value is string {
    return typeof value === "string" && /^[a-zA-Z0-9._:-]{1,256}$/.test(value) && value !== "." && value !== ".."
      && !this.containsKey(value);
  }

  private containsKey(value: string) {
    const key = this.config.apiKey;
    return !!key && (value.includes(key) || value.includes(encodeURIComponent(key)));
  }

  /** A preview has no network effects. Unknown prices must stay unknown. */
  preview(type: MediaType, options: ImageOptions | VideoOptions, scope: unknown) {
    const body = type === "image" ? this.inputs.image(options as ImageOptions) : this.inputs.video(options as VideoOptions);
    const previewKey = createHash("sha256").update(JSON.stringify([this.base, type, scope, body])).digest("hex");
    const common = { dryRun: true, endpoint: this.base, model: body.model, previewKey, estimatedUsd: undefined };
    if ("resolution" in body) return { ...common, duration: "duration" in body ? body.duration : body.seconds, size: [body.resolution, body.aspect_ratio].filter(Boolean).join(" ") };
    return { ...common, count: body.n, size: body.size };
  }

  /** One fetch per invocation, including HTTP 429, ambiguous timeouts and gateway errors.
   * Only waitForTask may repeat a request, and it can only perform reads. */
  private async json<T>(path: string, body?: object, idempotencyKey?: string): Promise<T> {
    const headers: Record<string, string> = this.getAuthHeaders();
    if (body) {
      headers["Content-Type"] = "application/json";
      headers["Idempotency-Key"] = idempotencyKey?.trim() || randomUUID();
    }
    const uncertain = "，任务可能已受理，请先核对平台记录，不要重复提交";
    let response: Response;
    try {
      response = await fetch(this.base + path, {
        method: body ? "POST" : "GET", headers, redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(this.config.timeout ?? (body ? 120_000 : 30_000)),
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch (error) {
      const timedOut = error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name);
      throw new ProviderError(this.displayName + (timedOut ? " 请求超时" : " 网络异常") + (body ? uncertain : ""),
        timedOut ? "TIMEOUT" : "NETWORK_ERROR", this.name);
    }
    if (!response.ok) {
      // Do not retain echoed secrets, signed links, prompts or media from an upstream error page.
      await response.body?.cancel().catch(() => {});
      const status = response.status;
      if (!body && (status === 409 || status === 429)) {
        const error = new PollBackoff(`${this.displayName} 暂时无法查询任务 (HTTP ${status})`,
          status === 429 ? "RATE_LIMITED" : "TASK_CONFLICT", this.name, status);
        if (status === 429) error.retryAfterMs = retryAfter(response.headers.get("retry-after"));
        throw error;
      }
      throw new ProviderError(`${this.displayName} 请求失败 (HTTP ${status})` + (body && (status >= 500 || status === 408) ? uncertain : ""),
        "API_ERROR", this.name, status);
    }
    const data = await response.json().catch(() => null);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new ProviderError(this.displayName + " 返回内容无效" + (body ? uncertain : ""), "INVALID_RESPONSE", this.name);
    }
    return data as T;
  }

  async generateImage(options: ImageOptions): Promise<ImageResult> {
    const body = this.inputs.image(options);
    const reply = await this.json<ImageReply>(body.images ? "/images/edits" : "/images/generations", body, options.idempotencyKey);
    const imageUrls = (Array.isArray(reply.data) ? reply.data : []).flatMap(item => {
      if (cleanHttps(item?.url) && !this.containsKey(item.url)) return [item.url];
      if (typeof item?.b64_json !== "string" || !/^[A-Za-z0-9+/=]+$/.test(item.b64_json) || this.containsKey(item.b64_json)) return [];
      const mime = item.media_type && /^image\/(?:png|jpeg|webp)$/.test(item.media_type) ? item.media_type : "image/png";
      return [`data:${mime};base64,${item.b64_json}`];
    });
    if (!imageUrls.length) throw new ProviderError("未收到有效的图片，请先核对平台任务记录", "NO_RESULT", this.name);
    return { taskId: this.validTaskId(reply.id) ? reply.id : randomUUID(), modelId: body.model, imageUrls };
  }

  async submitVideoTask(options: VideoOptions) {
    const body = this.inputs.video(options);
    const created = await this.json<VideoReply>("/videos", body, options.idempotencyKey);
    const taskId = created.id || created.task_id || created.request_id;
    if (!this.validTaskId(taskId)) throw new ProviderError("未收到有效任务编号，请先核对平台记录，不要重复提交", "INVALID_RESPONSE", this.name);
    return { taskId, modelId: body.model };
  }

  async generateVideo(options: VideoOptions): Promise<VideoResult> {
    const start = Date.now();
    const { taskId, modelId } = await this.submitVideoTask(options);
    const status = await this.waitForTask(taskId);
    const result = this.requireResult(status.result) as VideoResult;
    return { ...result, modelId, duration: options.duration, processingTime: Date.now() - start,
      hasAudio: this.definition.videos[modelId].audioMode === "always" || !!options.audioEnabled };
  }

  async waitForTask(taskId: string, { interval = 10_000, maxAttempts = 120 } = {}) {
    if (!this.validTaskId(taskId)) throw new ProviderError("任务编号无效", "UNSUPPORTED_INPUT", this.name, 400);
    return this.pollTaskStatus(taskId, {
      interval, maxAttempts,
      retryDelay(error, priorBackoffs) {
        if (error instanceof PollBackoff) return error.retryAfterMs ?? Math.min(30_000, interval * 2 ** Math.min(priorBackoffs, 3));
      },
    });
  }

  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    if (!this.validTaskId(taskId)) throw new ProviderError("任务编号无效", "UNSUPPORTED_INPUT", this.name, 400);
    const path = "/videos/" + encodeURIComponent(taskId);
    const reply = await this.json<VideoReply>(path);
    const raw = typeof reply.status === "string" ? reply.status.trim().toLowerCase() : "";
    const status = statuses.get(raw);
    if (!status) throw new ProviderError("无法识别任务状态，请稍后查询原任务", "INVALID_RESPONSE", this.name);
    const model = typeof reply.model === "string" && !this.containsKey(reply.model) ? reply.model : "";
    const state: TaskStatus = {
      taskId, status, ...(model && { extra: { model } }),
      ...(typeof reply.progress === "number" && { progress: reply.progress }),
    };
    if (status === "failed") {
      const detail = typeof reply.error === "string" ? reply.error : reply.error?.message ?? reply.message;
      state.error = raw === "unverified" ? "任务结果待核验，请保留任务编号联系平台，不要重复提交"
        : typeof detail === "string" && detail.trim() ? this.redact(detail) : `${this.displayName} 视频任务未完成 (${raw})`;
    }
    if (status === "completed") {
      const content = this.base + path + "/content";
      const candidates = [
        reply.metadata?.direct_url, reply.video_url, reply.output_url, reply.url,
        ...(Array.isArray(reply.urls) ? reply.urls : []),
        ...(Array.isArray(reply.videos) ? reply.videos.map(v => typeof v === "string" ? v : v?.url) : []),
      ];
      const urls = new Set<string>();
      for (const value of candidates) {
        if (!cleanHttps(value) || this.containsKey(value)) continue;
        const url = new URL(value);
        if (url.origin + url.pathname === content && !url.search) continue;
        urls.add(value);
      }
      state.result = { taskId, modelId: model, videoUrls: urls.size ? [...urls] : [await this.downloadContent(content)] };
    }
    return state;
  }

  /** Resolve at most one redirect. Validate the destination before a second, non-redirecting GET.
   * A signed CDN target never receives the provider's Bearer token. */
  private async downloadContent(content: string) {
    const headers = this.getAuthHeaders();
    try {
      const response = await fetch(content, {
        method: "GET", headers, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(120_000),
      });
      if (response.ok) return await downloadProviderVideo(content, headers, undefined, response);
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get("location");
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) throw new Error();
      const target = new URL(location, content);
      if (!cleanHttps(target.href) || this.containsKey(target.href)) throw new Error();
      await assertPublicUrl(target.href);
      const authenticated = target.origin === new URL(this.base).origin && target.pathname.startsWith("/v1/");
      return await downloadProviderVideo(target.href, authenticated ? headers : {});
    } catch {
      throw new ProviderError("视频下载未完成，请使用原任务编号重新查询", "DOWNLOAD_FAILED", this.name);
    }
  }

  async listModels(mediaType?: MediaType): Promise<Model[]> {
    const images = Object.values(this.definition.images).map<Model>(({ id, name, description, maxRefImages }) => ({
      id, name, description, provider: this.name, mediaType: "image",
      modes: maxRefImages > 0 ? ["text-to-image", "image-to-image"] : ["text-to-image"],
    }));
    const videos = Object.values(this.definition.videos).map<Model>(({ id, name, description, multiReferenceCapable, audioMode }) => ({
      id, name, description, provider: this.name, mediaType: "video", supportsAudio: audioMode !== "none",
      modes: multiReferenceCapable ? ["text-to-video", "image-to-video", "video-to-video"] : ["text-to-video", "image-to-video"],
    }));
    return [...images, ...videos].filter(model => !mediaType || model.mediaType === mediaType);
  }
}
