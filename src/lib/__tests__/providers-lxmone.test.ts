// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as probe } from "@/app/api/ai/test-provider/route";
import { createProvider, LxmoneProvider } from "@/lib/providers";
import { LXMONE_BASE_URL } from "@/lib/providers/lxmone";
import { ProviderError } from "@/lib/providers/base";
import {
  isProviderReady,
  migrateSettings,
  useSettingsStore,
  type SettingsState,
} from "@/lib/stores/settings-store";

vi.mock("@/lib/media-validate", () => ({ validateOrDelete: async () => true }));
vi.mock("dns/promises", () => ({
  lookup: async (host: string) => [
    { address: ["lxmone.xyz", "cdn.example"].includes(host) ? "93.184.216.34" : "127.0.0.1" },
  ],
}));

const SECRET_KEY = "sk-lxmone-mock-secret";
const DATA_PNG = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`;

const fetchMock = vi.fn<typeof fetch>();
let dataDir: string;

function makeProvider(baseUrl = "https://evil.example.test/should-be-ignored") {
  return new LxmoneProvider({
    name: "lxmone",
    apiKey: SECRET_KEY,
    baseUrl,
  });
}

function recordedCalls() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    method: init?.method ?? "GET",
    headers: new Headers(init?.headers),
    body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    redirect: init?.redirect,
    cache: init?.cache,
    signal: init?.signal,
  }));
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "cf-lxmone-"));
  vi.stubEnv("APP_DATA_DIR", dataDir);
  vi.stubGlobal("fetch", fetchMock.mockReset());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("lxmone.xyz opt-in registration, host pinning, and probe", () => {
  it("ships disabled by default, migrates existing settings disabled, and pins host to https://lxmone.xyz/v1", () => {
    const provider = createProvider({
      name: "lxmone",
      apiKey: SECRET_KEY,
      baseUrl: "https://attacker.example/v1",
    });
    expect(provider).toBeInstanceOf(LxmoneProvider);
    expect(provider.name).toBe("lxmone");
    expect(provider.displayName).toBe("lxmone.xyz");
    expect((provider as unknown as { config: { baseUrl: string } }).config.baseUrl).toBe(
      LXMONE_BASE_URL
    );

    expect(useSettingsStore.getState().providers.lxmone).toEqual({ enabled: false, apiKey: "" });
    expect(migrateSettings({ providers: {} } as SettingsState).providers.lxmone).toEqual({
      enabled: false,
      apiKey: "",
    });
    expect(isProviderReady("lxmone", { enabled: false, apiKey: SECRET_KEY })).toBe(false);
    expect(isProviderReady("lxmone", { enabled: true, apiKey: "" })).toBe(false);
    expect(isProviderReady("lxmone", { enabled: true, apiKey: SECRET_KEY })).toBe(true);
  });

  it.each([
    [401, "invalid"],
    [403, "invalid"],
    [200, "ok"],
  ] as const)(
    "test-provider probes fixed https://lxmone.xyz/v1/models with redirect:error and cache:no-store (HTTP %s)",
    async (status, expectedStatus) => {
      fetchMock.mockResolvedValueOnce(
        Response.json({ error: { message: `bad ${SECRET_KEY}` } }, { status })
      );
      const req = new NextRequest("http://localhost/api/ai/test-provider", {
        method: "POST",
        body: JSON.stringify({
          name: "lxmone",
          apiKey: SECRET_KEY,
          baseUrl: "https://evil.example.test/v1",
        }),
      });
      const res = await probe(req);
      const data = await res.json();
      expect(data.status).toBe(expectedStatus);
      expect(JSON.stringify(data)).not.toContain(SECRET_KEY);

      const calls = recordedCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        url: `${LXMONE_BASE_URL}/models`,
        method: "GET",
        redirect: "error",
        cache: "no-store",
      });
      expect(calls[0].headers.get("authorization")).toBe(`Bearer ${SECRET_KEY}`);
    }
  );
});

describe("lxmone.xyz image generation and reference editing", () => {
  it("submits text-to-image to /v1/images/generations with Idempotency-Key and filters non-https URLs", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: "img-1",
        data: [
          { url: "http://insecure.example/bad.png" },
          { url: "https://cdn.example/good.png" },
        ],
      })
    );
    const p = makeProvider();
    const res = await p.generateImage({
      modelId: "nano-banana-3",
      mode: "text-to-image",
      prompt: "ceramic mug on linen tablecloth",
      width: 1080,
      height: 1920,
      count: 1,
    });

    expect(res).toMatchObject({
      taskId: "img-1",
      modelId: "nano-banana-3",
      imageUrls: ["https://cdn.example/good.png"],
    });
    const calls = recordedCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `${LXMONE_BASE_URL}/images/generations`,
      method: "POST",
      redirect: "error",
      body: {
        model: "nano-banana-3",
        prompt: "ceramic mug on linen tablecloth",
        size: "1080x1920",
        n: 1,
        response_format: "url",
      },
    });
    expect(calls[0].headers.get("authorization")).toBe(`Bearer ${SECRET_KEY}`);
    expect(calls[0].headers.get("idempotency-key")).toBeTruthy();
  });

  it("routes seedream-5.5 reference edits to /v1/images/edits preserving image order", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: "img-edit-1",
        data: [{ url: "https://cdn.example/edited.png" }],
      })
    );
    const p = makeProvider();
    const res = await p.generateImage({
      modelId: "seedream-5.5",
      mode: "image-to-image",
      prompt: "keep the bottle unchanged, warm kitchen counter lighting",
      width: 1024,
      height: 1024,
      referenceImageUrls: [DATA_PNG, "https://cdn.example/ref-2.png"],
    });

    expect(res.imageUrls).toEqual(["https://cdn.example/edited.png"]);
    const calls = recordedCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `${LXMONE_BASE_URL}/images/edits`,
      method: "POST",
      redirect: "error",
      body: {
        model: "seedream-5.5",
        size: "1024x1024",
        n: 1,
        response_format: "url",
        images: [DATA_PNG, "https://cdn.example/ref-2.png"],
      },
    });
    expect(calls[0].headers.get("idempotency-key")).toBeTruthy();
  });

  it("rejects unsupported image combinations locally before any billable request", async () => {
    const p = makeProvider();
    await expect(
      p.generateImage({
        modelId: "nano-banana-3",
        mode: "image-to-image",
        prompt: "edit",
        referenceImageUrl: "https://cdn.example/a.png",
      })
    ).rejects.toThrow(ProviderError);
    await expect(
      p.generateImage({
        modelId: "seedream-5.5",
        mode: "image-to-image",
        prompt: "edit without refs",
      })
    ).rejects.toThrow(ProviderError);
    await expect(
      p.generateImage({
        modelId: "seedream-5.5",
        mode: "text-to-image",
        prompt: "x",
        count: 2,
      })
    ).rejects.toThrow(/count/);
    await expect(
      p.generateImage({
        modelId: "seedream-5.5",
        mode: "text-to-image",
        prompt: "x",
        seed: 42,
      })
    ).rejects.toThrow(/seed/);
    await expect(
      p.generateImage({
        modelId: "unknown-img",
        mode: "text-to-image",
        prompt: "x",
      })
    ).rejects.toThrow(ProviderError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("lxmone.xyz video submit, poll backoff, terminal states, and download hardening", () => {
  it("submits seedance-2.6 with Idempotency-Key, redirect:error, and supports allowCustomPassthrough", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ id: "vid_123", status: "queued" }, { status: 202 })
    );
    const p = makeProvider();
    const res = await p.submitVideoTask({
      modelId: "seedance-2.6",
      mode: "video-to-video",
      prompt: "presenter demonstrates the mug",
      width: 720,
      height: 1280,
      duration: 8,
      referenceImageUrls: [DATA_PNG, "https://cdn.example/frame2.png"],
      referenceVideoUrls: ["https://cdn.example/motion.mp4"],
      referenceAudioUrls: ["https://cdn.example/voice.mp3"],
      audioEnabled: true,
      idempotencyKey: "order-abc-1",
      allowCustomPassthrough: true,
    });

    expect(res).toEqual({ taskId: "vid_123", modelId: "seedance-2.6" });
    const calls = recordedCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `${LXMONE_BASE_URL}/videos`,
      method: "POST",
      redirect: "error",
      body: {
        model: "seedance-2.6",
        prompt: "presenter demonstrates the mug",
        duration: 8,
        resolution: "720p",
        aspect_ratio: "9:16",
        reference_images: [DATA_PNG, "https://cdn.example/frame2.png"],
        reference_videos: ["https://cdn.example/motion.mp4"],
        reference_audios: ["https://cdn.example/voice.mp3"],
        generate_audio: true,
      },
    });
    expect(calls[0].headers.get("idempotency-key")).toBe("order-abc-1");
  });

  it("maps kling-4.5-preview 720p request down to 480p (never upscales) and enforces HTTPS-only frames", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ id: "vid_kling_1", status: "queued" }));
    const p = makeProvider();
    const res = await p.submitVideoTask({
      modelId: "kling-4.5-preview",
      mode: "image-to-video",
      prompt: "slow pan across desk",
      width: 720,
      height: 1280,
      duration: 10,
      firstFrameUrl: "https://cdn.example/first.png",
      lastFrameUrl: "https://cdn.example/last.png",
    });
    expect(res).toEqual({ taskId: "vid_kling_1", modelId: "kling-4.5-preview" });
    expect(recordedCalls()[0].body).toEqual({
      model: "kling-4.5-preview",
      prompt: "slow pan across desk",
      duration: 10,
      resolution: "480p",
      aspect_ratio: "9:16",
      reference_images: ["https://cdn.example/first.png", "https://cdn.example/last.png"],
    });
  });

  it("submits minimax-h3-15s with seconds field and no generate_audio key", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ task_id: "vid_h3_1", status: "queued" }));
    const p = makeProvider();
    const res = await p.submitVideoTask({
      modelId: "minimax-h3-15s",
      mode: "text-to-video",
      prompt: "sunlit coffee pour",
      width: 720,
      height: 1280,
      duration: 12,
      audioEnabled: true,
    });
    expect(res).toEqual({ taskId: "vid_h3_1", modelId: "minimax-h3-15s" });
    const body = recordedCalls()[0].body;
    expect(body).toEqual({
      model: "minimax-h3-15s",
      prompt: "sunlit coffee pour",
      seconds: 12,
      resolution: "720p",
      aspect_ratio: "9:16",
    });
    expect("generate_audio" in body).toBe(false);
  });

  it.each([429, 500, 503, "timeout"] as const)(
    "never auto-retries a billable POST on %s and redacts API key from errors",
    async (failure) => {
      fetchMock.mockImplementation(async () => {
        if (failure === "timeout") throw new DOMException(SECRET_KEY, "AbortError");
        return new Response(`upstream error ${SECRET_KEY}`, { status: failure });
      });
      const p = makeProvider();
      await expect(
        p.generateImage({ modelId: "seedream-5.5", mode: "text-to-image", prompt: "cup" })
      ).rejects.toThrow(new RegExp(`^((?!${SECRET_KEY}).)*$`));
      await expect(
        p.submitVideoTask({ modelId: "seedance-2.6", mode: "text-to-video", prompt: "cup", duration: 5 })
      ).rejects.toThrow(new RegExp(`^((?!${SECRET_KEY}).)*$`));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  );

  it("rejects unsupported video parameter combinations locally with zero network calls", async () => {
    const p = makeProvider();
    // Base64 rejected on HTTPS-only models
    await expect(
      p.submitVideoTask({
        modelId: "kling-4.5-preview",
        mode: "image-to-video",
        prompt: "x",
        duration: 10,
        firstFrameUrl: DATA_PNG,
      })
    ).rejects.toThrow(/Base64/);
    await expect(
      p.submitVideoTask({
        modelId: "wan3.0-fixed",
        mode: "image-to-video",
        prompt: "x",
        duration: 5,
        firstFrameUrl: DATA_PNG,
      })
    ).rejects.toThrow(/Base64/);
    // Duration below minimum on kling-4.5-preview
    await expect(
      p.submitVideoTask({
        modelId: "kling-4.5-preview",
        mode: "text-to-video",
        prompt: "x",
        duration: 5,
      })
    ).rejects.toThrow(/10–45/);
    // Reference video/audio rejected on kling-4.5-preview
    await expect(
      p.submitVideoTask({
        modelId: "kling-4.5-preview",
        mode: "video-to-video",
        prompt: "x",
        duration: 10,
        referenceVideoUrls: ["https://cdn.example/v.mp4"],
      })
    ).rejects.toThrow(/参考视频/);
    // 1:1 ratio and audio-off rejected on minimax-h3-15s
    await expect(
      p.submitVideoTask({
        modelId: "minimax-h3-15s",
        mode: "text-to-video",
        prompt: "x",
        width: 1024,
        height: 1024,
        duration: 10,
      })
    ).rejects.toThrow(/1:1/);
    await expect(
      p.submitVideoTask({
        modelId: "minimax-h3-15s",
        mode: "text-to-video",
        prompt: "x",
        duration: 10,
        audioEnabled: false,
      })
    ).rejects.toThrow(/关闭音频/);
    // audio-on rejected on seedance-2.6-flash
    await expect(
      p.submitVideoTask({
        modelId: "seedance-2.6-flash",
        mode: "text-to-video",
        prompt: "x",
        duration: 5,
        audioEnabled: true,
      })
    ).rejects.toThrow(/音频/);
    // Mixed frames + referenceImageUrls rejected
    await expect(
      p.submitVideoTask({
        modelId: "seedance-2.6",
        mode: "image-to-video",
        prompt: "x",
        duration: 5,
        firstFrameUrl: "https://cdn.example/a.png",
        referenceImageUrls: ["https://cdn.example/b.png"],
      })
    ).rejects.toThrow(/混用/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("backs off on HTTP 429 (Retry-After) and HTTP 409 during waitForTask without resubmitting", async () => {
    const p = makeProvider();
    const sleepSpy = vi
      .spyOn(p as unknown as { sleep: (ms: number) => Promise<void> }, "sleep")
      .mockResolvedValue(undefined);

    fetchMock
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "7" } }))
      .mockResolvedValueOnce(new Response("", { status: 409 }))
      .mockResolvedValueOnce(Response.json({ id: "job-7", status: "processing", progress: 60 }))
      .mockResolvedValueOnce(
        Response.json({
          id: "job-7",
          status: "completed",
          url: "http://insecure.example/ignore.mp4",
          metadata: { direct_url: "https://cdn.example/final.mp4" },
        })
      );

    const status = await p.waitForTask("job-7", { interval: 1000, maxAttempts: 10 });
    expect(status.status).toBe("completed");
    expect(status.result && "videoUrls" in status.result ? status.result.videoUrls : []).toEqual([
      "https://cdn.example/final.mp4",
    ]);
    expect(sleepSpy).toHaveBeenNthCalledWith(1, 7000);
    expect(sleepSpy).toHaveBeenNthCalledWith(2, 1000);
    expect(sleepSpy).toHaveBeenNthCalledWith(3, 1000);
    const calls = recordedCalls();
    expect(calls).toHaveLength(4);
    expect(calls.every((c) => c.method === "GET" && c.redirect === "error")).toBe(true);
  });

  it.each(["failed", "unverified", "cancelled", "canceled", "expired", "rejected"] as const)(
    "maps terminal %s status cleanly to failed without resubmitting or promising refunds",
    async (terminalStatus) => {
      const p = makeProvider();
      fetchMock.mockResolvedValueOnce(
        Response.json({
          id: "job-term",
          status: terminalStatus,
          error: { message: "upstream stopped" },
        })
      );
      const st = await p.getTaskStatus("job-term");
      expect(st.status).toBe("failed");
      expect(st.error).toBeTruthy();
      expect(st.error).not.toMatch(/已退回|refund/i);

      fetchMock.mockResolvedValueOnce(
        Response.json({ id: "job-term", status: terminalStatus })
      );
      await expect(p.waitForTask("job-term", { interval: 10, maxAttempts: 3 })).rejects.toMatchObject({
        code: "TASK_FAILED",
        taskId: "job-term",
      });
      expect(recordedCalls().every((c) => c.method === "GET")).toBe(true);
    }
  );

  it("handles /v1/videos/{id}/content fallback with redirect:manual and strips Authorization on third-party CDN hop", async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          id: "job-dl",
          status: "completed",
          url: `${LXMONE_BASE_URL}/videos/job-dl/content`,
        })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example/signed/output.mp4?sig=abc" },
        })
      )
      .mockResolvedValueOnce(new Response("MP4-BYTES"));

    const p = makeProvider();
    const state = await p.getTaskStatus("job-dl");
    expect(state.status).toBe("completed");
    const videoUrl = state.result && "videoUrls" in state.result ? state.result.videoUrls[0] : "";
    expect(videoUrl).toMatch(/^\/api\/files\/provider-videos\/[a-f0-9]{64}\.mp4$/);

    const calls = recordedCalls();
    expect(calls).toHaveLength(3);
    // 1. Poll GET /v1/videos/job-dl with auth + redirect: error
    expect(calls[0]).toMatchObject({
      url: `${LXMONE_BASE_URL}/videos/job-dl`,
      redirect: "error",
    });
    expect(calls[0].headers.get("authorization")).toBe(`Bearer ${SECRET_KEY}`);
    // 2. Content probe GET /v1/videos/job-dl/content with auth + redirect: manual
    expect(calls[1]).toMatchObject({
      url: `${LXMONE_BASE_URL}/videos/job-dl/content`,
      redirect: "manual",
    });
    expect(calls[1].headers.get("authorization")).toBe(`Bearer ${SECRET_KEY}`);
    // 3. Third-party CDN hop with NO Authorization header + redirect: error
    expect(calls[2]).toMatchObject({
      url: "https://cdn.example/signed/output.mp4?sig=abc",
      redirect: "error",
    });
    expect(calls[2].headers.has("authorization")).toBe(false);
  });

  it.each([
    "http://cdn.example/video.mp4",
    "https://127.0.0.1/video.mp4",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.1/internal.mp4",
    "file:///etc/passwd",
  ])("blocks unsafe redirect target %s during /content download without fetching it", async (badTarget) => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ id: "job-bad", status: "completed" }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: badTarget } }));

    const p = makeProvider();
    await expect(p.getTaskStatus("job-bad")).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("lists curated image and video models with neutral verifiable copy", async () => {
    const p = makeProvider();
    const images = await p.listModels("image");
    const videos = await p.listModels("video");
    expect(images.map((m) => m.id)).toEqual(["seedream-5.5", "nano-banana-3"]);
    expect(videos.map((m) => m.id)).toEqual([
      "seedance-2.6",
      "seedance-2.6-flash",
      "wan3.0-fixed",
      "kling-4.5-preview",
      "minimax-h3-15s",
    ]);
    const serialized = JSON.stringify([...images, ...videos]);
    expect(serialized).not.toMatch(/100\+|已退回|refund|utm_source/i);
  });
});
