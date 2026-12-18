import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { existsSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { getDb } from "@/lib/db";
import { compositions, projects, type Shot } from "@/lib/db/schema";
import { fileNameOf, getDataDir } from "@/lib/paths";
import { scriptForProject } from "@/lib/shot-ownership";
import { checkPublishReadiness } from "@/lib/publish-readiness";
import { checkAiCommerceCompliance } from "@/lib/ai-commerce-compliance";
import { runQc, expectedDimensions } from "@/lib/video-composer/qc";
import {
  renderOfflineReviewHtml,
  sanitizeReviewMediaUrl,
  type ReviewBadge,
  type ReviewShotItem,
} from "@/lib/review-page";
import { apiError, errText } from "@/lib/api-error";

export const runtime = "nodejs";

const SAFE_ID = /^[a-zA-Z0-9\-]+$/;

async function buildProjectReviewPayload(opts: {
  projectId: string;
  compositionId?: string;
  platform?: string;
  videoSrcOverride?: string;
  includeQc?: boolean;
}) {
  const db = getDb();
  const [proj] = await db.select().from(projects).where(eq(projects.id, opts.projectId)).limit(1);
  if (!proj) return null;

  const [comp] = await db
    .select()
    .from(compositions)
    .where(
      opts.compositionId
        ? and(eq(compositions.projectId, opts.projectId), eq(compositions.id, opts.compositionId))
        : and(eq(compositions.projectId, opts.projectId), eq(compositions.status, "done")),
    )
    .orderBy(desc(compositions.createdAt))
    .limit(1);

  const script = scriptForProject(opts.projectId, comp?.scriptId);
  const rawShots = script && Array.isArray(script.shots) ? (script.shots as Shot[]) : [];

  let cursor = 0;
  const reviewShots: ReviewShotItem[] = rawShots.map((shot, idx) => {
    const dur = Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 3;
    const startSec = Number(cursor.toFixed(3));
    const endSec = Number((cursor + dur).toFixed(3));
    cursor = endSec;
    return {
      shotId: typeof shot.shotId === "number" && shot.shotId > 0 ? shot.shotId : idx + 1,
      startSec,
      endSec,
      role: shot.type,
      description: shot.description || `Shot ${idx + 1}`,
      ...(shot.voiceover?.trim() ? { voiceover: shot.voiceover.trim() } : {}),
    };
  });

  const badges: ReviewBadge[] = [];

  // 1) GB 45438-2025 explicit AIGC label badge
  if (comp?.status === "done") {
    badges.push({
      id: "aigc-label",
      label: comp.aigcBadge === true ? "GB 45438 AIGC: ON" : comp.aigcBadge === false ? "GB 45438 AIGC: OFF" : "GB 45438 AIGC: Unset",
      status: comp.aigcBadge === true ? "pass" : comp.aigcBadge === false ? "warn" : "info",
      detail:
        comp.aigcBadge === true
          ? "Visible AI-generated label burned in alongside implicit file metadata."
          : "Confirm explicit AIGC labeling before publishing to Chinese platforms.",
    });
  }

  // 2) Script publish-readiness & ad-law checks
  if (rawShots.length > 0) {
    const totalDur = script?.totalDuration ?? cursor;
    const productName = proj.contentType === "product" ? (proj.productName ?? undefined) : undefined;
    const aigcLabel = comp?.status === "done" && typeof comp.aigcBadge === "boolean" ? comp.aigcBadge : undefined;
    const readiness = checkPublishReadiness(rawShots, totalDur, { productName, aigcLabel, locale: "en" });
    badges.push({
      id: "readiness",
      label:
        readiness.overall === "ready"
          ? "Ad-Law & Readiness: PASS"
          : readiness.overall === "risky"
            ? `Readiness: ${readiness.warn} WARN`
            : `Readiness: ${readiness.fail} FAIL`,
      status: readiness.overall === "ready" ? "pass" : readiness.overall === "risky" ? "warn" : "fail",
      detail: readiness.items
        .filter((item) => item.status !== "pass")
        .map((item) => item.message)
        .join(" | ") || "All script readiness & ad-law checks passed.",
    });

    const scriptCast = Array.isArray(script?.characters) ? script.characters : [];
    const hasAiPerson = rawShots.some((s) => !!s.characterId) || scriptCast.length > 0 || !!proj.characterId;
    const aiWarnings = checkAiCommerceCompliance({
      styleType: script?.styleType,
      hasAiPerson,
      productText: [proj.productName, proj.productCategory].filter(Boolean).join(" "),
      dialogueText: rawShots.map((s) => s.voiceover || "").join(" \n "),
    });
    badges.push({
      id: "ai-policy",
      label: aiWarnings.length === 0 ? "AI Policy: PASS" : `AI Policy: ${aiWarnings.length} WARN`,
      status: aiWarnings.length === 0 ? "pass" : "warn",
      detail:
        aiWarnings.length === 0
          ? "No Douyin AI-commerce policy flags."
          : aiWarnings.map((w) => w.message.en).join(" | "),
    });
  }

  // 3) Optional FFmpeg video QC probe when explicitly requested
  if (opts.includeQc && comp?.outputPath && comp.status === "done") {
    const videoAbs = existsSync(comp.outputPath) ? comp.outputPath : join(getDataDir(), comp.outputPath);
    if (existsSync(videoAbs)) {
      const dims = expectedDimensions(comp.resolution, comp.aspectRatio);
      const qc = await runQc(videoAbs, {
        durationSec: comp.duration ? comp.duration / 1000 : undefined,
        ...(dims ?? {}),
      });
      badges.push({
        id: "video-qc",
        label: qc.status === "ok" ? "Video QC: PASS" : qc.status === "warn" ? "Video QC: WARN" : "Video QC: FAIL",
        status: qc.status === "ok" ? "pass" : qc.status === "warn" ? "warn" : "fail",
        detail:
          qc.checks
            .filter((c) => c.level !== "ok")
            .map((c) => c.message.en)
            .join(" | ") || "Streams, loudness, silence, and black-frame checks passed.",
      });
    }
  }

  const fileName = comp?.outputPath ? fileNameOf(comp.outputPath) : null;
  const defaultVideoSrc = fileName ? `/api/output/${opts.projectId}/${fileName}` : "";
  const safeOverride = sanitizeReviewMediaUrl(opts.videoSrcOverride);
  const videoSrc = safeOverride || defaultVideoSrc;
  const durationSec = comp?.duration ? Number((comp.duration / 1000).toFixed(2)) : Number(cursor.toFixed(2));
  const platform = (opts.platform || "douyin").trim().toLowerCase();

  const html = renderOfflineReviewHtml({
    projectId: opts.projectId,
    projectName: proj.name || proj.productName || opts.projectId,
    compositionId: comp?.id ?? null,
    videoSrc,
    defaultPlatform: platform,
    aspectRatio: comp?.aspectRatio || "9:16",
    resolution: comp?.resolution || "1080p",
    durationSec,
    aigcBadge: comp?.aigcBadge ?? null,
    badges,
    shots: reviewShots,
  });

  return {
    projectId: opts.projectId,
    compositionId: comp?.id ?? null,
    platform,
    videoSrc,
    shotCount: reviewShots.length,
    badges,
    html,
  };
}

/**
 * GET /api/project/[id]/review-html — serve the interactive offline phone-frame review page
 * directly as `text/html; charset=utf-8` (or JSON when `?format=json`).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id || !SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID");

  const search = req.nextUrl.searchParams;
  const compositionIdRaw = search.get("compositionId") || undefined;
  const compositionId = compositionIdRaw && SAFE_ID.test(compositionIdRaw) ? compositionIdRaw : undefined;
  const platform = search.get("platform") || "douyin";
  const videoSrcOverride = search.get("videoSrc") || undefined;
  const includeQc = search.get("qc") === "1" || search.get("qc") === "true";

  try {
    const built = await buildProjectReviewPayload({
      projectId: id,
      compositionId,
      platform,
      videoSrcOverride,
      includeQc,
    });
    if (!built) return apiError(req, "项目不存在", "Project not found", 404);

    if (search.get("format") === "json") {
      return NextResponse.json({
        ok: true,
        projectId: built.projectId,
        compositionId: built.compositionId,
        platform: built.platform,
        videoSrc: built.videoSrc,
        shotCount: built.shotCount,
        badges: built.badges,
        reviewUrl: `/api/project/${id}/review-html?platform=${encodeURIComponent(built.platform)}${built.compositionId ? `&compositionId=${encodeURIComponent(built.compositionId)}` : ""}`,
        sizeBytes: Buffer.byteLength(built.html, "utf8"),
        html: built.html,
      });
    }

    const headers: Record<string, string> = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    };
    if (search.get("download") === "1") {
      headers["Content-Disposition"] = `attachment; filename="review-${id}.html"`;
    }
    return new NextResponse(built.html, { status: 200, headers });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : errText(req, "审片页生成失败", "Failed to build review page") },
      { status: 500 },
    );
  }
}

/**
 * POST /api/project/[id]/review-html — generate and optionally persist an offline `review.html`
 * artifact for CLI / MCP callers.
 * body: { compositionId?, platform?, videoSrc?, save?: boolean (default true), includeHtml?: boolean (default true), includeQc?: boolean }
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id || !SAFE_ID.test(id)) return apiError(req, "无效的项目ID", "Invalid project ID");

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    /* allow empty body */
  }

  const compositionId =
    typeof body.compositionId === "string" && SAFE_ID.test(body.compositionId) ? body.compositionId : undefined;
  const platform = typeof body.platform === "string" && body.platform.trim() ? body.platform.trim() : "douyin";
  const videoSrcOverride = typeof body.videoSrc === "string" ? body.videoSrc : undefined;
  const shouldSave = body.save !== false;
  const includeHtml = body.includeHtml !== false;
  const includeQc = body.includeQc === true;

  try {
    const built = await buildProjectReviewPayload({
      projectId: id,
      compositionId,
      platform,
      videoSrcOverride,
      includeQc,
    });
    if (!built) return apiError(req, "项目不存在", "Project not found", 404);

    let savedPath: string | null = null;
    if (shouldSave) {
      const dir = join(getDataDir(), "uploads", id);
      await mkdir(dir, { recursive: true });
      const fileName = `review-${Date.now()}.html`;
      savedPath = join(dir, fileName);
      await writeFile(savedPath, built.html, "utf8");
    }

    const query = new URLSearchParams({ platform: built.platform });
    if (built.compositionId) query.set("compositionId", built.compositionId);
    const reviewUrl = `/api/project/${id}/review-html?${query.toString()}`;

    return NextResponse.json({
      ok: true,
      projectId: built.projectId,
      compositionId: built.compositionId,
      platform: built.platform,
      videoSrc: built.videoSrc,
      reviewUrl,
      ...(savedPath ? { filePath: savedPath } : {}),
      shotCount: built.shotCount,
      badges: built.badges,
      sizeBytes: Buffer.byteLength(built.html, "utf8"),
      ...(includeHtml ? { html: built.html } : {}),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : errText(req, "审片页导出失败", "Failed to export review page") },
      { status: 500 },
    );
  }
}
