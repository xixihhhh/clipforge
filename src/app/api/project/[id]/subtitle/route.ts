import { NextRequest, NextResponse } from "next/server";
import { and, eq, desc } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { scripts as scriptsTable } from "@/lib/db/schema";
import { shotsToSrt, shotsToVtt } from "@/lib/subtitle-export";
import { apiError } from "@/lib/api-error";
import { exportCaptionRevision, readCaptionRevision } from "@/lib/subtitle-revision";

const SAFE_ID = /^[a-zA-Z0-9\-]+$/;

/**
 * GET /api/project/[id]/subtitle?format=srt|vtt —— export the latest script's subtitles (SRT / WebVTT, direct browser download).
 * Timestamps are accumulated from the planned shot durations in the script, for use in re-editing, platform-native captions, accessibility, or proofreading (the final video still has burnt-in subtitles).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id || !SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID");

  const search = new URL(req.url).searchParams;
  if (search.get("format") === "revision" || search.get("format") === "zip") return readCaptionRevision(req, id);
  const format = search.get("format") === "vtt" ? "vtt" : "srt";
  const scriptId = search.get("scriptId");

  const db = getDb();
  const [script] = await db
    .select({ shots: scriptsTable.shots })
    .from(scriptsTable)
    .where(and(eq(scriptsTable.projectId, id), scriptId ? eq(scriptsTable.id, scriptId) : undefined))
    .orderBy(desc(scriptsTable.selected), desc(scriptsTable.version))
    .limit(1);

  if (!script) return apiError(req, "该项目还没有脚本，先生成脚本再导出字幕", "This project has no script yet; generate a script before exporting subtitles", 404);
  const shots = Array.isArray(script.shots) ? script.shots : [];
  if (!shots.some((s) => (s?.voiceover ?? "").trim())) {
    return apiError(req, "脚本没有可导出的旁白文案", "The script has no voiceover text to export", 422);
  }

  const text = format === "vtt" ? shotsToVtt(shots) : shotsToSrt(shots);
  const mime = format === "vtt" ? "text/vtt; charset=utf-8" : "application/x-subrip; charset=utf-8";
  return new NextResponse(text, {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `attachment; filename="subtitle-${id}.${format}"`,
    },
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return apiError(req, "请检查字幕修改内容", "Check your caption edits");
  return exportCaptionRevision(req, id, body);
}
