/**
 * Free TTS fallback — Microsoft Edge "Read Aloud" online TTS, no API key required.
 *
 * Uses Node's built-in WebSocket + crypto (zero third-party dependencies, Electron-friendly)
 * to connect directly to the Edge Read Aloud WebSocket service and synthesize Chinese /
 * multilingual speech, returning raw mp3 bytes.
 * This is the key enabler for zero-config voiceovers in "one-sentence topic" videos:
 * users get narration even without a paid TTS configured.
 *
 * Resilience against HTTP 403 (Microsoft token-version rotation):
 * 1. `EDGE_TTS_VERSION_CANDIDATES` rotates across Edge Chromium 143/144/145/146 with
 *    matching `Sec-MS-GEC-Version` and `User-Agent` headers (honoring `EDGE_TTS_VERSION`
 *    first when set) whenever the WebSocket handshake is rejected with HTTP 403.
 * 2. When all Edge versions fail with 403 and `CLIPFORGE_LOCAL_TTS_URL` (or `LOCAL_TTS_URL`)
 *    is configured (Kokoro-FastAPI, Sherpa-ONNX HTTP, KittenTTS, or OpenAI `/v1/audio/speech`),
 *    automatically falls back to that local/OpenAI-compatible endpoint across ZH/EN/FR/DE/JA/ES.
 */

import { ttsCacheKey, readTtsCache, writeTtsCache, readTtsWords, writeTtsWords } from "@/lib/tts-cache";
import { stripPauseMarks } from "@/lib/voice-markup";

/** One spoken word with its real position on the synthesized audio's timeline (seconds). */
export interface TTSWord {
  text: string;
  startSec: number;
  endSec: number;
}

export interface EdgeVersionCandidate {
  /** Sec-MS-GEC-Version query parameter value, e.g. "1-143.0.3650.75" */
  gecVersion: string;
  /** Chromium/Edge major version string, e.g. "143" */
  major: string;
  /** Matching desktop Edge User-Agent string */
  userAgent: string;
}

const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const WSS_BASE = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";

function buildUserAgentForMajor(major: string): string {
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`;
}

/**
 * Curated Edge Chromium version candidates rotated automatically when Microsoft
 * rejects an older `Sec-MS-GEC-Version` with HTTP 403.
 */
export const EDGE_TTS_VERSION_CANDIDATES: readonly EdgeVersionCandidate[] = [
  {
    gecVersion: "1-143.0.3650.75",
    major: "143",
    userAgent: buildUserAgentForMajor("143"),
  },
  {
    gecVersion: "1-144.0.3719.82",
    major: "144",
    userAgent: buildUserAgentForMajor("144"),
  },
  {
    gecVersion: "1-145.0.3800.70",
    major: "145",
    userAgent: buildUserAgentForMajor("145"),
  },
  {
    gecVersion: "1-146.0.3856.62",
    major: "146",
    userAgent: buildUserAgentForMajor("146"),
  },
];

/**
 * Build the ordered list of Edge version candidates to attempt.
 * Always honors `EDGE_TTS_VERSION` (or an explicit `envOverride`) first, followed by
 * the remaining built-in candidates across Edge 143/144/145/146 without duplicates.
 */
export function getEdgeVersionCandidates(envOverride?: string): EdgeVersionCandidate[] {
  const raw = (envOverride ?? process.env.EDGE_TTS_VERSION ?? "").trim();
  if (!raw) return [...EDGE_TTS_VERSION_CANDIDATES];

  const existing = EDGE_TTS_VERSION_CANDIDATES.find((c) => c.gecVersion === raw);
  const first: EdgeVersionCandidate = existing ?? (() => {
    const major = raw.match(/(?:^|-)(\d{2,3})\./)?.[1] ?? "146";
    return {
      gecVersion: raw,
      major,
      userAgent: buildUserAgentForMajor(major),
    };
  })();

  return [
    first,
    ...EDGE_TTS_VERSION_CANDIDATES.filter((c) => c.gecVersion !== first.gecVersion),
  ];
}

/**
 * Build WebSocket handshake headers for a given Edge version candidate.
 * Pure helper exported for unit testing and diagnostics.
 */
export function buildEdgeHandshakeHeaders(
  candidate?: EdgeVersionCandidate | string,
  muid?: string
): Record<string, string> {
  let userAgent: string;
  if (!candidate) {
    userAgent = getEdgeVersionCandidates()[0].userAgent;
  } else if (typeof candidate === "string") {
    const matched = EDGE_TTS_VERSION_CANDIDATES.find((c) => c.gecVersion === candidate);
    const major = matched?.major ?? candidate.match(/(?:^|-)(\d{2,3})\./)?.[1] ?? "146";
    userAgent = matched?.userAgent ?? buildUserAgentForMajor(major);
  } else {
    userAgent = candidate.userAgent;
  }

  const resolvedMuid =
    muid?.trim() ||
    Array.from(crypto.getRandomValues(new Uint8Array(16)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();

  return {
    "User-Agent": userAgent,
    Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
    Pragma: "no-cache",
    "Cache-Control": "no-cache",
    "Accept-Language": "en-US,en;q=0.9",
    Cookie: `muid=${resolvedMuid};`,
  };
}

/**
 * Detect whether an error from the Edge WebSocket handshake indicates HTTP 403 /
 * token-version auth rejection (and should trigger version rotation + local TTS fallback).
 */
export function isEdgeAuthRejectedError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === "object") {
    const rec = err as { status?: unknown; statusCode?: unknown; message?: unknown; cause?: unknown; error?: unknown };
    if (rec.status === 403 || rec.statusCode === 403) return true;
    if (rec.cause && isEdgeAuthRejectedError(rec.cause)) return true;
    if (rec.error && isEdgeAuthRejectedError(rec.error)) return true;
  }
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : String((err as { message?: unknown })?.message ?? err);
  return (
    /\b403\b/.test(msg) ||
    /\bforbidden\b/i.test(msg) ||
    /unexpected server response:\s*403/i.test(msg) ||
    /sec-ms-gec/i.test(msg) ||
    /令牌版本过期/.test(msg) ||
    /handshake.*rejected/i.test(msg)
  );
}

/**
 * Curated free voices (short name + label + language). Defaults to the gentle female voice Xiaoxiao.
 * Global positioning: English/Japanese/Korean/Spanish scripts need native-language voices —
 * using a Chinese voice for foreign-language text produces garbled output.
 * generateSpeechFree already accepts any Edge voice name — this list simply makes non-Chinese voices
 * discoverable for international users and agents.
 */
// Voice catalogue lives in the client-safe tts-voices module (this file imports fs via tts-cache,
// which would break browser bundles that only need the list); re-exported here for server callers.
import { DEFAULT_FREE_VOICE, FREE_TTS_VOICES } from "./tts-voices";
export { FREE_TTS_VOICES, DEFAULT_FREE_VOICE } from "./tts-voices";

export interface FreeTTSOptions {
  /** Voice short name, defaults to zh-CN-XiaoxiaoNeural */
  voice?: string;
  /** Speech rate, e.g. "+0%" / "-10%" / "+20%", defaults to "+0%" */
  rate?: string;
  /** Pitch, e.g. "+0Hz" / "+2st", defaults to "+0Hz" */
  pitch?: string;
  /** Timeout in milliseconds, defaults to 20000 */
  timeoutMs?: number;
  /** Optional local/OpenAI-compatible TTS fallback URL override (defaults to CLIPFORGE_LOCAL_TTS_URL / LOCAL_TTS_URL) */
  localTtsUrl?: string;
  /** Optional API key for the local/OpenAI-compatible fallback endpoint */
  localTtsApiKey?: string;
  /** Optional model name for the local/OpenAI-compatible fallback endpoint */
  localTtsModel?: string;
  /** Injectable WebSocket constructor (for tests) */
  webSocketImpl?: typeof WebSocket;
  /** Injectable fetch implementation for local TTS fallback (for tests) */
  fetchImpl?: typeof fetch;
  /** Bypass disk cache read/write (useful for testing or forced re-synthesis) */
  skipCache?: boolean;
}

export interface LocalTtsOptions {
  /** Base URL or full speech endpoint URL (defaults to CLIPFORGE_LOCAL_TTS_URL || LOCAL_TTS_URL) */
  baseUrl?: string;
  /** Optional Bearer token for OpenAI-compatible or auth-gated local TTS */
  apiKey?: string;
  /** Edge voice short name, language code (zh/en/fr/de/ja/es), or custom engine voice ID */
  voice?: string;
  /** Model name (defaults to CLIPFORGE_LOCAL_TTS_MODEL || "tts-1") */
  model?: string;
  /** Edge rate string ("+20%" / "-10%") or numeric speed multiplier (0.5–2.0) */
  rate?: string | number;
  /** Request timeout in ms (default 20000) */
  timeoutMs?: number;
  /** Injectable fetch implementation for unit tests */
  fetchImpl?: typeof fetch;
}

export type LocalTtsLanguage = "zh" | "en" | "fr" | "de" | "ja" | "es";

/** Default local/Kokoro/OpenAI-compatible voice presets for ZH/EN/FR/DE/JA/ES. */
export const LOCAL_TTS_VOICES_BY_LANG: Record<LocalTtsLanguage, { female: string; male: string }> = {
  zh: { female: "zf_xiaoxiao", male: "zm_yunxi" },
  en: { female: "af_heart", male: "am_michael" },
  fr: { female: "ff_siwis", male: "ff_siwis" },
  de: { female: "de", male: "de" },
  ja: { female: "jf_alpha", male: "jm_kumo" },
  es: { female: "ef_dora", male: "em_alex" },
};

const EDGE_VOICE_RE = /^([a-z]{2,3})-[A-Z]{2}-.+Neural$/;

/** Map an Edge voice name or language tag into a local/OpenAI-compatible voice + normalized language. */
export function resolveLocalTtsVoice(
  voice?: string
): { voice: string; language: LocalTtsLanguage } {
  const envVoice = (process.env.CLIPFORGE_LOCAL_TTS_VOICE ?? "").trim();
  const raw = (voice || DEFAULT_FREE_VOICE).trim();
  const catalogMatch = FREE_TTS_VOICES.find((v) => v.value === raw);
  const langPrefix = (
    catalogMatch?.lang.split("-")[0] ??
    raw.match(/^([a-z]{2,3})(?:[-_]|$)/i)?.[1] ??
    "en"
  ).toLowerCase();

  const supported: LocalTtsLanguage =
    langPrefix === "zh" ||
    langPrefix === "en" ||
    langPrefix === "fr" ||
    langPrefix === "de" ||
    langPrefix === "ja" ||
    langPrefix === "es"
      ? langPrefix
      : "en";

  if (envVoice) {
    return { voice: envVoice, language: supported };
  }

  // Pass through explicit custom engine voices (non-Edge names, not bare 2-letter language tags)
  if (!EDGE_VOICE_RE.test(raw) && !/^(zh|en|fr|de|ja|es)$/i.test(raw)) {
    return { voice: raw, language: supported };
  }

  const gender: "female" | "male" =
    catalogMatch?.gender ?? (/male|guy|yunxi|yunyang|yunjian|alex|michael/i.test(raw) ? "male" : "female");
  return {
    voice: LOCAL_TTS_VOICES_BY_LANG[supported][gender],
    language: supported,
  };
}

/** Convert an Edge rate string ("+20%", "-10%") or number into a clamped 0.5–2.0 speed multiplier. */
function rateToSpeed(rate?: string | number): number {
  if (typeof rate === "number" && Number.isFinite(rate)) {
    return Math.min(2, Math.max(0.5, rate));
  }
  if (typeof rate === "string") {
    const m = rate.trim().match(/^([+-]?\d+(?:\.\d+)?)%$/);
    if (m) {
      const pct = Number(m[1]);
      if (Number.isFinite(pct)) {
        return Math.min(2, Math.max(0.5, Number((1 + pct / 100).toFixed(2))));
      }
    }
  }
  return 1;
}

/** Normalize a local/OpenAI-compatible TTS base URL to its speech synthesis endpoint. */
function normalizeLocalTtsEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("未配置本地 TTS 地址（请设置 CLIPFORGE_LOCAL_TTS_URL 或 LOCAL_TTS_URL）");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`本地 TTS 地址非法: ${trimmed}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`本地 TTS 仅支持 http/https 协议: ${trimmed}`);
  }
  if (/\/(audio\/speech|tts|synthesize)$/i.test(parsed.pathname)) {
    return trimmed;
  }
  if (/\/v1$/i.test(parsed.pathname)) {
    return `${trimmed}/audio/speech`;
  }
  return `${trimmed}/v1/audio/speech`;
}

/**
 * Synthesize speech via a local or OpenAI-compatible HTTP TTS server
 * (Kokoro-FastAPI, Sherpa-ONNX HTTP, KittenTTS, or OpenAI `/v1/audio/speech`).
 * Supports ZH/EN/FR/DE/JA/ES automatically. Exported for reuse and unit testing.
 */
export async function synthesizeViaLocalTts(
  text: string,
  opts: LocalTtsOptions = {}
): Promise<{ audio: Buffer; words: TTSWord[]; voice: string; language: LocalTtsLanguage; endpoint: string }> {
  const clean = stripPauseMarks((text || "").trim());
  if (!clean) throw new Error("配音文本为空");

  const rawUrl = opts.baseUrl ?? process.env.CLIPFORGE_LOCAL_TTS_URL ?? process.env.LOCAL_TTS_URL ?? "";
  const endpoint = normalizeLocalTtsEndpoint(rawUrl);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20000;
  const apiKey = (opts.apiKey ?? process.env.CLIPFORGE_LOCAL_TTS_API_KEY ?? process.env.LOCAL_TTS_API_KEY ?? "").trim();
  const model = (opts.model ?? process.env.CLIPFORGE_LOCAL_TTS_MODEL ?? process.env.LOCAL_TTS_MODEL ?? "tts-1").trim() || "tts-1";
  const { voice, language } = resolveLocalTtsVoice(opts.voice);
  const speed = rateToSpeed(opts.rate);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };

  const resp = await fetchImpl(endpoint, {
    method: "POST",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      input: clean,
      voice,
      language,
      response_format: "mp3",
      speed,
    }),
  });

  if (!resp.ok) {
    const detail = (await resp.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    throw new Error(`本地/兼容 TTS 请求失败 (HTTP ${resp.status} ${resp.statusText})${detail ? `: ${detail}` : ""}`);
  }

  const audio = Buffer.from(await resp.arrayBuffer());
  if (audio.length === 0) {
    throw new Error("本地/兼容 TTS 返回了空音频");
  }

  return { audio, words: [], voice, language, endpoint };
}

/** Escape XML special characters in SSML text to prevent voiceover content containing & < > etc. from corrupting the request */
export function escapeSsml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function sha256Upper(str: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/**
 * Generate the Sec-MS-GEC token: .NET ticks (100 ns intervals since 1601) rounded down
 * to the nearest 300-second boundary, concatenated with the trusted client token,
 * then SHA-256 hashed as uppercase hex. Matches the official edge-tts algorithm.
 */
async function secMsGec(): Promise<string> {
  let ticks = (Math.floor(Date.now() / 1000) + 11644473600) * 10_000_000;
  ticks -= ticks % 3_000_000_000; // 300 s = 3e9 × 100 ns
  return sha256Upper(`${ticks}${TRUSTED_CLIENT_TOKEN}`);
}

function uuidNoDash(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

function tsString(): string {
  return new Date().toString().replace(/GMT.*$/, "GMT+0000 (Coordinated Universal Time)");
}

/** Extract error message / cause detail from a WebSocket `onerror` Event / ErrorEvent. */
function extractWsErrorDetail(ev: unknown): string {
  if (!ev || typeof ev !== "object") return "";
  const rec = ev as { message?: unknown; error?: unknown };
  const parts: string[] = [];
  if (typeof rec.message === "string" && rec.message.trim()) parts.push(rec.message.trim());
  if (rec.error instanceof Error) {
    if (rec.error.message) parts.push(rec.error.message);
    const cause = (rec.error as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message) parts.push(cause.message);
    else if (typeof cause === "string" && cause.trim()) parts.push(cause.trim());
  } else if (typeof rec.error === "string" && rec.error.trim()) {
    parts.push(rec.error.trim());
  }
  return parts.join(" | ");
}

/**
 * Parse one Edge `Path:audio.metadata` text frame into word timings.
 * Frame payload: {"Metadata":[{"Type":"WordBoundary","Data":{"Offset":<100ns>,"Duration":<100ns>,
 * "text":{"Text":"..."}}}]}. Offsets are 100-nanosecond ticks from synthesis start — the same
 * timeline the returned mp3 plays on, so no re-alignment is needed. Exported for tests.
 */
export function parseWordBoundaryFrame(payload: string): TTSWord[] {
  try {
    const parsed = JSON.parse(payload) as {
      Metadata?: { Type?: string; Data?: { Offset?: number; Duration?: number; text?: { Text?: string } } }[];
    };
    const out: TTSWord[] = [];
    for (const m of parsed.Metadata ?? []) {
      if (m.Type !== "WordBoundary") continue;
      const text = m.Data?.text?.Text ?? "";
      const offset = m.Data?.Offset;
      const duration = m.Data?.Duration;
      if (!text || typeof offset !== "number" || typeof duration !== "number") continue;
      out.push({ text, startSec: offset / 1e7, endSec: (offset + duration) / 1e7 });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Synthesize speech using Microsoft Edge's free online TTS.
 * Returns the mp3 bytes (audio-24khz-48kbitrate-mono-mp3) plus per-word timestamps captured from
 * the service's WordBoundary events — real speech timing for karaoke subtitles instead of a
 * per-character length estimate.
 *
 * Resilience:
 * - On HTTP 403 / handshake auth rejection, automatically rotates through
 *   `EDGE_TTS_VERSION_CANDIDATES` (honoring `EDGE_TTS_VERSION` first, then Edge 143/144/145/146).
 * - If all Edge versions are rejected with 403 and `CLIPFORGE_LOCAL_TTS_URL` / `LOCAL_TTS_URL`
 *   is configured, automatically falls back to local/OpenAI-compatible TTS.
 * - On non-403 transient failures, retries once before throwing.
 */
export async function generateSpeechFreeDetailed(
  text: string,
  opts: FreeTTSOptions = {}
): Promise<{ audio: Buffer; words: TTSWord[] }> {
  const WsCtor = opts.webSocketImpl ?? (typeof WebSocket !== "undefined" ? WebSocket : undefined);
  if (!WsCtor) {
    throw new Error("当前运行时不支持 WebSocket（需 Node 18+ 的 Node 运行时）");
  }
  const clean = (text || "").trim();
  if (!clean) throw new Error("配音文本为空");

  const voice = opts.voice || DEFAULT_FREE_VOICE;
  const rate = opts.rate || "+0%";
  const pitch = opts.pitch || "+0Hz";
  const timeoutMs = opts.timeoutMs ?? 20000;

  // Content-addressed cache: identical text + voice params reuse the previous audio, sparing
  // the free Edge endpoint (hammering it on every re-compose risks rate-limits / 403).
  // Keyed over the RESOLVED defaults so an omitted rate and an explicit "+0%" share one entry;
  // timeoutMs doesn't affect the audio bytes and is excluded.
  const cacheKey = ttsCacheKey({ provider: "edge", voice, rate, pitch, text: clean });
  if (!opts.skipCache) {
    const cached = await readTtsCache(cacheKey);
    if (cached) return { audio: cached, words: (await readTtsWords(cacheKey)) ?? [] };
  }

  const candidates = getEdgeVersionCandidates();
  const triedVersions: string[] = [];
  let sawAuthRejection = false;
  let lastErr: unknown;

  for (let idx = 0; idx < candidates.length; idx++) {
    const candidate = candidates[idx];
    triedVersions.push(candidate.gecVersion);
    try {
      const { audio, words } = await synthesizeOnce(
        clean,
        { voice, rate, pitch, timeoutMs, candidate, webSocketImpl: WsCtor }
      );
      if (!opts.skipCache) {
        await writeTtsCache(cacheKey, audio);
        await writeTtsWords(cacheKey, words);
      }
      return { audio, words };
    } catch (e) {
      lastErr = e;
      if (isEdgeAuthRejectedError(e)) {
        sawAuthRejection = true;
        // Rotate immediately to the next Edge Chromium version candidate
        continue;
      }
      // Non-auth transient failure: preserve one internal retry on the first candidate, then fail
      if (idx === 0) {
        try {
          const { audio, words } = await synthesizeOnce(
            clean,
            { voice, rate, pitch, timeoutMs, candidate, webSocketImpl: WsCtor }
          );
          if (!opts.skipCache) {
            await writeTtsCache(cacheKey, audio);
            await writeTtsWords(cacheKey, words);
          }
          return { audio, words };
        } catch (retryErr) {
          lastErr = retryErr;
          if (isEdgeAuthRejectedError(retryErr)) {
            sawAuthRejection = true;
            continue;
          }
          throw retryErr;
        }
      }
      throw e;
    }
  }

  // All Edge version candidates failed with HTTP 403 / handshake auth rejection
  const localTtsUrl = (
    opts.localTtsUrl ??
    process.env.CLIPFORGE_LOCAL_TTS_URL ??
    process.env.LOCAL_TTS_URL ??
    ""
  ).trim();

  if (sawAuthRejection && localTtsUrl) {
    try {
      const fallback = await synthesizeViaLocalTts(clean, {
        baseUrl: localTtsUrl,
        apiKey: opts.localTtsApiKey,
        model: opts.localTtsModel,
        voice,
        rate,
        timeoutMs,
        fetchImpl: opts.fetchImpl,
      });
      if (!opts.skipCache) {
        await writeTtsCache(cacheKey, fallback.audio);
        await writeTtsWords(cacheKey, fallback.words);
      }
      return { audio: fallback.audio, words: fallback.words };
    } catch (localErr) {
      const localMsg = localErr instanceof Error ? localErr.message : String(localErr);
      throw new Error(
        `Edge TTS 全部版本握手被拒绝 (HTTP 403，已尝试 ${triedVersions.join(", ")})，且本地 TTS 回退 (${localTtsUrl}) 也失败：${localMsg}。请检查本地 TTS 服务或更新 EDGE_TTS_VERSION`
      );
    }
  }

  if (sawAuthRejection) {
    throw new Error(
      `Edge TTS 握手被微软拒绝 (HTTP 403)，已轮换全部版本 (${triedVersions.join(", ")})。解决办法：(1) 设置环境变量 EDGE_TTS_VERSION 为最新 Edge 版本号；(2) 配置 CLIPFORGE_LOCAL_TTS_URL（如 Kokoro-FastAPI / Sherpa-ONNX / KittenTTS / OpenAI /v1/audio/speech）开启自动本地回退；(3) 或在设置中启用付费 TTS`
    );
  }

  throw lastErr;
}

/** Back-compat entry: audio bytes only (existing callers — previews, batch, MCP — stay untouched). */
export async function generateSpeechFree(text: string, opts: FreeTTSOptions = {}): Promise<Buffer> {
  return (await generateSpeechFreeDetailed(text, opts)).audio;
}

/** One WebSocket synthesis round-trip: audio frames + WordBoundary metadata frames. */
async function synthesizeOnce(
  clean: string,
  {
    voice,
    rate,
    pitch,
    timeoutMs,
    candidate,
    webSocketImpl,
  }: {
    voice: string;
    rate: string;
    pitch: string;
    timeoutMs: number;
    candidate: EdgeVersionCandidate;
    webSocketImpl: typeof WebSocket;
  }
): Promise<{ audio: Buffer; words: TTSWord[] }> {
  const gec = await secMsGec();
  const url =
    `${WSS_BASE}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${candidate.gecVersion}&ConnectionId=${uuidNoDash()}`;

  // Node's global WebSocket (undici) accepts a non-standard headers option; sending UA/Origin/muid improves stability.
  // (The random muid cookie is a cheap safety net against some rate-limiting checks in newer edge-tts endpoints.)
  const headers = buildEdgeHandshakeHeaders(candidate);
  const ws = new webSocketImpl(url, { headers } as unknown as string[]);
  ws.binaryType = "arraybuffer";

  const words: TTSWord[] = [];
  const audio = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let settled = false;
    let opened = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore close errors */ }
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("Edge TTS 超时"))), timeoutMs);

    ws.onopen = () => {
      opened = true;
      // wordBoundaryEnabled:true — the service then streams Path:audio.metadata frames carrying
      // each word's real offset/duration on the audio timeline (free, same connection)
      const cfg =
        `X-Timestamp:${tsString()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
        `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"true"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`;
      ws.send(cfg);
      // voice/pitch/rate are also escaped: they appear inside single-quoted SSML attributes, so an unescaped ' could break out and inject SSML (defense-in-depth, covers all callers)
      // [pause] breath markers become real SSML breaks — converted AFTER escaping (the marker
      // itself has no XML-special chars, so it survives escapeSsml intact); this is the ONE
      // consumer that renders the marker, every other path strips it (see voice-markup.ts)
      const spoken = escapeSsml(clean).replace(/\[pause\]/gi, "<break time='350ms'/>");
      const language = voice.match(/^([a-z]{2,3}-[A-Z]{2})-/)?.[1] ?? "zh-CN";
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${language}'>` +
        `<voice name='${escapeSsml(voice)}'><prosody pitch='${escapeSsml(pitch)}' rate='${escapeSsml(rate)}' volume='+0%'>${spoken}</prosody></voice></speak>`;
      const msg =
        `X-RequestId:${uuidNoDash()}\r\nContent-Type:application/ssml+xml\r\n` +
        `X-Timestamp:${tsString()}Z\r\nPath:ssml\r\n\r\n${ssml}`;
      ws.send(msg);
    };

    ws.onmessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (typeof data === "string") {
        if (data.includes("Path:audio.metadata")) {
          // text frame: headers \r\n\r\n JSON payload with WordBoundary entries
          const sep = data.indexOf("\r\n\r\n");
          if (sep !== -1) words.push(...parseWordBoundaryFrame(data.slice(sep + 4)));
        } else if (data.includes("Path:turn.end")) {
          finish(() => (chunks.length ? resolve(Buffer.concat(chunks)) : reject(new Error("Edge TTS 未返回音频"))));
        }
      } else {
        // Binary frame: first 2 bytes big-endian = header length; payload after header is audio when header contains Path:audio
        const buf = Buffer.from(data as ArrayBuffer);
        if (buf.length < 2) return;
        const headerLen = buf.readUInt16BE(0);
        const header = buf.subarray(2, 2 + headerLen).toString("utf-8");
        if (header.includes("Path:audio")) chunks.push(buf.subarray(2 + headerLen));
      }
    };

    ws.onerror = (ev: Event) => {
      const detail = extractWsErrorDetail(ev);
      if (detail && isEdgeAuthRejectedError(detail)) {
        finish(() => reject(new Error(`Edge TTS 握手被拒绝 (HTTP 403, version=${candidate.gecVersion}): ${detail}`)));
      } else if (detail) {
        finish(() => reject(new Error(`Edge TTS 连接失败 (${candidate.gecVersion}): ${detail}`)));
      } else if (!opened) {
        finish(() => reject(new Error(`Edge TTS 连接失败（可能是网络或令牌版本过期, version=${candidate.gecVersion}）`)));
      } else {
        finish(() => reject(new Error(`Edge TTS 传输中断 (version=${candidate.gecVersion})`)));
      }
    };
    ws.onclose = (ev: CloseEvent) => {
      // On a clean close the promise is usually already resolved at turn.end; this is the fallback
      const reason = ev?.reason ? ` ${ev.reason}` : "";
      finish(() =>
        chunks.length
          ? resolve(Buffer.concat(chunks))
          : reject(new Error(`Edge TTS 连接关闭(code=${ev?.code ?? "?"}${reason})`))
      );
    };
  });

  return { audio, words };
}
