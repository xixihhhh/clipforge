// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";

const prevDataDir = process.env.APP_DATA_DIR;
const dataDir = mkdtempSync(join(tmpdir(), "clipforge-manifest-route-"));
process.env.APP_DATA_DIR = dataDir;

import { closeDbForTests, getDb } from "@/lib/db";
import { assets, projects, scripts } from "@/lib/db/schema";
import { GET as exportManifestGet, POST as importManifestPost } from "@/app/api/project/[id]/shot-manifest/route";

afterAll(() => {
  closeDbForTests();
  if (prevDataDir === undefined) delete process.env.APP_DATA_DIR;
  else process.env.APP_DATA_DIR = prevDataDir;
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("GET & POST /api/project/[id]/shot-manifest", () => {
  const projectId = "proj-manifest-1";
  const scriptId = "script-manifest-1";

  beforeEach(async () => {
    const db = getDb();
    await db.delete(assets);
    await db.delete(scripts);
    await db.delete(projects);

    await db.insert(projects).values({
      id: projectId,
      name: "Smart Cold Brew Maker",
      productName: "Smart Cold Brew Maker",
      status: "assets",
    });

    await db.insert(scripts).values({
      id: scriptId,
      projectId,
      version: 1,
      styleType: "pain_point",
      title: "Cold Brew Launch",
      totalDuration: 8,
      selected: true,
      shots: [
        {
          shotId: 1,
          type: "hook",
          duration: 3,
          description: "Ice drops into glass carafe",
          camera: "push_in",
          visualSource: "ai_generate",
          transition: "direct_concat",
          voiceover: "Cold brew in 3 minutes flat.",
          prompt: "macro ice dropping into amber coffee",
        },
        {
          shotId: 2,
          type: "cta",
          duration: 5,
          description: "Pouring smooth cold brew over ice",
          camera: "static",
          visualSource: "product_image",
          transition: "ffmpeg_fade",
          voiceover: "Tap below for 30% off today.",
          textOverlay: { text: "30% OFF TODAY", style: "highlight" },
        },
      ],
    });

    await db.insert(assets).values({
      projectId,
      scriptId,
      shotId: 1,
      type: "ai_generated",
      filePath: "/api/files/proj-manifest-1/shot1.mp4",
      selected: true,
      status: "done",
    });
  });

  it("exports project script & linked assets as strict shot-manifest.json v1.0", async () => {
    const req = new NextRequest(`http://localhost/api/project/${projectId}/shot-manifest?fps=24&aspectRatio=9:16&download=1`);
    const res = await exportManifestGet(req, { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain(`shot-manifest-${projectId}.json`);

    const manifest = await res.json();
    expect(manifest.schema_version).toBe("1.0");
    expect(manifest.source_tool).toBe("clipforge");
    expect(manifest.fps).toBe(24);
    expect(manifest.aspect_ratio).toBe("9:16");
    expect(manifest.project_id).toBe(projectId);
    expect(manifest.shots).toHaveLength(2);
    expect(manifest.shots[0].source_uri).toBe("/api/files/proj-manifest-1/shot1.mp4");
    expect(manifest.shots[0].hook).toBe("Cold brew in 3 minutes flat.");
    expect(manifest.shots[1].timeline_in_s).toBe(3);
    expect(manifest.shots[1].timeline_out_s).toBe(8);
  });

  it("imports a cross-repo HotClip shot-manifest.json v1.0 into a new selected script and links portable assets", async () => {
    const hotclipManifest = {
      schema_version: "1.0",
      source_tool: "hotclip",
      fps: 30,
      aspect_ratio: "9:16",
      title: "HotClip Highlight Reel",
      tracks: [{ id: "v1", kind: "video", name: "Main" }],
      shots: [
        {
          id: "hc-001",
          title: "Opening Hook",
          source_uri: "/api/files/proj-manifest-1/clip-a.mp4",
          source_in_s: 1.5,
          source_out_s: 4.5,
          timeline_in_s: 0,
          timeline_out_s: 3,
          speed: 1,
          transition_in: null,
          transition_out: "fade",
          prompt: "dramatic pour close-up",
          hook: "Never wait 12 hours again!",
          score: 94,
          subtitles: [{ start_s: 0, end_s: 3, text: "Never wait 12 hours again!", language: "en" }],
        },
        {
          id: "hc-002",
          title: "CTA Finale",
          source_uri: "https://cdn.example.com/clip-b.mp4",
          source_in_s: 0,
          source_out_s: 4,
          timeline_in_s: 3,
          timeline_out_s: 7,
          speed: 1,
          transition_in: "fade",
          transition_out: null,
          prompt: null,
          hook: null,
          score: 88,
          subtitles: [{ start_s: 3, end_s: 7, text: "Tap the link now.", language: "en" }],
        },
      ],
    };

    const req = new NextRequest(`http://localhost/api/project/${projectId}/shot-manifest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ manifest: hotclipManifest }),
    });

    const res = await importManifestPost(req, { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.sourceTool).toBe("hotclip");
    expect(data.shotsCount).toBe(2);
    expect(data.linkedAssetsCount).toBe(2);
    expect(data.totalDurationSec).toBe(7);

    // Verify new script is stored and selected in SQLite, with 2 linked assets
    const db = getDb();
    const [importedScript] = await db.select().from(scripts).where(eq(scripts.id, data.scriptId));
    expect(importedScript).toBeDefined();
    expect(importedScript.selected).toBe(true);
    expect(importedScript.shots).toHaveLength(2);
    expect(importedScript.shots?.[0].voiceover).toBe("Never wait 12 hours again!");

    const linkedAssets = await db
      .select()
      .from(assets)
      .where(and(eq(assets.projectId, projectId), eq(assets.scriptId, data.scriptId)));
    expect(linkedAssets).toHaveLength(2);
    expect(linkedAssets.map((a) => a.filePath).sort()).toEqual([
      "/api/files/proj-manifest-1/clip-a.mp4",
      "https://cdn.example.com/clip-b.mp4",
    ]);

    // Round-trip export from the newly imported script matches v1.0 contract
    const rtRes = await exportManifestGet(
      new NextRequest(`http://localhost/api/project/${projectId}/shot-manifest?scriptId=${data.scriptId}`),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(rtRes.status).toBe(200);
    const rtManifest = await rtRes.json();
    expect(rtManifest.schema_version).toBe("1.0");
    expect(rtManifest.shots).toHaveLength(2);
    expect(rtManifest.shots[0].source_uri).toBe("/api/files/proj-manifest-1/clip-a.mp4");
  });

  it("persists external project metadata, stills, warnings and retiming across POST / GET", async () => {
    const url = `http://localhost/api/project/${projectId}/shot-manifest`;
    const source = { app: "screenforge", take: 2 };
    const metadata = { screenforge: { zoom: [1, 2] } };
    const extensions = { dramake: { accepted: "yes" } };
    const shots = [
      { id: "S1", source_uri: "screenforge://demo/clip.mp4", source_in_s: 0, source_out_s: 6,
        timeline_in_s: 0, timeline_out_s: 3, speed: 2, transition_out: "dissolve:0.5" },
      { id: "S2", source_uri: "still.png", source_in_s: 0, source_out_s: 5, media_kind: "image",
        timeline_in_s: 2.5, timeline_out_s: 7.5, metadata: { nodereel: { shot: 1 } } },
    ];
    const ctx = { params: Promise.resolve({ id: projectId }) };
    const response = await importManifestPost(new NextRequest(url, { method: "POST",
      body: JSON.stringify({ schema_version: "1.0", source_tool: "screenforge", source, metadata, extensions,
        tracks: [{ id: "v", kind: "video" }], shots, fps: 24, aspect_ratio: "16:9", warnings: ["source note"] }),
    }), ctx);
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result).toMatchObject({ source, metadata, extensions, linkedAssetsCount: 0, totalDurationSec: 7.5 });
    expect(result.warnings).toEqual(expect.arrayContaining(["source note", expect.stringMatching(/not a portable/)]));
    const downloaded = await exportManifestGet(new NextRequest(url), ctx);
    expect(downloaded.status).toBe(200);
    expect(await downloaded.json()).toMatchObject({ source_tool: "screenforge", source, extensions, metadata,
      warnings: result.warnings, shots, fps: 24, aspect_ratio: "16:9" });
  });

  it("rejects invalid schema_version or non-portable traversal paths cleanly", async () => {
    const badSchemaReq = new NextRequest(`http://localhost/api/project/${projectId}/shot-manifest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ schema_version: "2.0", source_tool: "hotclip", fps: 30, aspect_ratio: "9:16", tracks: [], shots: [] }),
    });
    const badRes = await importManifestPost(badSchemaReq, { params: Promise.resolve({ id: projectId }) });
    expect(badRes.status).toBe(400);

    // Non-portable local path produces a warning and does not create an asset row
    const localPathManifest = {
      schema_version: "1.0",
      source_tool: "dramake",
      fps: 24,
      aspect_ratio: "16:9",
      tracks: [{ id: "v1", kind: "video" }],
      shots: [
        {
          id: "d-1",
          title: "Scene 1",
          source_uri: "/etc/passwd",
          source_in_s: 0,
          source_out_s: 3,
          timeline_in_s: 0,
          timeline_out_s: 3,
          speed: 1,
          transition_in: null,
          transition_out: null,
          prompt: "hero entrance",
          hook: null,
          score: null,
          subtitles: [],
        },
      ],
    };
    const res = await importManifestPost(
      new NextRequest(`http://localhost/api/project/${projectId}/shot-manifest`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(localPathManifest),
      }),
      { params: Promise.resolve({ id: projectId }) }
    );
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.linkedAssetsCount).toBe(0);
    expect(data.warnings.some((w: string) => w.includes("not a portable"))).toBe(true);
  });

  it("wires shot-manifest tools in MCP server and CLI entrypoint", () => {
    const mcpSource = readFileSync(join(process.cwd(), "mcp", "clipforge-mcp.mjs"), "utf8");
    expect(mcpSource).toContain("clipforge_export_shot_manifest");
    expect(mcpSource).toContain("clipforge_import_shot_manifest");
    expect(mcpSource).toContain("export_shot_manifest");
    expect(mcpSource).toContain("import_shot_manifest");

    const cliSource = readFileSync(join(process.cwd(), "bin", "clipforge.mjs"), "utf8");
    expect(cliSource).toContain('"shot-manifest": cmdShotManifest');
  });
});
