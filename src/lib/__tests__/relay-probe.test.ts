import { describe, it, expect, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";
import {
  probeVideoRelayEndpoint,
  redactSecrets,
  isLikelyVideoModel,
} from "@/lib/providers/relay-probe";
import { POST as probeRelayRoute } from "@/app/api/settings/probe-video-relay/route";
import { POST as storyboardFilmRoute } from "@/app/api/project/[id]/storyboard-film/route";
import { scripts, settings } from "@/lib/db/schema";

const dbMockState = vi.hoisted(() => ({ relayPassthroughSetting: false as unknown }));
vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => ({
        where: async () => {
          if (table === scripts) {
            return [
              {
                shots: [
                  { shotId: 1, duration: 6, type: "hook", description: "Opening", voiceover: "Hi" },
                  { shotId: 2, duration: 6, type: "cta", description: "Closing", voiceover: "Bye" },
                ],
                characters: [],
              },
            ];
          }
          if (table === settings) {
            return [{ key: "video_relay_passthrough", value: dbMockState.relayPassthroughSetting }];
          }
          return [
            { shotId: 1, filePath: "a.png" },
            { shotId: 2, filePath: "b.png" },
          ];
        },
      }),
    }),
  }),
}));

function jsonResp(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("redactSecrets & isLikelyVideoModel", () => {
  it("redacts explicit apiKey, Bearer tokens, and sk- keys", () => {
    const key = "sk-super-secret-relay-key-999";
    const raw = `Auth failed for Bearer ${key} with api_key=${key} and sk-anotherSecret12345`;
    const clean = redactSecrets(raw, key);
    expect(clean).not.toContain(key);
    expect(clean).not.toContain("sk-anotherSecret12345");
    expect(clean).toContain("[REDACTED]");
  });

  it("classifies video model aliases vs non-video models accurately", () => {
    expect(isLikelyVideoModel("seedance-2.5-r2v")).toBe(true);
    expect(isLikelyVideoModel("sora-2-pro")).toBe(true);
    expect(isLikelyVideoModel("alibaba/wan-3.0/reference-to-video")).toBe(true);
    expect(isLikelyVideoModel("minimax-h3-preview")).toBe(true);
    expect(isLikelyVideoModel("kling-v3-i2v")).toBe(true);
    expect(isLikelyVideoModel("custom-alias", "video")).toBe(true);
    expect(isLikelyVideoModel("gpt-image-2")).toBe(false);
    expect(isLikelyVideoModel("whisper-1")).toBe(false);
    expect(isLikelyVideoModel("text-embedding-3-large")).toBe(false);
    expect(isLikelyVideoModel("tts-1-hd")).toBe(false);
  });
});

describe("probeVideoRelayEndpoint (issue #59)", () => {
  it.each(["missing", "catalog", "cors", "generic-allow"])("does not turn generic 204 into a video claim (%s)", async scenario => {
    const result = await probeVideoRelayEndpoint({
      baseUrl: "https://relay.example.com/v1", apiKey: "mock-token",
      fetchImpl: async (_, init) => {
        if (init?.method === "OPTIONS") return new Response(null, {
          status: 204, headers: scenario === "cors" ? { "Access-Control-Allow-Methods": "GET, POST" }
            : scenario === "generic-allow" ? { Allow: "GET, POST" } : {},
        });
        return scenario === "missing" ? new Response(null, { status: 404 }) : Response.json({ data: [{ id: "sora-2" }] });
      },
    });
    expect(result).toMatchObject({ ok: false, protocol: "unknown", authStatus: "unverified", recommendation: null,
      status: scenario === "missing" ? "unverified" : "models_listed",
      capabilities: { videoCreate: "unverified", videoStatus: "unverified", videoDownload: "unverified" } });
    expect(result.endpointChecks.every(c => !c.reachable)).toBe(true);
  });

  it("recognizes a declared MuxGate protocol without claiming simulated videos are live", async () => {
    const result = await probeVideoRelayEndpoint({
      baseUrl: "https://relay.example.com/v1/media/jobs",
      fetchImpl: async (url, init) => {
        expect(init?.method).not.toBe("POST");
        if (String(url).endsWith("/capabilities")) return Response.json({ object: "muxgate.capabilities", mode: "dry-run",
          video: { create: "/v1/videos", retrieve: "/v1/videos/{id}", content: "/v1/videos/{id}/content" } });
        if (String(url).endsWith("/models")) return Response.json({ data: [
          { id: "alias", modality: "video", input_reference: true, configured: true },
          { id: "sora-2", modality: "video", configured: false },
        ] });
        return new Response(null, { status: 204 });
      },
    });
    expect(result).toMatchObject({ ok: false, protocol: "muxgate", gatewayMode: "dry-run",
      capabilities: { protocol: "verified", videoCreate: "unverified" },
      recommendation: { provider: "muxgate", suggestedModel: "alias", baseUrl: "https://relay.example.com/v1/media/jobs" } });
    expect(result.videoModels).toHaveLength(1);
  });

  it("marks missing routes unsupported", async () => {
    const result = await probeVideoRelayEndpoint({ baseUrl: "https://relay.example.com", fetchImpl: async () => new Response(null, { status: 404 }) });
    expect(result).toMatchObject({ ok: false, protocol: "unknown", status: "unsupported" });
  });

  it("detects OpenAI standard /v1/videos relay and lists discovered video aliases without billing POSTs", async () => {
    const methods: string[] = [];
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      methods.push(`${method} ${url}`);

      if (method === "GET" && url === "https://relay.example.com/v1/models") {
        return jsonResp({
          data: [
            { id: "gpt-4o", owned_by: "openai" },
            { id: "sora-2", owned_by: "openai" },
            { id: "seedance-2.5-r2v", owned_by: "relay-partner" },
            { id: "gpt-image-2", owned_by: "openai" },
          ],
        });
      }
      if (method === "OPTIONS" && url === "https://relay.example.com/v1/videos") {
        return new Response(null, { status: 204, headers: { Allow: "GET, POST, OPTIONS" } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await probeVideoRelayEndpoint({
      baseUrl: "https://relay.example.com/v1/",
      apiKey: "sk-live-secret-token-1234",
      fetchImpl: fakeFetch,
    });

    expect(methods.every((m) => !m.startsWith("POST "))).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.status).toBe("models_listed");
    expect(result.capabilities.videoCreate).toBe("unverified");
    expect(result.authStatus).toBe("unverified");
    expect(result.protocol).toBe("openai-videos");
    expect(result.totalModelsDiscovered).toBe(4);
    expect(result.videoModels.map((m) => m.id)).toEqual(["sora-2", "seedance-2.5-r2v"]);
    expect(result.videoModels[1]).toMatchObject({
      id: "seedance-2.5-r2v",
      supportsReference: true,
      needsCustomPassthrough: true,
    });
    expect(result.recommendation).toEqual({
      provider: "openai",
      baseUrl: "https://relay.example.com/v1",
      allowCustomModel: true,
      suggestedModel: "seedance-2.5-r2v",
    });
    // Ensure key never leaks into serialized result
    expect(JSON.stringify(result)).not.toContain("sk-live-secret-token-1234");
  });

  it("detects legacy OpenAI-compatible /v1/video/generations relay when /v1/videos returns 404", async () => {
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url === "https://proxy.example.net/v1/models") {
        return jsonResp({ data: [{ id: "wan3.0-video-prime" }] });
      }
      if (method === "OPTIONS" && url === "https://proxy.example.net/v1/video/generations") {
        return new Response(null, { status: 405, headers: { Allow: "POST" } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await probeVideoRelayEndpoint({
      baseUrl: "https://proxy.example.net/v1",
      apiKey: "sk-test-key",
      fetchImpl: fakeFetch,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("models_listed");
    expect(result.capabilities.videoCreate).toBe("unverified");
    expect(result.protocol).toBe("openai-video-generations");
    expect(result.recommendation).toEqual({
      provider: "openai",
      baseUrl: "https://proxy.example.net/v1/video/generations",
      allowCustomModel: true,
      suggestedModel: "wan3.0-video-prime",
    });
  });

  it("detects Atlas-style /api/v1/model/generateVideo relay and canonical vs custom models", async () => {
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url === "https://atlas-relay.example.org/api/v1/models") {
        return jsonResp({
          data: [
            { model: "bytedance/seedance-2.5/reference-to-video", type: "video" },
            { model: "custom-seedance-alias", type: "video" },
          ],
        });
      }
      if (method === "OPTIONS" && url === "https://atlas-relay.example.org/api/v1/model/generateVideo") {
        return new Response(null, { status: 200, headers: { Allow: "POST, OPTIONS" } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await probeVideoRelayEndpoint({
      baseUrl: "https://atlas-relay.example.org/api/v1",
      apiKey: "sk-atlas-secret",
      fetchImpl: fakeFetch,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("models_listed");
    expect(result.capabilities.videoCreate).toBe("unverified");
    expect(result.protocol).toBe("atlas-cloud");
    expect(result.videoModels).toHaveLength(2);
    expect(result.videoModels[0].needsCustomPassthrough).toBe(false);
    expect(result.videoModels[1].needsCustomPassthrough).toBe(true);
    expect(result.recommendation).toEqual({
      provider: "atlas-cloud",
      baseUrl: "https://atlas-relay.example.org/api/v1",
      allowCustomModel: false,
      suggestedModel: "bytedance/seedance-2.5/reference-to-video",
    });
  });

  it("marks authStatus invalid on HTTP 401/403 and redacts leaked key in error strings", async () => {
    const secret = "sk-secret-do-not-leak-8888";
    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET") {
        return new Response(`Invalid token ${secret}`, { status: 401 });
      }
      throw new Error(`Connection refused with Bearer ${secret}`);
    });

    const result = await probeVideoRelayEndpoint({
      baseUrl: "https://bad-auth.example.com/v1",
      apiKey: secret,
      fetchImpl: fakeFetch,
    });

    expect(result.ok).toBe(false);
    expect(result.authStatus).toBe("invalid");
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(secret);
    expect(serialized).toContain("[REDACTED]");
  });
});

describe("POST /api/settings/probe-video-relay SSRF guard", () => {
  afterEach(() => {
    delete process.env.CLIPFORGE_ALLOWED_RELAY_HOSTS;
  });

  it("blocks cloud metadata and loopback IPs by default", async () => {
    for (const target of ["http://169.254.169.254/latest/meta-data", "http://127.0.0.1:8080/v1"]) {
      const req = new NextRequest("http://localhost/api/settings/probe-video-relay", {
        method: "POST",
        headers: { "accept-language": "en-US" },
        body: JSON.stringify({ baseUrl: target, apiKey: "sk-test" }),
      });
      const res = await probeRelayRoute(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toMatch(/SSRF|blocked/i);
    }
  });

  it("never allows cloud metadata IP even when present in CLIPFORGE_ALLOWED_RELAY_HOSTS", async () => {
    process.env.CLIPFORGE_ALLOWED_RELAY_HOSTS = "169.254.169.254";
    const req = new NextRequest("http://localhost/api/settings/probe-video-relay", {
      method: "POST",
      headers: { "accept-language": "en-US" },
      body: JSON.stringify({ baseUrl: "http://169.254.169.254/v1" }),
    });
    const res = await probeRelayRoute(req);
    expect(res.status).toBe(400);
  });

  it("rejects missing or non-http URLs with 400", async () => {
    const req = new NextRequest("http://localhost/api/settings/probe-video-relay", {
      method: "POST",
      headers: { "accept-language": "en-US" },
      body: JSON.stringify({ baseUrl: "file:///etc/passwd" }),
    });
    const res = await probeRelayRoute(req);
    expect(res.status).toBe(400);
  });
});

describe("POST /api/project/[id]/storyboard-film custom relay passthrough (issue #59)", () => {
  afterEach(() => {
    delete process.env.CLIPFORGE_RELAY_PASSTHROUGH;
    dbMockState.relayPassthroughSetting = false;
  });

  async function previewFilm(body: Record<string, unknown>) {
    const req = new NextRequest("http://localhost/api/project/demo/storyboard-film", {
      method: "POST",
      body: JSON.stringify({
        scriptId: "s1",
        provider: "atlas-cloud",
        baseUrl: "https://relay.example.com/api/v1",
        model: "my-custom-seedance-alias",
        dryRun: true,
        ...body,
      }),
    });
    const res = await storyboardFilmRoute(req, { params: Promise.resolve({ id: "demo" }) });
    return { status: res.status, data: await res.json() };
  }

  it("keeps custom alias verbatim when allowCustomModel=true and returns customPassthrough=true", async () => {
    const res = await previewFilm({ allowCustomModel: true });
    expect(res.status).toBe(200);
    expect(res.data.model).toBe("my-custom-seedance-alias");
    expect(res.data.customPassthrough).toBe(true);
    expect(res.data.swappedFrom).toBeUndefined();
  });

  it("honors CLIPFORGE_RELAY_PASSTHROUGH=1 env var and video_relay_passthrough DB setting", async () => {
    process.env.CLIPFORGE_RELAY_PASSTHROUGH = "1";
    const fromEnv = await previewFilm({});
    expect(fromEnv.data.model).toBe("my-custom-seedance-alias");
    expect(fromEnv.data.customPassthrough).toBe(true);

    delete process.env.CLIPFORGE_RELAY_PASSTHROUGH;
    dbMockState.relayPassthroughSetting = true;
    const fromDb = await previewFilm({});
    expect(fromDb.data.model).toBe("my-custom-seedance-alias");
    expect(fromDb.data.customPassthrough).toBe(true);

    // Explicit allowCustomModel=false overrides DB/env
    const disabled = await previewFilm({ allowCustomModel: false });
    expect(disabled.data.customPassthrough).toBe(false);
    expect(disabled.data.swappedFrom).toBe("my-custom-seedance-alias");
  });
});

it("keeps the explicitly selected safe route in a probe recommendation without transmitting the fragment", async () => {
  const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).endsWith("/models")) return Response.json({ data: [{ id: "wan3-video" }] });
    if (init?.method === "OPTIONS" && String(input).endsWith("/video/generations")) return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return new Response(null, { status: 404 });
  });
  const result = await probeVideoRelayEndpoint({
    baseUrl: "https://proxy.example.net/v1/video/generations#video-status=/video/generations/{id}&video-content=/videos/{id}/content",
    apiKey: "key", fetchImpl: fakeFetch,
  });
  expect(result.protocol).toBe("openai-video-generations");
  expect(result.recommendation?.baseUrl).toBe("https://proxy.example.net/v1/video/generations#video-status=%2Fvideo%2Fgenerations%2F%7Bid%7D&video-content=%2Fvideos%2F%7Bid%7D%2Fcontent");
  expect(fakeFetch.mock.calls.every(([url, init]) => !String(url).includes("#") && ["GET", "OPTIONS"].includes(init?.method ?? "GET"))).toBe(true);
  expect(result.capabilities.videoStatus).toBe("unverified");
});
