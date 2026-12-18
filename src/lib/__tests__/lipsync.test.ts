// @vitest-environment node
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const prevDataDir = process.env.APP_DATA_DIR;
const dataDir = mkdtempSync(join(tmpdir(), "clipforge-lipsync-test-"));
process.env.APP_DATA_DIR = dataDir;

import { getDb } from "@/lib/db";
import { projects, scripts } from "@/lib/db/schema";
import {
  LIPSYNC_MODELS,
  buildLipSyncPlan,
  checkLipSyncSpendCap,
  estimateLipSyncCostUsd,
  generateLipSyncVideo,
  getLipSyncTaskStatus,
  listLipSyncModels,
  resolveLipSyncModel,
  submitLipSyncTask,
} from "@/lib/providers/lipsync";
import { POST as lipSyncPost } from "@/app/api/project/[id]/lipsync/route";
import { POST as dubPost } from "@/app/api/project/[id]/dub/route";

const originalFetch = globalThis.fetch;

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

afterAll(() => {
  if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
  else process.env.APP_DATA_DIR = prevDataDir;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("LipSync model catalog, mode validation, cost estimation & spend-cap", () => {
  it("exposes all required cloud and local $0 models with accurate mode support", () => {
    const ids = new Set(LIPSYNC_MODELS.map((m) => `${m.provider}:${m.id}`));
    expect(ids.has("fal-ai:fal-ai/latentsync")).toBe(true);
    expect(ids.has("fal-ai:fal-ai/sync-lipsync/v2")).toBe(true);
    expect(ids.has("fal-ai:fal-ai/kling-video/lipsync/audio-to-video")).toBe(true);
    expect(ids.has("atlas-cloud:atlas/latentsync")).toBe(true);
    expect(ids.has("comfyui:infinitetalk")).toBe(true);
    expect(ids.has("comfyui:longcat-video-avatar-1.5")).toBe(true);
    expect(ids.has("comfyui:musetalk")).toBe(true);
    expect(ids.has("comfyui:latentsync")).toBe(true);
    expect(ids.has("comfyui:echomimic-v3")).toBe(true);
    expect(ids.has("wangp:infinitetalk")).toBe(true);

    // Rejects incompatible mode cleanly with suggestion
    expect(() =>
      resolveLipSyncModel("fal-ai", "photo_to_talking", "fal-ai/latentsync")
    ).toThrow(/仅支持 video_redub_lipsync/);

    expect(
      listLipSyncModels({ provider: "comfyui", mode: "photo_to_talking" }).map((m) => m.id)
    ).toEqual(["infinitetalk", "longcat-video-avatar-1.5", "echomimic-v3"]);
  });

  it("estimates cloud cost by duration & resolution and estimates $0 for local backends", () => {
    const fal720 = estimateLipSyncCostUsd({
      provider: "fal-ai",
      mode: "video_redub_lipsync",
      model: "fal-ai/sync-lipsync/v2",
      durationSec: 60,
      resolution: "720p",
    });
    expect(fal720.localZeroCost).toBe(false);
    expect(fal720.estimatedUsd).toBeCloseTo(4.8, 2);
    expect(fal720.maxUsd).toBeGreaterThan(fal720.estimatedUsd);

    const fal1080 = estimateLipSyncCostUsd({
      provider: "fal-ai",
      mode: "video_redub_lipsync",
      model: "fal-ai/sync-lipsync/v2",
      durationSec: 60,
      resolution: "1080p",
    });
    expect(fal1080.estimatedUsd).toBeGreaterThan(fal720.estimatedUsd);

    const localEst = estimateLipSyncCostUsd({
      provider: "wangp",
      mode: "photo_to_talking",
      model: "InfiniteTalk",
      durationSec: 90,
    });
    expect(localEst).toMatchObject({
      localZeroCost: true,
      estimatedUsd: 0,
      minUsd: 0,
      maxUsd: 0,
    });

    // Spend cap blocks unacknowledged cloud over-budget, passes with acknowledge or $0 local
    expect(checkLipSyncSpendCap(fal720, 2.0, false).allowed).toBe(false);
    expect(checkLipSyncSpendCap(fal720, 2.0, true).allowed).toBe(true);
    expect(checkLipSyncSpendCap(localEst, 0.01, false).allowed).toBe(true);
  });

  it("enforces spend-cap and SSRF validation BEFORE issuing any fetch", async () => {
    const fetchSpy = vi.fn();

    await expect(
      submitLipSyncTask(
        {
          mode: "video_redub_lipsync",
          provider: "fal-ai",
          model: "fal-ai/sync-lipsync/v2",
          videoUrl: "https://cdn.example/video.mp4",
          audioUrl: "https://cdn.example/dub.mp3",
          durationSec: 60,
          spendCapUsd: 1.0,
        },
        { apiKey: "fal-key", fetchImpl: fetchSpy as unknown as typeof fetch }
      )
    ).rejects.toThrow(/exceeds per-run cap/);

    await expect(
      submitLipSyncTask(
        {
          mode: "photo_to_talking",
          provider: "comfyui",
          model: "infinitetalk",
          imageUrl: "host.png",
          audioUrl: "pitch.mp3",
        },
        { baseUrl: "http://169.254.169.254/latest", fetchImpl: fetchSpy as unknown as typeof fetch }
      )
    ).rejects.toThrow(/禁止/);

    await expect(
      submitLipSyncTask(
        {
          mode: "photo_to_talking",
          provider: "wangp",
          model: "EchoMimicV3",
          imageUrl: "host.png",
          audioUrl: "pitch.mp3",
        },
        { baseUrl: "https://remote-unapproved.example.com", fetchImpl: fetchSpy as unknown as typeof fetch }
      )
    ).rejects.toThrow(/拒绝公网主机/);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Two-stage submit & poll lifecycles (fal.ai, Atlas Cloud, ComfyUI, WanGP)", () => {
  it("executes fal.ai video_redub_lipsync submit → status → result", async () => {
    let statusPolls = 0;
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url === "https://queue.fal.run/fal-ai/latentsync") {
        expect(new Headers(init.headers).get("Authorization")).toBe("Key fal-secret");
        expect(JSON.parse(String(init.body))).toMatchObject({
          video_url: "https://cdn.example/presenter.mp4",
          audio_url: "https://cdn.example/es_dub.mp3",
        });
        return jsonResp({
          request_id: "req-123",
          status_url: "https://queue.fal.run/fal-ai/latentsync/requests/req-123/status",
          response_url: "https://queue.fal.run/fal-ai/latentsync/requests/req-123",
        });
      }
      if (url.endsWith("/status")) {
        statusPolls += 1;
        return jsonResp({ status: statusPolls === 1 ? "IN_PROGRESS" : "COMPLETED" });
      }
      if (url.endsWith("/requests/req-123")) {
        return jsonResp({ video: { url: "https://fal.media/out/resynced.mp4" } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await generateLipSyncVideo(
      {
        mode: "video_redub_lipsync",
        provider: "fal-ai",
        model: "fal-ai/latentsync",
        videoUrl: "https://cdn.example/presenter.mp4",
        audioUrl: "https://cdn.example/es_dub.mp3",
        durationSec: 20,
      },
      { apiKey: "fal-secret", fetchImpl: fakeFetch },
      { intervalMs: 0, maxAttempts: 5 }
    );

    expect(statusPolls).toBe(2);
    expect(result.status).toBe("completed");
    expect(result.videoUrl).toBe("https://fal.media/out/resynced.mp4");
  });

  it("executes Atlas Cloud photo_to_talking submit → prediction poll", async () => {
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/model/generateVideo")) {
        expect(JSON.parse(String(init.body))).toMatchObject({
          model: "atlas/infinitetalk",
          mode: "photo_to_talking",
          image_url: "https://cdn.example/host.jpg",
          audio_url: "https://cdn.example/pitch_60s.mp3",
        });
        return jsonResp({ data: { id: "atlas-ls-9" } });
      }
      if (url.endsWith("/model/prediction/atlas-ls-9")) {
        return jsonResp({ data: { status: "completed", outputs: ["https://atlas.cdn/pitch_60s.mp4"] } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const handle = await submitLipSyncTask(
      {
        mode: "photo_to_talking",
        provider: "atlas-cloud",
        model: "atlas/infinitetalk",
        imageUrl: "https://cdn.example/host.jpg",
        audioUrl: "https://cdn.example/pitch_60s.mp3",
        durationSec: 60,
      },
      { apiKey: "atlas-key", fetchImpl: fakeFetch }
    );
    expect(handle.taskId).toBe("atlas-ls-9");

    const done = await getLipSyncTaskStatus(handle, { apiKey: "atlas-key", fetchImpl: fakeFetch });
    expect(done.status).toBe("completed");
    expect(done.videoUrl).toBe("https://atlas.cdn/pitch_60s.mp4");
  });

  it("executes ComfyUI local InfiniteTalk $0 workflow with redirect:'error'", async () => {
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      expect(init?.redirect).toBe("error");
      if (init?.method === "POST" && url === "http://127.0.0.1:8188/prompt") {
        const body = JSON.parse(String(init.body)) as { prompt: Record<string, { inputs: Record<string, unknown> }> };
        expect(body.prompt["1"].inputs.image).toBe("presenter.png");
        expect(body.prompt["2"].inputs.audio_file).toBe("pitch_45s.mp3");
        return jsonResp({ prompt_id: "comfy-talk-1" });
      }
      if (url === "http://127.0.0.1:8188/history/comfy-talk-1") {
        return jsonResp({
          "comfy-talk-1": {
            status: { status_str: "success", completed: true },
            outputs: { "10": { videos: [{ filename: "talk_45s.mp4", type: "output" }] } },
          },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const res = await generateLipSyncVideo(
      {
        mode: "photo_to_talking",
        provider: "comfyui",
        model: "InfiniteTalk",
        imageUrl: "presenter.png",
        audioUrl: "pitch_45s.mp3",
        durationSec: 45,
      },
      { baseUrl: "http://127.0.0.1:8188", fetchImpl: fakeFetch },
      { intervalMs: 0, maxAttempts: 4 }
    );
    expect(res.estimate.localZeroCost).toBe(true);
    expect(res.videoUrl).toBe("http://127.0.0.1:8188/view?filename=talk_45s.mp4&subfolder=&type=output");
  });

  it("executes WanGP local LongCat-Video-Avatar-1.5 $0 submit → poll", async () => {
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      expect(init?.redirect).toBe("error");
      if (init?.method === "POST" && url === "http://127.0.0.1:7860/api/v1/generate") {
        expect(JSON.parse(String(init.body))).toMatchObject({
          model: "longcat-video-avatar-1.5",
          task_type: "photo_to_talking",
          quantization: "int8",
          offload_model: true,
        });
        return jsonResp({ task_id: "wangp-ls-5", status: "queued" });
      }
      if (url === "http://127.0.0.1:7860/api/v1/tasks/wangp-ls-5") {
        return jsonResp({ status: "completed", output_url: "http://127.0.0.1:7860/out/longcat.mp4" });
      }
      return new Response("Not Found", { status: 404 });
    });

    const res = await generateLipSyncVideo(
      {
        mode: "photo_to_talking",
        provider: "wangp",
        model: "LongCat-Video-Avatar-1.5",
        imageUrl: "founder.png",
        audioUrl: "pitch.mp3",
        durationSec: 30,
      },
      { baseUrl: "http://127.0.0.1:7860", fetchImpl: fakeFetch },
      { intervalMs: 0, maxAttempts: 4 }
    );
    expect(res.videoUrl).toBe("http://127.0.0.1:7860/out/longcat.mp4");
  });
});

describe("API routes: POST /api/project/[id]/lipsync & opt-in reSyncLips on /dub", () => {
  const projectId = "proj-lipsync-demo-1";

  it("supports dryRun cost preview, spend-cap refusal, and real submission on /api/project/[id]/lipsync", async () => {
    const db = getDb();
    await db
      .insert(projects)
      .values({ id: projectId, name: "LipSync Test Project", sourceVideoUrl: "https://cdn.example/orig.mp4" })
      .onConflictDoNothing();
    await db
      .insert(scripts)
      .values({
        id: "script-ls-1",
        projectId,
        version: 1,
        styleType: "talking_head",
        title: "Host Pitch",
        totalDuration: 40,
        selected: true,
        shots: [
          {
            shotId: 1,
            type: "hook",
            duration: 40,
            description: "Presenter holding serum bottle",
            camera: "medium close-up",
            visualSource: "user_upload",
            transition: "direct_concat",
            voiceover: "这款精华真的绝了",
            textOverlay: { text: "精华实测", style: "title" as const },
          },
        ],
      })
      .onConflictDoNothing();

    // 1) dryRun preview (no API key needed, infers durationSec=40 from project script)
    const dryRes = await lipSyncPost(
      new NextRequest(`http://localhost/api/project/${projectId}/lipsync`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: true,
          mode: "photo_to_talking",
          provider: "fal-ai",
          model: "fal-ai/kling-video/lipsync/audio-to-video",
          imageUrl: "https://cdn.example/host.png",
          audioUrl: "https://cdn.example/pitch.mp3",
          spendCapUsd: 2.0,
        }),
      }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(dryRes.status).toBe(200);
    const dryData = await dryRes.json();
    expect(dryData.dryRun).toBe(true);
    expect(dryData.durationSec).toBe(40);
    expect(dryData.estimate.estimatedUsd).toBeCloseTo(2.8, 2);
    expect(dryData.spendCap.allowed).toBe(false);

    // 2) Real submit blocked by spend cap
    const capRes = await lipSyncPost(
      new NextRequest(`http://localhost/api/project/${projectId}/lipsync`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "photo_to_talking",
          provider: "fal-ai",
          model: "fal-ai/kling-video/lipsync/audio-to-video",
          imageUrl: "https://cdn.example/host.png",
          audioUrl: "https://cdn.example/pitch.mp3",
          spendCapUsd: 2.0,
          apiKey: "fal-key",
        }),
      }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(capRes.status).toBe(400);
    const capData = await capRes.json();
    expect(capData.code).toBe("SPEND_CAP_EXCEEDED");

    // 3) Real submit on local $0 WanGP backend passes any positive spendCap
    globalThis.fetch = vi.fn(async () =>
      jsonResp({ task_id: "wangp-route-1", status: "queued" })
    ) as unknown as typeof fetch;

    const okRes = await lipSyncPost(
      new NextRequest(`http://localhost/api/project/${projectId}/lipsync`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "photo_to_talking",
          provider: "wangp",
          model: "infinitetalk",
          imageUrl: "host.png",
          audioUrl: "pitch.mp3",
          baseUrl: "http://127.0.0.1:7860",
          spendCapUsd: 0.5,
        }),
      }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(okRes.status).toBe(200);
    const okData = await okRes.json();
    expect(okData.dryRun).toBe(false);
    expect(okData.taskId).toBe("wangp-route-1");
    expect(okData.estimate.localZeroCost).toBe(true);
  });

  it("attaches opt-in lipSyncPlan on POST /api/project/[id]/dub without breaking default response", async () => {
    // Mock LLM translation call inside translateShots (expects JSON string array)
    globalThis.fetch = vi.fn(async () =>
      jsonResp({
        choices: [
          {
            message: {
              content: JSON.stringify(["This serum is incredible!"]),
            },
          },
        ],
      })
    ) as unknown as typeof fetch;

    // Without reSyncLips: exact backward-compatible response without lipSyncPlan
    const plainDubRes = await dubPost(
      new NextRequest(`http://localhost/api/project/${projectId}/dub`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetLang: "ja",
          llmConfig: { baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "gpt-4o-mini" },
        }),
      }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(plainDubRes.status).toBe(200);
    const plainDubData = await plainDubRes.json();
    expect(plainDubData.lipSyncPlan).toBeUndefined();

    // With opt-in reSyncLips: attaches dry-run lipSyncPlan
    const dubRes = await dubPost(
      new NextRequest(`http://localhost/api/project/${projectId}/dub`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetLang: "en",
          llmConfig: { baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", model: "gpt-4o-mini" },
          reSyncLips: {
            enabled: true,
            provider: "fal-ai",
            model: "fal-ai/latentsync",
            spendCapUsd: 5,
          },
        }),
      }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(dubRes.status).toBe(200);
    const dubData = await dubRes.json();
    expect(dubData.targetLang).toBe("en");
    expect(dubData.lipSyncPlan).toBeDefined();
    expect(dubData.lipSyncPlan.mode).toBe("video_redub_lipsync");
    expect(dubData.lipSyncPlan.provider).toBe("fal-ai");
    expect(dubData.lipSyncPlan.model).toBe("fal-ai/latentsync");
    expect(dubData.lipSyncPlan.recommendedEndpoint).toBe(`/api/project/${projectId}/lipsync`);
    expect(buildLipSyncPlan({ mode: "video_redub_lipsync", provider: "comfyui", durationSec: 40 }).localZeroCost).toBe(true);
  });
});
