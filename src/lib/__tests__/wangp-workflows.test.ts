// @vitest-environment node
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import {
  BUILTIN_COMFY_WORKFLOWS,
  LocalVideoProvider,
  inferLocalVideoBackend,
  listBuiltinComfyWorkflows,
  loadBuiltinComfyWorkflow,
  type BuiltinComfyWorkflowId,
} from "@/lib/providers/local-video";
import { createProvider } from "@/lib/providers";

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Turnkey E-Commerce ComfyUI Workflow Packs (workflows/comfyui/)", () => {
  const expectedIds: BuiltinComfyWorkflowId[] = [
    "product-cutout-relight",
    "apparel-virtual-tryon",
    "product-swap-vace-i2v",
    "presenter-infinitetalk-lipsync",
  ];

  it("lists all 4 turnkey workflow packs with metadata and README on disk", () => {
    const listed = listBuiltinComfyWorkflows();
    expect(listed.map((w) => w.id)).toEqual(expectedIds);
    expect(BUILTIN_COMFY_WORKFLOWS).toHaveLength(4);
    expect(existsSync(join(process.cwd(), "workflows", "comfyui", "README.md"))).toBe(true);

    for (const meta of listed) {
      const p = join(process.cwd(), "workflows", "comfyui", meta.file);
      expect(existsSync(p)).toBe(true);
      const parsed = JSON.parse(readFileSync(p, "utf8")) as Record<string, { class_type?: string; inputs?: unknown }>;
      expect(Object.keys(parsed).length).toBeGreaterThan(3);
      for (const node of Object.values(parsed)) {
        expect(typeof node.class_type).toBe("string");
        expect(node.inputs && typeof node.inputs === "object").toBe(true);
      }
    }
  });

  it("loads every workflow pack cleanly and resolves all default placeholders with typed values", () => {
    for (const id of expectedIds) {
      const graph = loadBuiltinComfyWorkflow(id);
      const serialized = JSON.stringify(graph);
      // Zero unresolved {{...}} placeholders after default parameter substitution
      expect(serialized).not.toMatch(/\{\{[A-Z0-9_]+\}\}/);
    }
  });

  it("substitutes custom parameters cleanly across all 4 workflow packs", () => {
    const relight = loadBuiltinComfyWorkflow("product-cutout-relight", {
      IMAGE: "bottle_raw.png",
      PROMPT: "Warm golden hour vanity lighting",
      LIGHTING_DIRECTION: "right",
      WIDTH: 768,
      HEIGHT: 1024,
      SEED: 777,
    });
    expect(relight["1"].inputs.image).toBe("bottle_raw.png");
    expect(relight["6"].inputs.text).toBe("Warm golden hour vanity lighting");
    expect(relight["8"].inputs).toMatchObject({ direction: "right", width: 768, height: 1024 });
    expect(relight["12"].inputs.seed).toBe(777);

    const tryon = loadBuiltinComfyWorkflow("apparel-virtual-tryon", {
      MODEL_IMAGE: "host.png",
      GARMENT_IMAGE: "linen_shirt.png",
      CLOTH_TYPE: "overall",
      STEPS: 25,
    });
    expect(tryon["1"].inputs.image).toBe("host.png");
    expect(tryon["2"].inputs.image).toBe("linen_shirt.png");
    expect(tryon["5"].inputs.cloth_type).toBe("overall");
    expect(tryon["6"].inputs).toMatchObject({ mixed_precision: "fp16", steps: 25 });

    const vace = loadBuiltinComfyWorkflow("product-swap-vace-i2v", {
      IMAGE: "serum_packshot.png",
      SCENE_IMAGE: "bathroom_shelf.png",
      FRAMES: 121,
      FPS: 24,
      STRENGTH: 0.95,
    });
    expect(vace["4"].inputs.image).toBe("serum_packshot.png");
    expect(vace["5"].inputs.image).toBe("bathroom_shelf.png");
    expect(vace["8"].inputs).toMatchObject({ length: 121, strength: 0.95 });
    expect(vace["12"].inputs.frame_rate).toBe(24);

    const lipsync = loadBuiltinComfyWorkflow("presenter-infinitetalk-lipsync", {
      IMAGE: "founder_portrait.png",
      AUDIO: "pitch_60s.mp3",
      MODEL: "infinitetalk_14b_fp8.safetensors",
      AUDIO_SCALE: 1.15,
    });
    expect(lipsync["1"].inputs.image).toBe("founder_portrait.png");
    expect(lipsync["2"].inputs.audio_file).toBe("pitch_60s.mp3");
    expect(lipsync["8"].inputs.audio_scale).toBe(1.15);
  });

  it("rejects unknown or path-traversal workflow IDs", () => {
    expect(() => loadBuiltinComfyWorkflow("nonexistent")).toThrow(/未知的内置 ComfyUI 工作流/);
    expect(() => loadBuiltinComfyWorkflow("../../package.json")).toThrow(/未知的内置 ComfyUI 工作流/);
  });

  it("submits a built-in workflowId directly via LocalVideoProvider(comfyui)", async () => {
    const fetchMock: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/prompt")) {
        const body = JSON.parse(String(init?.body)) as { prompt: Record<string, { inputs: Record<string, unknown> }> };
        expect(body.prompt["4"].inputs.image).toBe("hero_cream.png");
        expect(body.prompt["6"].inputs.text).toBe("Slow studio push-in on serum jar");
        return jsonResp({ prompt_id: "wf-job-1" });
      }
      if (url.includes("/history/wf-job-1")) {
        return jsonResp({
          "wf-job-1": {
            status: { status_str: "success", completed: true },
            outputs: { "12": { videos: [{ filename: "vace_out.mp4", type: "output" }] } },
          },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const provider = new LocalVideoProvider({
      backend: "comfyui",
      baseUrl: "http://127.0.0.1:8188",
      fetchImpl: fetchMock,
    });

    const result = await provider.generateVideo(
      {
        modelId: "comfyui/wan2.2-i2v",
        mode: "image-to-video",
        prompt: "Slow studio push-in on serum jar",
        extra: {
          workflowId: "product-swap-vace-i2v",
          workflowParams: { IMAGE: "hero_cream.png" },
        },
      },
      { interval: 0, maxAttempts: 3 }
    );

    expect(result.videoUrls).toEqual([
      "http://127.0.0.1:8188/view?filename=vace_out.mp4&subfolder=&type=output",
    ]);
  });
});

describe("WanGP ('GPU Poor' 6–12GB VRAM) local backend routing & lifecycle", () => {
  it("infers wangp backend from explicit flag, wangp/* model IDs, or URL path and lists all 5 WanGP models", async () => {
    expect(inferLocalVideoBackend("http://127.0.0.1:7860", { backend: "wangp" })).toBe("wangp");
    expect(inferLocalVideoBackend("http://127.0.0.1:7860", { modelId: "wangp/wan2.2-i2v" })).toBe("wangp");
    expect(inferLocalVideoBackend("http://127.0.0.1:7860/wangp")).toBe("wangp");
    expect(inferLocalVideoBackend("http://127.0.0.1:8000", { backend: "ltx25" })).toBe("ltx-2.5");

    const provider = createProvider({
      name: "local-video",
      apiKey: "",
      baseUrl: "http://127.0.0.1:7860/wangp",
      extra: { backend: "wangp" },
    });
    expect(provider).toBeInstanceOf(LocalVideoProvider);
    expect(provider.displayName).toContain("WanGP");

    const models = await provider.listModels("video");
    const ids = models.map((m) => m.id);
    for (const id of [
      "wangp/wan2.2-i2v",
      "wangp/ltx-2.5",
      "wangp/minimax-h3",
      "wangp/infinitetalk",
      "wangp/mmaudio",
    ]) {
      expect(ids).toContain(id);
    }
  });

  it("executes async WanGP POST /api/v1/generate → GET /api/v1/tasks/:id with low-VRAM offload defaults", async () => {
    let polls = 0;
    const fetchMock: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      expect(init?.redirect).toBe("error");

      if (method === "POST" && url === "http://127.0.0.1:7860/api/v1/generate") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        expect(body).toMatchObject({
          model: "wan2.2-i2v",
          prompt: "Rotating cold-brew bottle with condensation",
          image_url: "bottle.png",
          vram_profile: "low-vram-6gb",
          quantization: "int8",
          offload_model: true,
        });
        return jsonResp({ task_id: "wangp-42", status: "queued" });
      }

      if (method === "GET" && url === "http://127.0.0.1:7860/api/v1/tasks/wangp-42") {
        polls += 1;
        if (polls === 1) return jsonResp({ task_id: "wangp-42", status: "processing", progress: 60 });
        return jsonResp({
          task_id: "wangp-42",
          status: "completed",
          output_url: "http://127.0.0.1:7860/outputs/wangp-42.mp4",
        });
      }

      return new Response("Not Found", { status: 404 });
    });

    const provider = new LocalVideoProvider({
      backend: "wangp",
      baseUrl: "http://127.0.0.1:7860",
      vramProfile: "low-vram-6gb",
      fetchImpl: fetchMock,
    });

    const res = await provider.generateVideo(
      {
        modelId: "wangp/wan2.2-i2v",
        mode: "image-to-video",
        prompt: "Rotating cold-brew bottle with condensation",
        firstFrameUrl: "bottle.png",
        duration: 5,
      },
      { interval: 0, maxAttempts: 5 }
    );

    expect(polls).toBe(2);
    expect(res.taskId).toBe("wangp-42");
    expect(res.videoUrls).toEqual(["http://127.0.0.1:7860/outputs/wangp-42.mp4"]);
  });

  it("handles synchronous WanGP InfiniteTalk / MMAudio responses", async () => {
    const fetchMock: typeof fetch = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body).toMatchObject({
        model: "infinitetalk",
        audio_url: "https://cdn.example/pitch.mp3",
      });
      return jsonResp({
        id: "wangp-sync-talk",
        status: "completed",
        video_url: "http://127.0.0.1:7860/outputs/presenter.mp4",
      });
    });

    const provider = new LocalVideoProvider({
      backend: "wangp",
      baseUrl: "http://127.0.0.1:7860/wangp",
      fetchImpl: fetchMock,
    });

    const res = await provider.generateVideo({
      modelId: "wangp/infinitetalk",
      mode: "image-to-video",
      prompt: "Friendly host explaining formula",
      firstFrameUrl: "presenter.png",
      referenceAudioUrls: ["https://cdn.example/pitch.mp3"],
    });

    expect(res.taskId).toBe("wangp-sync-talk");
    expect(res.hasAudio).toBe(true);
    expect(res.videoUrls).toEqual(["http://127.0.0.1:7860/outputs/presenter.mp4"]);
  });
});
