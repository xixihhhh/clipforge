import { existsSync, openAsBlob } from "node:fs";
import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { apiError, errText } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { assets as assetsTable, compositions, projects, scripts, videoClips } from "@/lib/db/schema";
import { getDataDir, getOutputDir, getUploadsDir } from "@/lib/paths";
import {
  buildProvenanceBundle,
  verifyProvenanceBundle,
  type ProvenanceBundle,
  type ShotProvenanceInput,
} from "@/lib/provenance-audit";
import { resolveUploadFilePath } from "@/lib/remote-image";
import { hashMedia } from "@/lib/review-delivery";
import { scriptForProject } from "@/lib/shot-ownership";

export const runtime = "nodejs";

const SAFE_ID = /^[a-zA-Z0-9-]+$/;

/** Resolve a DB media path strictly inside `data/uploads` or `data/output` (never arbitrary host files). */
async function resolveProjectLocalFile(projectId: string, rawPath?: string | null): Promise<string | null> {
  if (!rawPath || typeof rawPath !== "string" || rawPath.includes("\0")) return null;
  if (rawPath.startsWith("/api/files/")) {
    const resolved = resolveUploadFilePath(rawPath);
    if (!resolved) return null;
    try {
      const info = await lstat(resolved);
      if (!info.isFile() || info.size <= 0) return null;
      const real = await realpath(resolved);
      const uploadsReal = await realpath(getUploadsDir());
      const rel = relative(uploadsReal, real);
      if (rel.startsWith("..") || isAbsolute(rel)) return null;
      return real;
    } catch {
      return null;
    }
  }
  const projectOut = resolve(getOutputDir(), projectId);
  const dataRoot = resolve(getDataDir());
  const candidate = rawPath.startsWith("/api/output/")
    ? resolve(getOutputDir(), rawPath.slice("/api/output/".length))
    : existsSync(rawPath)
      ? resolve(rawPath)
      : resolve(dataRoot, rawPath);
  const relToOut = relative(projectOut, candidate);
  const relToData = relative(dataRoot, candidate);
  const allowed =
    (!relToOut.startsWith("..") && !isAbsolute(relToOut)) ||
    (!relToData.startsWith("..") && !isAbsolute(relToData));
  if (!allowed) return null;
  try {
    const info = await lstat(candidate);
    if (!info.isFile() || info.size <= 0) return null;
    return await realpath(candidate);
  } catch {
    return null;
  }
}

async function computeLocalFileSha256(projectId: string, rawPath?: string | null): Promise<string | null> {
  const real = await resolveProjectLocalFile(projectId, rawPath);
  if (!real) return null;
  try {
    const blob = await openAsBlob(real);
    if (!blob.size) return null;
    return await hashMedia(blob);
  } catch {
    return null;
  }
}

async function buildBundleFromDb(
  projectId: string,
  options: { compositionId?: string } = {},
): Promise<ProvenanceBundle | null> {
  const db = getDb();
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) return null;

  const requestedCompId =
    options.compositionId && SAFE_ID.test(options.compositionId) ? options.compositionId : undefined;
  const [comp] = await db
    .select()
    .from(compositions)
    .where(
      requestedCompId
        ? and(eq(compositions.projectId, projectId), eq(compositions.id, requestedCompId))
        : and(eq(compositions.projectId, projectId), eq(compositions.status, "done")),
    )
    .orderBy(desc(compositions.createdAt))
    .limit(1);

  const owner = scriptForProject(projectId, comp?.scriptId);
  const [script] = owner
    ? await db.select().from(scripts).where(eq(scripts.id, owner.id)).limit(1)
    : await db
        .select()
        .from(scripts)
        .where(eq(scripts.projectId, projectId))
        .orderBy(desc(scripts.selected), desc(scripts.version))
        .limit(1);

  const activeAssets = await db
    .select()
    .from(assetsTable)
    .where(and(eq(assetsTable.projectId, projectId), eq(assetsTable.status, "done"), eq(assetsTable.selected, true)))
    .orderBy(desc(assetsTable.createdAt));

  const currentAssets = script
    ? activeAssets.filter((row) => row.scriptId === script.id || row.scriptId === null)
    : activeAssets;

  const doneClips = await db
    .select()
    .from(videoClips)
    .where(and(eq(videoClips.projectId, projectId), eq(videoClips.status, "done")));

  const assetByShot = new Map<number, (typeof currentAssets)[number]>();
  for (const row of currentAssets) {
    if (!assetByShot.has(row.shotId)) assetByShot.set(row.shotId, row);
  }
  const clipByShot = new Map<number, (typeof doneClips)[number]>();
  for (const clip of doneClips) {
    if (!clipByShot.has(clip.shotId)) clipByShot.set(clip.shotId, clip);
  }

  const shotIds = new Set<number>([
    ...((Array.isArray(script?.shots) ? script.shots : []).map((s) => s.shotId)),
    ...assetByShot.keys(),
    ...clipByShot.keys(),
  ]);

  const ttsEnabled = comp?.ttsEnabled === true;
  const compositionSha256 = await computeLocalFileSha256(projectId, comp?.outputPath);
  const scriptShots = Array.isArray(script?.shots) ? script.shots : [];
  const scriptByShot = new Map(scriptShots.map((s) => [s.shotId, s]));

  const shotInputs: ShotProvenanceInput[] = [];
  for (const shotId of [...shotIds].sort((a, b) => a - b)) {
    const asset = assetByShot.get(shotId);
    const clip = clipByShot.get(shotId);
    const scriptShot = scriptByShot.get(shotId);

    const provider = clip?.provider ?? asset?.provider ?? null;
    const modelId = clip?.model ?? asset?.model ?? null;
    const assetType: ShotProvenanceInput["assetType"] =
      asset?.type ?? (clip?.provider || clip?.model ? "ai_generated" : "unknown");

    const sourceSha256 = await computeLocalFileSha256(projectId, asset?.filePath);
    const outputSha256 =
      (await computeLocalFileSha256(projectId, clip?.filePath)) ?? sourceSha256 ?? compositionSha256;

    const syntheticVisual = assetType === "ai_generated" || Boolean(clip?.provider || clip?.model);
    const syntheticVoiceover = Boolean(ttsEnabled && scriptShot?.voiceover?.trim());
    const syntheticAudio =
      syntheticVoiceover ||
      Boolean(
        modelId &&
          /(?:happy-?wan|magi-2|muse-video|seedance-2\.[56]|wan-?3\.0|veo3|vidu\/q3|ltx-2|kling)/i.test(modelId),
      );

    shotInputs.push({
      shotId,
      assetId: asset?.id ?? clip?.id ?? null,
      assetType,
      provider,
      modelId,
      license: asset?.license ?? null,
      sourceSha256,
      outputSha256,
      syntheticVisual,
      syntheticAudio,
      syntheticVoiceover,
      sourceUrl: asset?.sourceUrl ?? null,
      author: asset?.author ?? null,
    });
  }

  return buildProvenanceBundle({
    projectId,
    projectName: proj.name ?? proj.productName ?? projectId,
    compositionId: comp?.id ?? null,
    compositionSha256,
    aigcBadgeBurnedIn: comp?.aigcBadge ?? null,
    shots: shotInputs,
  });
}

/**
 * GET /api/project/[id]/provenance
 * Export a C2PA-aligned `clipforge.provenance.v1` shot-level commercial provenance audit bundle
 * with deterministic integrity verification. Pass `?download=1` for attachment download.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID", 400);

    const compositionId = req.nextUrl.searchParams.get("compositionId") ?? undefined;
    const strictCommercial = req.nextUrl.searchParams.get("strictCommercial") === "1";
    const download = req.nextUrl.searchParams.get("download") === "1";

    const bundle = await buildBundleFromDb(id, { compositionId });
    if (!bundle) return apiError(req, "项目不存在", "Project not found", 404);

    const verification = verifyProvenanceBundle(bundle, {
      requireCommercialClearance: true,
      strictCommercial,
    });

    if (download) {
      return new NextResponse(JSON.stringify(bundle, null, 2) + "\n", {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="provenance-${id}.c2pa.json"`,
          "Cache-Control": "private, no-store, no-transform",
        },
      });
    }

    return NextResponse.json({
      ok: true,
      projectId: id,
      bundle,
      verification,
      downloadUrl: `/api/project/${encodeURIComponent(id)}/provenance?download=1${compositionId ? `&compositionId=${encodeURIComponent(compositionId)}` : ""}`,
    });
  } catch (error) {
    console.error("生成血统合规审计包失败:", error);
    return NextResponse.json(
      { error: errText(req, "生成血统合规审计包失败", "Failed to build provenance audit bundle") },
      { status: 500 },
    );
  }
}

/**
 * POST /api/project/[id]/provenance
 * - `{ action: "verify", bundle, strictCommercial?, requireCommercialClearance? }`: verify any provenance bundle
 * - `{ shots?, compositionId?, persist?, strictCommercial? }`: generate (and optionally persist) a provenance bundle
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID", 400);

    let body: Record<string, unknown> = {};
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      /* empty POST body defaults to DB export */
    }

    const strictCommercial = body.strictCommercial === true;
    const requireCommercialClearance = body.requireCommercialClearance !== false;

    if (body.action === "verify" || body.bundle) {
      if (!body.bundle || typeof body.bundle !== "object" || Array.isArray(body.bundle)) {
        return apiError(req, "请提供待校验的 bundle 对象", "Provide a provenance bundle object to verify", 400);
      }
      const verification = verifyProvenanceBundle(body.bundle as ProvenanceBundle, {
        requireCommercialClearance,
        strictCommercial,
      });
      return NextResponse.json(
        {
          ok: verification.valid,
          projectId: id,
          verification,
        },
        { status: verification.valid ? 200 : 422 },
      );
    }

    let bundle: ProvenanceBundle | null = null;
    if (Array.isArray(body.shots)) {
      bundle = buildProvenanceBundle({
        projectId: id,
        projectName: typeof body.projectName === "string" && body.projectName.trim() ? body.projectName.trim() : id,
        compositionId: typeof body.compositionId === "string" ? body.compositionId : null,
        compositionSha256: typeof body.compositionSha256 === "string" ? body.compositionSha256 : null,
        aigcBadgeBurnedIn: typeof body.aigcBadge === "boolean" ? body.aigcBadge : null,
        shots: body.shots as ShotProvenanceInput[],
      });
    } else {
      const compositionId =
        typeof body.compositionId === "string" && SAFE_ID.test(body.compositionId) ? body.compositionId : undefined;
      bundle = await buildBundleFromDb(id, { compositionId });
    }

    if (!bundle) {
      return apiError(req, "项目不存在，且未传入 inline shots", "Project not found and no inline shots provided", 404);
    }

    const verification = verifyProvenanceBundle(bundle, {
      requireCommercialClearance,
      strictCommercial,
    });

    let persistedFileUrl: string | undefined;
    if (body.persist === true) {
      const outDir = resolve(getOutputDir(), id);
      const fileName = "provenance.c2pa.json";
      const filePath = join(outDir, fileName);
      const rel = relative(resolve(getOutputDir()), filePath);
      if (!rel.startsWith("..") && !isAbsolute(rel)) {
        await mkdir(outDir, { recursive: true });
        await writeFile(filePath, JSON.stringify(bundle, null, 2) + "\n", "utf8");
        persistedFileUrl = `/api/output/${id}/${fileName}`;
      }
    }

    return NextResponse.json({
      ok: true,
      projectId: id,
      bundle,
      verification,
      ...(persistedFileUrl ? { persistedFileUrl } : {}),
      downloadUrl: `/api/project/${encodeURIComponent(id)}/provenance?download=1`,
    });
  } catch (error) {
    console.error("处理血统合规审计包失败:", error);
    return NextResponse.json(
      { error: errText(req, "处理血统合规审计包失败", "Failed to process provenance audit bundle") },
      { status: 500 },
    );
  }
}
