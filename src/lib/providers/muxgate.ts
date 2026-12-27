import { BaseProvider, ProviderError } from "./base";
import { isExplicitlyAllowedRelayHost } from "./relay-host";
import { assertPublicUrl } from "@/lib/ssrf-guard";
import { downloadProviderVideo } from "./video-download";
import type { ImageResult, MediaType, Model, ProviderConfig, TaskStatus, VideoOptions, VideoResult } from "./types";

const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,255}$/;
type Job = {
  id?: string; job_id?: string; model?: string; status?: string; mode?: string; idempotency_key?: string; provider?: string;
  dry_run?: boolean; vcr_replayed?: boolean; progress?: number; cost_usd?: number; estimated_usd?: number;
  assets?: { url?: string; modality?: string }[];
};

export function muxGateEndpoint(baseUrl: string) {
  const url = new URL(baseUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ProviderError("请填写不含登录信息或查询参数的 MuxGate 地址", "BAD_PARAMETER", "muxgate");
  }
  const clean = url.pathname.replace(/\/+$/, "");
  const path = clean.endsWith("/videos") ? "/videos" : "/media/jobs";
  const root = clean.replace(/\/(?:media\/jobs|videos)$/, "");
  const base = url.origin + root + (root.endsWith("/v1") ? "" : "/v1");
  return { base, path, endpoint: base + path };
}

async function validateHost(url: string) {
  const parsed = new URL(url);
  if (isExplicitlyAllowedRelayHost(parsed.hostname)) return;
  if (parsed.protocol !== "https:") throw new ProviderError("远程 MuxGate 请使用 HTTPS，本机网关需加入允许列表", "BAD_PARAMETER", "muxgate");
  await assertPublicUrl(url);
}

export function muxGateInput(options: VideoOptions, compatible: boolean) {
  if (options.mode === "video-to-video" || options.referenceVideoUrl || options.referenceVideoUrls?.length ||
    options.referenceAudioUrls?.length || options.referenceImageUrls?.length || options.lastFrameUrl) {
    throw new ProviderError("MuxGate 仅支持文本或一张首帧，不能提交尾帧、参考图组、视频或音频", "NOT_SUPPORTED", "muxgate");
  }
  if (options.mode === "image-to-video" && !options.firstFrameUrl) {
    throw new ProviderError("图生视频需要首帧", "BAD_REFERENCE", "muxgate");
  }
  const reference = options.firstFrameUrl;
  if (reference && !/^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=]+$/i.test(reference) && !/^https:\/\//i.test(reference)) {
    throw new ProviderError("请选择本地图片或 HTTPS 首帧", "BAD_REFERENCE", "muxgate");
  }
  const seconds = options.duration ?? 5;
  if (!Number.isInteger(seconds) || seconds <= 0 || !options.modelId?.trim() || !options.prompt?.trim()) {
    throw new ProviderError("请检查模型、提示词和视频秒数", "BAD_PARAMETER", "muxgate");
  }
  const size = options.openaiSize?.trim() || `${options.width ?? 720}x${options.height ?? 1280}`;
  if (!/^\d{2,4}x\d{2,4}$/.test(size)) throw new ProviderError("视频尺寸无效", "BAD_PARAMETER", "muxgate");
  const [w, h] = size.split("x").map(Number);
  const short = Math.min(w, h);
  const ratio = w === h ? "1:1" : w > h ? "16:9" : "9:16";
  if (![480, 720, 1080].includes(short) || (w !== h && Math.abs(Math.max(w, h) / short - 16 / 9) > 0.01)) {
    throw new ProviderError("请选择 480p、720p 或 1080p 的横屏、竖屏或方形尺寸", "BAD_PARAMETER", "muxgate");
  }
  const cap = options.maxCostUsd;
  if (cap !== undefined && !(Number.isFinite(cap) && cap > 0)) throw new ProviderError("单次预算无效", "BAD_PARAMETER", "muxgate");
  const common = { model: options.modelId, prompt: options.prompt, ...(cap && { max_cost_usd: cap }) };
  return compatible
    ? { ...common, seconds: String(seconds), size, ...(reference && { input_reference: reference }) }
    : { ...common, modality: "video", duration_sec: seconds, resolution: short + "p", aspect_ratio: ratio,
        wait: false, ...(reference && { input_image_url: reference }) };
}

export class MuxGateProvider extends BaseProvider {
  readonly name = "muxgate";
  readonly displayName = "MuxGate";
  readonly catalogMetadata = { source: "live" as const };
  readonly endpoint: string;
  readonly compatible: boolean;

  constructor(config: ProviderConfig) {
    const { base, path, endpoint } = muxGateEndpoint(config.baseUrl);
    super({ ...config, baseUrl: base });
    this.endpoint = endpoint;
    this.compatible = path === "/videos";
  }

  async generateImage(): Promise<ImageResult> {
    throw new ProviderError("请使用独立的图片平台", "NOT_SUPPORTED", this.name);
  }

  async generateVideo(): Promise<VideoResult> {
    // Direct generation has no durable order owner. The video API submits in two phases.
    throw new ProviderError("请在素材页逐镜提交，以便找回订单", "NOT_SUPPORTED", this.name);
  }

  /** No fallback endpoint or automatic retry, including on a malformed acknowledgement. */
  private async call(url: string, payload?: object, key?: string) {
    await validateHost(url);
    const response = await fetch(url, {
      method: payload ? "POST" : "GET",
      headers: { ...this.getAuthHeaders(), ...(key && { "Idempotency-Key": key }), "Content-Type": "application/json" },
      ...(payload && { body: JSON.stringify(payload) }),
      redirect: "error", signal: AbortSignal.timeout(this.config.timeout || (payload ? 120_000 : 30_000)),
    });
    if (!response.ok) throw new ProviderError(`MuxGate HTTP ${response.status}`, "API_ERROR", this.name, response.status);
    const data = await response.json();
    const headerMode = response.headers.get("X-MuxGate-Mode");
    if (headerMode && (headerMode !== "live" || !data.mode)) data.mode = headerMode;
    return data;
  }

  async inspectMode() {
    const info = await this.call(this.config.baseUrl + "/capabilities");
    if (info?.object !== "muxgate.capabilities" || typeof info.mode !== "string") {
      throw new ProviderError("请核对 MuxGate 地址和版本", "BAD_PARAMETER", this.name);
    }
    return info.mode as string;
  }

  async listModels(mediaType?: MediaType): Promise<Model[]> {
    if (mediaType === "image") return [];
    const response = await this.call(this.config.baseUrl + "/models?modality=video");
    type Item = { id: string; display_name?: string; configured?: boolean; modality?: string; input_reference?: boolean; unit?: string; unit_price_usd?: number; resolution_multipliers?: Record<string, number> };
    const models: Item[] = Array.isArray(response.data) ? response.data : [];
    return models.filter(m => m?.modality === "video" && m.configured === true && typeof m.id === "string")
      .map(m => ({
        id: m.id, name: m.display_name || m.id, provider: this.name, mediaType: "video", supportsAudio: false,
        extra: { perSecond: m.unit === "second" ? m.unit_price_usd : undefined, rates: m.resolution_multipliers },
        modes: m.input_reference ? ["text-to-video", "image-to-video"] : ["text-to-video"],
      }));
  }

  async submitVideoTask(options: VideoOptions) {
    const input = muxGateInput(options, this.compatible);
    if (options.firstFrameUrl && /^https:/i.test(options.firstFrameUrl)) await assertPublicUrl(options.firstFrameUrl);
    if (!options.idempotencyKey) throw new ProviderError("请先保存本次订单", "BAD_PARAMETER", this.name);
    const job: Job = await this.call(this.endpoint, input, options.idempotencyKey);
    const taskId = job.id ?? job.job_id;
    if (!taskId || typeof taskId !== "string" || !TASK_ID.test(taskId)) {
      throw new ProviderError("网关未返回订单编号，请在网关核对记录，勿重复提交", "NO_TASK_ID", this.name);
    }
    return { taskId, modelId: job.model || options.modelId, mode: job.mode };
  }

  async verifyOrder(taskId: string, requestId: string) {
    if (!TASK_ID.test(taskId)) return false;
    const job: Job = await this.call(this.config.baseUrl + "/media/jobs/" + encodeURIComponent(taskId));
    return (job.id ?? job.job_id) === taskId && job.idempotency_key === requestId;
  }

  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    if (!TASK_ID.test(taskId)) throw new ProviderError("订单编号无效", "BAD_PARAMETER", this.name);
    const uri = this.endpoint + "/" + encodeURIComponent(taskId);
    const job: Job = await this.call(uri);
    if ((job.id ?? job.job_id) !== taskId) throw new ProviderError("网关返回了另一笔订单", "UNKNOWN_STATUS", this.name);
    const states = new Map<string, TaskStatus["status"]>([
      ["queued", "pending"], ["running", "processing"], ["mirroring", "processing"], ["in_progress", "processing"],
      ["succeeded", "completed"], ["completed", "completed"], ["failed", "failed"],
      ["cancelled", "cancelled"], ["canceled", "cancelled"],
    ]);
    const status = states.get(job.status || "");
    if (!status) throw new ProviderError("订单状态暂时未知，请稍后查询原订单", "UNKNOWN_STATUS", this.name);
    const simulated = job.mode !== "live" || job.provider === "mock" || !!job.dry_run || !!job.vcr_replayed;
    const extra = { mode: job.mode, simulated, idempotencyKey: job.idempotency_key, estimatedUsd: job.estimated_usd, costUsd: job.cost_usd, model: job.model };
    if (status !== "completed") return { taskId, status, progress: job.progress, extra };
    let url = uri + "/content";
    if (!this.compatible) {
      const ref = job.assets?.find(a => (!a.modality || a.modality === "video") && a.url)?.url;
      if (!ref) throw new ProviderError("成片尚未就绪，请稍后重查原订单", "NO_RESULT", this.name);
      const asset = new URL(ref, this.config.baseUrl + "/");
      if (asset.origin !== new URL(this.config.baseUrl).origin || asset.username || asset.password ||
        !/^\/assets\/[a-z0-9_.-]+$/i.test(asset.pathname)) {
        throw new ProviderError("网关未提供同站成片地址，已停止下载", "BAD_ASSET", this.name);
      }
      url = asset.href;
    }
    await validateHost(url);
    const local = await downloadProviderVideo(url, this.getAuthHeaders(), job.mode);
    return { taskId, status, extra, result: { taskId, modelId: job.model ?? "", videoUrls: [local], extra } };
  }
}
