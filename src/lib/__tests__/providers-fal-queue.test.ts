// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { toEditVariant } from "@/lib/gen-params";
import { FalAIProvider } from "@/lib/providers/fal-ai";

const requestId = "request-123";
const baseUrl = "https://queue.fal.run";
const imageUrl = "https://assets.example.invalid/result.png";
const videoUrl = "https://assets.example.invalid/result.mp4";

// This fixture accepts application-scoped GETs and full endpoint POSTs, as the
// queue API does. Incorrect operation-scoped GETs reproduce issue #43's 405.
function mockQueue(
  appId: string,
  result: Record<string, unknown>,
  options: {
    endpointId?: string;
    states?: string[];
    baseUrl?: string;
  } = {},
) {
  const origin = options.baseUrl ?? baseUrl;
  const states = [...(options.states ?? ["COMPLETED"])];
  let lastState = "COMPLETED";
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    let body: unknown;
    if (method === "POST" && url === `${origin}/${options.endpointId}`) {
      body = { request_id: requestId };
    } else if (method === "GET" && url === `${origin}/${appId}/requests/${requestId}/status`) {
      lastState = states.shift() ?? lastState;
      body = { request_id: requestId, status: lastState, progress: 25 };
    } else if (method === "GET" && url === `${origin}/${appId}/requests/${requestId}`) {
      body = result;
    } else {
      return new Response("Wrong queue route", { status: 405, statusText: "Method Not Allowed" });
    }
    return new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

class ImmediatePollingProvider extends FalAIProvider {
  protected override sleep(): Promise<void> {
    return Promise.resolve();
  }
}

function provider(origin = baseUrl) {
  return new ImmediatePollingProvider({ name: "fal-ai", apiKey: "test-key", baseUrl: origin });
}

afterEach(() => vi.unstubAllGlobals());

describe("FalAIProvider queue application routes", () => {
  it.each([
    ["bytedance/seedance-2.5/text-to-video", "bytedance/seedance-2.5", "video"],
    ["bytedance/seedance-2.5/image-to-video", "bytedance/seedance-2.5", "video"],
    ["openai/gpt-image-2/image-to-image", "openai/gpt-image-2", "image"],
    ["fal-ai/kling-video/v3/pro/text-to-video", "fal-ai/kling-video", "video"],
    ["fal-ai/flux/schnell", "fal-ai/flux", "image"],
    ["workflows/example/storyboard/render", "workflows/example/storyboard", "image"],
    ["comfy/example/workflow/api/render", "comfy/example/workflow", "image"],
    ["workflows/example/storyboard", "workflows/example/storyboard", "image"],
    ["comfy/example/workflow", "comfy/example/workflow", "image"],
    ["openai/gpt-image-2", "openai/gpt-image-2", "image"],
    ["fal-ai/flux-2-pro", "fal-ai/flux-2-pro", "image"],
  ] as const)("retrieves %s without changing its saved model ID", async (modelId, appId, media) => {
    const result = media === "video" ? { video: { url: videoUrl } } : { images: [{ url: imageUrl }] };
    const fetchMock = mockQueue(appId, result);
    const taskId = `${modelId}::${requestId}`;

    const status = await provider().getTaskStatus(taskId);

    expect(status).toMatchObject({
      taskId,
      status: "completed",
      result: {
        taskId,
        modelId,
        ...(media === "video" ? { videoUrls: [videoUrl] } : { imageUrls: [imageUrl] }),
      },
    });
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`${baseUrl}/${appId}/requests/${requestId}/status`, "GET"],
      [`${baseUrl}/${appId}/requests/${requestId}`, "GET"],
    ]);
  });

  it.each([
    ["IN_QUEUE", "pending"],
    ["IN_PROGRESS", "processing"],
    ["FAILED", "failed"],
  ] as const)("queries %s without requesting a result", async (remoteStatus, status) => {
    const fetchMock = mockQueue("bytedance/seedance-2.5", {}, { states: [remoteStatus] });
    const taskId = `bytedance/seedance-2.5/text-to-video::${requestId}`;

    await expect(provider().getTaskStatus(taskId)).resolves.toEqual({ taskId, status, progress: 25 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["fal-ai/flux/dev", "fal-ai/flux"],
    ["custom-model", "custom-model"],
  ])("keeps the configured gateway prefix and authentication for %s", async (modelId, appId) => {
    const origin = "https://gateway.example.invalid/fal";
    const fetchMock = mockQueue(appId, { images: [{ url: imageUrl }] }, { baseUrl: origin });

    await provider(origin).getTaskStatus(`${modelId}::${requestId}`);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/${appId}/requests/${requestId}/status`,
      `${origin}/${appId}/requests/${requestId}`,
    ]);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Key test-key" });
  });

  it.each(["openai/gpt-image-2/edit", "openai/gpt-image-2/image-to-image"])("submits %s to fal's edit endpoint exactly once", async (selectedId) => {
    const modelId = "openai/gpt-image-2/edit";
    const fetchMock = mockQueue("openai/gpt-image-2", { images: [{ url: imageUrl }] }, { endpointId: modelId });
    const referenceImageUrl = "https://assets.example.invalid/source.png";

    const result = await provider().generateImage({
      modelId: selectedId, mode: "image-to-image", prompt: "replace background", referenceImageUrl,
    });

    expect(result).toMatchObject({ modelId, taskId: `${modelId}::${requestId}`, imageUrls: [imageUrl] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe(`${baseUrl}/${modelId}`);
    expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({
      prompt: "replace background", image_urls: [referenceImageUrl],
    });
  });

  it("submits a video to its full operation endpoint exactly once", async () => {
    const modelId = "bytedance/seedance-2.5/text-to-video";
    const fetchMock = mockQueue("bytedance/seedance-2.5", { video: { url: videoUrl } }, { endpointId: modelId });

    const result = await provider().generateVideo({
      modelId, mode: "text-to-video", prompt: "a rotating product", duration: 5,
    });

    expect(result).toMatchObject({ modelId, taskId: `${modelId}::${requestId}`, videoUrls: [videoUrl] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe(`${baseUrl}/${modelId}`);
    expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({ prompt: "a rotating product", duration: 5 });
  });

  it("resumes a saved task through pending and processing without another submission", async () => {
    const fetchMock = mockQueue("bytedance/seedance-2.5", { video: { url: videoUrl } }, {
      states: ["IN_QUEUE", "IN_PROGRESS", "COMPLETED"],
    });
    const taskId = `bytedance/seedance-2.5/text-to-video::${requestId}`;

    const status = await provider().waitForTask(taskId, { interval: 0, maxAttempts: 3 });

    expect(status).toMatchObject({ taskId, status: "completed", result: { videoUrls: [videoUrl] } });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
  });

  it("rejects a malformed saved task ID before making a request", async () => {
    const fetchMock = mockQueue("fal-ai/flux", {});

    await expect(provider().getTaskStatus("missing-separator")).rejects.toMatchObject({ code: "INVALID_TASK_ID" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("fal queue terminal errors (#44)", () => {
  const taskId = "openai/gpt-image-2::job";

  it("returns the model's rejection without repolling or echoing the input", async () => {
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/status")
      ? Response.json({ status: "COMPLETED" })
      : Response.json({ detail: [{ type: "content_policy_violation", msg: "Policy check failed", input: "private prompt" }] }, { status: 422 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(provider().waitForTask(taskId)).rejects.toMatchObject({ code: "TASK_FAILED", taskId,
      message: expect.stringMatching(/^任务失败: .*content_policy_violation.*Policy check failed$/) });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports a failure declared by a COMPLETED status without fetching a result", async () => {
    const fetchMock = vi.fn(async () => Response.json({ status: "COMPLETED", error: "Generation rejected" }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(provider().getTaskStatus(taskId)).resolves.toMatchObject({ status: "failed", error: "Generation rejected" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("preserves recovery when the result lookup fails without a model rejection", async () => {
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/status")
      ? Response.json({ status: "COMPLETED" })
      : Response.json({ detail: "Invalid gateway route" }, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(provider().waitForTask(taskId)).rejects.toMatchObject({ code: "STATUS_UNKNOWN", taskId });
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });
});

it("selects the published fal edit endpoint for product redraws", () => {
  expect(toEditVariant("openai/gpt-image-2")).toBe("openai/gpt-image-2/edit");
});

describe("fal GPT Image 2.6 Flare", () => {
  const application = "openai/gpt-image-2.6";
  const catalogId = application + "/flare/text-to-image";
  const editId = application + "/flare/edit";

  it.each([
    { references: [] as string[], endpoint: catalogId },
    { references: ["https://example.invalid/product.png", "https://example.invalid/presenter.png"], endpoint: editId },
  ])("uses the selected model for $endpoint", async ({ references, endpoint }) => {
    const catalog = await provider().listModels("image");
    expect(catalog[0].id).toBe("openai/gpt-image-2");
    const selected = catalog.find(model => model.id === catalogId);
    expect(selected?.modes).toEqual(["text-to-image", "image-to-image"]);

    const fetchMock = mockQueue(application, { images: [{ url: imageUrl }] }, { endpointId: endpoint });
    const result = await provider().generateImage({
      modelId: selected!.id, mode: references.length ? "image-to-image" : "text-to-image",
      prompt: "Create a product photo", referenceImageUrls: references,
      width: 1080, height: 1920, seed: 42, guidanceScale: 4, steps: 10, negativePrompt: "noise",
    });
    expect(result).toMatchObject({ modelId: endpoint, imageUrls: [imageUrl] });
    const posts = fetchMock.mock.calls.filter(([, request]) => request?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0][1]?.body))).toEqual({
      prompt: "Create a product photo", image_size: { width: 1088, height: 1920 }, num_images: 1,
      ...(references.length > 0 && { image_urls: references }),
    });
  });

  it("rejects an unsupported output count before submitting", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(provider().generateImage({
      modelId: catalogId, mode: "text-to-image", prompt: "product", count: 11,
    })).rejects.toMatchObject({ code: "BAD_PARAMETER" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([0, 17])("rejects %i references for an edit before making a paid request", async count => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(provider().generateImage({
      modelId: catalogId, mode: "image-to-image", prompt: "product", referenceImageUrls: Array(count).fill(imageUrl),
    })).rejects.toMatchObject({ code: "BAD_REFERENCE" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("fal 2026-12 frontline video catalog (MAGI-2.5, MAGI-2, Muse Video 2, Veo 3.1, Wan 3.0, Vidu Q3, LTX-2, Kling V4)", () => {
  it("lists all 2026-12 frontline models with active/legacy lifecycle metadata", async () => {
    const videos = await provider().listModels("video");
    const ids = videos.map((m) => m.id);
    for (const required of [
      "alibaba/happy-wan/text-to-video",
      "alibaba/happy-wan/image-to-video",
      "sand-ai/magi-2.5/text-to-video",
      "sand-ai/magi-2.5/image-to-video",
      "sand-ai/magi-2.5/reference-to-video",
      "sand-ai/magi-2/text-to-video",
      "sand-ai/magi-2/image-to-video",
      "sand-ai/magi-2/reference-to-video",
      "meta/muse-video-2/text-to-video",
      "meta/muse-video-2/image-to-video",
      "meta/muse-video-2/continue-video",
      "fal-ai/veo3.1",
      "fal-ai/veo3.1/fast",
      "alibaba/wan-3.0/text-to-video",
      "alibaba/wan-3.0/image-to-video",
      "fal-ai/vidu/q3/text-to-video",
      "fal-ai/vidu/q3/image-to-video",
      "fal-ai/ltx-2.5/text-to-video/fast",
      "fal-ai/ltx-2.5/text-to-video/pro",
      "fal-ai/ltx-2/text-to-video/fast",
      "fal-ai/kling/v4/pro/image-to-video",
    ]) {
      expect(ids, `missing ${required}`).toContain(required);
      expect(videos.find((m) => m.id === required)).toMatchObject({ lifecycle: "active", asOf: "2027-01-02" });
    }
    expect(videos.find((m) => m.id === "fal-ai/veo3")).toMatchObject({ lifecycle: "legacy", replacementModelId: "fal-ai/veo3.1" });
  });

  it("maps MAGI-2.5 (up to 50 img + 10 vid + 10 aud = 70 refs, 1080p 25fps) and shorthand alias accurately", async () => {
    const endpoint = "sand-ai/magi-2.5/reference-to-video";
    const fetchMock = mockQueue("sand-ai/magi-2.5", { video: { url: videoUrl } }, { endpointId: endpoint });
    const imgs = Array.from({ length: 50 }, (_, i) => `https://assets.example.invalid/i-${i}.png`);
    const vids = Array.from({ length: 10 }, (_, i) => `https://assets.example.invalid/v-${i}.mp4`);
    const auds = Array.from({ length: 10 }, (_, i) => `https://assets.example.invalid/a-${i}.mp3`);

    const result = await provider().generateVideo({
      modelId: "magi-2.5",
      mode: "video-to-video",
      prompt: "Commercial spot with dialogue and foley",
      duration: 30,
      width: 2560,
      height: 1080,
      audioEnabled: true,
      referenceImageUrls: imgs,
      referenceVideoUrls: vids,
      referenceAudioUrls: auds,
    });
    expect(result).toMatchObject({ modelId: endpoint, videoUrls: [videoUrl] });
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(post?.[0]).toBe(`${baseUrl}/${endpoint}`);
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      resolution: "1080p",
      fps: 25,
      aspect_ratio: "21:9",
      duration: 30,
      generate_audio: true,
    });

    // Rejects 51 reference images before making any billable call
    const rejectMock = vi.fn();
    vi.stubGlobal("fetch", rejectMock);
    await expect(provider().generateVideo({
      modelId: endpoint,
      mode: "video-to-video",
      prompt: "too many refs",
      duration: 10,
      referenceImageUrls: [...imgs, "https://assets.example.invalid/extra.png"],
    })).rejects.toMatchObject({ code: "REF_LIMIT_EXCEEDED" });
    expect(rejectMock).not.toHaveBeenCalled();
  });

  it("validates MAGI-2 (20 mixed refs) and Muse Video 2 (720p 24fps, 20 refs) + Veo 3.1 / LTX-2 / Kling V4 routes", async () => {
    // MAGI-2 rejects 21 mixed refs pre-billing
    const rejectMock = vi.fn();
    vi.stubGlobal("fetch", rejectMock);
    await expect(provider().generateVideo({
      modelId: "sand-ai/magi-2/reference-to-video",
      mode: "video-to-video",
      prompt: "over limit",
      duration: 10,
      referenceImageUrls: Array.from({ length: 15 }, (_, i) => `https://assets.example.invalid/i-${i}.png`),
      referenceVideoUrls: Array.from({ length: 6 }, (_, i) => `https://assets.example.invalid/v-${i}.mp4`),
    })).rejects.toMatchObject({ code: "REF_LIMIT_EXCEEDED" });
    expect(rejectMock).not.toHaveBeenCalled();

    // Muse Video 2 continue-video submits 720p 24fps
    const museEndpoint = "meta/muse-video-2/continue-video";
    const museMock = mockQueue("meta/muse-video-2", { video: { url: videoUrl } }, { endpointId: museEndpoint });
    await provider().generateVideo({
      modelId: museEndpoint,
      mode: "video-to-video",
      prompt: "Continue smoothly",
      duration: 30,
      referenceVideoUrl: "https://assets.example.invalid/prev.mp4",
    });
    const musePost = museMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(musePost?.[1]?.body))).toMatchObject({
      resolution: "720p",
      fps: 24,
      duration: 30,
      video_url: "https://assets.example.invalid/prev.mp4",
    });

    // Veo 3.1 formats duration with 's' suffix and maps queue appId = fal-ai/veo3.1
    const veoEndpoint = "fal-ai/veo3.1/fast";
    const veoMock = mockQueue("fal-ai/veo3.1", { video: { url: videoUrl } }, { endpointId: veoEndpoint });
    await provider().generateVideo({
      modelId: veoEndpoint,
      mode: "text-to-video",
      prompt: "Product showcase",
      duration: 8,
      width: 1080,
      height: 1920,
    });
    const veoPost = veoMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(veoPost?.[1]?.body))).toMatchObject({
      duration: "8s",
      resolution: "1080p",
      aspect_ratio: "9:16",
      generate_audio: true,
    });

    // HappyWan on fal: 45s / 24fps / 70 multimodal refs (50 img + 10 vid + 10 aud) & pre-billing guard
    const hwEndpoint = "alibaba/happy-wan/image-to-video";
    const hwMock = mockQueue("alibaba/happy-wan", { video: { url: videoUrl } }, { endpointId: hwEndpoint });
    const hwImgs = Array.from({ length: 50 }, (_, i) => `https://assets.example.invalid/hw-i-${i}.png`);
    const hwVids = Array.from({ length: 10 }, (_, i) => `https://assets.example.invalid/hw-v-${i}.mp4`);
    const hwAuds = Array.from({ length: 10 }, (_, i) => `https://assets.example.invalid/hw-a-${i}.mp3`);
    await provider().generateVideo({
      modelId: "happywan",
      mode: "video-to-video",
      prompt: "45s multilingual brand story",
      duration: 45,
      width: 1080,
      height: 1920,
      audioEnabled: true,
      referenceImageUrls: hwImgs,
      referenceVideoUrls: hwVids,
      referenceAudioUrls: hwAuds,
    });
    const hwPost = hwMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(hwPost?.[0]).toBe(`${baseUrl}/${hwEndpoint}`);
    expect(JSON.parse(String(hwPost?.[1]?.body))).toMatchObject({
      duration: 45,
      resolution: "1080p",
      fps: 24,
      aspect_ratio: "9:16",
      generate_audio: true,
    });

    const hwReject = vi.fn();
    vi.stubGlobal("fetch", hwReject);
    await expect(provider().generateVideo({
      modelId: hwEndpoint,
      mode: "video-to-video",
      prompt: "over duration",
      duration: 46,
    })).rejects.toMatchObject({ code: "BAD_PARAMETER" });
    expect(hwReject).not.toHaveBeenCalled();

    // Lightricks LTX-2.5 Fast (up to 20s / 1440p / multi-shot / Audio-to-Video) & shorthand alias
    const ltxFastEndpoint = "fal-ai/ltx-2.5/text-to-video/fast";
    const ltxFastMock = mockQueue("fal-ai/ltx-2.5", { video: { url: videoUrl } }, { endpointId: ltxFastEndpoint });
    const ltxFastRes = await provider().generateVideo({
      modelId: "ltx-2.5-fast",
      mode: "text-to-video",
      prompt: "Multi-shot fashion commercial synced to audio stem",
      duration: 20,
      width: 2560,
      height: 1440,
      audioEnabled: true,
      referenceAudioUrls: ["https://assets.example.invalid/voice-stem.wav"],
    });
    expect(ltxFastRes).toMatchObject({ modelId: ltxFastEndpoint, videoUrls: [videoUrl] });
    const ltxFastPost = ltxFastMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(ltxFastPost?.[0]).toBe(`${baseUrl}/${ltxFastEndpoint}`);
    expect(JSON.parse(String(ltxFastPost?.[1]?.body))).toMatchObject({
      duration: 20,
      resolution: "1440p",
      aspect_ratio: "16:9",
      audio_url: "https://assets.example.invalid/voice-stem.wav",
      generate_audio: true,
    });

    // Lightricks LTX-2.5 Pro (up to 10s / 720p-1080p / DFR fine detail & on-screen text)
    const ltxProEndpoint = "fal-ai/ltx-2.5/text-to-video/pro";
    const ltxProMock = mockQueue("fal-ai/ltx-2.5", { video: { url: videoUrl } }, { endpointId: ltxProEndpoint });
    const ltxProRes = await provider().generateVideo({
      modelId: "ltx-2.5-pro",
      mode: "text-to-video",
      prompt: "Crisp bottle label typography in studio light",
      duration: 10,
      width: 1080,
      height: 1920,
    });
    expect(ltxProRes).toMatchObject({ modelId: ltxProEndpoint, videoUrls: [videoUrl] });
    const ltxProPost = ltxProMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(ltxProPost?.[1]?.body))).toMatchObject({
      duration: 10,
      resolution: "1080p",
      aspect_ratio: "9:16",
      generate_audio: true,
    });

    // LTX-2.5 Pro pre-billing guards: rejects >10s, >=1440p, or audio-to-video refs
    const ltxReject = vi.fn();
    vi.stubGlobal("fetch", ltxReject);
    await expect(provider().generateVideo({
      modelId: ltxProEndpoint,
      mode: "text-to-video",
      prompt: "too long for pro",
      duration: 12,
    })).rejects.toMatchObject({ code: "BAD_PARAMETER" });
    await expect(provider().generateVideo({
      modelId: ltxProEndpoint,
      mode: "text-to-video",
      prompt: "1440p not supported on pro",
      duration: 8,
      width: 2560,
      height: 1440,
    })).rejects.toMatchObject({ code: "BAD_PARAMETER" });
    await expect(provider().generateVideo({
      modelId: ltxFastEndpoint,
      mode: "text-to-video",
      prompt: "too long for fast",
      duration: 21,
    })).rejects.toMatchObject({ code: "BAD_PARAMETER" });
    expect(ltxReject).not.toHaveBeenCalled();
  });
});
