/**
 * Non-destructive video relay endpoint probe (issue #59).
 *
 * Users who only have a third-party relay URL and API key often do not know whether their
 * relay speaks OpenAI `/v1/videos`, legacy OpenAI-compatible `/v1/video/generations`, or
 * Atlas Cloud `/api/v1/model/generateVideo`, nor which custom model aliases are exposed.
 *
 * Safety contract:
 * - Strictly non-destructive: only issues `GET` (model listing) and `OPTIONS` (route shape
 *   inspection) — NEVER sends a billable `POST` that could enqueue a paid video job.
 * - Secret redaction: strips credentials from URLs and redacts API keys / Bearer tokens
 *   from all diagnostics, error strings, and discovered entries.
 */

import { openAIRelayPaths } from "./openai-relay-paths";

export type RelayCapability = "models_listed" | "verified" | "unverified" | "unsupported";

export type RelayProtocolKind =
  | "muxgate"
  | "openai-videos"
  | "openai-video-generations"
  | "atlas-cloud"
  | "unknown";

export interface DiscoveredVideoModel {
  id: string;
  ownedBy?: string;
  /** Heuristic hint: whether the alias appears to support reference-to-video / multi-shot */
  supportsReference: boolean;
  /** True when the alias lacks `/reference-to-video` and needs `allowCustomModel` passthrough */
  needsCustomPassthrough: boolean;
}

export interface EndpointShapeCheck {
  path: "/v1/media/jobs" | "/v1/videos" | "/v1/video/generations" | "/api/v1/model/generateVideo";
  url: string;
  method: "OPTIONS";
  status?: number;
  allowHeader?: string;
  capability: RelayCapability;
  /** A route-specific Allow header, never a successful video submission. */
  reachable: boolean;
  note: string;
}

export interface RecommendedRelaySettings {
  provider: "atlas-cloud" | "openai" | "muxgate";
  baseUrl: string;
  allowCustomModel: boolean;
  suggestedModel?: string;
}

export interface RelayProbeInput {
  baseUrl: string;
  apiKey?: string;
  /** Per-request timeout in ms (default 8000) */
  timeoutMs?: number;
  /** Injectable fetch implementation for unit tests */
  fetchImpl?: typeof fetch;
}

export interface RelayProbeResult {
  ok: boolean;
  normalizedBaseUrl: string;
  protocol: RelayProtocolKind;
  authStatus: "valid" | "invalid" | "unverified";
  modelsEndpoint?: string;
  totalModelsDiscovered: number;
  videoModels: DiscoveredVideoModel[];
  endpointChecks: EndpointShapeCheck[];
  diagnostics: string[];
  status: RelayCapability;
  capabilities: { models: RelayCapability; protocol: RelayCapability; videoCreate: RelayCapability; videoStatus: RelayCapability; videoDownload: RelayCapability };
  gatewayMode?: string;
  recommendation: RecommendedRelaySettings | null;
}

const DEFAULT_TIMEOUT_MS = 8000;

/** Patterns that clearly indicate non-video models even if substrings overlap. */
const NON_VIDEO_MODEL_RE =
  /(?:^|[-/_])(whisper|tts|speech|audio-only|embedding|embed|moderation|dall-e|gpt-image|flux|seedream|nano-banana|midjourney|sdxl|rerank|bge|text-embedding)(?:$|[-/_0-9.])/i;

/** Patterns covering major video model families and video task suffixes. */
const VIDEO_MODEL_RE =
  /(video|seedance|sora|veo|kling|hailuo|minimax[-/_]?h3|wan-?2\.[12567]|wan-?3|wanx|vidu|runway|gen-?[34]|luma|ray-?2|pika|pixverse|ltx|cogvideo|hunyuan-?video|mochi|svd|i2v|t2v|r2v|reference-to-video|image-to-video|text-to-video)/i;

const REFERENCE_CAPABLE_RE =
  /(\/reference-to-video|[-/_]r2v\b|reference|seedance[-/_]?2\.[05]|wan[-/_]?3\.0|minimax[-/_]?h3(?!-max))/i;

/**
 * Redact API keys, Bearer tokens, and common `sk-...` secret tokens from any text
 * so credentials never leak into diagnostics, logs, or API responses.
 */
export function redactSecrets(text: string, apiKey?: string): string {
  let out = text;
  const trimmedKey = apiKey?.trim();
  if (trimmedKey && trimmedKey.length >= 4) {
    out = out.split(trimmedKey).join("[REDACTED]");
  }
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, "$1[REDACTED]");
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{6,})\b/g, "[REDACTED]");
  out = out.replace(/(api[_-]?key\s*[:=]\s*)[^\s&"',;]+/gi, "$1[REDACTED]");
  return out;
}

/** Heuristic classifier for whether a discovered model ID is a video generation model. */
export function isLikelyVideoModel(modelId: string, mediaType?: string): boolean {
  const clean = modelId.trim();
  if (!clean) return false;
  if (mediaType) {
    const t = mediaType.trim().toLowerCase();
    if (t === "video" || t.includes("video")) return true;
    if (["image", "audio", "chat", "text", "embedding", "llm"].includes(t)) return false;
  }
  if (NON_VIDEO_MODEL_RE.test(clean)) return false;
  return VIDEO_MODEL_RE.test(clean);
}

/** Normalize user-supplied relay URL, stripping embedded credentials, query strings, and trailing slashes. */
function normalizeRelayUrl(raw: string): { normalized: string; origin: string; rootPrefix: string; explicitShape?: RelayProtocolKind; routeFragment: string } {
  const routes = openAIRelayPaths(raw.trim());
  const trimmed = routes.endpoint;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("无效的中转地址 URL（必须以 http:// 或 https:// 开头）");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("仅支持 http/https 协议的中转地址");
  }
  // Never retain embedded username/password, query params, or fragments
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const normalized = `${parsed.origin}${cleanPath}`;

  let explicitShape: RelayProtocolKind | undefined;
  let rootPath = cleanPath;
  if (cleanPath.endsWith("/v1/media/jobs")) {
    explicitShape = "muxgate";
    rootPath = cleanPath.slice(0, -"/v1/media/jobs".length);
  } else if (cleanPath.endsWith("/api/v1/model/generateVideo")) {
    explicitShape = "atlas-cloud";
    rootPath = cleanPath.slice(0, -"/api/v1/model/generateVideo".length);
  } else if (cleanPath.endsWith("/api/v1")) {
    explicitShape = "atlas-cloud";
    rootPath = cleanPath.slice(0, -"/api/v1".length);
  } else if (cleanPath.endsWith("/v1/video/generations")) {
    explicitShape = "openai-video-generations";
    rootPath = cleanPath.slice(0, -"/v1/video/generations".length);
  } else if (cleanPath.endsWith("/video/generations")) {
    explicitShape = "openai-video-generations";
    rootPath = cleanPath.slice(0, -"/video/generations".length);
  } else if (cleanPath.endsWith("/v1/videos")) {
    explicitShape = "openai-videos";
    rootPath = cleanPath.slice(0, -"/v1/videos".length);
  } else if (cleanPath.endsWith("/videos")) {
    explicitShape = "openai-videos";
    rootPath = cleanPath.slice(0, -"/videos".length);
  } else if (cleanPath.endsWith("/v1")) {
    rootPath = cleanPath.slice(0, -"/v1".length);
  } else if (cleanPath.endsWith("/models")) {
    rootPath = cleanPath.slice(0, -"/models".length).replace(/\/(?:api\/)?v1$/, "");
  }

  return {
    normalized,
    origin: parsed.origin,
    rootPrefix: `${parsed.origin}${rootPath.replace(/\/+$/, "")}`,
    explicitShape,
    routeFragment: routes.fragment,
  };
}

interface RawModelEntry {
  id: string;
  ownedBy?: string;
  type?: string;
  configured?: boolean;
  inputReference?: boolean;
}

/** Parse common OpenAI / Atlas / proxy `/models` JSON shapes into normalized entries. */
function parseModelsPayload(payload: unknown): RawModelEntry[] {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? Array.isArray((payload as { data?: unknown }).data)
        ? ((payload as { data: unknown[] }).data)
        : Array.isArray((payload as { models?: unknown }).models)
          ? ((payload as { models: unknown[] }).models)
          : []
      : [];

  const out: RawModelEntry[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item === "string") {
      const id = item.trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push({ id });
      }
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawId =
      typeof rec.id === "string"
        ? rec.id
        : typeof rec.model === "string"
          ? rec.model
          : typeof rec.name === "string"
            ? rec.name
            : "";
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const ownedBy =
      typeof rec.owned_by === "string"
        ? rec.owned_by
        : typeof rec.organization === "string"
          ? rec.organization
          : undefined;
    const type =
      typeof rec.type === "string"
        ? rec.type
        : typeof rec.media_type === "string"
          ? rec.media_type
          : undefined;
    out.push({
      id, ownedBy, type: typeof rec.modality === "string" ? rec.modality : type,
      configured: typeof rec.configured === "boolean" ? rec.configured : undefined,
      inputReference: typeof rec.input_reference === "boolean" ? rec.input_reference : undefined,
    });
  }
  return out;
}

/** Build ordered, deduplicated `GET /models` candidate URLs. */
function buildModelsCandidates(normalized: string, rootPrefix: string): string[] {
  const candidates: string[] = [];
  const push = (u: string) => {
    if (!candidates.includes(u)) candidates.push(u);
  };
  if (normalized.endsWith("/models")) {
    push(normalized);
  } else {
    // Strip video leaf endpoints if the user pasted a full video URL
    const stripped = normalized.replace(/\/(model\/generateVideo|media\/jobs|video\/generations|videos)$/, "");
    push(`${stripped}/models`);
  }
  push(`${rootPrefix}/v1/models`);
  push(`${rootPrefix}/api/v1/models`);
  push(`${rootPrefix}/models`);
  return candidates;
}

/** CORS headers and generic 204/405 responses say nothing about paid operations. */
function evaluateOptionsResponse(res: Response): Pick<EndpointShapeCheck, "reachable" | "capability" | "note" | "allowHeader"> {
  const allow = res.headers.get("allow") || undefined;
  const post = !!allow && /(?:^|,)\s*POST\s*(?:,|$)/i.test(allow);
  const unsupported = [404, 410, 501].includes(res.status) || (res.status === 405 && !!allow && !post);
  const reachable = post && (res.ok || res.status === 405);
  return {
    reachable,
    capability: unsupported ? "unsupported" : "unverified",
    allowHeader: allow,
    note: `HTTP ${res.status}. ${unsupported ? "Route not advertised." : "Video creation unverified."}`,
  };
}

/**
 * Probe a video relay endpoint non-destructively:
 * GET models and capability declarations, then inspect route hints with OPTIONS.
 * A candidate configuration is separate from a successful video order.
 */
export async function probeVideoRelayEndpoint(input: RelayProbeInput): Promise<RelayProbeResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const apiKey = input.apiKey?.trim() || "";
  const { normalized, rootPrefix, explicitShape, routeFragment } = normalizeRelayUrl(input.baseUrl);

  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const diagnostics: string[] = [];
  let authStatus: RelayProbeResult["authStatus"] = "unverified";
  let modelsEndpoint: string | undefined;
  let allModels: RawModelEntry[] = [];

  // Step 1: a listed model does not imply the key may submit it.
  const modelCandidates = buildModelsCandidates(normalized, rootPrefix);
  for (const url of modelCandidates) {
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 401 || res.status === 403) {
        authStatus = "invalid";
        modelsEndpoint = url;
        diagnostics.push(
          redactSecrets(`GET ${url} rejected credentials (HTTP ${res.status}). Check your API key or relay permissions.`, apiKey)
        );
        break;
      }
      if (res.ok) {
        const json = await res.json().catch(() => undefined);
        const parsed = parseModelsPayload(json);
        modelsEndpoint = url;
        // Many gateways publish their catalog without authenticating the key.
        authStatus = "unverified";
        allModels = parsed;
        diagnostics.push(
          `GET ${url} succeeded (HTTP ${res.status}), discovered ${parsed.length} total model(s).`
        );
        break;
      }
      diagnostics.push(`GET ${url} returned HTTP ${res.status}.`);
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), apiKey);
      diagnostics.push(`GET ${url} failed: ${msg}`);
    }
  }

  // Filter video models and sanitize any accidental secret-like values
  const videoModels: DiscoveredVideoModel[] = allModels
    .filter((m) => m.configured !== false && isLikelyVideoModel(m.id, m.type))
    .map((m) => {
      const safeId = redactSecrets(m.id, apiKey);
      const safeOwner = m.ownedBy ? redactSecrets(m.ownedBy, apiKey) : undefined;
      return {
        id: safeId,
        ...(safeOwner ? { ownedBy: safeOwner } : {}),
        supportsReference: m.inputReference ?? REFERENCE_CAPABLE_RE.test(safeId),
        needsCustomPassthrough: !safeId.includes("/reference-to-video"),
      };
    });

  if (allModels.length > 0 && videoModels.length === 0) {
    diagnostics.push(
      "Model catalog was reachable, but no obvious video model aliases matched. If your relay uses custom alias names, enable custom model passthrough (allowCustomModel)."
    );
  }

  // Explicit declarations can identify a protocol. They cannot prove video permissions.
  let gatewayMode: string | undefined;
  if (authStatus !== "invalid") {
    try {
      const response = await fetchImpl(rootPrefix + "/v1/capabilities", {
        method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      });
      const info = response.ok ? await response.json() : undefined;
      if (info?.object === "muxgate.capabilities" && info.video?.create === "/v1/videos"
        && info.video.retrieve === "/v1/videos/{id}" && info.video.content === "/v1/videos/{id}/content") {
        gatewayMode = ["live", "dry-run", "replay", "record"].includes(info.mode) ? info.mode : "unknown";
      }
    } catch { /* Other relays need not implement /capabilities. */ }
  }
  const paths: EndpointShapeCheck["path"][] = [
    "/v1/videos", "/v1/video/generations", "/api/v1/model/generateVideo", "/v1/media/jobs",
  ];
  const endpointChecks = await Promise.all(paths.map(async (path): Promise<EndpointShapeCheck> => {
    const url = rootPrefix + path;
    const method = "OPTIONS";
    try {
      const res = await fetchImpl(url, { method, headers, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      const evaluated = evaluateOptionsResponse(res);
      return { url, path, method, status: res.status, ...evaluated,
        ...(evaluated.allowHeader && { allowHeader: redactSecrets(evaluated.allowHeader, apiKey) }) };
    } catch (err) {
      const note = redactSecrets(err instanceof Error ? err.message : String(err), apiKey);
      return { url, path, method, reachable: false, capability: "unverified", note };
    }
  }));
  // Catch-all handlers sometimes emit the same Allow header for every path.
  if (endpointChecks.every(c => c.reachable)) {
    for (const check of endpointChecks) check.reachable = false;
  }
  const hints = endpointChecks.filter(c => c.reachable);
  const byPath: Record<EndpointShapeCheck["path"], Exclude<RelayProtocolKind, "unknown">> = {
    "/v1/videos": "openai-videos", "/v1/video/generations": "openai-video-generations",
    "/api/v1/model/generateVideo": "atlas-cloud", "/v1/media/jobs": "muxgate",
  };
  const protocol: RelayProtocolKind = gatewayMode ? "muxgate" :
    hints.length === 1 ? byPath[hints[0].path] :
    hints.find(c => byPath[c.path] === explicitShape) ? explicitShape! : "unknown";
  const suggestedModel = videoModels.find(m => m.supportsReference)?.id ?? videoModels[0]?.id;
  const recommendation = protocol === "unknown" || authStatus === "invalid" ? null : {
    provider: protocol === "muxgate" || protocol === "atlas-cloud" ? protocol : "openai" as const,
    baseUrl: rootPrefix + (protocol === "muxgate" ? (explicitShape === "openai-videos" ? "/v1/videos" : "/v1/media/jobs")
      : protocol === "atlas-cloud" ? "/api/v1" : protocol === "openai-video-generations" ? "/v1/video/generations" : "/v1") +
      (protocol === "openai-videos" || protocol === "openai-video-generations" ? routeFragment : ""),
    allowCustomModel: protocol !== "atlas-cloud" || !suggestedModel?.includes("/reference-to-video"),
    ...(suggestedModel && { suggestedModel }),
  };
  const unsupported = !gatewayMode && endpointChecks.every(c => c.capability === "unsupported");
  const capabilities: RelayProbeResult["capabilities"] = {
    models: allModels.length ? "models_listed" : "unverified",
    protocol: gatewayMode ? "verified" : "unverified",
    videoCreate: unsupported ? "unsupported" : "unverified",
    videoStatus: "unverified",
    videoDownload: "unverified",
  };
  diagnostics.push("No video was submitted. Catalog access and route declarations do not verify creation, status or download.");
  return {
    // Legacy consumers use ok as a green video light. Read-only discovery cannot supply that evidence.
    ok: false,
    status: unsupported ? "unsupported" : capabilities.models,
    capabilities, gatewayMode,
    normalizedBaseUrl: normalized, protocol, authStatus,
    ...(modelsEndpoint ? { modelsEndpoint } : {}),
    totalModelsDiscovered: allModels.length,
    videoModels, endpointChecks, diagnostics, recommendation,
  };
}
