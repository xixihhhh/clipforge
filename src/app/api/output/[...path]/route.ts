import { NextRequest, NextResponse } from "next/server";
import { getDataDir } from "@/lib/paths";
import { apiError } from "@/lib/api-error";
import { parseRangeHeader } from "@/lib/http-range";
import { stat } from "fs/promises";
import { join, normalize, relative, sep } from "path";
import { existsSync } from "fs";
import { fileResponseStream } from "@/lib/file-response-stream";

// File server for composed output (video) — serves finished clips under data/output for playback and download.
// Streams from disk (no whole-file buffering) and supports single-range HTTP Range requests (206),
// so <video> seeking and iOS Safari playback work without re-downloading the entire file.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params;

  const outputRoot = join(getDataDir(), "output");
  // Decode and normalize the path to prevent path traversal via encoded sequences like ..%2f
  const decodedSegments = path.map((seg) => decodeURIComponent(seg));
  const filePath = normalize(join(outputRoot, ...decodedSegments));

  if (filePath !== outputRoot && !filePath.startsWith(outputRoot + sep)) {
    return apiError(req, "非法路径", "Invalid path", 403);
  }

  if (!existsSync(filePath)) {
    return apiError(req, "文件不存在", "File not found", 404);
  }

  const fileStat = await stat(filePath);
  if (!fileStat.isFile()) {
    return apiError(req, "文件不存在", "File not found", 404);
  }
  const size = fileStat.size;

  const ext = filePath.split(".").pop()?.toLowerCase();
  const mimeTypes: Record<string, string> = {
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    // poster thumbnails (<output>.thumb.jpg) ride the same file server as the videos
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    wav: "audio/wav",
    json: "application/json; charset=utf-8",
    srt: "application/x-subrip; charset=utf-8",
    vtt: "text/vtt; charset=utf-8",
  };

  // Optional download: when ?download=1 is present, instruct the browser to download the file
  const download = req.nextUrl.searchParams.get("download");
  const fileName = filePath.split(sep).pop() ?? "video.mp4";

  // Old caption drafts contain machine-local paths. Never serve them through
  // a saved single-file link after ZIP export has been blocked.
  const parts = relative(outputRoot, filePath).split(sep);
  if (/^captions-/i.test(parts[1] ?? "")) {
    if (parts.length !== 3) return apiError(req, "文件不存在", "File not found", 404);
    const { readCaptionArtifact } = await import("@/lib/subtitle-revision");
    const input = await readCaptionArtifact(parts[0], parts[1].slice("captions-".length), fileName).catch(() => null);
    if (input === null) return apiError(req, "请重新导出字幕包后下载。", "Re-export the caption revision to download this file.", 409);
    return new Response(input, { headers: {
      "Content-Type": mimeTypes[ext || ""] || "application/octet-stream",
      "Cache-Control": "private, no-store, no-transform", "Content-Encoding": "identity",
      ...(download ? { "Content-Disposition": 'attachment; filename="' + fileName + '"' } : {}),
    } });
  }

  const baseHeaders: Record<string, string> = {
    "Content-Type": mimeTypes[ext || ""] || "application/octet-stream",
    // no-transform + identity prevent Next.js 16.4+ Route Handler compression from re-encoding
    // byte-range streams (which would invalidate Content-Length / Content-Range and break video scrubbing).
    "Cache-Control": "public, max-age=3600, no-transform",
    "Content-Encoding": "identity",
    "Accept-Ranges": "bytes",
    ...(download ? { "Content-Disposition": `attachment; filename="${fileName}"` } : {}),
  };

  const range = parseRangeHeader(req.headers.get("range"), size);

  if (range === "unsatisfiable") {
    return new NextResponse(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${size}`,
        "Accept-Ranges": "bytes",
      },
    });
  }

  if (range) {
    // Partial content: stream only the requested byte window
    const stream = fileResponseStream(filePath, range);
    return new NextResponse(stream, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
        "Content-Length": String(range.end - range.start + 1),
      },
    });
  }

  // Full content: still stream from disk instead of buffering the whole file in memory
  const stream = fileResponseStream(filePath);
  return new NextResponse(stream, {
    headers: {
      ...baseHeaders,
      "Content-Length": String(size),
    },
  });
}
