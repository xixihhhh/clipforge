import { createHash, randomUUID } from "node:crypto";
import { constants, existsSync, openAsBlob } from "node:fs";
import { copyFile, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { makeZip } from "client-zip";
import { and, desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { apiError, errText } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { assets, compositions, projects, scripts, videoClips } from "@/lib/db/schema";
import {
  buildNleBundle,
  hasLeakedHostPath,
  sanitizePortableFileName,
  type NleAudioClipInput,
  type NleCaptionInput,
  type NleExportFormat,
  type NleExportFormatRequest,
  type NleMarkerInput,
  type NleVideoClipInput,
} from "@/lib/nle-export";
import { fileNameOf, getDataDir, getOutputDir, getUploadsDir } from "@/lib/paths";
import { getPlatformSpec } from "@/lib/platform-specs";
import { resolveUploadFilePath } from "@/lib/remote-image";
import { hashMedia } from "@/lib/review-delivery";

export const runtime = "nodejs";

const SAFE_ID = /^[a-zA-Z0-9-]+$/;
const SAFE_UUID = /^[a-f0-9-]{36}$/;
const PORTABLE_MEDIA_LIMIT = 128 * 1024 * 1024;
const VERIFIER_FILE = "relink-verify.mjs";

const ALL_FORMATS: NleExportFormat[] = ["otio", "fcpxml", "xmeml"];

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function parseFormat(raw: unknown): NleExportFormatRequest {
  if (raw === "otio" || raw === "fcpxml" || raw === "xmeml" || raw === "all") return raw;
  return "all";
}

function resolveSafeProjectOutputDir(projectId: string, rawOutputDir: string): string | null {
  if (!rawOutputDir || rawOutputDir.includes("\0")) return null;
  const projectRoot = resolve(getOutputDir(), projectId);
  const candidate = isAbsolute(rawOutputDir) ? resolve(rawOutputDir) : resolve(projectRoot, rawOutputDir);
  const rel = relative(projectRoot, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) return null;
  return candidate;
}

/** Resolve a DB media path strictly inside `data/uploads` or `data/output/<projectId>` (never arbitrary host files). */
async function resolveProjectLocalMedia(projectId: string, rawPath?: string | null): Promise<string | null> {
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
  const candidate = rawPath.startsWith("/api/output/")
    ? resolve(getOutputDir(), rawPath.slice("/api/output/".length))
    : existsSync(rawPath)
      ? resolve(rawPath)
      : resolve(getDataDir(), rawPath);
  const relToOut = relative(projectOut, candidate);
  const relToData = relative(resolve(getDataDir()), candidate);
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

interface PortableMediaEntry {
  materialId: string;
  role: "video" | "image" | "dialogue" | "music" | "sfx";
  fileName: string;
  relativePath: string;
  sha256: string;
  bytes: number;
}

async function inspectDiskMedia(diskPath: string): Promise<{ fileName: string; relativePath: string; sha256: string; bytes: number }> {
  const blob = await openAsBlob(diskPath);
  if (!blob.size) throw new Error("Empty media file");
  const sha256 = await hashMedia(blob);
  const fileName = sanitizePortableFileName(fileNameOf(diskPath), "media.mp4");
  return {
    fileName,
    relativePath: `media/${sha256}/${fileName}`,
    sha256,
    bytes: blob.size,
  };
}

/**
 * GET /api/project/[id]/export-nle?packageId=<uuid>&format=zip
 * Downloads a verified portable NLE relink package ZIP created by POST.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID", 400);
  const packageId = req.nextUrl.searchParams.get("packageId") ?? "";
  if (!SAFE_UUID.test(packageId)) return apiError(req, "无效的工程包ID", "Invalid package ID", 400);

  const dirName = `nle-${packageId}`;
  const dir = join(getOutputDir(), id, dirName);
  try {
    const realDir = await realpath(dir);
    const expectedDir = join(await realpath(getOutputDir()), id, dirName);
    if (realDir !== expectedDir) return apiError(req, "路径校验失败", "Invalid package path", 400);

    const manifestRaw = await readFile(join(realDir, "relink-manifest.json"), "utf8");
    const manifest = JSON.parse(manifestRaw) as {
      schema?: string;
      packageId?: string;
      portable?: boolean;
      mediaIncluded?: boolean;
      files?: string[];
      media?: PortableMediaEntry[];
      checksums?: Record<string, string>;
    };
    if (manifest.schema !== "clipforge.nle-relink-manifest.v1" || manifest.packageId !== packageId) {
      return apiError(req, "工程包清单损坏或版本不匹配", "Corrupt or mismatched NLE relink manifest", 409);
    }

    const docNames = [
      ...new Set([
        ...(Array.isArray(manifest.files) ? manifest.files : []),
        ...(manifest.portable ? [VERIFIER_FILE] : []),
      ]),
    ];
    const entries: Array<{ name: string; input: string | Blob }> = [];
    for (const name of docNames) {
      if (name.includes("/") || name.includes("\\") || name.includes("..")) {
        return apiError(req, "工程包文件名非法", "Unsafe document name in package", 409);
      }
      const content = await readFile(join(realDir, name), "utf8");
      if (sha256Text(content) !== manifest.checksums?.[name]) {
        return apiError(req, "工程包校验失败，文件可能被篡改", "Package checksum mismatch", 409);
      }
      entries.push({ name, input: content });
    }
    entries.push({ name: "relink-manifest.json", input: manifestRaw });

    if (manifest.portable && manifest.mediaIncluded && Array.isArray(manifest.media)) {
      const seen = new Set<string>();
      let total = 0;
      for (const item of manifest.media) {
        if (seen.has(item.relativePath)) continue;
        seen.add(item.relativePath);
        if (!/^media\/[a-f0-9]{64}\/[^/\\]+$/.test(item.relativePath)) {
          return apiError(req, "素材相对路径无效", "Invalid relative media path", 409);
        }
        const full = join(realDir, item.relativePath);
        if ((await realpath(full)) !== join(realDir, item.relativePath)) {
          return apiError(req, "素材路径不安全", "Unsafe media path", 409);
        }
        const blob = await openAsBlob(full);
        total += blob.size;
        if (total > PORTABLE_MEDIA_LIMIT || blob.size !== item.bytes || (await hashMedia(blob)) !== item.sha256) {
          return apiError(req, "附带素材校验失败", "Bundled media verification failed", 409);
        }
        entries.push({ name: item.relativePath, input: blob });
      }
    }

    return new Response(makeZip(entries), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="clipforge-nle-${packageId.slice(0, 8)}.zip"`,
        "Cache-Control": "private, no-store, no-transform",
      },
    });
  } catch {
    return apiError(req, "找不到对应的 NLE 工程包", "NLE export package not found", 404);
  }
}

/**
 * POST /api/project/[id]/export-nle
 * Export a ClipForge project (or inline storyboard timeline) into OTIO 0.18 (`.otio`),
 * Final Cut Pro XML 1.10 (`.fcpxml`), and Premiere/FCP7 xmeml v4 (`.xml`), with optional
 * portable relative-path relink packaging compatible with `relink-verify.mjs`.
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
      /* allow empty POST body to export directly from SQLite project state */
    }

    const formatReq = parseFormat(body.format);
    const formats: NleExportFormat[] = formatReq === "all" ? ALL_FORMATS : [formatReq];
    const portable = body.portable !== false;
    const includeMedia = body.includeMedia === true;
    if (includeMedia && !portable) {
      return apiError(req, "附带素材需开启 portable 模式", "includeMedia requires portable: true", 400);
    }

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

    let projectName =
      typeof body.projectName === "string" && body.projectName.trim() ? body.projectName.trim() : "";
    let clips: NleVideoClipInput[] = Array.isArray(body.clips) ? (body.clips as NleVideoClipInput[]) : [];
    const audioClips: NleAudioClipInput[] = Array.isArray(body.audioClips)
      ? (body.audioClips as NleAudioClipInput[])
      : [];
    let captions: NleCaptionInput[] = Array.isArray(body.captions) ? (body.captions as NleCaptionInput[]) : [];
    const markers: NleMarkerInput[] = Array.isArray(body.markers) ? (body.markers as NleMarkerInput[]) : [];

    let compositionId: string | null = null;
    const diskFilesByRelPath = new Map<string, string>();
    const mediaManifestEntries: PortableMediaEntry[] = [];
    const mediaByDisk = new Map<string, { fileName: string; relativePath: string; sha256: string; bytes: number }>();

    const registerLocalFile = async (
      diskPath: string,
      materialId: string,
      role: PortableMediaEntry["role"],
    ) => {
      let info = mediaByDisk.get(diskPath);
      if (!info) {
        info = await inspectDiskMedia(diskPath);
        mediaByDisk.set(diskPath, info);
      }
      diskFilesByRelPath.set(info.relativePath, diskPath);
      mediaManifestEntries.push({ materialId, role, ...info });
      return info;
    };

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
      if (!projectName) projectName = project.name || `ClipForge ${id}`;

      const [script] = await db
        .select()
        .from(scripts)
        .where(eq(scripts.projectId, id))
        .orderBy(desc(scripts.selected), desc(scripts.version))
        .limit(1);

      const requestedCompId =
        typeof body.compositionId === "string" && SAFE_ID.test(body.compositionId) ? body.compositionId : undefined;
      const [latestComp] = await db
        .select()
        .from(compositions)
        .where(
          requestedCompId
            ? and(eq(compositions.projectId, id), eq(compositions.id, requestedCompId))
            : and(eq(compositions.projectId, id), eq(compositions.status, "done")),
        )
        .orderBy(desc(compositions.createdAt))
        .limit(1);
      compositionId = latestComp?.id ?? null;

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
        const derivedClips: NleVideoClipInput[] = [];
        const derivedCaptions: NleCaptionInput[] = [];
        for (const shot of shots) {
          const dur = Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 3;
          const rawPath = clipPathByShot.get(shot.shotId) || latestComp?.outputPath || `shot-${shot.shotId}.mp4`;
          const isImage = /\.(png|jpe?g|webp)$/i.test(rawPath);
          const diskPath = await resolveProjectLocalMedia(id, rawPath);
          const materialId = `shot-${shot.shotId}`;
          const probed = diskPath ? await registerLocalFile(diskPath, materialId, isImage ? "image" : "video") : null;

          derivedClips.push({
            id: materialId,
            shotId: shot.shotId,
            name: `Shot ${shot.shotId}`,
            path: rawPath,
            ...(probed ? { relativePath: probed.relativePath, fileName: probed.fileName, sha256: probed.sha256, bytes: probed.bytes } : {}),
            kind: isImage ? "image" : "video",
            durationSec: dur,
            sourceStartSec: shot.referenceCut?.start ?? 0,
            timelineStartSec: cursor,
            hasAudio: !isImage,
            voiceover: shot.voiceover?.trim() || undefined,
          });
          if (shot.voiceover?.trim()) {
            derivedCaptions.push({
              id: `caption-${shot.shotId}`,
              text: shot.voiceover.trim(),
              startSec: cursor,
              endSec: cursor + dur,
            });
          }
          if (markers.length < 200) {
            markers.push({ timeSec: cursor, name: `Shot ${shot.shotId} · ${shot.type}`, color: "YELLOW" });
          }
          cursor += dur;
        }
        clips = derivedClips;
        if (captions.length === 0) captions = derivedCaptions;
      } else if (latestComp?.outputPath) {
        const durSec = latestComp.duration && latestComp.duration > 0 ? latestComp.duration / 1000 : 15;
        const diskPath = await resolveProjectLocalMedia(id, latestComp.outputPath);
        const probed = diskPath ? await registerLocalFile(diskPath, "comp-main", "video") : null;
        clips = [
          {
            id: "comp-main",
            name: projectName,
            path: latestComp.outputPath,
            ...(probed ? { relativePath: probed.relativePath, fileName: probed.fileName, sha256: probed.sha256, bytes: probed.bytes } : {}),
            durationSec: durSec,
            hasAudio: true,
          },
        ];
      }

      if (audioClips.length === 0 && latestComp?.bgmPath) {
        const bgmDisk = await resolveProjectLocalMedia(id, latestComp.bgmPath);
        const probed = bgmDisk ? await registerLocalFile(bgmDisk, "bgm-1", "music") : null;
        const totalDur = clips.reduce((sum, c) => sum + (c.durationSec > 0 ? c.durationSec : 3), 0);
        audioClips.push({
          id: "bgm-1",
          name: "BGM",
          role: "music",
          path: latestComp.bgmPath,
          ...(probed ? { relativePath: probed.relativePath, fileName: probed.fileName, sha256: probed.sha256, bytes: probed.bytes } : {}),
          startSec: 0,
          durationSec: Math.max(1, totalDur),
          volumeDb: -14,
        });
      }
    }

    if (clips.length === 0) {
      return apiError(
        req,
        "没有可导出的时间线片段，请先生成脚本/素材或在请求中传入 clips",
        "No timeline clips available to export; generate shots/assets first or pass inline clips",
        400,
      );
    }

    const bundle = buildNleBundle({
      projectId: id,
      projectName: projectName || `clipforge-${id}`,
      fps,
      width,
      height,
      aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : platformSpec?.ratio,
      portable,
      clips,
      audioClips,
      captions,
      markers,
    });

    if (portable) {
      for (const fmt of formats) {
        if (hasLeakedHostPath(bundle.documents[fmt].content)) {
          return apiError(req, "便携导出安全检查失败：检测到本机绝对路径", "Portable export safety check failed: host path detected", 500);
        }
      }
    }

    const shouldPersist = body.persist !== false && (portable || body.outputDir !== undefined || body.download === "zip");
    const packageId = randomUUID();
    const selectedDocs = Object.fromEntries(formats.map((f) => [f, bundle.documents[f]])) as Partial<
      typeof bundle.documents
    >;

    if (!shouldPersist) {
      return NextResponse.json({
        success: true,
        projectId: id,
        compositionId,
        portable,
        formats,
        summary: {
          projectName: bundle.timeline.projectName,
          fps: bundle.timeline.timebase.rate,
          timebase: bundle.timeline.timebase.timebase,
          ntsc: bundle.timeline.timebase.ntsc,
          width: bundle.timeline.width,
          height: bundle.timeline.height,
          totalFrames: bundle.timeline.totalFrames,
          durationSec: bundle.timeline.durationSec,
          clipsCount: bundle.timeline.clips.length,
          audioClipsCount: bundle.timeline.audioClips.length,
          captionsCount: bundle.timeline.captions.length,
        },
        documents: selectedDocs,
      });
    }

    const requestedDir =
      typeof body.outputDir === "string" && body.outputDir.trim()
        ? body.outputDir.trim()
        : `nle-${packageId}`;
    const targetDir = resolveSafeProjectOutputDir(id, requestedDir);
    if (!targetDir) {
      return apiError(req, "outputDir 必须位于当前项目输出目录内", "outputDir must resolve within project output root", 400);
    }

    const totalMediaBytes = [...new Map(mediaManifestEntries.map((m) => [m.relativePath, m.bytes])).values()].reduce(
      (a, b) => a + b,
      0,
    );
    if (includeMedia && totalMediaBytes > PORTABLE_MEDIA_LIMIT) {
      return apiError(
        req,
        "附带素材超过 128 MiB 上限，请取消附带素材后单独传送原文件",
        "Bundled media exceeds 128 MiB limit; export without includeMedia and share source files separately",
        413,
      );
    }

    const tmpDir = `${targetDir}.tmp-${randomUUID().slice(0, 8)}`;
    await mkdir(tmpDir, { recursive: true });

    const fileDigests: Record<string, string> = {};
    const exportedFiles: string[] = [];
    const zipEntries: Array<{ name: string; input: string | Blob }> = [];

    try {
      const writeDoc = async (name: string, content: string) => {
        fileDigests[name] = sha256Text(content);
        await writeFile(join(tmpDir, name), content, { flag: "wx", encoding: "utf8" });
        zipEntries.push({ name, input: content });
      };

      for (const fmt of formats) {
        const doc = bundle.documents[fmt];
        await writeDoc(doc.fileName, doc.content);
        exportedFiles.push(doc.fileName);
      }
      await writeDoc("subtitles.srt", bundle.subtitles.srt);
      exportedFiles.push("subtitles.srt");
      await writeDoc("subtitles.vtt", bundle.subtitles.vtt);
      exportedFiles.push("subtitles.vtt");

      if (portable) {
        const verifierSource = await readFile(join(process.cwd(), "mcp", VERIFIER_FILE), "utf8");
        await writeDoc(VERIFIER_FILE, verifierSource);
      }

      if (includeMedia) {
        for (const [relPath, diskPath] of diskFilesByRelPath) {
          const dest = join(tmpDir, relPath);
          await mkdir(dirname(dest), { recursive: true });
          await copyFile(diskPath, dest, constants.COPYFILE_EXCL);
          const blob = await openAsBlob(dest);
          zipEntries.push({ name: relPath, input: blob });
        }
      }

      const relinkManifest = {
        schema: "clipforge.nle-relink-manifest.v1",
        packageId,
        projectId: id,
        compositionId,
        exportedAt: bundle.timeline.exportedAt,
        formats,
        fps: bundle.timeline.timebase.rate,
        totalFrames: bundle.timeline.totalFrames,
        durationSec: bundle.timeline.durationSec,
        portable,
        mediaIncluded: includeMedia,
        files: exportedFiles,
        media: mediaManifestEntries,
        checksums: { ...fileDigests },
        ...(portable
          ? {
              verifyCommand: `node ${VERIFIER_FILE}${includeMedia || mediaManifestEntries.length === 0 ? "" : " --media-dir <directory>"}`,
            }
          : {}),
      };
      const manifestText = JSON.stringify(relinkManifest, null, 2) + "\n";
      await writeFile(join(tmpDir, "relink-manifest.json"), manifestText, { flag: "wx", encoding: "utf8" });
      zipEntries.push({ name: "relink-manifest.json", input: manifestText });

      await mkdir(dirname(targetDir), { recursive: true });
      await rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
      await rename(tmpDir, targetDir);

      if (body.download === "zip") {
        return new Response(makeZip(zipEntries), {
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${bundle.timeline.stem}-nle.zip"`,
            "Cache-Control": "private, no-store, no-transform",
          },
        });
      }

      const relOutputSubdir = relative(resolve(getOutputDir(), id), targetDir).replaceAll("\\", "/");
      const fileUrls = Object.fromEntries(
        [...exportedFiles, "relink-manifest.json", ...(portable ? [VERIFIER_FILE] : [])].map((name) => [
          name,
          `/api/output/${id}/${relOutputSubdir}/${name}`,
        ]),
      );

      return NextResponse.json({
        success: true,
        projectId: id,
        compositionId,
        packageId,
        portable,
        mediaIncluded: includeMedia,
        formats,
        outDir: targetDir,
        downloadZipUrl:
          relOutputSubdir === `nle-${packageId}`
            ? `/api/project/${id}/export-nle?packageId=${packageId}&format=zip`
            : undefined,
        verifyCommand: relinkManifest.verifyCommand,
        files: fileUrls,
        relinkManifest,
        summary: {
          projectName: bundle.timeline.projectName,
          fps: bundle.timeline.timebase.rate,
          timebase: bundle.timeline.timebase.timebase,
          ntsc: bundle.timeline.timebase.ntsc,
          width: bundle.timeline.width,
          height: bundle.timeline.height,
          totalFrames: bundle.timeline.totalFrames,
          durationSec: bundle.timeline.durationSec,
          clipsCount: bundle.timeline.clips.length,
          audioClipsCount: bundle.timeline.audioClips.length,
          captionsCount: bundle.timeline.captions.length,
        },
        documents: selectedDocs,
      });
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  } catch (error) {
    console.error("导出 NLE 工程失败:", error);
    return NextResponse.json(
      { error: errText(req, "导出 NLE 工程失败，请检查时间线参数后重试", "Failed to export NLE package") },
      { status: 500 },
    );
  }
}
