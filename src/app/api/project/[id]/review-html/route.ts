import { NextRequest, NextResponse } from "next/server";
import { makeZip } from "client-zip";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { Writable } from "node:stream";
import { join } from "node:path";
import { fileNameOf, getDataDir } from "@/lib/paths";
import { loadReview, reviewMetadata, SAFE_REVIEW_ID, targetsCaptionRevision } from "@/lib/review-delivery";
import { checkPublishReadiness } from "@/lib/publish-readiness";
import { checkAiCommerceCompliance } from "@/lib/ai-commerce-compliance";
import { runQc, expectedDimensions } from "@/lib/video-composer/qc";
import { renderOfflineReviewHtml, sanitizeReviewMediaUrl, type ReviewBadge } from "@/lib/review-page";
import { apiError } from "@/lib/api-error";

export const runtime = "nodejs";

async function buildProjectReviewPayload(opts: {
  projectId: string;
  compositionId?: string;
  platform?: string;
  videoSrcOverride?: string;
  includeQc?: boolean;
  portable: boolean;
}) {
  const review = await loadReview(opts.projectId, opts.compositionId);
  if (!review) return null;
  const { proj, comp, script, rawShots, media, timeline, identity } = review;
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
    const totalDur = script?.totalDuration ?? timeline.duration;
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
  if (opts.includeQc && comp && media) {
    const dims = expectedDimensions(comp.resolution, comp.aspectRatio);
    const qc = await runQc(media.path, {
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

  const fileName = fileNameOf(comp?.outputPath);
  const override = sanitizeReviewMediaUrl(opts.videoSrcOverride);
  const videoSrc = opts.portable ? "./final.mp4" : override ||
    (fileName ? `/api/output/${opts.projectId}/${encodeURIComponent(fileName)}` : "");
  const platform = ["douyin", "tiktok", "xiaohongshu", "reels", "shorts", "off"].includes(opts.platform ?? "")
    ? opts.platform! : "douyin";
  const meta = reviewMetadata(review);
  const html = renderOfflineReviewHtml({
    projectId: opts.projectId,
    projectName: opts.portable ? "ClipForge Review" : proj.name,
    compositionId: comp?.id,
    identity: override && !opts.portable ? undefined : identity,
    videoSrc,
    defaultPlatform: platform,
    aspectRatio: comp?.aspectRatio ?? undefined,
    resolution: comp?.resolution ?? undefined,
    fps: media?.probe.frameRate,
    durationSec: timeline.duration,
    timing: timeline.timing,
    badges: opts.portable ? badges.map(({ label, status, id }) => ({ label, status, id })) : badges,
    shots: opts.portable ? meta.shots.map(s => ({ ...s, description: `Shot ${s.shotId}` })) : timeline.items,
  });
  const query = new URLSearchParams({ platform });
  if (comp) query.set("compositionId", comp.id);
  if (opts.includeQc) query.set("qc", "1");
  const endpoint = `/api/project/${opts.projectId}/review-html`;
  const packageUrl = `${endpoint}?${query}&format=zip`;
  if (override && !opts.portable) query.set("videoSrc", override);
  const info = {
    ok: true, projectId: opts.projectId, compositionId: comp?.id ?? null, scope: meta.scope, revisionId: null, platform, videoSrc,
    shotCount: timeline.items.length, timing: timeline.timing, badges,
    reviewUrl: `${endpoint}?${query}`, packageUrl,
    ...(!override || opts.portable ? identity : {}),
    sizeBytes: Buffer.byteLength(html),
  };
  return { info, html, media, metadata: JSON.stringify(meta, null, 2) };
}

function mediaMissing(req: NextRequest) {
  return apiError(req, "找不到能播放的成片，请重新合成后再导出。", "Render a playable video before exporting a review.", 409);
}

function revisionNotRendered(req: NextRequest) {
  return apiError(req, "字幕修订需要先重导新 MP4，再申请审片。", "Render a new MP4 before requesting a review of caption changes.", 409);
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const search = req.nextUrl.searchParams;
  if (targetsCaptionRevision(search)) return revisionNotRendered(req);
  const compositionId = search.get("compositionId") ?? undefined;
  if (!SAFE_REVIEW_ID.test(id) || (compositionId !== undefined && !SAFE_REVIEW_ID.test(compositionId))) {
    return apiError(req, "项目或成片编号无效", "Invalid project or composition");
  }
  const portable = search.get("format") === "zip" || search.get("download") === "1";
  try {
    const built = await buildProjectReviewPayload({
      projectId: id, compositionId, portable,
      platform: search.get("platform") ?? undefined,
      videoSrcOverride: search.get("videoSrc") ?? undefined,
      includeQc: ["1", "true"].includes(search.get("qc") || ""),
    });
    if (!built) return apiError(req, "找不到项目或成片", "Project or composition not found", 404);
    if (portable) {
      if (!built.media) return mediaMissing(req);
      const stream = makeZip([
        { name: "review.html", input: built.html },
        { name: "review-meta.json", input: built.metadata },
        { name: "final.mp4", input: built.media.blob },
      ]);
      return new Response(stream, { headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="review-${built.info.deliveryId?.slice(0, 12)}.zip"`,
        "Cache-Control": "private, no-store, no-transform",
      } });
    }
    if (search.get("format") === "json") return NextResponse.json({ ...built.info, html: built.html });
    return new NextResponse(built.html, { headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    } });
  } catch {
    return apiError(req, "审片包生成失败，请检查成片。", "Could not build the review. Check the video.", 500);
  }
}

/** CLI/MCP saves an isolated directory by default. Explicit media overrides are preview-only. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = req.body ? await req.json().catch(() => null) : {};
  if (!body || typeof body !== "object" || Array.isArray(body) || !SAFE_REVIEW_ID.test(id)
    || (body.compositionId !== undefined && (typeof body.compositionId !== "string" || !SAFE_REVIEW_ID.test(body.compositionId)))) {
    return apiError(req, "请检查项目和成片编号", "Check the project and composition");
  }
  if (targetsCaptionRevision(req.nextUrl.searchParams) || targetsCaptionRevision(body)) return revisionNotRendered(req);
  const override = typeof body.videoSrc === "string" ? body.videoSrc.trim() : "";
  const portable = !override || override === "./final.mp4";
  try {
    const built = await buildProjectReviewPayload({
      projectId: id, compositionId: body.compositionId, portable,
      platform: typeof body.platform === "string" ? body.platform : undefined,
      videoSrcOverride: override, includeQc: body.includeQc === true,
    });
    if (!built) return apiError(req, "找不到项目或成片", "Project or composition not found", 404);
    if (portable && !built.media) return mediaMissing(req);
    let filePath: string | undefined;
    if (body.save !== false) {
      const parent = join(getDataDir(), "reviews");
      await mkdir(parent, { recursive: true });
      const dir = await mkdtemp(join(parent, "review-"));
      try {
        if (portable && built.media) {
          await built.media.blob.stream().pipeTo(Writable.toWeb(createWriteStream(join(dir, "final.mp4"), { flags: "wx" })));
          await writeFile(join(dir, "review-meta.json"), built.metadata);
        }
        filePath = join(dir, "review.html");
        await writeFile(filePath, built.html);
      } catch (err) {
        await rm(dir, { recursive: true, force: true });
        throw err;
      }
    }
    return NextResponse.json({
      ...built.info, portable, filePath,
      ...(portable && built.media && body.includeHtml !== false ? {
        reviewMeta: JSON.parse(built.metadata),
        mediaUrl: `/api/output/${id}/${encodeURIComponent(fileNameOf(built.media.path))}`,
      } : {}),
      ...(body.includeHtml === false ? {} : { html: built.html }),
    });
  } catch {
    return apiError(req, "无法保存审片包，请检查成片和磁盘空间。", "Check the video and available disk space.", 500);
  }
}
