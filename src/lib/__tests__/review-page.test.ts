// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { tmpdir } from "os";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { POST as feedback } from "@/app/api/project/[id]/review-feedback/route";
import { POST as revise } from "@/app/api/project/[id]/subtitle/route";
import { reviewTimeline } from "@/lib/review-delivery";

vi.mock("@/lib/media-probe", () => ({
  probeMedia: async () => ({ duration: 6, width: 90, height: 160, frameRate: 25 }),
}));

const prevDataDir = process.env.APP_DATA_DIR;
const dataDir = mkdtempSync(join(tmpdir(), "clipforge-review-html-"));
process.env.APP_DATA_DIR = dataDir;

import { closeDbForTests, getDb } from "@/lib/db";
import { compositions, projects, scripts } from "@/lib/db/schema";
import { renderOfflineReviewHtml, sanitizeReviewMediaUrl } from "@/lib/review-page";
import { GET as reviewHtmlGet, POST as reviewHtmlPost } from "@/app/api/project/[id]/review-html/route";

afterAll(() => {
  closeDbForTests();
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

  const output = join(dataDir, "output", projectId, "final-render.mp4");
  const ctx = { params: Promise.resolve({ id: projectId }) };
  const url = `http://localhost/api/project/${projectId}/review-html`;
  const send = (patch: unknown, query = "") => feedback(new NextRequest(url.replace("review-html", "review-feedback") + query, {
    method: "POST", body: JSON.stringify(patch),
  }), ctx);
  beforeEach(async () => {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, "original-media");
    writeFileSync(output + ".timeline.json", JSON.stringify({ boundaries: [1.75], total: 6 }));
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
    const page = readFileSync(data.filePath, "utf8");
    expect(page).toContain('src="./final.mp4"');
    expect(page).not.toMatch(/\/api\/output|Grinder pours|Tap below|Espresso Grinder Pro/);
    expect(readFileSync(join(dirname(data.filePath), "final.mp4"), "utf8")).toBe("original-media");
    const meta = JSON.parse(readFileSync(join(dirname(data.filePath), "review-meta.json"), "utf8"));
    expect(meta.mediaSha256).toBe(createHash("sha256").update("original-media").digest("hex"));
    expect(meta.shots[1].startSec).toBe(1.75);
    for (const k of ["deliveryId", "mediaSha256", "projectRevision"]) {
      expect(data[k]).toBe(meta[k]);
      expect(page).toContain(meta[k]);
    }
  });

  it("downloads a portable ZIP by default, ignoring arbitrary media overrides", async () => {
    const res = await reviewHtmlGet(new NextRequest(url + "?download=1&videoSrc=https://example.org/private"), ctx);
    expect(res.headers.get("content-type")).toBe("application/zip");
    const zip = Buffer.from(await res.arrayBuffer());
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    for (const entry of ["review.html", "review-meta.json", "final.mp4", "original-media"]) expect(zip.includes(entry)).toBe(true);
    expect(zip.toString()).not.toMatch(/example.org|\/api\/output|Grinder pours|Tap below/);
  });

  it("locates the pin on the rendered cut and validates each import without mutating the script", async () => {
    const response = await reviewHtmlPost(new NextRequest(url, { method: "POST", body: '{"save":false,"includeHtml":false}' }), ctx);
    const { deliveryId, compositionId, mediaSha256, projectRevision } = await response.json();
    const pin = { timeSec: 1.75, shotId: 1, xPct: 0, yPct: 99, category: "caption_fix", severity: "medium", note: "price" };
    const patch = { schema: "clipforge.feedback.v1", projectId, compositionId, deliveryId, mediaSha256, projectRevision,
      annotations: [pin, pin], decision: "approved" };
    for (let i = 0; i < 2; i++) {
      const res = await send(patch);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ readOnly: true, decision: "approved", annotations: [{ ...pin, shotId: 2 }] });
    }
    for (const field of ["projectId", "compositionId", "mediaSha256", "deliveryId", "projectRevision", "schema", "decision"]) {
      expect((await send({ ...patch, [field]: "older" })).status).toBe(409);
    }
    expect((await send({ ...patch, annotations: [{ ...pin, timeSec: 6.1 }] })).status).toBe(409);
    expect((await send({ ...patch, annotations: [{ ...pin, xPct: -1 }] })).status).toBe(409);
    expect((await send(patch, "?compositionId=invalid..id")).status).toBe(400);
    expect((await send(patch, "?compositionId=other")).status).toBe(404);
    expect((await send("a".repeat(1024 * 1024))).status).toBe(413);
    writeFileSync(output, "replaced-media");
    expect((await send(patch)).status).toBe(409);
    writeFileSync(output, "original-media");
    const db = getDb();
    const row = db.select().from(scripts).get()!;
    expect(row.shots?.[0].voiceover).toBe("Tired of uneven bitter shots?");
    await db.update(scripts).set({ shots: row.shots!.map(s => ({ ...s, voiceover: "new price" })) }).where(eq(scripts.id, row.id));
    expect((await send(patch)).status).toBe(409);
    rmSync(output);
    expect((await send(patch)).status).toBe(409);
    expect((await reviewHtmlGet(new NextRequest(url + "?format=zip"), ctx)).status).toBe(409);
    expect((await reviewHtmlPost(new NextRequest(url, { method: "POST" }), ctx)).status).toBe(409);
  });

  it("keeps approval on MP4 A, rejecting caption draft B and a newly rendered MP4", async () => {
    const review = (body: object) => reviewHtmlPost(new NextRequest(url, {
      method: "POST", body: JSON.stringify({ save: false, ...body }),
    }), ctx);
    const { reviewMeta, html } = await (await review({})).json();
    expect(reviewMeta).toMatchObject({ scope: "composition", revisionId: null });
    expect(html).toContain("仅审当前 MP4");
    const approval = { ...reviewMeta, schema: "clipforge.feedback.v1", annotations: [], decision: "approved" };
    const draft = await revise(new NextRequest(url.replace("review-html", "subtitle"), {
      method: "POST", body: JSON.stringify({ compositionId: reviewMeta.compositionId, edits: [{ shotId: 1, price: "$19" }] }),
    }), ctx);
    expect(draft.status).toBe(200);
    const { revisionId, revisionDiff } = await draft.json();
    expect(revisionDiff).toMatchObject({ revisionId, approvalInherited: false, sourceMediaSha256: approval.mediaSha256 });
    expect(await (await send(approval)).json()).toMatchObject({ decision: "approved", scope: "composition", revisionId: null });
    const targets: Record<string, string>[] = [{ revisionId }, { baseRevisionId: revisionId }, { captionRevisionId: revisionId }, { scope: "caption-revision" }];
    for (const target of targets) {
      expect((await send({ ...approval, ...target })).status).toBe(409);
      const query = "?compositionId=comp-rev-1&" + new URLSearchParams(target);
      expect((await send(approval, query)).status).toBe(409);
      expect((await reviewHtmlGet(new NextRequest(url + query), ctx)).status).toBe(409);
      expect((await review(target)).status).toBe(409);
    }
    writeFileSync(output, "newly-rendered MP4 with corrected speech and titles");
    expect((await send(approval)).status).toBe(409);
    const next = await (await review({})).json();
    expect(next.deliveryId).not.toBe(approval.deliveryId);
    expect(next.mediaSha256).not.toBe(approval.mediaSha256);
  });

  it("preserves actual shot IDs even when one did not render", () => {
    const shots = getDb().select().from(scripts).get()!.shots!;
    expect(reviewTimeline(shots, { shotIds: [2], boundaries: [], total: 3 }, 3).items).toMatchObject([{ shotId: 2, startSec: 0, endSec: 3 }]);
    expect(reviewTimeline(shots, { boundaries: [], total: 3 }, 3).items).toEqual([]);
    expect(reviewTimeline(shots, undefined, 6).items[1].startSec).toBe(3);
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
