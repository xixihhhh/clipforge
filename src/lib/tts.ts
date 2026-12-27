/**
 * TTS dubbing — unified entry point for cloud and self-hosted local TTS platforms.
 *
 * Cloud / OpenAI-compatible providers (dispatched by config.provider, default "openai"):
 * - openai: OpenAI-compatible /audio/speech (tts-1 / SiliconFlow CosyVoice / Volcengine Ark…), synchronous mp3.
 * - atlas: Atlas Cloud generateAudio (xai/tts-v1), async — submit, get prediction id, then poll for audio URL.
 * - minimax: MiniMax Hailuo T2A v2, synchronous hex-encoded mp3 (domestic endpoint requires GroupId).
 * - falai: fal.ai (MiniMax Speech-02), queue async — submit, poll status, fetch audio.url on completion.
 *
 * Local / self-hosted zero-API-cost providers:
 * - kitten: KittenTTS 2 Mini (CPU, FR/DE) on pinned localhost URL.
 * - index-tts-2.5: IndexTTS-2.5 (zero-shot voice cloning, inline Pinyin/CMU/Kana overrides, durationFactor timing lock, emotion control).
 * - qwen3-tts: Qwen3-TTS (natural-language voiceDesign without audio sample + reference voice cloning).
 * - kokoro-fastapi: Kokoro-FastAPI 82M ultra-fast OpenAI-compatible /v1/audio/speech + /dev/captioned_speech word timestamps.
 * - cosyvoice: CosyVoice 2/3 (instruction-driven Chinese dialect/emotion control + zero-shot cloning).
 * - moss-tts-nano: MOSS-TTS-Nano (100M-param CPU-only real-time multilingual voice cloning — zero GPU required).
 *
 * All providers produce mp3 bytes (Buffer); callers (compose/preview) need not handle provider differences.
 */

import { readFile } from "fs/promises";
import {
  COSYVOICE_TTS_URL,
  INDEX_TTS_URL,
  KITTEN_TTS_URL,
  KOKORO_FASTAPI_URL,
  MOSS_TTS_NANO_URL,
  QWEN3_TTS_URL,
  type TTSProvider,
} from "./tts-presets";
import { CircuitBreaker } from "@/lib/circuit-breaker";
import { ttsCacheKey, readTtsCache, writeTtsCache, readTtsWords, writeTtsWords } from "@/lib/tts-cache";
import { stripPauseMarks } from "@/lib/voice-markup";
import {
  applyPronunciationDictDetailed,
  type PronunciationEntry,
  type PronunciationMatchSummary,
} from "@/lib/pronunciation-dict";
import { assertLocalVideoHostAllowed } from "@/lib/providers/local-video";
import { ProviderError } from "@/lib/providers/base";
import { isOpenRouter, OPENROUTER_BASE_URL, openRouterHeaders } from "@/lib/openrouter-headers";

export interface TTSWordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
}

export interface TTSGenerationResult {
  audio: Buffer;
  timestamps?: TTSWordTimestamp[];
  effectiveText: string;
  appliedPronunciations?: PronunciationMatchSummary[];
}

export interface TTSConfig {
  /** Platform; defaults to "openai" */
  provider?: TTSProvider;
  /** baseUrl (meaning varies by platform: root for OpenAI-compatible, service root for Atlas/MiniMax/fal/local servers) */
  baseUrl: string;
  apiKey: string;
  /** Model id */
  model: string;
  /** Voice / voice_id */
  voice: string;
  /** Playback speed multiplier, 0.5–2 (each platform clamps to its own valid range); defaults to 1 */
  speed?: number;
  /** GroupId for MiniMax domestic endpoint (optional) */
  groupId?: string;
  /**
   * Expressive delivery, per shot (optional):
   *  - emotion: MiniMax voice_setting.emotion enum value / IndexTTS-2.5 & CosyVoice emotion control.
   *  - instruction: natural-language delivery note — OpenAI gpt-4o-mini-tts, Qwen3-TTS, CosyVoice, IndexTTS-2.5.
   * Both are part of the cache identity (a different delivery is different audio).
   */
  emotion?: string;
  instruction?: string;
  /** Reference audio file path, URL, or data URI for zero-shot brand voice cloning (IndexTTS-2.5 / Qwen3-TTS / CosyVoice / MOSS-TTS-Nano) */
  voiceSamplePath?: string;
  /** Optional reference transcript matching voiceSamplePath (improves CosyVoice / Qwen3-TTS / MOSS-TTS-Nano clone alignment) */
  voiceSampleText?: string;
  /** Natural-language voice persona description (Qwen3-TTS VoiceDesign — requires no reference audio sample) */
  voiceDesign?: string;
  /** Explicit duration scaling factor for exact shot timing lock (IndexTTS-2.5, clamped 0.5–2.0) */
  durationFactor?: number;
  /** Optional target shot duration in seconds (IndexTTS-2.5 auto-derives durationFactor when durationFactor is omitted) */
  targetDurationSec?: number;
  /** Dialect / accent instruction for CosyVoice 2/3 (e.g. "粤语", "四川话", "东北话", "上海话") */
  dialect?: string;
  /** Emotion intensity weight 0–1 (IndexTTS-2.5 / CosyVoice) */
  emotionAlpha?: number;
  /** Structured brand/SKU/ingredient pronunciation dictionary entries applied prior to synthesis */
  pronunciationEntries?: readonly PronunciationEntry[];
  /** Inline `term -> override` pronunciation map (IndexTTS-2.5 Pinyin/CMU/Kana or plain aliases) */
  pronunciationMap?: Record<string, string>;
  /** Opt in to applying DEFAULT_COMMERCE_PRONUNCIATIONS automatically before synthesis */
  useDefaultPronunciationDict?: boolean;
  /** Language tag hint for pronunciation filtering or multilingual engines (e.g. "zh", "en", "ja") */
  language?: string;
  /** Request word-level timestamps (Kokoro-FastAPI `/dev/captioned_speech`) */
  returnTimestamps?: boolean;
  /** Allow private RFC1918/ULA LAN hosts for local TTS servers (default true) */
  allowLan?: boolean;
  /** Allow public hosts for local TTS adapters (default false — SSRF guard) */
  allowRemoteHost?: boolean;
}

/** MiniMax T2A official emotion enum — unknown values are never sent (400 risk). */
const MINIMAX_EMOTIONS = new Set(["happy", "sad", "angry", "fearful", "disgusted", "surprised", "neutral"]);

/** OpenAI-compatible TTS models known to accept the `instructions` parameter. */
const OPENAI_INSTRUCTION_MODELS = /gpt-4o-mini-tts/i;

/** Generate TTS audio, returns mp3 bytes. Throws on failure; caller decides on fallback. */
// Circuit breaker: after 2 consecutive failures for the same provider (most likely an invalid key
// or downed service), fail-fast all subsequent TTS calls so a bad key doesn't let every shot in a
// batch time out individually and stall the whole compose pipeline; auto half-opens after 30s.
const ttsBreakers = new Map<string, CircuitBreaker>();
function ttsBreaker(provider: string): CircuitBreaker {
  let b = ttsBreakers.get(provider);
  if (!b) {
    b = new CircuitBreaker(2, 30_000);
    ttsBreakers.set(provider, b);
  }
  return b;
}

/** Reset per-provider circuit breakers (primarily for tests). */
export function resetTTSBreakers(): void {
  ttsBreakers.clear();
}

const NON_RETRYABLE_PROVIDER_CODES = new Set([
  "MISSING_BASE_URL",
  "INVALID_BASE_URL",
  "INVALID_PROTOCOL",
  "HOST_BLOCKED",
  "HOST_NOT_ALLOWED",
  "BAD_PARAMETER",
]);

/**
 * Whether a TTS failure is worth retrying: deterministic rejections (bad key 401/403, bad params
 * 400/422, missing route 404, out of credit 402, SSRF/host validation errors) will fail identically
 * on every attempt, while network-level throws, timeouts, 408/429 and 5xx are transient wobbles.
 */
export function isRetryableTTSError(err: unknown): boolean {
  if (err instanceof ProviderError && NON_RETRYABLE_PROVIDER_CODES.has(err.code)) {
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const status = msg.match(/\b(4\d{2}|5\d{2})\b/)?.[1];
  if (status) {
    const s = Number(status);
    return s === 408 || s === 429 || s >= 500;
  }
  // No HTTP status in the message: connection reset / fetch failed / poll timeout — transient.
  return true;
}

/** Run a TTS call with up to 2 retries (1s apart) on transient failures only. */
async function withTTSRetry<T>(fn: () => Promise<T>, onlyRateLimit = false): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const retry = onlyRateLimit ? e instanceof ProviderError && e.statusCode === 429 : isRetryableTTSError(e);
      if (!retry || attempt === 2) throw e;
      await sleep(1000);
    }
  }
  throw lastErr;
}

/** Apply configured pronunciation dictionary (when opted in) prior to synthesis. */
function preprocessPronunciations(
  clean: string,
  provider: TTSProvider,
  config: TTSConfig
): { text: string; applied: PronunciationMatchSummary[] } {
  const hasPronunciationConfig =
    Boolean(config.useDefaultPronunciationDict) ||
    Boolean(config.pronunciationEntries?.length) ||
    Boolean(config.pronunciationMap && Object.keys(config.pronunciationMap).length > 0);
  if (!hasPronunciationConfig) {
    return { text: clean, applied: [] };
  }
  return applyPronunciationDictDetailed(clean, config.pronunciationEntries, {
    style: provider === "index-tts-2.5" ? "index-tts" : "plain",
    includeDefaults: Boolean(config.useDefaultPronunciationDict),
    overrides: config.pronunciationMap,
    lang: config.language,
  });
}

export async function generateSpeechWithMetadata(
  text: string,
  config: TTSConfig
): Promise<TTSGenerationResult> {
  // paid engines would try to SPEAK the [pause] breath marker — only the free Edge
  // path renders it (as a real SSML break); everyone else gets clean text
  const clean = stripPauseMarks((text || "").trim());
  if (!clean) throw new Error("配音文本为空");
  const provider: TTSProvider = config.provider || "openai";
  const preprocessed = preprocessPronunciations(clean, provider, config);
  const effectiveText = preprocessed.text;

  // Content-addressed cache: identical text + voice/clone/timing params reuse synthesized audio.
  // apiKey/groupId are deliberately excluded: they select the account, not the sound.
  // Checked before the circuit breaker so cached audio still works while the breaker is open.
  const cacheKey = ttsCacheKey({
    provider,
    baseUrl: config.baseUrl,
    model: config.model,
    voice: config.voice,
    speed: config.speed,
    ...(config.emotion && { emotion: config.emotion }),
    ...(config.emotionAlpha != null && { emotionAlpha: config.emotionAlpha }),
    ...(config.instruction && { instruction: config.instruction }),
    ...(config.voiceSamplePath && { voiceSamplePath: config.voiceSamplePath }),
    ...(config.voiceSampleText && { voiceSampleText: config.voiceSampleText }),
    ...(config.voiceDesign && { voiceDesign: config.voiceDesign }),
    ...(config.durationFactor != null && { durationFactor: config.durationFactor }),
    ...(config.targetDurationSec != null && { targetDurationSec: config.targetDurationSec }),
    ...(config.dialect && { dialect: config.dialect }),
    ...(config.language && { language: config.language }),
    ...(config.returnTimestamps && { returnTimestamps: true }),
    text: effectiveText,
  });
  const cached = await readTtsCache(cacheKey);
  if (cached) {
    const cachedWords = config.returnTimestamps ? await readTtsWords(cacheKey) : null;
    return {
      audio: cached,
      effectiveText,
      ...(preprocessed.applied.length > 0 && { appliedPronunciations: preprocessed.applied }),
      ...(cachedWords && {
        timestamps: cachedWords.map((w) => ({
          word: w.text,
          startSec: w.startSec,
          endSec: w.endSec,
        })),
      }),
    };
  }
  const breaker = ttsBreaker(provider);
  if (breaker.isOpen()) {
    throw new Error(`配音服务(${provider})连续失败已暂时熔断——请检查对应平台 Key/服务，约 30 秒后自动重试`);
  }
  try {
    // Retries live INSIDE one breaker-accounted call: the breaker judges the final outcome, so a
    // wobble that recovers on retry doesn't burn a failure toward the 2-strike trip threshold.
    const out = await withTTSRetry(() => dispatchTTS(effectiveText, clean, config),
      provider === "openrouter" || (provider === "openai" && isOpenRouter(config.baseUrl)));
    breaker.recordSuccess();
    // Write-through on success only (failures are never cached); cache errors degrade silently
    await writeTtsCache(cacheKey, out.audio);
    if (out.timestamps?.length) {
      await writeTtsWords(
        cacheKey,
        out.timestamps.map((t) => ({ text: t.word, startSec: t.startSec, endSec: t.endSec }))
      );
    }
    return {
      audio: out.audio,
      effectiveText,
      ...(out.timestamps?.length ? { timestamps: out.timestamps } : {}),
      ...(preprocessed.applied.length > 0 ? { appliedPronunciations: preprocessed.applied } : {}),
    };
  } catch (e) {
    breaker.recordFailure();
    throw e;
  }
}

export async function generateSpeech(text: string, config: TTSConfig): Promise<Buffer> {
  const result = await generateSpeechWithMetadata(text, config);
  return result.audio;
}

/**
 * Rough speech-duration estimate in seconds, used when ffprobe cannot report the length
 * of a synthesized audio file (issue #14: a failed probe fell back to the script's guessed
 * shot duration, hard-trimming the narration mid-sentence).
 * Calibrated for zh narration voices at 1.0x speed (~4.2 CJK chars/sec, ~2.8 Latin
 * words/sec, plus punctuation pauses) and deliberately errs long by 15%: extra tail
 * silence is harmless, while an under-estimate cuts speech.
 */
export function estimateSpeechSeconds(text: string): number {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return 0;
  let cjkChars = 0;
  let pauses = 0;
  let latin = "";
  for (const ch of Array.from(clean)) {
    if (/[⺀-鿿豈-﫿぀-ヿ가-힣]/.test(ch)) cjkChars++;
    else if (/[。！？；，、：…!?;,.]/.test(ch)) pauses++;
    else latin += ch;
  }
  const latinWords = latin.split(/\s+/).filter(Boolean).length;
  const sec = cjkChars / 4.2 + latinWords / 2.8 + pauses * 0.2;
  return Math.max(1, sec * 1.15);
}

interface DispatchResult {
  audio: Buffer;
  timestamps?: TTSWordTimestamp[];
}

async function dispatchTTS(
  effectiveText: string,
  originalClean: string,
  config: TTSConfig
): Promise<DispatchResult> {
  switch (config.provider) {
    case "atlas":
      return { audio: await generateSpeechAtlas(effectiveText, config) };
    case "minimax":
      return { audio: await generateSpeechMiniMax(effectiveText, config) };
    case "falai":
      return { audio: await generateSpeechFal(effectiveText, config) };
    case "index-tts-2.5":
      return { audio: await generateSpeechIndexTTS(effectiveText, originalClean, config) };
    case "qwen3-tts":
      return { audio: await generateSpeechQwen3TTS(effectiveText, config) };
    case "kokoro-fastapi":
      return generateSpeechKokoroFastAPI(effectiveText, config);
    case "cosyvoice":
      return { audio: await generateSpeechCosyVoice(effectiveText, config) };
    case "moss-tts-nano":
      return { audio: await generateSpeechMossTTSNano(effectiveText, config) };
    default:
      return { audio: await generateSpeechOpenAI(effectiveText, config) };
  }
}

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Truncate error body to 200 characters and explicitly mark the ellipsis, avoiding silent truncation that could be mistaken for a complete error message */
const clipErr = (s: string) => (s.length > 200 ? s.slice(0, 200) + "…(已截断)" : s);

/** Normalize an audio field from a response (URL / data URI / base64 / hex) by downloading or decoding it into a Buffer */
async function audioToBuffer(input: string): Promise<Buffer> {
  const s = input.trim();
  if (/^https?:\/\//i.test(s)) {
    // 30s timeout: prevents indefinite blocking when a remote audio server is slow or hung,
    // which would stall the entire TTS → compose pipeline
    const resp = await fetch(s, { signal: AbortSignal.timeout(30000) });
    if (!resp.ok) throw new Error(`下载音频失败: ${resp.status}`);
    return Buffer.from(await resp.arrayBuffer());
  }
  if (s.startsWith("data:")) {
    const comma = s.indexOf(",");
    // A well-formed data URI always has a comma before the payload; without it, slice(0) would
    // feed the "data:...;base64" header into the base64 decoder and yield garbage/empty audio.
    if (comma === -1) throw new Error("音频 data URI 格式错误（缺少逗号分隔符）");
    return Buffer.from(s.slice(comma + 1), "base64");
  }
  // Pure hex (only 0-9a-f and even length): decode as hex; otherwise decode as base64
  if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) return Buffer.from(s, "hex");
  return Buffer.from(s, "base64");
}

// ==================== OpenAI 兼容 /audio/speech ====================

async function generateSpeechOpenAI(text: string, config: TTSConfig): Promise<Buffer> {
  const local = config.provider === "kitten";
  const base = local ? KITTEN_TTS_URL : config.provider === "openrouter" ? OPENROUTER_BASE_URL : config.baseUrl.replace(/\/$/, "");
  const router = isOpenRouter(base);
  const resp = await fetch(`${base}/audio/speech`, {
    method: "POST",
    headers: {
      ...(!local && { Authorization: `Bearer ${config.apiKey}` }),
      ...openRouterHeaders(base),
      "Content-Type": "application/json",
    },
    ...((local || router) && { redirect: "error" as const }),
    ...(router && { signal: AbortSignal.timeout(120_000) }),
    body: JSON.stringify({
      model: config.model,
      input: text,
      voice: config.voice,
      response_format: "mp3",
      ...(config.speed != null && { speed: config.speed }),
      // delivery note only for models that accept it — others 400 on unknown params
      ...(!router && config.instruction && OPENAI_INSTRUCTION_MODELS.test(config.model) && { instructions: config.instruction }),
    }),
  });
  if (!resp.ok) {
    if (router) throw new ProviderError("OpenRouter 配音请求失败 (HTTP " + resp.status + ")", "API_ERROR", "openrouter", resp.status);
    const errText = await resp.text().catch(() => "");
    throw new Error(`TTS 请求失败: ${resp.status} ${resp.statusText} - ${clipErr(errText)}`);
  }
  return Buffer.from(await resp.arrayBuffer());
}

// ==================== Atlas Cloud generateAudio（异步轮询） ====================

interface AtlasPrediction {
  id?: string;
  status?: string;
  outputs?: string[];
  output?: string | { audio?: string; url?: string };
  audio?: string;
  error?: string;
  data?: AtlasPrediction;
}

async function generateSpeechAtlas(text: string, config: TTSConfig): Promise<Buffer> {
  const base = (config.baseUrl || "https://api.atlascloud.ai/api/v1").replace(/\/$/, "");
  const headers = { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" };

  const submit = await fetch(`${base}/model/generateAudio`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.model || "xai/tts-v1",
      text,
      language: "auto",
      voice_id: config.voice || "eve",
      codec: "mp3",
      ...(config.speed != null && { speed: clamp(config.speed, 0.7, 1.5) }),
    }),
    signal: AbortSignal.timeout(30000), // 30s timeout on submit to avoid hanging
  });
  if (!submit.ok) {
    const t = await submit.text().catch(() => "");
    throw new Error(`Atlas TTS 提交失败: ${submit.status} - ${clipErr(t)}`);
  }
  const sj = (await submit.json()) as { data?: { id?: string }; id?: string };
  const taskId = sj?.data?.id ?? sj?.id;
  if (!taskId) throw new Error("Atlas TTS 未返回任务 id");

  // Poll for prediction result (TTS usually completes within a few seconds)
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    // 10s timeout per poll; on timeout or network jitter just skip this round and retry next,
    // so a single slow poll doesn't deadlock the entire generation
    let pr: Response;
    try {
      pr = await fetch(`${base}/model/prediction/${taskId}`, { headers, signal: AbortSignal.timeout(10000) });
    } catch {
      continue;
    }
    if (!pr.ok) continue;
    let raw: AtlasPrediction;
    try {
      raw = (await pr.json()) as AtlasPrediction;
    } catch {
      continue; // malformed JSON on a 200 → skip this poll and retry, don't crash the whole generation
    }
    const p: AtlasPrediction = raw.data ?? raw;
    const status = (p.status || "").toLowerCase();
    if (status === "completed" || status === "succeeded") {
      const audio =
        p.outputs?.[0] ??
        (typeof p.output === "string" ? p.output : p.output?.url || p.output?.audio) ??
        p.audio;
      if (!audio) throw new Error("Atlas TTS 完成但未返回音频");
      return audioToBuffer(audio);
    }
    if (status === "failed" || status === "error") {
      throw new Error(`Atlas TTS 失败: ${p.error || status}`);
    }
  }
  throw new Error("Atlas TTS 轮询超时");
}

// ==================== MiniMax 海螺 T2A v2（hex 解码） ====================

async function generateSpeechMiniMax(text: string, config: TTSConfig): Promise<Buffer> {
  const base = (config.baseUrl || "https://api.minimax.chat/v1").replace(/\/$/, "");
  const url = `${base}/t2a_v2` + (config.groupId ? `?GroupId=${encodeURIComponent(config.groupId)}` : "");
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model || "speech-2.6-hd",
      text,
      stream: false,
      output_format: "hex",
      language_boost: "auto",
      voice_setting: {
        voice_id: config.voice || "female-tianmei",
        speed: config.speed != null ? clamp(config.speed, 0.5, 2) : 1,
        vol: 1,
        pitch: 0,
        // per-shot expressive delivery; only official enum values go on the wire
        ...(config.emotion && MINIMAX_EMOTIONS.has(config.emotion) && { emotion: config.emotion }),
      },
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
    }),
  });
  if (!resp.ok) {
    const t = await resp.text().catch(() => "");
    throw new Error(`MiniMax TTS 请求失败: ${resp.status} - ${clipErr(t)}`);
  }
  let j: { data?: { audio?: string }; base_resp?: { status_code?: number; status_msg?: string } };
  try {
    j = await resp.json();
  } catch (e) {
    throw new Error(`MiniMax TTS 响应解析失败（非合法 JSON）: ${e instanceof Error ? e.message : String(e)}`);
  }
  const code = j?.base_resp?.status_code;
  if (code != null && code !== 0) {
    throw new Error(`MiniMax TTS 失败: ${j?.base_resp?.status_msg || "未知错误"} (code=${code})`);
  }
  const hex = j?.data?.audio;
  if (!hex) throw new Error("MiniMax TTS 未返回音频（检查 Key / GroupId / 音色 id）");
  return Buffer.from(hex, "hex");
}

// ==================== fal.ai（MiniMax Speech-02，队列异步） ====================

async function generateSpeechFal(text: string, config: TTSConfig): Promise<Buffer> {
  const base = (config.baseUrl || "https://queue.fal.run").replace(/\/$/, "");
  const model = config.model || "fal-ai/minimax/speech-02-hd";
  const headers = { Authorization: `Key ${config.apiKey}`, "Content-Type": "application/json" };

  const submit = await fetch(`${base}/${model}`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      text,
      output_format: "url",
      voice_setting: {
        voice_id: config.voice || "Wise_Woman",
        speed: config.speed != null ? clamp(config.speed, 0.5, 2) : 1,
        vol: 1,
        pitch: 0,
      },
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
    }),
  });
  if (!submit.ok) {
    const t = await submit.text().catch(() => "");
    throw new Error(`fal TTS 提交失败: ${submit.status} - ${clipErr(t)}`);
  }
  const sj = (await submit.json()) as { request_id?: string; status_url?: string; response_url?: string };
  if (!sj?.request_id) throw new Error("fal TTS 未返回 request_id");
  // Prefer the returned status_url / response_url (most reliable); fall back to constructing queue URLs by convention
  const statusUrl = sj.status_url || `${base}/${model}/requests/${sj.request_id}/status`;
  const resultUrl = sj.response_url || `${base}/${model}/requests/${sj.request_id}`;

  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    // Network jitter or a malformed status/result response must not crash the whole generation —
    // skip this poll and retry next round (mirrors the Atlas polling loop's resilience).
    let status: string;
    try {
      const st = await fetch(statusUrl, { headers, signal: AbortSignal.timeout(10000) });
      if (!st.ok) continue;
      const sjson = (await st.json()) as { status?: string };
      status = (sjson.status || "").toUpperCase();
    } catch {
      continue;
    }
    if (status === "COMPLETED") {
      const rr = await fetch(resultUrl, { headers, signal: AbortSignal.timeout(10000) });
      if (!rr.ok) throw new Error(`fal TTS 取结果失败: ${rr.status}`);
      const result = (await rr.json()) as { audio?: { url?: string } };
      const audioUrl = result?.audio?.url;
      if (!audioUrl) throw new Error("fal TTS 完成但未返回音频 URL");
      return audioToBuffer(audioUrl);
    }
    if (status === "FAILED" || status === "ERROR") {
      throw new Error("fal TTS 任务失败");
    }
  }
  throw new Error("fal TTS 轮询超时");
}

// ==================== Local Self-Hosted Helpers ====================

/**
 * Resolve a local TTS endpoint with SSRF protection (blocks cloud metadata / link-local / non-HTTP,
 * and rejects public hosts unless `allowRemoteHost: true`).
 */
function resolveLocalTTSBase(config: TTSConfig, fallbackUrl: string): string {
  const raw = (config.baseUrl || fallbackUrl).trim();
  const { normalizedBaseUrl } = assertLocalVideoHostAllowed(raw, {
    allowLan: config.allowLan,
    allowRemoteHost: config.allowRemoteHost,
  });
  return normalizedBaseUrl;
}

function localTTSHeaders(config: TTSConfig): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(config.apiKey?.trim() ? { Authorization: `Bearer ${config.apiKey.trim()}` } : {}),
  };
}

/**
 * Optionally load a local reference audio sample into base64 for HTTP-JSON self-hosted TTS servers.
 * URLs (`http(s)://`) and `data:` URIs are passed through untouched; missing local files degrade
 * cleanly (the server may read the mounted filesystem path directly).
 */
async function readVoiceSampleBase64(samplePath?: string): Promise<string | undefined> {
  const trimmed = samplePath?.trim();
  if (!trimmed) return undefined;
  if (/^(https?:\/\/|data:)/i.test(trimmed)) return undefined;
  try {
    const bytes = await readFile(trimmed);
    return bytes.length > 0 ? bytes.toString("base64") : undefined;
  } catch {
    return undefined;
  }
}

/** Parse either raw audio bytes or a JSON `{ audio | audio_base64 | audio_url | data.audio }` payload. */
async function parseLocalTTSAudioResponse(resp: Response, label: string): Promise<Buffer> {
  if (!resp.ok) {
    const t = await resp.text().catch(() => "");
    throw new Error(`${label} 请求失败: ${resp.status} ${resp.statusText} - ${clipErr(t)}`);
  }
  const ct = (resp.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/json")) {
    const json = (await resp.json()) as {
      audio?: string;
      audio_base64?: string;
      audio_url?: string;
      url?: string;
      data?: { audio?: string; audio_base64?: string; url?: string };
    };
    const payload =
      json.audio_base64 ??
      json.audio ??
      json.audio_url ??
      json.url ??
      json.data?.audio_base64 ??
      json.data?.audio ??
      json.data?.url;
    if (!payload) throw new Error(`${label} 返回 JSON 但缺少音频数据`);
    return audioToBuffer(payload);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length === 0) throw new Error(`${label} 返回空音频`);
  return buf;
}

/** Compute IndexTTS-2.5 durationFactor from explicit factor or target shot duration. */
export function resolveIndexTTSDurationFactor(
  text: string,
  durationFactor?: number,
  targetDurationSec?: number
): number | undefined {
  if (durationFactor != null && Number.isFinite(durationFactor) && durationFactor > 0) {
    return Number(clamp(durationFactor, 0.5, 2.0).toFixed(3));
  }
  if (targetDurationSec != null && Number.isFinite(targetDurationSec) && targetDurationSec > 0) {
    const est = Math.max(0.5, estimateSpeechSeconds(text));
    return Number(clamp(targetDurationSec / est, 0.6, 1.6).toFixed(3));
  }
  return undefined;
}

// ==================== IndexTTS-2.5 (Zero-Shot Clone + Phonetics + Duration Lock + Emotion) ====================

async function generateSpeechIndexTTS(
  effectiveText: string,
  originalClean: string,
  config: TTSConfig
): Promise<Buffer> {
  const base = resolveLocalTTSBase(config, INDEX_TTS_URL);
  const endpoint = base.endsWith("/tts")
    ? base
    : base.endsWith("/v1")
      ? `${base}/tts`
      : `${base}/v1/tts`;
  const durationFactor = resolveIndexTTSDurationFactor(
    originalClean,
    config.durationFactor,
    config.targetDurationSec
  );
  const sampleBase64 = await readVoiceSampleBase64(config.voiceSamplePath);

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: localTTSHeaders(config),
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model: config.model || "index-tts-2.5",
      text: effectiveText,
      voice: config.voice || "brand_clone",
      response_format: "mp3",
      ...(config.speed != null && { speed: clamp(config.speed, 0.5, 2.0) }),
      ...(durationFactor != null && { duration_factor: durationFactor }),
      ...(config.voiceSamplePath && { spk_audio_prompt: config.voiceSamplePath }),
      ...(sampleBase64 && { speaker_audio_base64: sampleBase64 }),
      ...(config.emotion && { emo_text: config.emotion }),
      ...(config.instruction && !config.emotion && { emo_text: config.instruction }),
      ...(config.emotionAlpha != null && { emo_alpha: clamp(config.emotionAlpha, 0, 1) }),
      ...(config.pronunciationMap && Object.keys(config.pronunciationMap).length > 0 && {
        pronunciation_map: config.pronunciationMap,
      }),
    }),
  });
  return parseLocalTTSAudioResponse(resp, "IndexTTS-2.5");
}

// ==================== Qwen3-TTS (VoiceDesign Persona + Reference Voice Cloning) ====================

async function generateSpeechQwen3TTS(text: string, config: TTSConfig): Promise<Buffer> {
  const base = resolveLocalTTSBase(config, QWEN3_TTS_URL);
  const endpoint = base.endsWith("/audio/speech") || base.endsWith("/tts")
    ? base
    : base.endsWith("/v1")
      ? `${base}/audio/speech`
      : `${base}/v1/audio/speech`;

  const sampleBase64 = await readVoiceSampleBase64(config.voiceSamplePath);
  const mode = config.voiceDesign?.trim()
    ? "voice_design"
    : config.voiceSamplePath?.trim()
      ? "voice_clone"
      : "custom_voice";

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: localTTSHeaders(config),
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model: config.model || "qwen3-tts-1.7b-voicedesign",
      mode,
      input: text,
      voice: config.voice || "vivian",
      response_format: "mp3",
      ...(config.language && { language: config.language }),
      ...(config.speed != null && { speed: clamp(config.speed, 0.5, 2.0) }),
      ...(config.voiceDesign?.trim() && {
        voice_design: config.voiceDesign.trim(),
        instruct: config.instruction?.trim() || config.voiceDesign.trim(),
      }),
      ...(mode !== "voice_design" && config.instruction?.trim() && {
        instruct: config.instruction.trim(),
      }),
      ...(config.voiceSamplePath?.trim() && { ref_audio: config.voiceSamplePath.trim() }),
      ...(sampleBase64 && { ref_audio_base64: sampleBase64 }),
      ...(config.voiceSampleText?.trim() && { ref_text: config.voiceSampleText.trim() }),
    }),
  });
  return parseLocalTTSAudioResponse(resp, "Qwen3-TTS");
}

// ==================== Kokoro-FastAPI (82M OpenAI-Compatible + Word Timestamps) ====================

interface KokoroRawTimestamp {
  word?: string;
  text?: string;
  start_time?: number;
  end_time?: number;
  start?: number;
  end?: number;
  startSec?: number;
  endSec?: number;
}

async function generateSpeechKokoroFastAPI(
  text: string,
  config: TTSConfig
): Promise<DispatchResult> {
  const base = resolveLocalTTSBase(config, KOKORO_FASTAPI_URL);
  const root = base.replace(/\/v1(?:\/audio\/speech)?$|\/dev\/captioned_speech$/, "");

  if (config.returnTimestamps) {
    const captionedUrl = `${root}/dev/captioned_speech`;
    const resp = await fetch(captionedUrl, {
      method: "POST",
      headers: localTTSHeaders(config),
      redirect: "error",
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        model: config.model || "kokoro",
        input: text,
        voice: config.voice || "af_heart",
        response_format: "mp3",
        ...(config.speed != null && { speed: clamp(config.speed, 0.25, 4.0) }),
        return_timestamps: true,
      }),
    });
    if (!resp.ok) {
      const t = await resp.text().catch(() => "");
      throw new Error(`Kokoro-FastAPI 请求失败: ${resp.status} ${resp.statusText} - ${clipErr(t)}`);
    }
    const data = (await resp.json()) as {
      audio?: string;
      audio_base64?: string;
      timestamps?: KokoroRawTimestamp[];
    };
    const rawAudio = data.audio ?? data.audio_base64;
    if (!rawAudio) throw new Error("Kokoro-FastAPI captioned_speech 未返回音频");
    const audio = await audioToBuffer(rawAudio);
    const timestamps: TTSWordTimestamp[] = Array.isArray(data.timestamps)
      ? data.timestamps
          .map((item) => {
            const word = (item.word ?? item.text ?? "").trim();
            const startSec = item.start_time ?? item.startSec ?? item.start;
            const endSec = item.end_time ?? item.endSec ?? item.end;
            if (!word || typeof startSec !== "number" || typeof endSec !== "number") return null;
            return { word, startSec, endSec };
          })
          .filter((item): item is TTSWordTimestamp => item !== null)
      : [];
    return { audio, timestamps };
  }

  const speechUrl = base.endsWith("/audio/speech")
    ? base
    : base.endsWith("/v1")
      ? `${base}/audio/speech`
      : `${root}/v1/audio/speech`;
  const resp = await fetch(speechUrl, {
    method: "POST",
    headers: localTTSHeaders(config),
    redirect: "error",
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      model: config.model || "kokoro",
      input: text,
      voice: config.voice || "af_heart",
      response_format: "mp3",
      ...(config.speed != null && { speed: clamp(config.speed, 0.25, 4.0) }),
    }),
  });
  const audio = await parseLocalTTSAudioResponse(resp, "Kokoro-FastAPI");
  return { audio };
}

// ==================== CosyVoice 2/3 (Dialect / Emotion Instruction + Zero-Shot Clone) ====================

function buildCosyVoiceInstructText(config: TTSConfig): string | undefined {
  const parts: string[] = [];
  if (config.dialect?.trim()) {
    parts.push(`请用${config.dialect.trim()}表达`);
  }
  if (config.emotion?.trim()) {
    parts.push(`语气情绪：${config.emotion.trim()}`);
  }
  if (config.instruction?.trim()) {
    parts.push(config.instruction.trim());
  }
  return parts.length > 0 ? parts.join("，") : undefined;
}

async function generateSpeechCosyVoice(text: string, config: TTSConfig): Promise<Buffer> {
  const base = resolveLocalTTSBase(config, COSYVOICE_TTS_URL);
  const endpoint = base.endsWith("/tts")
    ? base
    : base.endsWith("/v1")
      ? `${base}/tts`
      : `${base}/v1/tts`;

  const instructText = buildCosyVoiceInstructText(config);
  const hasSample = Boolean(config.voiceSamplePath?.trim());
  const mode = instructText ? "instruct2" : hasSample ? "zero_shot" : "sft";
  const sampleBase64 = await readVoiceSampleBase64(config.voiceSamplePath);

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: localTTSHeaders(config),
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model: config.model || "cosyvoice3-0.5b",
      mode,
      text,
      spk_id: config.voice || "中文女",
      response_format: "mp3",
      ...(config.speed != null && { speed: clamp(config.speed, 0.5, 2.0) }),
      ...(config.dialect?.trim() && { dialect: config.dialect.trim() }),
      ...(instructText && { instruct_text: instructText }),
      ...(config.voiceSamplePath?.trim() && { prompt_audio: config.voiceSamplePath.trim() }),
      ...(sampleBase64 && { prompt_audio_base64: sampleBase64 }),
      ...(config.voiceSampleText?.trim() && { prompt_text: config.voiceSampleText.trim() }),
    }),
  });
  return parseLocalTTSAudioResponse(resp, "CosyVoice");
}

// ==================== MOSS-TTS-Nano (100M CPU-Only Real-Time Multilingual Voice Cloning) ====================

async function generateSpeechMossTTSNano(text: string, config: TTSConfig): Promise<Buffer> {
  const base = resolveLocalTTSBase(config, MOSS_TTS_NANO_URL);
  const endpoint = base.endsWith("/tts")
    ? base
    : base.endsWith("/v1")
      ? `${base}/tts`
      : `${base}/v1/tts`;
  const sampleBase64 = await readVoiceSampleBase64(config.voiceSamplePath);

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: localTTSHeaders(config),
    redirect: "error",
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      model: config.model || "moss-tts-nano-100m",
      text,
      voice: config.voice || "default_multilingual",
      device: "cpu",
      response_format: "mp3",
      ...(config.language && { language: config.language }),
      ...(config.speed != null && { speed: clamp(config.speed, 0.5, 2.0) }),
      ...(config.voiceSamplePath?.trim() && { prompt_audio: config.voiceSamplePath.trim() }),
      ...(sampleBase64 && { prompt_audio_base64: sampleBase64 }),
      ...(config.voiceSampleText?.trim() && { prompt_text: config.voiceSampleText.trim() }),
    }),
  });
  return parseLocalTTSAudioResponse(resp, "MOSS-TTS-Nano");
}
