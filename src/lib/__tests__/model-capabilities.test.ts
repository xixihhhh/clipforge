import { describe, expect, it } from "vitest";
import { getVideoModelCapabilities, preflightVideoGeneration } from "@/lib/model-capabilities";

describe("video model capabilities", () => {
  it("normalizes a schema-backed image-to-video model", () => {
    const caps = getVideoModelCapabilities("google/veo3.1/image-to-video");
    expect(caps).toMatchObject({
      confidence: "known",
      textToVideo: false,
      imageToVideo: true,
      referenceImages: false,
      referenceVideo: false,
      referenceAudio: false,
      lastFrame: true,
      nativeAudio: true,
      durationValues: [4, 6, 8],
    });
  });

  it("finds schema-backed reference siblings and their quotas", () => {
    const caps = getVideoModelCapabilities("bytedance/seedance-2.5/image-to-video", true, "atlas-cloud");
    expect(caps).toMatchObject({
      referenceImages: true,
      referenceVideo: true,
      referenceAudio: true,
      nativeAudio: true,
      videoEdit: false,
      temporalRetake: false,
      regionMask: false,
      multiKeyframes: false,
      performanceReference: true,
    });
    expect(caps.maxReferenceImages).toBeGreaterThan(0);
  });

  it("does not invent a reference sibling for the fast-only family", () => {
    const caps = getVideoModelCapabilities("bytedance/seedance-2.0-fast/image-to-video", false, "atlas-cloud");
    expect(caps.referenceImages).toBe(false);
    expect(caps.referenceVideo).toBe(false);
  });

  it("recognizes Volcengine multimodal reference and audio conditioning", () => {
    const caps = getVideoModelCapabilities("doubao-seedance-2-0-pro-250528", true, "volcengine");
    expect(caps).toMatchObject({
      referenceImages: true,
      referenceVideo: true,
      referenceAudio: true,
      nativeAudio: true,
    });
  });

  it("keeps unknown custom models permissive", () => {
    const result = preflightVideoGeneration({
      modelId: "my-company/video-v9",
      duration: 5,
      resolution: "1080p",
      aspectRatio: "9:16",
      chainMode: "pin",
    });
    expect(result.capabilities.confidence).toBe("unknown");
    expect(result.capabilities.lastFrame).toBeNull();
    expect(result.adjustments).toEqual([]);
    expect(result.warnings).toEqual(["capabilities-unknown"]);
  });

  it("keeps provider-hosted custom models permissive when their mode is undeclared", () => {
    const result = preflightVideoGeneration({
      modelId: "my-company/video-v9",
      provider: "atlas-cloud",
      resolution: "1080p",
      aspectRatio: "9:16",
      chainMode: "off",
      referenceImageCount: 2,
    });
    expect(result.capabilities.referenceImages).toBeNull();
    expect(result.warnings).toEqual(["capabilities-unknown"]);
  });

  it("previews provider duration, resolution, ratio and tail-frame adaptation", () => {
    const result = preflightVideoGeneration({
      modelId: "minimax/hailuo-2.3/i2v-standard",
      duration: 8,
      resolution: "1080p",
      aspectRatio: "9:16",
      chainMode: "pin",
    });
    expect(result.adjustments).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "duration", requested: 8, effective: 6 }),
      expect.objectContaining({ field: "chainMode", effective: "off" }),
    ]));
  });

  it("shows adaptive framing and tier mapping before generation", () => {
    const result = preflightVideoGeneration({
      modelId: "minimax/h3/image-to-video",
      duration: 5,
      resolution: "1080p",
      aspectRatio: "9:16",
      chainMode: "pin",
    });
    expect(result.adjustments).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "resolution", effective: "2K" }),
      expect.objectContaining({ field: "aspectRatio", effective: "adaptive" }),
    ]));
    expect(result.adjustments.some((item) => item.field === "chainMode")).toBe(false);
  });

  it("warns before dropping unsupported reference conditioning", () => {
    const result = preflightVideoGeneration({
      modelId: "google/veo3.1/image-to-video",
      provider: "atlas-cloud",
      resolution: "1080p",
      aspectRatio: "9:16",
      chainMode: "off",
      referenceImageCount: 2,
      referenceAudioCount: 1,
    });
    expect(result.warnings).toEqual(expect.arrayContaining([
      "reference-conditioning-unavailable",
      "reference-audio-unavailable",
    ]));
  });

  it("exposes curated lxmone.xyz video model capabilities accurately", () => {
    const seedance = getVideoModelCapabilities("seedance-2.6", undefined, "lxmone");
    expect(seedance).toMatchObject({
      confidence: "known",
      textToVideo: true,
      imageToVideo: true,
      referenceImages: true,
      referenceVideo: true,
      referenceAudio: true,
      lastFrame: true,
      nativeAudio: true,
      maxReferenceImages: 30,
      resolutionValues: ["720p", "1080p", "4K"],
    });
    const kling = getVideoModelCapabilities("kling-4.5-preview", undefined, "lxmone");
    expect(kling).toMatchObject({
      confidence: "known",
      referenceImages: false,
      referenceVideo: false,
      referenceAudio: false,
      lastFrame: true,
      nativeAudio: false,
      maxReferenceImages: 2,
      resolutionValues: ["480p", "1080p"],
    });
  });

  it("recognizes 2026-12 frontline video models including MAGI-2.5, MAGI-2, Muse Video 2, Seedance 2.6, Wan 3.0, Veo 3.1, Vidu Q3, and LTX-2", () => {
    const seedance26 = getVideoModelCapabilities("doubao-seedance-2-6-261215", undefined, "volcengine");
    expect(seedance26).toMatchObject({
      confidence: "known",
      nativeAudio: true,
      lastFrame: true,
      referenceImages: true,
      referenceVideo: true,
      referenceAudio: true,
      maxReferenceImages: 30,
      maxReferenceVideos: 10,
      maxReferenceAudios: 10,
    });
    expect(seedance26.durationValues?.[0]).toBe(4);
    expect(seedance26.durationValues?.at(-1)).toBe(30);

    const muse = getVideoModelCapabilities("meta/muse-video-2");
    expect(muse).toMatchObject({
      confidence: "known",
      nativeAudio: true,
      lastFrame: true,
      referenceImages: true,
      maxReferenceImages: 20,
      resolutionValues: ["720p"],
      fps: 24,
    });
    expect(muse.durationValues?.[0]).toBe(4);
    expect(muse.durationValues?.at(-1)).toBe(30);

    const museOr = getVideoModelCapabilities("openrouter:meta/muse-video-2", undefined, "openrouter");
    expect(museOr).toMatchObject({
      confidence: "known",
      nativeAudio: true,
      lastFrame: true,
      referenceImages: true,
      maxReferenceImages: 20,
      resolutionValues: ["720p"],
      fps: 24,
    });

    const magi25 = getVideoModelCapabilities("sand-ai/magi-2.5/reference-to-video");
    expect(magi25).toMatchObject({
      confidence: "known",
      nativeAudio: true,
      lastFrame: true,
      referenceImages: true,
      referenceVideo: true,
      referenceAudio: true,
      videoEdit: true,
      videoExtend: true,
      resolutionValues: ["1080p"],
      aspectRatioValues: ["16:9", "9:16", "1:1", "21:9"],
      fps: 25,
      maxReferenceImages: 50,
      maxReferenceVideos: 10,
      maxReferenceAudios: 10,
      maxReferenceTotal: 70,
    });
    expect(getVideoModelCapabilities("magi-2.5")).toMatchObject({
      confidence: "known",
      maxReferenceTotal: 70,
      videoEdit: true,
    });

    const magi2 = getVideoModelCapabilities("sand-ai/magi-2/reference-to-video");
    expect(magi2).toMatchObject({
      confidence: "known",
      nativeAudio: true,
      resolutionValues: ["1080p"],
      fps: 25,
      videoEdit: false,
      maxReferenceTotal: 20,
    });

    const wan3 = getVideoModelCapabilities("wan3.0-video", undefined, "alibaba");
    expect(wan3).toMatchObject({
      confidence: "known",
      nativeAudio: true,
      lastFrame: true,
      referenceImages: true,
    });
    expect(wan3.durationValues?.at(-1)).toBe(30);

    expect(getVideoModelCapabilities("alibaba/wan-3.0/text-to-video")).toMatchObject({
      confidence: "known",
      textToVideo: true,
      imageToVideo: false,
      nativeAudio: true,
    });
    expect(getVideoModelCapabilities("fal-ai/veo3.1/fast")).toMatchObject({
      confidence: "known",
      nativeAudio: true,
      durationValues: [4, 6, 8],
    });
    expect(getVideoModelCapabilities("fal-ai/vidu/q3/image-to-video")).toMatchObject({
      confidence: "known",
      imageToVideo: true,
      nativeAudio: true,
      lastFrame: true,
    });
    expect(getVideoModelCapabilities("fal-ai/ltx-2/text-to-video/fast")).toMatchObject({
      confidence: "known",
      textToVideo: true,
      nativeAudio: true,
    });

    // Lightricks LTX-2.5 Fast (20s / 1440p / native multi-shot / Audio-to-Video) & Pro (10s / 720p-1080p / DFR)
    for (const fastId of ["fal-ai/ltx-2.5/text-to-video/fast", "ltx-2.5-fast"]) {
      const ltxFast = getVideoModelCapabilities(fastId);
      expect(ltxFast).toMatchObject({
        confidence: "known",
        textToVideo: true,
        nativeAudio: true,
        referenceAudio: true,
        multiKeyframes: true,
        resolutionValues: ["720p", "1080p", "1440p"],
        maxReferenceAudios: 1,
      });
      expect(ltxFast.durationValues?.[0]).toBe(4);
      expect(ltxFast.durationValues?.at(-1)).toBe(20);
    }
    for (const proId of ["fal-ai/ltx-2.5/text-to-video/pro", "ltx-2.5-pro"]) {
      const ltxPro = getVideoModelCapabilities(proId);
      expect(ltxPro).toMatchObject({
        confidence: "known",
        textToVideo: true,
        nativeAudio: true,
        referenceAudio: false,
        multiKeyframes: false,
        resolutionValues: ["720p", "1080p"],
      });
      expect(ltxPro.durationValues?.[0]).toBe(4);
      expect(ltxPro.durationValues?.at(-1)).toBe(10);
    }

    // Alibaba HappyWan (45s continuous shots, 480p/720p/1080p 24fps, 50 img + 10 vid + 10 aud = 70 refs, videoEdit + videoExtend)
    for (const hwId of ["happywan", "happywan-prime", "alibaba/happy-wan/image-to-video"]) {
      const hw = getVideoModelCapabilities(hwId);
      expect(hw).toMatchObject({
        confidence: "known",
        nativeAudio: true,
        lastFrame: true,
        referenceImages: true,
        referenceVideo: true,
        referenceAudio: true,
        videoEdit: true,
        videoExtend: true,
        resolutionValues: ["480p", "720p", "1080p"],
        fps: 24,
        maxReferenceImages: 50,
        maxReferenceVideos: 10,
        maxReferenceAudios: 10,
        maxReferenceTotal: 70,
      });
      expect(hw.durationValues?.[0]).toBe(4);
      expect(hw.durationValues?.at(-1)).toBe(45);
    }

    const hwOr = getVideoModelCapabilities("openrouter:alibaba/happywan", undefined, "openrouter");
    expect(hwOr).toMatchObject({
      confidence: "known",
      nativeAudio: true,
      lastFrame: true,
      referenceImages: true,
      videoEdit: true,
      videoExtend: true,
      maxReferenceImages: 50,
      fps: 24,
    });
    expect(hwOr.durationValues?.at(-1)).toBe(45);
  });
});
