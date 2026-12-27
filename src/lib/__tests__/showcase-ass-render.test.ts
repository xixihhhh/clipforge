// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ffmpegStatic from "ffmpeg-static";
import { eq } from "drizzle-orm";
import { POST as compose } from "@/app/api/project/[id]/compose/route";
import { buildFallbackAss, needsAssFallback } from "@/lib/video-composer/ass-fallback";
import { closeDbForTests, getDb } from "@/lib/db";
import { aiTasks, assets, compositions, projects, scripts } from "@/lib/db/schema";
import { localShowcase } from "@/lib/examples";
import { ffmpegBin } from "@/lib/ffmpeg-path";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "clipforge-ass-"));
  vi.stubEnv("APP_DATA_DIR", dir);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Unexpected network"); }));
  if (ffmpegStatic) vi.stubEnv("FFMPEG_PATH", ffmpegStatic);
});
afterEach(() => {
  closeDbForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

it("escapes caption overrides and preserves the badge, price and original cut times in libass", () => {
  const content = buildFallbackAss({ projectId: "p", clips: [], output: { resolution: "720p", aspectRatio: "16:9" },
    subtitle: { texts: [{ text: "报价 {test} ¥29", startTime: .3, endTime: 2.5 }], bottomInset: .1 },
    overlays: [{ style: "badge", text: "AI label", startTime: 0, endTime: 2 },
      { style: "price", text: "$3", startTime: 1, endTime: 2.5 }] });
  expect(content).toContain("PlayResX: 1280");
  expect(content).toContain("PlayResY: 720");
  expect(content).toContain("Dialogue: 0,0:00:00.30,0:00:02.50");
  expect(content).toContain("报价 \\{test\\} ¥29");
  expect(content).toContain("AI label");
  expect(content).toContain("$3");
  expect(content).toContain("\\an7\\pos(");
});

it("renders a local card with the actual desktop FFmpeg binary, including Linux without drawtext", async () => {
  const supports = execFileSync(ffmpegBin(), ["-hide_banner", "-filters"], { encoding: "utf8" });
  const requiresAss = !supports.includes(" drawtext ");
  expect(await needsAssFallback()).toBe(requiresAss);
  const sample = localShowcase("saas", "zh");
  const db = getDb();
  const clip = readFileSync(resolve("public/examples/saas/shot-1.mp4"));
  mkdirSync(join(dir, "uploads", "p"), { recursive: true });
  writeFileSync(join(dir, "uploads", "p", "shot.mp4"), clip);
  db.insert(projects).values({ id: "p", name: sample.productName, templateId: sample.id }).run();
  db.insert(scripts).values({ id: "s", projectId: "p", selected: true, styleType: "custom",
    shots: [{ ...sample.shots[0], duration: 1, voiceover: "全新发布 129 元" }] }).run();
  db.insert(assets).values({ projectId: "p", scriptId: "s", shotId: 1, type: "user_upload",
    filePath: "/api/files/p/shot.mp4", selected: true, status: "done" }).run();
  const request = new NextRequest("http://localhost/compose", { method: "POST", body: JSON.stringify({
    scriptId: "s", aspectRatio: "16:9", renderPreset: "fast", captionPreset: "minimal", aigcBadge: true,
  }) });
  const result = await compose(request, { params: Promise.resolve({ id: "p" }) });
  expect(result.status).toBe(202);
  const { compositionId } = await result.json();
  const get = () => db.select().from(compositions).where(eq(compositions.id, compositionId)).get()!;
  await vi.waitFor(() => expect(get().status).not.toBe("composing"), { timeout: 60_000, interval: 200 });
  const row = get();
  expect(row.status, row.failureReason ?? "").toBe("done");
  if (requiresAss) {
    const ass = readFileSync(join(dir, "output", "p", "karaoke_" + compositionId + ".ass"), "utf8");
    expect(ass).toContain("全新发布 129 元");
    expect(ass).toContain("内容由 AI 生成");
  }
  const pixels = execFileSync(ffmpegBin(), ["-v", "error", "-ss", "0.5", "-i", row.outputPath!,
    "-vf", "crop=640:96:320:600", "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-"]);
  // This region in the original pack is an empty blue caption area.
  expect(pixels.filter(y => y > 220).length).toBeGreaterThan(40);
  expect(fetch).not.toHaveBeenCalled();
  expect(db.select().from(aiTasks).all()).toHaveLength(0);
}, 75_000);
