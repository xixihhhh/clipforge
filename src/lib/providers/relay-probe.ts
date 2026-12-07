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

export type RelayProtocolKind =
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
  path: "/v1/videos" | "/v1/video/generations" | "/api/v1/model/generateVideo";
  url: string;
  method: "OPTIONS";
  status?: number;
  allowHeader?: string;
  reachable: boolean;
  note: string;
}

export interface RecommendedRelaySettings {
  provider: "atlas-cloud" | "openai";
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
  recommendation: RecommendedRelaySettings;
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
function normalizeRelayUrl(raw: string): { normalized: string; origin: string; rootPrefix: string; explicitShape?: RelayProtocolKind } {
  const trimmed = raw.trim();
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
  if (cleanPath.endsWith("/api/v1/model/generateVideo")) {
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
  };
}

interface RawModelEntry {
  id: string;
  ownedBy?: string;
  type?: string;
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
    out.push({ id, ownedBy, type });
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
    const stripped = normalized.replace(/\/(model\/generateVideo|video\/generations|videos)$/, "");
    push(`${stripped}/models`);
  }
  push(`${rootPrefix}/v1/models`);
  push(`${rootPrefix}/api/v1/models`);
  push(`${rootPrefix}/models`);
  return candidates;
}

/** Interpret an `OPTIONS` response as evidence of whether an endpoint route exists (without billing). */
function evaluateOptionsResponse(
  res: Response
): { reachable: boolean; allowHeader?: string; note: string } {
  const allow = res.headers.get("allow") ?? res.headers.get("access-control-allow-methods") ?? undefined;
  if (res.status === 404 || res.status === 410 || res.status === 501) {
    return { reachable: false, allowHeader: allow, note: `HTTP ${res.status} (route not present)` };
  }
  if (res.status === 401 || res.status === 403) {
    return { reachable: true, allowHeader: allow, note: `HTTP ${res.status} (route exists, auth required/rejected)` };
  }
  if (res.status === 405) {
    const allowsPost = allow ? /\bPOST\b/i.test(allow) : true;
    return {
      reachable: allowsPost,
      allowHeader: allow,
      note: allow ? `HTTP 405 (Allow: ${allow})` : "HTTP 405 (route exists, expects POST)",
    };
  }
  if (res.status >= 200 && res.status < 300) {
    return {
      reachable: true,
      allowHeader: allow,
      note: allow ? `HTTP ${res.status} (Allow: ${allow})` : `HTTP ${res.status} (OPTIONS accepted)`,
    };
  }
  if (res.status === 400 || res.status === 415 || res.status === 422) {
    return { reachable: true, allowHeader: allow, note: `HTTP ${res.status} (route exists, validates payload)` };
  }
  return { reachable: false, allowHeader: allow, note: `HTTP ${res.status} (inconclusive)` };
}

/**
 * Probe a video relay endpoint non-destructively:
 * 1. `GET /models` (or `/v1/models`, `/api/v1/models`) to check auth and discover video aliases.
 * 2. `OPTIONS` on `/v1/videos`, `/v1/video/generations`, and `/api/v1/model/generateVideo` to
 *    determine protocol shape without submitting any billable task.
 * 3. Emit clear diagnostics + recommended ClipForge settings (`provider`, `baseUrl`,
 *    `allowCustomModel`, `suggestedModel`).
 */
export async function probeVideoRelayEndpoint(input: RelayProbeInput): Promise<RelayProbeResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const apiKey = input.apiKey?.trim() || "";
  const { normalized, rootPrefix, explicitShape } = normalizeRelayUrl(input.baseUrl);

  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const diagnostics: string[] = [];
  let authStatus: RelayProbeResult["authStatus"] = "unverified";
  let modelsEndpoint: string | undefined;
  let allModels: RawModelEntry[] = [];

  // Step 1: Discover models via safe GET /models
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
        authStatus = apiKey ? "valid" : "unverified";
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
    .filter((m) => isLikelyVideoModel(m.id, m.type))
    .map((m) => {
      const safeId = redactSecrets(m.id, apiKey);
      const safeOwner = m.ownedBy ? redactSecrets(m.ownedBy, apiKey) : undefined;
      return {
        id: safeId,
        ...(safeOwner ? { ownedBy: safeOwner } : {}),
        supportsReference: REFERENCE_CAPABLE_RE.test(safeId),
        needsCustomPassthrough: !safeId.includes("/reference-to-video"),
      };
    });

  if (allModels.length > 0 && videoModels.length === 0) {
    diagnostics.push(
      "Model catalog was reachable, but no obvious video model aliases matched. If your relay uses custom alias names, enable custom model passthrough (allowCustomModel)."
    );
  }

  // Step 2: Non-destructive OPTIONS inspection of the three video submission shapes
  const shapePaths: EndpointShapeCheck["path"][] = [
    "/v1/videos",
    "/v1/video/generations",
    "/api/v1/model/generateVideo",
  ];

  const endpointChecks: EndpointShapeCheck[] = [];
  for (const path of shapePaths) {
    const url = `${rootPrefix}${path}`;
    try {
      const res = await fetchImpl(url, {
        method: "OPTIONS",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      const evaluated = evaluateOptionsResponse(res);
      endpointChecks.push({
        path,
        url,
        method: "OPTIONS",
        status: res.status,
        ...(evaluated.allowHeader ? { allowHeader: evaluated.allowHeader } : {}),
        reachable: evaluated.reachable,
        note: redactSecrets(evaluated.note, apiKey),
      });
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), apiKey);
      endpointChecks.push({
        path,
        url,
        method: "OPTIONS",
        reachable: false,
        note: `Request error: ${msg}`,
      });
    }
  }

  // Step 3: Classify protocol shape
  const byPath = new Map(endpointChecks.map((c) => [c.path, c]));
  const atlasReachable = byPath.get("/api/v1/model/generateVideo")?.reachable ?? false;
  const legacyOpenAIReachable = byPath.get("/v1/video/generations")?.reachable ?? false;
  const stdOpenAIReachable = byPath.get("/v1/videos")?.reachable ?? false;
  const hasAtlasStyleModelIds = videoModels.some((m) => /^[^/]+\/[^/]+\/(?:text|image|reference)-to-video$/i.test(m.id));

  let protocol: RelayProtocolKind = "unknown";
  if (atlasReachable && (!stdOpenAIReachable || explicitShape === "atlas-cloud" || hasAtlasStyleModelIds)) {
    protocol = "atlas-cloud";
  } else if (explicitShape === "openai-video-generations" && legacyOpenAIReachable) {
    protocol = "openai-video-generations";
  } else if (stdOpenAIReachable) {
    protocol = "openai-videos";
  } else if (legacyOpenAIReachable) {
    protocol = "openai-video-generations";
  } else if (atlasReachable) {
    protocol = "atlas-cloud";
  } else if (explicitShape) {
    protocol = explicitShape;
  } else if (hasAtlasStyleModelIds) {
    protocol = "atlas-cloud";
  } else if (modelsEndpoint && videoModels.length > 0) {
    protocol = "openai-videos";
  }

  // Pick a sensible suggested model (prefer reference-capable models first)
  const suggestedModel =
    videoModels.find((m) => m.supportsReference)?.id ?? videoModels[0]?.id;

  const needsPassthrough = suggestedModel
    ? !suggestedModel.includes("/reference-to-video")
    : true;

  let recommendation: RecommendedRelaySettings;
  if (protocol === "atlas-cloud") {
    recommendation = {
      provider: "atlas-cloud",
      baseUrl: `${rootPrefix}/api/v1`,
      allowCustomModel: needsPassthrough,
      ...(suggestedModel ? { suggestedModel } : {}),
    };
    diagnostics.push(
      `Detected Atlas-style video API (/api/v1/model/generateVideo). Configure provider="atlas-cloud", baseUrl="${recommendation.baseUrl}"${needsPassthrough ? " with allowCustomModel=true" : ""}.`
    );
  } else if (protocol === "openai-video-generations") {
    recommendation = {
      provider: "openai",
      baseUrl: `${rootPrefix}/v1/video/generations`,
      allowCustomModel: true,
      ...(suggestedModel ? { suggestedModel } : {}),
    };
    diagnostics.push(
      `Detected OpenAI-compatible legacy video API (/v1/video/generations). Configure provider="openai", baseUrl="${recommendation.baseUrl}".`
    );
  } else if (protocol === "openai-videos") {
    recommendation = {
      provider: "openai",
      baseUrl: `${rootPrefix}/v1`,
      allowCustomModel: true,
      ...(suggestedModel ? { suggestedModel } : {}),
    };
    diagnostics.push(
      `Detected OpenAI standard video API (/v1/videos). Configure provider="openai", baseUrl="${recommendation.baseUrl}".`
    );
  } else {
    recommendation = {
      provider: "atlas-cloud",
      baseUrl: normalized,
      allowCustomModel: true,
      ...(suggestedModel ? { suggestedModel } : {}),
    };
    diagnostics.push(
      "Could not confirm a known video submission endpoint (/v1/videos, /v1/video/generations, or /api/v1/model/generateVideo). Verify the relay base URL and enable custom model passthrough if your relay uses custom aliases."
    );
  }

  const ok =
    authStatus !== "invalid" &&
    (Boolean(modelsEndpoint) || endpointChecks.some((c) => c.reachable));

  return {
    ok,
    normalizedBaseUrl: normalized,
    protocol,
    authStatus,
    ...(modelsEndpoint ? { modelsEndpoint } : {}),
    totalModelsDiscovered: allModels.length,
    videoModels,
    endpointChecks,
    diagnostics,
    recommendation,
  };
}
