/**
 * Paid TTS platform presets (pure data, shared between client and server, no server-only dependencies).
 *
 * Unified "platform" dropdown: OpenAI-compatible / Atlas Cloud / MiniMax / fal.ai.
 * Atlas and fal reuse the API key already entered under the same provider in the "AI Platform" tab;
 * MiniMax has its own separate key (plus an optional GroupId).
 * Each platform provides default baseUrl/model/voice so the UI can conditionally render fields
 * and offer voice suggestions accordingly.
 */

import type { PronunciationEntry } from "./pronunciation-dict";
import { isOpenRouter, OPENROUTER_BASE_URL } from "./openrouter-headers";

export type TTSProvider =
  | "openai"
  | "openrouter"
  | "atlas"
  | "minimax"
  | "falai"
  | "kitten"
  | "index-tts-2.5"
  | "qwen3-tts"
  | "kokoro-fastapi"
  | "cosyvoice"
  | "moss-tts-nano";

export interface TTSVoiceOption {
  value: string;
  label: string;
}

export interface TTSProviderMeta {
  value: TTSProvider;
  label: string;
  /** Default baseUrl for this platform's TTS endpoint */
  baseUrl: string;
  /** Default model id */
  defaultModel: string;
  /** Available models (empty means free-form input, e.g. OpenAI-compatible) */
  models: TTSVoiceOption[];
  /** Default voice id */
  defaultVoice: string;
  /** Suggested voice list */
  voices: TTSVoiceOption[];
  /**
   * Key source:
   * - "tts": use the apiKey stored in the TTS config itself (OpenAI-compatible / MiniMax)
   * - others: reuse the apiKey of the matching provider in the "AI Platform" store (atlas-cloud / fal-ai)
   */
  keySource: "tts" | "atlas-cloud" | "fal-ai" | "openrouter" | "local";
  /** Whether a GroupId is required (needed for the MiniMax domestic endpoint api.minimax.chat) */
  needsGroupId?: boolean;
  /** Whether to expose a baseUrl input field (OpenAI-compatible, MiniMax, and self-hosted local TTS support custom endpoints) */
  editableBaseUrl?: boolean;
  /** Configuration hint shown in the UI */
  hint?: string;
  /** Supports zero-shot reference audio voice cloning */
  supportsVoiceClone?: boolean;
  /** Supports natural-language voice persona design without audio sample */
  supportsVoiceDesign?: boolean;
  /** Supports inline phonetic pronunciation overrides (Pinyin/CMU/Kana) */
  supportsPronunciation?: boolean;
  /** Supports exact shot duration timing lock (durationFactor) */
  supportsDurationLock?: boolean;
  /** Supports returning word-level timestamps alongside synthesized audio */
  supportsWordTimestamps?: boolean;
  /** Supports emotion/style/dialect control */
  supportsEmotion?: boolean;
  /** Runs real-time on CPU with zero GPU required */
  cpuOnly?: boolean;
}

/** OpenAI-compatible quick presets (one click populates baseUrl + model + voice) */
export const OPENAI_TTS_PRESETS = [
  { label: "硅基流动 CosyVoice", baseUrl: "https://api.siliconflow.cn/v1", model: "FunAudioLLM/CosyVoice2-0.5B", voice: "FunAudioLLM/CosyVoice2-0.5B:alex" },
  { label: "OpenAI tts-1", baseUrl: "https://api.openai.com/v1", model: "tts-1", voice: "alloy" },
  { label: "火山方舟", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", model: "doubao-tts", voice: "zh_female_cancan" },
];

export const KITTEN_TTS_URL = "http://127.0.0.1:9882/v1";
export const INDEX_TTS_URL = "http://127.0.0.1:9880";
export const QWEN3_TTS_URL = "http://127.0.0.1:9881";
export const KOKORO_FASTAPI_URL = "http://127.0.0.1:8880/v1";
export const COSYVOICE_TTS_URL = "http://127.0.0.1:9883";
export const MOSS_TTS_NANO_URL = "http://127.0.0.1:9884";

export const LOCAL_TTS_PROVIDERS: ReadonlySet<TTSProvider> = new Set<TTSProvider>([
  "kitten",
  "index-tts-2.5",
  "qwen3-tts",
  "kokoro-fastapi",
  "cosyvoice",
  "moss-tts-nano",
]);

export function isLocalTTSProvider(provider?: string | null): boolean {
  return Boolean(provider && LOCAL_TTS_PROVIDERS.has(provider as TTSProvider));
}

export const TTS_PROVIDERS: TTSProviderMeta[] = [
  {
    value: "openai",
    label: "OpenAI 兼容 (/audio/speech)",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "FunAudioLLM/CosyVoice2-0.5B",
    models: [],
    defaultVoice: "FunAudioLLM/CosyVoice2-0.5B:alex",
    voices: [],
    keySource: "tts",
    editableBaseUrl: true,
    hint: "兼容 OpenAI tts-1、硅基流动 CosyVoice、火山方舟等所有 /audio/speech 端点。",
  },
  {
    value: "openrouter",
    label: "OpenRouter",
    baseUrl: OPENROUTER_BASE_URL,
    defaultModel: "x-ai/grok-voice-tts-1.0",
    models: [{ value: "x-ai/grok-voice-tts-1.0", label: "Grok Voice TTS 1.0" }],
    defaultVoice: "eve",
    voices: ["Eve", "Ara", "Rex", "Sal", "Leo"].map(label => ({ label, value: label.toLowerCase() })),
    keySource: "openrouter",
    hint: "优先使用 OpenRouter 平台密钥，留空时可复用 OpenRouter 语言模型的密钥。配音按服务商费率计费。",
  },
  {
    value: "atlas",
    label: "Atlas Cloud (xAI TTS)",
    baseUrl: "https://api.atlascloud.ai/api/v1",
    defaultModel: "xai/tts-v1",
    models: [{ value: "xai/tts-v1", label: "xAI TTS v1（多语高保真）" }],
    defaultVoice: "eve",
    voices: [
      { value: "eve", label: "Eve · 多语女声（默认）" },
      { value: "leo", label: "Leo · 多语男声" },
      { value: "rex", label: "Rex · 多语男声" },
      { value: "ara", label: "Ara · 多语女声" },
      { value: "sal", label: "Sal · 多语男声" },
    ],
    keySource: "atlas-cloud",
    hint: "复用「AI 平台」里 Atlas Cloud 的 Key（与生图/生视频同一个）。",
  },
  {
    value: "minimax",
    label: "MiniMax 海螺 (T2A v2)",
    baseUrl: "https://api.minimax.chat/v1",
    defaultModel: "speech-2.6-hd",
    models: [
      { value: "speech-2.6-hd", label: "speech-2.6-hd（高保真）" },
      { value: "speech-2.6-turbo", label: "speech-2.6-turbo（快速）" },
      { value: "speech-2.5-hd", label: "speech-2.5-hd" },
    ],
    defaultVoice: "female-tianmei",
    voices: [
      { value: "female-tianmei", label: "甜美女声（默认）" },
      { value: "female-shaonv", label: "少女音" },
      { value: "female-yujie", label: "御姐音" },
      { value: "female-chengshu", label: "成熟女声" },
      { value: "presenter_female", label: "女主持人" },
      { value: "presenter_male", label: "男主持人" },
      { value: "male-qn-qingse", label: "青涩青年（男）" },
      { value: "male-qn-jingying", label: "精英青年（男）" },
      { value: "audiobook_female_1", label: "有声书女声" },
    ],
    keySource: "tts",
    needsGroupId: true,
    editableBaseUrl: true,
    hint: "海螺开放平台的 API Key + GroupId。国际版改 baseUrl 为 https://api.minimax.io/v1（可不填 GroupId）。",
  },
  {
    value: "falai",
    label: "fal.ai (MiniMax Speech-02)",
    baseUrl: "https://queue.fal.run",
    defaultModel: "fal-ai/minimax/speech-02-hd",
    models: [
      { value: "fal-ai/minimax/speech-02-hd", label: "MiniMax Speech-02 HD" },
      { value: "fal-ai/minimax/speech-02-turbo", label: "MiniMax Speech-02 Turbo" },
    ],
    defaultVoice: "Wise_Woman",
    voices: [
      { value: "Wise_Woman", label: "睿智女声（默认）" },
      { value: "Calm_Woman", label: "沉稳女声" },
      { value: "Lively_Girl", label: "活力女声" },
      { value: "Sweet_Girl_2", label: "甜美女声" },
      { value: "Friendly_Person", label: "亲和声线" },
      { value: "Deep_Voice_Man", label: "低沉男声" },
      { value: "Casual_Guy", label: "随性男声" },
      { value: "Patient_Man", label: "沉稳男声" },
    ],
    keySource: "fal-ai",
    hint: "复用「AI 平台」里 fal.ai 的 Key（FAL_KEY）。",
  },
  {
    value: "kitten",
    label: "KittenTTS 2 Mini (CPU)",
    baseUrl: KITTEN_TTS_URL,
    defaultModel: "kitten-tts-2-mini",
    models: [],
    defaultVoice: "fr",
    voices: [{ value: "fr", label: "Français" }, { value: "de", label: "Deutsch" }],
    keySource: "local",
    cpuOnly: true,
  },
  {
    value: "index-tts-2.5",
    label: "IndexTTS-2.5 (本地克隆 / 纠音 / 控时)",
    baseUrl: INDEX_TTS_URL,
    defaultModel: "index-tts-2.5",
    models: [
      { value: "index-tts-2.5", label: "IndexTTS-2.5（零样本克隆 + 拼音/CMU/假名 + 精准控时）" },
      { value: "index-tts-2", label: "IndexTTS-2（经典克隆版）" },
    ],
    defaultVoice: "brand_clone",
    voices: [
      { value: "brand_clone", label: "品牌样本克隆（voiceSamplePath）" },
      { value: "zh_host_female", label: "中文带货女声" },
      { value: "zh_host_male", label: "中文带货男声" },
      { value: "en_presenter", label: "English Presenter" },
    ],
    keySource: "local",
    editableBaseUrl: true,
    supportsVoiceClone: true,
    supportsPronunciation: true,
    supportsDurationLock: true,
    supportsEmotion: true,
    hint: "本地零成本部署 IndexTTS-2.5：支持参考音频克隆品牌声线、拼音/CMU/假名纠音、durationFactor 精准卡点与情绪控制。",
  },
  {
    value: "qwen3-tts",
    label: "Qwen3-TTS (本地声线设计 / 克隆)",
    baseUrl: QWEN3_TTS_URL,
    defaultModel: "qwen3-tts-1.7b-voicedesign",
    models: [
      { value: "qwen3-tts-1.7b-voicedesign", label: "Qwen3-TTS 1.7B VoiceDesign（自然语言捏声线）" },
      { value: "qwen3-tts-1.7b-customvoice", label: "Qwen3-TTS 1.7B CustomVoice（零样本克隆）" },
      { value: "qwen3-tts-0.6b-base", label: "Qwen3-TTS 0.6B Base（轻量低显存）" },
    ],
    defaultVoice: "vivian",
    voices: [
      { value: "vivian", label: "Vivian · 亲和女声（默认）" },
      { value: "serena", label: "Serena · 质感女声" },
      { value: "ryan", label: "Ryan · 阳光男声" },
      { value: "aiden", label: "Aiden · 叙事男声" },
      { value: "custom_design", label: "文字捏声线（voiceDesign）" },
    ],
    keySource: "local",
    editableBaseUrl: true,
    supportsVoiceDesign: true,
    supportsVoiceClone: true,
    supportsEmotion: true,
    hint: "本地部署 Qwen3-TTS：无需音频样本即可通过 voiceDesign 自然语言描述设计品牌声线，也支持参考音频零样本克隆。",
  },
  {
    value: "kokoro-fastapi",
    label: "Kokoro-FastAPI (82M 极速本地)",
    baseUrl: KOKORO_FASTAPI_URL,
    defaultModel: "kokoro",
    models: [{ value: "kokoro", label: "Kokoro-82M v1.0（极速轻量）" }],
    defaultVoice: "af_heart",
    voices: [
      { value: "af_heart", label: "Heart · 美式女声（默认）" },
      { value: "af_bella", label: "Bella · 活力女声" },
      { value: "am_michael", label: "Michael · 美式男声" },
      { value: "bf_emma", label: "Emma · 英式女声" },
      { value: "zf_xiaobei", label: "Xiaobei · 中文女声" },
      { value: "zf_xiaoni", label: "Xiaoni · 中文甜美" },
      { value: "jf_alpha", label: "Alpha · 日语女声" },
    ],
    keySource: "local",
    editableBaseUrl: true,
    supportsWordTimestamps: true,
    hint: "82M 参数极速 OpenAI 兼容本地服务（/v1/audio/speech），支持词级时间戳（returnTimestamps）。",
  },
  {
    value: "cosyvoice",
    label: "CosyVoice 2/3 (本地指令 / 方言 / 克隆)",
    baseUrl: COSYVOICE_TTS_URL,
    defaultModel: "cosyvoice3-0.5b",
    models: [
      { value: "cosyvoice3-0.5b", label: "CosyVoice 3 0.5B（方言 + 情绪指令 + 克隆）" },
      { value: "cosyvoice2-0.5b", label: "CosyVoice 2 0.5B（低延迟流式）" },
    ],
    defaultVoice: "中文女",
    voices: [
      { value: "中文女", label: "中文女声（默认）" },
      { value: "中文男", label: "中文男声" },
      { value: "粤语女", label: "粤语女声" },
      { value: "四川话女", label: "四川话女声" },
      { value: "英文女", label: "English Female" },
      { value: "zero_shot", label: "零样本参考克隆（voiceSamplePath）" },
    ],
    keySource: "local",
    editableBaseUrl: true,
    supportsVoiceClone: true,
    supportsEmotion: true,
    hint: "本地部署阿里 CosyVoice 2/3：支持中文方言（粤语/川渝/东北等）、自然语言情绪指令与零样本参考音色克隆。",
  },
  {
    value: "moss-tts-nano",
    label: "MOSS-TTS-Nano (100M 纯 CPU 多语克隆)",
    baseUrl: MOSS_TTS_NANO_URL,
    defaultModel: "moss-tts-nano-100m",
    models: [{ value: "moss-tts-nano-100m", label: "MOSS-TTS-Nano 100M（零 GPU 实时多语克隆）" }],
    defaultVoice: "default_multilingual",
    voices: [
      { value: "default_multilingual", label: "多语默认声线" },
      { value: "cpu_clone", label: "CPU 零样本克隆（voiceSamplePath）" },
    ],
    keySource: "local",
    editableBaseUrl: true,
    supportsVoiceClone: true,
    cpuOnly: true,
    hint: "100M 参数纯 CPU 实时多语种语音克隆引擎，无需独立显卡即可本地运行。",
  },
];

export const DEFAULT_TTS_PROVIDER: TTSProvider = "openai";

/** Get platform metadata (with fallback: unknown/legacy config falls back to openai) */
export function getTTSProviderMeta(provider?: string | null): TTSProviderMeta {
  return TTS_PROVIDERS.find((p) => p.value === provider) ?? TTS_PROVIDERS[0];
}

/** Minimal input shape required when resolving TTS config (avoids circular dependency with store types) */
interface TTSSettingLike {
  enabled?: boolean;
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  voice?: string;
  speed?: number;
  groupId?: string;
  voiceSamplePath?: string;
  voiceSampleText?: string;
  voiceDesign?: string;
  durationFactor?: number;
  targetDurationSec?: number;
  dialect?: string;
  emotion?: string;
  emotionAlpha?: number;
  instruction?: string;
  pronunciationMap?: Record<string, string>;
  pronunciationEntries?: readonly PronunciationEntry[];
  useDefaultPronunciationDict?: boolean;
  returnTimestamps?: boolean;
}
type ProvidersLike = Record<string, { apiKey?: string; baseUrl?: string } | undefined>;

/** Fully resolved TTS config used for actual requests / preview playback */
export interface ResolvedTTSConfig {
  provider: TTSProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  voice: string;
  speed?: number;
  groupId?: string;
  voiceSamplePath?: string;
  voiceSampleText?: string;
  voiceDesign?: string;
  durationFactor?: number;
  targetDurationSec?: number;
  dialect?: string;
  emotion?: string;
  emotionAlpha?: number;
  instruction?: string;
  pronunciationMap?: Record<string, string>;
  pronunciationEntries?: readonly PronunciationEntry[];
  useDefaultPronunciationDict?: boolean;
  returnTimestamps?: boolean;
}

/**
 * Resolves the "platform selection + reused AI platform key" into a complete TTS config
 * ready to send to the backend.
 * Atlas/fal keys are taken from the providers store; OpenAI-compatible/MiniMax use the TTS's own key;
 * local self-hosted TTS engines never forward paid API keys.
 */
export function resolveTTSConfig(tts: TTSSettingLike | undefined, providers: ProvidersLike, llm?: ProvidersLike[string]): ResolvedTTSConfig {
  const meta = getTTSProviderMeta(tts?.provider);
  // baseUrl: for editable platforms use the user-provided value (fall back to default if blank); otherwise force the platform default
  const baseUrl = meta.editableBaseUrl ? (tts?.baseUrl || meta.baseUrl) : meta.baseUrl;
  // apiKey: reuse the AI platform key or use the TTS-specific key; never forward stale paid keys to local engines
  const apiKey = meta.keySource === "openrouter"
    ? providers?.openrouter?.apiKey?.trim() || (isOpenRouter(llm?.baseUrl) ? llm?.apiKey?.trim() : "") || ""
    : meta.keySource === "local" ? "" : meta.keySource === "tts" ? (tts?.apiKey || "") : (providers?.[meta.keySource]?.apiKey || "");
  return {
    provider: meta.value,
    baseUrl,
    apiKey,
    model: tts?.model || meta.defaultModel,
    voice: tts?.voice || meta.defaultVoice,
    ...(tts?.speed != null && { speed: tts.speed }),
    ...(meta.value === "minimax" && tts?.groupId ? { groupId: tts.groupId } : {}),
    ...(tts?.voiceSamplePath ? { voiceSamplePath: tts.voiceSamplePath } : {}),
    ...(tts?.voiceSampleText ? { voiceSampleText: tts.voiceSampleText } : {}),
    ...(tts?.voiceDesign ? { voiceDesign: tts.voiceDesign } : {}),
    ...(tts?.durationFactor != null ? { durationFactor: tts.durationFactor } : {}),
    ...(tts?.targetDurationSec != null ? { targetDurationSec: tts.targetDurationSec } : {}),
    ...(tts?.dialect ? { dialect: tts.dialect } : {}),
    ...(tts?.emotion ? { emotion: tts.emotion } : {}),
    ...(tts?.emotionAlpha != null ? { emotionAlpha: tts.emotionAlpha } : {}),
    ...(tts?.instruction ? { instruction: tts.instruction } : {}),
    ...(tts?.pronunciationMap ? { pronunciationMap: tts.pronunciationMap } : {}),
    ...(tts?.pronunciationEntries ? { pronunciationEntries: tts.pronunciationEntries } : {}),
    ...(tts?.useDefaultPronunciationDict != null
      ? { useDefaultPronunciationDict: tts.useDefaultPronunciationDict }
      : {}),
    ...(tts?.returnTimestamps != null ? { returnTimestamps: tts.returnTimestamps } : {}),
  };
}

/** Whether paid/configured TTS is ready (switch enabled + resolved key/model/voice all present) */
export function isPaidTTSReady(tts: TTSSettingLike | undefined, providers: ProvidersLike, llm?: ProvidersLike[string]): boolean {
  if (!tts?.enabled) return false;
  const c = resolveTTSConfig(tts, providers, llm);
  return hasTTSConfig(c);
}

/** Local self-hosted TTS engines accept requests without paid API credentials; paid providers retain their key requirement. */
export function hasTTSConfig(config?: TTSSettingLike): boolean {
  if (!config?.baseUrl || !config.model) return false;
  if (config.provider === "kitten") {
    return config.baseUrl === KITTEN_TTS_URL && config.model === "kitten-tts-2-mini" && (config.voice === "fr" || config.voice === "de");
  }
  if (isLocalTTSProvider(config.provider)) {
    const hasVoiceOrDesign = Boolean(config.voice) || (config.provider === "qwen3-tts" && Boolean(config.voiceDesign));
    if (!hasVoiceOrDesign) return false;
    try {
      const parsed = new URL(config.baseUrl);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }
  if (!config.voice) return false;
  return Boolean(config.apiKey);
}
