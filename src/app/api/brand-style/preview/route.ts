import { NextRequest } from "next/server";
import { apiError } from "@/lib/api-error";
import { isBrandStyle } from "@/lib/brand-style";
import { renderBrandTitle } from "@/lib/video-composer/brand-title";
import { expectedDimensions } from "@/lib/video-composer/qc";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const dimensions = expectedDimensions(body?.resolution, body?.aspectRatio);
  if (!isBrandStyle(body?.brandStyle) || typeof body?.project !== "string" || body.project.length > 512 ||
      !dimensions?.width || !dimensions.height) {
    return apiError(req, "请检查标题样式和画幅。", "Check the title style and frame size.");
  }
  try {
    const { png } = await renderBrandTitle(body.brandStyle, body.project, dimensions.width, dimensions.height, req.signal);
    return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
  } catch {
    return apiError(req, "暂时无法预览标题，请重试。", "Could not preview the title. Try again.", 500);
  }
}
