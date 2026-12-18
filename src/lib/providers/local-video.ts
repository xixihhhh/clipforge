/**
 * Local Zero-API-Cost Video Generation Adapter.
 *
 * Supports self-hosted local/LAN video inference servers with zero per-second cloud billing:
 * 1. **ComfyUI** local server:
 *    - `POST /prompt` with pluggable workflow JSON template + automatic prompt/image/seed/size node injection
 *    - `GET /history/:id` polling until output clip is ready
 *    - `GET /view` download helper returning raw bytes + content type
 * 2. **LTX-2.5 / FreeVideo** OpenAI-compatible local server:
 *    - `POST /v1/video/generations` or `POST /v1/videos`
 *    - Handles both synchronous (immediate video URL) and asynchronous (job ID + poll) servers
 *
 * Security boundary (explicit opt-in host validation):
 * - No silent localhost probing: the user MUST explicitly configure `baseUrl`.
 * - Localhost and RFC1918/ULA LAN hosts are allowed ONLY when explicitly passed in `baseUrl`
 *   (and LAN can be restricted to loopback-only via `allowLan: false`).
 * - Cloud metadata / link-local (`169.254.0.0/16`, `fe80::`, `0.0.0.0`, `::`) are ALWAYS blocked.
 * - Redirects are disabled (`redirect: "error"`) to prevent redirect-based SSRF.
 */

import net from "node:net";
import { ProviderError } from "./base";
import type {
  AIProvider,
  ImageResult,
  MediaType,
  Model,
  ProviderConfig,
  TaskStatus,
  TaskStatusEnum,
  VideoOptions,
  VideoResult,
} from "./types";

export type LocalVideoBackend = "comfyui" | "openai-local" | "ltx-2.5" | "freevideo";

export type LocalHostClass = "loopback" | "lan" | "metadata_blocked" | "public";

export interface ComfyWorkflowNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string };
}

export type ComfyWorkflowGraph = Record<string, ComfyWorkflowNode>;

export interface ComfyWorkflowMapping {
  promptNodeId?: string;
  negativePromptNodeId?: string;
  imageNodeId?: string;
  seedNodeId?: string;
  latentNodeId?: string;
}

export interface ComfyOutputRef {
  filename: string;
  subfolder?: string;
  type?: string;
  viewUrl: string;
}

export interface LocalVideoConfig extends Omit<ProviderConfig, "apiKey" | "name"> {
  name?: string;
  /** Optional bearer token (zero-API-cost local servers typically omit this) */
  apiKey?: string;
  /** Backend protocol: ComfyUI or OpenAI-compatible local video (LTX-2.5 / FreeVideo) */
  backend: LocalVideoBackend;
  /** Explicit OpenAI-compatible submission path (auto-detected from baseUrl when omitted) */
  videoEndpoint?: "/v1/video/generations" | "/v1/videos";
  /** Pluggable ComfyUI workflow JSON template (overrides default template) */
  workflowTemplate?: ComfyWorkflowGraph;
  /** Optional explicit node IDs for ComfyUI prompt/image/seed/size injection */
  workflowMapping?: ComfyWorkflowMapping;
  /** Allow private RFC1918/ULA LAN hosts when explicitly configured in baseUrl (default true) */
  allowLan?: boolean;
  /** Allow public non-local hosts (default false — local adapter stays local unless explicitly opted in) */
  allowRemoteHost?: boolean;
  /** Injectable fetch implementation for unit tests */
  fetchImpl?: typeof fetch;
}

const METADATA_HOSTNAMES = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
]);

/** Pure host classifier used by explicit opt-in host validation. */
export function classifyLocalVideoHost(rawHostname: string): LocalHostClass {
  const host = rawHostname.replace(/^\[/, "").replace(/\]$/, "").trim().toLowerCase();
  if (!host || METADATA_HOSTNAMES.has(host)) return "metadata_blocked";

  if (host === "localhost" || host === "localhost.localdomain") return "loopback";
  if (host.endsWith(".local")) return "lan";

  if (net.isIPv4(host)) {
    const p = host.split(".").map(Number);
    if (p[0] === 0) return "metadata_blocked"; // 0.0.0.0/8 unspecified
    if (p[0] === 169 && p[1] === 254) return "metadata_blocked"; // link-local / cloud metadata
    if (p[0] === 127) return "loopback"; // 127.0.0.0/8
    if (p[0] === 10) return "lan"; // 10.0.0.0/8
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return "lan"; // 172.16.0.0/12
    if (p[0] === 192 && p[1] === 168) return "lan"; // 192.168.0.0/16
    if (p[0] >= 224) return "metadata_blocked"; // multicast/reserved
    return "public";
  }

  if (net.isIPv6(host)) {
    if (host === "::1") return "loopback";
    if (host === "::" || host.startsWith("fe80")) return "metadata_blocked";
    if (host.startsWith("fc") || host.startsWith("fd")) return "lan";
    const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return classifyLocalVideoHost(mapped[1]);
    return "public";
  }

  return "public";
}

/**
 * Validate an explicitly configured local video base URL.
 * Rejects empty URLs (no silent localhost fallback), non-HTTP schemes, cloud metadata /
 * link-local addresses, LAN hosts when `allowLan === false`, and public hosts unless
 * `allowRemoteHost === true`.
 */
export function assertLocalVideoHostAllowed(
  rawBaseUrl: string | undefined | null,
  opts: { allowLan?: boolean; allowRemoteHost?: boolean } = {}
): { normalizedBaseUrl: string; hostClass: LocalHostClass } {
  const trimmed = (rawBaseUrl ?? "").trim();
  if (!trimmed) {
    throw new ProviderError(
      "本地视频适配器必须显式配置 baseUrl（如 http://127.0.0.1:8188），不允许隐式探测本地端口",
      "MISSING_BASE_URL",
      "local-video"
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ProviderError(`无效的本地视频服务地址: ${trimmed}`, "INVALID_BASE_URL", "local-video");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ProviderError("本地视频服务仅支持 http:// 或 https:// 协议", "INVALID_PROTOCOL", "local-video");
  }

  const hostClass = classifyLocalVideoHost(parsed.hostname);
  if (hostClass === "metadata_blocked") {
    throw new ProviderError(
      `目标地址被安全策略禁止（保留/元数据地址 ${parsed.hostname}）`,
      "HOST_BLOCKED",
      "local-video"
    );
  }
  if (hostClass === "lan" && opts.allowLan === false) {
    throw new ProviderError(
      `局域网地址 ${parsed.hostname} 未开启放行（需允许 allowLan 或改用本机回环地址）`,
      "HOST_NOT_ALLOWED",
      "local-video"
    );
  }
  if (hostClass === "public" && opts.allowRemoteHost !== true) {
    throw new ProviderError(
      `本地视频适配器默认仅允许显式配置的本机/局域网地址，拒绝公网主机 ${parsed.hostname}（如需放行请显式设置 allowRemoteHost: true）`,
      "HOST_NOT_ALLOWED",
      "local-video"
    );
  }

  parsed.search = "";
  parsed.hash = "";
  const normalizedBaseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  return { normalizedBaseUrl, hostClass };
}

const VALID_LOCAL_BACKENDS = new Set<LocalVideoBackend>([
  "comfyui",
  "openai-local",
  "ltx-2.5",
  "freevideo",
]);

/**
 * Infer the local video backend protocol from explicit config, model ID, or baseUrl path.
 * - Explicit `extra.backend` takes highest priority.
 * - `comfyui/*` model IDs always route to ComfyUI; `ltx*` / `freevideo*` route to OpenAI-compatible local.
 * - URLs ending in `/v1`, `/videos`, or `/video/generations` route to OpenAI-compatible local.
 * - Defaults to `comfyui` otherwise.
 */
export function inferLocalVideoBackend(
  baseUrl?: string,
  extra?: Record<string, unknown>
): LocalVideoBackend {
  const explicit = typeof extra?.backend === "string" ? extra.backend.trim().toLowerCase() : "";
  if (VALID_LOCAL_BACKENDS.has(explicit as LocalVideoBackend)) {
    return explicit as LocalVideoBackend;
  }
  const modelId = typeof extra?.modelId === "string" ? extra.modelId.trim().toLowerCase() : "";
  if (modelId.startsWith("comfyui/")) return "comfyui";
  if (modelId.startsWith("ltx") || modelId.startsWith("freevideo")) return "openai-local";
  const normalized = (baseUrl ?? "").trim().replace(/\/+$/, "").toLowerCase();
  if (/\/v1(?:\/(?:video\/generations|videos))?$|\/(?:video\/generations|videos)$/.test(normalized)) {
    return "openai-local";
  }
  return "comfyui";
}

/** Minimal built-in ComfyUI video workflow template (pluggable via `workflowTemplate`). */
export const DEFAULT_COMFY_VIDEO_WORKFLOW: ComfyWorkflowGraph = {
  "1": {
    class_type: "CLIPTextEncode",
    _meta: { title: "Positive Prompt" },
    inputs: { text: "{{PROMPT}}" },
  },
  "2": {
    class_type: "CLIPTextEncode",
    _meta: { title: "Negative Prompt" },
    inputs: { text: "{{NEGATIVE_PROMPT}}" },
  },
  "3": {
    class_type: "LoadImage",
    _meta: { title: "First Frame Image" },
    inputs: { image: "{{IMAGE}}" },
  },
  "4": {
    class_type: "EmptyLTXVLatentVideo",
    _meta: { title: "Video Dimensions" },
    inputs: { width: 720, height: 1280, length: 97, batch_size: 1 },
  },
  "5": {
    class_type: "KSampler",
    _meta: { title: "Sampler" },
    inputs: { seed: 42, steps: 20, cfg: 6.5 },
  },
  "6": {
    class_type: "VHS_VideoCombine",
    _meta: { title: "Video Output" },
    inputs: { frame_rate: 24, format: "video/h264-mp4", filename_prefix: "clipforge" },
  },
};

/**
 * Pure ComfyUI workflow injector: deep-clones the workflow template, replaces `{{...}}`
 * placeholders, and injects prompt, negative prompt, first-frame image, seed, width, height,
 * and frame count via explicit node mappings or class_type auto-detection.
 */
export function injectComfyWorkflow(
  template: ComfyWorkflowGraph,
  options: VideoOptions,
  mapping?: ComfyWorkflowMapping
): ComfyWorkflowGraph {
  const cloned = JSON.parse(JSON.stringify(template)) as ComfyWorkflowGraph;
  const promptText = options.prompt;
  const negativeText = options.negativePrompt ?? "";
  const imageRef = options.firstFrameUrl ?? options.referenceImageUrls?.[0] ?? "";
  const fps = options.fps ?? 24;
  const duration = options.duration ?? 5;
  const frames = Math.max(1, Math.round(duration * fps) + 1);
  const seed = options.seed;

  let positiveInjected = false;
  let negativeInjected = false;
  let imageInjected = false;

  // Pass 1: placeholder substitution across all node inputs
  for (const node of Object.values(cloned)) {
    if (!node?.inputs || typeof node.inputs !== "object") continue;
    for (const [k, v] of Object.entries(node.inputs)) {
      if (typeof v !== "string") continue;
      if (v.includes("{{PROMPT}}")) {
        node.inputs[k] = v.replaceAll("{{PROMPT}}", promptText);
        positiveInjected = true;
      } else if (v.includes("{{NEGATIVE_PROMPT}}")) {
        node.inputs[k] = v.replaceAll("{{NEGATIVE_PROMPT}}", negativeText);
        negativeInjected = true;
      } else if (v.includes("{{IMAGE}}")) {
        node.inputs[k] = v.replaceAll("{{IMAGE}}", imageRef);
        imageInjected = true;
      }
    }
  }

  // Pass 2: explicit node ID overrides
  if (mapping?.promptNodeId && cloned[mapping.promptNodeId]?.inputs) {
    cloned[mapping.promptNodeId].inputs.text = promptText;
    positiveInjected = true;
  }
  if (mapping?.negativePromptNodeId && cloned[mapping.negativePromptNodeId]?.inputs && negativeText) {
    cloned[mapping.negativePromptNodeId].inputs.text = negativeText;
    negativeInjected = true;
  }
  if (mapping?.imageNodeId && cloned[mapping.imageNodeId]?.inputs && imageRef) {
    cloned[mapping.imageNodeId].inputs.image = imageRef;
    imageInjected = true;
  }
  if (mapping?.seedNodeId && cloned[mapping.seedNodeId]?.inputs && seed !== undefined) {
    cloned[mapping.seedNodeId].inputs.seed = seed;
  }
  if (mapping?.latentNodeId && cloned[mapping.latentNodeId]?.inputs) {
    const inp = cloned[mapping.latentNodeId].inputs;
    if (options.width) inp.width = options.width;
    if (options.height) inp.height = options.height;
    if ("length" in inp) inp.length = frames;
  }

  // Pass 3: class_type auto-detection for templates without placeholders or explicit mapping
  const entries = Object.entries(cloned);
  if (!positiveInjected) {
    const pos = entries.find(
      ([, n]) =>
        /CLIPTextEncode/i.test(n.class_type) &&
        !/negative/i.test(n._meta?.title ?? "")
    );
    if (pos) pos[1].inputs.text = promptText;
  }
  if (!negativeInjected && negativeText) {
    const neg = entries.find(
      ([, n]) =>
        /CLIPTextEncode/i.test(n.class_type) &&
        /negative/i.test(n._meta?.title ?? "")
    );
    if (neg) neg[1].inputs.text = negativeText;
  }
  if (!imageInjected && imageRef) {
    const imgNode = entries.find(([, n]) => /LoadImage/i.test(n.class_type));
    if (imgNode) imgNode[1].inputs.image = imageRef;
  }
  if (seed !== undefined && !mapping?.seedNodeId) {
    const sampler = entries.find(([, n]) => /KSampler|RandomNoise/i.test(n.class_type));
    if (sampler) {
      if ("noise_seed" in sampler[1].inputs) sampler[1].inputs.noise_seed = seed;
      else sampler[1].inputs.seed = seed;
    }
  }
  if (!mapping?.latentNodeId) {
    const latent = entries.find(([, n]) => /Empty.*Latent/i.test(n.class_type));
    if (latent) {
      if (options.width) latent[1].inputs.width = options.width;
      if (options.height) latent[1].inputs.height = options.height;
      if (options.duration && "length" in latent[1].inputs) {
        latent[1].inputs.length = frames;
      }
    }
  }

  return cloned;
}

const LOCAL_VIDEO_MODELS: ReadonlyArray<Omit<Model, "provider">> = [
  {
    id: "comfyui/wan2.2-i2v",
    name: "ComfyUI · Wan 2.2 Local I2V",
    description: "Zero-API-cost local ComfyUI workflow (image/text-to-video)",
    modes: ["text-to-video", "image-to-video"],
    mediaType: "video",
  },
  {
    id: "comfyui/ltx-2.5",
    name: "ComfyUI · LTX-2.5 Local Video",
    description: "Zero-API-cost local ComfyUI LTX-2.5 workflow with native audio",
    modes: ["text-to-video", "image-to-video"],
    mediaType: "video",
    supportsAudio: true,
  },
  {
    id: "ltx-2.5-local",
    name: "LTX-2.5 Local (OpenAI-Compatible)",
    description: "Self-hosted LTX-2.5 server via /v1/video/generations or /v1/videos",
    modes: ["text-to-video", "image-to-video"],
    mediaType: "video",
    supportsAudio: true,
  },
  {
    id: "freevideo-local",
    name: "FreeVideo Local (OpenAI-Compatible)",
    description: "Zero-API-cost OpenAI-compatible local video server",
    modes: ["text-to-video", "image-to-video"],
    mediaType: "video",
  },
];

interface ComfyHistoryFile {
  filename: string;
  subfolder?: string;
  type?: string;
}

interface ComfyHistoryEntry {
  status?: { status_str?: string; completed?: boolean; messages?: unknown[] };
  outputs?: Record<
    string,
    {
      gifs?: ComfyHistoryFile[];
      videos?: ComfyHistoryFile[];
      images?: ComfyHistoryFile[];
    }
  >;
}

/**
 * Local Zero-API-Cost Video Provider supporting ComfyUI and OpenAI-compatible local
 * endpoints (LTX-2.5 / FreeVideo).
 */
export class LocalVideoProvider implements AIProvider {
  readonly name: string;
  readonly displayName: string;

  private readonly backend: "comfyui" | "openai-local";
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly extraHeaders: Record<string, string>;
  private readonly videoEndpoint: "/v1/video/generations" | "/v1/videos";
  private readonly workflowTemplate: ComfyWorkflowGraph;
  private readonly workflowMapping?: ComfyWorkflowMapping;
  private readonly fetchImpl: typeof fetch;
  /** Caches completed synchronous results & submitted model IDs keyed by taskId */
  private readonly taskCache = new Map<string, TaskStatus>();
  private readonly taskModels = new Map<string, string>();

  constructor(config: LocalVideoConfig) {
    const { normalizedBaseUrl } = assertLocalVideoHostAllowed(config.baseUrl, {
      allowLan: config.allowLan,
      allowRemoteHost: config.allowRemoteHost,
    });

    this.name = config.name || "local-video";
    this.backend = config.backend === "comfyui" ? "comfyui" : "openai-local";
    this.displayName =
      this.backend === "comfyui"
        ? "Local ComfyUI Video"
        : "Local OpenAI-Compatible Video (LTX-2.5 / FreeVideo)";
    this.apiKey = (config.apiKey ?? "").trim();
    this.timeoutMs = config.timeout ?? 60000;
    this.extraHeaders = config.headers ?? {};
    this.workflowTemplate = config.workflowTemplate ?? DEFAULT_COMFY_VIDEO_WORKFLOW;
    this.workflowMapping = config.workflowMapping;
    this.fetchImpl = config.fetchImpl ?? fetch;

    if (this.backend === "openai-local") {
      // Detect explicit endpoint suffix from baseUrl if provided
      if (config.videoEndpoint) {
        this.videoEndpoint = config.videoEndpoint;
      } else if (normalizedBaseUrl.endsWith("/videos")) {
        this.videoEndpoint = "/v1/videos";
      } else {
        this.videoEndpoint = "/v1/video/generations";
      }
      // Strip trailing /v1, /v1/videos, /v1/video/generations so path joins never double `/v1`
      this.baseUrl = normalizedBaseUrl.replace(/\/v1(?:\/(?:video\/generations|videos))?$|\/(?:video\/generations|videos)$/, "");
    } else {
      this.videoEndpoint = "/v1/video/generations";
      this.baseUrl = normalizedBaseUrl;
    }
  }

  async generateImage(): Promise<ImageResult> {
    throw new ProviderError(
      "LocalVideoProvider 仅支持本地视频生成，不支持图片生成",
      "NOT_SUPPORTED",
      this.name
    );
  }

  async submitVideoTask(options: VideoOptions): Promise<{ taskId: string; modelId: string }> {
    if (this.backend === "comfyui") {
      return this.submitComfyTask(options);
    }
    return this.submitOpenAILocalTask(options);
  }

  async getTaskStatus(taskId: string): Promise<TaskStatus> {
    const cached = this.taskCache.get(taskId);
    if (cached) return cached;
    if (this.backend === "comfyui") {
      return this.getComfyTaskStatus(taskId);
    }
    return this.getOpenAILocalTaskStatus(taskId);
  }

  async waitForTask(
    taskId: string,
    options: { interval?: number; maxAttempts?: number } = {}
  ): Promise<TaskStatus> {
    const interval = options.interval ?? 2000;
    const maxAttempts = options.maxAttempts ?? 180;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const status = await this.getTaskStatus(taskId);
      if (status.status === "completed") return status;
      if (status.status === "failed") {
        const err = new ProviderError(
          `本地视频任务失败: ${status.error ?? "未知错误"}`,
          status.errorCode ?? "TASK_FAILED",
          this.name
        );
        err.taskId = taskId;
        throw err;
      }
      if (status.status === "cancelled") return status;
      if (interval > 0) {
        await new Promise((r) => setTimeout(r, interval));
      }
    }
    const err = new ProviderError(
      `本地视频任务轮询超时（已尝试 ${maxAttempts} 次，任务 ${taskId}）`,
      "POLL_TIMEOUT",
      this.name
    );
    err.taskId = taskId;
    throw err;
  }

  async generateVideo(
    options: VideoOptions,
    pollOpts?: { interval?: number; maxAttempts?: number }
  ): Promise<VideoResult> {
    const startTime = Date.now();
    const { taskId, modelId } = await this.submitVideoTask(options);
    const finalStatus = await this.waitForTask(taskId, pollOpts);
    const result = finalStatus.result;
    if (!result || !("videoUrls" in result) || !result.videoUrls.length) {
      throw new ProviderError("本地视频生成完成但未返回视频地址", "NO_RESULT", this.name);
    }
    return {
      ...result,
      modelId: result.modelId || modelId,
      processingTime: Date.now() - startTime,
    };
  }

  async listModels(mediaType?: MediaType): Promise<Model[]> {
    const models: Model[] = LOCAL_VIDEO_MODELS.map((m) => ({ ...m, provider: this.name }));
    return mediaType ? models.filter((m) => m.mediaType === mediaType) : models;
  }

  /**
   * Download a completed ComfyUI output clip via `GET /view`.
   * Re-validates that the target URL stays on the configured local ComfyUI origin.
   */
  async downloadComfyOutput(
    ref: Pick<ComfyOutputRef, "filename" | "subfolder" | "type">
  ): Promise<{ bytes: Uint8Array; contentType: string; filename: string }> {
    const qs = new URLSearchParams({
      filename: ref.filename,
      subfolder: ref.subfolder ?? "",
      type: ref.type ?? "output",
    });
    const url = `${this.baseUrl}/view?${qs.toString()}`;
    const res = await this.fetchImpl(url, {
      method: "GET",
      headers: this.buildHeaders(false),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new ProviderError(
        `ComfyUI 下载输出失败: HTTP ${res.status} ${res.statusText}`,
        "DOWNLOAD_FAILED",
        this.name,
        res.status
      );
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0) {
      throw new ProviderError("ComfyUI 返回空视频文件", "EMPTY_OUTPUT", this.name);
    }
    return {
      bytes,
      contentType: res.headers.get("content-type") || "video/mp4",
      filename: ref.filename,
    };
  }

  // ==================== Private: ComfyUI ====================

  private async submitComfyTask(options: VideoOptions): Promise<{ taskId: string; modelId: string }> {
    const template =
      (options.extra?.workflowTemplate as ComfyWorkflowGraph | undefined) ?? this.workflowTemplate;
    const mapping =
      (options.extra?.workflowMapping as ComfyWorkflowMapping | undefined) ?? this.workflowMapping;
    const workflow = injectComfyWorkflow(template, options, mapping);

    const res = await this.fetchImpl(`${this.baseUrl}/prompt`, {
      method: "POST",
      headers: this.buildHeaders(true),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify({
        prompt: workflow,
        client_id: `clipforge-${crypto.randomUUID().slice(0, 8)}`,
      }),
    });

    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ProviderError(
        `ComfyUI 提交失败: HTTP ${res.status} ${res.statusText}${detail ? ` - ${detail}` : ""}`,
        "API_ERROR",
        this.name,
        res.status
      );
    }

    const data = (await res.json()) as { prompt_id?: string; error?: unknown };
    if (!data.prompt_id) {
      throw new ProviderError(
        `ComfyUI 未返回 prompt_id: ${JSON.stringify(data).slice(0, 200)}`,
        "NO_TASK_ID",
        this.name
      );
    }
    this.taskModels.set(data.prompt_id, options.modelId);
    return { taskId: data.prompt_id, modelId: options.modelId };
  }

  private async getComfyTaskStatus(taskId: string): Promise<TaskStatus> {
    const res = await this.fetchImpl(`${this.baseUrl}/history/${encodeURIComponent(taskId)}`, {
      method: "GET",
      headers: this.buildHeaders(false),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new ProviderError(
        `ComfyUI 查询历史失败: HTTP ${res.status} ${res.statusText}`,
        "API_ERROR",
        this.name,
        res.status
      );
    }

    const history = (await res.json()) as Record<string, ComfyHistoryEntry>;
    const entry = history?.[taskId];
    if (!entry) {
      return { taskId, status: "processing" };
    }
    if (entry.status?.status_str === "error") {
      return {
        taskId,
        status: "failed",
        error: "ComfyUI workflow execution failed",
        errorCode: "COMFY_EXECUTION_ERROR",
      };
    }

    const outputs: ComfyOutputRef[] = [];
    for (const nodeOut of Object.values(entry.outputs ?? {})) {
      const candidates = [
        ...(nodeOut.videos ?? []),
        ...(nodeOut.gifs ?? []),
        ...(nodeOut.images ?? []).filter((f) => /\.(mp4|webm|mov|mkv|gif)$/i.test(f.filename)),
      ];
      for (const file of candidates) {
        if (!file?.filename) continue;
        const qs = new URLSearchParams({
          filename: file.filename,
          subfolder: file.subfolder ?? "",
          type: file.type ?? "output",
        });
        outputs.push({
          filename: file.filename,
          subfolder: file.subfolder ?? "",
          type: file.type ?? "output",
          viewUrl: `${this.baseUrl}/view?${qs.toString()}`,
        });
      }
    }

    if (outputs.length > 0) {
      return {
        taskId,
        status: "completed",
        result: {
          taskId,
          modelId: this.taskModels.get(taskId) ?? "comfyui",
          videoUrls: outputs.map((o) => o.viewUrl),
          extra: { comfyOutputs: outputs },
        },
      };
    }

    if (entry.status?.completed) {
      return {
        taskId,
        status: "failed",
        error: "ComfyUI 任务已完成但未产出视频文件",
        errorCode: "EMPTY_OUTPUT",
      };
    }

    return { taskId, status: "processing" };
  }

  // ==================== Private: OpenAI-compatible local (LTX-2.5 / FreeVideo) ====================

  private async submitOpenAILocalTask(options: VideoOptions): Promise<{ taskId: string; modelId: string }> {
    const url = `${this.baseUrl}${this.videoEndpoint}`;
    const size =
      options.openaiSize?.trim() ||
      (options.width && options.height ? `${options.width}x${options.height}` : undefined);
    const body: Record<string, unknown> = {
      model: options.modelId,
      prompt: options.prompt,
      ...(options.negativePrompt ? { negative_prompt: options.negativePrompt } : {}),
      ...(options.duration !== undefined ? { duration: options.duration, seconds: String(options.duration) } : {}),
      ...(options.width ? { width: options.width } : {}),
      ...(options.height ? { height: options.height } : {}),
      ...(size ? { size } : {}),
      ...(options.fps ? { fps: options.fps } : {}),
      ...(options.seed !== undefined ? { seed: options.seed } : {}),
      ...(options.firstFrameUrl ? { image: options.firstFrameUrl, input_reference: options.firstFrameUrl } : {}),
      ...(options.audioEnabled !== undefined ? { generate_audio: options.audioEnabled } : {}),
      ...options.extra,
    };

    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: this.buildHeaders(true),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ProviderError(
        `本地视频接口提交失败: HTTP ${res.status} ${res.statusText}${detail ? ` - ${detail}` : ""}`,
        "API_ERROR",
        this.name,
        res.status
      );
    }

    const payload = (await res.json()) as {
      id?: string;
      task_id?: string;
      status?: string;
      video_url?: string;
      url?: string;
      outputs?: string[];
      data?: Array<{ url?: string; video_url?: string }>;
    };

    const immediateUrls = this.extractOpenAIVideoUrls(payload);
    const taskId = payload.id || payload.task_id || `local-sync-${crypto.randomUUID().slice(0, 8)}`;
    this.taskModels.set(taskId, options.modelId);

    // Synchronous local server returned the final video URL directly on POST
    if (immediateUrls.length > 0 && (!payload.status || ["completed", "succeeded", "done"].includes(payload.status.toLowerCase()))) {
      this.taskCache.set(taskId, {
        taskId,
        status: "completed",
        result: {
          taskId,
          modelId: options.modelId,
          videoUrls: immediateUrls,
          duration: options.duration,
          hasAudio: options.audioEnabled ?? false,
        },
      });
      return { taskId, modelId: options.modelId };
    }

    if (!payload.id && !payload.task_id) {
      throw new ProviderError(
        `本地视频接口既未返回任务 ID 也未返回视频地址: ${JSON.stringify(payload).slice(0, 200)}`,
        "NO_TASK_ID",
        this.name
      );
    }
    return { taskId, modelId: options.modelId };
  }

  private async getOpenAILocalTaskStatus(taskId: string): Promise<TaskStatus> {
    const statusBase = this.videoEndpoint === "/v1/videos" ? "/v1/videos" : "/v1/video/generations";
    const res = await this.fetchImpl(`${this.baseUrl}${statusBase}/${encodeURIComponent(taskId)}`, {
      method: "GET",
      headers: this.buildHeaders(false),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      throw new ProviderError(
        `本地视频任务状态查询失败: HTTP ${res.status} ${res.statusText}`,
        "API_ERROR",
        this.name,
        res.status
      );
    }

    const payload = (await res.json()) as {
      id?: string;
      status?: string;
      progress?: number;
      model?: string;
      video_url?: string;
      url?: string;
      outputs?: string[];
      data?: Array<{ url?: string; video_url?: string }>;
      error?: string | { message?: string; code?: string };
    };

    const statusMap: Record<string, TaskStatusEnum> = {
      queued: "pending",
      pending: "pending",
      in_progress: "processing",
      processing: "processing",
      running: "processing",
      completed: "completed",
      succeeded: "completed",
      done: "completed",
      failed: "failed",
      error: "failed",
      cancelled: "cancelled",
      canceled: "cancelled",
    };
    const mapped = statusMap[(payload.status ?? "").toLowerCase()] ?? "processing";

    const out: TaskStatus = {
      taskId,
      status: mapped,
      ...(typeof payload.progress === "number" ? { progress: payload.progress } : {}),
    };

    if (mapped === "failed") {
      if (typeof payload.error === "string") out.error = payload.error;
      else if (payload.error) {
        out.error = payload.error.message;
        out.errorCode = payload.error.code;
      } else {
        out.error = "本地视频生成失败";
      }
      return out;
    }

    if (mapped === "completed") {
      const urls = this.extractOpenAIVideoUrls(payload);
      const finalUrls =
        urls.length > 0
          ? urls
          : this.videoEndpoint === "/v1/videos"
            ? [`${this.baseUrl}/v1/videos/${encodeURIComponent(taskId)}/content`]
            : [];
      out.result = {
        taskId,
        modelId: payload.model ?? this.taskModels.get(taskId) ?? "",
        videoUrls: finalUrls,
      };
    }

    return out;
  }

  private extractOpenAIVideoUrls(payload: {
    video_url?: string;
    url?: string;
    outputs?: string[];
    data?: Array<{ url?: string; video_url?: string }>;
  }): string[] {
    const urls: string[] = [];
    if (typeof payload.video_url === "string" && payload.video_url) urls.push(payload.video_url);
    if (typeof payload.url === "string" && payload.url) urls.push(payload.url);
    if (Array.isArray(payload.outputs)) {
      for (const u of payload.outputs) if (typeof u === "string" && u) urls.push(u);
    }
    if (Array.isArray(payload.data)) {
      for (const item of payload.data) {
        if (typeof item?.url === "string" && item.url) urls.push(item.url);
        else if (typeof item?.video_url === "string" && item.video_url) urls.push(item.video_url);
      }
    }
    return [...new Set(urls)];
  }

  private buildHeaders(jsonBody: boolean): Record<string, string> {
    return {
      ...(jsonBody ? { "Content-Type": "application/json" } : {}),
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      ...this.extraHeaders,
    };
  }
}
