import { existsSync, openAsBlob } from "node:fs";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { apiError, errText } from "@/lib/api-error";
import {
  buildCutStudioProjectBundle,
  CUTSTUDIO_PROJECT_SCHEMA,
  type CutStudioPatchHistorySummary,
  type CutStudioShotMetadataInput,
} from "@/lib/cutstudio-export";
import { getDb } from "@/lib/db";
import { assets as assetsTable, compositions, projects, scripts, videoClips } from "@/lib/db/schema";
import {
  hasLeakedHostPath,
  type NleAudioClipInput,
  type NleCaptionInput,
  type NleVideoClipInput,
  type NormalizedNleTimeline,
} from "@/lib/nle-export";
import { getDataDir, getOutputDir, getUploadsDir } from "@/lib/paths";
import {
  buildProvenanceBundle,
  type ProvenanceBundle,
  type ShotProvenanceInput,
} from "@/lib/provenance-audit";
import { resolveUploadFilePath } from "@/lib/remote-image";
import { hashMedia } from "@/lib/review-delivery";
import { scriptForProject } from "@/lib/shot-ownership";
import {
  TIMELINE_PATCH_SCHEMA,
  TimelinePatchError,
  type TimelinePatch,
  type TimelinePatchSummary,
} from "@/lib/timeline-patch";
import { expectedDimensions } from "@/lib/video-composer/qc";
import { normalizeQcPlatform, runVideoQc, type VideoQcScorecard } from "@/lib/video-qc";

export const runtime = "nodejs";

const SAFE_ID = /^[a-zA-Z0-9-]+$/;

interface PersistedPatchEntry {
  revision: number;
  patchId: string;
  appliedAt: string;
  actor: string;
  undone?: boolean;
  beforeHash: string;
  afterHash: string;
  summary: TimelinePatchSummary;
}

interface PersistedTimelinePatchStore {
  schema: typeof TIMELINE_PATCH_SCHEMA;
  projectId: string;
  revision: number;
  timeline: NormalizedNleTimeline;
  history: PersistedPatchEntry[];
}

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

async function readPersistedPatchStore(projectId: string): Promise<PersistedTimelinePatchStore | null> {
  const outRoot = resolve(getOutputDir());
  const filePath = resolve(outRoot, projectId, "timeline-patches.json");
  const rel = relative(outRoot, filePath);
  if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(filePath)) return null;
  try {
    const real = await realpath(filePath);
    const expected = join(await realpath(outRoot), projectId, "timeline-patches.json");
    if (real !== expected) return null;
    const parsed = JSON.parse(await readFile(real, "utf8")) as PersistedTimelinePatchStore;
    if (parsed && parsed.schema === TIMELINE_PATCH_SCHEMA && parsed.projectId === projectId && parsed.timeline) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function loadProjectArtifactsForCutStudio(
  projectId: string,
  options: {
    compositionId?: string;
    fps?: number;
    includePatches?: boolean;
    runVideoQc?: boolean;
    platform?: string;
    videoQcOverride?: VideoQcScorecard | null;
    provenanceOverride?: ProvenanceBundle | null;
    timelinePatch?: TimelinePatch | null;
    signal?: AbortSignal;
  },
) {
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

  const scriptShots = Array.isArray(script?.shots) ? script.shots : [];
  const scriptByShot = new Map(scriptShots.map((s) => [s.shotId, s]));
  const shotIds = new Set<number>([
    ...scriptShots.map((s) => s.shotId),
    ...assetByShot.keys(),
    ...clipByShot.keys(),
  ]);

  const sortedShotIds = [...shotIds].sort((a, b) => a - b);
  const compositionSha256 = await computeLocalFileSha256(projectId, comp?.outputPath);
  const ttsEnabled = comp?.ttsEnabled === true;

  const shotInputs: ShotProvenanceInput[] = [];
  const shotMetadata: CutStudioShotMetadataInput[] = [];
  const nleClips: NleVideoClipInput[] = [];
  const nleCaptions: NleCaptionInput[] = [];
  const nleAudio: NleAudioClipInput[] = [];

  let cursorSec = 0;
  for (const shotId of sortedShotIds) {
    const asset = assetByShot.get(shotId);
    const clip = clipByShot.get(shotId);
    const scriptShot = scriptByShot.get(shotId);
    const dur =
      typeof scriptShot?.duration === "number" && Number.isFinite(scriptShot.duration) && scriptShot.duration > 0
        ? scriptShot.duration
        : 3;

    const rawPath = clip?.filePath || asset?.filePath || comp?.outputPath || `shot-${shotId}.mp4`;
    const isImage = /\.(png|jpe?g|webp)$/i.test(rawPath);
    const sourceSha256 = await computeLocalFileSha256(projectId, asset?.filePath);
    const outputSha256 =
      (await computeLocalFileSha256(projectId, clip?.filePath)) ?? sourceSha256 ?? compositionSha256;

    const provider = clip?.provider ?? asset?.provider ?? null;
    const modelId = clip?.model ?? asset?.model ?? null;
    const assetType: ShotProvenanceInput["assetType"] =
      asset?.type ?? (clip?.provider || clip?.model ? "ai_generated" : "unknown");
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

    shotMetadata.push({
      shotId,
      type: scriptShot?.type,
      visualPrompt: scriptShot?.prompt || scriptShot?.description || undefined,
      voiceover: scriptShot?.voiceover?.trim() || undefined,
      durationSec: dur,
      sourcePath: rawPath,
      sha256: outputSha256 ?? undefined,
      model: modelId,
      provider,
    });

    nleClips.push({
      id: `shot-${shotId}`,
      shotId,
      name: `Shot ${shotId}`,
      path: rawPath,
      kind: isImage ? "image" : "video",
      durationSec: dur,
      sourceStartSec: scriptShot?.referenceCut?.start ?? 0,
      timelineStartSec: cursorSec,
      hasAudio: !isImage,
      voiceover: scriptShot?.voiceover?.trim() || undefined,
      sha256: outputSha256 ?? undefined,
    });

    if (scriptShot?.voiceover?.trim()) {
      nleCaptions.push({
        id: `caption-${shotId}`,
        text: scriptShot.voiceover.trim(),
        startSec: cursorSec,
        endSec: cursorSec + dur,
      });
    }
    cursorSec += dur;
  }

  if (nleClips.length === 0 && comp?.outputPath) {
    const durSec = comp.duration && comp.duration > 0 ? comp.duration / 1000 : 12;
    nleClips.push({
      id: "shot-1",
      shotId: 1,
      name: proj.name || `ClipForge ${projectId}`,
      path: comp.outputPath,
      durationSec: durSec,
      hasAudio: true,
      sha256: compositionSha256 ?? undefined,
    });
    shotInputs.push({
      shotId: 1,
      assetId: comp.id,
      assetType: "ai_generated",
      outputSha256: compositionSha256,
      syntheticVisual: true,
      syntheticAudio: Boolean(comp.ttsEnabled),
      syntheticVoiceover: Boolean(comp.ttsEnabled),
    });
    cursorSec = durSec;
  }

  if (comp?.bgmPath) {
    nleAudio.push({
      id: "bgm-1",
      name: "BGM",
      role: "music",
      path: comp.bgmPath,
      startSec: 0,
      durationSec: Math.max(1, cursorSec),
      volumeDb: -14,
    });
  }

  const provenanceBundle =
    options.provenanceOverride ??
    buildProvenanceBundle({
      projectId,
      projectName: proj.name ?? proj.productName ?? projectId,
      compositionId: comp?.id ?? null,
      compositionSha256,
      aigcBadgeBurnedIn: comp?.aigcBadge ?? null,
      shots: shotInputs,
    });

  // Optionally run deterministic FFmpeg Video QC on the composed video
  let videoQc: VideoQcScorecard | null = options.videoQcOverride ?? null;
  if (!videoQc && options.runVideoQc && comp?.outputPath && comp.status === "done") {
    const videoFile = await resolveProjectLocalFile(projectId, comp.outputPath);
    if (videoFile) {
      const dims = expectedDimensions(comp.resolution, comp.aspectRatio);
      videoQc = await runVideoQc(videoFile, {
        platform: normalizeQcPlatform(options.platform || "douyin"),
        ...(dims ? { expectedWidth: dims.width, expectedHeight: dims.height } : {}),
        ...(comp.duration && comp.duration > 0 ? { expectedDurationSec: comp.duration / 1000 } : {}),
        subtitleStyle: comp.subtitleStyle ?? undefined,
        captionCues: nleCaptions.map((c) => ({ startSec: c.startSec, endSec: c.endSec, text: c.text })),
        signal: options.signal,
      }).catch(() => null);
    }
  }

  // Merge persisted Timeline Patch state if available
  const patchStore = options.includePatches !== false ? await readPersistedPatchStore(projectId) : null;
  const patchHistory: CutStudioPatchHistorySummary[] = (patchStore?.history ?? [])
    .filter((entry) => entry.undone !== true)
    .map((entry) => ({
      patchId: entry.patchId,
      appliedAt: entry.appliedAt,
      actor: entry.actor,
      description: `Rev ${entry.revision} (${entry.summary.appliedOpsCount} ops)`,
      beforeHash: entry.beforeHash,
      afterHash: entry.afterHash,
      appliedOps: entry.summary.appliedOpsCount,
      durationDeltaFrames: entry.summary.framesDelta,
    }));

  const dims = expectedDimensions(comp?.resolution ?? "1080p", comp?.aspectRatio ?? "9:16");
  const projectPremise = proj.productDescription || proj.topic || undefined;

  return buildCutStudioProjectBundle({
    projectId,
    projectName: proj.name || proj.productName || projectId,
    titleZh: proj.name || proj.productName || projectId,
    premise: projectPremise,
    premiseZh: projectPremise,
    compositionId: comp?.id ?? null,
    fps: options.fps ?? 30,
    width: dims?.width,
    height: dims?.height,
    aspectRatio: comp?.aspectRatio ?? "9:16",
    timeline: patchStore?.timeline ?? null,
    clips: nleClips,
    audioClips: nleAudio,
    captions: nleCaptions,
    shots: shotMetadata,
    videoQc,
    provenance: provenanceBundle,
    timelinePatch: options.timelinePatch ?? null,
    patchHistory,
  });
}

/**
 * GET /api/project/[id]/export-cutstudio
 * Exports a portable `cutstudio.project.v1.json` bundle (zero host paths) combining
 * ClipForge storyboard shots, C2PA 2.1 provenance, optional live Video QC, and persisted Timeline Patches.
 * Pass `?download=1` to download the JSON attachment directly.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID", 400);

    const search = req.nextUrl.searchParams;
    const compositionId = search.get("compositionId") ?? undefined;
    const fpsParam = Number(search.get("fps"));
    const fps = Number.isFinite(fpsParam) && fpsParam >= 1 && fpsParam <= 240 ? fpsParam : 30;
    const includePatches = search.get("includePatches") !== "0";
    const runQc = search.get("runQc") === "1" || search.get("includeQc") === "1";
    const platform = search.get("platform") ?? undefined;
    const download = search.get("download") === "1";

    const result = await loadProjectArtifactsForCutStudio(id, {
      compositionId,
      fps,
      includePatches,
      runVideoQc: runQc,
      platform,
      signal: req.signal,
    });
    if (!result) return apiError(req, "项目不存在", "Project not found", 404);

    const jsonBody = JSON.stringify(result.project, null, 2) + "\n";
    if (hasLeakedHostPath(jsonBody)) {
      return apiError(
        req,
        "导出安全检查失败：工程包中检测到本机绝对路径",
        "Export safety check failed: host path detected in CutStudio bundle",
        500,
      );
    }

    if (download) {
      return new NextResponse(jsonBody, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${result.fileName}"`,
          "Cache-Control": "private, no-store, no-transform",
        },
      });
    }

    const downloadQs = new URLSearchParams({ download: "1", fps: String(fps) });
    if (compositionId) downloadQs.set("compositionId", compositionId);
    if (!includePatches) downloadQs.set("includePatches", "0");
    if (runQc) downloadQs.set("runQc", "1");

    return NextResponse.json({
      ok: true,
      schema: CUTSTUDIO_PROJECT_SCHEMA,
      projectId: id,
      fileName: result.fileName,
      portableVerified: true,
      downloadUrl: `/api/project/${encodeURIComponent(id)}/export-cutstudio?${downloadQs.toString()}`,
      summary: result.summary,
      project: result.project,
    });
  } catch (error) {
    if (error instanceof TimelinePatchError) {
      return NextResponse.json(
        { ok: false, code: error.code, error: errText(req, error.zh, error.en) },
        { status: 400 },
      );
    }
    console.error("导出 CutStudio 工程包失败:", error);
    return NextResponse.json(
      { error: errText(req, "导出 CutStudio 工程包失败", "Failed to export CutStudio project bundle") },
      { status: 500 },
    );
  }
}

/**
 * POST /api/project/[id]/export-cutstudio
 * Builds a `cutstudio.project.v1.json` bundle from project DB or inline payload, with optional:
 * - `runVideoQc: true` (runs deterministic FFmpeg Video QC) or inline `videoQc` scorecard
 * - inline `provenance` bundle (or auto-generated C2PA 2.1 `clipforge.provenance.v1` from DB)
 * - optional `timelinePatch` (or `ops` array) applied non-destructively into the exported timeline
 * - optional `persist: true` to save `<fileName>` under project output directory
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

    const fpsParam = Number(body.fps);
    const fps = Number.isFinite(fpsParam) && fpsParam >= 1 && fpsParam <= 240 ? fpsParam : 30;
    const compositionId =
      typeof body.compositionId === "string" && SAFE_ID.test(body.compositionId) ? body.compositionId : undefined;
    const includePatches = body.includePatches !== false;
    const runQc = body.runVideoQc === true || body.includeQc === true;
    const platform = typeof body.platform === "string" ? body.platform : undefined;

    const timelinePatch: TimelinePatch | null =
      body.timelinePatch && typeof body.timelinePatch === "object" && !Array.isArray(body.timelinePatch)
        ? (body.timelinePatch as TimelinePatch)
        : Array.isArray(body.ops) && body.ops.length > 0
          ? ({
              schema: TIMELINE_PATCH_SCHEMA,
              patchId: typeof body.patchId === "string" ? body.patchId : `patch-${id}`,
              actor: typeof body.actor === "string" ? body.actor : "agent",
              description: typeof body.description === "string" ? body.description : undefined,
              ops: body.ops,
            } as TimelinePatch)
          : null;

    const inlineVideoQc =
      body.videoQc && typeof body.videoQc === "object" && !Array.isArray(body.videoQc)
        ? (body.videoQc as VideoQcScorecard)
        : null;
    const inlineProvenance =
      body.provenance && typeof body.provenance === "object" && !Array.isArray(body.provenance)
        ? (body.provenance as ProvenanceBundle)
        : null;

    let result;
    const hasInlineMedia =
      (body.timeline && typeof body.timeline === "object" && !Array.isArray(body.timeline)) ||
      (Array.isArray(body.clips) && body.clips.length > 0) ||
      (Array.isArray(body.shots) && body.shots.length > 0);

    if (hasInlineMedia) {
      result = buildCutStudioProjectBundle({
        projectId: id,
        projectName:
          typeof body.projectName === "string" && body.projectName.trim() ? body.projectName.trim() : `ClipForge ${id}`,
        titleZh: typeof body.titleZh === "string" ? body.titleZh : undefined,
        premise: typeof body.premise === "string" ? body.premise : undefined,
        premiseZh: typeof body.premiseZh === "string" ? body.premiseZh : undefined,
        compositionId: compositionId ?? null,
        fps,
        aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : "9:16",
        timeline:
          body.timeline && typeof body.timeline === "object" && !Array.isArray(body.timeline)
            ? (body.timeline as NormalizedNleTimeline)
            : null,
        clips: Array.isArray(body.clips) ? (body.clips as NleVideoClipInput[]) : undefined,
        audioClips: Array.isArray(body.audioClips) ? (body.audioClips as NleAudioClipInput[]) : undefined,
        captions: Array.isArray(body.captions) ? (body.captions as NleCaptionInput[]) : undefined,
        shots: Array.isArray(body.shots) ? (body.shots as CutStudioShotMetadataInput[]) : undefined,
        videoQc: inlineVideoQc,
        provenance: inlineProvenance,
        timelinePatch,
      });
    } else {
      result = await loadProjectArtifactsForCutStudio(id, {
        compositionId,
        fps,
        includePatches,
        runVideoQc: runQc,
        platform,
        videoQcOverride: inlineVideoQc,
        provenanceOverride: inlineProvenance,
        timelinePatch,
        signal: req.signal,
      });
    }

    if (!result) {
      return apiError(
        req,
        "项目不存在，且未传入 inline clips/shots",
        "Project not found and no inline clips/shots provided",
        404,
      );
    }

    const jsonBody = JSON.stringify(result.project, null, 2) + "\n";
    if (hasLeakedHostPath(jsonBody)) {
      return apiError(
        req,
        "导出安全检查失败：工程包中检测到本机绝对路径",
        "Export safety check failed: host path detected in CutStudio bundle",
        500,
      );
    }

    let persistedFileUrl: string | undefined;
    if (body.persist === true) {
      const outDir = resolve(getOutputDir(), id);
      const filePath = join(outDir, result.fileName);
      const rel = relative(resolve(getOutputDir()), filePath);
      if (!rel.startsWith("..") && !isAbsolute(rel)) {
        await mkdir(outDir, { recursive: true });
        await writeFile(filePath, jsonBody, "utf8");
        persistedFileUrl = `/api/output/${id}/${result.fileName}`;
      }
    }

    const downloadQs = new URLSearchParams({ download: "1", fps: String(fps) });
    if (compositionId) downloadQs.set("compositionId", compositionId);
    if (!includePatches) downloadQs.set("includePatches", "0");
    if (runQc) downloadQs.set("runQc", "1");

    return NextResponse.json({
      ok: true,
      schema: CUTSTUDIO_PROJECT_SCHEMA,
      projectId: id,
      fileName: result.fileName,
      portableVerified: true,
      ...(persistedFileUrl ? { persistedFileUrl } : {}),
      downloadUrl: `/api/project/${encodeURIComponent(id)}/export-cutstudio?${downloadQs.toString()}`,
      summary: result.summary,
      project: result.project,
    });
  } catch (error) {
    if (error instanceof TimelinePatchError) {
      return NextResponse.json(
        { ok: false, code: error.code, error: errText(req, error.zh, error.en) },
        { status: 400 },
      );
    }
    console.error("导出 CutStudio 工程包失败:", error);
    return NextResponse.json(
      { error: errText(req, "导出 CutStudio 工程包失败", "Failed to export CutStudio project bundle") },
      { status: 500 },
    );
  }
}
