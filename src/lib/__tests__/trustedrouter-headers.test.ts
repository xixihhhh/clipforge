// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLLMClient } from "@/lib/llm-error";
import { listModels } from "@/lib/llm-models";
import { LLM_PRESETS } from "@/lib/llm-presets";
import { probeLLMEndpoint } from "@/lib/llm-probe";
import { trustedRouterHeaders } from "@/lib/trustedrouter-headers";

const preset = LLM_PRESETS.find((p) => p.label === "TrustedRouter")!;

describe("TrustedRouter preset and attribution", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the app to TrustedRouter's HTTPS host only", () => {
    expect(trustedRouterHeaders(preset.baseUrl)).toEqual({ "X-Title": "ClipForge" });
    for (const url of [undefined, "", "api.trustedrouter.com", "http://api.trustedrouter.com/v1",
      "https://api.trustedrouter.com.example.com/v1", "https://api.trustedrouter.com@other.example/v1",
      "https://example.org/api.trustedrouter.com", "https://openrouter.ai/api/v1"]) {
      expect(trustedRouterHeaders(url)).toEqual({});
    }
  });

  it.each([[preset.baseUrl, "ClipForge"], ["https://example.org/v1", null]])(
    "sends completions, the probe and model discovery to %s with X-Title %s", async (baseUrl, title) => {
      const apiKey = "mock-only";
      const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        expect(headers.get("Authorization")).toBe("Bearer mock-only");
        expect(headers.get("X-Title")).toBe(title);
        return Response.json({ data: [{ id: preset.model }], choices: [] });
      });
      vi.stubGlobal("fetch", fetchMock);
      await createLLMClient({ baseUrl, apiKey }).chat.completions.create({ model: preset.model, messages: [] });
      expect(await probeLLMEndpoint({ baseUrl, apiKey, model: preset.model })).toEqual({ ok: true });
      expect(await listModels(baseUrl, apiKey)).toEqual([preset.model]);
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
        baseUrl + "/chat/completions", baseUrl + "/chat/completions", baseUrl + "/models",
      ]);
    });
});
