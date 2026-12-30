// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LxmoneProvider } from "@/lib/providers/lxmone";
import { OpenAIMediaProvider } from "@/lib/providers/openai-media-base";
import type { OpenAIMediaDefinition } from "@/lib/providers/openai-media-input";

vi.mock("@/lib/media-validate", () => ({ validateOrDelete: async () => true }));
vi.mock("dns/promises", () => ({
  lookup: async (host: string) => [{ address: host === "cdn.example" ? "93.184.216.34" : "127.0.0.1" }],
}));

const fetchMock = vi.fn<typeof fetch>();
const apiKey = "offline-only-token";
const config = { name: "ignored", apiKey, baseUrl: "https://ignored.example/v1", headers: { Authorization: "custom" } };
const declaration: OpenAIMediaDefinition = {
  name: "studio", displayName: "Studio", baseUrl: "https://studio.example/v1",
  imageSizes: { "1:1": "512x512" },
  images: { sketch: { id: "sketch", name: "Sketch", description: "", maxRefImages: 0, allowsBase64Images: false } },
  videos: {
    motion: {
      id: "motion", name: "Motion", description: "", durationField: "seconds",
      minSeconds: 2, maxSeconds: 6, defaultSeconds: 3, resolutions: ["720p"], aspectRatios: ["16:9"],
      maxRefImages: 1, maxRefVideos: 0, maxRefAudios: 0, maxRefTotal: 1, allowsBase64Images: false,
      audioMode: "always", multiReferenceCapable: false,
    },
  },
};
const video = { modelId: "motion", mode: "text-to-video", prompt: "mist" } as const;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cf-media-"));
  vi.stubEnv("APP_DATA_DIR", dir);
  vi.stubGlobal("fetch", fetchMock.mockReset());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("declarative media protocol", () => {
  it("runs a second provider with only a declaration and ignores caller endpoints and headers", async () => {
    const provider = new OpenAIMediaProvider(config, declaration);
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ b64_json: "YQ==", media_type: "image/webp" }] }))
      .mockResolvedValueOnce(Response.json({ request_id: "job:1" }))
      .mockResolvedValueOnce(Response.json({ status: "succeeded", videos: ["https://cdn.example/demo.mp4"] }));
    expect(await provider.listModels()).toMatchObject([{ id: "sketch", provider: "studio" }, { id: "motion", supportsAudio: true }]);
    const image = await provider.generateImage({ modelId: "sketch", mode: "text-to-image", prompt: "a", idempotencyKey: "img-1" });
    expect(image.imageUrls).toEqual(["data:image/webp;base64,YQ=="]);
    expect(await provider.generateVideo(video)).toMatchObject({ taskId: "job:1", modelId: "motion", hasAudio: true });
    const calls = fetchMock.mock.calls;
    expect(calls.map(([url]) => url)).toEqual(["/images/generations", "/videos", "/videos/job%3A1"].map(path => declaration.baseUrl + path));
    for (const [, init] of calls) {
      expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
      expect(init?.signal).toBeDefined();
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + apiKey);
    }
    expect(new Headers(calls[0][1]?.headers).get("idempotency-key")).toBe("img-1");
    expect(JSON.parse(String(calls[0][1]?.body))).toMatchObject({ size: "512x512" });
    expect(JSON.parse(String(calls[1][1]?.body))).toEqual({ model: "motion", seconds: 3, resolution: "720p", prompt: "mist" });
  });

  it.each(["http://studio.example/v1", "https://name@studio.example/v1", "https://studio.example/v1?q=1"])(
    "rejects a noncanonical fixed endpoint %s", baseUrl => {
      expect(() => new OpenAIMediaProvider(config, { ...declaration, baseUrl })).toThrow(/HTTPS/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

  it("rejects invalid input and unknown model names without billing", async () => {
    const provider = new OpenAIMediaProvider(config, declaration);
    for (const overrides of [{ modelId: "constructor" }, { duration: 2.5 }, { width: -1 }, { prompt: "  ", negativePrompt: "sky" }]) {
      await expect(provider.submitVideoTask({ ...video, ...overrides })).rejects.toThrow();
    }
    await expect(provider.submitVideoTask({ ...video, mode: "unknown" as never })).rejects.toThrow();
    await expect(provider.submitVideoTask({ ...video, audioEnabled: "false" as never })).rejects.toThrow();
    await expect(provider.getTaskStatus("..")).rejects.toMatchObject({ code: "UNSUPPORTED_INPUT" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never sends a second POST after a timeout or an invalid acknowledgement", async () => {
    const provider = new OpenAIMediaProvider(config, declaration);
    fetchMock.mockRejectedValueOnce(new DOMException(apiKey, "TimeoutError")).mockResolvedValueOnce(Response.json({ id: ".." }));
    await expect(provider.submitVideoTask(video)).rejects.toMatchObject({ code: "TIMEOUT" });
    await expect(provider.submitVideoTask(video)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sanitizes abnormal status fields, terminal errors and HTTP failures", async () => {
    const provider = new LxmoneProvider(config);
    fetchMock.mockResolvedValueOnce(Response.json({ status: "bad " + apiKey }))
      .mockResolvedValueOnce(Response.json({ status: "failed", error: { message: "rejected " + apiKey } }))
      .mockResolvedValueOnce(new Response(apiKey, { status: 500 }));
    await expect(provider.getTaskStatus("a")).rejects.toThrow(/^((?!offline-only-token).)*$/);
    const state = await provider.getTaskStatus("b");
    expect(state.error).toContain("[REDACTED]");
    expect(JSON.stringify(state)).not.toContain(apiKey);
    await expect(provider.getTaskStatus("c")).rejects.toThrow(/^((?!offline-only-token).)*$/);
  });

  it("backs off on reads only, resets after progress and retains the original ID at timeout", async () => {
    const provider = new OpenAIMediaProvider(config, declaration);
    const pause = vi.spyOn(provider as unknown as { sleep(ms: number): Promise<void> }, "sleep").mockResolvedValue();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "9999" } }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ status: "running" }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    await expect(provider.waitForTask("job-1", { interval: 500, maxAttempts: 5 })).rejects.toMatchObject({ code: "POLL_TIMEOUT", taskId: "job-1" });
    expect(pause.mock.calls.flat()).toEqual([60_000, 500, 1000, 500, 500]);
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(Array(5).fill("GET"));
  });

  it("streams a direct /content response once through the verified download path", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: "completed" })).mockResolvedValueOnce(new Response("MP4"));
    const state = await new LxmoneProvider(config).getTaskStatus("job");
    const file = state.result && "videoUrls" in state.result ? state.result.videoUrls[0] : "";
    expect(file).toMatch(/^\/api\/files\/provider-videos\/[a-f0-9]{64}\.mp4$/);
    expect(readFileSync(join(dir, "uploads", file.slice("/api/files/".length)), "utf8")).toBe("MP4");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["https://private.example/output.mp4", "https://name@cdn.example/v.mp4"])(
    "cancels a refused content redirect before the download (%s)", async location => {
      fetchMock.mockResolvedValueOnce(Response.json({ status: "completed" })).mockResolvedValueOnce(new Response(null, { status: 307, headers: { location } }));
      await expect(new LxmoneProvider(config).getTaskStatus("job")).rejects.toMatchObject({ code: "DOWNLOAD_FAILED" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});
