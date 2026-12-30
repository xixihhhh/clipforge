// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/ai/test-provider/route";

afterEach(() => vi.unstubAllGlobals());

describe.each(["lxmone", "openrouter"])("%s key validation", (name) => {
  it.each([
    [401, "zh-CN", "密钥无效或无权限"],
    [403, "en-US", "Key rejected or missing permissions"],
  ] as const)("preserves HTTP %i and returns a localized invalid status", async (status, locale, message) => {
    const apiKey = "mock-probe-key";
    const fetchMock = vi.fn().mockResolvedValue(new Response(apiKey, { status }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await POST(new NextRequest("http://localhost/api/ai/test-provider", {
      method: "POST",
      headers: { "accept-language": locale },
      body: JSON.stringify({ name, apiKey, baseUrl: "https://unused.example/v1" }),
    }));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ status: "invalid", message });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      name === "lxmone" ? "https://lxmone.xyz/v1/models" : "https://openrouter.ai/api/v1/key",
      expect.objectContaining({ method: "GET", cache: "no-store", redirect: "error" })
    );
  });
});
