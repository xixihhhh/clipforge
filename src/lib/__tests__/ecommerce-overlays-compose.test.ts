// @vitest-environment node
import { existsSync } from "fs";
import { mkdtemp, rm, stat } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { execFile } from "child_process";
import { promisify } from "util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  normalizeEcommerceOverlayRequests,
  renderEcommerceOverlaysToFiles,
} from "@/lib/video-composer/ecommerce-overlay-render";
import { buildComposeInvocation, composeVideo, type ComposeConfig } from "@/lib/video-composer/composer";

const execFileAsync = promisify(execFile);

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), "clipforge-ecom-ov-"));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("ecommerce-overlays composer integration", () => {
  it("normalizes overlayPreset and explicit ecommerceOverlay requests with duration clamping", () => {
    const fromPreset = normalizeEcommerceOverlayRequests(
      { overlayPreset: "price-drop" },
      {
        productName: "Matcha Whisk Set",
        productPrice: "$29",
        platform: "tiktok",
        totalDuration: 10,
      }
    );
    expect(fromPreset).toHaveLength(1);
    expect(fromPreset[0].spec.type).toBe("price-drop");
    expect(fromPreset[0].startSec).toBeGreaterThanOrEqual(0);
    expect(fromPreset[0].endSec).toBeLessThanOrEqual(10);

    const explicit = normalizeEcommerceOverlayRequests(
      {
        ecommerceOverlay: {
          spec: { type: "cta-pill", text: "Tap Cart", platform: "shopify" },
          startSec: 2,
          endSec: 99, // clamped to totalDuration
          anchor: "bottom-center",
        },
      },
      { totalDuration: 8 }
    );
    expect(explicit).toHaveLength(1);
    expect(explicit[0].spec).toMatchObject({ type: "cta-pill", text: "Tap Cart" });
    expect(explicit[0].startSec).toBe(2);
    expect(explicit[0].endSec).toBe(8);

    // No overlay requested -> empty array (no-op fallback)
    expect(normalizeEcommerceOverlayRequests({}, { totalDuration: 8 })).toEqual([]);
  });

  it("rasterizes SVG overlay cards to valid PNGs and wires safe-zone overlay filtergraph into buildComposeInvocation", async () => {
    const items = normalizeEcommerceOverlayRequests(
      {
        ecommerceOverlays: [
          {
            id: "deal",
            spec: { type: "price-drop", originalPrice: "99", promoPrice: "49", currency: "$" },
            startSec: 0.5,
            endSec: 4.5,
            anchor: "bottom-left",
          },
          {
            id: "cta",
            spec: { type: "cta-pill", text: "Order Now", platform: "tiktok" },
            startSec: 5.0,
            endSec: 8.0,
            anchor: "bottom-center",
          },
        ],
      },
      { platform: "tiktok", totalDuration: 8 }
    );

    const { overlays, warning } = await renderEcommerceOverlaysToFiles(items, workDir);
    expect(warning).toBeUndefined();
    expect(overlays).toHaveLength(2);
    for (const ov of overlays) {
      expect(existsSync(ov.imagePath)).toBe(true);
      const info = await stat(ov.imagePath);
      expect(info.size).toBeGreaterThan(200);
    }

    const baseConfig: ComposeConfig = {
      projectId: "proj-ov-1",
      clips: [{ type: "image", filePath: "/tmp/a.jpg", duration: 8, transition: "direct_concat" }],
      output: { resolution: "1080p", aspectRatio: "9:16" },
    };

    // Baseline without overlays has no ecom_ov_out stream
    const withoutOv = buildComposeInvocation(baseConfig);
    expect(withoutOv.filterComplex).not.toContain("ecom_ov_out");

    // With overlays: inputs include both PNGs, filterComplex chains both overlays with safe-zone coordinates & enable windows
    const withOv = buildComposeInvocation({
      ...baseConfig,
      platform: "tiktok",
      ecommerceOverlays: overlays,
    });
    expect(withOv.inputArgs).toContain(overlays[0].imagePath);
    expect(withOv.inputArgs).toContain(overlays[1].imagePath);
    expect(withOv.filterComplex).toContain("overlay=x=");
    expect(withOv.filterComplex).toContain("between(t,0.500,4.500)");
    expect(withOv.filterComplex).toContain("between(t,5.000,8.000)");
    expect(withOv.filterComplex).toContain("[ecom_ov_out]");
    expect(withOv.outputArgs).toContain("[ecom_ov_out]");
  });

  it("actually burns a rasterized e-commerce overlay card onto a real MP4 via FFmpeg", async () => {
    const prevDataDir = process.env.APP_DATA_DIR;
    const prevFfmpeg = process.env.FFMPEG_PATH;
    try {
      process.env.APP_DATA_DIR = workDir;
      // Use bundled ffmpeg-static so this test stays deterministic across FFmpeg 6/8/9 hosts
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ffmpegStatic = require("ffmpeg-static") as string | null;
      if (ffmpegStatic) process.env.FFMPEG_PATH = ffmpegStatic;

      const bgPath = join(workDir, "bg.png");
      await sharp({
        create: { width: 720, height: 1280, channels: 3, background: { r: 30, g: 35, b: 48 } },
      })
        .png()
        .toFile(bgPath);

      const items = normalizeEcommerceOverlayRequests(
        {
          overlayPreset: "price-drop",
        },
        {
          productName: "Espresso",
          productPrice: "$49",
          platform: "tiktok",
          totalDuration: 1.5,
        }
      );
      const { overlays } = await renderEcommerceOverlaysToFiles(items, join(workDir, "overlays"));
      expect(overlays).toHaveLength(1);

      const outPath = await composeVideo({
        projectId: "proj-burn-test",
        clips: [{ type: "image", filePath: bgPath, duration: 1.5, transition: "direct_concat" }],
        output: { resolution: "720p", aspectRatio: "9:16", videoPreset: "ultrafast", crf: 28 },
        platform: "tiktok",
        ecommerceOverlays: overlays,
      });

      expect(existsSync(outPath)).toBe(true);
      const outStat = await stat(outPath);
      expect(outStat.size).toBeGreaterThan(2000);
      // Verify output is readable by ffmpeg
      const bin = process.env.FFMPEG_PATH || "ffmpeg";
      await execFileAsync(bin, ["-v", "error", "-i", outPath, "-f", "null", "-"]);
    } finally {
      if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
      else process.env.APP_DATA_DIR = prevDataDir;
      if (prevFfmpeg === undefined) delete process.env.FFMPEG_PATH;
      else process.env.FFMPEG_PATH = prevFfmpeg;
    }
  }, 30_000);

  it("executes real FFmpeg kinetic slide-up/pop-in + 3-layer foreground depth matte composition cleanly", async () => {
    const prevDataDir = process.env.APP_DATA_DIR;
    const prevFfmpeg = process.env.FFMPEG_PATH;
    try {
      process.env.APP_DATA_DIR = workDir;
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ffmpegStatic = require("ffmpeg-static") as string | null;
      if (ffmpegStatic) process.env.FFMPEG_PATH = ffmpegStatic;

      const bgPath = join(workDir, "bg-depth.png");
      await sharp({
        create: { width: 720, height: 1280, channels: 3, background: { r: 22, g: 24, b: 36 } },
      })
        .png()
        .toFile(bgPath);

      // Synthetic RGBA foreground silhouette (presenter cutout centered with transparent backdrop)
      const fgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" viewBox="0 0 720 1280">
        <circle cx="360" cy="460" r="95" fill="#F5D0B5"/>
        <path d="M 190 1280 C 200 760, 260 610, 360 610 C 460 610, 520 760, 530 1280 Z" fill="#1E293B"/>
      </svg>`;
      const fgMattePath = join(workDir, "presenter-fg.png");
      await sharp(Buffer.from(fgSvg, "utf8")).png().toFile(fgMattePath);

      const items = normalizeEcommerceOverlayRequests(
        {
          ecommerceOverlays: [
            {
              id: "slam-behind",
              spec: { type: "price-drop-slam", originalPrice: "999", promoPrice: "99", currency: "¥" },
              startSec: 0.2,
              endSec: 1.4,
              animation: "slide-up",
              animationDurationSec: 0.3,
              layer: "behind-subject",
            },
            {
              id: "comment-front",
              spec: { type: "live-comment-box", author: "@ugc_fan", comment: "Link please?" },
              startSec: 0.1,
              endSec: 1.2,
              animation: "pop-in",
              animationDurationSec: 0.25,
              layer: "front",
            },
          ],
        },
        { productName: "Serum", productPrice: "¥99", platform: "douyin", totalDuration: 1.5 },
      );

      const { overlays } = await renderEcommerceOverlaysToFiles(items, join(workDir, "kinetic-ov"));
      expect(overlays).toHaveLength(2);
      expect(overlays[0].animation).toBe("slide-up");
      expect(overlays[0].layer).toBe("behind-subject");
      expect(overlays[1].animation).toBe("pop-in");
      expect(overlays[1].layer).toBe("front");

      const outPath = await composeVideo({
        projectId: "proj-kinetic-depth",
        clips: [{ type: "image", filePath: bgPath, duration: 1.5, transition: "direct_concat" }],
        output: { resolution: "720p", aspectRatio: "9:16", videoPreset: "ultrafast", crf: 28 },
        platform: "douyin",
        ecommerceOverlays: overlays,
        foregroundMattePath: fgMattePath,
      });

      expect(existsSync(outPath)).toBe(true);
      const outStat = await stat(outPath);
      expect(outStat.size).toBeGreaterThan(2000);
      const bin = process.env.FFMPEG_PATH || "ffmpeg";
      await execFileAsync(bin, ["-v", "error", "-i", outPath, "-f", "null", "-"]);
    } finally {
      if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
      else process.env.APP_DATA_DIR = prevDataDir;
      if (prevFfmpeg === undefined) delete process.env.FFMPEG_PATH;
      else process.env.FFMPEG_PATH = prevFfmpeg;
    }
  }, 30_000);
});
