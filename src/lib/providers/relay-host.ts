/** Cloud metadata host/IPs that are never permitted even if explicitly allow-listed. */
const ALWAYS_BLOCKED_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
]);

export function isExplicitlyAllowedRelayHost(hostname: string): boolean {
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
