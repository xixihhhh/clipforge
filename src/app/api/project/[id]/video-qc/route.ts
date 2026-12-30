import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join, relative, resolve, isAbsolute } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { apiError, errText } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { compositions, projects, scripts } from "@/lib/db/schema";
import { fileNameOf, getDataDir, getOutputDir } from "@/lib/paths";
import { expectedDimensions } from "@/lib/video-composer/qc";
import {
  applyVideoQcFix,
  normalizeQcPlatform,
  runVideoQc,
  VIDEO_QC_PLATFORMS,
  type VideoQcCaptionCue,
  type VideoQcOptions,
  type VideoQcOverlayBox,
  type VideoQcPlatform,
} from "@/lib/video-qc";

export const runtime = "nodejs";

const SAFE_ID = /^[a-zA-Z0-9-]+$/;

function resolveSafeCompositionPath(projectId: string, rawPath: string): string | null {
  if (!rawPath || rawPath.includes("\0")) return null;
  const candidate = existsSync(rawPath) ? resolve(rawPath) : resolve(getDataDir(), rawPath);
  const projectOutputRoot = resolve(getOutputDir(), projectId);
  const dataRoot = resolve(getDataDir());
  const relToProject = relative(projectOutputRoot, candidate);
  const relToData = relative(dataRoot, candidate);
  const insideProject = !relToProject.startsWith("..") && !isAbsolute(relToProject);
  const insideData = !relToData.startsWith("..") && !isAbsolute(relToData);
  if (!insideProject && !insideData) return null;
  return existsSync(candidate) ? candidate : null;
}

function deriveCaptionCues(shots: Array<{ duration?: number; voiceover?: string }> | null | undefined): VideoQcCaptionCue[] {
  if (!Array.isArray(shots) || shots.length === 0) return [];
  const cues: VideoQcCaptionCue[] = [];
  let cursor = 0;
  for (const shot of shots) {
    const dur = typeof shot.duration === "number" && Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 3;
    const text = typeof shot.voiceover === "string" ? shot.voiceover.trim() : "";
    if (text) {
      cues.push({ startSec: cursor, endSec: cursor + dur, text });
    }
    cursor += dur;
  }
  return cues;
}

function parseOverlayBoxes(raw: unknown): VideoQcOverlayBox[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const boxes: VideoQcOverlayBox[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim().slice(0, 80) : `overlay-${boxes.length + 1}`;
    const x = Number(rec.x);
    const y = Number(rec.y);
    const width = Number(rec.width);
    const height = Number(rec.height);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
    boxes.push({
      id,
      x,
      y,
      width,
      height,
      ...(typeof rec.startSec === "number" && Number.isFinite(rec.startSec) ? { startSec: rec.startSec } : {}),
      ...(typeof rec.endSec === "number" && Number.isFinite(rec.endSec) ? { endSec: rec.endSec } : {}),
    });
  }
  return boxes.length > 0 ? boxes : undefined;
}

function parseCheckPlatforms(raw: unknown, primary: VideoQcPlatform): VideoQcPlatform[] {
  if (raw === "all") return ["douyin", "xiaohongshu", "shorts", "reels"];
  if (!Array.isArray(raw)) return [primary];
  const valid = new Set<string>(VIDEO_QC_PLATFORMS);
  const picked: VideoQcPlatform[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const norm = item.trim().toLowerCase();
    if (valid.has(norm) && !picked.includes(norm as VideoQcPlatform)) {
      picked.push(norm as VideoQcPlatform);
    }
  }
  return picked.length > 0 ? picked : [primary];
}

async function handleQcRequest(req: NextRequest, id: string, body: Record<string, unknown>) {
  if (!id || !SAFE_ID.test(id)) {
    return apiError(req, "无效的项目ID", "Invalid project ID", 400);
  }

  const db = getDb();
  const [proj] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!proj) {
    return apiError(req, "项目不存在", "Project not found", 404);
  }

  const compositionId =
    typeof body.compositionId === "string" && SAFE_ID.test(body.compositionId) ? body.compositionId : undefined;

  const [comp] = await db
    .select()
    .from(compositions)
    .where(
      compositionId
        ? and(eq(compositions.projectId, id), eq(compositions.id, compositionId))
        : and(eq(compositions.projectId, id), eq(compositions.status, "done")),
    )
    .orderBy(desc(compositions.createdAt))
    .limit(1);

  if (!comp?.outputPath || comp.status !== "done") {
    return apiError(req, "请先合成视频再运行出片硬质检", "Please compose the video before running Video QC Gate", 400);
  }

  const videoPath = resolveSafeCompositionPath(id, comp.outputPath);
  if (!videoPath) {
    return apiError(req, "成片文件不存在或路径不安全", "Composed video file not found or path rejected", 404);
  }

  const scriptRows = await db
    .select()
    .from(scripts)
    .where(comp.scriptId ? and(eq(scripts.projectId, id), eq(scripts.id, comp.scriptId)) : eq(scripts.projectId, id))
    .orderBy(desc(scripts.selected), desc(scripts.version))
    .limit(1);
  const script = scriptRows[0];

  const platform = normalizeQcPlatform(typeof body.platform === "string" ? body.platform : "douyin");
  const checkPlatforms = parseCheckPlatforms(body.checkPlatforms, platform);
  const dims = expectedDimensions(comp.resolution, comp.aspectRatio);

  const qcOptions: VideoQcOptions = {
    platform,
    checkPlatforms,
    ...(dims ? { expectedWidth: dims.width, expectedHeight: dims.height } : {}),
    ...(comp.duration && comp.duration > 0 ? { expectedDurationSec: comp.duration / 1000 } : {}),
    ...(typeof body.requireAudio === "boolean" ? { requireAudio: body.requireAudio } : {}),
    subtitleStyle: comp.subtitleStyle ?? undefined,
    ...(typeof body.captionBottomMarginRatio === "number" && Number.isFinite(body.captionBottomMarginRatio)
      ? { captionBottomMarginRatio: body.captionBottomMarginRatio }
      : {}),
    ...(typeof body.hasProductCard === "boolean" ? { hasProductCard: body.hasProductCard } : {}),
    captionCues: deriveCaptionCues(script?.shots),
    overlays: parseOverlayBoxes(body.overlays),
    signal: req.signal,
  };

  try {
    const scorecard = await runVideoQc(videoPath, qcOptions);

    // Optional deterministic one-click fix (non-destructive new MP4 under project output root)
    const applyFix = typeof body.applyFix === "string" ? body.applyFix.trim() : "";
    if (applyFix === "trim_tail_freeze" || applyFix === "normalize_loudness") {
      let trimEndSec: number | undefined;
      if (applyFix === "trim_tail_freeze") {
        const reqTrim = typeof body.trimEndSec === "number" && Number.isFinite(body.trimEndSec) ? body.trimEndSec : undefined;
        const detectedRem = scorecard.remediations.find((r) => r.action === "trim_tail_freeze");
        const detectedTrim =
          detectedRem?.fixParams && typeof detectedRem.fixParams.trimEndSec === "number"
            ? detectedRem.fixParams.trimEndSec
            : undefined;
        trimEndSec = reqTrim ?? detectedTrim;
        if (!trimEndSec || trimEndSec < 0.5) {
          return apiError(
            req,
            "未检测到可裁切的尾段冻结帧，且未传入有效的 trimEndSec",
            "No trimmable tail freeze detected and no valid trimEndSec supplied",
            400,
          );
        }
      }

      const fixedFileName = `qc-${applyFix.replaceAll("_", "-")}-${randomUUID().slice(0, 8)}.mp4`;
      const fixedPath = join(getOutputDir(), id, fixedFileName);
      const { scorecard: afterScorecard } = await applyVideoQcFix({
        videoPath,
        outputPath: fixedPath,
        action: applyFix,
        trimEndSec,
        qcOptions: { ...qcOptions, expectedDurationSec: undefined },
      });

      return NextResponse.json({
        success: true,
        projectId: id,
        compositionId: comp.id,
        appliedFix: applyFix,
        beforeScorecard: scorecard,
        scorecard: afterScorecard,
        fixedFileName,
        fixedUrl: `/api/output/${id}/${fileNameOf(fixedPath)}`,
      });
    }

    return NextResponse.json({
      success: true,
      projectId: id,
      compositionId: comp.id,
      scorecard,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : errText(req, "出片硬质检运行失败", "Video QC Gate failed") },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const search = req.nextUrl.searchParams;
  const checkPlatformsRaw = search.get("checkPlatforms");
  const body: Record<string, unknown> = {
    ...(search.get("compositionId") ? { compositionId: search.get("compositionId") } : {}),
    ...(search.get("platform") ? { platform: search.get("platform") } : {}),
    ...(checkPlatformsRaw === "all"
      ? { checkPlatforms: "all" }
      : checkPlatformsRaw
        ? { checkPlatforms: checkPlatformsRaw.split(",").map((s) => s.trim()).filter(Boolean) }
        : {}),
  };
  return handleQcRequest(req, id, body);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    /* allow empty POST body */
  }
  return handleQcRequest(req, id, body);
}
