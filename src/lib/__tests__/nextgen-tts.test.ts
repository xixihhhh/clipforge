// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COSYVOICE_TTS_URL,
  INDEX_TTS_URL,
  KITTEN_TTS_URL,
  KOKORO_FASTAPI_URL,
  MOSS_TTS_NANO_URL,
  QWEN3_TTS_URL,
  TTS_PROVIDERS,
  getTTSProviderMeta,
  hasTTSConfig,
  isLocalTTSProvider,
  isPaidTTSReady,
  resolveTTSConfig,
} from "@/lib/tts-presets";
import {
  generateSpeech,
  generateSpeechWithMetadata,
  resetTTSBreakers,
  resolveIndexTTSDurationFactor,
  type TTSConfig,
} from "@/lib/tts";

vi.mock("@/lib/tts-cache", () => ({
  ttsCacheKey: (parts: Record<string, unknown>) => JSON.stringify(parts),
  readTtsCache: async () => null,
  writeTtsCache: async () => {},
  readTtsWords: async () => null,
  writeTtsWords: async () => {},
}));

const tmpDir = mkdtempSync(join(tmpdir(), "clipforge-tts-sample-"));
const sampleWavPath = join(tmpDir, "brand_voice.wav");
writeFileSync(sampleWavPath, Buffer.from("RIFF-FAKE-VOICE-SAMPLE"));

beforeEach(() => {
  resetTTSBreakers();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("Next-gen local/self-hosted TTS presets & config resolution", () => {
  it("registers all 5 next-gen self-hosted providers while preserving legacy providers", () => {
    const ids = TTS_PROVIDERS.map((p) => p.value);
    for (const id of [
      "openai",
      "atlas",
      "minimax",
      "falai",
      "kitten",
      "index-tts-2.5",
      "qwen3-tts",
      "kokoro-fastapi",
      "cosyvoice",
      "moss-tts-nano",
    ]) {
      expect(ids).toContain(id);
    }
    expect(isLocalTTSProvider("index-tts-2.5")).toBe(true);
    expect(isLocalTTSProvider("qwen3-tts")).toBe(true);
    expect(isLocalTTSProvider("kokoro-fastapi")).toBe(true);
    expect(isLocalTTSProvider("cosyvoice")).toBe(true);
    expect(isLocalTTSProvider("moss-tts-nano")).toBe(true);
    expect(isLocalTTSProvider("openai")).toBe(false);
    expect(getTTSProviderMeta("moss-tts-nano").cpuOnly).toBe(true);
  });

  it("never forwards stale paid keys to local self-hosted TTS engines and passes hasTTSConfig without apiKey", () => {
    const providers = { "atlas-cloud": { apiKey: "sk-atlas-secret" } };
    for (const [provider, expectedUrl] of [
      ["index-tts-2.5", INDEX_TTS_URL],
      ["qwen3-tts", QWEN3_TTS_URL],
      ["kokoro-fastapi", KOKORO_FASTAPI_URL],
      ["cosyvoice", COSYVOICE_TTS_URL],
      ["moss-tts-nano", MOSS_TTS_NANO_URL],
    ] as const) {
      const setting = {
        enabled: true,
        provider,
        apiKey: "old-paid-key-must-not-leak",
        baseUrl: "",
        model: "",
        voice: "",
      };
      const resolved = resolveTTSConfig(setting, providers);
      expect(resolved.baseUrl).toBe(expectedUrl);
      expect(resolved.apiKey).toBe("");
      expect(hasTTSConfig(resolved)).toBe(true);
      expect(isPaidTTSReady(setting, providers)).toBe(true);
    }

    // Legacy gating remains untouched
    expect(
      hasTTSConfig({
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        model: "tts-1",
        voice: "alloy",
      })
    ).toBe(false);
    expect(
      hasTTSConfig({
        provider: "kitten",
        baseUrl: KITTEN_TTS_URL,
        apiKey: "",
        model: "kitten-tts-2-mini",
        voice: "fr",
      })
    ).toBe(true);
    expect(
      hasTTSConfig({
        provider: "kitten",
        baseUrl: KITTEN_TTS_URL,
        apiKey: "",
        model: "kitten-tts-2-mini",
        voice: "zh",
      })
    ).toBe(false);
  });
});

describe("Next-gen TTS synthesis adapters (mocked fetch)", () => {
  it("IndexTTS-2.5: sends zero-shot voice sample, inline Pinyin/CMU overrides, durationFactor, and emotion", async () => {
    const fetchMock = vi.fn(async (...args: [string, RequestInit?]) => {
      void args;
      return new Response(Buffer.from("INDEXTTS-MP3-BYTES"), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const cfg: TTSConfig = {
      provider: "index-tts-2.5",
      baseUrl: INDEX_TTS_URL,
      apiKey: "",
      model: "index-tts-2.5",
      voice: "brand_clone",
      voiceSamplePath: sampleWavPath,
      durationFactor: 0.92,
      emotion: "excited",
      emotionAlpha: 0.75,
      useDefaultPronunciationDict: true,
      pronunciationMap: { "玻色因": "bo1 se4 yin1" },
    };

    const result = await generateSpeechWithMetadata(
      "这款Skinceuticals精华富含玻色因",
      cfg
    );

    expect(result.audio).toEqual(Buffer.from("INDEXTTS-MP3-BYTES"));
    expect(result.effectiveText).toBe("这款{S K IH1 N S UW1 T IH0 K AH0 L Z}精华富含[bo1 se4 yin1]");
    expect(result.appliedPronunciations?.map((p) => p.term)).toEqual(["Skinceuticals", "玻色因"]);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${INDEX_TTS_URL}/v1/tts`);
    expect(init?.redirect).toBe("error");
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: "index-tts-2.5",
      text: "这款{S K IH1 N S UW1 T IH0 K AH0 L Z}精华富含[bo1 se4 yin1]",
      duration_factor: 0.92,
      spk_audio_prompt: sampleWavPath,
      speaker_audio_base64: Buffer.from("RIFF-FAKE-VOICE-SAMPLE").toString("base64"),
      emo_text: "excited",
      emo_alpha: 0.75,
      pronunciation_map: { "玻色因": "bo1 se4 yin1" },
    });

    // Helper also computes clamped factor from targetDurationSec
    const derived = resolveIndexTTSDurationFactor("这是一款高浓缩抗老精华液", undefined, 4.5);
    expect(derived).toBeGreaterThanOrEqual(0.6);
    expect(derived).toBeLessThanOrEqual(1.6);
  });

  it("Qwen3-TTS: supports natural-language voiceDesign without audio sample AND reference voice cloning", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      new Response(
        JSON.stringify({ audio_base64: Buffer.from("QWEN3-MP3").toString("base64") }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const designBuf = await generateSpeech("Welcome to our spring skincare launch.", {
      provider: "qwen3-tts",
      baseUrl: QWEN3_TTS_URL,
      apiKey: "",
      model: "qwen3-tts-1.7b-voicedesign",
      voice: "custom_design",
      voiceDesign: "Warm, trustworthy 28-year-old female beauty founder with crisp studio diction",
      language: "en",
    });
    expect(designBuf).toEqual(Buffer.from("QWEN3-MP3"));

    const [designUrl, designInit] = fetchMock.mock.calls[0];
    expect(designUrl).toBe(`${QWEN3_TTS_URL}/v1/audio/speech`);
    expect(JSON.parse(String(designInit?.body))).toMatchObject({
      mode: "voice_design",
      voice_design: "Warm, trustworthy 28-year-old female beauty founder with crisp studio diction",
      language: "en",
    });

    // Reference voice cloning mode
    await generateSpeech("限时直降两百元", {
      provider: "qwen3-tts",
      baseUrl: QWEN3_TTS_URL,
      apiKey: "",
      model: "qwen3-tts-1.7b-customvoice",
      voice: "brand_clone",
      voiceSamplePath: sampleWavPath,
      voiceSampleText: "大家好，欢迎来到品牌直播间",
    });
    const cloneBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(cloneBody).toMatchObject({
      mode: "voice_clone",
      ref_audio: sampleWavPath,
      ref_audio_base64: Buffer.from("RIFF-FAKE-VOICE-SAMPLE").toString("base64"),
      ref_text: "大家好，欢迎来到品牌直播间",
    });
  });

  it("Kokoro-FastAPI: supports OpenAI-compatible /v1/audio/speech AND /dev/captioned_speech word timestamps", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/dev/captioned_speech")) {
        return new Response(
          JSON.stringify({
            audio: Buffer.from("KOKORO-CAPTIONED-MP3").toString("base64"),
            timestamps: [
              { word: "Skin-soo-tih-kuls", start_time: 0.0, end_time: 0.55 },
              { word: "serum", start_time: 0.58, end_time: 0.95 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(Buffer.from("KOKORO-FAST-MP3"), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    // Fast path
    const plain = await generateSpeech("Crisp espresso pour", {
      provider: "kokoro-fastapi",
      baseUrl: KOKORO_FASTAPI_URL,
      apiKey: "",
      model: "kokoro",
      voice: "af_heart",
      speed: 1.1,
    });
    expect(plain).toEqual(Buffer.from("KOKORO-FAST-MP3"));
    expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:8880/v1/audio/speech");

    // Captioned word-timestamp path with plain pronunciation dictionary
    const captioned = await generateSpeechWithMetadata("Skinceuticals serum", {
      provider: "kokoro-fastapi",
      baseUrl: KOKORO_FASTAPI_URL,
      apiKey: "",
      model: "kokoro",
      voice: "af_bella",
      returnTimestamps: true,
      useDefaultPronunciationDict: true,
    });
    expect(captioned.audio).toEqual(Buffer.from("KOKORO-CAPTIONED-MP3"));
    expect(captioned.effectiveText).toBe("Skin-soo-tih-kuls serum");
    expect(captioned.timestamps).toEqual([
      { word: "Skin-soo-tih-kuls", startSec: 0.0, endSec: 0.55 },
      { word: "serum", startSec: 0.58, endSec: 0.95 },
    ]);
    expect(fetchMock.mock.calls[1][0]).toBe("http://127.0.0.1:8880/dev/captioned_speech");
  });

  it("CosyVoice 2/3: sends dialect + emotion instruction and zero-shot voice sample", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      new Response(Buffer.from("COSYVOICE-MP3"), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const buf = await generateSpeech("这支面霜补水超绝", {
      provider: "cosyvoice",
      baseUrl: COSYVOICE_TTS_URL,
      apiKey: "",
      model: "cosyvoice3-0.5b",
      voice: "粤语女",
      dialect: "粤语",
      emotion: "热情种草",
      voiceSamplePath: sampleWavPath,
    });
    expect(buf).toEqual(Buffer.from("COSYVOICE-MP3"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${COSYVOICE_TTS_URL}/v1/tts`);
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: "cosyvoice3-0.5b",
      mode: "instruct2",
      dialect: "粤语",
      instruct_text: "请用粤语表达，语气情绪：热情种草",
      prompt_audio: sampleWavPath,
    });
  });

  it("MOSS-TTS-Nano: targets CPU-only real-time multilingual cloning endpoint", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      new Response(Buffer.from("MOSS-NANO-MP3"), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const buf = await generateSpeech("Lightweight CPU voice cloning.", {
      provider: "moss-tts-nano",
      baseUrl: MOSS_TTS_NANO_URL,
      apiKey: "",
      model: "moss-tts-nano-100m",
      voice: "cpu_clone",
      voiceSamplePath: sampleWavPath,
      language: "en",
    });
    expect(buf).toEqual(Buffer.from("MOSS-NANO-MP3"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${MOSS_TTS_NANO_URL}/v1/tts`);
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: "moss-tts-nano-100m",
      device: "cpu",
      language: "en",
      prompt_audio: sampleWavPath,
      prompt_audio_base64: Buffer.from("RIFF-FAKE-VOICE-SAMPLE").toString("base64"),
    });
  });

  it("enforces SSRF host guard on local TTS endpoints without retrying", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      generateSpeech("test", {
        provider: "index-tts-2.5",
        baseUrl: "http://169.254.169.254/latest",
        apiKey: "",
        model: "index-tts-2.5",
        voice: "brand_clone",
      })
    ).rejects.toThrow(/禁止/);

    await expect(
      generateSpeech("test", {
        provider: "kokoro-fastapi",
        baseUrl: "https://evil.example.com/v1",
        apiKey: "",
        model: "kokoro",
        voice: "af_heart",
      })
    ).rejects.toThrow(/拒绝公网主机/);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
