// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST as uploadPost } from "@/app/api/upload/route";
import { POST as productUploadPost } from "@/app/api/products/upload/route";
import { GET as filesGet } from "@/app/api/files/[...path]/route";
import { GET as outputGet } from "@/app/api/output/[...path]/route";

const prevDataDir = process.env.APP_DATA_DIR;
let dataDir: string;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "clipforge-sec-"));
  process.env.APP_DATA_DIR = dataDir;
});

afterEach(async () => {
  if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
  else process.env.APP_DATA_DIR = prevDataDir;
  await rm(dataDir, { recursive: true, force: true });
});

function makeUploadRequest(url: string, fieldName: "projectId" | "productId", id: string, file: File): NextRequest {
  const form = new FormData();
  form.append(fieldName, id);
  form.append("files", file);
  return new NextRequest(url, { method: "POST", body: form });
}

describe("SVG upload blocking (GHSA-2464-fhr4-w9xw / XSS & librsvg hardening)", () => {
  const svgPayload = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it("rejects image/svg+xml and .svg uploads on /api/upload", async () => {
    const svgFile = new File([svgPayload], "evil.svg", { type: "image/svg+xml" });
    const res1 = await uploadPost(makeUploadRequest("http://localhost/api/upload", "projectId", "proj-1", svgFile));
    expect(res1.status).toBe(400);

    // Even if MIME is spoofed as image/png, .svg extension must still be rejected
    const spoofedExt = new File([svgPayload], "evil.svg", { type: "image/png" });
    const res2 = await uploadPost(makeUploadRequest("http://localhost/api/upload", "projectId", "proj-1", spoofedExt));
    expect(res2.status).toBe(400);

    // Even if extension is .png, image/svg+xml MIME must still be rejected
    const spoofedMime = new File([svgPayload], "evil.png", { type: "image/svg+xml" });
    const res3 = await uploadPost(makeUploadRequest("http://localhost/api/upload", "projectId", "proj-1", spoofedMime));
    expect(res3.status).toBe(400);

    // Legitimate PNG upload still succeeds
    const validPng = new File([pngBytes], "product.png", { type: "image/png" });
    const resOk = await uploadPost(makeUploadRequest("http://localhost/api/upload", "projectId", "proj-1", validPng));
    expect(resOk.status).toBe(200);
    const json = await resOk.json();
    expect(json.paths).toHaveLength(1);
    expect(json.paths[0]).toMatch(/^\/api\/files\/proj-1\/.*\.png$/);
  });

  it("rejects image/svg+xml and .svg uploads on /api/products/upload", async () => {
    const svgFile = new File([svgPayload], "evil.svg", { type: "image/svg+xml" });
    const res1 = await productUploadPost(
      makeUploadRequest("http://localhost/api/products/upload", "productId", "prod-1", svgFile)
    );
    expect(res1.status).toBe(400);

    const spoofedExt = new File([svgPayload], "evil.svg", { type: "image/jpeg" });
    const res2 = await productUploadPost(
      makeUploadRequest("http://localhost/api/products/upload", "productId", "prod-1", spoofedExt)
    );
    expect(res2.status).toBe(400);
  });
});

describe("Range & compression safety on /api/files and /api/output", () => {
  it("sets no-transform and identity encoding on 206 Partial Content and 200 responses", async () => {
    const payload = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyz");
    const uploadDir = join(dataDir, "uploads", "proj-1");
    const outputDir = join(dataDir, "output", "proj-1");
    await mkdir(uploadDir, { recursive: true });
    await mkdir(outputDir, { recursive: true });
    await writeFile(join(uploadDir, "clip.mp4"), payload);
    await writeFile(join(outputDir, "final.mp4"), payload);

    // /api/files 206 Partial Content
    const filesRangeReq = new NextRequest("http://localhost/api/files/proj-1/clip.mp4", {
      headers: { range: "bytes=0-9" },
    });
    const filesRangeRes = await filesGet(filesRangeReq, { params: Promise.resolve({ path: ["proj-1", "clip.mp4"] }) });
    expect(filesRangeRes.status).toBe(206);
    expect(filesRangeRes.headers.get("accept-ranges")).toBe("bytes");
    expect(filesRangeRes.headers.get("content-range")).toBe(`bytes 0-9/${payload.length}`);
    expect(filesRangeRes.headers.get("content-length")).toBe("10");
    expect(filesRangeRes.headers.get("content-encoding")).toBe("identity");
    expect(filesRangeRes.headers.get("cache-control")).toContain("no-transform");
    expect(await filesRangeRes.text()).toBe("0123456789");

    // /api/output 206 Partial Content
    const outRangeReq = new NextRequest("http://localhost/api/output/proj-1/final.mp4", {
      headers: { range: "bytes=10-15" },
    });
    const outRangeRes = await outputGet(outRangeReq, { params: Promise.resolve({ path: ["proj-1", "final.mp4"] }) });
    expect(outRangeRes.status).toBe(206);
    expect(outRangeRes.headers.get("accept-ranges")).toBe("bytes");
    expect(outRangeRes.headers.get("content-range")).toBe(`bytes 10-15/${payload.length}`);
    expect(outRangeRes.headers.get("content-length")).toBe("6");
    expect(outRangeRes.headers.get("content-encoding")).toBe("identity");
    expect(outRangeRes.headers.get("cache-control")).toContain("no-transform");
    expect(await outRangeRes.text()).toBe("abcdef");

    // /api/output 200 Full Content
    const outFullReq = new NextRequest("http://localhost/api/output/proj-1/final.mp4");
    const outFullRes = await outputGet(outFullReq, { params: Promise.resolve({ path: ["proj-1", "final.mp4"] }) });
    expect(outFullRes.status).toBe(200);
    expect(outFullRes.headers.get("content-encoding")).toBe("identity");
    expect(outFullRes.headers.get("cache-control")).toContain("no-transform");
    expect(await outFullRes.text()).toBe(payload.toString());
  });
});
