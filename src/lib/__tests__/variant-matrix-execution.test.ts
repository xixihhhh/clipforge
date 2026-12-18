// @vitest-environment node
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const dataDir = mkdtempSync(join(tmpdir(), "clipforge-vm-exec-"));
process.env.APP_DATA_DIR = dataDir;

const composeCalls: Array<Record<string, unknown>> = [];
let composeMode: "ok" | "missing_assets" = "ok";

vi.mock("@/app/api/project/[id]/compose/route", () => ({
  POST: vi.fn(async (req: NextRequest) => {
    const body = (await req.json()) as Record<string, unknown>;
    composeCalls.push(body);
    if (composeMode === "missing_assets") {
      return NextResponse.json({ error: "没有可用素材" }, { status: 400 });
    }
    return NextResponse.json(
      { compositionId: `comp-${composeCalls.length}`, status: "composing" },
      { status: 202 },
    );
  }),
}));

import { getDb } from "@/lib/db";
import { projects, scripts } from "@/lib/db/schema";
import { POST as variantMatrixRoute } from "@/app/api/project/[id]/variant-matrix/route";

afterAll(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe("variant-matrix DB-backed batch execution", () => {
  const projectId = "proj-vm-batch-1";
  const scriptId = "script-vm-1";

  beforeEach(async () => {
    composeCalls.length = 0;
    composeMode = "ok";
    const db = getDb();
    await db.delete(scripts);
    await db.delete(projects);
    await db.insert(projects).values({
      id: projectId,
      name: "Variant Matrix Test Product",
      productName: "Espresso Machine",
      status: "scripting",
    });
    await db.insert(scripts).values({
      id: scriptId,
      projectId,
      version: 1,
      styleType: "pain_point",
      title: "Base Script",
      selected: true,
      shots: [
        {
          shotId: 1,
          type: "hook",
          duration: 3,
          description: "Hook close-up",
          camera: "push_in",
          visualSource: "ai_generate",
          transition: "direct_concat",
          voiceover: "Base hook line",
        },
        {
          shotId: 2,
          type: "cta",
          duration: 2.5,
          description: "CTA card",
          camera: "static",
          visualSource: "product_image",
          transition: "ffmpeg_fade",
          voiceover: "Order now",
          textOverlay: { text: "Shop Now", style: "highlight" },
        },
      ],
    });
  });

  it("enqueues affordable variants through compose respecting budgetCapUsd and forwards ctas/captionPresets/overlayPreset", async () => {
    const req = new NextRequest(`http://localhost/api/project/${projectId}/variant-matrix`, {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "en-US" },
      body: JSON.stringify({
        hooks: ["Hook Alpha", "Hook Beta"],
        ctas: ["Grab 40% Off"],
        captionPresets: ["bold", "minimal"],
        overlayPreset: "cta-pill",
        estimatedUnitCostUsd: 0.5,
        budgetCapUsd: 1.0,
        dryRun: false,
      }),
    });

    const res = await variantMatrixRoute(req, { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(202);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.executed).toBe(true);
    expect(data.mode).toBe("queued");
    // 2 hooks × 2 caption presets = 4 ($2.00) -> pruned to 2 ($1.00) by budgetCapUsd
    expect(data.queuedCount).toBe(2);
    expect(data.queuedJobs).toHaveLength(2);
    expect(composeCalls).toHaveLength(2);
    expect(composeCalls[0]).toMatchObject({
      scriptId,
      ctaText: "Grab 40% Off",
      captionPreset: "bold",
      overlayPreset: "cta-pill",
      voiceoverOverrides: [{ shotId: 1, voiceover: "Hook Alpha" }],
    });
    expect(composeCalls[1]).toMatchObject({
      scriptId,
      ctaText: "Grab 40% Off",
      captionPreset: "minimal",
      overlayPreset: "cta-pill",
    });
  });

  it("honestly reports executed=false when compose rejects due to missing assets", async () => {
    composeMode = "missing_assets";
    const req = new NextRequest(`http://localhost/api/project/${projectId}/variant-matrix`, {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "en-US" },
      body: JSON.stringify({
        hooks: ["Hook Alpha"],
        ctas: ["Shop Now"],
        dryRun: false,
      }),
    });

    const res = await variantMatrixRoute(req, { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.executed).toBe(false);
    expect(data.mode).toBe("enqueue_failed");
    expect(data.queuedJobs).toEqual([]);
    expect(data.failedJobs).toHaveLength(1);
    expect(data.executionNotice).toBeTruthy();
  });
});
