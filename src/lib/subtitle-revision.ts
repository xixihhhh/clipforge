import { createHash, randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { makeZip } from "client-zip";
import { NextRequest, NextResponse } from "next/server";
import { apiError } from "./api-error";
import { getDb } from "./db";
import { assets, compositions, projects, scripts } from "./db/schema";
import { fileNameOf, getDataDir, getOutputDir, getUploadsDir } from "./paths";
import { resolveUploadFilePath } from "./remote-image";
import { hashMedia, reviewTimeline, SAFE_REVIEW_ID } from "./review-delivery";
import { expectedDimensions } from "./video-composer/qc";
import { stripPauseMarks } from "./voice-markup";
import { buildClipForgeJianyingDraft, reviseJianyingCaptions, type JianyingVideoClipInput } from "./jianying-export";
import { CaptionEditError, reviseSubtitles, revisionSubtitleFiles, slotText, type CaptionEdit, type CaptionSlot } from "./subtitle-export";

type CaptionSource = { shotId: number; text: string; price: string; scriptText: string; assetId?: string; sourceStart?: number };
const files = ["subtitles.srt", "subtitles.vtt", "draft_content.json", "draft_meta_info.json", "revision-diff.json", "relink-manifest.json"] as const;
type Snapshot = {
  sourceKey: string; scriptId: string; compositionId: string; slots: CaptionSlot[];
  revisionId?: string; fileDigests?: Record<string, string>;
};
const validId = (id: unknown): id is string => typeof id === "string" && SAFE_REVIEW_ID.test(id);
const validRevision = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id);
const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const fileHash = (text: string) => createHash("sha256").update(text).digest("hex");
class RevisionConflict extends Error {}

/** No host directory goes into the draft, even for a composition fallback or
 * the original audio mix. Identically named takes can have different bytes. */
async function portableMedia(path: string) {
  const blob = await openAsBlob(path);
  if (!blob.size) throw new RevisionConflict();
  const sha256 = await hashMedia(blob);
  const fileName = fileNameOf(path);
  const portableName = fileName.replace(/[<>:"|?*]/g, "_");
  return { fileName, relativePath: "media/" + sha256 + "/" + portableName, sha256, bytes: blob.size };
}

async function readLocal(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new RevisionConflict();
  return readFile(path, "utf8");
}

async function source(projectId: string, compositionId: string) {
  const db = getDb();
  const comp = db.select().from(compositions).where(and(eq(compositions.id, compositionId),
    eq(compositions.projectId, projectId), eq(compositions.status, "done"))).get();
  if (!comp?.scriptId || !comp.outputPath) return;
  const script = db.select().from(scripts).where(and(eq(scripts.id, comp.scriptId), eq(scripts.projectId, projectId))).get();
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!script?.shots?.length || !project || !validId(script.id)) return;
  const mediaPath = resolve(getDataDir(), comp.outputPath);
  const folder = resolve(getOutputDir(), projectId);
  if (dirname(mediaPath) !== folder || !/\.mp4$/i.test(mediaPath) ||
      await realpath(mediaPath) !== join(await realpath(getOutputDir()), projectId, fileNameOf(mediaPath))) throw new RevisionConflict();
  const stat = await lstat(mediaPath);
  if (!stat.isFile() || !stat.size) throw new RevisionConflict();
  let sidecar: { total?: number; boundaries?: number[]; captionSources?: CaptionSource[]; audioTracks?: unknown[] } | undefined;
  try {
    sidecar = JSON.parse(await readLocal(mediaPath + ".timeline.json"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new RevisionConflict();
  }
  const timeline = reviewTimeline(script.shots, sidecar, sidecar?.total ?? (comp.duration || 0) / 1000);
  if (!timeline.items.length || (sidecar?.boundaries && timeline.timing !== "rendered") ||
    new Set(timeline.items.map(i => i.shotId)).size !== timeline.items.length) throw new RevisionConflict();
  const saved = new Map(sidecar?.captionSources?.map(s => [s.shotId, s]));
  // Link the original mix rather than re-synthesizing narration, re-mixing
  // music, or playing the source audio a second time under the edited titles.
  const useMix = Boolean(sidecar?.audioTracks?.length);
  const takes = db.select().from(assets).where(and(eq(assets.projectId, projectId),
    eq(assets.scriptId, script.id), eq(assets.status, "done"))).all();
  const clips: JianyingVideoClipInput[] = [];
  const original: CaptionSlot[] = [];
  const current: CaptionSlot[] = [];
  const mediaVersions = [];
  const dimensions = expectedDimensions(comp.resolution, comp.aspectRatio);
  for (const { shotId, startSec, endSec } of timeline.items) {
    const shot = script.shots.find(s => s.shotId === shotId)!;
    const snapshot = saved.get(shotId);
    if (sidecar?.captionSources && !snapshot) throw new RevisionConflict();
    // Never substitute today's selected take for an earlier render. If the
    // source disappeared, retain the matching slice of that exact composition.
    const take = snapshot?.assetId ? takes.find(a => a.id === snapshot.assetId && a.shotId === shotId) : undefined;
    const assetPath = take?.filePath?.startsWith("/api/files/") && resolveUploadFilePath(take.filePath);
    let path = mediaPath;
    let kind: CaptionSlot["source"] = "composition";
    if (assetPath && /\.(mp4|webm|mov|m4v|mkv|ogv|avi|png|jpe?g|webp)$/i.test(assetPath)) {
      const info = await lstat(assetPath).catch(() => null);
      if (info?.isFile() && info.size && await realpath(assetPath) === join(await realpath(getUploadsDir()), take!.filePath!.slice("/api/files/".length))) {
        path = assetPath;
        kind = /\.(png|jpe?g|webp)$/i.test(path) ? "image" : "video";
        mediaVersions.push([take!.id, info.size, info.mtimeMs]);
      }
    }
    const startMs = Math.round(startSec * 1000), endMs = Math.round(endSec * 1000);
    if (endMs <= startMs) throw new RevisionConflict();
    const text = stripPauseMarks(shot.voiceover || "");
    const price = shot.textOverlay?.style === "price" ? shot.textOverlay.text.trim() : "";
    const slot = { shotId, startMs, endMs, source: kind, text: snapshot?.text ?? text, price: snapshot?.price ?? price };
    original.push(slot);
    current.push({ ...slot, price, text: snapshot?.scriptText === text ? slot.text : text });
    clips.push({ id: "shot-" + shotId, name: "Shot " + shotId, path, kind: kind === "image" ? "photo" : "video",
      durationSec: (endMs - startMs) / 1000, timelineStartSec: startMs / 1000,
      sourceStartSec: kind === "composition" ? startMs / 1000 : snapshot?.sourceStart ?? 0,
      hasAudio: kind !== "image", volume: useMix ? 0 : 1, ...dimensions });
  }
  const legacyKey = hash([projectId, compositionId, script.id, comp.outputPath, stat.size, stat.mtimeMs,
    original, current, mediaVersions, clips]);
  const composition = await portableMedia(mediaPath);
  const sources = new Map([[mediaPath, composition]]);
  const media = [];
  for (const [index, clip] of clips.entries()) {
    const source = sources.get(clip.path) ?? await portableMedia(clip.path);
    sources.set(clip.path, source);
    media.push({ materialId: clip.id, shotId: original[index].shotId, role: original[index].source, ...source });
    clip.path = source.relativePath;
  }
  if (useMix) media.push({ materialId: "original-mix", role: "original-mix", ...composition });
  const sourceMediaSha256 = composition.sha256;
  const sourceKey = hash([legacyKey, sourceMediaSha256, media]);
  return { folder, original, current, sourceKey, legacyKey, media, sourceMediaSha256,
    scriptId: script.id, compositionId, timing: timeline.timing,
    buildDraft: () => buildClipForgeJianyingDraft({
      draftId: compositionId, draftName: "ClipForge " + compositionId, nowMicros: (comp.createdAt?.getTime() ?? 0) * 1000,
      clips, ...dimensions,
      ...(useMix && { voiceovers: [{ id: "original-mix", name: "Original mix", path: composition.relativePath,
        startSec: 0, durationSec: timeline.duration }] }),
      captions: original.map(s => ({ id: "caption-" + s.shotId, text: slotText(s), startSec: s.startMs / 1000, endSec: s.endMs / 1000 })),
    }) };
}

async function readRevision(projectId: string, compositionId: string | undefined, revisionId: string) {
  const dir = join(getOutputDir(), projectId, "captions-" + revisionId);
  if ((await realpath(dir)) !== join(await realpath(getOutputDir()), projectId, "captions-" + revisionId)) throw new RevisionConflict();
  const saved = JSON.parse(await readLocal(join(dir, "caption-state.json"))) as Snapshot;
  if ((compositionId && saved.compositionId !== compositionId) || (saved.revisionId && saved.revisionId !== revisionId)) throw new RevisionConflict();
  return { saved, dir };
}

async function revisionFile(dir: string, saved: Snapshot, name: string) {
  if (!saved.revisionId || !saved.fileDigests || !files.some(file => file === name)) throw new RevisionConflict();
  const input = await readLocal(join(dir, name));
  if (fileHash(input) !== saved.fileDigests[name]) throw new RevisionConflict();
  return input;
}

/** Individual download links must obey the same checks as a ZIP. */
export async function readCaptionArtifact(projectId: string, revisionId: string, name: string) {
  if (!validId(projectId) || !validRevision(revisionId)) throw new RevisionConflict();
  const { saved, dir } = await readRevision(projectId, undefined, revisionId);
  return revisionFile(dir, saved, name);
}

export async function readCaptionRevision(req: NextRequest, projectId: string) {
  const search = new URL(req.url).searchParams;
  const compositionId = search.get("compositionId");
  const revisionId = search.get("revisionId");
  if (!validId(projectId) || !validId(compositionId) || (revisionId != null && !validRevision(revisionId))) {
    return apiError(req, "请选择成片和字幕版本", "Select a composition and caption revision");
  }
  try {
    if (revisionId) {
      const { saved, dir } = await readRevision(projectId, compositionId, revisionId);
      if (search.get("format") === "zip") {
        // Never redistribute legacy absolute-path files. Re-export their edits
        // from a validated source using baseRevisionId instead.
        if (!saved.revisionId || !saved.fileDigests) return apiError(req,
          "旧版草稿含本机路径，请基于该版本重新导出。", "Re-export this legacy revision to remove local paths.", 409);
        const entries = await Promise.all(files.map(async name => ({ name, input: await revisionFile(dir, saved, name) })));
        return new Response(makeZip(entries), { headers: {
          "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="captions-' + revisionId + '.zip"',
          "Cache-Control": "private, no-store, no-transform",
        } });
      }
      return NextResponse.json({ sourceKey: saved.sourceKey, scriptId: saved.scriptId, compositionId,
        slots: saved.slots, original: saved.slots, revisionId });
    }
    const data = await source(projectId, compositionId);
    if (!data) return apiError(req, "找不到对应的成片和脚本", "No matching composition and script", 404);
    return NextResponse.json({ compositionId, scriptId: data.scriptId, timing: data.timing,
      sourceKey: data.sourceKey, original: data.original, slots: data.current }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError(req, "成片或字幕版本不可用，请重新选择", "The composition or caption revision is unavailable", 409);
  }
}

/** Pure copy revision. No composition, FFmpeg, TTS or generation endpoint is involved. */
export async function exportCaptionRevision(req: NextRequest, projectId: string, body: Record<string, unknown>) {
  const { compositionId, baseRevisionId, sourceKey, edits, dryRun } = body;
  if (!validId(projectId) || !validId(compositionId) || (baseRevisionId != null && !validRevision(baseRevisionId)) ||
    !Array.isArray(edits) || (dryRun !== undefined && typeof dryRun !== "boolean") || body.clips || body.outputDir) {
    return apiError(req, "请选择成片并提供字幕修改", "Provide a composition and caption edits");
  }
  try {
    const data = await source(projectId, compositionId);
    if (!data) return apiError(req, "找不到对应的成片和脚本", "No matching composition and script", 404);
    const base = baseRevisionId ? await readRevision(projectId, compositionId, baseRevisionId) : null;
    const expectedKey = base && !base.saved.revisionId ? data.legacyKey : data.sourceKey;
    if ((sourceKey != null && sourceKey !== expectedKey && sourceKey !== data.sourceKey) ||
        (base && base.saved.sourceKey !== expectedKey) ||
        (body.scriptId != null && body.scriptId !== data.scriptId)) throw new RevisionConflict();
    const baseline = base?.saved.slots ?? data.original;
    if (baseline.length !== data.original.length || baseline.some((s, i) => s.shotId !== data.original[i].shotId ||
      s.startMs !== data.original[i].startMs || s.endMs !== data.original[i].endMs || s.source !== data.original[i].source)) throw new RevisionConflict();
    const { slots: requested } = reviseSubtitles(base?.saved.slots ?? data.current, edits as CaptionEdit[]);
    const updates = requested.flatMap((s, i) => s.text === baseline[i].text && s.price === baseline[i].price
      ? [] : [{ shotId: s.shotId, text: s.text, price: s.price }]);
    const { slots, diff } = reviseSubtitles(baseline, updates);
    const receipt = { ...diff, projectId, compositionId, scriptId: data.scriptId, timing: data.timing,
      sourceMediaSha256: data.sourceMediaSha256, baseRevisionId: baseRevisionId ?? null };
    if (dryRun) return NextResponse.json({ dryRun, sourceKey: data.sourceKey, slots, revisionDiff: receipt });
    // Rebuild from checked media and final slots. A previous draft may still
    // contain local paths or point at a different file with the same basename.
    const changed = slots.filter((s, i) => slotText(s) !== slotText(data.original[i]));
    const { draftContent, draftMetaInfo } = reviseJianyingCaptions(data.buildDraft(), changed);
    const { srt, vtt } = revisionSubtitleFiles(slots);
    const revisionId = randomUUID();
    draftContent.id = draftMetaInfo.draft_id = revisionId;
    draftContent.name = draftMetaInfo.draft_name = "ClipForge " + revisionId.slice(0, 12);
    const dir = "captions-" + revisionId;
    const tmp = join(data.folder, "." + dir + ".tmp");
    const revisionDiff = { ...receipt, revisionId };
    const state = { sourceKey: data.sourceKey, scriptId: data.scriptId, compositionId, revisionId, slots };
    await mkdir(tmp);
    try {
      const outputs = {
        "subtitles.srt": srt,
        "subtitles.vtt": vtt,
        "draft_content.json": draftContent, "draft_meta_info.json": draftMetaInfo,
        "revision-diff.json": revisionDiff,
        "relink-manifest.json": {
          schema: "clipforge.relink-manifest.v1", revisionId, compositionId, projectId,
          sourceMediaSha256: data.sourceMediaSha256, mediaIncluded: false, media: data.media,
          instructions: {
            zh: "包内不含素材。按 fileName 找到源文件，逐一核对字节数和 SHA-256。摘要不符请停止。将匹配文件放到草稿旁的 relativePath 位置，在剪映中重链，听校口播并检查画面旧字后重导新 MP4。",
            en: "Media is not included. Find each fileName and verify its bytes and SHA-256. Stop on mismatch. Place matching files at relativePath beside the draft, relink in the editor, check speech and burned-in text, then render a new MP4.",
          },
        },
      };
      const fileDigests: Record<string, string> = {};
      for (const [name, value] of Object.entries(outputs)) {
        const input = typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n";
        fileDigests[name] = fileHash(input);
        await writeFile(join(tmp, name), input, { flag: "wx" });
      }
      await writeFile(join(tmp, "caption-state.json"), JSON.stringify({ ...state, fileDigests } satisfies Snapshot), { flag: "wx" });
      await rename(tmp, join(data.folder, dir));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
    return NextResponse.json({
      success: true, revisionDiff, ...state,
      files: Object.fromEntries(files.map(name => [name, "/api/output/" + projectId + "/" + dir + "/" + name])),
      downloadUrl: "/api/project/" + projectId + "/subtitle?format=zip&compositionId=" + compositionId + "&revisionId=" + revisionId,
    });
  } catch (e) {
    if (e instanceof CaptionEditError) return apiError(req, e.message, e.english);
    if (e instanceof RevisionConflict || (e as NodeJS.ErrnoException).code === "ENOENT") {
      return apiError(req, "版本已变化或素材不可用，请重新打开字幕", "The source changed or is missing. Reload captions.", 409);
    }
    return apiError(req, "字幕包保存失败，请检查磁盘空间。", "Could not save captions. Check available disk space.", 500);
  }
}
