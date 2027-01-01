/**
 * SSRF protection — user-controlled URLs (product link ingestion, og:image scraping) must pass through
 * here before being fetched server-side; otherwise an attacker could craft requests to
 * http://169.254.169.254/ (cloud metadata) or http://127.0.0.1:6379/ (internal services), etc.
 * Strategy: validate the scheme + ensure every IP resolved for the host is outside private/loopback/
 * link-local/reserved ranges; manually follow redirects and re-validate each hop.
 */
import { lookup } from "dns/promises";
import net from "net";

/** Parse an IPv6 literal (without brackets or zone ID) into eight 16-bit hextets. */
export function parseIpv6Groups(ip: string): number[] | null {
  if (!net.isIPv6(ip) || ip.includes("%")) return null;
  let addr = ip.toLowerCase();
  const lastColon = addr.lastIndexOf(":");
  const tail = addr.slice(lastColon + 1);
  if (tail.includes(".")) {
    if (!net.isIPv4(tail)) return null;
    const octets = tail.split(".").map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const full = halves.length === 2 ? [...left, ...Array(missing).fill("0"), ...right] : left;
  if (full.length !== 8) return null;
  const groups = full.map((part) => parseInt(part, 16));
  if (groups.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
  return groups;
}

function ipv4FromGroups(high: number, low: number): string {
  return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
}

/** Return the embedded dotted-quad IPv4 string for IPv4-mapped IPv6 addresses (::ffff:0:0/96), or null. */
export function unwrapIpv4MappedIp(ip: string): string | null {
  const g = parseIpv6Groups(ip);
  if (!g) return null;
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return ipv4FromGroups(g[6], g[7]);
  }
  return null;
}

/** Returns true if an IP falls within a blocked private/loopback/link-local/reserved range (IPv4 + IPv6). Pure function, unit-testable. */
export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const p = ip.split(".").map(Number);
    if (p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    if (p[0] === 0) return true; // 0.0.0.0/8 — current network
    if (p[0] === 10) return true; // 10/8 — private network
    if (p[0] === 127) return true; // 127/8 — loopback
    if (p[0] === 169 && p[1] === 254) return true; // 169.254/16 — link-local + cloud metadata
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true; // 172.16/12 — private network
    if (p[0] === 192 && p[1] === 168) return true; // 192.168/16 — private network
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // 100.64/10 — CGNAT
    // Note: 198.18/15 (RFC 2544 benchmarking range) is NOT blocked — Cloudflare WARP and similar services
    // use it as a transparent proxy address for forwarding public traffic; blocking it would break legitimate users.
    if (p[0] >= 224) return true; // 224+ — multicast/reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const g = parseIpv6Groups(ip);
    if (!g) return true; // scoped zone ID (e.g. %eth0) or unparseable IPv6 — block unconditionally
    const allZeroExceptLast = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0;
    if (allZeroExceptLast && (g[7] === 0 || g[7] === 1)) return true; // :: (unspecified) / ::1 (loopback)
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 — link-local
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 — ULA
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 — multicast
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && (g[5] === 0xffff || g[5] === 0)) {
      return isBlockedIp(ipv4FromGroups(g[6], g[7])); // ::ffff:0:0/96 (IPv4-mapped) & ::/96 (IPv4-compatible)
    }
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
      return isBlockedIp(ipv4FromGroups(g[6], g[7])); // ::ffff:0:0:0/96 — IPv4-translated
    }
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isBlockedIp(ipv4FromGroups(g[6], g[7])); // 64:ff9b::/96 — NAT64 well-known prefix
    }
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true; // 64:ff9b:1::/48 — NAT64 local-use
    if (g[0] === 0x2002) return isBlockedIp(ipv4FromGroups(g[1], g[2])); // 2002::/16 — 6to4
    return false;
  }
  return true; // invalid IP — block unconditionally
}

/** Validates a URL: must use http/https and all IPs resolved for the host must be public; throws otherwise. */
export async function assertPublicUrl(rawUrl: string): Promise<void> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error("非法 URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("仅支持 http/https");
  // Strip brackets from IPv6 literals (URL.hostname keeps brackets for [::1], which causes net.isIP to fail and fall through to DNS)
  const host = u.hostname.replace(/^\[/, "").replace(/\]$/, "");
  let ips: string[];
  if (net.isIP(host)) {
    ips = [host];
  } else {
    const records = await lookup(host, { all: true });
    ips = records.map((r) => r.address);
  }
  if (ips.length === 0) throw new Error("无法解析主机");
  for (const ip of ips) {
    if (isBlockedIp(ip)) throw new Error(`目标地址被拒绝（内网/保留地址 ${ip}）`);
  }
}

/** SSRF-safe fetch: disables automatic redirect following; manually follows each hop and re-validates that every target is a public address. */
export async function safeFetch(url: string, init: RequestInit = {}, maxRedirects = 4): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicUrl(current);
    // Apply a 15 s timeout per hop (unless the caller already provides a signal) to prevent slow or malicious servers from stalling the request indefinitely
    const res = await fetch(current, { ...init, redirect: "manual", signal: init.signal ?? AbortSignal.timeout(15000) });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return res;
      current = new URL(loc, current).href; // resolve potentially relative redirect locations
      continue;
    }
    return res;
  }
  throw new Error("重定向次数过多");
}
