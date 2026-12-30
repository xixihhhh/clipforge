// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as image } from "@/app/api/ai/image/route";
import { POST as video } from "@/app/api/ai/video/route";
import { POST as resume } from "@/app/api/ai/video/task/route";
import { POST as film } from "@/app/api/project/[id]/storyboard-film/route";
import { closeDbForTests, getDb } from "@/lib/db";
import { aiTasks, projects, scripts } from "@/lib/db/schema";
import { LxmoneProvider } from "@/lib/providers/lxmone";

const fetchMock = vi.fn<typeof fetch>();
const req = (body: unknown) => new NextRequest("http://localhost/api/test", { method: "POST", body: JSON.stringify(body) });
const task = { provider: "lxmone", model: "seedance-2.6", prompt: "morning", projectId: "demo", scriptId: "s",
  shotId: 1, baseUrl: "https://unused.example/v1", apiKey: "sk-test-offline" };
const jobs = () => getDb().select().from(aiTasks).all();
const record = () => fetchMock.mock.calls.map(([url, init]) => ({
  url, method: init?.method, key: new Headers(init?.headers).get("idempotency-key"),
}));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cf-lxmone-orders-"));
  vi.stubEnv("APP_DATA_DIR", dir);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  vi.spyOn(LxmoneProvider.prototype as unknown as { sleep(ms: number): Promise<void> }, "sleep").mockResolvedValue();
  getDb().insert(projects).values({ id: "demo", name: "Demo" }).run();
  getDb().insert(scripts).values({ id: "s", projectId: "demo", styleType: "custom", shots: [1, 2].map(shotId => ({
    shotId, type: "demo" as const, duration: 10, camera: "static", description: "coffee",
    transition: "direct_concat" as const, visualSource: "product_image" as const, voiceover: "demo",
  })) }).run();
});
afterEach(() => {
  closeDbForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("lxmone.xyz previews and recovery", () => {
  it("previews the pinned endpoint without a key, reserves nothing and rejects an unconfirmed cap", async () => {
    for (const [route, model, details] of [
      [image, "seedream-5.5", { size: "1024x1024", count: 1 }],
      [video, "minimax-h3-15s", { size: "720p", duration: 15 }],
    ] as const) {
      const input = { ...task, model, budgetCapUsd: 1 };
      const preview = await (await route(req({ ...input, apiKey: undefined, dryRun: true }))).json();
      expect(preview).toMatchObject({ dryRun: true, endpoint: "https://lxmone.xyz/v1", model, ...details });
      expect(preview.estimatedUsd).toBeUndefined();
      expect((await route(req(input))).status).toBe(402);
      expect((await route(req({ ...input, spendCapUsd: -1 }))).status).toBe(400);
      expect((await route(req({ ...input, prompt: "changed", requestId: preview.requestId,
        confirmedPreviewKey: preview.previewKey, acknowledgeUnknownPrice: true }))).status).toBe(409);
    }
    expect(jobs()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the reviewed request ID for a single image POST", async () => {
    const input = { ...task, model: "seedream-5.5", spendCapUsd: 1 };
    const plan = await (await image(req({ ...input, dryRun: true }))).json();
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ url: "https://cdn.example/cup.png" }] }));
    expect((await image(req({ ...input, requestId: plan.requestId, confirmedPreviewKey: plan.previewKey,
      acknowledgeUnknownPrice: true }))).status).toBe(200);
    expect(record()).toEqual([{ method: "POST", key: plan.requestId, url: "https://lxmone.xyz/v1/images/generations" }]);
  });

  it("honors the model reference limits without silently dropping inputs", async () => {
    const refs = Array.from({ length: 30 }, (_, i) => `https://cdn.example/${i}.png`);
    expect((await video(req({ ...task, referenceImageUrls: [...refs, refs[0]] }))).status).toBe(400);
    expect((await video(req({ ...task, model: "kling-4.5-preview", referenceVideoUrls: ["https://cdn.example/v.mp4"] }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ id: "job-1" }))
      .mockResolvedValueOnce(Response.json({ status: "completed", video_url: "https://cdn.example/1.mp4" }));
    const response = await video(req({ ...task, mode: "video-to-video", referenceImageUrls: refs }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ taskId: "job-1", duration: 5, hasAudio: false, processingTime: expect.any(Number) });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).reference_images).toEqual(refs);
  });

  it("persists the remote ID before polling and resumes a lost read after reopening SQLite without another POST", async () => {
    const plan = await (await video(req({ ...task, dryRun: true }))).json();
    const approved = { ...task, requestId: plan.requestId, confirmedPreviewKey: plan.previewKey, acknowledgeUnknownPrice: true };
    let seen: unknown;
    fetchMock.mockResolvedValueOnce(Response.json({ id: "job-2" })).mockImplementation(async () => {
      seen ??= jobs()[0];
      throw new DOMException(task.apiKey, "TimeoutError");
    });
    expect((await video(req(approved))).status).toBe(504);
    expect(seen).toMatchObject({ taskId: "job-2", status: "submitted", id: plan.requestId, shotId: 1, scriptId: "s" });
    expect(record()[0]).toMatchObject({ method: "POST", key: plan.requestId });
    expect(jobs()[0].status).toBe("unknown");
    closeDbForTests();
    expect((await video(req(approved))).status).toBe(409);
    expect((await resume(req({ ...task, taskId: "job-2", projectId: "cross-project" }))).status).toBe(409);
    fetchMock.mockResolvedValueOnce(Response.json({ status: "completed", video_url: "https://cdn.example/2.mp4" }));
    expect((await resume(req({ ...task, taskId: "job-2" }))).status).toBe(200);
    expect(jobs()[0]).toMatchObject({ status: "completed", resultUrls: ["https://cdn.example/2.mp4"] });
    expect(JSON.stringify(jobs())).not.toContain(task.apiKey);
    expect(record().filter(c => c.method === "POST")).toHaveLength(1);
  });

  it("lets the owner bind a verified ID after a lost receipt, without a blind retry", async () => {
    fetchMock.mockRejectedValueOnce(new Error(task.apiKey));
    const lost = await (await video(req(task))).json();
    expect(lost).toMatchObject({ taskId: "", recoverable: true });
    expect((await video(req(task))).status).toBe(409);
    const query = { ...task, taskId: "job-3", rowId: lost.rowId };
    fetchMock.mockResolvedValueOnce(Response.json({ status: "running", model: "other" }))
      .mockResolvedValueOnce(Response.json({ status: "running", model: task.model }));
    expect((await resume(req(query))).status).toBe(409);
    expect((await resume(req(query))).status).toBe(200);
    expect(jobs()[0]).toMatchObject({ status: "processing", taskId: "job-3" });
    expect(record().map(c => c.method)).toEqual(["POST", "GET", "GET"]);
  });

  it("previews the fixed film host and rejects incompatible audio, overflow and unconfirmed spend locally", async () => {
    const call = (body: object) => film(req({ ...task, ...body }), { params: Promise.resolve({ id: task.projectId }) });
    const preview = await (await call({ dryRun: true, model: "minimax-h3-15s" })).json();
    expect(preview).toMatchObject({ platform: "lxmone.xyz", modelMaxSeconds: 15, durationOverflow: true });
    expect((await call({ model: "minimax-h3-15s" })).status).toBe(400);
    expect((await call({ model: "seedance-2.6-flash", dryRun: true })).status).toBe(400);
    expect((await call({ model: "kling-4.5-preview", dryRun: true })).status).toBe(400);
    expect((await call({ budgetCapUsd: 1 })).status).toBe(400);
    expect((await call({ options: { maxCostUsd: -1 } })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
