// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { openRouterHeaders } from "@/lib/openrouter-headers";
import { createLLMClient } from "@/lib/llm-error";
import { probeLLMEndpoint } from "@/lib/llm-probe";
import { listModels } from "@/lib/llm-models";

const expected = {
  "HTTP-Referer": "https://github.com/xixihhhh/clipforge",
  "X-OpenRouter-Title": "ClipForge",
};

describe("OpenRouter attribution (#65)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["https://openrouter.ai/api/v1", "https://API.OPENROUTER.AI:443/v1"])("matches %s", url => {
    expect(openRouterHeaders(url)).toEqual(expected);
  });
  it.each([undefined, "", "openrouter.ai", "http://openrouter.ai", "file://openrouter.ai/",
    "https://notopenrouter.ai", "https://openrouter.ai.example.com", "https://openrouter.ai@other.example/",
    "https://example.org/openrouter.ai?host=openrouter.ai"])("ignores %s", url => {
    expect(openRouterHeaders(url)).toEqual({});
  });
  it.each([true, false])("scopes SDK, completion, key probe and discovery to the host (%s)", async enabled => {
    const baseUrl = enabled ? "https://openrouter.ai/api/v1" : "https://example.org/openrouter.ai";
    const apiKey = "mock-only";
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer mock-only");
      for (const [name, value] of Object.entries(expected)) expect(headers.get(name)).toBe(enabled ? value : null);
      if (enabled) expect(init?.redirect).toBe("error");
      return Response.json({ data: [{ id: "model" }], choices: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    await createLLMClient({ baseUrl, apiKey }).chat.completions.create({ model: "model", messages: [] });
    expect(await probeLLMEndpoint({ baseUrl, apiKey, model: "model" })).toEqual({ ok: true });
    expect(await probeLLMEndpoint({ baseUrl, apiKey })).toEqual({ ok: true });
    expect(await listModels(baseUrl, apiKey)).toEqual(["model"]);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      baseUrl + "/chat/completions", baseUrl + "/chat/completions",
      baseUrl + (enabled ? "/key" : "/models"), baseUrl + "/models",
    ]);
  });
});
