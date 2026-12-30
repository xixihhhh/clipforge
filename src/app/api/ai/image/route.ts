import { writableShot, ShotConflict } from "@/lib/shot-ownership";
import { NextRequest, NextResponse } from "next/server";
import { createProvider } from "@/lib/providers";
import { checkMediaSpend } from "@/lib/media-orders";
import { OpenAIMediaProvider } from "@/lib/providers/openai-media-base";
import { OpenRouterProvider } from "@/lib/providers/openrouter";
import { ProviderError } from "@/lib/providers/base";
import { toRemoteUsableImage } from "@/lib/remote-image";
import { apiError, errText } from "@/lib/api-error";

// AI image generation
export async function POST(req: NextRequest) {
  const body = await req.json();
  const { provider: providerName, model, prompt, imageUrl, imageUrls, mode, apiKey, baseUrl, options } = body;

  if (!providerName || !model || !prompt) {
    return apiError(req, "缺少必要参数", "Missing required parameters");
  }

  if (!apiKey && !(["openrouter", "lxmone"].includes(providerName) && body.dryRun === true)) {
    return apiError(req, "缺少 API Key，请先在设置中配置对应平台", "Missing API Key, please configure the corresponding platform in settings first");
  }

  try {
    const provider = createProvider({ name: providerName, apiKey, baseUrl });

    // For image-to-image mode, convert local reference images to data URIs.
    // imageUrls (plural) feeds multi-reference edits (e.g. character sheet + product photo);
    // the array order is preserved so prompts can cite references by position.
    const referenceImageUrl = await toRemoteUsableImage(imageUrl);
    const referenceImageUrls = Array.isArray(imageUrls) && imageUrls.length > 0
      ? (await Promise.all((imageUrls as string[]).map(toRemoteUsableImage))).filter((u): u is string => !!u)
      : undefined;

    if (body.projectId && body.shotId != null) writableShot(body.projectId, body.scriptId, body.shotId);
    const input = {
      modelId: model,
      mode: mode || "text-to-image",
      prompt,
      referenceImageUrl,
      ...(referenceImageUrls?.length && { referenceImageUrls }),
      ...options,
    };
    if (provider instanceof OpenRouterProvider || provider instanceof OpenAIMediaProvider) {
      input.modelId = model;
      if (body.requestId && provider instanceof OpenAIMediaProvider) input.idempotencyKey = body.requestId;
      const check = await checkMediaSpend(req, provider, "image", body, input);
      if (check) return check;
    }
    const result = await provider.generateImage(input);
    return NextResponse.json(result);
  } catch (error) {
    console.error("生图失败:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : errText(req, "生图失败", "Image generation failed") },
      { status: error instanceof ShotConflict ? 409 : error instanceof ProviderError && ["openrouter", "lxmone"].includes(error.provider) ? error.statusCode ?? 502 : 500 }
    );
  }
}
