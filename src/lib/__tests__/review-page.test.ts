// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

const prevDataDir = process.env.APP_DATA_DIR;
const dataDir = mkdtempSync(join(tmpdir(), "clipforge-review-html-"));
process.env.APP_DATA_DIR = dataDir;

import { getDb } from "@/lib/db";
import { compositions, projects, scripts } from "@/lib/db/schema";
import { renderOfflineReviewHtml, sanitizeReviewMediaUrl } from "@/lib/review-page";
import { GET as reviewHtmlGet, POST as reviewHtmlPost } from "@/app/api/project/[id]/review-html/route";

afterAll(() => {
  if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
  else process.env.APP_DATA_DIR = prevDataDir;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("renderOfflineReviewHtml", () => {
  it("generates a self-contained offline 9:16 phone-frame review deck with safe-zone toggles, timeline, and annotation patcher", () => {
    const html = renderOfflineReviewHtml({
      projectId: "proj-rev-1",
      projectName: "Matcha Whisk Launch",
      compositionId: "comp-99",
      videoSrc: "./final.mp4",
      defaultPlatform: "tiktok",
      durationSec: 9,
      aigcBadge: true,
      shots: [
        { shotId: 1, startSec: 0, endSec: 3, role: "hook", description: "Whisk froths matcha", voiceover: "Silky foam in 8 seconds." },
        { shotId: 2, startSec: 3, endSec: 6.5, role: "demo", description: "Macro pour over ice", overlayPreset: "price-drop-slam" },
        { shotId: 3, startSec: 6.5, endSec: 9, role: "cta", description: "Tap TikTok Shop cart", overlayPreset: "cta-pill" },
      ],
    });

    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("Matcha Whisk Launch");
    expect(html).toContain('<video id="review-video" src="./final.mp4"');
    expect(html).toContain('data-platform="douyin"');
    expect(html).toContain('data-platform="tiktok"');
    expect(html).toContain('data-platform="xiaohongshu"');
    expect(html).toContain('data-platform="reels"');
    expect(html).toContain('data-platform="shorts"');
    expect(html).toContain("Shot Timeline Jump List");
    expect(html).toContain("Click-to-Annotate Revision Control");
    expect(html).toContain("clipforge_compose");
    // Must be completely offline (no external stylesheet or script CDN links)
    expect(html).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:\/\//i);
  });

  it("hardens XSS payloads in project metadata and blocks unsafe media URL schemes", () => {
    expect(sanitizeReviewMediaUrl("javascript:alert(1)")).toBe("");
    expect(sanitizeReviewMediaUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizeReviewMediaUrl("./final.mp4")).toBe("./final.mp4");
    expect(sanitizeReviewMediaUrl("/api/output/p1/out.mp4")).toBe("/api/output/p1/out.mp4");

    const html = renderOfflineReviewHtml({
      projectId: "proj-xss",
      projectName: `</script><script>alert("pwn")</script>`,
      videoSrc: "javascript:alert(1)",
      shots: [{ shotId: 1, startSec: 0, endSec: 2, description: `"><img src=x onerror=alert(1)>` }],
    });

    expect(html).not.toContain(`</script><script>alert("pwn")</script>`);
    expect(html).not.toContain(`src="javascript:alert(1)"`);
    expect(html).toContain("\\u003c/script\\u003e");
  });
});

describe("GET & POST /api/project/[id]/review-html", () => {
  const projectId = "proj-review-route-1";

  beforeEach(async () => {
    const db = getDb();
    await db.delete(compositions);
    await db.delete(scripts);
    await db.delete(projects);

    await db.insert(projects).values({
      id: projectId,
      name: "Espresso Grinder Pro",
      productName: "Espresso Grinder Pro",
      status: "done",
    });

    await db.insert(scripts).values({
      id: "script-rev-1",
      projectId,
      version: 1,
      styleType: "pain_point",
      title: "Grinder Launch",
      totalDuration: 6,
      selected: true,
      shots: [
        {
          shotId: 1,
          type: "hook",
          duration: 3,
          description: "Grinder pours uniform grounds",
          camera: "push_in",
          visualSource: "ai_generate",
          transition: "direct_concat",
          voiceover: "Tired of uneven bitter shots?",
        },
        {
          shotId: 2,
          type: "cta",
          duration: 3,
          description: "Espresso extraction close-up",
          camera: "static",
          visualSource: "product_image",
          transition: "direct_concat",
          voiceover: "Tap below to upgrade your morning cup.",
        },
      ],
    });

    await db.insert(compositions).values({
      id: "comp-rev-1",
      projectId,
      scriptId: "script-rev-1",
      outputPath: join(dataDir, "output", projectId, "final-render.mp4"),
      resolution: "1080p",
      aspectRatio: "9:16",
      duration: 6000,
      aigcBadge: true,
      status: "done",
    });
  });

  it("serves interactive offline HTML via GET and persists review.html via POST", async () => {
    const getRes = await reviewHtmlGet(
      new NextRequest(`http://localhost/api/project/${projectId}/review-html?platform=douyin`),
      { params: Promise.resolve({ id: projectId }) },
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("content-type")).toContain("text/html");
    const html = await getRes.text();
    expect(html).toContain("Espresso Grinder Pro");
    expect(html).toContain(`/api/output/${projectId}/final-render.mp4`);
    expect(html).toContain("GB 45438 AIGC: ON");

    const postRes = await reviewHtmlPost(
      new NextRequest(`http://localhost/api/project/${projectId}/review-html`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ platform: "tiktok", save: true, includeHtml: false }),
      }),
      { params: Promise.resolve({ id: projectId }) },
    );
    expect(postRes.status).toBe(200);
    const data = await postRes.json();
    expect(data.ok).toBe(true);
    expect(data.compositionId).toBe("comp-rev-1");
    expect(data.platform).toBe("tiktok");
    expect(data.shotCount).toBe(2);
    expect(data.filePath).toBeTruthy();
    expect(existsSync(data.filePath)).toBe(true);
    expect(readFileSync(data.filePath, "utf8")).toContain("Espresso Grinder Pro");
  });

  it("returns 400 for invalid project ID and 404 for unknown project", async () => {
    const badRes = await reviewHtmlGet(
      new NextRequest("http://localhost/api/project/bad..id/review-html"),
      { params: Promise.resolve({ id: "bad..id" }) },
    );
    expect(badRes.status).toBe(400);

    const missingRes = await reviewHtmlPost(
      new NextRequest("http://localhost/api/project/missing-proj/review-html", { method: "POST" }),
      { params: Promise.resolve({ id: "missing-proj" }) },
    );
    expect(missingRes.status).toBe(404);
  });
});
