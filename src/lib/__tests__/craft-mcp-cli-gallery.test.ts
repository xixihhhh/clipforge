// @vitest-environment node
import { execFile, spawn } from "child_process";
import { readFileSync } from "fs";
import { join } from "path";
import { promisify } from "util";
import { describe, expect, it } from "vitest";
import { ECOMMERCE_OVERLAY_TYPES } from "@/lib/ecommerce-overlays";

const execFileAsync = promisify(execFile);

/** Spawn the real MCP stdio server, run a sequence of JSON-RPC calls, and collect responses. */
async function callMcpServer(requests: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  const mcpPath = join(process.cwd(), "mcp", "clipforge-mcp.mjs");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [mcpPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, CLIPFORGE_BASE_URL: "http://127.0.0.1:39999" },
    });

    const responses: Array<Record<string, unknown>> = [];
    let buffer = "";
    const expectedIds = new Set(requests.filter((r) => r.id !== undefined).map((r) => r.id));

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`MCP stdio test timed out; received ${responses.length}/${expectedIds.size} responses`));
    }, 10000);

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as Record<string, unknown>;
          if (msg.id !== undefined) responses.push(msg);
        } catch {
          // ignore non-JSON debug lines
        }
      }
      if (responses.length >= expectedIds.size) {
        clearTimeout(timer);
        child.kill();
        resolve(responses);
      }
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
    child.stdin.end();
  });
}

describe("MCP server, CLI review command, and docs/gallery.html integration", () => {
  it("passes syntax checks for mcp/clipforge-mcp.mjs and bin/clipforge.mjs and documents clipforge review", async () => {
    const mcpPath = join(process.cwd(), "mcp", "clipforge-mcp.mjs");
    const cliPath = join(process.cwd(), "bin", "clipforge.mjs");
    await execFileAsync(process.execPath, ["--check", mcpPath]);
    await execFileAsync(process.execPath, ["--check", cliPath]);

    const { stdout: helpOut } = await execFileAsync(process.execPath, [cliPath, "--help"]);
    expect(helpOut).toContain("clipforge review --project <id>");
    expect(helpOut).toContain("clipforge revise-subtitles --project <id>");
    expect(helpOut).toContain("clipforge relink-verify --package");
    expect(helpOut).toContain("clipforge video-qc --project <id>");
    expect(helpOut).toContain("clipforge export-nle --project <id>");

    const cliSource = readFileSync(cliPath, "utf8");
    expect(cliSource).toContain("review: cmdReview");
  });

  it("checks a missing package offline over MCP instead of calling the ClipForge server", async () => {
    const response = await callMcpServer([
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05",
        capabilities: {}, clientInfo: { name: "relink", version: "1" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "clipforge_relink_verify",
        arguments: { packageDir: join(process.cwd(), "does-not-exist") } } },
    ]);
    const result = response.find(r => r.id === 2)?.result as { isError: boolean; content: { text: string }[] };
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ ok: false, exitCode: 1, errors: ["missing_or_invalid_package"] });
    expect(result.content[0].text).not.toContain(process.cwd());
  }, 15000);

  it("refuses to silently export the source review for a caption revision", async () => {
    const cli = join(process.cwd(), "bin", "clipforge.mjs");
    for (const arg of ["--revision-id=edit", "--revisionId=edit", "--scope=caption-revision"]) {
      await expect(execFileAsync(process.execPath, [cli, "review", "--project", "p", "--composition", "a", arg]))
        .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("字幕修订") });
    }
  });

  it("exposes all 10 overlay presets and executes the 4 new MCP tools live over stdio JSON-RPC", async () => {
    const responses = await callMcpServer([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "vitest-mcp-client", version: "1.0.0" },
        },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "clipforge_list_ecommerce_overlay_presets", arguments: {} },
      },
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "clipforge_render_viral_dna",
          arguments: {
            title: "Mist 15s Breakdown",
            platform: "douyin",
            targetEngine: "seedance-2.5",
            shots: [
              {
                startSec: 0,
                endSec: 2.5,
                modality: "talking_avatar",
                role: "hook",
                visualSummary: "Host replies to comment bubble",
                overlayPreset: "live-comment-box",
                reversePrompt: "Medium close-up presenter in daylight",
              },
              {
                startSec: 2.5,
                endSec: 5.5,
                modality: "product_macro",
                role: "cta",
                visualSummary: "Product hero slam",
                overlayPreset: "price-drop-slam",
                reversePrompt: "Macro bottle on clean tabletop",
              },
            ],
          },
        },
      },
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "clipforge_beat_sync_plan",
          arguments: {
            bpm: 120,
            shotDurations: [2.1, 2.9, 3.0],
            toleranceSec: 0.25,
            minShotDurationSec: 0.8,
          },
        },
      },
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "clipforge_visual_critic_prompt",
          arguments: {
            platform: "douyin",
            projectId: "proj-mcp-1",
            originalProductPhotoUri: "/api/files/proj-mcp-1/prod.jpg",
            renderedContactSheetUri: "/api/files/proj-mcp-1/sheet.png",
            vlmResponse: {
              overallScore: 60,
              summary: "Overlay covers face and bottle label warps.",
              defects: [
                { code: "overlay_covers_face", severity: "high", overlayId: "ov-1", summary: "Hits face" },
                { code: "product_label_morph", severity: "high", shotId: 2, timeSec: 4.0, summary: "Label warped" },
              ],
            },
          },
        },
      },
    ]);

    const byId = new Map(responses.map((r) => [r.id, r]));

    // 1) tools/list exposes all 47 tools with complete standard MCP annotations
    const listResult = byId.get(2)?.result as {
      tools: Array<{
        name: string;
        annotations?: {
          title?: unknown;
          readOnlyHint?: unknown;
          destructiveHint?: unknown;
          idempotentHint?: unknown;
          openWorldHint?: unknown;
        };
      }>;
    };
    const toolNames = listResult.tools.map((t) => t.name);
    expect(toolNames).toContain("clipforge_export_review_page");
    expect(toolNames).toContain("clipforge_revise_subtitles");
    expect(toolNames).toContain("clipforge_relink_verify");
    expect(toolNames).toContain("clipforge_render_viral_dna");
    expect(toolNames).toContain("clipforge_beat_sync_plan");
    expect(toolNames).toContain("clipforge_visual_critic_prompt");
    expect(toolNames).toContain("clipforge_run_video_qc");
    expect(toolNames).toContain("clipforge_export_nle_package");
    expect(toolNames).toContain("clipforge_apply_timeline_patch");
    expect(toolNames).toContain("clipforge_export_provenance");
    expect(toolNames).toContain("clipforge_export_cutstudio_bundle");
    expect(toolNames).toHaveLength(47);

    const cutstudioTool = listResult.tools.find((t) => t.name === "clipforge_export_cutstudio_bundle");
    expect(cutstudioTool?.annotations).toEqual({
      title: "Export CutStudio Project Bundle",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });

    const seenTitles = new Set<string>();
    const expectedReadOnly = new Set([
      "clipforge_search_stock",
      "clipforge_list_projects",
      "clipforge_list_voices",
      "clipforge_get_video",
      "clipforge_trends",
      "clipforge_qc",
      "clipforge_gate",
      "clipforge_credits",
      "clipforge_export_subtitle",
      "clipforge_relink_verify",
      "clipforge_find_clips",
      "clipforge_transcript_inspect",
      "clipforge_timeline_export",
      "clipforge_probe_video_relay",
      "clipforge_list_ecommerce_overlay_presets",
      "clipforge_render_viral_dna",
      "clipforge_beat_sync_plan",
      "clipforge_visual_critic_prompt",
      "clipforge_export_shot_manifest",
      "clipforge_export_cutstudio_bundle",
    ]);
    const expectedOpenWorld = new Set([
      "clipforge_create_video",
      "clipforge_ingest_product",
      "clipforge_product_script",
      "clipforge_generate_script",
      "clipforge_search_stock",
      "clipforge_compose",
      "clipforge_trends",
      "clipforge_dub",
      "clipforge_compile_variant_matrix",
      "clipforge_probe_video_relay",
    ]);
    for (const tool of listResult.tools) {
      const ann = tool.annotations;
      expect(ann, `${tool.name} missing annotations`).toBeDefined();
      expect(typeof ann?.title, `${tool.name} missing annotations.title`).toBe("string");
      expect(String(ann?.title).trim().length, `${tool.name} empty annotations.title`).toBeGreaterThan(2);
      seenTitles.add(String(ann?.title));
      expect(typeof ann?.readOnlyHint, `${tool.name} missing boolean readOnlyHint`).toBe("boolean");
      expect(typeof ann?.destructiveHint, `${tool.name} missing boolean destructiveHint`).toBe("boolean");
      expect(typeof ann?.idempotentHint, `${tool.name} missing boolean idempotentHint`).toBe("boolean");
      expect(typeof ann?.openWorldHint, `${tool.name} missing boolean openWorldHint`).toBe("boolean");
      expect(ann?.destructiveHint, `${tool.name} should be non-destructive`).toBe(false);
      expect(ann?.readOnlyHint, `${tool.name} readOnlyHint mismatch`).toBe(expectedReadOnly.has(tool.name));
      expect(ann?.openWorldHint, `${tool.name} openWorldHint mismatch`).toBe(expectedOpenWorld.has(tool.name));
    }
    expect(seenTitles.size).toBe(47);

    // Alias check: export_cutstudio_bundle resolves through TOOL_ALIASES
    const mcpSrc = readFileSync(join(process.cwd(), "mcp", "clipforge-mcp.mjs"), "utf8");
    expect(mcpSrc).toContain('export_cutstudio_bundle: "clipforge_export_cutstudio_bundle"');

    // 2) Overlay presets metadata includes all 10 presets
    const presetsPayload = JSON.parse(((byId.get(3)?.result as { content: Array<{ text: string }> }).content[0]).text);
    expect(presetsPayload.count).toBe(10);
    expect(presetsPayload.supportsForegroundDepthMatte).toBe(true);
    expect(presetsPayload.presets.map((p: { id: string }) => p.id)).toEqual([...ECOMMERCE_OVERLAY_TYPES]);

    // 3) Viral DNA renders VIDEO.md + shot-manifest v1.0 + Seedance 2.5 control plan
    const dnaPayload = JSON.parse(((byId.get(4)?.result as { content: Array<{ text: string }> }).content[0]).text);
    expect(dnaPayload.ok).toBe(true);
    expect(dnaPayload.videoMd).toContain("# VIDEO.md — Mist 15s Breakdown");
    expect(dnaPayload.shotManifest.schema_version).toBe("1.0");
    expect(dnaPayload.controlExtractPlan.targetEngine).toBe("seedance-2.5");
    expect(dnaPayload.controlExtractPlan.identityLeakGuards.stripOriginalRgb).toBe(true);

    // 4) Beat-sync snaps durations cleanly on 120 BPM grid
    const beatPayload = JSON.parse(((byId.get(5)?.result as { content: Array<{ text: string }> }).content[0]).text);
    expect(beatPayload.ok).toBe(true);
    expect(beatPayload.snappedCount).toBe(2);
    expect(beatPayload.snappedDurations).toEqual([2, 3, 3]);

    // 5) Visual critic builds prompt AND parses response into $0 reposition vs bounded repair
    const criticPayload = JSON.parse(((byId.get(6)?.result as { content: Array<{ text: string }> }).content[0]).text);
    expect(criticPayload.ok).toBe(true);
    expect(criticPayload.platform).toBe("douyin");
    expect(criticPayload.parsedAudit.autoRepositionPatches).toHaveLength(1);
    expect(criticPayload.parsedAudit.autoRepositionPatches[0].costUsd).toBe(0);
    expect(criticPayload.parsedAudit.repairRecommendations).toHaveLength(1);
    expect(criticPayload.parsedAudit.repairRecommendations[0].repairPlanEndpoint).toBe("/api/project/proj-mcp-1/repair");
  });

  it("renders a complete self-contained docs/gallery.html showcasing all 10 inline SVG presets, safe zones, hooks, and snippets", () => {
    const galleryHtml = readFileSync(join(process.cwd(), "docs", "gallery.html"), "utf8");
    expect(galleryHtml.startsWith("<!DOCTYPE html>")).toBe(true);

    // Every single one of the 10 overlay presets must be present with a real inline <svg>
    for (const preset of ECOMMERCE_OVERLAY_TYPES) {
      expect(galleryHtml).toContain(`data-preset="${preset}"`);
    }
    const svgMatches = galleryHtml.match(/<svg\b/g) ?? [];
    expect(svgMatches.length).toBeGreaterThanOrEqual(11); // 10 presets + foreground depth matte silhouette

    // Safe-zone toggles for all 5 platforms
    for (const platform of ["douyin", "tiktok", "xiaohongshu", "reels", "shorts"]) {
      expect(galleryHtml).toContain(`data-platform="${platform}"`);
    }

    // Hook formulas & CLI/MCP snippets
    expect(galleryHtml).toContain("Golden 3-Second E-Commerce Hook Formulas");
    expect(galleryHtml).toContain("clipforge review --project");
    expect(galleryHtml).toContain("clipforge_export_review_page");
    expect(galleryHtml).toContain("clipforge_render_viral_dna");
    expect(galleryHtml).toContain("clipforge_beat_sync_plan");
    expect(galleryHtml).toContain("clipforge_visual_critic_prompt");

    // Self-contained (zero external CSS/JS CDN loads)
    expect(galleryHtml).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
    expect(galleryHtml).not.toMatch(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']https?:\/\//i);
  });
});
