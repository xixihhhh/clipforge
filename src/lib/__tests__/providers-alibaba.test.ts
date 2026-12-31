// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlibabaProvider } from "@/lib/providers/alibaba";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AlibabaProvider 2026-12 Wan 3.0 & Wan 2.7 catalog and submitVideoTask", () => {
  it("lists Wan 3.0 / Wan 3.0 Prime / Wan 2.7 as active and marks Wan 2.6/2.5/2.2/2.1 legacy", async () => {
    const provider = new AlibabaProvider({ name: "alibaba", apiKey: "test-key", baseUrl: "https://dashscope.test/api/v1" });
    const videos = await provider.listModels("video");

    expect(videos.find((m) => m.id === "happywan")).toMatchObject({
      lifecycle: "active",
      asOf: "2026-12-31",
      supportsAudio: true,
      modes: ["text-to-video", "image-to-video", "video-to-video"],
      description: expect.stringContaining("{WorkspaceId}.{region}.maas.aliyuncs.com"),
    });
    expect(videos.find((m) => m.id === "happywan-prime")).toMatchObject({
      lifecycle: "active",
      asOf: "2026-12-31",
      supportsAudio: true,
      description: expect.stringContaining("{WorkspaceId}.{region}.maas.aliyuncs.com"),
    });
    expect(videos.find((m) => m.id === "wan3.0-video")).toMatchObject({
      lifecycle: "active",
      asOf: "2026-12-31",
      supportsAudio: true,
      modes: ["text-to-video", "image-to-video", "video-to-video"],
    });
    expect(videos.find((m) => m.id === "wan3.0-video-prime")).toMatchObject({ lifecycle: "active", supportsAudio: true });
    expect(videos.find((m) => m.id === "wan2.7-t2v")).toMatchObject({ lifecycle: "active", modes: ["text-to-video"] });
    expect(videos.find((m) => m.id === "wan2.7-i2v")).toMatchObject({ lifecycle: "active", modes: ["image-to-video"] });
    expect(videos.find((m) => m.id === "wan2.7-r2v")).toMatchObject({ lifecycle: "active", modes: ["image-to-video", "video-to-video"] });
    expect(videos.find((m) => m.id === "wan2.6-i2v")).toMatchObject({ lifecycle: "legacy", replacementModelId: "wan3.0-video" });
    expect(videos.find((m) => m.id === "wan2.5-i2v-preview")).toMatchObject({ lifecycle: "legacy" });
  });

  it("submits Wan 3.0 text-to-video and reference-to-video payloads without breaking legacy wan2.6/2.5", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(JSON.stringify({ request_id: "r1", output: { task_id: `ali-${calls.length}`, task_status: "PENDING" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const provider = new AlibabaProvider({ name: "alibaba", apiKey: "test-key", baseUrl: "https://dashscope.test/api/v1" });

    // 1) Wan 3.0 text-to-video (no img_url, 30s, native audio)
    const t2v = await provider.submitVideoTask({
      modelId: "wan3.0-video",
      mode: "text-to-video",
      prompt: "Tea ceremony pouring in slow motion",
      duration: 30,
      width: 1080,
      height: 1920,
      audioEnabled: true,
    });
    expect(t2v).toEqual({ taskId: "ali-1", modelId: "wan3.0-video" });
    expect(calls[0].body).toMatchObject({
      model: "wan3.0-video",
      input: { prompt: "Tea ceremony pouring in slow motion" },
      parameters: { size: "1080*1920", duration: 30, audio: true, enable_audio: true },
    });
    expect((calls[0].body.input as Record<string, unknown>).img_url).toBeUndefined();

    // 2) Legacy Wan 2.6 image-to-video remains byte-compatible
    const legacy = await provider.submitVideoTask({
      modelId: "wan2.6-i2v",
      mode: "image-to-video",
      prompt: "Smooth product orbit",
      firstFrameUrl: "https://cdn.example.com/product.png",
      duration: 5,
    });
    expect(legacy).toEqual({ taskId: "ali-2", modelId: "wan2.6-i2v" });
    expect(calls[1].body).toMatchObject({
      model: "wan2.6-i2v",
      input: { prompt: "Smooth product orbit", img_url: "https://cdn.example.com/product.png" },
      parameters: { duration: 5 },
    });
    expect((calls[1].body.parameters as Record<string, unknown>).audio).toBeUndefined();
  });

  it("supports HappyWan 45s / 70 multimodal refs (50 img + 10 vid + 10 aud) and rejects overflow before billing", async () => {
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ request_id: "r-hw", output: { task_id: "ali-hw-1", task_status: "PENDING" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const provider = new AlibabaProvider({
      name: "alibaba",
      apiKey: "test-key",
      baseUrl: "https://ws-123.cn-beijing.maas.aliyuncs.com/api/v1",
    });
    const imgs = Array.from({ length: 50 }, (_, i) => `https://cdn.example.com/i-${i}.png`);
    const vids = Array.from({ length: 10 }, (_, i) => `https://cdn.example.com/v-${i}.mp4`);
    const auds = Array.from({ length: 10 }, (_, i) => `https://cdn.example.com/a-${i}.mp3`);

    const submitted = await provider.submitVideoTask({
      modelId: "happywan",
      mode: "video-to-video",
      prompt: "45s continuous product film",
      duration: 45,
      width: 1080,
      height: 1920,
      audioEnabled: true,
      referenceImageUrls: imgs,
      referenceVideoUrls: vids,
      referenceAudioUrls: auds,
    });
    expect(submitted).toEqual({ taskId: "ali-hw-1", modelId: "happywan" });
    expect(calls[0]).toMatchObject({
      model: "happywan",
      parameters: { duration: 45, fps: 24, audio: true, enable_audio: true },
    });

    await expect(provider.submitVideoTask({
      modelId: "happywan-prime",
      mode: "text-to-video",
      prompt: "too long",
      duration: 46,
    })).rejects.toMatchObject({ code: "BAD_PARAMETER" });

    await expect(provider.submitVideoTask({
      modelId: "happywan",
      mode: "video-to-video",
      prompt: "too many refs",
      duration: 20,
      referenceImageUrls: [...imgs, "https://cdn.example.com/extra.png"],
    })).rejects.toMatchObject({ code: "REF_LIMIT_EXCEEDED" });

    expect(calls).toHaveLength(1);
  });
});
