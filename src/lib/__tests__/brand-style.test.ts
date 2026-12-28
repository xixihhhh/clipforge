// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { POST as preview } from "@/app/api/brand-style/preview/route";
import { POST as compose } from "@/app/api/project/[id]/compose/route";
import { brandTitle, BRAND_PRESETS, isBrandStyle, parseBrandStyle, withStrokeWidth } from "@/lib/brand-style";
import { renderBrandTitle } from "@/lib/video-composer/brand-title";
import { buildComposeInvocation, composeVideo, type ComposeConfig } from "@/lib/video-composer/composer";

const hook = BRAND_PRESETS[0];
const request = (data: object) => new NextRequest("http://localhost/api/brand-style/preview",
  { method: "POST", body: JSON.stringify(data) });

describe("HotClip brand-style.v1", () => {
  it("preserves every preset, color, position and Unicode code point without coercion", () => {
    expect(BRAND_PRESETS.map(p => p.preset)).toEqual(["hook-banner", "editorial-lower-third", "podcast-speaker-tag", "promo-highlight-pill"]);
    for (const p of BRAND_PRESETS) expect(parseBrandStyle(JSON.stringify(p))).toStrictEqual(p);
    const custom = { ...hook, name: "新品🎬", title: { ...hook.title, text: "🎬".repeat(120), x: 0.33125, strokeColor: "#abcdEF" } };
    expect(parseBrandStyle(JSON.stringify(custom))).toStrictEqual(custom);
    expect(brandTitle(hook, "短片")).toBe("短片");
    expect(brandTitle(BRAND_PRESETS[2], "短片")).toBe("HOST");
  });
  it("suggests contrast only when first enabling a stroke of the same color", () => {
    expect(withStrokeWidth(hook.title, 4)).toEqual({ strokeWidth: 4, strokeColor: "#FFFFFF" });
    expect(withStrokeWidth({ ...hook.title, strokeWidth: 1 }, 4)).toEqual({ strokeWidth: 4 });
    expect(withStrokeWidth(hook.subtitle, 0)).toEqual({ strokeWidth: 0 });
  });
  it.each([{ schema: "other" }, { name: "  " }, { safeMargin: -1 }, { preset: "default" }, { url: "ignored" },
    { subtitle: undefined }, { title: { ...hook.title, fontSize: 40.5 } }, { title: { ...hook.title, strokeWidth: 13 } },
    { title: { ...hook.title, x: "0" } }, { title: { ...hook.title, y: 1.01 } }, { title: { ...hook.title, text: "a\nb" } },
    { title: { ...hook.title, text: "🎬".repeat(121) } }, { title: { ...hook.title, radius: 101 } },
    { title: { ...hook.title, backgroundOpacity: -1 } }, { title: { ...hook.title, color: "url(bad)" } },
    { title: { ...hook.title, paddingY: 81 } }, { title: { ...hook.title, font: "unexpected" } }])
  ("rejects malformed fields %j", fields => {
    expect(isBrandStyle({ ...hook, ...fields })).toBe(false);
  });
  it("rejects a malformed style before starting a render or looking up a project", async () => {
    const body = { brandStyle: { ...hook, title: null }, project: "Title", aspectRatio: "9:16", resolution: "720p" };
    expect((await preview(request(body))).status).toBe(400);
    expect((await compose(request(body), { params: Promise.resolve({ id: "p" }) })).status).toBe(400);
  });
  it("uses one raster for preview and render, preserving the safe area and both name tags", async () => {
    for (const p of BRAND_PRESETS) {
      const style = { ...p, title: { ...p.title, text: "<i>口播 & 59%</i>" } };
      const { png, bounds } = await renderBrandTitle(style, "ClipForge", 720, 1280);
      const response = await preview(request({ brandStyle: style, project: "ClipForge", aspectRatio: "9:16", resolution: "720p" }));
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(png)).toBe(true);
      const { width, height, hasAlpha } = await sharp(png).metadata();
      expect([width, height, hasAlpha]).toEqual([720, 1280, true]);
      const margin = Math.round(style.safeMargin * 720 / 1080);
      for (const box of bounds) {
        expect(box.left).toBeGreaterThanOrEqual(margin);
        expect(box.top).toBeGreaterThanOrEqual(margin);
        expect(box.left + box.width).toBeLessThanOrEqual(720 - margin);
        expect(box.top + box.height).toBeLessThanOrEqual(1280 - margin);
      }
      const [a, b] = bounds;
      expect(a.left + a.width <= b.left || a.top + a.height <= b.top).toBe(true);
    }
  }, 120000);
  it("fits long copy in landscape, hides an empty second line and renders real strokes and transparency", async () => {
    const custom = { ...hook, safeMargin: 200, title: { ...hook.title, text: "好".repeat(120), x: 1, y: 0,
      fontSize: 160, strokeWidth: 6, strokeColor: "#FF0000", backgroundOpacity: 0 }, subtitle: { ...hook.subtitle, text: "" } };
    const { png, bounds } = await renderBrandTitle(custom, "", 1280, 720);
    expect(bounds).toHaveLength(1);
    expect(bounds[0].left + bounds[0].width).toBeLessThanOrEqual(1043);
    expect(bounds[0].top).toBe(237);
    expect(bounds[0].height).toBeLessThanOrEqual(246);
    const pixels = await sharp(png).raw().toBuffer();
    expect(pixels[3]).toBe(0);
    expect(pixels.indexOf(Buffer.from([255, 0, 0, 255]))).toBeGreaterThan(0);
  }, 60000);
  it("burns the preview into a real MP4 at the start and end without replacing spoken captions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "brand-style-"));
    vi.stubEnv("APP_DATA_DIR", dir);
    try {
      mkdirSync(join(dir, "output", "p"), { recursive: true });
      const image = join(dir, "source.png"), brandTitlePath = join(dir, "title.png");
      await sharp({ create: { width: 720, height: 1280, channels: 3, background: "#131313" } }).png().toFile(image);
      const { png, bounds } = await renderBrandTitle(hook, "Spring", 720, 1280);
      writeFileSync(brandTitlePath, png);
      const config: ComposeConfig = { projectId: "p", clips: [{ filePath: image, duration: 1, type: "image", motion: "static", transition: "direct_concat" }],
        output: { resolution: "720p", aspectRatio: "9:16" }, brandTitlePath };
      const inv = buildComposeInvocation({ ...config, subtitle: { texts: [{ text: "original", startTime: 0, endTime: 1 }] } });
      expect(inv.filterComplex).toContain("[brand_title]drawtext");
      const output = await composeVideo(config);
      expect(readFileSync(output).length).toBeGreaterThan(1000);
      for (const time of ["0.1", "0.8"]) {
        const frame = execFileSync("ffmpeg", ["-v", "error", "-ss", time, "-i", output, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"]);
        const { left, top, width, height } = bounds[0];
        const [r, g, b] = await sharp(frame).extract({ left, top, width, height }).resize(1, 1).raw().toBuffer();
        expect(r).toBeGreaterThan(150);
        expect(g).toBeGreaterThan(130);
        expect(b).toBeLessThan(100);
      }
    } finally { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); }
  }, 120000);
});
