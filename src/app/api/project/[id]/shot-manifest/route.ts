import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { assets, compositions, projects, scripts } from "@/lib/db/schema";
import { apiError, errText } from "@/lib/api-error";
import { appendScriptVariants } from "@/lib/script-variants";
import {
  exportClipForgeShotManifest,
  importManifestToClipForgeShots,
  parseUnifiedShotManifest,
  ShotManifestError,
} from "@/lib/shot-manifest";

export const runtime = "nodejs";

const SAFE_ID = /^[a-zA-Z0-9-]+$/;

/** Only persist asset rows for portable API paths or HTTP(S) URLs (never host-local absolute paths or traversal). */
function isPortableAssetUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed || trimmed.includes("..")) return false;
  return /^\/api\/(?:files|output)\//.test(trimmed) || /^https?:\/\//i.test(trimmed);
}

/**
 * GET /api/project/[id]/shot-manifest — export a project's selected (or specified) script
 * and linked shot assets as a strict cross-repo `shot-manifest.json` v1.0 document.
 *
 * Query params:
 * - `scriptId`: optional script variant ID (defaults to selected/latest script)
 * - `fps`: optional nominal frame rate (default 30)
 * - `aspectRatio`: optional aspect ratio override (defaults to latest composition or "9:16")
 * - `download=1`: optional attachment Content-Disposition header
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!SAFE_ID.test(id)) {
      return apiError(req, "无效的项目ID", "Invalid project ID", 400);
    }

    const db = getDb();
    const [project] = await db.select().from(projects).where(eq(projects.id, id));
    if (!project) {
      return apiError(req, "项目不存在", "Project not found", 404);
    }

    const requestedScriptId = req.nextUrl.searchParams.get("scriptId")?.trim();
    if (requestedScriptId && !SAFE_ID.test(requestedScriptId)) {
      return apiError(req, "无效的脚本ID", "Invalid script ID", 400);
    }

    const scriptRows = await db
      .select()
      .from(scripts)
      .where(
        requestedScriptId
          ? and(eq(scripts.projectId, id), eq(scripts.id, requestedScriptId))
          : eq(scripts.projectId, id)
      )
      .orderBy(desc(scripts.selected), desc(scripts.version))
      .limit(1);

    const script = scriptRows[0];
    if (!script || !Array.isArray(script.shots) || script.shots.length === 0) {
      return apiError(
        req,
        "项目暂无可用脚本分镜，无法导出 shot-manifest.json",
        "No project script shots found to export shot-manifest.json",
        404
      );
    }

    const assetRows = await db
      .select()
      .from(assets)
      .where(and(eq(assets.projectId, id), eq(assets.scriptId, script.id), eq(assets.selected, true)));
    const sourceUriByShotId: Record<number, string> = {};
    for (const a of assetRows) {
      if (a.filePath) sourceUriByShotId[a.shotId] = a.filePath;
    }

    const [latestComp] = await db
      .select()
      .from(compositions)
      .where(eq(compositions.projectId, id))
      .orderBy(desc(compositions.createdAt))
      .limit(1);

    const imported = script.shots.find((shot) => shot.manifestOrigin?.header)?.manifestOrigin?.header;
    const fpsParam = Number(req.nextUrl.searchParams.get("fps"));
    const fps = Number.isFinite(fpsParam) && fpsParam > 0 && fpsParam <= 240 ? fpsParam : imported?.fps ?? 30;
    const aspectParam = req.nextUrl.searchParams.get("aspectRatio")?.trim();
    const aspectRatio = aspectParam || imported?.aspect_ratio || latestComp?.aspectRatio || "9:16";

    const manifest = exportClipForgeShotManifest({
      shots: script.shots,
      fps,
      aspectRatio,
      projectId: id,
      title: script.title || project.name,
      sourceUriByShotId,
      createdAt: new Date().toISOString(),
      metadata: {
        scriptId: script.id,
        scriptVersion: script.version,
        ...(project.productName ? { productName: project.productName } : {}),
      },
    });

    const download = req.nextUrl.searchParams.get("download") === "1";
    return NextResponse.json(manifest, {
      headers: download
        ? { "Content-Disposition": `attachment; filename="shot-manifest-${id}.json"` }
        : undefined,
    });
  } catch (error) {
    if (error instanceof ShotManifestError) {
      return apiError(req, error.message, error.message, 400);
    }
    console.error("导出 shot-manifest 失败:", error);
    return NextResponse.json(
      { error: errText(req, "导出 shot-manifest 失败", "Failed to export shot manifest") },
      { status: 500 }
    );
  }
}

/**
 * POST /api/project/[id]/shot-manifest — validate and import a cross-repo `shot-manifest.json` v1.0
 * from any compliant producer into the project as a newly selected script variant,
 * linking any portable shot `source_uri` assets into the project's assets table.
 *
 * Accepts either the raw manifest JSON directly or `{ manifest, title? }`.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!SAFE_ID.test(id)) {
      return apiError(req, "无效的项目ID", "Invalid project ID", 400);
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return apiError(req, "请求体必须是合法 JSON", "Request body must be valid JSON", 400);
    }

    const db = getDb();
    const [project] = await db.select().from(projects).where(eq(projects.id, id));
    if (!project) {
      return apiError(req, "项目不存在", "Project not found", 404);
    }

    const wrapped =
      body && typeof body === "object" && !Array.isArray(body) && "manifest" in body
        ? (body as { manifest: unknown; title?: unknown })
        : null;
    const rawManifest = wrapped ? wrapped.manifest : body;

    let manifest;
    let draft;
    try {
      manifest = parseUnifiedShotManifest(rawManifest);
      draft = importManifestToClipForgeShots(manifest);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Invalid shot-manifest.json v1.0";
      return apiError(req, `shot-manifest 校验失败：${msg}`, `Invalid shot manifest: ${msg}`, 400);
    }

    const titleRaw =
      typeof wrapped?.title === "string" && wrapped.title.trim()
        ? wrapped.title.trim()
        : manifest.title?.trim() || `${manifest.source_tool} manifest`;
    const title = titleRaw.slice(0, 80);
    const totalDuration = Math.max(1, Math.round(draft.totalDurationSec));

    // Persist the same warnings we return, including local-only media still needing relink.
    const warnings = draft.warnings;
    for (const shot of manifest.shots) {
      const uri = shot.source_uri;
      if (uri && !isPortableAssetUri(uri)) {
        const message = `Shot ${shot.id} source_uri "${uri}" is not a portable /api/files, /api/output, or http(s) URI; kept on referenceCut without creating an asset row`;
        if (!warnings.includes(message)) warnings.push(message);
      }
    }
    const [createdScript] = appendScriptVariants(id, [
      {
        styleType: "custom",
        title,
        totalDuration,
        shots: draft.shots,
      },
    ]);

    let linkedAssetsCount = 0;

    for (let i = 0; i < manifest.shots.length; i++) {
      const mShot = manifest.shots[i];
      const shotId = i + 1;
      const uri = mShot.source_uri?.trim();
      if (!uri) continue;
      if (isPortableAssetUri(uri)) {
        await db.insert(assets).values({
          projectId: id,
          scriptId: createdScript.id,
          shotId,
          type: "user_upload",
          filePath: uri,
          prompt: mShot.prompt ?? undefined,
          selected: true,
          status: "done",
        });
        linkedAssetsCount++;
      }
    }

    return NextResponse.json(
      {
        success: true,
        projectId: id,
        scriptId: createdScript.id,
        version: createdScript.version,
        title: createdScript.title,
        schemaVersion: draft.schemaVersion,
        sourceTool: draft.sourceTool,
        source: draft.source,
        extensions: draft.extensions,
        metadata: draft.metadata,
        fps: draft.fps,
        aspectRatio: draft.aspectRatio,
        shotsCount: draft.shots.length,
        linkedAssetsCount,
        totalDurationSec: draft.totalDurationSec,
        voiceovers: draft.voiceovers,
        warnings,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("导入 shot-manifest 失败:", error);
    return NextResponse.json(
      { error: errText(req, "导入 shot-manifest 失败", "Failed to import shot manifest") },
      { status: 500 }
    );
  }
}
