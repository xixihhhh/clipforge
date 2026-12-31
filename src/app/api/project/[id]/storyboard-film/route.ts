import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { writeFile, mkdir, copyFile } from "fs/promises";
import { join } from "path";
import { getDataDir } from "@/lib/paths";
import { getDb } from "@/lib/db";
import { scripts, assets, compositions, settings, projects } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { createProvider } from "@/lib/providers";
import { ProviderError } from "@/lib/providers/base";
import { GRID_MAX_SHOTS } from "@/lib/storyboard-grid";
import {
  buildStoryboardFilmPrompt,
  dialogueDensityWarnings,
  filmTotalSeconds,
  filmDurationFit,
  referenceQuotaCheck,
  resolveFilmModel,
  estimateFilmSpend,
  parseUnitUsd,
  FILM_MAX_SECONDS,
} from "@/lib/storyboard-film";
import {
  buildHeroShotPlan,
  getHeroPreset,
  listHeroPresets,
  type HeroBeat,
  type HeroReferenceInput,
  type HeroShotPlanInput,
} from "@/lib/omnimodal-hero";
import { fetchAtlasCatalog } from "@/lib/providers/atlas-catalog";
import { ATLAS_BASE_URL } from "@/lib/atlas-onekey";
import { resolveUploadFilePath, toRemoteUsableImage } from "@/lib/remote-image";
import { openRouterModelId, openRouterVideoSpec } from "@/lib/openrouter-models";
import { LXMONE_BASE_URL, getLxmoneVideoSpec } from "@/lib/lxmone-models";
import { OPENROUTER_BASE_URL } from "@/lib/openrouter-headers";
import { probeMedia } from "@/lib/media-probe";
import { recordAiTask, updateAiTask } from "@/lib/ai-tasks";
import { apiError, errText } from "@/lib/api-error";

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|gif)$/i;

/** Resolve whether custom relay model passthrough is enabled (request body > env > DB setting). */
async function resolveRelayPassthrough(
  db: ReturnType<typeof getDb>,
  bodyFlag: boolean | undefined
): Promise<boolean> {
  if (typeof bodyFlag === "boolean") return bodyFlag;
  const envVal = (process.env.CLIPFORGE_RELAY_PASSTHROUGH ?? "").trim().toLowerCase();
  if (envVal === "1" || envVal === "true") return true;
  try {
    const rows = await db
      .select()
      .from(settings)
      .where(eq(settings.key, "video_relay_passthrough"));
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row || typeof row !== "object" || !("value" in row)) return false;
    const v = (row as { value?: unknown }).value;
    if (typeof v === "boolean") return v;
    if (typeof v === "number") return v === 1;
    if (typeof v === "string") {
      const s = v.trim().toLowerCase();
      return s === "1" || s === "true";
    }
    return false;
  } catch {
    return false;
  }
}

/** A shot's usable keyframe IMAGE: an image asset's filePath, or a video asset's preserved keyframe */
function shotKeyframe(asset: { filePath?: string | null; thumbnailPath?: string | null } | undefined): string | undefined {
  if (!asset) return undefined;
  if (asset.filePath && IMAGE_EXT_RE.test(asset.filePath)) return asset.filePath;
  if (asset.thumbnailPath && IMAGE_EXT_RE.test(asset.thumbnailPath)) return asset.thumbnailPath;
  return undefined;
}

/**
 * POST /api/project/[id]/storyboard-film — grid to full film (九宫格→一键整片).
 *
 * Feeds every shot's keyframe (typically the storyboard grid's cropped cells) as
 * reference images into a single reference-to-video generation with a timecoded
 * multi-shot prompt: native cuts between shots, person/product locked across
 * cuts, dialogue spoken verbatim with continuous audio. The result lands in the
 * compositions table, so the export page picks it up like any composed video.
 *
 * body: { scriptId, provider, apiKey, model?, baseUrl?, options? }
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^[a-zA-Z0-9-]+$/.test(id)) {
      return apiError(req, "无效的项目ID", "Invalid project id", 400);
    }
    const body = await req.json();
    const {
      scriptId,
      provider: providerName,
      model,
      apiKey,
      baseUrl,
      options,
      characterSheetUrl,
      dryRun,
      spendCapUsd,
      acknowledgeOverCap,
      confirmedPreviewKey,
      allowCustomModel,
      heroShotMode,
      heroPresetId,
      omnimodalHero,
    } = body as {
      scriptId?: string;
      provider?: string;
      model?: string;
      apiKey?: string;
      baseUrl?: string;
      options?: Record<string, unknown>;
      /** Presenter's multi-view sheet — leads reference_images as the identity anchor (@Image1) */
      characterSheetUrl?: string;
      /** Preview only: return the full film prompt + counts + warnings, submit nothing, spend nothing */
      dryRun?: boolean;
      /** Refuse to submit when the estimate exceeds this many USD (0/omitted = no cap) */
      spendCapUsd?: number;
      /** Explicit go-ahead for a generation the cap would otherwise block */
      acknowledgeOverCap?: boolean;
      confirmedPreviewKey?: string;
      /** Keep a non-canonical custom/relay model alias verbatim instead of swapping to the fallback (issue #59) */
      allowCustomModel?: boolean;
      /** Opt-in 15-30s omnimodal single-pass Hero Shot mode (routes through buildHeroShotPlan) */
      heroShotMode?: boolean;
      /** Optional Hero Shot preset ID or model ID when heroShotMode is true */
      heroPresetId?: string;
      /** Explicit omnimodal Hero Shot configuration payload */
      omnimodalHero?: Partial<HeroShotPlanInput>;
    };

    if (providerName === "muxgate") return apiError(req, "MuxGate 每次只能使用一张首帧，请在素材页逐镜生成。",
      "MuxGate accepts one starting frame. Generate individual shots on the Assets page.", 400);
    const useHeroShot = heroShotMode === true || (Boolean(omnimodalHero) && typeof omnimodalHero === "object");
    if (providerName === "openrouter" && (useHeroShot || !model || openRouterVideoSpec(model).maxReferenceImages <= 0)) {
      return apiError(req, "OpenRouter 整片需要支持多张参考图的 HappyWan、Seedance 2.6/2.5/2.0、Muse Video 2 或 Wan 3.0，其他模型请逐镜生成。",
        "Choose OpenRouter HappyWan, Seedance 2.6/2.5/2.0, Muse Video 2, or Wan 3.0 for multi-image films. Use individual shots for other models.");
    }
    if (providerName === "lxmone") {
      const spec = getLxmoneVideoSpec(model);
      if (useHeroShot || !spec?.multiReferenceCapable || spec.audioMode === "none") {
        return apiError(req, "整片需要支持多图参考和原生音频的模型，其他模型请逐镜生成。",
          "Choose a model with multi-image references and native audio for a film, or generate individual shots.");
      }
    }
    if (useHeroShot) {
      return handleHeroShotFilm(req, {
        projectId: id,
        scriptId,
        providerName,
        model,
        apiKey,
        baseUrl,
        options,
        characterSheetUrl,
        dryRun,
        spendCapUsd,
        acknowledgeOverCap,
        confirmedPreviewKey,
        heroPresetId,
        omnimodalHero,
      });
    }

    if (!scriptId) {
      return apiError(req, "缺少 scriptId", "Missing scriptId", 400);
    }

    const db = getDb();
    const [script] = await db
      .select()
      .from(scripts)
      .where(and(eq(scripts.id, scriptId), eq(scripts.projectId, id)));
    if (!script) return apiError(req, "脚本不存在", "Script not found", 404);
    const shots = Array.isArray(script.shots) ? script.shots : [];
    if (shots.length < 2) {
      return apiError(req, "分镜太少，一键整片至少需要 2 个分镜", "Too few shots — the film pass needs at least 2", 400);
    }
    if (shots.length > GRID_MAX_SHOTS) {
      return apiError(
        req,
        `一键整片最多 ${GRID_MAX_SHOTS} 个分镜（当前 ${shots.length} 个）——长脚本请用逐镜生成+成片合成`,
        `The film pass holds at most ${GRID_MAX_SHOTS} shots (this script has ${shots.length}) — use per-shot generation + compose for longer scripts`,
        400
      );
    }
    const totalSec = filmTotalSeconds(shots);
    if (totalSec > FILM_MAX_SECONDS) {
      return apiError(
        req,
        `脚本总时长 ${Math.round(totalSec)} 秒超过单次生成上限 ${FILM_MAX_SECONDS} 秒——请缩短脚本，或用逐镜生成+成片合成`,
        `Total script duration ${Math.round(totalSec)}s exceeds the ${FILM_MAX_SECONDS}s single-generation cap — shorten the script or use per-shot generation + compose`,
        400
      );
    }

    // the model that will actually be billed — resolved identically on both branches, so the
    // preview names the same model the paid submit uses (issue #28, #59)
    const allowCustomPassthrough = await resolveRelayPassthrough(db, allowCustomModel);
    const choice = resolveFilmModel(providerName === "openrouter" ? openRouterModelId(model!) : model, { allowCustomPassthrough });
    const fit = filmDurationFit(shots, choice.model);

    if (providerName === "openai") {
      return apiError(req, "当前 OpenAI 兼容视频接口只支持单图输入。请在素材页逐镜生成，再合成成片。",
        "This OpenAI-compatible video adapter accepts a single input image. Generate individual shots on the Assets page and compose them there.", 400);
    }
    const platform = providerName || "atlas-cloud";
    const fixedEndpoint = platform === "openrouter" ? OPENROUTER_BASE_URL : platform === "lxmone" ? LXMONE_BASE_URL : undefined;
    const configuredEndpoint = fixedEndpoint || baseUrl?.trim() || (platform === "atlas-cloud" ? ATLAS_BASE_URL : "");
    const url = URL.canParse(configuredEndpoint) ? new URL(configuredEndpoint) : undefined;
    if (url) url.pathname = url.pathname.replace(/\/+$/, "");
    const endpoint = url?.href || configuredEndpoint;
    const opts = (options ?? {}) as { width?: number; height?: number };
    const size = { width: opts.width ?? 720, height: opts.height ?? 1280 };
    const prompt = buildStoryboardFilmPrompt(shots, script.characters, { characterSheet: !!characterSheetUrl });
    const dialogueWarnings = dialogueDensityWarnings(shots);
    const caps = [spendCapUsd, body.budgetCapUsd, options?.maxCostUsd].filter(value => value !== undefined);
    if (fixedEndpoint && caps.some(value => !Number.isFinite(value) || value < 0)) {
      return apiError(req, "单次预算无效", "Invalid spending cap");
    }
    const rawCap = fixedEndpoint ? Math.min(...caps.filter(value => value > 0)) : Number(spendCapUsd);
    const cap = Number.isFinite(rawCap) && rawCap > 0 ? rawCap : 0;
    const checkCap = cap > 0 && acknowledgeOverCap !== true;
    if (dryRun || confirmedPreviewKey !== undefined || checkCap) {
      // 只有官方线路有已核验的逐秒费率和分辨率倍率，中转价格需向服务商核实。
      const official = platform === "atlas-cloud" && endpoint === ATLAS_BASE_URL;
      let catalogIsCurrent = true;
      const entries = official ? await fetchAtlasCatalog(ATLAS_BASE_URL, {
        onStatus: (status) => { catalogIsCurrent = !status.fallback; },
      }) : [];
      const entry = entries.find((item) => item.model === choice.model);
      const unitUsd = catalogIsCurrent ? parseUnitUsd(entry?.priceBase) : undefined;
      const estimate = estimateFilmSpend(unitUsd, fit.seconds, size);
      const plannedRefs = shots.length + (characterSheetUrl ? 1 : 0);
      const preview = {
        dryRun: true,
        prompt,
        shotCount: shots.length,
        seconds: fit.seconds,
        model: choice.model,
        ...(choice.swappedFrom && { swappedFrom: choice.swappedFrom }),
        customPassthrough: Boolean(choice.customPassthrough),
        scriptSeconds: fit.scriptSeconds,
        modelMaxSeconds: fit.cap,
        durationOverflow: fit.overflow,
        referenceImages: plannedRefs,
        referenceQuota: referenceQuotaCheck(plannedRefs, choice.model),
        dialogueWarnings,
        ...size,
        platform: url?.host || platform,
        ...(estimate && { estimate }),
      };
      // 只返回摘要。换平台、接入点、模型、分辨率、脚本或报价后，需要重新确认。
      const confirmation = [
        id, scriptId, platform, endpoint, cap, preview,
        options?.fps, options?.seed, options?.motionStrength, options?.negativePrompt,
      ];
      const previewKey = createHash("sha256").update(JSON.stringify(confirmation)).digest("hex");
      const reviewed = { ...preview, previewKey };
      if (dryRun) return NextResponse.json(reviewed);
      if (confirmedPreviewKey !== undefined && confirmedPreviewKey !== previewKey) {
        return NextResponse.json({
          code: "FILM_PREVIEW_CHANGED",
          preview: reviewed,
          error: errText(req, "生成设置或报价已变化，请核对新预览后再生成。", "The setup or estimate changed. Review the updated preview before generating."),
        }, { status: 409 });
      }
      if (checkCap && !estimate) {
        return apiError(req, `无法核实这条线路是否低于单次上限 $${cap}。请向服务商核对价格后明确确认。`,
          `The rate for this endpoint is unknown. Check your provider's price and confirm the $${cap} spending limit override.`, 400);
      }
      if (checkCap && estimate && estimate.maxUsd > cap) {
        return apiError(req, `预估花费最高 $${estimate.maxUsd.toFixed(2)}，超过单次上限 $${cap}。请调整生成设置或明确确认本次费用。`,
          `The estimate of up to $${estimate.maxUsd.toFixed(2)} exceeds the $${cap} per-run cap. Adjust the settings or confirm the override.`, 400);
      }
    }

    // pre-spend duration gate: a script longer than the chosen model can render comes back
    // silently truncated (the provider snaps the request down to its own ceiling), so refuse
    // rather than bill for a film that loses its tail
    if (fit.overflow) {
      return apiError(
        req,
        `脚本总时长 ${fit.scriptSeconds} 秒超过 ${choice.model} 的单次上限 ${fit.cap} 秒——继续会把后半段截掉。请缩短脚本，或换一个支持更长时长的模型`,
        `The ${fit.scriptSeconds}s script exceeds ${choice.model}'s ${fit.cap}s single-generation ceiling — generating would silently cut the tail. Shorten the script or pick a longer-form model`,
        400
      );
    }

    // past the dryRun branch money moves — provider and key become mandatory
    // (dryRun spends nothing, so it needs neither)
    if (!providerName) {
      return apiError(req, "缺少 provider", "Missing provider", 400);
    }
    if (!apiKey) {
      return apiError(req, "缺少 API Key，请先在设置中配置视频平台", "Missing API key — configure a video provider in settings first", 400);
    }

    // every shot needs a keyframe IMAGE (grid cells or per-shot stills) to cite as @ImageN
    const assetRows = await db.select().from(assets).where(and(eq(assets.projectId, id), eq(assets.scriptId, scriptId), eq(assets.selected, true)));
    const byShot = new Map(assetRows.map((a) => [a.shotId, a]));
    const keyframes: string[] = [];
    const missing: number[] = [];
    for (const shot of shots) {
      const kf = shotKeyframe(byShot.get(shot.shotId));
      if (kf) keyframes.push(kf);
      else missing.push(shot.shotId);
    }
    if (missing.length > 0) {
      return apiError(
        req,
        `分镜 ${missing.join("、")} 还没有关键帧图——先跑「九宫格分镜」或逐镜生图`,
        `Shots ${missing.join(", ")} have no keyframe image yet — run the storyboard grid or per-shot generation first`,
        400
      );
    }
    // remote providers can't reach localhost: local /api/files keyframes travel as Base64.
    // With a character sheet it leads the array (@Image1 = identity anchor, shots shift to @Image2..)
    const refInputs = [...(characterSheetUrl ? [characterSheetUrl] : []), ...keyframes];
    // pre-spend quota gate: a reference count over the model's schema limit is a guaranteed
    // upstream rejection — block BEFORE the paid submit instead of paying to find out
    const quota = referenceQuotaCheck(refInputs.length, choice.model);
    if (!quota.ok) {
      return apiError(
        req,
        `参考图 ${quota.count} 张超过该模型上限 ${quota.limit} 张——减少分镜数${characterSheetUrl ? "，或去掉定妆照（少一张参考位）" : ""}后再试`,
        `${quota.count} reference images exceed this model's limit of ${quota.limit} — reduce the shot count${characterSheetUrl ? " or drop the presenter sheet (frees one slot)" : ""} and retry`,
        400
      );
    }
    const referenceImageUrls = (await Promise.all(refInputs.map(toRemoteUsableImage))).filter(
      (u): u is string => !!u
    );

    const duration = fit.seconds;
    const provider = createProvider({ name: providerName, apiKey, baseUrl: configuredEndpoint });
    const videoOptions = {
      ...(options ?? {}),
      modelId: choice.model,
      mode: "video-to-video" as const,
      prompt,
      referenceImageUrls,
      duration,
      // portrait 720p unless the caller asked otherwise — maps to resolution+ratio provider-side
      ...size,
      // native speech IS the feature: dialogue lives in the prompt, audio must be on
      audioEnabled: true,
      ...(choice.customPassthrough && { allowCustomPassthrough: true }),
    };

    // legacy single-phase path for providers without two-phase task support
    if (!provider.submitVideoTask || !provider.waitForTask) {
      const result = await provider.generateVideo(videoOptions);
      const saved = await persistFilm(id, scriptId, result.videoUrls?.[0], choice.model);
      return NextResponse.json({ ...saved, taskId: result.taskId, modelId: result.modelId, seconds: duration, dialogueWarnings });
    }

    // Phase 1: submit, then persist the paid task ID before polling (issue #16)
    const { taskId, modelId } = await provider.submitVideoTask(videoOptions);
    const rowId = await recordAiTask({
      projectId: id,
      scriptId,
      provider: providerName,
      model: modelId,
      mediaType: "video",
      mode: "video-to-video",
      prompt,
      taskId,
    });

    if (!rowId && fixedEndpoint) {
      return NextResponse.json({ taskId, modelId, recoverable: true, error: errText(req,
        "任务未能保存，请保留编号并到原平台查询，勿重新提交。", "Save this ID and check your provider history. Do not resubmit.") }, { status: 503 });
    }
    // Phase 2: wait; a lost poll marks the row "unknown" but never drops the paid task
    try {
      const finalStatus = await provider.waitForTask(taskId, { interval: 5000 });
      const result = finalStatus.result;
      const videoUrl = result && "videoUrls" in result ? result.videoUrls?.[0] : undefined;
      if (!videoUrl) {
        await updateAiTask(rowId, { status: "unknown", error: "任务完成但未返回视频地址" });
        return NextResponse.json(
          { error: errText(req, "任务完成但未返回视频地址", "Task completed but returned no video URL"), taskId, modelId, recoverable: true },
          { status: 502 }
        );
      }
      await updateAiTask(rowId, { status: "completed", resultUrls: [videoUrl], error: null });
      const saved = await persistFilm(id, scriptId, videoUrl, modelId);
      return NextResponse.json({ ...saved, taskId, modelId, seconds: duration, dialogueWarnings });
    } catch (error) {
      const failed = error instanceof ProviderError && error.code === "TASK_FAILED";
      const message = error instanceof Error ? error.message : String(error);
      await updateAiTask(rowId, { status: failed ? "failed" : "unknown", error: message });
      return NextResponse.json(
        {
          error: failed
            ? message
            : errText(
                req,
                `${message}。任务 ID ${taskId} 已保存，请勿重复提交`,
                `${message}. Task ID ${taskId} has been saved — do not resubmit`
              ),
          taskId,
          modelId,
          recoverable: !failed,
        },
        { status: failed ? 500 : 504 }
      );
    }
  } catch (error) {
    console.error("一键整片生成失败:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : errText(req, "一键整片生成失败", "Storyboard film failed") },
      { status: 500 }
    );
  }
}

/** Download the generated film into the project's output dir and register it as a composition. */
async function persistFilm(projectId: string, scriptId: string, videoUrl: string | undefined, model: string) {
  if (!videoUrl) throw new Error("生成完成但未返回视频地址");
  const outputDir = join(getDataDir(), "output", projectId);
  await mkdir(outputDir, { recursive: true });
  const fileName = `film_${Date.now()}.mp4`;
  const outputPath = join(outputDir, fileName);
  if (/^\/api\/files\/provider-videos\/[a-f0-9]{64}\.mp4$/.test(videoUrl)) {
    const local = resolveUploadFilePath(videoUrl);
    if (!local) throw new Error("无法读取本地视频");
    await copyFile(local, outputPath);
  } else {
    const resp = await fetch(videoUrl);
    if (!resp.ok) throw new Error(`下载成片失败: ${resp.status}`);
    await writeFile(outputPath, Buffer.from(await resp.arrayBuffer()));
  }

  const probe = await probeMedia(outputPath).catch(() => undefined);
  const db = getDb();
  const [comp] = await db
    .insert(compositions)
    .values({
      projectId,
      scriptId,
      outputPath,
      resolution: "720p",
      aspectRatio: "9:16",
      ...(probe?.duration ? { duration: Math.round(probe.duration * 1000) } : {}),
      // one-call native generation: no badge burned in — the release gate reports this honestly
      aigcBadge: false,
      label: `九宫格整片 · ${model.split("/").slice(0, 2).pop() ?? model}`.slice(0, 60),
      status: "done",
    })
    .returning();
  return { url: `/api/output/${projectId}/${fileName}`, compositionId: comp.id, fileName };
}

interface HeroShotRouteParams {
  projectId: string;
  scriptId?: string;
  providerName?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  options?: Record<string, unknown>;
  characterSheetUrl?: string;
  dryRun?: boolean;
  spendCapUsd?: number;
  acknowledgeOverCap?: boolean;
  confirmedPreviewKey?: string;
  heroPresetId?: string;
  omnimodalHero?: Partial<HeroShotPlanInput>;
}

/**
 * Opt-in 15–30s Omnimodal Single-Pass Hero Shot flow wired via `buildHeroShotPlan`.
 * Supports both explicit `omnimodalHero` payloads and auto-deriving beats/references from
 * an existing project + script in SQLite.
 */
async function handleHeroShotFilm(req: NextRequest, p: HeroShotRouteParams): Promise<NextResponse> {
  const heroCfg = p.omnimodalHero ?? {};
  const requestedPreset = (heroCfg.presetId || p.heroPresetId || p.model || "seedance-2.5-hero-30s").trim();
  const preset = getHeroPreset(requestedPreset);
  if (!preset) {
    return apiError(
      req,
      `未知全模态主角大片预设「${requestedPreset}」，可选：${listHeroPresets().map((x) => x.id).join("、")}`,
      `Unknown omnimodal hero preset "${requestedPreset}". Available: ${listHeroPresets().map((x) => x.id).join(", ")}`,
      400
    );
  }

  const db = getDb();
  const [project] = await db.select().from(projects).where(eq(projects.id, p.projectId));
  let script: typeof scripts.$inferSelect | undefined;
  if (p.scriptId) {
    [script] = await db
      .select()
      .from(scripts)
      .where(and(eq(scripts.id, p.scriptId), eq(scripts.projectId, p.projectId)));
    if (!script) return apiError(req, "脚本不存在", "Script not found", 404);
  } else if (project) {
    const scriptRows = await db.select().from(scripts).where(eq(scripts.projectId, p.projectId));
    script = scriptRows.find((s) => s.selected) ?? scriptRows[0];
  }

  // Resolve timecoded beats: explicit payload > derived from script shots
  let beats: HeroBeat[] = Array.isArray(heroCfg.beats) && heroCfg.beats.length > 0 ? heroCfg.beats : [];
  if (beats.length === 0 && script && Array.isArray(script.shots) && script.shots.length > 0) {
    const charById = new Map((script.characters ?? []).map((c) => [c.id, c.name]));
    let cursor = 0;
    beats = script.shots.map((shot) => {
      const dur = Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : 3;
      const startSec = Number(cursor.toFixed(1));
      const endSec = Number((cursor + dur).toFixed(1));
      cursor = endSec;
      return {
        startSec,
        endSec,
        visual: shot.description || `Shot ${shot.shotId}`,
        ...(shot.camera ? { camera: shot.camera } : {}),
        ...(shot.voiceover ? { dialogue: shot.voiceover } : {}),
        ...(shot.characterId && charById.get(shot.characterId) ? { speaker: charById.get(shot.characterId) } : {}),
      };
    });
  }

  // Resolve references: explicit payload > auto-collected from characterSheetUrl + productImages + shot keyframes
  let references: HeroReferenceInput[] =
    Array.isArray(heroCfg.references) && heroCfg.references.length > 0 ? heroCfg.references : [];
  if (references.length === 0) {
    const collected: HeroReferenceInput[] = [];
    if (p.characterSheetUrl?.trim()) {
      collected.push({ url: p.characterSheetUrl.trim(), role: "actor_identity" });
    }
    const productImgs = Array.isArray(project?.productImages) ? project.productImages : [];
    productImgs.forEach((imgUrl, idx) => {
      if (typeof imgUrl === "string" && imgUrl.trim()) {
        collected.push({ url: imgUrl.trim(), role: idx === 0 ? "product_hero" : "product_angle" });
      }
    });
    if (script && Array.isArray(script.shots)) {
      const assetRows = await db
        .select()
        .from(assets)
        .where(and(eq(assets.projectId, p.projectId), eq(assets.scriptId, script.id), eq(assets.selected, true)));
      const byShot = new Map(assetRows.map((a) => [a.shotId, a]));
      for (const shot of script.shots) {
        const kf = shotKeyframe(byShot.get(shot.shotId));
        if (kf && !collected.some((r) => r.url === kf)) {
          collected.push({ url: kf, role: "scene_anchor", label: `Shot ${shot.shotId}` });
        }
      }
    }
    references = collected.slice(0, Math.min(preset.quotas.maxImages, preset.quotas.maxTotalRefs));
  }

  const productName =
    heroCfg.productName?.trim() || project?.productName?.trim() || project?.name?.trim() || "Featured Product";
  const lastBeatEnd = beats.length > 0 ? beats[beats.length - 1].endSec : preset.defaultSeconds;
  const durationSeconds =
    heroCfg.durationSeconds ??
    Math.min(preset.maxSeconds, Math.max(preset.minSeconds, Math.ceil(lastBeatEnd)));

  const plan = buildHeroShotPlan({
    presetId: preset.id,
    productName,
    hook: heroCfg.hook,
    durationSeconds,
    aspectRatio: heroCfg.aspectRatio,
    references,
    beats,
    locale: heroCfg.locale,
    visualStyle: heroCfg.visualStyle,
    soundDesign: heroCfg.soundDesign,
  });

  const platform = p.providerName || "atlas-cloud";
  const configuredEndpoint = p.baseUrl?.trim() || (platform === "atlas-cloud" ? ATLAS_BASE_URL : "");
  const url = URL.canParse(configuredEndpoint) ? new URL(configuredEndpoint) : undefined;
  if (url) url.pathname = url.pathname.replace(/\/+$/, "");
  const endpoint = url?.href || configuredEndpoint;
  const opts = (p.options ?? {}) as { width?: number; height?: number };
  const size = { width: opts.width ?? 720, height: opts.height ?? 1280 };
  const rawCap = Number(p.spendCapUsd);
  const cap = Number.isFinite(rawCap) && rawCap > 0 ? rawCap : 0;
  const checkCap = cap > 0 && p.acknowledgeOverCap !== true;

  if (p.dryRun || p.confirmedPreviewKey !== undefined || checkCap) {
    const official = platform === "atlas-cloud" && endpoint === ATLAS_BASE_URL;
    let catalogIsCurrent = true;
    const entries = official
      ? await fetchAtlasCatalog(ATLAS_BASE_URL, {
          onStatus: (status) => {
            catalogIsCurrent = !status.fallback;
          },
        })
      : [];
    const entry = entries.find((item) => item.model === plan.preset.modelId);
    const unitUsd = catalogIsCurrent ? parseUnitUsd(entry?.priceBase) : undefined;
    const estimate = estimateFilmSpend(unitUsd, plan.durationSeconds, size);
    const preview = {
      dryRun: true,
      heroShotMode: true,
      presetId: plan.preset.id,
      preset: plan.preset,
      prompt: plan.prompt,
      seconds: plan.durationSeconds,
      model: plan.preset.modelId,
      aspectRatio: plan.aspectRatio,
      locale: plan.locale,
      referenceSlots: plan.referenceSlots,
      validation: plan.validation,
      providerOptions: plan.providerOptions,
      ...size,
      platform: url?.host || platform,
      ...(estimate && { estimate }),
    };
    const previewKey = createHash("sha256")
      .update(JSON.stringify([p.projectId, script?.id ?? null, platform, endpoint, cap, preview]))
      .digest("hex");
    const reviewed = { ...preview, previewKey };
    if (p.dryRun) return NextResponse.json(reviewed);
    if (p.confirmedPreviewKey !== undefined && p.confirmedPreviewKey !== previewKey) {
      return NextResponse.json(
        {
          code: "FILM_PREVIEW_CHANGED",
          preview: reviewed,
          error: errText(
            req,
            "全模态主角大片设置或报价已变化，请核对新预览后再生成。",
            "The Hero Shot setup or estimate changed. Review the updated preview before generating."
          ),
        },
        { status: 409 }
      );
    }
    if (checkCap && !estimate) {
      return apiError(
        req,
        `无法核实这条线路是否低于单次上限 $${cap}。请向服务商核对价格后明确确认。`,
        `The rate for this endpoint is unknown. Check your provider's price and confirm the $${cap} spending limit override.`,
        400
      );
    }
    if (checkCap && estimate && estimate.maxUsd > cap) {
      return apiError(
        req,
        `预估花费最高 $${estimate.maxUsd.toFixed(2)}，超过单次上限 $${cap}。请调整设置或明确确认本次费用。`,
        `The estimate of up to $${estimate.maxUsd.toFixed(2)} exceeds the $${cap} per-run cap. Adjust settings or confirm override.`,
        400
      );
    }
  }

  if (!plan.validation.ok) {
    return NextResponse.json(
      {
        error: plan.validation.errors.join("; "),
        heroShotMode: true,
        presetId: plan.preset.id,
        validation: plan.validation,
      },
      { status: 400 }
    );
  }

  if (!p.providerName) {
    return apiError(req, "缺少 provider", "Missing provider", 400);
  }
  const isLocalVideo = p.providerName === "local-video";
  if (!isLocalVideo && !p.apiKey) {
    return apiError(
      req,
      "缺少 API Key，请先在设置中配置视频平台",
      "Missing API key — configure a video provider in settings first",
      400
    );
  }
  if (isLocalVideo && !configuredEndpoint) {
    return apiError(req, "缺少本地视频服务地址（baseUrl）", "Missing local video baseUrl", 400);
  }

  const provider = createProvider({
    name: p.providerName,
    apiKey: p.apiKey ?? "",
    baseUrl: configuredEndpoint,
    ...(isLocalVideo ? { extra: { modelId: plan.preset.modelId } } : {}),
  });

  const firstFrameUrl = plan.providerOptions.firstFrameUrl
    ? await toRemoteUsableImage(plan.providerOptions.firstFrameUrl)
    : undefined;
  const lastFrameUrl = plan.providerOptions.lastFrameUrl
    ? await toRemoteUsableImage(plan.providerOptions.lastFrameUrl)
    : undefined;
  const referenceImageUrls = plan.providerOptions.referenceImageUrls
    ? (await Promise.all(plan.providerOptions.referenceImageUrls.map(toRemoteUsableImage))).filter(
        (u): u is string => Boolean(u)
      )
    : undefined;

  const videoOptions = {
    ...(p.options ?? {}),
    ...plan.providerOptions,
    ...(firstFrameUrl ? { firstFrameUrl } : {}),
    ...(lastFrameUrl ? { lastFrameUrl } : {}),
    ...(referenceImageUrls?.length ? { referenceImageUrls } : {}),
    ...size,
  };

  const resolvedScriptId = script?.id ?? p.scriptId ?? "hero-shot";

  if (!provider.submitVideoTask || !provider.waitForTask) {
    const result = await provider.generateVideo(videoOptions);
    const saved = await persistFilm(p.projectId, resolvedScriptId, result.videoUrls?.[0], plan.preset.modelId);
    return NextResponse.json({
      ...saved,
      heroShotMode: true,
      presetId: plan.preset.id,
      taskId: result.taskId,
      modelId: result.modelId,
      seconds: plan.durationSeconds,
      validation: plan.validation,
    });
  }

  const { taskId, modelId } = await provider.submitVideoTask(videoOptions);
  const rowId = await recordAiTask({
    projectId: p.projectId,
    ...(script?.id ? { scriptId: script.id } : {}),
    provider: p.providerName,
    model: modelId,
    mediaType: "video",
    mode: plan.providerOptions.mode,
    prompt: plan.prompt,
    taskId,
  });

  try {
    const finalStatus = await provider.waitForTask(taskId, { interval: 5000 });
    const result = finalStatus.result;
    const videoUrl = result && "videoUrls" in result ? result.videoUrls?.[0] : undefined;
    if (!videoUrl) {
      await updateAiTask(rowId, { status: "unknown", error: "任务完成但未返回视频地址" });
      return NextResponse.json(
        {
          error: errText(req, "任务完成但未返回视频地址", "Task completed but returned no video URL"),
          heroShotMode: true,
          presetId: plan.preset.id,
          taskId,
          modelId,
          recoverable: true,
        },
        { status: 502 }
      );
    }
    await updateAiTask(rowId, { status: "completed", resultUrls: [videoUrl], error: null });
    const saved = await persistFilm(p.projectId, resolvedScriptId, videoUrl, modelId);
    return NextResponse.json({
      ...saved,
      heroShotMode: true,
      presetId: plan.preset.id,
      taskId,
      modelId,
      seconds: plan.durationSeconds,
      validation: plan.validation,
    });
  } catch (error) {
    const failed = error instanceof ProviderError && error.code === "TASK_FAILED";
    const message = error instanceof Error ? error.message : String(error);
    await updateAiTask(rowId, { status: failed ? "failed" : "unknown", error: message });
    return NextResponse.json(
      {
        error: failed
          ? message
          : errText(
              req,
              `${message}。任务 ID ${taskId} 已保存，请勿重复提交`,
              `${message}. Task ID ${taskId} has been saved — do not resubmit`
            ),
        heroShotMode: true,
        presetId: plan.preset.id,
        taskId,
        modelId,
        recoverable: !failed,
      },
      { status: failed ? 500 : 504 }
    );
  }
}
