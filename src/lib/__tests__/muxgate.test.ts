// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { closeDbForTests, getDb } from "@/lib/db";
import { aiTasks, projects, scripts } from "@/lib/db/schema";
import { POST as video } from "@/app/api/ai/video/route";
import { POST as recover } from "@/app/api/ai/video/task/route";
import { POST as film } from "@/app/api/project/[id]/storyboard-film/route";
import { POST as check } from "@/app/api/ai/test-provider/route";
import { MuxGateProvider, muxGateInput } from "@/lib/providers/muxgate";
import { createProvider } from "@/lib/providers";
import { isProviderReady } from "@/lib/stores/settings-store";
import { buildVideoControlPlan } from "@/lib/video-control-plan";
import { saveAssetCandidate } from "@/lib/asset-persistence";

vi.mock("@/lib/media-validate", () => ({ validateOrDelete: async () => true }));
vi.mock("@/lib/ssrf-guard", () => ({ assertPublicUrl: async (url: string) => {
  if (new URL(url).hostname !== "relay.example") throw new Error("blocked");
} }));

const base = "https://relay.example/v1";
const input = { provider: "muxgate", baseUrl: base, model: "test-video", prompt: "a cup",
  apiKey: "never-persist-me", projectId: "p", scriptId: "s", shotId: 1,
  options: { duration: 4 }, spendCapUsd: 1 };
const req = (body: unknown) => new NextRequest("http://localhost/api/test", { method: "POST", body: JSON.stringify(body) });
const orders = () => getDb().select().from(aiTasks).all();
const wire = { mode: "live", state: "succeeded", fail: "", price: 0.1, asset: "/assets/real.mp4" };
const posts: { url: string; key: string; payload: Record<string, unknown> }[] = [];
const reads: string[] = [];
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "clipforge-gateway-"));
  vi.stubEnv("APP_DATA_DIR", dir);
  vi.stubEnv("CLIPFORGE_ALLOWED_RELAY_HOSTS", "");
  getDb().insert(projects).values({ id: "p", name: "Project" }).run();
  getDb().insert(scripts).values({ id: "s", projectId: "p", styleType: "custom", shots: [
    { shotId: 1, type: "demo", duration: 4, camera: "static", description: "demo",
      transition: "direct_concat", visualSource: "product_image", voiceover: "hello" },
  ] }).run();
  posts.length = 0;
  reads.length = 0;
  Object.assign(wire, { mode: "live", state: "succeeded", fail: "", price: 0.1, asset: "/assets/real.mp4" });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    expect(init.redirect).toBe("error");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer " + input.apiKey);
    if (init.method === "POST") {
      const key = headers.get("idempotency-key")!;
      const row = orders().find(r => r.id === key);
      expect(row).toMatchObject({ taskId: "", status: "unknown", projectId: "p", shotId: 1, scriptId: "s" });
      posts.push({ url, key, payload: JSON.parse(String(init.body)) });
      if (wire.fail === "timeout") throw new Error("lost confirmation");
      if (wire.fail === "500" || wire.fail === "429") return new Response("", { status: Number(wire.fail) });
      if (wire.fail === "no-id") return Response.json({});
      return Response.json({ id: "remote", model: "test-video", status: "queued", mode: wire.mode });
    }
    reads.push(url);
    if (url.endsWith("/capabilities")) return Response.json({ object: "muxgate.capabilities", mode: wire.mode,
      video: { create: "/v1/videos", retrieve: "/v1/videos/{id}", content: "/v1/videos/{id}/content" } });
    if (url.includes("/models")) return Response.json({ data: [
      { id: "test-video", modality: "video", configured: true, input_reference: true, unit: "second", unit_price_usd: wire.price },
    ] });
    if (url.endsWith("/remote") || url.endsWith("/wrong")) return Response.json({
      id: url.split("/").pop(), status: wire.state, model: "test-video", mode: wire.mode,
      idempotency_key: url.endsWith("/wrong") ? "different" : posts[0]?.key,
      assets: [{ url: wire.asset, modality: "video" }], cost_usd: 0.36,
    });
    if (url.endsWith("/content") || url.includes("/assets/")) return new Response("video bytes");
    return new Response(null, { status: 204 });
  }));
});
afterEach(() => {
  closeDbForTests();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

async function preview(extra: object = {}) {
  const body = { ...input, ...extra };
  const res = await video(req({ ...body, dryRun: true }));
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data).toMatchObject({ dryRun: true, duration: 4, estimatedUsd: wire.price * 4 });
  return { ...body, requestId: data.requestId, confirmedPreviewKey: data.previewKey };
}

describe("MuxGate orders", () => {
  it.each(["/media/jobs", "/videos"])("persists before posting to %s and resumes the original ID after restart", async path => {
    const prepared = await preview({ baseUrl: base + path, imageUrl: "data:image/png;base64,AQ==" });
    expect(posts).toHaveLength(0);
    expect(orders()).toHaveLength(0);
    const response = await video(req(prepared));
    expect(await response.json()).toMatchObject({ jobId: "remote", status: "completed", simulated: false, recoveryRecorded: true });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ url: base + path, key: prepared.requestId, payload: {
      max_cost_usd: 1, model: "test-video", ...(path === "/videos" ? { seconds: "4", size: "720x1280", input_reference: "data:image/png;base64,AQ==" }
        : { modality: "video", wait: false, resolution: "720p", duration_sec: 4, input_image_url: "data:image/png;base64,AQ==" }),
    } });
    expect(reads).toContain(path === "/videos" ? base + "/videos/remote/content" : "https://relay.example/assets/real.mp4");
    closeDbForTests();
    expect(orders()[0]).toMatchObject({ status: "completed", taskId: "remote", awaitingAsset: true,
      gatewayOrder: { references: 1, costUsd: 0.36, estimatedUsd: 0.4, maxCostUsd: 1, simulated: false } });
    expect(JSON.stringify(orders())).not.toContain(input.apiKey);
    const found = await recover(req({ ...prepared, jobId: "remote" }));
    expect(await found.json()).toMatchObject({ jobId: "remote", status: "completed" });
    expect((await video(req(prepared))).status).toBe(409);
    expect(posts).toHaveLength(1);
  });

  it.each(["timeout", "500", "no-id"])("blocks double submission on %s and binds an operator-verified order", async failure => {
    wire.fail = failure;
    const prepared = await preview();
    const uncertain = await video(req(prepared));
    expect(uncertain.status).toBe(504);
    expect(orders()[0]).toMatchObject({ status: "unknown", taskId: "" });
    closeDbForTests();
    expect((await video(req(await preview()))).status).toBe(409);
    const target = { ...input, rowId: prepared.requestId };
    expect((await recover(req({ ...target, jobId: "wrong" }))).status).toBe(409);
    expect(orders()[0].taskId).toBe("");
    const recovered = await recover(req({ ...target, jobId: "remote" }));
    expect(await recovered.json()).toMatchObject({ jobId: "remote", status: "completed" });
    expect(orders()[0].taskId).toBe("remote");
    expect(posts).toHaveLength(1);
  });

  it("will not bill twice when two tabs race or an acknowledged task goes offline", async () => {
    vi.spyOn(MuxGateProvider.prototype, "waitForTask").mockRejectedValue(new Error("offline"));
    const requests = await Promise.all([preview(), preview()]);
    const results = await Promise.all(requests.map(body => video(req(body))));
    expect(results.map(r => r.status).sort()).toEqual([409, 504]);
    expect(posts).toHaveLength(1);
    expect(orders()[0]).toMatchObject({ status: "unknown", taskId: "remote" });
    wire.state = "mystery";
    expect((await recover(req({ ...input, jobId: "remote" }))).status).toBe(504);
    expect((await video(req(await preview()))).status).toBe(409);
    wire.state = "mirroring";
    expect(await (await recover(req({ ...input, jobId: "remote" }))).json()).toMatchObject({ status: "processing" });
    wire.state = "succeeded";
    expect((await recover(req({ ...input, jobId: "remote", baseUrl: base + "/videos" }))).status).toBe(409);
    expect((await recover(req({ ...input, jobId: "remote" }))).status).toBe(200);
    expect(posts).toHaveLength(1);
  });

  it("does not turn simulations into deliverables", async () => {
    wire.mode = "dry-run";
    const res = await video(req(await preview()));
    const data = await res.json();
    expect(data.status).toBe("simulated");
    expect(data.videoUrls).toBeUndefined();
    expect(orders()[0]).toMatchObject({ awaitingAsset: false, resultUrls: null, gatewayOrder: { simulated: true } });
    await expect(saveAssetCandidate({ projectId: "p", scriptId: "s", shotId: 1, provider: "muxgate",
      providerTaskId: "remote", filePath: data.previewUrls[0] })).rejects.toThrow(/模拟/);
  });

  it("rejects stale confirmations, cap overflow, incompatible references and whole films before billing", async () => {
    expect((await video(req(input))).status).toBe(409);
    const prepared = await preview();
    wire.price = 0.3;
    expect((await video(req(prepared))).status).toBe(409);
    expect((await video(req(await preview()))).status).toBe(402);
    expect((await video(req({ ...input, dryRun: true, lastImageUrl: "data:image/png;base64,QQ==" }))).status).toBe(400);
    expect((await film(req({ ...input, dryRun: true, heroShotMode: true }), { params: Promise.resolve({ id: "p" }) })).status).toBe(400);
    expect(() => muxGateInput({ modelId: "test-video", mode: "text-to-video", prompt: "cup", referenceImageUrls: ["a", "b"] }, false)).toThrow();
    expect(posts).toHaveLength(0);
  });

  it("does not retry a rate-limited creation", async () => {
    wire.fail = "429";
    expect((await video(req(await preview()))).status).toBe(422);
    expect(posts).toHaveLength(1);
  });

  it("blocks cross-host downloads and refuses unapproved local addresses", async () => {
    wire.asset = "https://other.example/assets/video.mp4";
    const gateway = createProvider({ name: "muxgate", baseUrl: base, apiKey: input.apiKey });
    await expect(gateway.getTaskStatus("remote")).rejects.toThrow(/同站/);
    await expect(gateway.getTaskStatus("../other")).rejects.toThrow();
    expect(reads).toHaveLength(1);
    await expect(createProvider({ name: "muxgate", baseUrl: "http://127.0.0.1:4312/v1", apiKey: "k" }).listModels("video")).rejects.toThrow();
    expect(isProviderReady("muxgate", { enabled: true, apiKey: "x" })).toBe(false);
    const plan = buildVideoControlPlan({ provider: "muxgate", modelId: "seedance-2.5", firstFrameUrl: "a", lastFrameUrl: "b",
      productReferenceUrl: "c", locale: "zh" });
    expect(plan.referenceCount).toBe(1);
    expect(plan.lastFrameUrl).toBeUndefined();
    expect(plan.warnings).toContain("reference-pack-unsupported");
    const probe = await check(req({ name: "muxgate", baseUrl: base, apiKey: input.apiKey }));
    expect(await probe.json()).toMatchObject({ status: "unknown", capabilities: { protocol: "verified", videoCreate: "unverified" } });
  });
});
