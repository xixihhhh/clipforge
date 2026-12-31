// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { VolcEngineProvider } from "@/lib/providers/volcengine";
import { buildImageOptions } from "@/lib/gen-params";

afterEach(() => {
  vi.restoreAllMocks();
});

it("按方舟图片协议发送多张参考图，并丢弃历史设置里的空 seed", async () => {
  let requestBody: Record<string, unknown> | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ data: [{ url: "https://cdn.example.com/grid.png" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );

  const provider = new VolcEngineProvider({ name: "volcengine", apiKey: "test-key", baseUrl: "http://ark.test/v3" });
  const result = await provider.generateImage({
    modelId: "doubao-seedream-4-0-250828",
    mode: "image-to-image",
    prompt: "3x3 storyboard",
    width: 1080,
    height: 1920,
    referenceImageUrls: ["data:image/png;base64,one", "data:image/png;base64,two"],
    seed: "" as unknown as number,
    extra: { seed: "" },
  });

  expect(result.imageUrls).toEqual(["https://cdn.example.com/grid.png"]);
  expect(requestBody).toMatchObject({
    model: "doubao-seedream-4-0-250828",
    size: "2K",
    image: ["data:image/png;base64,one", "data:image/png;base64,two"],
  });
  expect(requestBody).not.toHaveProperty("seed");
});

it("构造图片参数时清洗旧版本持久化的空数字", () => {
  const options = buildImageOptions({
    aspectRatio: "9:16",
    count: "" as unknown as number,
    steps: "" as unknown as number,
    guidanceScale: Number.NaN,
    seed: "" as unknown as number,
  });

  expect(options).toMatchObject({ width: 1080, height: 1920, count: 1 });
  expect(options).not.toHaveProperty("steps");
  expect(options).not.toHaveProperty("guidanceScale");
  expect(options).not.toHaveProperty("seed");
});

it("Seedance 2.6 支持 30 图 + 10 视频 + 10 音频参考，旧 2.0 保持 9/3/3 兼容上限并标 legacy", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: `task-${bodies.length}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );

  const provider = new VolcEngineProvider({ name: "volcengine", apiKey: "test-key", baseUrl: "http://ark.test/v3" });
  const imgs = Array.from({ length: 35 }, (_, i) => `https://cdn.example.com/i-${i}.png`);
  const vids = Array.from({ length: 12 }, (_, i) => `https://cdn.example.com/v-${i}.mp4`);
  const auds = Array.from({ length: 12 }, (_, i) => `https://cdn.example.com/a-${i}.mp3`);

  await provider.submitVideoTask({
    modelId: "doubao-seedance-2-6-261215",
    mode: "video-to-video",
    prompt: "multi-ref hero",
    duration: 30,
    audioEnabled: true,
    referenceImageUrls: imgs,
    referenceVideoUrls: vids,
    referenceAudioUrls: auds,
  });

  await provider.submitVideoTask({
    modelId: "doubao-seedance-2-0-260128",
    mode: "video-to-video",
    prompt: "legacy multi-ref",
    duration: 10,
    referenceImageUrls: imgs,
    referenceVideoUrls: vids,
    referenceAudioUrls: auds,
  });

  const c26 = bodies[0].content as Array<{ role?: string }>;
  expect(c26.filter((c) => c.role === "reference_image")).toHaveLength(30);
  expect(c26.filter((c) => c.role === "reference_video")).toHaveLength(10);
  expect(c26.filter((c) => c.role === "reference_audio")).toHaveLength(10);

  const c20 = bodies[1].content as Array<{ role?: string }>;
  expect(c20.filter((c) => c.role === "reference_image")).toHaveLength(9);
  expect(c20.filter((c) => c.role === "reference_video")).toHaveLength(3);
  expect(c20.filter((c) => c.role === "reference_audio")).toHaveLength(3);

  const models = await provider.listModels();
  expect(models.find((m) => m.id === "doubao-seedance-2-6-261215")).toMatchObject({ lifecycle: "active", asOf: "2026-12-31", supportsAudio: true });
  expect(models.find((m) => m.id === "doubao-seedance-2-6-flash-261215")).toMatchObject({ lifecycle: "active" });
  expect(models.find((m) => m.id === "doubao-seedream-5-5-261028")).toMatchObject({ lifecycle: "active", mediaType: "image" });
  expect(models.find((m) => m.id === "doubao-seedance-2-0-260128")).toMatchObject({ lifecycle: "legacy", replacementModelId: "doubao-seedance-2-6-261215" });
  expect(models.find((m) => m.id === "doubao-seedance-1-0-pro-250528")).toMatchObject({ lifecycle: "legacy" });
});
