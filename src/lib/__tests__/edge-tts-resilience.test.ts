import { describe, it, expect, vi, afterEach } from "vitest";
import {
  EDGE_TTS_VERSION_CANDIDATES,
  getEdgeVersionCandidates,
  buildEdgeHandshakeHeaders,
  isEdgeAuthRejectedError,
  resolveLocalTtsVoice,
  synthesizeViaLocalTts,
  generateSpeechFreeDetailed,
} from "@/lib/edge-tts";

afterEach(() => {
  delete process.env.EDGE_TTS_VERSION;
  delete process.env.CLIPFORGE_LOCAL_TTS_URL;
  delete process.env.LOCAL_TTS_URL;
  delete process.env.CLIPFORGE_LOCAL_TTS_API_KEY;
  delete process.env.CLIPFORGE_LOCAL_TTS_MODEL;
  delete process.env.CLIPFORGE_LOCAL_TTS_VOICE;
});

/** Build a binary WebSocket frame matching Edge's `Path:audio` framing (2-byte BE header length + header + audio). */
function makeEdgeAudioFrame(audioPayload: Buffer): ArrayBuffer {
  const header = Buffer.from("X-RequestId:abc\r\nContent-Type:audio/mpeg\r\nPath:audio\r\n", "utf-8");
  const len = Buffer.alloc(2);
  len.writeUInt16BE(header.length, 0);
  const full = Buffer.concat([len, header, audioPayload]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength);
}

describe("isEdgeAuthRejectedError (HTTP 403 detection)", () => {
  it("detects HTTP 403, Forbidden, Sec-MS-GEC, statusCode 403, and nested cause", () => {
    expect(isEdgeAuthRejectedError(new Error("Unexpected server response: 403"))).toBe(true);
    expect(isEdgeAuthRejectedError(new Error("HTTP 403 Forbidden"))).toBe(true);
    expect(isEdgeAuthRejectedError({ status: 403 })).toBe(true);
    expect(isEdgeAuthRejectedError({ statusCode: 403 })).toBe(true);
    expect(
      isEdgeAuthRejectedError(new Error("WebSocket failed", { cause: new Error("Unexpected server response: 403") }))
    ).toBe(true);
    expect(isEdgeAuthRejectedError("Edge TTS 连接失败（可能是网络或令牌版本过期）")).toBe(true);
  });

  it("does NOT falsely classify timeouts or unrelated network/5xx errors as 403", () => {
    expect(isEdgeAuthRejectedError(new Error("Edge TTS 超时"))).toBe(false);
    expect(isEdgeAuthRejectedError(new Error("connect ECONNREFUSED 127.0.0.1"))).toBe(false);
    expect(isEdgeAuthRejectedError(new Error("HTTP 503 Service Unavailable"))).toBe(false);
    expect(isEdgeAuthRejectedError(new Error("HTTP 429 Too Many Requests"))).toBe(false);
    expect(isEdgeAuthRejectedError(null)).toBe(false);
  });
});

describe("EDGE_TTS_VERSION_CANDIDATES & buildEdgeHandshakeHeaders", () => {
  it("contains Edge Chromium 143/144/145/146 with matching User-Agent strings", () => {
    expect(EDGE_TTS_VERSION_CANDIDATES.map((c) => c.major)).toEqual(["143", "144", "145", "146"]);
    for (const c of EDGE_TTS_VERSION_CANDIDATES) {
      expect(c.gecVersion).toContain(`1-${c.major}.`);
      expect(c.userAgent).toContain(`Chrome/${c.major}.0.0.0`);
      expect(c.userAgent).toContain(`Edg/${c.major}.0.0.0`);
    }
  });

  it("honors process.env.EDGE_TTS_VERSION first, then rotates through remaining built-in versions", () => {
    process.env.EDGE_TTS_VERSION = "1-147.0.4000.12";
    const list = getEdgeVersionCandidates();
    expect(list[0].gecVersion).toBe("1-147.0.4000.12");
    expect(list[0].major).toBe("147");
    expect(list[0].userAgent).toContain("Edg/147.0.0.0");
    expect(list.slice(1).map((c) => c.major)).toEqual(["143", "144", "145", "146"]);

    // Deduplicates when env matches an existing candidate
    process.env.EDGE_TTS_VERSION = EDGE_TTS_VERSION_CANDIDATES[2].gecVersion;
    const deduped = getEdgeVersionCandidates();
    expect(deduped).toHaveLength(4);
    expect(deduped[0].major).toBe("145");
    expect(new Set(deduped.map((c) => c.gecVersion)).size).toBe(4);
  });

  it("buildEdgeHandshakeHeaders emits matching UA, Origin, and muid cookie", () => {
    const headers = buildEdgeHandshakeHeaders("1-145.0.3800.70", "AABBCCDD");
    expect(headers["User-Agent"]).toContain("Chrome/145.0.0.0");
    expect(headers["User-Agent"]).toContain("Edg/145.0.0.0");
    expect(headers.Origin).toBe("chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold");
    expect(headers.Cookie).toBe("muid=AABBCCDD;");
  });
});

describe("Edge TTS 403 version rotation", () => {
  it("rotates across Edge versions on HTTP 403 and succeeds on a newer candidate", async () => {
    const attemptedUrls: string[] = [];
    const attemptedUAs: string[] = [];

    class RotatingFakeWebSocket {
      binaryType = "arraybuffer";
      onopen: (() => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;

      constructor(url: string, opts?: { headers?: Record<string, string> }) {
        attemptedUrls.push(url);
        attemptedUAs.push(opts?.headers?.["User-Agent"] ?? "");
        const attemptNum = attemptedUrls.length;
        queueMicrotask(() => {
          if (attemptNum <= 2) {
            // Simulate 403 rejection on Edge 143 and 144
            this.onerror?.({
              message: "Unexpected server response: 403",
            } as unknown as Event);
            return;
          }
          // Succeed on Edge 145
          this.onopen?.();
        });
      }

      send(msg: string) {
        if (msg.includes("Path:ssml")) {
          queueMicrotask(() => {
            this.onmessage?.({
              data: `Path:audio.metadata\r\n\r\n${JSON.stringify({
                Metadata: [
                  { Type: "WordBoundary", Data: { Offset: 0, Duration: 5_000_000, text: { Text: "测试" } } },
                ],
              })}`,
            } as MessageEvent);
            this.onmessage?.({
              data: makeEdgeAudioFrame(Buffer.from("FAKE-MP3-145")),
            } as MessageEvent);
            this.onmessage?.({
              data: "Path:turn.end\r\n\r\n",
            } as MessageEvent);
          });
        }
      }

      close() {
        // noop
      }
    }

    const res = await generateSpeechFreeDetailed("测试轮换版本", {
      webSocketImpl: RotatingFakeWebSocket as unknown as typeof WebSocket,
      skipCache: true,
    });

    expect(res.audio.toString("utf-8")).toBe("FAKE-MP3-145");
    expect(res.words).toEqual([{ text: "测试", startSec: 0, endSec: 0.5 }]);
    expect(attemptedUrls).toHaveLength(3);
    expect(attemptedUrls[0]).toContain("Sec-MS-GEC-Version=1-143.");
    expect(attemptedUrls[1]).toContain("Sec-MS-GEC-Version=1-144.");
    expect(attemptedUrls[2]).toContain("Sec-MS-GEC-Version=1-145.");
    expect(attemptedUAs[0]).toContain("Edg/143.0.0.0");
    expect(attemptedUAs[1]).toContain("Edg/144.0.0.0");
    expect(attemptedUAs[2]).toContain("Edg/145.0.0.0");
  });

  it("throws a crisp actionable error when all versions return 403 and no local TTS is configured", async () => {
    class Always403WebSocket {
      binaryType = "arraybuffer";
      onerror: ((ev: Event) => void) | null = null;
      constructor() {
        queueMicrotask(() => {
          this.onerror?.({ error: new Error("Unexpected server response: 403") } as unknown as Event);
        });
      }
      send() {}
      close() {}
    }

    await expect(
      generateSpeechFreeDetailed("你好", {
        webSocketImpl: Always403WebSocket as unknown as typeof WebSocket,
        skipCache: true,
      })
    ).rejects.toThrow(/HTTP 403.*EDGE_TTS_VERSION.*CLIPFORGE_LOCAL_TTS_URL/);
  });
});

describe("Local / OpenAI-compatible TTS fallback (ZH/EN/FR/DE/JA/ES)", () => {
  it("maps Edge voices across ZH/EN/FR/DE/JA/ES cleanly", () => {
    expect(resolveLocalTtsVoice("zh-CN-XiaoxiaoNeural")).toEqual({ voice: "zf_xiaoxiao", language: "zh" });
    expect(resolveLocalTtsVoice("zh-CN-YunxiNeural")).toEqual({ voice: "zm_yunxi", language: "zh" });
    expect(resolveLocalTtsVoice("en-US-AriaNeural")).toEqual({ voice: "af_heart", language: "en" });
    expect(resolveLocalTtsVoice("fr-FR-DeniseNeural")).toEqual({ voice: "ff_siwis", language: "fr" });
    expect(resolveLocalTtsVoice("de-DE-KatjaNeural")).toEqual({ voice: "de", language: "de" });
    expect(resolveLocalTtsVoice("ja-JP-NanamiNeural")).toEqual({ voice: "jf_alpha", language: "ja" });
    expect(resolveLocalTtsVoice("es-ES-ElviraNeural")).toEqual({ voice: "ef_dora", language: "es" });
    // Custom non-Edge voices pass through verbatim
    expect(resolveLocalTtsVoice("nova")).toEqual({ voice: "nova", language: "en" });
  });

  it("synthesizeViaLocalTts normalizes endpoint, strips [pause], converts rate, and returns audio bytes", async () => {
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    let capturedAuth: string | null = null;

    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedAuth = new Headers(init?.headers).get("authorization");
      return new Response(Buffer.from("LOCAL-KOKORO-MP3"), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      });
    });

    const out = await synthesizeViaLocalTts("Bonjour [pause] le monde!", {
      baseUrl: "http://127.0.0.1:8880",
      voice: "fr-FR-DeniseNeural",
      rate: "+20%",
      apiKey: "local-secret",
      fetchImpl: fakeFetch,
    });

    expect(capturedUrl).toBe("http://127.0.0.1:8880/v1/audio/speech");
    expect(capturedAuth).toBe("Bearer local-secret");
    expect(capturedBody).toMatchObject({
      model: "tts-1",
      input: "Bonjour le monde!",
      voice: "ff_siwis",
      language: "fr",
      response_format: "mp3",
      speed: 1.2,
    });
    expect(out.audio.toString("utf-8")).toBe("LOCAL-KOKORO-MP3");
    expect(out.language).toBe("fr");
  });

  it("automatically falls back to CLIPFORGE_LOCAL_TTS_URL when all Edge versions fail with 403", async () => {
    process.env.CLIPFORGE_LOCAL_TTS_URL = "http://127.0.0.1:8880/v1";
    let wsAttempts = 0;

    class Always403WebSocket {
      binaryType = "arraybuffer";
      onerror: ((ev: Event) => void) | null = null;
      constructor() {
        wsAttempts++;
        queueMicrotask(() => {
          this.onerror?.({ message: "Unexpected server response: 403" } as unknown as Event);
        });
      }
      send() {}
      close() {}
    }

    const fakeFetch: typeof fetch = vi.fn(async () =>
      new Response(Buffer.from("FALLBACK-MP3-BYTES"), { status: 200 })
    );

    const res = await generateSpeechFreeDetailed("Hello world", {
      voice: "en-US-AriaNeural",
      webSocketImpl: Always403WebSocket as unknown as typeof WebSocket,
      fetchImpl: fakeFetch,
      skipCache: true,
    });

    expect(wsAttempts).toBe(EDGE_TTS_VERSION_CANDIDATES.length);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(res.audio.toString("utf-8")).toBe("FALLBACK-MP3-BYTES");
    expect(res.words).toEqual([]);
  });
});
