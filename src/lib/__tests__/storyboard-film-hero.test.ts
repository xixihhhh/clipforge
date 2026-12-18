// @vitest-environment node
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const prevDataDir = process.env.APP_DATA_DIR;
const dataDir = mkdtempSync(join(tmpdir(), "clipforge-hero-route-"));
process.env.APP_DATA_DIR = dataDir;

import { getDb } from "@/lib/db";
import { projects, scripts } from "@/lib/db/schema";
import { POST as storyboardFilmPost } from "@/app/api/project/[id]/storyboard-film/route";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

afterAll(() => {
  if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
  else process.env.APP_DATA_DIR = prevDataDir;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("POST /api/project/[id]/storyboard-film omnimodal Hero Shot mode", () => {
  const projectId = "proj-hero-1";
  const scriptId = "script-hero-1";

  beforeEach(async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "content-type": "application/json" } })
    ) as unknown as typeof fetch;
    const db = getDb();
    await db.delete(scripts);
    await db.delete(projects);
    await db.insert(projects).values({
      id: projectId,
      name: "Titanium Pour-Over Kettle",
      productName: "Titanium Pour-Over Kettle",
      productImages: ["https://cdn.example.com/kettle-hero.jpg"],
      status: "assets",
    });
    await db.insert(scripts).values({
      id: scriptId,
      projectId,
      version: 1,
      styleType: "story",
      title: "Hero Kettle Spot",
      selected: true,
      shots: [
        {
          shotId: 1,
          type: "hook",
          duration: 5,
          description: "Macro steam rising from precision gooseneck spout",
          camera: "push_in",
          visualSource: "ai_generate",
          transition: "direct_concat",
          voiceover: "Watch water pour with surgical precision.",
        },
        {
          shotId: 2,
          type: "demo",
          duration: 10,
          description: "Slow circular bloom over fresh coffee grounds",
          camera: "orbit",
          visualSource: "ai_generate",
          transition: "direct_concat",
          voiceover: "Zero splashes, perfect extraction every morning.",
        },
      ],
    });
  });

  it("compiles a validated Hero Shot dry-run plan directly from explicit omnimodalHero payload", async () => {
    const req = new NextRequest(`http://localhost/api/project/${projectId}/storyboard-film`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        heroShotMode: true,
        dryRun: true,
        omnimodalHero: {
          presetId: "seedance-2.5-hero-30s",
          productName: "AeroKettle Pro",
          hook: "Precision pour in 3 seconds",
          durationSeconds: 15,
          aspectRatio: "9:16",
          references: [
            { url: "https://cdn.example.com/kettle.jpg", role: "product_hero", label: "Hero kettle" },
            { url: "https://cdn.example.com/host.wav", role: "voice_sample", label: "Host voice" },
          ],
          beats: [
            { startSec: 0, endSec: 5, visual: "Close-up steam swirl", dialogue: "Feel the precision." },
            { startSec: 5, endSec: 15, visual: "Golden pour onto coffee bed", sfx: "gentle pour" },
          ],
        },
      }),
    });

    const res = await storyboardFilmPost(req, { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.dryRun).toBe(true);
    expect(data.heroShotMode).toBe(true);
    expect(data.presetId).toBe("seedance-2.5-hero-30s");
    expect(data.model).toBe("bytedance/seedance-2.5/reference-to-video");
    expect(data.seconds).toBe(15);
    expect(data.validation.ok).toBe(true);
    expect(data.referenceSlots).toHaveLength(2);
    expect(data.prompt).toContain("@Image1");
    expect(data.prompt).toContain("@Audio1");
    expect(data.providerOptions.audioEnabled).toBe(true);
    expect(data.previewKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it("auto-derives beats and product references from SQLite project/script when only heroShotMode is passed", async () => {
    const req = new NextRequest(`http://localhost/api/project/${projectId}/storyboard-film`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scriptId,
        heroShotMode: true,
        heroPresetId: "minimax-h3-showcase-15s",
        dryRun: true,
      }),
    });

    const res = await storyboardFilmPost(req, { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.heroShotMode).toBe(true);
    expect(data.presetId).toBe("minimax-h3-showcase-15s");
    expect(data.seconds).toBe(15);
    expect(data.validation.ok).toBe(true);
    expect(data.providerOptions.referenceImageUrls).toEqual(["https://cdn.example.com/kettle-hero.jpg"]);
    expect(data.prompt).toContain("Titanium Pour-Over Kettle");
    expect(data.prompt).toContain("Watch water pour with surgical precision.");
  });

  it("rejects unknown hero preset IDs and blocks invalid hero configs before billable submit", async () => {
    const unknownRes = await storyboardFilmPost(
      new NextRequest(`http://localhost/api/project/${projectId}/storyboard-film`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          heroShotMode: true,
          heroPresetId: "nonexistent-preset",
          dryRun: true,
        }),
      }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(unknownRes.status).toBe(400);

    // Duration 25s exceeds minimax-h3-showcase-15s maxSeconds (15s) -> rejected before any provider call
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const invalidRes = await storyboardFilmPost(
      new NextRequest(`http://localhost/api/project/${projectId}/storyboard-film`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          heroShotMode: true,
          provider: "atlas-cloud",
          apiKey: "test-key",
          dryRun: false,
          omnimodalHero: {
            presetId: "minimax-h3-showcase-15s",
            productName: "Kettle",
            durationSeconds: 25,
            references: [{ url: "https://cdn.example.com/kettle.jpg", role: "product_hero" }],
            beats: [{ startSec: 0, endSec: 25, visual: "Long shot" }],
          },
        }),
      }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(invalidRes.status).toBe(400);
    const invalidData = await invalidRes.json();
    expect(invalidData.validation.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
