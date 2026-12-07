import { describe, it, expect, vi } from "vitest";
import {
  LocalVideoProvider,
  assertLocalVideoHostAllowed,
  classifyLocalVideoHost,
  injectComfyWorkflow,
  DEFAULT_COMFY_VIDEO_WORKFLOW,
  type ComfyWorkflowGraph,
} from "@/lib/providers/local-video";

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Explicit opt-in host validation (security boundary)", () => {
  it("classifies loopback, LAN, cloud metadata, and public hosts accurately", () => {
    expect(classifyLocalVideoHost("127.0.0.1")).toBe("loopback");
    expect(classifyLocalVideoHost("localhost")).toBe("loopback");
    expect(classifyLocalVideoHost("::1")).toBe("loopback");
    expect(classifyLocalVideoHost("192.168.1.42")).toBe("lan");
    expect(classifyLocalVideoHost("10.0.0.8")).toBe("lan");
    expect(classifyLocalVideoHost("172.20.10.2")).toBe("lan");
    expect(classifyLocalVideoHost("gpu-box.local")).toBe("lan");
    expect(classifyLocalVideoHost("169.254.169.254")).toBe("metadata_blocked");
    expect(classifyLocalVideoHost("0.0.0.0")).toBe("metadata_blocked");
    expect(classifyLocalVideoHost("metadata.google.internal")).toBe("metadata_blocked");
    expect(classifyLocalVideoHost("api.example.com")).toBe("public");
  });

  it("requires explicit baseUrl and blocks cloud metadata / unapproved public / disabled LAN", () => {
    expect(() => assertLocalVideoHostAllowed("")).toThrow(/显式配置 baseUrl/);
    expect(() => assertLocalVideoHostAllowed("http://169.254.169.254/latest")).toThrow(/禁止/);
    expect(() => assertLocalVideoHostAllowed("http://0.0.0.0:8188")).toThrow(/禁止/);
    expect(() => assertLocalVideoHostAllowed("file:///tmp/comfy")).toThrow(/http/);
    expect(() => assertLocalVideoHostAllowed("https://public.example.com")).toThrow(/拒绝公网主机/);
    expect(() => assertLocalVideoHostAllowed("http://192.168.1.50:8188", { allowLan: false })).toThrow(/局域网/);

    // Explicit opt-in succeeds for loopback, LAN, and opt-in remote
    expect(assertLocalVideoHostAllowed("http://127.0.0.1:8188/")).toEqual({
      normalizedBaseUrl: "http://127.0.0.1:8188",
      hostClass: "loopback",
    });
    expect(assertLocalVideoHostAllowed("http://192.168.1.50:8188")).toEqual({
      normalizedBaseUrl: "http://192.168.1.50:8188",
      hostClass: "lan",
    });
    expect(assertLocalVideoHostAllowed("https://gpu.example.com", { allowRemoteHost: true })).toEqual({
      normalizedBaseUrl: "https://gpu.example.com",
      hostClass: "public",
    });
  });
});

describe("ComfyUI workflow injection & end-to-end mocked lifecycle", () => {
  it("injectComfyWorkflow deep-clones template and injects prompt, negativePrompt, image, seed, dimensions", () => {
    const injected = injectComfyWorkflow(DEFAULT_COMFY_VIDEO_WORKFLOW, {
      modelId: "comfyui/ltx-2.5",
      mode: "image-to-video",
      prompt: "Macro espresso pour in warm kitchen light",
      negativePrompt: "blurry, watermark",
      firstFrameUrl: "product_hero.png",
      width: 720,
      height: 1280,
      duration: 4,
      fps: 24,
      seed: 1337,
    });

    // Original template untouched
    expect(DEFAULT_COMFY_VIDEO_WORKFLOW["1"].inputs.text).toBe("{{PROMPT}}");
    expect(injected["1"].inputs.text).toBe("Macro espresso pour in warm kitchen light");
    expect(injected["2"].inputs.text).toBe("blurry, watermark");
    expect(injected["3"].inputs.image).toBe("product_hero.png");
    expect(injected["4"].inputs).toMatchObject({ width: 720, height: 1280, length: 97 });
    expect(injected["5"].inputs.seed).toBe(1337);
  });

  it("supports custom pluggable workflow templates with explicit node mapping", () => {
    const customTemplate: ComfyWorkflowGraph = {
      "10": { class_type: "CustomPromptNode", inputs: { text: "old" } },
      "20": { class_type: "CustomImageLoader", inputs: { image: "old.png" } },
    };
    const injected = injectComfyWorkflow(
      customTemplate,
      {
        modelId: "comfyui/wan2.2-i2v",
        mode: "image-to-video",
        prompt: "Sleek bottle spin",
        firstFrameUrl: "bottle.png",
      },
      { promptNodeId: "10", imageNodeId: "20" }
    );
    expect(injected["10"].inputs.text).toBe("Sleek bottle spin");
    expect(injected["20"].inputs.image).toBe("bottle.png");
  });

  it("executes ComfyUI POST /prompt → poll GET /history/:id → download GET /view", async () => {
    let historyCalls = 0;
    const seenRequests: string[] = [];

    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      seenRequests.push(`${method} ${url}`);

      if (method === "POST" && url === "http://127.0.0.1:8188/prompt") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { prompt: ComfyWorkflowGraph };
        expect(body.prompt["1"].inputs.text).toBe("Product spin shot");
        return jsonResp({ prompt_id: "comfy-job-77" });
      }

      if (method === "GET" && url === "http://127.0.0.1:8188/history/comfy-job-77") {
        historyCalls++;
        if (historyCalls === 1) {
          return jsonResp({}); // still running
        }
        return jsonResp({
          "comfy-job-77": {
            status: { status_str: "success", completed: true },
            outputs: {
              "6": {
                gifs: [{ filename: "clipforge_0001.mp4", subfolder: "video", type: "output" }],
              },
            },
          },
        });
      }

      if (method === "GET" && url.startsWith("http://127.0.0.1:8188/view?")) {
        return new Response(Buffer.from("MP4-BINARY-DATA"), {
          status: 200,
          headers: { "Content-Type": "video/mp4" },
        });
      }

      return new Response("Not Found", { status: 404 });
    });

    const provider = new LocalVideoProvider({
      backend: "comfyui",
      baseUrl: "http://127.0.0.1:8188",
      fetchImpl: fakeFetch,
    });

    const result = await provider.generateVideo(
      {
        modelId: "comfyui/ltx-2.5",
        mode: "text-to-video",
        prompt: "Product spin shot",
        duration: 5,
      },
      { interval: 0, maxAttempts: 5 }
    );

    expect(result.taskId).toBe("comfy-job-77");
    expect(result.videoUrls).toEqual([
      "http://127.0.0.1:8188/view?filename=clipforge_0001.mp4&subfolder=video&type=output",
    ]);

    const downloaded = await provider.downloadComfyOutput({
      filename: "clipforge_0001.mp4",
      subfolder: "video",
      type: "output",
    });
    expect(Buffer.from(downloaded.bytes).toString("utf-8")).toBe("MP4-BINARY-DATA");
    expect(downloaded.contentType).toBe("video/mp4");
    expect(historyCalls).toBe(2);
    expect(seenRequests[0]).toBe("POST http://127.0.0.1:8188/prompt");
  });
});

describe("LTX-2.5 / FreeVideo OpenAI-compatible local endpoint", () => {
  it("handles asynchronous POST /v1/videos + GET /v1/videos/:id polling", async () => {
    let polls = 0;
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      if (method === "POST" && url === "http://192.168.1.25:8000/v1/videos") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(body).toMatchObject({
          model: "ltx-2.5-local",
          prompt: "Coffee steam rising",
          duration: 6,
          generate_audio: true,
        });
        return jsonResp({ id: "ltx-task-9", status: "queued" });
      }

      if (method === "GET" && url === "http://192.168.1.25:8000/v1/videos/ltx-task-9") {
        polls++;
        if (polls === 1) return jsonResp({ id: "ltx-task-9", status: "processing", progress: 45 });
        return jsonResp({
          id: "ltx-task-9",
          status: "completed",
          model: "ltx-2.5-local",
          video_url: "http://192.168.1.25:8000/files/ltx-task-9.mp4",
        });
      }

      return new Response("Not Found", { status: 404 });
    });

    const provider = new LocalVideoProvider({
      backend: "ltx-2.5",
      baseUrl: "http://192.168.1.25:8000/v1/videos",
      fetchImpl: fakeFetch,
    });

    const result = await provider.generateVideo(
      {
        modelId: "ltx-2.5-local",
        mode: "text-to-video",
        prompt: "Coffee steam rising",
        duration: 6,
        audioEnabled: true,
      },
      { interval: 0, maxAttempts: 5 }
    );

    expect(polls).toBe(2);
    expect(result.taskId).toBe("ltx-task-9");
    expect(result.videoUrls).toEqual(["http://192.168.1.25:8000/files/ltx-task-9.mp4"]);
  });

  it("handles synchronous POST /v1/video/generations returning data[0].url directly", async () => {
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe("http://localhost:7860/v1/video/generations");
      expect(init?.method).toBe("POST");
      return jsonResp({
        id: "freevideo-sync-1",
        data: [{ url: "http://localhost:7860/out/demo.mp4" }],
      });
    });

    const provider = new LocalVideoProvider({
      backend: "freevideo",
      baseUrl: "http://localhost:7860/v1",
      fetchImpl: fakeFetch,
    });

    const result = await provider.generateVideo({
      modelId: "freevideo-local",
      mode: "text-to-video",
      prompt: "Unboxing sneakers",
      duration: 5,
    });

    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(result.taskId).toBe("freevideo-sync-1");
    expect(result.videoUrls).toEqual(["http://localhost:7860/out/demo.mp4"]);
  });
});
