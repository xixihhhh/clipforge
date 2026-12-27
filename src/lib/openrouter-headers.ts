export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export function isOpenRouter(baseUrl?: string): boolean {
  if (!baseUrl) return false;
  try {
    const url = new URL(baseUrl);
    const host = url.hostname;
    return url.protocol === "https:" && (host === "openrouter.ai" || host.endsWith(".openrouter.ai"));
  } catch {
    // The caller handles invalid endpoints. Never add headers on parse failure.
    return false;
  }
}

/** Only the endpoint host controls attribution. Ignore model names, paths and query strings. */
export function openRouterHeaders(baseUrl?: string): Record<string, string> {
  return isOpenRouter(baseUrl) ? {
    "HTTP-Referer": "https://github.com/xixihhhh/clipforge",
    "X-OpenRouter-Title": "ClipForge",
  } : {};
}
