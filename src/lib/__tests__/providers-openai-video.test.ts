// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenAIProvider } from "@/lib/providers/openai";
import { downloadProviderVideo } from "@/lib/providers/video-download";
import { assertPublicUrl } from "@/lib/ssrf-guard";
vi.mock("@/lib/ssrf-guard", () => ({ assertPublicUrl: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/providers/video-download", () => ({ downloadProviderVideo: vi.fn() }));
const fetchMock = vi.fn();
const options = { modelId: "local-video", mode: "text-to-video" as const, prompt: "product", duration: 5, width: 720, height: 1280 };
const provider = (baseUrl = "https://video.example/v1") => new OpenAIProvider({ name: "openai", apiKey: "secret", baseUrl });
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
beforeEach(() => { vi.stubGlobal("fetch", fetchMock); fetchMock.mockReset(); vi.mocked(downloadProviderVideo).mockReset(); vi.mocked(assertPublicUrl).mockReset().mockResolvedValue(undefined); });
afterEach(() => vi.unstubAllGlobals());

describe("OpenAI-compatible video (#38)", () => {
  it("submits multipart once, omitting Sora-only dimensions for custom models", async () => {
    fetchMock.mockResolvedValue(json({ id: "video-1", status: "queued" }));
    expect(await provider().submitVideoTask(options)).toEqual({ taskId: "video-1", modelId: "local-video" });
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe("https://video.example/v1/videos");
    expect(request.headers.Authorization).toBe("Bearer secret");
    expect(request.body.get("seconds")).toBe("5");
    expect(request.body.has("size")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("uses the explicitly selected legacy submit path and standard polling path", async () => {
    fetchMock.mockResolvedValueOnce(json({ id: "video-1" })).mockResolvedValueOnce(json({ status: "in_progress", progress: null }));
    const p = provider("https://video.example/v1/video/generations/");
    await p.submitVideoTask({ ...options, openaiSize: "832x480" });
    expect(fetchMock.mock.calls[0][0]).toBe("https://video.example/v1/video/generations");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ model: "local-video", prompt: "product", seconds: "5", size: "832x480" });
    expect(await p.getTaskStatus("video-1")).toEqual({ taskId: "video-1", status: "processing" });
    expect(fetchMock.mock.calls[1][0]).toBe("https://video.example/v1/videos/video-1");
  });
  it("uploads image references as files for OpenAI-compatible video models with explicit size", async () => {
    fetchMock.mockResolvedValue(json({ id: "video-1" }));
    await provider().submitVideoTask({ ...options, modelId: "local-video", duration: 8, openaiSize: "720x1280", mode: "image-to-video", firstFrameUrl: "data:image/png;base64,YWJj" });
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.get("input_reference")).toBeInstanceOf(Blob);
    expect(form.get("seconds")).toBe("8");
    expect(form.get("size")).toBe("720x1280");
  });
  it.each(["sora", "sora-2", "sora-2-pro", "openai/sora-2"])("blocks retired Sora model %s locally with MODEL_DEPRECATED (410) and 0 outbound requests", async (retiredId) => {
    await expect(provider().submitVideoTask({ ...options, modelId: retiredId, duration: 8 })).rejects.toMatchObject({
      code: "MODEL_DEPRECATED",
      statusCode: 410,
      message: expect.stringMatching(/2026-09-24.*Seedance 2\.6.*Muse Video 2.*MAGI-2.*Veo 3\.1/),
    });
    await expect(provider().generateVideo({ ...options, modelId: retiredId, duration: 8 })).rejects.toMatchObject({
      code: "MODEL_DEPRECATED",
      statusCode: 410,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("downloads completed videos with authentication and returns only local paths", async () => {
    fetchMock.mockResolvedValue(json({ status: "completed", model: "local-video", seconds: "5" }));
    vi.mocked(downloadProviderVideo).mockResolvedValue("/api/files/provider-videos/clip.mp4");
    const result = await provider().getTaskStatus("task/1");
    expect(downloadProviderVideo).toHaveBeenCalledWith("https://video.example/v1/videos/task%2F1/content", { Authorization: "Bearer secret" });
    expect(result.result).toMatchObject({ videoUrls: ["/api/files/provider-videos/clip.mp4"], duration: 5 });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
  it("keeps download failures recoverable and preserves provider failures", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "completed" })).mockResolvedValueOnce(json({ status: "failed", error: { code: "rejected", message: "policy" } }));
    vi.mocked(downloadProviderVideo).mockRejectedValue(new Error("download interrupted"));
    await expect(provider().getTaskStatus("video-1")).rejects.toThrow("download interrupted");
    expect(await provider().getTaskStatus("video-1")).toMatchObject({ status: "failed", error: "policy", errorCode: "rejected" });
  });
  it.each(["https://video.example/v1", "https://video.example/v1/video/generations"])("never retries or switches endpoints on a failed paid submit: %s", async (base) => {
    fetchMock.mockResolvedValue(json({ error: "upstream" }, 500));
    await expect(provider(base).submitVideoTask(options)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("rejects unsupported inputs and missing task IDs", async () => {
    await expect(provider().submitVideoTask({ ...options, mode: "image-to-video" })).rejects.toThrow("缺少首帧");
    await expect(provider().submitVideoTask({ ...options, duration: -2 })).rejects.toThrow("正数");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(json({}));
    await expect(provider().submitVideoTask(options)).rejects.toThrow("任务 ID");
  });
  it("removes retired Sora models from default listModels and tags image lifecycle metadata", async () => {
    expect(await provider().listModels("video")).toEqual([]);
    const images = await provider().listModels("image");
    expect(images.every((m) => m.mediaType === "image")).toBe(true);
    expect(images.find((m) => m.id === "gpt-image-2")).toMatchObject({ lifecycle: "active", asOf: "2026-12-31" });
    expect(images.find((m) => m.id === "gpt-image-1.5")).toMatchObject({ lifecycle: "legacy", replacementModelId: "gpt-image-2" });
  });
});

it("normalizes a legacy submission URL without treating a model list as verified video access", async () => {
  const { NextRequest } = await import("next/server");
  const { POST } = await import("@/app/api/ai/test-provider/route");
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
    init.method === "OPTIONS" ? new Response(null, { status: 204 }) : json({ data: [{ id: "local-video" }] }));
  const response = await POST(new NextRequest("http://localhost/api/ai/test-provider", {
    method: "POST", body: JSON.stringify({ name: "openai", apiKey: "secret", baseUrl: "https://video.example/v1/video/generations" }),
  }));
  expect(await response.json()).toMatchObject({ status: "unknown", ok: false, authStatus: "unverified",
    capabilities: { models: "models_listed", videoCreate: "unverified" } });
  expect(fetchMock.mock.calls.every(([, init]) => ["OPTIONS", "GET"].includes(init.method))).toBe(true);
  expect(fetchMock.mock.calls[0][0]).toBe("https://video.example/v1/models");
  expect(fetchMock.mock.calls[0][1].method).toBe("GET");
});

describe("explicit relay status and content routes", () => {
  const route = "https://video.example/v1/video/generations#video-status=/video/generations/{id}";
  it("preserves one JSON POST, selects the GET route, strips the fragment, and can recover with a fresh provider", async () => {
    fetchMock.mockResolvedValueOnce(json({ id: "task/1" })).mockResolvedValueOnce(json({ status: "in_progress" })).mockResolvedValueOnce(json({ status: "completed" }));
    vi.mocked(downloadProviderVideo).mockResolvedValue("/api/files/provider-videos/clip.mp4");
    const { taskId } = await provider(route).submitVideoTask(options);
    expect(await provider(route).getTaskStatus(taskId)).toMatchObject({ status: "processing", taskId });
    expect(await provider(route).getTaskStatus(taskId)).toMatchObject({ status: "completed", taskId, result: { videoUrls: ["/api/files/provider-videos/clip.mp4"] } });
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init.method, init.redirect])).toEqual([
      ["https://video.example/v1/video/generations", "POST", "error"],
      ["https://video.example/v1/video/generations/task%2F1", "GET", "error"],
      ["https://video.example/v1/video/generations/task%2F1", "GET", "error"],
    ]);
    expect(downloadProviderVideo).toHaveBeenCalledWith("https://video.example/v1/video/generations/task%2F1/content", { Authorization: "Bearer secret" });
  });
  it("supports an explicit separate binary content route without trying competing endpoints", async () => {
    fetchMock.mockResolvedValue(json({ status: "completed" }));
    vi.mocked(downloadProviderVideo).mockResolvedValue("/api/files/provider-videos/clip.mp4");
    await provider(route + "&video-content=/videos/{id}/content").getTaskStatus("task-1");
    expect(fetchMock.mock.calls[0][0]).toBe("https://video.example/v1/video/generations/task-1");
    expect(downloadProviderVideo).toHaveBeenCalledExactlyOnceWith("https://video.example/v1/videos/task-1/content", { Authorization: "Bearer secret" });
  });
  it.each(["https://evil.test/{id}", "//evil.test/{id}", "/../videos/{id}", "/videos/{id}?next=evil", "/videos/{id}/extra", "/videos/%2e%2e/{id}", "/videos/{id}&video-status=/video/generations/{id}"])("rejects unsafe status route %s before fetch", value => {
    expect(() => provider("https://video.example/v1/video/generations#video-status=" + value)).toThrow(/Invalid relative/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects a content URL override before fetch", () => {
    expect(() => provider(route + "&video-content=https://evil.test/{id}/content")).toThrow(/Invalid relative/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(["video_url", "output_url", "url"])("uses safe %s without any Authorization on external results", async field => {
    const url = "https://cdn.example/media.mp4?signature=test";
    fetchMock.mockResolvedValue(json({ status: "completed", [field]: url }));
    vi.mocked(downloadProviderVideo).mockResolvedValue("/api/files/provider-videos/clip.mp4");
    expect(await provider(route).getTaskStatus("task")).toMatchObject({ result: { videoUrls: ["/api/files/provider-videos/clip.mp4"] } });
    expect(assertPublicUrl).toHaveBeenCalledWith(url);
    expect(downloadProviderVideo).toHaveBeenCalledExactlyOnceWith(url, {});
  });
  it("authenticates a same-origin result inside the relay API prefix", async () => {
    const url = "https://video.example/v1/videos/task/content";
    fetchMock.mockResolvedValue(json({ status: "completed", video_url: url }));
    vi.mocked(downloadProviderVideo).mockResolvedValue("/api/files/provider-videos/clip.mp4");
    await provider(route).getTaskStatus("task");
    expect(downloadProviderVideo).toHaveBeenCalledExactlyOnceWith(url, { Authorization: "Bearer secret" });
  });
  it("does not authenticate a same-origin result outside the relay API prefix", async () => {
    const url = "https://video.example/cdn/task";
    fetchMock.mockResolvedValue(json({ status: "completed", video_url: url }));
    vi.mocked(downloadProviderVideo).mockResolvedValue("/api/files/provider-videos/clip.mp4");
    await provider(route).getTaskStatus("task");
    expect(downloadProviderVideo).toHaveBeenCalledExactlyOnceWith(url, {});
  });
  it.each(["http://cdn.example/video", "file:///etc/passwd", "https://user:pwd@cdn.example/video", "https://cdn.example/?token=secret", "not a url", 42])("rejects unsafe advertised result %s without content fallback", async url => {
    fetchMock.mockResolvedValue(json({ status: "completed", video_url: url }));
    await expect(provider(route).getTaskStatus("task")).rejects.toMatchObject({ code: "BAD_RESULT_URL" });
    expect(downloadProviderVideo).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each(["https://127.0.0.1/video", "https://169.254.169.254/video", "https://10.0.0.1/video", "https://internal.example/video"])("passes %s to the SSRF guard before download", async url => {
    vi.mocked(assertPublicUrl).mockImplementation(async value => { if (value === url) throw new Error("blocked"); });
    fetchMock.mockResolvedValue(json({ status: "completed", video_url: url }));
    await expect(provider(route).getTaskStatus("task")).rejects.toMatchObject({ code: "BAD_RESULT_URL" });
    expect(assertPublicUrl).toHaveBeenCalledWith(url);
    expect(downloadProviderVideo).not.toHaveBeenCalled();
  });
  it("does not resubmit or fall back when direct download is interrupted", async () => {
    fetchMock.mockResolvedValue(json({ status: "completed", video_url: "https://cdn.example/video" }));
    vi.mocked(downloadProviderVideo).mockRejectedValue(new Error("download interrupted"));
    await expect(provider(route).getTaskStatus("task")).rejects.toThrow("download interrupted");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(downloadProviderVideo).toHaveBeenCalledTimes(1);
  });
  it.each([429, 408, 500, 502, 307])("one billable POST only after HTTP %d, with no echoed secret", async status => {
    fetchMock.mockResolvedValue(json({ error: "secret" }, status));
    await expect(provider(route).submitVideoTask(options)).rejects.toMatchObject({ statusCode: status, message: expect.not.stringContaining("secret") });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("https://video.example/v1/video/generations", expect.objectContaining({ method: "POST", redirect: "error" }));
  });
  it("one billable POST only after connection failure; no secret in the returned error", async () => {
    fetchMock.mockRejectedValue(new Error("network error secret"));
    await expect(provider(route).submitVideoTask(options)).rejects.toMatchObject({ code: "NETWORK_ERROR", message: expect.not.stringContaining("secret") });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("rejects private relay hosts before status requests", async () => {
    vi.mocked(assertPublicUrl).mockRejectedValue(new Error("blocked"));
    await expect(provider("https://10.0.0.1/v1").getTaskStatus("task")).rejects.toThrow("blocked");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([".", "..", "secret"])("rejects unsafe task identifier %s", async id => {
    await expect(provider(route).getTaskStatus(id)).rejects.toMatchObject({ code: "BAD_TASK_ID" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it("persists the external task before polling and resumes the same task using only GET after a database restart", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { NextRequest } = await import("next/server");
  const { POST: submit } = await import("@/app/api/ai/video/route");
  const { POST: resume } = await import("@/app/api/ai/video/task/route");
  const { closeDbForTests, getDb } = await import("@/lib/db");
  const { aiTasks } = await import("@/lib/db/schema");
  const root = mkdtempSync(join(tmpdir(), "cf-relay-resume-"));
  vi.stubEnv("APP_DATA_DIR", root);
  const sleeper = vi.spyOn(OpenAIProvider.prototype as unknown as { sleep: () => Promise<void> }, "sleep").mockResolvedValue();
  const body = { provider: "openai", model: "local-video", apiKey: "secret", prompt: "product",
    baseUrl: "https://video.example/v1/video/generations#video-status=/video/generations/{id}" };
  const req = (data: object) => new NextRequest("http://localhost/api/test", { method: "POST", body: JSON.stringify(data) });
  const rows = () => getDb().select().from(aiTasks).all();
  try {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      if (init.method === "POST") return json({ id: "persisted-1" });
      expect(rows()).toMatchObject([{ provider: "openai", taskId: "persisted-1", status: "submitted" }]);
      throw new Error("temporary network failure");
    });
    const first = await submit(req(body));
    expect(first.status).toBe(504);
    expect(await first.json()).toMatchObject({ taskId: "persisted-1", recoverable: true });
    expect(rows()).toMatchObject([{ taskId: "persisted-1", status: "unknown" }]);
    expect(JSON.stringify(rows())).not.toContain(body.apiKey);
    closeDbForTests();
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      expect(init.method).toBe("GET");
      return json({ status: "completed", video_url: "https://cdn.example/video" });
    });
    vi.mocked(downloadProviderVideo).mockResolvedValue("/api/files/provider-videos/clip.mp4");
    const recovered = await resume(req({ ...body, taskId: "persisted-1" }));
    expect(await recovered.json()).toMatchObject({ taskId: "persisted-1", status: "completed", videoUrls: ["/api/files/provider-videos/clip.mp4"] });
    expect(rows()).toMatchObject([{ taskId: "persisted-1", status: "completed" }]);
    const calls = fetchMock.mock.calls;
    expect(calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
    expect(calls.filter(([, init]) => init.method === "GET").every(([url, init]) =>
      url === "https://video.example/v1/video/generations/persisted-1" && init.redirect === "error")).toBe(true);
    expect(downloadProviderVideo).toHaveBeenCalledExactlyOnceWith("https://cdn.example/video", {});
  } finally {
    closeDbForTests();
    sleeper.mockRestore();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
