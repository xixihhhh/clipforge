import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { isAbsolute, relative, resolve } from "path";
import { getDb } from "@/lib/db";
import { assets, compositions, projects, scripts, videoClips } from "@/lib/db/schema";
import { getOutputDir } from "@/lib/paths";
import { getPlatformSpec } from "@/lib/platform-specs";
import { apiError, errText } from "@/lib/api-error";
import { exportCaptionRevision } from "@/lib/subtitle-revision";
import {
  buildClipForgeJianyingDraft,
  writeClipForgeJianyingDraft,
  type JianyingBgmInput,
  type JianyingCaptionInput,
  type JianyingDraftInput,
  type JianyingVideoClipInput,
  type JianyingVoiceoverInput,
} from "@/lib/jianying-export";

export const runtime = "nodejs";

/**
 * Resolve a requested outputDir safely inside the project's output root (`data/output/<projectId>`).
 * Rejects path traversal (`..`), NUL bytes, or absolute paths outside the project output root.
 */
function resolveSafeProjectOutputDir(projectId: string, rawOutputDir: string): string | null {
  if (!rawOutputDir || rawOutputDir.includes("\0")) return null;
  const projectRoot = resolve(getOutputDir(), projectId);
  const candidate = isAbsolute(rawOutputDir)
    ? resolve(rawOutputDir)
    : resolve(projectRoot, rawOutputDir);
  const rel = relative(projectRoot, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return null;
  }
  return candidate;
}

/**
 * Export a ClipForge project (or inline timeline payload) as a Jianying / CapCut editable draft.
 * Returns `draftContent` and `draftMetaInfo` JSON, and optionally writes them to disk when
 * `outputDir` is safely requested under the project output root.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    if (!/^[a-zA-Z0-9-]+$/.test(id)) {
      return apiError(req, "无效的项目ID", "Invalid project ID");
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      /* allow empty POST body to export directly from SQLite project state */
    }

    if ("edits" in body || "baseRevisionId" in body) return exportCaptionRevision(req, id, body);
    const platform = typeof body.platform === "string" ? body.platform : undefined;
    const platformSpec = platform ? getPlatformSpec(platform) : undefined;
    const width =
      typeof body.width === "number" && Number.isFinite(body.width) && body.width > 0
        ? Math.round(body.width)
        : (platformSpec?.w ?? 1080);
    const height =
      typeof body.height === "number" && Number.isFinite(body.height) && body.height > 0
        ? Math.round(body.height)
        : (platformSpec?.h ?? 1920);
    const fps =
      typeof body.fps === "number" && Number.isFinite(body.fps) && body.fps >= 1 && body.fps <= 240
        ? body.fps
        : 30;

    let draftName = typeof body.draftName === "string" && body.draftName.trim() ? body.draftName.trim() : "";
    let clips: JianyingVideoClipInput[] = Array.isArray(body.clips)
      ? (body.clips as JianyingVideoClipInput[])
      : [];
    const voiceovers: JianyingVoiceoverInput[] = Array.isArray(body.voiceovers)
      ? (body.voiceovers as JianyingVoiceoverInput[])
      : [];
    let bgm: JianyingBgmInput | null =
      body.bgm && typeof body.bgm === "object" && !Array.isArray(body.bgm)
        ? (body.bgm as JianyingBgmInput)
        : null;
    let captions: JianyingCaptionInput[] = Array.isArray(body.captions)
      ? (body.captions as JianyingCaptionInput[])
      : [];

    if (clips.length === 0) {
      const db = getDb();
      const [project] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (!project) {
        return apiError(
          req,
          "项目不存在，且未传入 inline clips",
          "Project not found and no inline clips were provided",
          404,
        );
      }
      if (!draftName) draftName = `${project.name} - ClipForge`;

      const [script] = await db
        .select()
        .from(scripts)
        .where(eq(scripts.projectId, id))
        .orderBy(desc(scripts.selected), desc(scripts.version))
        .limit(1);

      const [latestComp] = await db
        .select()
        .from(compositions)
        .where(and(eq(compositions.projectId, id), eq(compositions.status, "done")))
        .orderBy(desc(compositions.createdAt))
        .limit(1);

      const projectClips = await db
        .select()
        .from(videoClips)
        .where(and(eq(videoClips.projectId, id), eq(videoClips.status, "done")));

      const projectAssets = await db
        .select()
        .from(assets)
        .where(and(eq(assets.projectId, id), eq(assets.selected, true), eq(assets.status, "done")));

      const clipPathByShot = new Map<number, string>();
      for (const vc of projectClips) {
        if (vc.filePath) clipPathByShot.set(vc.shotId, vc.filePath);
      }
      for (const asset of projectAssets) {
        if (!clipPathByShot.has(asset.shotId) && asset.filePath) {
          clipPathByShot.set(asset.shotId, asset.filePath);
        }
      }

      const shots = Array.isArray(script?.shots) ? script.shots : [];
      if (shots.length > 0) {
        let cursor = 0;
        const derivedClips: JianyingVideoClipInput[] = [];
        const derivedCaptions: JianyingCaptionInput[] = [];
        for (const shot of shots) {
          const dur = Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 3;
          const filePath = clipPathByShot.get(shot.shotId) || latestComp?.outputPath || `shot-${shot.shotId}.mp4`;
          derivedClips.push({
            name: `Shot ${shot.shotId}`,
            path: filePath,
            durationSec: dur,
            sourceStartSec: shot.referenceCut?.start ?? 0,
            timelineStartSec: cursor,
            width,
            height,
          });
          if (shot.voiceover?.trim()) {
            derivedCaptions.push({
              text: shot.voiceover.trim(),
              startSec: cursor,
              endSec: cursor + dur,
            });
          }
          cursor += dur;
        }
        clips = derivedClips;
        if (captions.length === 0) captions = derivedCaptions;
      } else if (latestComp?.outputPath) {
        const durSec = latestComp.duration && latestComp.duration > 0 ? latestComp.duration / 1000 : 15;
        clips = [
          {
            name: project.name,
            path: latestComp.outputPath,
            durationSec: durSec,
            width,
            height,
          },
        ];
      }

      if (!bgm && latestComp?.bgmPath) {
        bgm = { path: latestComp.bgmPath, ducking: { enabled: true } };
      }
    }

    if (clips.length === 0) {
      return apiError(
        req,
        "没有可导出的视频片段，请先生成分镜/素材或在请求中传入 clips",
        "No video clips available to export; generate shots/assets first or pass inline clips",
        400,
      );
    }

    const draftInput: JianyingDraftInput = {
      draftId: typeof body.draftId === "string" ? body.draftId : undefined,
      draftName: draftName || `clipforge-${id}`,
      fps,
      width,
      height,
      aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : platformSpec?.ratio,
      clips,
      voiceovers,
      bgm,
      captions,
    };

    if (body.outputDir !== undefined && body.outputDir !== false && body.outputDir !== null) {
      if (body.outputDir !== true && typeof body.outputDir !== "string") {
        return apiError(req, "outputDir 必须是字符串路径或布尔值", "outputDir must be a string path or boolean");
      }
      const requestedDir =
        body.outputDir === true ? `jianying-${crypto.randomUUID().slice(0, 8)}` : body.outputDir.trim();
      const safeDir = resolveSafeProjectOutputDir(id, requestedDir);
      if (!safeDir) {
        return apiError(
          req,
          "outputDir 必须位于当前项目输出目录内",
          "outputDir must resolve within the project output root",
          400,
        );
      }

      const written = await writeClipForgeJianyingDraft(safeDir, {
        ...draftInput,
        draftRootPath: resolve(getOutputDir(), id),
        draftFoldPath: safeDir,
      });

      return NextResponse.json({
        success: true,
        projectId: id,
        draftId: written.draft.draftId,
        draftName: written.draft.draftName,
        durationUs: written.draft.durationUs,
        summary: written.draft.summary,
        written: {
          outDir: written.outDir,
          contentPath: written.contentPath,
          metaPath: written.metaPath,
        },
        draftContent: written.draft.draftContent,
        draftMetaInfo: written.draft.draftMetaInfo,
      });
    }

    const draft = buildClipForgeJianyingDraft(draftInput);
    return NextResponse.json({
      success: true,
      projectId: id,
      draftId: draft.draftId,
      draftName: draft.draftName,
      durationUs: draft.durationUs,
      summary: draft.summary,
      draftContent: draft.draftContent,
      draftMetaInfo: draft.draftMetaInfo,
    });
  } catch (error) {
    console.error("导出剪映草稿失败:", error);
    return NextResponse.json(
      {
        error: errText(
          req,
          "导出剪映草稿失败，请检查片段配置后重试",
          "Failed to export Jianying draft; check clip parameters and retry",
        ),
      },
      { status: 500 },
    );
  }
}
