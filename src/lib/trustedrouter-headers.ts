/** Names ClipForge as the calling app, on requests to TrustedRouter's own HTTPS host only. */
export function trustedRouterHeaders(baseUrl?: string): Record<string, string> {
  const url = baseUrl && URL.canParse(baseUrl) ? new URL(baseUrl) : null;
  return url?.protocol === "https:" && url.hostname === "api.trustedrouter.com" ? { "X-Title": "ClipForge" } : {};
}
