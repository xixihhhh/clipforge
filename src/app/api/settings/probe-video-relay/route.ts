import { NextRequest, NextResponse } from "next/server";
import { apiError, errText } from "@/lib/api-error";
import { assertPublicUrl } from "@/lib/ssrf-guard";
import { probeVideoRelayEndpoint, redactSecrets } from "@/lib/providers/relay-probe";

/** Cloud metadata host/IPs that are never permitted even if explicitly allow-listed. */
const ALWAYS_BLOCKED_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
]);

function isExplicitlyAllowedRelayHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (ALWAYS_BLOCKED_HOSTS.has(normalized) || normalized.startsWith("169.254.")) {
    return false;
  }
  const raw = process.env.CLIPFORGE_ALLOWED_RELAY_HOSTS ?? "";
  if (!raw.trim()) return false;
  const allowlist = raw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return allowlist.includes(normalized);
}

/**
 * POST /api/settings/probe-video-relay
 *
 * Non-destructive video relay endpoint probe (issue #59).
 * Runs server-side to bypass browser CORS, enforces SSRF protection via `assertPublicUrl`
 * (while safely allowing explicitly configured relay hosts in `CLIPFORGE_ALLOWED_RELAY_HOSTS`),
 * and redacts API keys from every diagnostic field.
 */
export async function POST(req: NextRequest) {
  let apiKeyForRedaction = "";
  try {
    const body = (await req.json().catch(() => ({}))) as {
      baseUrl?: string;
      apiKey?: string;
    };
    const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    apiKeyForRedaction = apiKey;

    if (!baseUrl) {
      return apiError(req, "缺少中转地址 baseUrl", "Missing relay baseUrl", 400);
    }

    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      return apiError(req, "无效的 URL 格式", "Invalid URL format", 400);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return apiError(req, "仅支持 http/https 地址", "Only http/https URLs are supported", 400);
    }

    // SSRF guard: require public IP unless explicitly allow-listed via CLIPFORGE_ALLOWED_RELAY_HOSTS
    if (!isExplicitlyAllowedRelayHost(parsed.hostname)) {
      try {
        await assertPublicUrl(baseUrl);
      } catch (ssrfErr) {
        const reason = ssrfErr instanceof Error ? ssrfErr.message : String(ssrfErr);
        return apiError(
          req,
          `中转地址被安全策略拦截：${reason}`,
          `Relay URL blocked by SSRF guard: ${reason}`,
          400
        );
      }
    }

    const result = await probeVideoRelayEndpoint({ baseUrl, apiKey });
    return NextResponse.json(result);
  } catch (error) {
    const msg = redactSecrets(
      error instanceof Error ? error.message : errText(req, "探测中转接口失败", "Failed to probe video relay"),
      apiKeyForRedaction
    );
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
