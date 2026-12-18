// @vitest-environment node
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const prevDataDir = process.env.APP_DATA_DIR;
const dataDir = mkdtempSync(join(tmpdir(), "clipforge-local-vid-"));
process.env.APP_DATA_DIR = dataDir;

import { createProvider, getAvailableProviders, LocalVideoProvider } from "@/lib/providers";
import { inferLocalVideoBackend } from "@/lib/providers/local-video";
import { isProviderReady, migrateSettings, useSettingsStore, type SettingsState } from "@/lib/stores/settings-store";
import { settings as settingsI18n } from "@/lib/i18n/messages/settings";
import { POST as testProviderPost } from "@/app/api/ai/test-provider/route";
import { POST as aiVideoPost } from "@/app/api/ai/video/route";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

afterAll(() => {
  if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
  else process.env.APP_DATA_DIR = prevDataDir;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("LocalVideoProvider registry, store & i18n wiring", () => {
  it("registers local-video in providerRegistry and infers backend cleanly", () => {
    const names = getAvailableProviders().map((p) => p.name);
    expect(names).toContain("local-video");

    const comfy = createProvider({ name: "local-video", apiKey: "", baseUrl: "http://127.0.0.1:8188" });
    expect(comfy).toBeInstanceOf(LocalVideoProvider);
    expect(comfy.displayName).toContain("ComfyUI");

    const openaiLocal = createProvider({
      name: "local-video",
      apiKey: "",
      baseUrl: "http://127.0.0.1:8000/v1",
    });
    expect(openaiLocal).toBeInstanceOf(LocalVideoProvider);
    expect(openaiLocal.displayName).toContain("OpenAI-Compatible");

    expect(inferLocalVideoBackend("http://127.0.0.1:8188")).toBe("comfyui");
    expect(inferLocalVideoBackend("http://127.0.0.1:8188", { modelId: "ltx-2.5-local" })).toBe("openai-local");
    expect(inferLocalVideoBackend("http://127.0.0.1:8000/v1", { modelId: "comfyui/ltx-2.5" })).toBe("comfyui");
    expect(inferLocalVideoBackend("http://127.0.0.1:8000/v1")).toBe("openai-local");
  });

  it("defaults local-video to enabled: false in settings store and uses baseUrl-only readiness", () => {
    const initial = useSettingsStore.getState().providers["local-video"];
    expect(initial).toBeDefined();
    expect(initial.enabled).toBe(false);
    expect(isProviderReady("local-video", { enabled: true, apiKey: "", baseUrl: "" })).toBe(false);
    expect(isProviderReady("local-video", { enabled: true, apiKey: "", baseUrl: "http://127.0.0.1:8188" })).toBe(true);
    expect(isProviderReady("atlas-cloud", { enabled: true, apiKey: "", baseUrl: "https://api.atlascloud.ai" })).toBe(false);
    expect(isProviderReady("atlas-cloud", { enabled: true, apiKey: "sk-test" })).toBe(true);

    // Migrated legacy settings without local-video receive the default disabled entry
    const migrated = migrateSettings({ providers: { "atlas-cloud": { enabled: false, apiKey: "" } } } as unknown as SettingsState);
    expect(migrated.providers["local-video"]).toEqual({ enabled: false, apiKey: "", baseUrl: "" });
  });

  it("provides zh and en i18n keys with no Chinese leakage in en", () => {
    const zh = settingsI18n.zh as Record<string, string>;
    const en = settingsI18n.en as Record<string, string>;
    for (const key of [
      "providerLocalVideoName",
      "providerLocalVideoDesc",
      "providerLocalVideoTip",
      "providerLocalVideoBaseUrlLabel",
      "providerLocalVideoBaseUrlPlaceholder",
      "providerLocalVideoApiKeyLabel",
    ]) {
      expect(zh[key]).toBeTruthy();
      expect(en[key]).toBeTruthy();
      expect(/[\u4e00-\u9fff]/.test(en[key])).toBe(false);
    }
  });
});

describe("POST /api/ai/test-provider for local-video", () => {
  it("rejects missing baseUrl and blocked metadata addresses without probing", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const missingRes = await testProviderPost(
      new NextRequest("http://localhost/api/ai/test-provider", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "local-video", apiKey: "", baseUrl: "" }),
      })
    );
    expect(missingRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();

    const metadataRes = await testProviderPost(
      new NextRequest("http://localhost/api/ai/test-provider", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "local-video", baseUrl: "http://169.254.169.254" }),
      })
    );
    expect(metadataRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("probes ComfyUI /system_stats and OpenAI-local /v1/models without requiring an API key", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "http://127.0.0.1:8188/system_stats") {
        return new Response(JSON.stringify({ system: { os: "posix" } }), { status: 200 });
      }
      if (url === "http://127.0.0.1:8000/v1/models") {
        return new Response(JSON.stringify({ data: [{ id: "ltx-2.5-local" }] }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const comfyRes = await testProviderPost(
      new NextRequest("http://localhost/api/ai/test-provider", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "local-video", baseUrl: "http://127.0.0.1:8188" }),
      })
    );
    expect(comfyRes.status).toBe(200);
    const comfyData = await comfyRes.json();
    expect(comfyData.status).toBe("ok");
    expect(comfyData.backend).toBe("comfyui");

    const ltxRes = await testProviderPost(
      new NextRequest("http://localhost/api/ai/test-provider", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "local-video", baseUrl: "http://127.0.0.1:8000/v1" }),
      })
    );
    expect(ltxRes.status).toBe(200);
    const ltxData = await ltxRes.json();
    expect(ltxData.status).toBe("ok");
    expect(ltxData.backend).toBe("openai-local");
  });
});

describe("POST /api/ai/video routing to local-video", () => {
  it("rejects missing baseUrl for local-video and routes valid local-video without requiring apiKey", async () => {
    const missingBase = await aiVideoPost(
      new NextRequest("http://localhost/api/ai/video", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "local-video", model: "ltx-2.5-local", prompt: "coffee pour" }),
      })
    );
    expect(missingBase.status).toBe(400);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toBe("http://127.0.0.1:8000/v1/video/generations");
      return new Response(
        JSON.stringify({
          id: "local-job-1",
          status: "completed",
          video_url: "http://127.0.0.1:8000/outputs/pour.mp4",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const okRes = await aiVideoPost(
      new NextRequest("http://localhost/api/ai/video", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: "local-video",
          model: "ltx-2.5-local",
          baseUrl: "http://127.0.0.1:8000/v1",
          prompt: "macro espresso extraction",
          options: { duration: 5 },
        }),
      })
    );
    expect(okRes.status).toBe(200);
    const data = await okRes.json();
    expect(data.taskId).toBe("local-job-1");
    expect(data.videoUrls).toEqual(["http://127.0.0.1:8000/outputs/pour.mp4"]);
    expect(data.modelId).toBe("ltx-2.5-local");
  });
});
