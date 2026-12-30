import { submitGatewayVideo } from "@/lib/muxgate-orders";
import { checkMediaSpend, submitMediaVideo } from "@/lib/media-orders";
import { OpenAIMediaProvider } from "@/lib/providers/openai-media-base";
import { OpenRouterProvider } from "@/lib/providers/openrouter";
import { MuxGateProvider } from "@/lib/providers/muxgate";
import { writableShot, ShotConflict } from "@/lib/shot-ownership";
import { recoverReplica, replicaForProject, submitReplica } from "@/lib/replicate-job";
import { NextRequest, NextResponse } from "next/server";
import { createProvider } from "@/lib/providers";
import { ProviderError } from "@/lib/providers/base";
import { toRemoteUsableImage, resolveUploadFilePath } from "@/lib/remote-image";
import { apiError, errText } from "@/lib/api-error";
import { recordAiTask, updateAiTask } from "@/lib/ai-tasks";
import { sanitizeGenerationControlSummary } from "@/lib/video-repair-plan";

// AI video generation.
//
// Two-phase flow (issue #16): submit the paid task, persist the provider task ID to
// ai_tasks IMMEDIATELY, then poll. A poll timeout/crash no longer loses the task —
// the error response carries the task ID and the row stays recoverable ("unknown"),
// so the client can resume via /api/ai/video/task instead of paying again.
export async function POST(req: NextRequest) {
  const body = await req.json();
  const { provider: providerName, model, prompt, imageUrl, lastImageUrl, mode, apiKey, baseUrl, options, projectId, shotId, referenceVideoUrls, referenceImageUrls, referenceAudioUrls } = body;
  const controlPlan = sanitizeGenerationControlSummary(body.controlPlan);

  if (!providerName || !model) {
    return apiError(req, "缺少必要参数", "Missing required parameters");
  }

  if (providerName === "muxgate" && (typeof baseUrl !== "string" || !URL.canParse(baseUrl))) {
    return apiError(req, "请先填写 MuxGate 地址", "Enter your MuxGate URL");
  }
  const isLocalVideo = providerName === "local-video";
  if (isLocalVideo) {
    if (!baseUrl || typeof baseUrl !== "string" || !baseUrl.trim()) {
      return apiError(
        req,
        "缺少本地视频服务地址（baseUrl），请先在设置中显式配置 ComfyUI 或 LTX-2.5 服务地址",
        "Missing local video server baseUrl; configure your ComfyUI or LTX-2.5 URL in settings first"
      );
    }
  } else if (!apiKey && !(["openrouter", "lxmone"].includes(providerName) && body.dryRun === true)) {
    return apiError(req, "缺少 API Key，请先在设置中配置对应平台", "Missing API Key, please configure the corresponding platform in settings first");
  }

  try {
    const provider = createProvider({
      name: providerName,
      apiKey: apiKey ?? "",
      baseUrl,
      ...(isLocalVideo
        ? {
            extra: {
              modelId: model,
              ...(body.backend ? { backend: body.backend } : {}),
              ...(options?.backend ? { backend: options.backend } : {}),
              ...(typeof body.allowLan === "boolean" ? { allowLan: body.allowLan } : {}),
              ...(typeof body.allowRemoteHost === "boolean" ? { allowRemoteHost: body.allowRemoteHost } : {}),
            },
          }
        : {}),
    });

    if (providerName === "muxgate" && body.purpose === "replicate") return apiError(req, "复刻不支持单首帧网关", "This gateway accepts a single starting frame");
    if (providerName === "openrouter" && body.purpose === "replicate") {
      return apiError(req, "OpenRouter 请在素材页逐镜生成或使用多图整片", "Use individual shots or a multi-image film for OpenRouter");
    }
    if (body.purpose === "replicate") {
      if (!projectId || !/^[a-zA-Z0-9-]+$/.test(projectId)) return apiError(req, "复刻需要项目", "A project is required", 400);
      const existing = replicaForProject(projectId);
      if (existing) {
        if (existing.provider !== providerName) return apiError(req, "请使用原任务平台", "Select the original provider", 409);
        return NextResponse.json(await recoverReplica(existing, provider));
      }
    }
    const owner = projectId && shotId != null ? writableShot(projectId, body.scriptId, shotId) : null;
    const firstFrameUrl = await toRemoteUsableImage(imageUrl);
    // Keyframe chaining: pin the clip's last frame to the next
    // shot's keyframe so the transition is generated inside the clip (seamless on hard concat)
    const lastFrameUrl = lastImageUrl ? await toRemoteUsableImage(lastImageUrl) : undefined;

    // Reference-to-video inputs (viral replication): reference IMAGES may travel as Base64
    // like first frames, but reference VIDEOS must be real URLs — local /api/files paths
    // are uploaded to the provider's temporary hosting first (Atlas /model/uploadMedia)
    // Never silently truncate the reviewed input for declarative providers.
    const spec = provider instanceof OpenAIMediaProvider ? provider.videoSpec(model) : undefined;
    if (spec && (referenceImageUrls?.length > spec.maxRefImages || referenceVideoUrls?.length > spec.maxRefVideos ||
        referenceAudioUrls?.length > spec.maxRefAudios)) {
      return apiError(req, "参考素材超过当前模型上限，请减少后重试", "Reduce the reference inputs to fit the selected model.");
    }
    let refVideos: string[] | undefined;
    let refImages: string[] | undefined;
    let refAudios: string[] | undefined;
    if (Array.isArray(referenceVideoUrls) && referenceVideoUrls.length > 0) {
      refVideos = [];
      for (const ref of (referenceVideoUrls as unknown[]).slice(0, spec?.maxRefVideos ?? 3)) {
        if (typeof ref !== "string" || !ref) continue;
        if (ref.startsWith("http")) {
          refVideos.push(ref);
          continue;
        }
        const localPath = resolveUploadFilePath(ref);
        if (!localPath || !provider.uploadLocalMedia) {
          return apiError(req, "参考视频不可用：需要可访问的视频地址", "Reference video unavailable: a reachable video URL is required");
        }
        refVideos.push(await provider.uploadLocalMedia(localPath));
      }
    }
    if (Array.isArray(referenceImageUrls) && referenceImageUrls.length > 0) {
      const imageRefs = (referenceImageUrls as unknown[]).filter((ref): ref is string => typeof ref === "string" && Boolean(ref)).slice(0, spec?.maxRefImages ?? 9);
      refImages = (await Promise.all(imageRefs.map(toRemoteUsableImage))).filter(
        (u): u is string => !!u
      );
    }
    if (Array.isArray(referenceAudioUrls) && referenceAudioUrls.length > 0) {
      refAudios = [];
      for (const ref of (referenceAudioUrls as unknown[]).slice(0, spec?.maxRefAudios ?? 3)) {
        if (typeof ref !== "string" || !ref) continue;
        if (ref.startsWith("http")) {
          refAudios.push(ref);
          continue;
        }
        const localPath = resolveUploadFilePath(ref);
        if (!localPath || !provider.uploadLocalMedia) {
          return apiError(req, "参考音频不可用：需要可访问的音频地址", "Reference audio unavailable: a reachable audio URL is required");
        }
        refAudios.push(await provider.uploadLocalMedia(localPath));
      }
    }

    const videoOptions = {
      modelId: model,
      mode: mode || (imageUrl ? "image-to-video" : "text-to-video"),
      prompt: prompt || "",
      firstFrameUrl,
      ...(lastFrameUrl && { lastFrameUrl }),
      ...(refVideos?.length && { referenceVideoUrls: refVideos }),
      ...(refImages?.length && { referenceImageUrls: refImages }),
      ...(refAudios?.length && { referenceAudioUrls: refAudios }),
      ...options,
    };

    if (provider instanceof OpenAIMediaProvider) {
      videoOptions.modelId = model;
      if (body.purpose === "replicate") {
        const check = await checkMediaSpend(req, provider, "video", body, videoOptions);
        if (check) return check;
      }
    }
    if (body.purpose === "replicate") return NextResponse.json(await submitReplica(projectId, provider, videoOptions));
    if (owner) writableShot(projectId, owner, shotId);
    if (provider instanceof OpenRouterProvider || provider instanceof OpenAIMediaProvider) {
      return await submitMediaVideo(req, provider, body, owner, { ...videoOptions, modelId: model }, controlPlan);
    }
    if (provider instanceof MuxGateProvider) {
      return await submitGatewayVideo(req, provider, body, owner, videoOptions, controlPlan);
    }
    // legacy single-phase path for providers without two-phase task support
    if (!provider.submitVideoTask || !provider.waitForTask) {
      const result = await provider.generateVideo(videoOptions);
      return NextResponse.json(result);
    }

    // Phase 1: submit. Mode/model capability is validated inside the provider BEFORE any
    // billable call; base.request() never auto-retries this POST on timeout (money safety).
    const startTime = Date.now();
    const { taskId, modelId } = await provider.submitVideoTask(videoOptions);

    // Persist the paid task before polling starts — this row is the recovery handle.
    const rowId = await recordAiTask({
      projectId,
      shotId,
      scriptId: owner,
      provider: providerName,
      model: modelId,
      mediaType: "video",
      mode: videoOptions.mode,
      prompt: videoOptions.prompt,
      taskId,
      ...(controlPlan && { controlPlan }),
    });

    // Phase 2: wait. Transient status-query failures are tolerated inside waitForTask;
    // if it still fails, the task is marked "unknown"/"failed" but never dropped.
    try {
      const finalStatus = await provider.waitForTask(taskId, { interval: 5000 });
      const result = finalStatus.result;
      const videoUrls = result && "videoUrls" in result ? result.videoUrls : undefined;
      if (!videoUrls || videoUrls.length === 0) {
        await updateAiTask(rowId, { status: "unknown", error: "任务完成但未返回视频地址" });
        return NextResponse.json(
          { error: errText(req, "任务完成但未返回视频地址", "Task completed but returned no video URL"), taskId, modelId, recoverable: true },
          { status: 502 }
        );
      }
      await updateAiTask(rowId, { status: "completed", resultUrls: videoUrls, error: null });
      return NextResponse.json({
        taskId,
        videoUrls,
        recoveryRecorded: !!rowId,
        modelId,
        duration: videoOptions.duration,
        processingTime: Date.now() - startTime,
        hasAudio: videoOptions.audioEnabled ?? false,
      });
    } catch (error) {
      // definitive provider-side failure vs. lost contact (task may still be running & billed)
      const failed = error instanceof ProviderError && error.code === "TASK_FAILED";
      const message = error instanceof Error ? error.message : String(error);
      await updateAiTask(rowId, { status: failed ? "failed" : "unknown", error: message });
      return NextResponse.json(
        {
          error: failed
            ? message
            : errText(
                req,
                `${message}。任务 ID ${taskId} 已保存，可在素材页恢复查询，请勿重复提交`,
                `${message}. Task ID ${taskId} has been saved and can be recovered from the assets page — do not resubmit`
              ),
          taskId,
          modelId,
          recoverable: !failed,
        },
        { status: failed ? 500 : 504 }
      );
    }
  } catch (error) {
    console.error("生视频失败:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : errText(req, "生视频失败", "Video generation failed"),
        ...(body.purpose === "replicate" && { terminal: error instanceof ProviderError && error.code === "TASK_FAILED", projectId }) },
      { status: error instanceof ShotConflict ? 409 : error instanceof ProviderError && ["openrouter", "lxmone"].includes(error.provider) ? error.statusCode ?? 502 : 500 }
    );
  }
}
