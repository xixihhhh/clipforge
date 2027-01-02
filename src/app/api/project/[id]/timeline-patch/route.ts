import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { apiError, errText } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { assets, compositions, projects, scripts, videoClips } from "@/lib/db/schema";
import {
  buildNleOtio,
  hasLeakedHostPath,
  normalizeNleTimeline,
  type NleAudioClipInput,
  type NleCaptionInput,
  type NleMarkerInput,
  type NleVideoClipInput,
  type NormalizedNleTimeline,
} from "@/lib/nle-export";
import { getOutputDir } from "@/lib/paths";
import {
  applyTimelinePatch,
  hashNormalizedTimeline,
  TIMELINE_PATCH_SCHEMA,
  TimelinePatchError,
  type TimelinePatch,
  type TimelinePatchSummary,
} from "@/lib/timeline-patch";

export const runtime = "nodejs";

const SAFE_ID = /^[a-zA-Z0-9-]+$/;

interface PersistedPatchEntry {
  revision: number;
  patchId: string;
  appliedAt: string;
  actor: string;
  undone?: boolean;
  undoneByPatchId?: string;
  beforeHash: string;
  afterHash: string;
  summary: TimelinePatchSummary;
  inversePatch: TimelinePatch;
}

interface PersistedTimelinePatchStore {
  schema: typeof TIMELINE_PATCH_SCHEMA;
  projectId: string;
  revision: number;
  timeline: NormalizedNleTimeline;
  history: PersistedPatchEntry[];
}

function patchStorePath(projectId: string): string {
  const outRoot = resolve(getOutputDir());
  const target = resolve(outRoot, projectId, "timeline-patches.json");
  const rel = relative(outRoot, target);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("Invalid patch store path");
  }
  return target;
}

async function readPatchStore(projectId: string): Promise<PersistedTimelinePatchStore | null> {
  const filePath = patchStorePath(projectId);
  if (!existsSync(filePath)) return null;
  try {
    const real = await realpath(filePath);
    const expected = join(await realpath(getOutputDir()), projectId, "timeline-patches.json");
    if (real !== expected) return null;
    const raw = await readFile(real, "utf8");
    const parsed = JSON.parse(raw) as PersistedTimelinePatchStore;
    if (parsed && parsed.schema === TIMELINE_PATCH_SCHEMA && parsed.projectId === projectId && parsed.timeline) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function writePatchStore(projectId: string, store: PersistedTimelinePatchStore): Promise<void> {
  const target = patchStorePath(projectId);
  await mkdir(dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${randomUUID().slice(0, 8)}`;
  try {
    await writeFile(tmp, JSON.stringify(store, null, 2) + "\n", { flag: "wx", encoding: "utf8" });
    await rename(tmp, target);
  } finally {
    await rm(tmp, { force: true }).catch(() => undefined);
  }
}

async function loadTimelineFromDb(
  projectId: string,
  options: { fps?: number; compositionId?: string } = {},
): Promise<NormalizedNleTimeline | null> {
  const db = getDb();
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return null;

  const [script] = await db
    .select()
    .from(scripts)
    .where(eq(scripts.projectId, projectId))
    .orderBy(desc(scripts.selected), desc(scripts.version))
    .limit(1);

  const requestedCompId =
    options.compositionId && SAFE_ID.test(options.compositionId) ? options.compositionId : undefined;
  const [latestComp] = await db
    .select()
    .from(compositions)
    .where(
      requestedCompId
        ? and(eq(compositions.projectId, projectId), eq(compositions.id, requestedCompId))
        : and(eq(compositions.projectId, projectId), eq(compositions.status, "done")),
    )
    .orderBy(desc(compositions.createdAt))
    .limit(1);

  const projectClips = await db
    .select()
    .from(videoClips)
    .where(and(eq(videoClips.projectId, projectId), eq(videoClips.status, "done")));

  const projectAssets = await db
    .select()
    .from(assets)
    .where(and(eq(assets.projectId, projectId), eq(assets.selected, true), eq(assets.status, "done")));

  const clipPathByShot = new Map<number, string>();
  for (const vc of projectClips) {
    if (vc.filePath) clipPathByShot.set(vc.shotId, vc.filePath);
  }
  for (const asset of projectAssets) {
    if (!clipPathByShot.has(asset.shotId) && asset.filePath) {
      clipPathByShot.set(asset.shotId, asset.filePath);
    }
  }

  const clips: NleVideoClipInput[] = [];
  const captions: NleCaptionInput[] = [];
  const markers: NleMarkerInput[] = [];
  const audioClips: NleAudioClipInput[] = [];

  const shots = Array.isArray(script?.shots) ? script.shots : [];
  if (shots.length > 0) {
    let cursor = 0;
    for (const shot of shots) {
      const dur = Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 3;
      const rawPath = clipPathByShot.get(shot.shotId) || latestComp?.outputPath || `shot-${shot.shotId}.mp4`;
      const isImage = /\.(png|jpe?g|webp)$/i.test(rawPath);
      clips.push({
        id: `shot-${shot.shotId}`,
        shotId: shot.shotId,
        name: `Shot ${shot.shotId}`,
        path: rawPath,
        kind: isImage ? "image" : "video",
        durationSec: dur,
        sourceStartSec: shot.referenceCut?.start ?? 0,
        timelineStartSec: cursor,
        hasAudio: !isImage,
        voiceover: shot.voiceover?.trim() || undefined,
      });
      if (shot.voiceover?.trim()) {
        captions.push({
          id: `caption-${shot.shotId}`,
          text: shot.voiceover.trim(),
          startSec: cursor,
          endSec: cursor + dur,
        });
      }
      markers.push({ timeSec: cursor, name: `Shot ${shot.shotId} · ${shot.type}`, color: "YELLOW" });
      cursor += dur;
    }
  } else if (latestComp?.outputPath) {
    const durSec = latestComp.duration && latestComp.duration > 0 ? latestComp.duration / 1000 : 15;
    clips.push({
      id: "comp-main",
      name: project.name || `ClipForge ${projectId}`,
      path: latestComp.outputPath,
      durationSec: durSec,
      hasAudio: true,
    });
  }

  if (latestComp?.bgmPath) {
    const totalDur = clips.reduce((sum, c) => sum + (c.durationSec > 0 ? c.durationSec : 3), 0);
    audioClips.push({
      id: "bgm-1",
      name: "BGM",
      role: "music",
      path: latestComp.bgmPath,
      startSec: 0,
      durationSec: Math.max(1, totalDur),
      volumeDb: -14,
    });
  }

  return normalizeNleTimeline({
    projectId,
    projectName: project.name || `ClipForge ${projectId}`,
    fps: options.fps ?? 30,
    portable: true,
    clips,
    audioClips,
    captions,
    markers,
  });
}

/**
 * GET /api/project/[id]/timeline-patch
 * Inspect current normalized timeline, revision, hash, and reversible patch history.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID", 400);

    const store = await readPatchStore(id);
    if (store) {
      return NextResponse.json({
        ok: true,
        schema: TIMELINE_PATCH_SCHEMA,
        projectId: id,
        revision: store.revision,
        timelineHash: hashNormalizedTimeline(store.timeline),
        timeline: store.timeline,
        history: store.history.map((h) => ({
          revision: h.revision,
          patchId: h.patchId,
          appliedAt: h.appliedAt,
          actor: h.actor,
          undone: h.undone === true,
          beforeHash: h.beforeHash,
          afterHash: h.afterHash,
          summary: h.summary,
        })),
      });
    }

    const compositionId = req.nextUrl.searchParams.get("compositionId") ?? undefined;
    const timeline = await loadTimelineFromDb(id, { compositionId });
    if (!timeline) return apiError(req, "项目不存在", "Project not found", 404);

    return NextResponse.json({
      ok: true,
      schema: TIMELINE_PATCH_SCHEMA,
      projectId: id,
      revision: 0,
      timelineHash: hashNormalizedTimeline(timeline),
      timeline,
      history: [],
    });
  } catch (error) {
    console.error("读取时间线补丁状态失败:", error);
    return NextResponse.json(
      { error: errText(req, "读取时间线补丁状态失败", "Failed to load timeline patch state") },
      { status: 500 },
    );
  }
}

/**
 * POST /api/project/[id]/timeline-patch
 * Apply (or preview via `dryRun: true`) a non-destructive `TimelinePatch` (CutBridge v0.9.0 compatible),
 * or undo a previously applied patch via `{ undo: true, patchId? }`.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID", 400);

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return apiError(req, "请求体必须是 JSON 对象", "Request body must be a JSON object", 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return apiError(req, "无效的 JSON 请求体", "Invalid JSON body", 400);
    }

    const dryRun = body.dryRun === true;
    const undo = body.undo === true;
    const includeOtio = body.includeOtio === true;
    const compositionId =
      typeof body.compositionId === "string" && SAFE_ID.test(body.compositionId) ? body.compositionId : undefined;
    const fps =
      typeof body.fps === "number" && Number.isFinite(body.fps) && body.fps >= 1 && body.fps <= 240
        ? body.fps
        : 30;

    // Resolve base timeline: inline timeline/clips (stateless) OR persisted patch store OR DB project
    const existingStore = await readPatchStore(id);
    const currentRevision = existingStore?.revision ?? 0;
    let baseTimeline: NormalizedNleTimeline | null = null;
    let inlineMode = false;

    if (body.timeline && typeof body.timeline === "object" && !Array.isArray(body.timeline)) {
      baseTimeline = body.timeline as NormalizedNleTimeline;
      inlineMode = true;
    } else if (Array.isArray(body.clips) && body.clips.length > 0) {
      baseTimeline = normalizeNleTimeline({
        projectId: id,
        projectName: typeof body.projectName === "string" && body.projectName.trim() ? body.projectName.trim() : `ClipForge ${id}`,
        fps,
        portable: body.portable !== false,
        clips: body.clips as NleVideoClipInput[],
        audioClips: Array.isArray(body.audioClips) ? (body.audioClips as NleAudioClipInput[]) : [],
        captions: Array.isArray(body.captions) ? (body.captions as NleCaptionInput[]) : [],
        markers: Array.isArray(body.markers) ? (body.markers as NleMarkerInput[]) : [],
      });
      inlineMode = true;
    } else if (existingStore) {
      baseTimeline = existingStore.timeline;
    } else {
      baseTimeline = await loadTimelineFromDb(id, { fps, compositionId });
    }

    if (!baseTimeline) {
      return apiError(
        req,
        "项目不存在，且未传入 inline timeline/clips",
        "Project not found and no inline timeline/clips provided",
        404,
      );
    }

    // Optional optimistic concurrency guard
    if (
      !inlineMode &&
      typeof body.baseRevision === "number" &&
      Number.isInteger(body.baseRevision) &&
      body.baseRevision !== currentRevision
    ) {
      return apiError(
        req,
        `时间线版本冲突：请求基于 rev ${body.baseRevision}，当前最新为 rev ${currentRevision}`,
        `Timeline revision conflict: expected baseRevision ${body.baseRevision}, current is ${currentRevision}`,
        409,
      );
    }

    let patchInput: TimelinePatch | Record<string, unknown>;
    let undoneTargetEntry: PersistedPatchEntry | undefined;

    if (undo) {
      if (body.inversePatch && typeof body.inversePatch === "object") {
        patchInput = body.inversePatch as TimelinePatch;
      } else {
        const history = existingStore?.history ?? [];
        const requestedPatchId = typeof body.patchId === "string" ? body.patchId.trim() : "";
        undoneTargetEntry = requestedPatchId
          ? [...history].reverse().find((h) => h.patchId === requestedPatchId && !h.undone)
          : [...history].reverse().find((h) => !h.undone);
        if (!undoneTargetEntry) {
          return apiError(
            req,
            "没有可撤销的时间线补丁记录",
            "No reversible timeline patch available to undo",
            409,
          );
        }
        patchInput = undoneTargetEntry.inversePatch;
      }
    } else if (body.patch && typeof body.patch === "object" && !Array.isArray(body.patch)) {
      patchInput = body.patch as Record<string, unknown>;
    } else if (Array.isArray(body.ops)) {
      patchInput = {
        schema: TIMELINE_PATCH_SCHEMA,
        patchId: typeof body.patchId === "string" ? body.patchId : undefined,
        baseRevision: currentRevision,
        targetTimelineId: id,
        actor: typeof body.actor === "string" ? body.actor : "agent",
        description: typeof body.description === "string" ? body.description : undefined,
        ops: body.ops,
      };
    } else {
      return apiError(
        req,
        "请传入 patch、ops 数组，或设置 undo: true",
        "Provide patch, ops array, or undo: true",
        400,
      );
    }

    const result = applyTimelinePatch(baseTimeline, patchInput);
    const otioContent = includeOtio || result.timeline.portable ? buildNleOtio(result.timeline) : undefined;
    if (result.timeline.portable && otioContent && hasLeakedHostPath(otioContent)) {
      return apiError(
        req,
        "补丁安全检查失败：便携时间线出现本机绝对路径",
        "Timeline patch safety check failed: host path detected in portable timeline",
        500,
      );
    }

    let nextRevision = currentRevision;
    if (!dryRun && !inlineMode) {
      nextRevision = currentRevision + 1;
      const history = existingStore ? [...existingStore.history] : [];
      if (undoneTargetEntry) {
        const idx = history.findIndex((h) => h.patchId === undoneTargetEntry.patchId);
        if (idx >= 0) {
          history[idx] = {
            ...history[idx],
            undone: true,
            undoneByPatchId: result.patchId,
          };
        }
      } else {
        history.push({
          revision: nextRevision,
          patchId: result.patchId,
          appliedAt: new Date().toISOString(),
          actor: typeof body.actor === "string" ? body.actor : "agent",
          beforeHash: result.beforeHash,
          afterHash: result.afterHash,
          summary: result.summary,
          inversePatch: result.inversePatch,
        });
      }
      await writePatchStore(id, {
        schema: TIMELINE_PATCH_SCHEMA,
        projectId: id,
        revision: nextRevision,
        timeline: result.timeline,
        history,
      });
    }

    return NextResponse.json({
      ok: true,
      schema: result.schema,
      projectId: id,
      dryRun,
      undo,
      revision: dryRun ? currentRevision : nextRevision,
      patchId: result.patchId,
      beforeHash: result.beforeHash,
      afterHash: result.afterHash,
      summary: result.summary,
      inversePatch: result.inversePatch,
      timeline: result.timeline,
      ...(includeOtio && otioContent ? { otio: otioContent } : {}),
    });
  } catch (error) {
    if (error instanceof TimelinePatchError) {
      return NextResponse.json(
        {
          ok: false,
          code: error.code,
          error: errText(req, error.zh, error.en),
        },
        { status: 400 },
      );
    }
    console.error("应用时间线补丁失败:", error);
    return NextResponse.json(
      { error: errText(req, "应用时间线补丁失败", "Failed to apply timeline patch") },
      { status: 500 },
    );
  }
}
