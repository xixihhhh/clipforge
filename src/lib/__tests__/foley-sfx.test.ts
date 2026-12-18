// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  FOLEY_MODELS,
  buildComfyFoleyWorkflow,
  buildProductFoleyPrompt,
  checkFoleySpendCap,
  estimateFoleyCostUsd,
  generateFoleySfx,
  inferProductFoleyCategory,
  listFoleyModels,
  resolveFoleyModel,
  submitFoleyTask,
} from "@/lib/providers/foley-sfx";

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Product Foley Prompt Builder (e-commerce acoustic cues)", () => {
  it("auto-infers commerce categories from both English and Chinese product descriptions", () => {
    expect(inferProductFoleyCategory("Sparkling cold brew coffee pour")).toBe("beverage");
    expect(inferProductFoleyCategory("高浓度玻色因抗老精华滴管瓶")).toBe("skincare");
    expect(inferProductFoleyCategory("Luxury magnetic gift box unboxing")).toBe("unboxing");
    expect(inferProductFoleyCategory("重磅纯棉连衣裙穿搭展示")).toBe("apparel");
    expect(inferProductFoleyCategory("高速吹风机按钮启动")).toBe("appliance");
    expect(inferProductFoleyCategory("Mystery widget")).toBe("general");
  });

  it("builds category-specific prompts with tactile cues, intensity presets, and speech-free negative prompts", () => {
    const bev = buildProductFoleyPrompt({
      category: "beverage",
      productName: "Yuzu Sparkling Water",
      actionDescription: "opening chilled aluminum can and pouring over ice",
      intensity: "asmr",
    });
    expect(bev.category).toBe("beverage");
    expect(bev.prompt).toContain("ASMR");
    expect(bev.prompt).toContain("fizz");
    expect(bev.prompt).toContain("Yuzu Sparkling Water");
    expect(bev.negativePrompt).toContain("human speech");
    expect(bev.recommendedMixDb).toBe(-9);

    const skincare = buildProductFoleyPrompt({
      productName: "玻色因修护精华",
      intensity: "subtle",
    });
    expect(skincare.category).toBe("skincare");
    expect(skincare.prompt).toContain("pump click");
    expect(skincare.recommendedMixDb).toBe(-17);

    const unboxing = buildProductFoleyPrompt({ category: "unboxing" });
    expect(unboxing.prompt).toContain("tissue paper crinkle");

    const apparel = buildProductFoleyPrompt({ category: "apparel" });
    expect(apparel.prompt).toContain("fabric rustle");

    const appliance = buildProductFoleyPrompt({ category: "appliance" });
    expect(appliance.prompt).toContain("button click");
    expect(appliance.prompt).toContain("motor hum");
  });
});

describe("Foley model catalog, cost estimator, spend-cap & SSRF guard", () => {
  it("lists MMAudio (fal/Replicate/ComfyUI/WanGP) and HunyuanVideo-Foley (ComfyUI)", () => {
    expect(FOLEY_MODELS).toHaveLength(5);
    expect(listFoleyModels({ engine: "mmaudio" }).map((m) => m.provider)).toEqual([
      "fal-ai",
      "replicate",
      "comfyui",
      "wangp",
    ]);
    expect(listFoleyModels({ engine: "hunyuanvideo-foley" }).map((m) => m.id)).toEqual([
      "comfyui/hunyuanvideo-foley",
    ]);
    expect(() =>
      resolveFoleyModel({ provider: "fal-ai", engine: "hunyuanvideo-foley" })
    ).toThrow(/不支持平台 fal-ai/);
  });

  it("estimates cloud vs $0 local costs accurately and enforces spend cap before network call", async () => {
    const falEst = estimateFoleyCostUsd({ provider: "fal-ai", durationSec: 10 });
    expect(falEst.localZeroCost).toBe(false);
    expect(falEst.estimatedUsd).toBeCloseTo(0.05, 4);

    const repEst = estimateFoleyCostUsd({ provider: "replicate", durationSec: 10 });
    expect(repEst.estimatedUsd).toBeCloseTo(0.08, 4);

    const localEst = estimateFoleyCostUsd({
      provider: "comfyui",
      engine: "hunyuanvideo-foley",
      durationSec: 15,
    });
    expect(localEst).toMatchObject({ localZeroCost: true, estimatedUsd: 0, maxUsd: 0 });
    expect(checkFoleySpendCap(localEst, 0.01).allowed).toBe(true);
    expect(checkFoleySpendCap(repEst, 0.05, false).allowed).toBe(false);
    expect(checkFoleySpendCap(repEst, 0.05, true).allowed).toBe(true);

    const fetchSpy = vi.fn();
    await expect(
      submitFoleyTask(
        {
          provider: "replicate",
          videoUrl: "https://cdn.example/clip.mp4",
          durationSec: 10,
          spendCapUsd: 0.05,
        },
        { apiKey: "rep-token", fetchImpl: fetchSpy as unknown as typeof fetch }
      )
    ).rejects.toThrow(/exceeds spend cap/);

    await expect(
      submitFoleyTask(
        {
          provider: "comfyui",
          engine: "hunyuanvideo-foley",
          videoUrl: "clip.mp4",
        },
        { baseUrl: "http://169.254.169.254", fetchImpl: fetchSpy as unknown as typeof fetch }
      )
    ).rejects.toThrow(/禁止/);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Tactile Foley SFX mocked end-to-end adapters", () => {
  it("runs fal.ai MMAudio v2 submit → status → audio/video result", async () => {
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url === "https://queue.fal.run/fal-ai/mmaudio-v2") {
        expect(new Headers(init.headers).get("Authorization")).toBe("Key fal-key");
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        expect(body.video_url).toBe("https://cdn.example/pour.mp4");
        expect(String(body.prompt)).toContain("fizz");
        return jsonResp({
          request_id: "mmaudio-1",
          status_url: "https://queue.fal.run/fal-ai/mmaudio-v2/requests/mmaudio-1/status",
          response_url: "https://queue.fal.run/fal-ai/mmaudio-v2/requests/mmaudio-1",
        });
      }
      if (url.endsWith("/status")) return jsonResp({ status: "COMPLETED" });
      if (url.endsWith("/requests/mmaudio-1")) {
        return jsonResp({
          video: { url: "https://fal.media/out/pour_with_foley.mp4" },
          audio: { url: "https://fal.media/out/pour_foley.wav" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const out = await generateFoleySfx(
      {
        provider: "fal-ai",
        videoUrl: "https://cdn.example/pour.mp4",
        category: "beverage",
        productName: "Sparkling Espresso Tonic",
      },
      { apiKey: "fal-key", fetchImpl: fakeFetch },
      { intervalMs: 0, maxAttempts: 4 }
    );
    expect(out.status).toBe("completed");
    expect(out.audioUrl).toBe("https://fal.media/out/pour_foley.wav");
    expect(out.videoWithAudioUrl).toBe("https://fal.media/out/pour_with_foley.mp4");
  });

  it("runs Replicate zsxkib/mmaudio prediction lifecycle", async () => {
    let polls = 0;
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url === "https://api.replicate.com/v1/models/zsxkib/mmaudio/predictions") {
        expect(new Headers(init.headers).get("Authorization")).toBe("Bearer rep-key");
        return jsonResp({ id: "pred-foley-7" });
      }
      if (url === "https://api.replicate.com/v1/predictions/pred-foley-7") {
        polls += 1;
        if (polls === 1) return jsonResp({ id: "pred-foley-7", status: "processing" });
        return jsonResp({
          id: "pred-foley-7",
          status: "succeeded",
          output: "https://replicate.delivery/unboxing_foley.mp4",
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const out = await generateFoleySfx(
      {
        provider: "replicate",
        videoUrl: "https://cdn.example/unbox.mp4",
        category: "unboxing",
      },
      { apiKey: "rep-key", fetchImpl: fakeFetch },
      { intervalMs: 0, maxAttempts: 5 }
    );
    expect(polls).toBe(2);
    expect(out.videoWithAudioUrl).toBe("https://replicate.delivery/unboxing_foley.mp4");
  });

  it("runs local ComfyUI HunyuanVideo-Foley ($0) and WanGP MMAudio ($0) with redirect:'error'", async () => {
    const graph = buildComfyFoleyWorkflow("hunyuanvideo-foley", {
      videoUrl: "serum.mp4",
      prompt: "skincare pump click",
      negativePrompt: "human speech",
      durationSec: 6,
      cfgStrength: 4.5,
      steps: 25,
      seed: 11,
    });
    expect(graph["2"].class_type).toBe("HunyuanVideoFoleyLoader");

    const comfyFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      expect(init?.redirect).toBe("error");
      if (init?.method === "POST" && url === "http://127.0.0.1:8188/prompt") {
        const body = JSON.parse(String(init.body)) as { prompt: Record<string, { class_type: string }> };
        expect(body.prompt["3"].class_type).toBe("HunyuanVideoFoleySampler");
        return jsonResp({ prompt_id: "hy-foley-1" });
      }
      if (url === "http://127.0.0.1:8188/history/hy-foley-1") {
        return jsonResp({
          "hy-foley-1": {
            status: { status_str: "success", completed: true },
            outputs: { "4": { audio: [{ filename: "serum_foley.wav", type: "output" }] } },
          },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const comfyRes = await generateFoleySfx(
      {
        provider: "comfyui",
        engine: "hunyuanvideo-foley",
        videoUrl: "serum.mp4",
        category: "skincare",
      },
      { baseUrl: "http://127.0.0.1:8188", fetchImpl: comfyFetch },
      { intervalMs: 0, maxAttempts: 3 }
    );
    expect(comfyRes.estimate.localZeroCost).toBe(true);
    expect(comfyRes.audioUrl).toBe("http://127.0.0.1:8188/view?filename=serum_foley.wav&subfolder=&type=output");

    const wangpFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      expect(init?.redirect).toBe("error");
      if (init?.method === "POST" && url === "http://127.0.0.1:7860/api/v1/generate") {
        return jsonResp({
          task_id: "wangp-mma-1",
          status: "completed",
          audio_url: "http://127.0.0.1:7860/out/fabric_foley.wav",
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const wangpRes = await generateFoleySfx(
      {
        provider: "wangp",
        videoUrl: "dress.mp4",
        category: "apparel",
      },
      { baseUrl: "http://127.0.0.1:7860", fetchImpl: wangpFetch },
      { intervalMs: 0, maxAttempts: 2 }
    );
    expect(wangpRes.audioUrl).toBe("http://127.0.0.1:7860/out/fabric_foley.wav");
  });
});
