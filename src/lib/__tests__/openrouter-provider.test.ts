// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as probe } from "@/app/api/ai/test-provider/route";
import { POST as models } from "@/app/api/ai/models/route";
import { POST as image } from "@/app/api/ai/image/route";
import { POST as video } from "@/app/api/ai/video/route";
import { POST as resume } from "@/app/api/ai/video/task/route";
import { POST as film } from "@/app/api/project/[id]/storyboard-film/route";
import { closeDbForTests, getDb } from "@/lib/db";
import { aiTasks, projects, scripts } from "@/lib/db/schema";
import { createProvider, OpenRouterProvider } from "@/lib/providers";
import { OPENROUTER_BASE_URL as base } from "@/lib/openrouter-headers";
import { isProviderReady, migrateSettings, useSettingsStore, type SettingsState } from "@/lib/stores/settings-store";
import { DEFAULT_TTS_PROVIDER, isPaidTTSReady, resolveTTSConfig } from "@/lib/tts-presets";
import { generateSpeech } from "@/lib/tts";
import { buildVideoControlPlan } from "@/lib/video-control-plan";
import { saveAssetCandidate } from "@/lib/asset-persistence";
import { filmDurationFit, referenceQuotaCheck, resolveFilmModel } from "@/lib/storyboard-film";

vi.mock("@/lib/media-validate", () => ({ validateOrDelete: async () => true }));
vi.mock("dns/promises", () => ({ lookup: async (host: string) => [{ address: ["openrouter.ai", "cdn.example"].includes(host) ? "93.184.216.34" : "127.0.0.1" }] }));

const config = { name: "openrouter", apiKey: "mock-secret", baseUrl: "https://openrouter.ai.evil.test/steal" };
const model = "openrouter:bytedance/seedance-2.0";
const request = { provider: "openrouter", model, projectId: "p", scriptId: "s", shotId: 1,
  apiKey: config.apiKey, baseUrl: config.baseUrl, prompt: "pour coffee" };
const imageInput = { ...request, model: "openrouter:openai/gpt-image-2" };
const dataImage = "data:image/png;base64,YQ==";
const req = (body: unknown) => new NextRequest("http://localhost/api/test", { method: "POST", body: JSON.stringify(body) });
const jobs = () => getDb().select().from(aiTasks).all();
const fetchMock = vi.fn<typeof fetch>();
const provider = () => new OpenRouterProvider(config);
const calls = () => fetchMock.mock.calls.map(([url, init]) => ({
  url: String(url), method: init?.method ?? "GET", headers: new Headers(init?.headers),
  body: init?.body && JSON.parse(String(init.body)), redirect: init?.redirect, signal: init?.signal,
}));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cf-openrouter-"));
  vi.stubEnv("APP_DATA_DIR", dir);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  getDb().insert(projects).values({ id: "p", name: "Example" }).run();
  getDb().insert(scripts).values({ id: "s", projectId: "p", styleType: "custom", shots: [
    { shotId: 1, type: "demo", duration: 4, camera: "static", description: "demo",
      transition: "direct_concat", visualSource: "product_image", voiceover: "hello" },
    { shotId: 2, type: "cta", duration: 4, camera: "static", description: "close",
      transition: "direct_concat", visualSource: "product_image", voiceover: "bye" },
  ] }).run();
  vi.spyOn(OpenRouterProvider.prototype as unknown as { sleep: () => Promise<void> }, "sleep").mockResolvedValue();
});
afterEach(() => {
  closeDbForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("opt-in, discovery and authentication (#65)", () => {
  it("ships disabled, migrates old settings disabled, and never changes the default voice", () => {
    expect(createProvider(config)).toBeInstanceOf(OpenRouterProvider);
    expect(useSettingsStore.getState().providers.openrouter).toEqual({ enabled: false, apiKey: "" });
    expect(migrateSettings({ providers: {} } as SettingsState).providers.openrouter.enabled).toBe(false);
    expect(isProviderReady("openrouter", { enabled: false, apiKey: "x" })).toBe(false);
    expect(DEFAULT_TTS_PROVIDER).toBe("openai");
  });
  it.each([401, 403, 200])("uses /key, never a public catalog, for HTTP %s", async status => {
    fetchMock.mockResolvedValueOnce(Response.json({ data: { label: config.apiKey } }, { status }));
    const res = await probe(req(config));
    expect(res.status).toBe(status);
    const data = await res.json();
    expect(data.status).toBe(status === 200 ? "ok" : "invalid");
    expect(JSON.stringify(data)).not.toContain(config.apiKey);
    expect(calls()).toMatchObject([{ url: base + "/key", method: "GET", redirect: "error" }]);
    expect(calls()[0].headers.get("Authorization")).toBe("Bearer " + config.apiKey);
    expect(calls()[0].headers.get("X-OpenRouter-Title")).toBe("ClipForge");
  });
  it("reads both public catalogs anonymously, keeps provider identity and falls back per modality", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ id: "openai/gpt-image-2", supported_parameters: { input_references: { max: 16 } } }] }))
      .mockRejectedValueOnce(new Error("offline"));
    const data = await (await models(req({ providers: [config] }))).json();
    expect(data.providers).toMatchObject([{ source: "live", status: "ready" }, { source: "static", status: "fallback" }]);
    expect(data.models[0]).toMatchObject({ id: imageInput.model, modes: ["text-to-image", "image-to-image"] });
    expect(data.models).toContainEqual(expect.objectContaining({ id: model, provider: "openrouter", supportsAudio: true }));
    expect(calls().map(c => c.url)).toEqual([base + "/images/models", base + "/videos/models"]);
    expect(calls().every(c => !c.headers.has("Authorization") && c.redirect === "error")).toBe(true);
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ id: "vendor/new", supported_frame_images: ["first_frame"], generate_audio: true }] }));
    const p = provider();
    expect(await p.listModels("video")).toMatchObject([{ id: "vendor/new", modes: ["text-to-video", "image-to-video"], supportsAudio: true }]);
    expect(p.catalogMetadata?.source).toBe("live");
  });

  it("refreshes 2026-12 static fallback catalog and validates Meta Muse Video 2 (720p, 4-30s, <=20 refs), Seedance 2.6, and Wan 3.0", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    const p = provider();
    const all = await p.listModels();
    const ids = all.map((m) => m.id);
    for (const id of [
      "openai/gpt-image-2",
      "google/gemini-nano-banana-3",
      "alibaba/happywan",
      "alibaba/happywan-prime",
      "meta/muse-video-2",
      "bytedance/seedance-2.6",
      "bytedance/seedance-2.6-flash",
      "alibaba/wan-3.0",
      "google/veo-3.1",
      "google/veo-3.1-fast",
    ]) {
      expect(ids).toContain(id);
      expect(all.find((m) => m.id === id)).toMatchObject({ lifecycle: "active", asOf: "2026-12-31" });
    }
    expect(all.find((m) => m.id === "bytedance/seedance-2.0")).toMatchObject({ lifecycle: "legacy" });

    // HappyWan allows 45s & 50 ref images, blocks 46s & 51 refs pre-billing
    await expect(p.submitVideoTask({
      modelId: "openrouter:alibaba/happywan", mode: "text-to-video", prompt: "demo", duration: 46,
    })).rejects.toThrow("时长");
    await expect(p.submitVideoTask({
      modelId: "openrouter:alibaba/happywan-prime", mode: "video-to-video", prompt: "demo", duration: 45,
      referenceImageUrls: Array.from({ length: 51 }, (_, i) => `https://cdn.example/h-${i}.png`),
    })).rejects.toThrow("参考图");

    // Muse Video 2 enforces 720p, allows 30s and up to 20 refs
    await expect(p.submitVideoTask({
      modelId: "openrouter:meta/muse-video-2", mode: "text-to-video", prompt: "demo", duration: 30, width: 1080, height: 1920,
    })).rejects.toThrow("720p");
    await expect(p.submitVideoTask({
      modelId: "openrouter:meta/muse-video-2", mode: "video-to-video", prompt: "demo", duration: 30, width: 720, height: 1280,
      referenceImageUrls: Array.from({ length: 21 }, (_, i) => `https://cdn.example/r-${i}.png`),
    })).rejects.toThrow("参考图");
    // Wan 3.0 enforces min 5s
    await expect(p.submitVideoTask({
      modelId: "openrouter:alibaba/wan-3.0", mode: "text-to-video", prompt: "demo", duration: 4,
    })).rejects.toThrow("时长");
  });
});

describe("billable media and persistent recovery", () => {
  it("sends ordered image references with attribution, decodes raster data, retries only 429", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(Response.json({ data: [{ b64_json: "Yg==", media_type: "image/webp" }] }));
    const res = await image(req({ ...imageInput, mode: "image-to-image", imageUrls: [dataImage, "https://cdn.example/photo"] }));
    expect(await res.json()).toMatchObject({ modelId: "openai/gpt-image-2", imageUrls: ["data:image/webp;base64,Yg=="] });
    expect(calls()).toHaveLength(2);
    for (const call of calls()) {
      expect(call).toMatchObject({ url: base + "/images", method: "POST", redirect: "error", body: {
        model: "openai/gpt-image-2", aspect_ratio: "9:16",
        input_references: [{ type: "image_url", image_url: { url: dataImage } }, { image_url: { url: "https://cdn.example/photo" } }],
      } });
      expect(call.headers.get("x-openrouter-title")).toBe("ClipForge");
      expect(call.headers.get("http-referer")).toMatch(/xixihhhh\/clipforge/);
      expect(call.signal).toBeTruthy();
    }
  });
  it.each([401, 500, 503, "timeout"])("never replays an image or video creation on %s or leaks errors", async failure => {
    fetchMock.mockImplementation(async () => {
      if (typeof failure === "string") throw new DOMException(config.apiKey, "AbortError");
      return new Response(config.apiKey, { status: failure });
    });
    const p = provider();
    await expect(p.generateImage({ modelId: imageInput.model, mode: "text-to-image", prompt: "demo" })).rejects.toThrow(/^((?!mock-secret).)*$/);
    await expect(p.submitVideoTask({ modelId: model, mode: "text-to-video", prompt: "demo" })).rejects.toThrow(/^((?!mock-secret).)*$/);
    expect(calls().map(c => c.url)).toEqual([base + "/images", base + "/videos"]);
  });
  it("commits the remote ID before the first poll and reopens SQLite to recover a poll timeout without another POST", async () => {
    let firstPoll: unknown;
    fetchMock.mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(Response.json({ id: "job-1", polling_url: "https://evil.test/steal" }, { status: 202 }))
      .mockImplementation(async () => { firstPoll ??= jobs()[0]; throw new DOMException("timeout", "AbortError"); });
    const response = await video(req({ ...request, imageUrl: dataImage, options: { duration: 6, audioEnabled: true } }));
    expect(response.status).toBe(504);
    expect(firstPoll).toMatchObject({ provider: "openrouter", projectId: "p", scriptId: "s", shotId: 1, taskId: "job-1", status: "submitted" });
    expect(jobs()[0]).toMatchObject({ status: "unknown", taskId: "job-1" });
    const before = calls();
    expect(before[0].body).toMatchObject({ model: "bytedance/seedance-2.0", duration: 6, resolution: "720p",
      generate_audio: true, frame_images: [{ type: "image_url", frame_type: "first_frame", image_url: { url: dataImage } }] });
    expect(before.slice(2).every(c => c.url === base + "/videos/job-1" && c.redirect === "error")).toBe(true);
    closeDbForTests();
    expect((await video(req(request))).status).toBe(409);
    expect((await resume(req({ ...request, projectId: "other", taskId: "job-1" }))).status).toBe(409);
    fetchMock.mockResolvedValueOnce(Response.json({ id: "job-1", status: "completed", unsigned_urls: [base + "/videos/job-1/content?index=0"] }))
      .mockResolvedValueOnce(new Response("MP4"));
    const result = await (await resume(req({ ...request, taskId: "job-1" }))).json();
    expect(result.videoUrls[0]).toMatch(/^\/api\/files\/provider-videos\/[a-f0-9]{64}\.mp4$/);
    expect(calls().filter(c => c.method === "POST")).toHaveLength(2);
    expect(calls().at(-1)?.headers.get("Authorization")).toBe("Bearer " + config.apiKey);
    expect(calls().at(-1)?.redirect).toBe("error");
    expect(jobs()[0]).toMatchObject({ status: "completed", resultUrls: result.videoUrls, awaitingAsset: true });
    expect(JSON.stringify(jobs())).not.toContain(config.apiKey);
    const input = { projectId: "p", shotId: 1, scriptId: "s", type: "ai_generated" as const,
      provider: "openrouter", providerTaskId: "job-1", filePath: result.videoUrls[0] };
    await expect(saveAssetCandidate({ ...input, filePath: "/api/files/wrong.png" })).rejects.toThrow("OpenRouter");
    await saveAssetCandidate(input);
    expect(jobs()[0].awaitingAsset).toBe(false);
  });
  it("recovers a lost submit acknowledgement by binding a verified job once", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException("lost", "AbortError"));
    const lost = await (await video(req(request))).json();
    expect(lost).toMatchObject({ recoverable: true, taskId: "" });
    closeDbForTests();
    expect((await video(req(request))).status).toBe(409);
    fetchMock.mockResolvedValueOnce(Response.json({ id: "or-2", model: "other/wrong", status: "in_progress" }))
      .mockResolvedValueOnce(Response.json({ id: "or-2", model: "bytedance/seedance-2.0", status: "in_progress" }));
    const recover = { ...request, taskId: "or-2", rowId: lost.rowId };
    expect((await resume(req(recover))).status).toBe(409);
    expect((await resume(req(recover))).status).toBe(200);
    expect(jobs()[0]).toMatchObject({ taskId: "or-2", status: "processing" });
    expect(calls().map(c => c.method)).toEqual(["POST", "GET", "GET"]);
  });
  it("resolves signed redirects manually and strips all credentials from both hops", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: "completed", urls: [base + "/videos/job/content?sig=private"] }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://cdn.example/output?sig=private" } }))
      .mockResolvedValueOnce(new Response("video"));
    const state = await provider().getTaskStatus("job");
    expect(JSON.stringify(state)).not.toContain("private");
    expect(calls().slice(1).map(c => [c.headers.has("authorization"), c.headers.has("x-openrouter-title"), c.redirect]))
      .toEqual([[false, false, "manual"], [false, false, "error"]]);
  });
  it.each(["https://127.0.0.1/a", "https://169.254.169.254/a", "https://10.0.0.1/a", "file:///tmp/p", "http://cdn.example/p", "https://evil.test/p"])("rejects unsafe redirect %s without fetching it", async location => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: "completed", urls: [base + "/videos/job/content?sig=private"] }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location } }));
    await expect(provider().getTaskStatus("job")).rejects.toMatchObject({ code: "DOWNLOAD_FAILED" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("does not trust arbitrary unsigned URLs with a key", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: "completed", unsigned_urls: ["https://cdn.example/thing"] }))
      .mockResolvedValueOnce(new Response("video"));
    await provider().getTaskStatus("job");
    expect(calls()[1].headers.has("Authorization")).toBe(false);
  });
  it("falls back to a separate signed URL when the authenticated response redirects", async () => {
    const content = base + "/videos/job/content";
    fetchMock.mockResolvedValueOnce(Response.json({ status: "completed", unsigned_urls: [content], urls: [content + "?sig=private"] }))
      .mockRejectedValueOnce(new TypeError("unexpected redirect"))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://cdn.example/film" } }))
      .mockResolvedValueOnce(new Response("video"));
    expect((await provider().getTaskStatus("job")).status).toBe("completed");
    expect(calls().slice(1).map(c => [c.headers.has("authorization"), c.redirect]))
      .toEqual([[true, "error"], [false, "manual"], [false, "error"]]);
  });
  it("blocks a changed quote, unknown capped images and over-budget videos before any spend", async () => {
    fetchMock.mockImplementation(async () => Response.json({ data: [{ id: "google/veo-3.1-fast", pricing_skus: { duration_seconds_with_audio_720p: "0.10" } }] }));
    const body = { ...request, model: "google/veo-3.1-fast", budgetCapUsd: 0.1, options: { duration: 4 } };
    const preview = await (await video(req({ ...body, dryRun: true, apiKey: "" }))).json();
    expect(preview).toMatchObject({ estimatedUsd: 0.4, duration: 4, size: "720p 9:16" });
    const confirmed = { ...body, requestId: preview.requestId, confirmedPreviewKey: preview.previewKey };
    expect((await video(req(confirmed))).status).toBe(402);
    expect((await video(req({ ...confirmed, prompt: "changed" }))).status).toBe(409);
    expect((await image(req({ ...imageInput, spendCapUsd: 1 }))).status).toBe(402);
    expect((await image(req({ ...imageInput, dryRun: true }))).status).toBe(200);
    expect(calls().every(c => c.method === "GET")).toBe(true);
    expect(jobs()).toHaveLength(0);
  });
  it("preserves multi-image film selection and checks duration, quota, end frames and fallback", async () => {
    expect(resolveFilmModel(model)).toEqual({ model });
    expect(filmDurationFit([{ duration: 16 }] as Parameters<typeof filmDurationFit>[0], model).overflow).toBe(true);
    expect(referenceQuotaCheck(10, model).ok).toBe(false);
    const preview = await film(req({ ...request, dryRun: true }), { params: Promise.resolve({ id: "p" }) });
    expect(await preview.json()).toMatchObject({ model, modelMaxSeconds: 15, platform: "openrouter.ai" });
    const plan = buildVideoControlPlan({ provider: "openrouter", modelId: model, firstFrameUrl: dataImage,
      productReferenceUrl: "https://cdn.example/cup", audioReferenceUrl: "audio", motionReferenceUrl: "video", locale: "en" });
    expect(plan.strategy).toBe("reference-pack");
    expect(plan.referenceInputs.map(i => i.role)).toEqual(["keyframe", "product"]);
    expect(plan.warnings).toEqual(expect.arrayContaining(["reference-pack-unsupported", "reference-audio-unsupported"]));
    await expect(provider().submitVideoTask({ mode: "text-to-video", modelId: model, prompt: "test", duration: 16 })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("opt-in speech", () => {
  const tts = { provider: "openrouter", enabled: true, instruction: "do not send", apiKey: "stale" };
  const llm = { baseUrl: base, apiKey: "language-model" };
  it("prefers the media key and gates a fallback on exact HTTPS hostname and voice enablement", () => {
    expect(resolveTTSConfig(tts, { openrouter: config }, llm).apiKey).toBe(config.apiKey);
    expect(resolveTTSConfig(tts, {}, llm).apiKey).toBe("language-model");
    expect(isPaidTTSReady(tts, {}, llm)).toBe(true);
    expect(isPaidTTSReady({ ...tts, enabled: false }, {}, llm)).toBe(false);
    expect(isPaidTTSReady(tts, {}, config)).toBe(false);
    expect(isPaidTTSReady(tts, {}, { ...llm, baseUrl: "http://openrouter.ai" })).toBe(false);
  });
  it("routes speech to the fixed /audio/speech endpoint with attribution and no unsupported instructions", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(new Response("audio"));
    const options = resolveTTSConfig(tts, {}, llm);
    expect((await generateSpeech("测试音色", { ...options, baseUrl: config.baseUrl })).toString()).toBe("audio");
    expect(calls()).toHaveLength(2);
    const call = calls()[0];
    expect(call).toMatchObject({ url: base + "/audio/speech", method: "POST", redirect: "error", body: {
      voice: "eve", response_format: "mp3", model: "x-ai/grok-voice-tts-1.0",
    } });
    expect(call.body.instructions).toBeUndefined();
    expect(call.headers.get("Authorization")).toBe("Bearer language-model");
    expect(call.headers.get("X-OpenRouter-Title")).toBe("ClipForge");
  });
  it.each(["timeout", 503])("does not replay a billed speech request on %s", async code => {
    if (typeof code === "number") fetchMock.mockResolvedValueOnce(new Response(config.apiKey, { status: code }));
    else fetchMock.mockRejectedValueOnce(new DOMException("timeout", "AbortError"));
    await expect(generateSpeech("测试 " + code, resolveTTSConfig(tts, {}, llm))).rejects.toThrow(/^((?!mock-secret).)*$/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
