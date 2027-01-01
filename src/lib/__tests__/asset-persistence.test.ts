// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertSafeAssetUrl, persistAssetSource } from "@/lib/asset-persistence";
import { validateOrDelete } from "@/lib/media-validate";
import { MAX_DOWNLOAD_BYTES } from "@/lib/providers/stock-types";

vi.mock("@/lib/media-validate", () => ({ validateOrDelete: vi.fn() }));

let directory: string;
const fetchMock = vi.fn();

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "clipforge-asset-persist-"));
  vi.stubEnv("APP_DATA_DIR", directory);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  vi.mocked(validateOrDelete).mockReset().mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("assertSafeAssetUrl", () => {
  it("blocks non-http(s) schemes", async () => {
    await expect(assertSafeAssetUrl("file:///etc/passwd")).rejects.toThrow("不支持的素材来源协议");
    await expect(assertSafeAssetUrl("ftp://8.8.8.8/clip.mp4")).rejects.toThrow("不支持的素材来源协议");
    await expect(assertSafeAssetUrl("javascript:alert(1)")).rejects.toThrow("不支持的素材来源协议");
  });

  it("blocks private, loopback, link-local, metadata, and IPv6 ULA/loopback targets", async () => {
    const blocked = [
      "https://127.0.0.1/a.png",
      "https://localhost/a.png",
      "https://[::1]/a.png",
      "https://[::ffff:127.0.0.1]/a.png",
      "https://[::ffff:169.254.169.254]/latest/meta-data/",
      "https://[::ffff:10.0.0.8]/secret.png",
      "https://[::127.0.0.1]/secret.png",
      "https://[64:ff9b::169.254.169.254]/latest/meta-data/",
      "https://[2002:7f00:0001::]/secret.png",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.8/secret.png",
      "https://172.16.0.1/secret.png",
      "https://192.168.1.10/secret.png",
      "https://[fe80::1]/secret.png",
      "https://[fd00::1]/secret.png",
      "https://metadata.google.internal/computeMetadata/v1/",
    ];
    for (const url of blocked) {
      await expect(assertSafeAssetUrl(url)).rejects.toThrow("目标地址被拒绝");
    }
  });

  it("blocks DNS names that resolve to private or link-local IPs", async () => {
    await expect(
      assertSafeAssetUrl("https://evil.example.com/img.png", {
        lookupFn: async () => [{ address: "169.254.169.254" }],
      }),
    ).rejects.toThrow("目标地址被拒绝");

    await expect(
      assertSafeAssetUrl("https://rebind.example.com/img.png", {
        lookupFn: async () => [{ address: "93.184.216.34" }, { address: "10.0.0.2" }],
      }),
    ).rejects.toThrow("目标地址被拒绝");
  });

  it("blocks plaintext http:// by default and only allows loopback http:// in explicit non-prod dev/test", async () => {
    await expect(
      assertSafeAssetUrl("http://93.184.216.34/clip.mp4"),
    ).rejects.toThrow("仅支持 https://");

    await expect(assertSafeAssetUrl("http://127.0.0.1:8188/view?filename=a.png")).rejects.toThrow("仅支持 https://");

    // Non-production explicit opt-in allows loopback only
    const allowed = await assertSafeAssetUrl("http://127.0.0.1:8188/view?filename=a.png", {
      allowLoopback: true,
    });
    expect(allowed.href).toBe("http://127.0.0.1:8188/view?filename=a.png");

    const allowedMapped = await assertSafeAssetUrl("http://[::ffff:127.0.0.1]:8188/view?filename=a.png", {
      allowLoopback: true,
    });
    expect(allowedMapped.href).toBe("http://[::ffff:7f00:1]:8188/view?filename=a.png");

    // Production still rejects loopback even when allowLoopback is passed
    vi.stubEnv("NODE_ENV", "production");
    await expect(
      assertSafeAssetUrl("http://127.0.0.1:8188/view?filename=a.png", { allowLoopback: true }),
    ).rejects.toThrow("仅支持 https://");
  });

  it("allows public HTTPS targets", async () => {
    const u = await assertSafeAssetUrl("https://cdn.example.com/shot-1.mp4", {
      lookupFn: async () => [{ address: "93.184.216.34" }],
    });
    expect(u.href).toBe("https://cdn.example.com/shot-1.mp4");
  });
});

describe("persistAssetSource hardening", () => {
  it("downloads validated HTTPS assets with redirect:error and persists under uploads", async () => {
    fetchMock.mockResolvedValue(
      new Response(Buffer.from("png-bytes"), {
        headers: { "content-type": "image/png" },
      }),
    );

    const localUrl = await persistAssetSource("proj-1", "https://cdn.example.com/shot.png", 1, "asset", {
      lookupFn: async () => [{ address: "93.184.216.34" }],
    });

    expect(localUrl).toMatch(/^\/api\/files\/proj-1\/asset-1-\d+-[a-f0-9]{8}\.png$/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "error" });
    expect(readFileSync(join(directory, "uploads", localUrl.replace("/api/files/", "")), "utf8")).toBe("png-bytes");
  });

  it("rejects SSRF URLs before calling fetch", async () => {
    await expect(
      persistAssetSource("proj-1", "https://169.254.169.254/latest/meta-data/", 1),
    ).rejects.toThrow("目标地址被拒绝");
    await expect(persistAssetSource("proj-1", "file:///etc/passwd", 1)).rejects.toThrow("不支持的素材来源协议");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("propagates fetch redirect:error failures and rejects oversized responses", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("redirect mode is set to error"));
    await expect(
      persistAssetSource("proj-1", "https://cdn.example.com/redirect.mp4", 1, "asset", {
        lookupFn: async () => [{ address: "93.184.216.34" }],
      }),
    ).rejects.toThrow(/redirect/i);

    fetchMock.mockResolvedValueOnce(
      new Response("x", {
        headers: { "content-type": "video/mp4", "content-length": String(MAX_DOWNLOAD_BYTES + 1) },
      }),
    );
    await expect(
      persistAssetSource("proj-1", "https://cdn.example.com/huge.mp4", 1, "asset", {
        lookupFn: async () => [{ address: "93.184.216.34" }],
      }),
    ).rejects.toThrow("超过上限");
  });

  it("continues supporting data URIs without hitting fetch", async () => {
    const localUrl = await persistAssetSource("proj-1", "data:image/png;base64,AA==", 2);
    expect(localUrl).toMatch(/^\/api\/files\/proj-1\/asset-2-.*\.png$/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
