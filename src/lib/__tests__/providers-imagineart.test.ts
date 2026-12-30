import { describe, it, expect, vi, afterEach } from "vitest";
import { ImagineArtProvider } from "@/lib/providers/imagineart";
import { ProviderError } from "@/lib/providers/base";

/**
 * ImagineArtProvider mocked tests (no live key, no billed generation):
 * request bodies must contain only fields each catalog model lists, the
 * product photo must route to the edit/frames models (never text-only), and
 * unsupported combinations must fail locally before any paid submit.
 */
type Call = { path: string; options?: { method?: string; body?: Record<string, unknown> } };

function mockProvider(handlers: Record<string, unknown> = {}) {
  const p = new ImagineArtProvider({
    name: "imagineart",
    apiKey: "test-key",
    baseUrl: "https://example.com/should-be-ignored",
  });
  const calls: Call[] = [];
  let lastSubmit = "";
  vi.spyOn(
    p as unknown as { request: (path: string, options?: Call["options"]) => Promise<unknown> },
    "request"
  ).mockImplementation(async (path: string, options?: Call["options"]) => {
    calls.push({ path, options });
    if (path in handlers) return handlers[path];
    if (path === "/image/generate" || path === "/video/generate") {
      lastSubmit = path;
      return { status: "success", data: { id: "gen-1", status: "pending" } };
    }
    if (path === "/generations/gen-1/status") {
      return {
        status: "success",
        data: {
          id: "gen-1",
          status: "completed",
          ...(lastSubmit === "/video/generate"
            ? { videos: [{ url: "https://cdn.example.com/v.mp4" }] }
            : { images: [{ url: "https://cdn.example.com/i.png" }] }),
        },
      };
    }
    if (path === "/assets/files/uploads") {
      return { status: "success", data: { id: "asset-1", upload_url: "https://storage.example.com/signed" } };
    }
    if (path === "/assets/files/asset-1/status") {
      return { status: "success", data: { id: "asset-1", status: "finished" } };
    }
    throw new Error(`unexpected path ${path}`);
  });
  vi.spyOn(p as unknown as { sleep: (ms: number) => Promise<void> }, "sleep").mockResolvedValue(undefined);
  return { p, calls };
}

const submitBody = (calls: Call[], path: string) =>
  calls.find((c) => c.path === path)?.options?.body as
    | { model: string; input: Record<string, unknown> }
    | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ImagineArtProvider", () => {
  it("forces the official base URL so the key cannot be redirected", () => {
    const { p } = mockProvider();
    expect((p as unknown as { config: { baseUrl: string } }).config.baseUrl).toBe(
      "https://api.imagine.art/v1"
    );
  });

  it("text-to-image sends only catalog fields and backfills modelId", async () => {
    const { p, calls } = mockProvider();
    const r = await p.generateImage({
      modelId: "imagineart-2.0",
      mode: "text-to-image",
      prompt: "a red bottle on a studio backdrop",
      width: 1080,
      height: 1920,
      count: 1,
    });
    expect(submitBody(calls, "/image/generate")).toEqual({
      model: "imagineart-2.0",
      input: { prompt: "a red bottle on a studio backdrop", aspect_ratio: "9:16" },
    });
    expect(r.modelId).toBe("imagineart-2.0");
    expect(r.imageUrls).toEqual(["https://cdn.example.com/i.png"]);
  });

  it("uploads a local product photo and routes to the edit model", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { p, calls } = mockProvider();
    const r = await p.generateImage({
      modelId: "imagineart-2.0",
      mode: "image-to-image",
      prompt: "same bottle, warm kitchen light",
      width: 1080,
      height: 1920,
      referenceImageUrl: `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`,
    });
    // signed upload PUT carries no Authorization header
    expect(fetchMock).toHaveBeenCalledWith(
      "https://storage.example.com/signed",
      expect.objectContaining({ method: "PUT", headers: { "Content-Type": "image/png" } })
    );
    expect(submitBody(calls, "/image/generate")).toEqual({
      model: "imagineart-2.0-edit",
      input: {
        prompt: "same bottle, warm kitchen light",
        aspect_ratio: "9:16",
        image_urls: ["https://asset.imagine.art/processed/asset-1"],
      },
    });
    expect(r.modelId).toBe("imagineart-2.0-edit");
  });

  it("rejects edit mode without a reference and unsupported params before submitting", async () => {
    const { p, calls } = mockProvider();
    await expect(
      p.generateImage({ modelId: "imagineart-2.0-edit", mode: "image-to-image", prompt: "x" })
    ).rejects.toThrow(ProviderError);
    await expect(
      p.generateImage({ modelId: "imagineart-2.0", mode: "text-to-image", prompt: "x", seed: 7 })
    ).rejects.toThrow(/seed/);
    expect(calls).toHaveLength(0);
  });

  it("first frame routes to -frames with adaptive ratio and no generate_audio field", async () => {
    const { p, calls } = mockProvider();
    const { taskId, modelId } = await p.submitVideoTask({
      modelId: "seedance-2.5",
      mode: "image-to-video",
      prompt: "slow push-in on the bottle",
      width: 720,
      height: 1280,
      duration: 5,
      firstFrameUrl: "https://example.com/product.png",
      audioEnabled: true,
      voiceover: "tastes like summer",
    });
    expect(taskId).toBe("gen-1");
    expect(modelId).toBe("seedance-2.5-frames");
    expect(submitBody(calls, "/video/generate")).toEqual({
      model: "seedance-2.5-frames",
      input: {
        prompt: 'slow push-in on the bottle. 旁白: "tastes like summer"',
        resolution: "720P",
        duration: 5,
        aspect_ratio: "adaptive",
        image_url: "https://example.com/product.png",
      },
    });
  });

  it("reference images/audio route to -references with generate_audio; flash caps at 720P", async () => {
    const { p, calls } = mockProvider();
    const { modelId } = await p.submitVideoTask({
      modelId: "seedance-2.5-flash",
      mode: "video-to-video",
      prompt: "presenter holds the bottle",
      width: 1080,
      height: 1920,
      duration: 3,
      referenceImageUrls: ["https://example.com/product.png"],
      referenceAudioUrls: ["https://example.com/voice.mp3"],
      audioEnabled: true,
    });
    expect(modelId).toBe("seedance-2.5-flash-references");
    expect(submitBody(calls, "/video/generate")?.input).toMatchObject({
      resolution: "720P",
      duration: 4,
      aspect_ratio: "9:16",
      reference_image_urls: ["https://example.com/product.png"],
      reference_audio_urls: ["https://example.com/voice.mp3"],
      generate_audio: true,
    });
  });

  it("rejects frames+references and reference video instead of dropping inputs", async () => {
    const { p, calls } = mockProvider();
    await expect(
      p.submitVideoTask({
        modelId: "seedance-2.5",
        mode: "image-to-video",
        prompt: "x",
        firstFrameUrl: "https://example.com/a.png",
        referenceImageUrls: ["https://example.com/b.png"],
      })
    ).rejects.toThrow(ProviderError);
    await expect(
      p.submitVideoTask({
        modelId: "seedance-2.5",
        mode: "video-to-video",
        prompt: "x",
        referenceVideoUrls: ["https://example.com/ref.mp4"],
      })
    ).rejects.toThrow(/参考视频/);
    expect(calls).toHaveLength(0);
  });

  it("rejects audio-off outside reference mode instead of silently generating audio", async () => {
    const { p, calls } = mockProvider();
    await expect(
      p.submitVideoTask({
        modelId: "seedance-2.5",
        mode: "text-to-video",
        prompt: "x",
        audioEnabled: false,
      })
    ).rejects.toThrow(/关闭生成音频/);
    await expect(
      p.submitVideoTask({
        modelId: "seedance-2.5",
        mode: "image-to-video",
        prompt: "x",
        firstFrameUrl: "https://example.com/a.png",
        audioEnabled: false,
      })
    ).rejects.toThrow(/关闭生成音频/);
    expect(calls).toHaveLength(0);
  });

  it("maps failed/malformed status responses to ProviderError-shaped results", async () => {
    const failed = mockProvider({
      "/generations/gen-9/status": {
        status: "success",
        data: { id: "gen-9", status: "failed", error: "upstream refused" },
      },
    });
    await expect(failed.p.getTaskStatus("gen-9")).resolves.toMatchObject({
      status: "failed",
      error: "upstream refused",
    });

    const malformed = mockProvider({ "/generations/gen-9/status": { status: "success", data: {} } });
    await expect(malformed.p.getTaskStatus("gen-9")).rejects.toThrow(ProviderError);
  });

  it("accepts allowCustomPassthrough on curated models (storyboard-film routing flag)", async () => {
    const { p, calls } = mockProvider();
    const r = await p.submitVideoTask({
      modelId: "seedance-2.5",
      mode: "video-to-video",
      prompt: "grid film",
      referenceImageUrls: ["https://example.com/cell1.png"],
      allowCustomPassthrough: true,
    });
    expect(r.modelId).toBe("seedance-2.5-references");
    expect(submitBody(calls, "/video/generate")?.model).toBe("seedance-2.5-references");
  });

  it("rejects a non-https signed upload URL and never follows upload redirects", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const bad = mockProvider({
      "/assets/files/uploads": { status: "success", data: { id: "asset-1", upload_url: "http://storage.example.com/signed" } },
    });
    await expect(
      bad.p.generateImage({
        modelId: "imagineart-2.0",
        mode: "image-to-image",
        prompt: "x",
        referenceImageUrl: `data:image/png;base64,${Buffer.from("png").toString("base64")}`,
      })
    ).rejects.toThrow(/https/);
    expect(fetchMock).not.toHaveBeenCalled();

    const good = mockProvider();
    await good.p.generateImage({
      modelId: "imagineart-2.0",
      mode: "image-to-image",
      prompt: "x",
      referenceImageUrl: `data:image/png;base64,${Buffer.from("png").toString("base64")}`,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://storage.example.com/signed",
      expect.objectContaining({ method: "PUT", redirect: "error" })
    );
  });

  it("prefers a URL returned by the upload status endpoint", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    const { p, calls } = mockProvider({
      "/assets/files/asset-1/status": {
        status: "success",
        data: { id: "asset-1", status: "finished", url: "https://asset.example.com/from-status.png" },
      },
    });
    await p.generateImage({
      modelId: "imagineart-2.0",
      mode: "image-to-image",
      prompt: "x",
      referenceImageUrl: `data:image/png;base64,${Buffer.from("png").toString("base64")}`,
    });
    expect(submitBody(calls, "/image/generate")?.input.image_urls).toEqual([
      "https://asset.example.com/from-status.png",
    ]);
  });

  it("filters non-https output URLs and maps cancelled/canceled to failed without a refund promise", async () => {
    const done = mockProvider({
      "/generations/gen-2/status": {
        status: "success",
        data: {
          id: "gen-2",
          status: "completed",
          videos: [{ url: "http://cdn.example.com/v.mp4" }, { url: "https://cdn.example.com/v.mp4" }],
        },
      },
    });
    const r = await done.p.getTaskStatus("gen-2");
    expect(r.result && "videoUrls" in r.result ? r.result.videoUrls : []).toEqual(["https://cdn.example.com/v.mp4"]);

    for (const status of ["cancelled", "canceled"]) {
      const m = mockProvider({
        "/generations/gen-3/status": { status: "success", data: { id: "gen-3", status } },
      });
      const s = await m.p.getTaskStatus("gen-3");
      expect(s.status).toBe("failed");
      expect(s.error).not.toContain("费用已退回");
    }
  });

  it("lists the curated image/video models", async () => {
    const { p } = mockProvider();
    expect((await p.listModels("image")).map((m) => m.id)).toEqual([
      "imagineart-2.0",
      "imagineart-2.0-edit",
    ]);
    expect((await p.listModels("video")).map((m) => m.id)).toEqual([
      "seedance-2.5",
      "seedance-2.5-flash",
    ]);
  });
});
