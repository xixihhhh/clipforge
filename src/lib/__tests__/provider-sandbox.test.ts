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
});
