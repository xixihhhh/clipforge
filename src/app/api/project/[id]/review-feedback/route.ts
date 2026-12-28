import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-error";
import { checkFeedback, loadReview, MAX_FEEDBACK_BYTES, SAFE_REVIEW_ID, targetsCaptionRevision } from "@/lib/review-delivery";

export const runtime = "nodejs";

/** Read-only. The editor chooses the target. Never use the uploaded file to select an older render. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const compositionId = req.nextUrl.searchParams.get("compositionId") ?? undefined;
  if (targetsCaptionRevision(req.nextUrl.searchParams)) return apiError(req,
    "原片审批不适用于字幕修订。请重导新 MP4 并重新审片。", "Feedback covers the rendered MP4 only. Render and review a new MP4.", 409);
  if (!SAFE_REVIEW_ID.test(id) || (compositionId !== undefined && !SAFE_REVIEW_ID.test(compositionId))) {
    return apiError(req, "项目或成片编号无效", "Invalid project or composition");
  }
  const tooLarge = () => apiError(req, "意见文件不能超过 1 MB", "The review must be under 1 MB", 413);
  if (Number(req.headers.get("content-length")) > MAX_FEEDBACK_BYTES) return tooLarge();
  let patch;
  try {
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    const reader = req.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_FEEDBACK_BYTES) {
        await reader.cancel();
        return tooLarge();
      }
      chunks.push(value);
    }
    patch = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw Error();
  } catch {
    return apiError(req, "请选择审片页导出的 JSON 文件", "Choose a JSON file from the review page");
  }
  const review = await loadReview(id, compositionId);
  if (!review) return apiError(req, "找不到项目或成片", "Project or composition not found", 404);
  const result = checkFeedback(review, patch);
  if (!result) return apiError(req, "意见与当前成片不符、文件有误或成片已丢失，请重新审片。", "The video is missing, has changed or the feedback is invalid. Request a fresh review.", 409);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
