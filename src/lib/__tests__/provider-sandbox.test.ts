// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  getProviderSandboxProfile,
  listProviderSandboxProfiles,
  runProviderSandboxCheck,
} from "@/lib/provider-sandbox";

describe("provider-sandbox zero-spend offline preflight", () => {
  it("exposes fixed-host locks, redirect stripping, and idempotency policies across providers with zero network I/O", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const profiles = listProviderSandboxProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(5);

      const lxmone = getProviderSandboxProfile("lxmone");
      expect(lxmone?.fixedHostLock).toBe(true);
      expect(lxmone?.pinnedBaseUrl).toBe("https://lxmone.xyz/v1");
      expect(lxmone?.redirectPolicy.dispatch).toBe("error");
      expect(lxmone?.redirectPolicy.stripsBearerOnCrossOrigin).toBe(true);
      expect(lxmone?.idempotency.idempotencyKeyHeader).toBe(true);
      expect(lxmone?.idempotency.autoRetryOnPost).toBe(false);
      expect(lxmone?.models.some((m) => m.id === "seedance-2.6")).toBe(true);
      expect(lxmone?.models.some((m) => m.id === "seedream-5.5")).toBe(true);

      const openrouter = getProviderSandboxProfile("openrouter");
      expect(openrouter?.fixedHostLock).toBe(true);
      expect(openrouter?.pinnedBaseUrl).toBe("https://openrouter.ai/api/v1");

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("validates Wave-6 OpenAIMediaProvider (lxmone) parameters offline via MediaInputs and blocks custom host spoofing", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      // Valid video dry-run
      const okRes = runProviderSandboxCheck({
        providerId: "lxmone",
        mediaType: "video",
        modelId: "seedance-2.6",
        mode: "text-to-video",
        prompt: "Minimalist ceramic pour-over coffee on sunlit wooden table",
        durationSec: 5,
        width: 720,
        height: 1280,
        audioEnabled: true,
      });
      expect(okRes.ok).toBe(true);
      expect(okRes.networkCalls).toBe(0);
      expect(okRes.estimatedSpendUsd).toBe(0);
      expect(okRes.effectiveEndpoint).toBe("https://lxmone.xyz/v1");
      expect(okRes.compiledPayload).toMatchObject({
        model: "seedance-2.6",
        duration: 5,
        resolution: "720p",
        aspect_ratio: "9:16",
        generate_audio: true,
      });

      // Blocks custom host override on fixed-host provider
      const spoofedHost = runProviderSandboxCheck({
        providerId: "lxmone",
        mediaType: "video",
        modelId: "seedance-2.6",
        mode: "text-to-video",
        prompt: "Test prompt",
        durationSec: 5,
        customBaseUrl: "https://evil-relay.example.com/v1",
      });
      expect(spoofedHost.ok).toBe(false);
      expect(spoofedHost.errorCode).toBe("HOST_LOCK_BLOCKED");
      expect(spoofedHost.checks.find((c) => c.id === "host-lock")?.status).toBe("blocked");

      // Rejects out-of-range duration on Kling 4.5 Preview (requires 10-45s)
      const badDuration = runProviderSandboxCheck({
        providerId: "lxmone",
        mediaType: "video",
        modelId: "kling-4.5-preview",
        mode: "text-to-video",
        prompt: "Test prompt",
        durationSec: 5,
      });
      expect(badDuration.ok).toBe(false);
      expect(badDuration.checks.find((c) => c.id === "param-validation")?.status).toBe("fail");

      // Rejects base64 image on Wan 3.0 Fixed (requires public HTTPS)
      const badBase64 = runProviderSandboxCheck({
        providerId: "lxmone",
        mediaType: "video",
        modelId: "wan3.0-fixed",
        mode: "image-to-video",
        prompt: "Test prompt",
        durationSec: 5,
        firstFrameUrl: "data:image/png;base64,AAAA",
      });
      expect(badBase64.ok).toBe(false);

      // Rejects disabling audio on MiniMax H3 15s (audioMode: always)
      const badAudio = runProviderSandboxCheck({
        providerId: "lxmone",
        mediaType: "video",
        modelId: "minimax-h3-15s",
        mode: "text-to-video",
        prompt: "Test prompt",
        durationSec: 10,
        audioEnabled: false,
      });
      expect(badAudio.ok).toBe(false);

      // Blocks SSRF private/metadata hosts on customizable HTTPS providers
      const ssrfAttempt = runProviderSandboxCheck({
        providerId: "atlas-cloud",
        mediaType: "video",
        modelId: "bytedance/seedance-2.0",
        mode: "text-to-video",
        prompt: "Test prompt",
        durationSec: 5,
        customBaseUrl: "https://169.254.169.254/latest",
      });
      expect(ssrfAttempt.ok).toBe(false);
      expect(ssrfAttempt.checks.find((c) => c.id === "host-lock")?.status).toBe("blocked");

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("exposes 2026-12 frontline models with lifecycle badges and validates Sora retirement, Muse Video 2 720p/30s, MAGI-2 (20 refs), and MAGI-2.5 (70 refs) offline", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const profiles = listProviderSandboxProfiles();
      const allModels = profiles.flatMap((p) => p.models);
      expect(allModels.some((m) => m.id === "sand-ai/magi-2.5/reference-to-video" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "sand-ai/magi-2/reference-to-video" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "meta/muse-video-2" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "doubao-seedance-2-6-261215" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "wan3.0-video" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "fal-ai/veo3.1" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "fal-ai/ltx-2/text-to-video/fast" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.lifecycle === "legacy")).toBe(true);
      expect(allModels.some((m) => m.id === "sora-2" && m.lifecycle === "deprecated")).toBe(true);

      // 1) Offline retirement guard blocks sora-2 / sora-2-pro with 0 network calls
      for (const soraId of ["sora-2", "sora-2-pro"]) {
        const soraCheck = runProviderSandboxCheck({
          providerId: "openai",
          mediaType: "video",
          modelId: soraId,
          mode: "text-to-video",
          prompt: "Coffee pour",
          durationSec: 8,
        });
        expect(soraCheck.ok).toBe(false);
        expect(soraCheck.networkCalls).toBe(0);
        expect(soraCheck.estimatedSpendUsd).toBe(0);
        expect(soraCheck.errorCode).toBe("MODEL_DEPRECATED");
        expect(soraCheck.errorMessage?.zh).toContain("2026-09-24");
      }

      // 2) Meta Muse Video 2 (OpenRouter): 720p / 30s / 20 refs passes; 1080p is blocked
      const museOk = runProviderSandboxCheck({
        providerId: "openrouter",
        mediaType: "video",
        modelId: "meta/muse-video-2",
        mode: "video-to-video",
        prompt: "Editorial product showcase",
        durationSec: 30,
        width: 720,
        height: 1280,
        audioEnabled: true,
        referenceImageUrls: Array.from({ length: 20 }, (_, i) => `https://cdn.example.com/m-${i}.png`),
      });
      expect(museOk.ok).toBe(true);
      expect(museOk.networkCalls).toBe(0);
      expect(museOk.compiledPayload).toMatchObject({
        model: "meta/muse-video-2",
        duration: 30,
        resolution: "720p",
        fps: 24,
      });

      const muse1080 = runProviderSandboxCheck({
        providerId: "openrouter",
        mediaType: "video",
        modelId: "meta/muse-video-2",
        mode: "text-to-video",
        prompt: "Editorial product showcase",
        durationSec: 10,
        width: 1080,
        height: 1920,
      });
      expect(muse1080.ok).toBe(false);
      expect(muse1080.errorCode).toBe("RESOLUTION_UNSUPPORTED");

      // 3) Sand.ai MAGI-2 (fal-ai): 20 mixed refs passes; 21 mixed refs is blocked
      const magi2Ok = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "sand-ai/magi-2/reference-to-video",
        mode: "video-to-video",
        prompt: "Cinematic studio shot with ambient sound",
        durationSec: 20,
        width: 1080,
        height: 1920,
        audioEnabled: true,
        referenceImageUrls: Array.from({ length: 12 }, (_, i) => `https://cdn.example.com/img-${i}.png`),
        referenceVideoUrls: Array.from({ length: 4 }, (_, i) => `https://cdn.example.com/vid-${i}.mp4`),
        referenceAudioUrls: Array.from({ length: 4 }, (_, i) => `https://cdn.example.com/aud-${i}.mp3`),
      });
      expect(magi2Ok.ok).toBe(true);
      expect(magi2Ok.compiledPayload).toMatchObject({
        model: "sand-ai/magi-2/reference-to-video",
        resolution: "1080p",
        fps: 25,
        duration: 20,
      });

      const magi2Overflow = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "sand-ai/magi-2/reference-to-video",
        mode: "video-to-video",
        prompt: "Too many mixed refs",
        durationSec: 10,
        referenceImageUrls: Array.from({ length: 15 }, (_, i) => `https://cdn.example.com/img-${i}.png`),
        referenceVideoUrls: Array.from({ length: 6 }, (_, i) => `https://cdn.example.com/vid-${i}.mp4`),
      });
      expect(magi2Overflow.ok).toBe(false);
      expect(magi2Overflow.errorCode).toBe("REF_LIMIT_EXCEEDED");

      // 4) Sand.ai MAGI-2.5 (fal-ai): 50 img + 10 vid + 10 aud = 70 refs, 1080p 25fps, 21:9 passes; 51 img blocked
      const magi25Ok = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "sand-ai/magi-2.5/reference-to-video",
        mode: "video-to-video",
        prompt: "Full hero commercial with synced dialogue, Foley, and score",
        durationSec: 30,
        width: 2560,
        height: 1080,
        audioEnabled: true,
        referenceImageUrls: Array.from({ length: 50 }, (_, i) => `https://cdn.example.com/p-${i}.png`),
        referenceVideoUrls: Array.from({ length: 10 }, (_, i) => `https://cdn.example.com/v-${i}.mp4`),
        referenceAudioUrls: Array.from({ length: 10 }, (_, i) => `https://cdn.example.com/a-${i}.mp3`),
      });
      expect(magi25Ok.ok).toBe(true);
      expect(magi25Ok.networkCalls).toBe(0);
      expect(magi25Ok.compiledPayload).toMatchObject({
        model: "sand-ai/magi-2.5/reference-to-video",
        resolution: "1080p",
        fps: 25,
        aspect_ratio: "21:9",
        duration: 30,
      });

      const magi25Overflow = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "sand-ai/magi-2.5/reference-to-video",
        mode: "video-to-video",
        prompt: "Over image cap",
        durationSec: 15,
        referenceImageUrls: Array.from({ length: 51 }, (_, i) => `https://cdn.example.com/p-${i}.png`),
      });
      expect(magi25Overflow.ok).toBe(false);
      expect(magi25Overflow.errorCode).toBe("REF_LIMIT_EXCEEDED");

      // 5) Alibaba HappyWan (45s / 70 multimodal refs: 50 img + 10 vid + 10 aud, 24fps, 480p/720p/1080p)
      expect(allModels.some((m) => m.id === "happywan" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "happywan-prime" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "alibaba/happy-wan/image-to-video" && m.lifecycle === "active")).toBe(true);
      expect(allModels.some((m) => m.id === "alibaba/happywan" && m.lifecycle === "active")).toBe(true);

      const hwOk = runProviderSandboxCheck({
        providerId: "alibaba",
        mediaType: "video",
        modelId: "happywan",
        mode: "video-to-video",
        prompt: "45-second continuous brand film with multilingual dialogue and music",
        durationSec: 45,
        width: 1080,
        height: 1920,
        audioEnabled: true,
        referenceImageUrls: Array.from({ length: 50 }, (_, i) => `https://cdn.example.com/hw-i-${i}.png`),
        referenceVideoUrls: Array.from({ length: 10 }, (_, i) => `https://cdn.example.com/hw-v-${i}.mp4`),
        referenceAudioUrls: Array.from({ length: 10 }, (_, i) => `https://cdn.example.com/hw-a-${i}.mp3`),
      });
      expect(hwOk.ok).toBe(true);
      expect(hwOk.networkCalls).toBe(0);
      expect(hwOk.compiledPayload).toMatchObject({
        model: "happywan",
        duration: 45,
        resolution: "1080p",
        fps: 24,
        generate_audio: true,
      });

      const hwOverDuration = runProviderSandboxCheck({
        providerId: "alibaba",
        mediaType: "video",
        modelId: "happywan",
        mode: "text-to-video",
        prompt: "Too long",
        durationSec: 46,
      });
      expect(hwOverDuration.ok).toBe(false);
      expect(hwOverDuration.errorCode).toBe("DURATION_OUT_OF_RANGE");

      const hwOverRefs = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "alibaba/happy-wan/image-to-video",
        mode: "video-to-video",
        prompt: "Too many refs",
        durationSec: 45,
        referenceImageUrls: Array.from({ length: 51 }, (_, i) => `https://cdn.example.com/hw-i-${i}.png`),
      });
      expect(hwOverRefs.ok).toBe(false);
      expect(hwOverRefs.errorCode).toBe("REF_LIMIT_EXCEEDED");

      // 6) Lightricks LTX-2.5 Fast (20s / 1440p / Audio-to-Video) & Pro (10s / 720p-1080p / DFR) with asOf 2027-01-02
      expect(allModels.some((m) => m.id === "fal-ai/ltx-2.5/text-to-video/fast" && m.lifecycle === "active" && m.asOf === "2027-01-02")).toBe(true);
      expect(allModels.some((m) => m.id === "fal-ai/ltx-2.5/text-to-video/pro" && m.lifecycle === "active" && m.asOf === "2027-01-02")).toBe(true);

      const ltxFastOk = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "ltx-2.5-fast",
        mode: "text-to-video",
        prompt: "Multi-shot product launch synced to voice track",
        durationSec: 20,
        width: 2560,
        height: 1440,
        audioEnabled: true,
        referenceAudioUrls: ["https://cdn.example.com/a2v.wav"],
      });
      expect(ltxFastOk.ok).toBe(true);
      expect(ltxFastOk.networkCalls).toBe(0);
      expect(ltxFastOk.compiledPayload).toMatchObject({
        model: "fal-ai/ltx-2.5/text-to-video/fast",
        duration: 20,
        resolution: "1440p",
        aspect_ratio: "16:9",
      });

      const ltxProOk = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "ltx-2.5-pro",
        mode: "text-to-video",
        prompt: "Macro skincare label with sharp on-screen text",
        durationSec: 10,
        width: 1080,
        height: 1920,
        audioEnabled: true,
      });
      expect(ltxProOk.ok).toBe(true);
      expect(ltxProOk.compiledPayload).toMatchObject({
        model: "fal-ai/ltx-2.5/text-to-video/pro",
        duration: 10,
        resolution: "1080p",
        aspect_ratio: "9:16",
      });

      const ltxProOverDur = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "fal-ai/ltx-2.5/text-to-video/pro",
        mode: "text-to-video",
        prompt: "Over 10s",
        durationSec: 12,
      });
      expect(ltxProOverDur.ok).toBe(false);
      expect(ltxProOverDur.errorCode).toBe("DURATION_OUT_OF_RANGE");

      const ltxPro1440 = runProviderSandboxCheck({
        providerId: "fal-ai",
        mediaType: "video",
        modelId: "fal-ai/ltx-2.5/text-to-video/pro",
        mode: "text-to-video",
        prompt: "1440p rejected on pro",
        durationSec: 8,
        width: 2560,
        height: 1440,
      });
      expect(ltxPro1440.ok).toBe(false);
      expect(ltxPro1440.errorCode).toBe("RESOLUTION_UNSUPPORTED");

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
