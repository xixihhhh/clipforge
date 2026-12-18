/**
 * Opt-in Multi-Platform Auto-Publish & Analytics Bridge.
 *
 * Bridges ClipForge compositions to external scheduling/publishing infrastructure without
 * baking third-party OAuth tokens into ClipForge:
 *   - `postiz`: Postiz REST API (TikTok / YouTube Shorts / Instagram Reels)
 *   - `social-auto-upload` / generic webhook: Douyin / Xiaohongshu / WeChat Channels / Kuaishou
 *
 * Safety defaults:
 *   - Strictly defaults to `draft: true` for GB 45438-2025 AIGC & ad-law compliance review.
 *   - Live publishing (`draft: false`) requires explicit `complianceConfirmed: true`.
 *   - Never echoes API keys or webhook secrets in logs, errors, or return payloads.
 *
 * Also maps post-publish analytics responses directly into ClipForge's `MetricInput` schema
 * (`src/lib/performance-insights.ts`) to close the hook/style conversion flywheel.
 */
import type { MetricInput } from "@/lib/performance-insights";

export type PublishBridgeProvider = "postiz" | "social-auto-upload" | "webhook";

export type PublishPlatform =
  | "tiktok"
  | "shorts"
  | "reels"
  | "douyin"
  | "xiaohongshu"
  | "shipinhao"
  | "kuaishou";

export interface PostizBridgeConfig {
  provider: "postiz";
  /** Postiz API base URL, e.g. `https://api.postiz.com` or self-hosted `https://postiz.internal`. */
  baseUrl: string;
  /** Postiz Public API key (sent via `Authorization` header, never returned in outputs). */
  apiKey: string;
  /** Target Postiz channel/integration ID connected to TikTok / YouTube / Instagram. */
  integrationId: string;
}

export interface SocialAutoUploadBridgeConfig {
  provider: "social-auto-upload" | "webhook";
  /** Webhook endpoint URL (supports self-hosted localhost `social-auto-upload` bridge). */
  webhookUrl: string;
  /** Optional analytics polling URL (e.g. `http://127.0.0.1:5409/analytics`). */
  analyticsUrl?: string;
  /** Optional Bearer token or shared secret (never echoed). */
  authToken?: string;
  /** Optional header name for authToken (default `Authorization` with `Bearer ...`, or custom e.g. `x-webhook-secret`). */
  authHeaderName?: string;
  /** Optional account cookie/profile identifier used by `social-auto-upload`. */
  accountId?: string;
}

export type PublishBridgeConfig = PostizBridgeConfig | SocialAutoUploadBridgeConfig;

export interface PublishPayloadInput {
  projectId: string;
  compositionId?: string;
  platform: PublishPlatform;
  /** Public URL or local accessible path of the composed MP4. */
  videoUrl: string;
  title: string;
  description?: string;
  tags?: string[];
  coverImageUrl?: string;
  /**
   * Defaults strictly to `true` (draft/inbox mode) for GB 45438 & ad-law safety.
   * Live publishing (`draft: false`) is refused unless `complianceConfirmed: true` is also set.
   */
  draft?: boolean;
  /** Must be explicitly `true` when requesting `draft: false` (confirms GB 45438 AIGC & ad-law pass). */
  complianceConfirmed?: boolean;
  /** Whether the video contains explicit GB 45438-2025 AIGC disclosure metadata/badge. */
  aigcDisclosed?: boolean;
  /** Optional ISO-8601 schedule timestamp (only used when publishing/scheduling). */
  scheduleAt?: string;
  /** If true, returns the sanitized request plan without performing any network call. */
  dryRun?: boolean;
}

export interface PreparedBridgeRequest {
  provider: PublishBridgeProvider;
  platform: PublishPlatform;
  url: string;
  method: "POST";
  /** Headers with secrets ready for execution (never expose directly to untrusted logs). */
  headers: Record<string, string>;
  /** Safe redacted headers for previews & diagnostics. */
  redactedHeaders: Record<string, string>;
  body: Record<string, unknown>;
  draft: boolean;
  warnings: string[];
}

export interface PublishBridgeResult {
  ok: boolean;
  dryRun: boolean;
  provider: PublishBridgeProvider;
  platform: PublishPlatform;
  draft: boolean;
  status: "dry_run" | "draft_queued" | "scheduled" | "published" | "error";
  remotePostId: string | null;
  remoteUrl: string | null;
  httpStatus?: number;
  warnings: string[];
  error?: string;
}

export interface BridgeAnalyticsQuery {
  postId: string;
  platform?: PublishPlatform;
  /** ClipForge script style key (locked at publish time for performance-insights). */
  style: string;
  /** Optional ClipForge hook pattern id for hook A/B attribution. */
  hookId?: string;
}

export interface BridgeAnalyticsResult {
  ok: boolean;
  provider: PublishBridgeProvider;
  postId: string;
  metric: MetricInput;
  raw: Record<string, unknown>;
  httpStatus?: number;
  error?: string;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export class PublishComplianceError extends Error {
  readonly code: "COMPLIANCE_CONFIRMATION_REQUIRED" | "INVALID_ENDPOINT_URL" | "INVALID_PAYLOAD";
  constructor(
    code: "COMPLIANCE_CONFIRMATION_REQUIRED" | "INVALID_ENDPOINT_URL" | "INVALID_PAYLOAD",
    message: string,
  ) {
    super(message);
    this.name = "PublishComplianceError";
    this.code = code;
  }
}

const POSTIZ_PLATFORMS = new Set<PublishPlatform>(["tiktok", "shorts", "reels"]);

function validateHttpUrl(rawUrl: string, label: string): string {
  const trimmed = (rawUrl || "").trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new PublishComplianceError("INVALID_ENDPOINT_URL", `${label} must be a valid http/https URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new PublishComplianceError("INVALID_ENDPOINT_URL", `${label} protocol "${parsed.protocol}" is not allowed`);
  }
  return trimmed.replace(/\/+$/, "");
}

function normalizeTags(tags?: string[]): string[] {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.map((t) => String(t ?? "").trim().replace(/^#/, "")).filter(Boolean))].slice(0, 20);
}

function mapPostizPlatformType(platform: PublishPlatform): string {
  switch (platform) {
    case "tiktok":
      return "tiktok";
    case "shorts":
      return "youtube";
    case "reels":
      return "instagram";
    default:
      return platform;
  }
}

function mapSocialAutoUploadPlatform(platform: PublishPlatform): string {
  switch (platform) {
    case "douyin":
      return "douyin";
    case "xiaohongshu":
      return "xiaohongshu";
    case "shipinhao":
      return "tencent_channels";
    case "kuaishou":
      return "kuaishou";
    default:
      return platform;
  }
}

/**
 * Pure request builder enforcing `draft: true` default and GB 45438 / ad-law compliance gate
 * for live publishing. Never logs or returns raw API keys in `redactedHeaders`.
 */
export function buildBridgePublishRequest(
  config: PublishBridgeConfig,
  payload: PublishPayloadInput,
): PreparedBridgeRequest {
  if (!payload.videoUrl?.trim()) {
    throw new PublishComplianceError("INVALID_PAYLOAD", "videoUrl is required");
  }
  if (!payload.title?.trim()) {
    throw new PublishComplianceError("INVALID_PAYLOAD", "title is required");
  }

  // Strict safety default: draft is ALWAYS true unless caller explicitly passes draft: false
  const draft = payload.draft !== false;
  if (!draft && payload.complianceConfirmed !== true) {
    throw new PublishComplianceError(
      "COMPLIANCE_CONFIRMATION_REQUIRED",
      "Live publishing (draft: false) is blocked unless complianceConfirmed: true confirms GB 45438 AIGC labeling and ad-law checks passed.",
    );
  }

  const warnings: string[] = [];
  if (payload.aigcDisclosed === false) {
    warnings.push("aigc_disclosure_disabled: verify GB 45438-2025 and platform AI-content disclosure rules before publishing.");
  }

  const tags = normalizeTags(payload.tags);
  const captionBody = [payload.description?.trim() || payload.title.trim(), tags.map((t) => `#${t}`).join(" ")]
    .filter(Boolean)
    .join("\n");

  if (config.provider === "postiz") {
    const baseUrl = validateHttpUrl(config.baseUrl, "Postiz baseUrl");
    if (!config.apiKey?.trim()) {
      throw new PublishComplianceError("INVALID_PAYLOAD", "Postiz apiKey is required");
    }
    if (!config.integrationId?.trim()) {
      throw new PublishComplianceError("INVALID_PAYLOAD", "Postiz integrationId is required");
    }
    if (!POSTIZ_PLATFORMS.has(payload.platform)) {
      warnings.push(
        `platform "${payload.platform}" is typically published via social-auto-upload rather than Postiz (TikTok/YouTube Shorts/Reels).`,
      );
    }

    const postType = draft ? "draft" : payload.scheduleAt ? "schedule" : "now";
    const body: Record<string, unknown> = {
      type: postType,
      ...(payload.scheduleAt && !draft ? { date: payload.scheduleAt } : {}),
      shortLink: false,
      tags: tags.map((t) => ({ value: t, label: t })),
      posts: [
        {
          integration: { id: config.integrationId.trim() },
          value: [
            {
              content: captionBody,
              image: [
                {
                  id: payload.compositionId || payload.projectId,
                  path: payload.videoUrl.trim(),
                },
              ],
            },
          ],
          settings: {
            __type: mapPostizPlatformType(payload.platform),
            title: payload.title.trim(),
            ...(payload.platform === "tiktok"
              ? {
                  privacy_level: draft ? "SELF_ONLY" : "PUBLIC_TO_EVERYONE",
                  content_posting_method: draft ? "UPLOAD" : "DIRECT_POST",
                  is_aigc: payload.aigcDisclosed !== false,
                }
              : {}),
            ...(payload.platform === "shorts"
              ? {
                  type: draft ? "private" : "public",
                  title: payload.title.trim(),
                  selfDeclaredMadeForKids: false,
                }
              : {}),
            ...(payload.platform === "reels"
              ? {
                  post_type: "reel",
                }
              : {}),
          },
        },
      ],
    };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: config.apiKey.trim(),
    };
    const redactedHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: "[REDACTED]",
    };

    return {
      provider: "postiz",
      platform: payload.platform,
      url: `${baseUrl}/public/v1/posts`,
      method: "POST",
      headers,
      redactedHeaders,
      body,
      draft,
      warnings,
    };
  }

  // social-auto-upload / generic webhook (Douyin / Xiaohongshu / WeChat Channels / Kuaishou)
  const webhookUrl = validateHttpUrl(config.webhookUrl, "Webhook URL");
  const headerName = (config.authHeaderName || "Authorization").trim() || "Authorization";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const redactedHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (config.authToken?.trim()) {
    const val =
      headerName.toLowerCase() === "authorization" && !/^bearer\s+/i.test(config.authToken.trim())
        ? `Bearer ${config.authToken.trim()}`
        : config.authToken.trim();
    headers[headerName] = val;
    redactedHeaders[headerName] = "[REDACTED]";
  }

  const body: Record<string, unknown> = {
    source: "clipforge",
    projectId: payload.projectId,
    ...(payload.compositionId ? { compositionId: payload.compositionId } : {}),
    platform: mapSocialAutoUploadPlatform(payload.platform),
    clipforgePlatform: payload.platform,
    draft,
    publishMode: draft ? "draft_only" : payload.scheduleAt ? "scheduled" : "live",
    compliance: {
      gb45438AigcDisclosed: payload.aigcDisclosed !== false,
      adLawConfirmed: payload.complianceConfirmed === true,
    },
    ...(config.accountId?.trim() ? { accountId: config.accountId.trim() } : {}),
    media: {
      videoUrl: payload.videoUrl.trim(),
      ...(payload.coverImageUrl?.trim() ? { coverImageUrl: payload.coverImageUrl.trim() } : {}),
    },
    copy: {
      title: payload.title.trim(),
      description: payload.description?.trim() || "",
      tags,
    },
    ...(payload.scheduleAt && !draft ? { scheduleAt: payload.scheduleAt } : {}),
  };

  return {
    provider: config.provider,
    platform: payload.platform,
    url: webhookUrl,
    method: "POST",
    headers,
    redactedHeaders,
    body,
    draft,
    warnings,
  };
}

/**
 * Execute an opt-in multi-platform publish (defaulting strictly to `draft: true`).
 */
export async function publishViaBridge(
  config: PublishBridgeConfig,
  payload: PublishPayloadInput,
  fetchImpl: FetchLike = fetch,
): Promise<PublishBridgeResult> {
  const prepared = buildBridgePublishRequest(config, payload);

  if (payload.dryRun) {
    return {
      ok: true,
      dryRun: true,
      provider: prepared.provider,
      platform: prepared.platform,
      draft: prepared.draft,
      status: "dry_run",
      remotePostId: null,
      remoteUrl: null,
      warnings: prepared.warnings,
    };
  }

  const res = await fetchImpl(prepared.url, {
    method: prepared.method,
    headers: prepared.headers,
    body: JSON.stringify(prepared.body),
  });

  let responseData: Record<string, unknown> = {};
  const text = await res.text();
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        responseData = Array.isArray(parsed) && parsed[0] && typeof parsed[0] === "object"
          ? (parsed[0] as Record<string, unknown>)
          : (parsed as Record<string, unknown>);
      }
    } catch {
      responseData = { rawText: text.slice(0, 300) };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof responseData.error === "string"
        ? responseData.error
        : typeof responseData.message === "string"
          ? responseData.message
          : `Bridge returned HTTP ${res.status}`;
    return {
      ok: false,
      dryRun: false,
      provider: prepared.provider,
      platform: prepared.platform,
      draft: prepared.draft,
      status: "error",
      remotePostId: null,
      remoteUrl: null,
      httpStatus: res.status,
      warnings: prepared.warnings,
      error: errMsg,
    };
  }

  const remotePostId =
    typeof responseData.postId === "string"
      ? responseData.postId
      : typeof responseData.id === "string"
        ? responseData.id
        : typeof responseData.taskId === "string"
          ? responseData.taskId
          : null;

  const remoteUrl =
    typeof responseData.releaseURL === "string"
      ? responseData.releaseURL
      : typeof responseData.url === "string"
        ? responseData.url
        : null;

  return {
    ok: true,
    dryRun: false,
    provider: prepared.provider,
    platform: prepared.platform,
    draft: prepared.draft,
    status: prepared.draft ? "draft_queued" : payload.scheduleAt ? "scheduled" : "published",
    remotePostId,
    remoteUrl,
    httpStatus: res.status,
    warnings: prepared.warnings,
  };
}

function readMetricNumber(source: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const raw = source[key];
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
      return Math.round(raw);
    }
    if (typeof raw === "string" && raw.trim() !== "") {
      const n = Number(raw.replace(/,/g, ""));
      if (Number.isFinite(n) && n >= 0) return Math.round(n);
    }
  }
  return 0;
}

/**
 * Normalize raw analytics payloads from Postiz, `social-auto-upload`, or domestic short-video
 * webhooks directly into ClipForge's `MetricInput` (`src/lib/performance-insights.ts`) format.
 */
export function mapBridgeAnalyticsToMetricInput(
  rawAnalytics: Record<string, unknown>,
  meta: { style: string; hookId?: string },
): MetricInput {
  // Unwrap nested `{ metrics: {...} }` or `{ stats: {...} }` or `{ data: {...} }` envelopes
  const nested =
    (rawAnalytics.metrics && typeof rawAnalytics.metrics === "object" && !Array.isArray(rawAnalytics.metrics)
      ? (rawAnalytics.metrics as Record<string, unknown>)
      : null) ??
    (rawAnalytics.stats && typeof rawAnalytics.stats === "object" && !Array.isArray(rawAnalytics.stats)
      ? (rawAnalytics.stats as Record<string, unknown>)
      : null) ??
    (rawAnalytics.data && typeof rawAnalytics.data === "object" && !Array.isArray(rawAnalytics.data)
      ? (rawAnalytics.data as Record<string, unknown>)
      : null) ??
    rawAnalytics;

  // Handle Postiz array-style analytics series `[{ label: "Views", data: [{ total: "1200" }] }]`
  const merged: Record<string, unknown> = { ...nested };
  const series = Array.isArray(rawAnalytics.analytics)
    ? rawAnalytics.analytics
    : Array.isArray(rawAnalytics.data)
      ? rawAnalytics.data
      : null;
  if (series) {
    for (const entry of series) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const label = typeof rec.label === "string" ? rec.label.trim().toLowerCase() : "";
      if (!label) continue;
      const points = Array.isArray(rec.data) ? rec.data : [];
      const total = points.reduce((acc: number, pt: unknown) => {
        if (pt && typeof pt === "object") {
          const val = Number((pt as Record<string, unknown>).total ?? (pt as Record<string, unknown>).value ?? 0);
          return acc + (Number.isFinite(val) ? val : 0);
        }
        return acc;
      }, 0);
      merged[label] = total;
    }
  }

  const views = readMetricNumber(merged, [
    "views",
    "view_count",
    "play_count",
    "plays",
    "impressions",
    "read_count",
    "video views",
  ]);
  const likes = readMetricNumber(merged, [
    "likes",
    "like_count",
    "digg_count",
    "reactions",
    "hearts",
  ]);
  const comments = readMetricNumber(merged, [
    "comments",
    "comment_count",
    "replies",
  ]);
  const shares = readMetricNumber(merged, [
    "shares",
    "share_count",
    "forward_count",
    "reposts",
  ]);
  const orders = readMetricNumber(merged, [
    "orders",
    "order_count",
    "conversions",
    "gmv_orders",
    "purchases",
  ]);

  return {
    style: (meta.style || "custom").trim(),
    ...(meta.hookId?.trim() ? { hookId: meta.hookId.trim() } : {}),
    views,
    likes,
    comments,
    shares,
    orders,
  };
}

/**
 * Fetch post-publish analytics from Postiz or a webhook analytics endpoint and map directly
 * into ClipForge's `MetricInput` ready for `aggregateByStyle` / `aggregateByHook` / `buildPerformanceHint`.
 */
export async function fetchBridgeAnalytics(
  config: PublishBridgeConfig,
  query: BridgeAnalyticsQuery,
  fetchImpl: FetchLike = fetch,
): Promise<BridgeAnalyticsResult> {
  const postId = (query.postId || "").trim();
  if (!postId) {
    throw new PublishComplianceError("INVALID_PAYLOAD", "postId is required to fetch analytics");
  }

  let url: string;
  const headers: Record<string, string> = { Accept: "application/json" };

  if (config.provider === "postiz") {
    const baseUrl = validateHttpUrl(config.baseUrl, "Postiz baseUrl");
    url = `${baseUrl}/public/v1/analytics/post/${encodeURIComponent(postId)}`;
    headers.Authorization = config.apiKey.trim();
  } else {
    const analyticsBase = validateHttpUrl(config.analyticsUrl || config.webhookUrl, "Analytics URL");
    const sep = analyticsBase.includes("?") ? "&" : "?";
    url = `${analyticsBase}${sep}postId=${encodeURIComponent(postId)}${query.platform ? `&platform=${encodeURIComponent(query.platform)}` : ""}`;
    if (config.authToken?.trim()) {
      const headerName = (config.authHeaderName || "Authorization").trim() || "Authorization";
      headers[headerName] =
        headerName.toLowerCase() === "authorization" && !/^bearer\s+/i.test(config.authToken.trim())
          ? `Bearer ${config.authToken.trim()}`
          : config.authToken.trim();
    }
  }

  const res = await fetchImpl(url, { method: "GET", headers });
  let raw: Record<string, unknown> = {};
  const text = await res.text();
  if (text) {
    try {
      const parsed = JSON.parse(text);
      raw = Array.isArray(parsed)
        ? { analytics: parsed }
        : parsed && typeof parsed === "object"
          ? (parsed as Record<string, unknown>)
          : { value: parsed };
    } catch {
      raw = { rawText: text.slice(0, 300) };
    }
  }

  const metric = mapBridgeAnalyticsToMetricInput(raw, {
    style: query.style,
    hookId: query.hookId,
  });

  if (!res.ok) {
    return {
      ok: false,
      provider: config.provider,
      postId,
      metric,
      raw,
      httpStatus: res.status,
      error: `Analytics endpoint returned HTTP ${res.status}`,
    };
  }

  return {
    ok: true,
    provider: config.provider,
    postId,
    metric,
    raw,
    httpStatus: res.status,
  };
}
