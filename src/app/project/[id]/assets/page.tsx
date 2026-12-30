"use client";

import { useModelCatalog } from "@/lib/hooks/use-model-catalog";
import { ModelCatalogStatus } from "@/components/model-catalog-status";

import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import { LuZap, LuCheck, LuCircleX, LuImage, LuArrowRight, LuLoaderCircle, LuTriangleAlert, LuUpload, LuScissors } from "react-icons/lu";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LOCAL_SHOWCASE_IDS } from "@/lib/examples";
import { useSettingsStore, isProviderReady } from "@/lib/stores/settings-store";
import { mergeCustomModels, buildImageOptions, buildVideoOptions, filmVideoRequest, toEditVariant } from "@/lib/gen-params";
import type { FilmPreview } from "@/lib/storyboard-film";
import { useCharacterStore } from "@/lib/stores/project-store";
import type { Shot } from "@/lib/db/schema";
import { buildAssetRows, shouldOfferStockFill, needsImageModelWarning, nextChainKeyframe, type AssetItem, chainByDefault } from "@/lib/assets-view";
import { realMixFromRows, shotReality } from "@/lib/real-mix";
import { buildMotionPrompt } from "@/lib/motion-prompt";
import { keyframeInstantLine, keyframeStaticWarnings } from "@/lib/prompt-lint";
import { applyRetakePatch, RETAKE_SYMPTOMS, type RetakeSymptom } from "@/lib/retake-patch";
import {
  CAMERA_PRESETS,
  CAMERA_PRESET_CATEGORIES,
  getCameraPreset,
  cameraPresetPrompt,
  recommendedPresets,
  findPresetByPrompt,
  mixablePresets,
  mixCameraPrompt,
  type CameraPresetCategory,
} from "@/lib/camera-presets";
import { LOOK_PRESETS, getLookPreset, lookImageSuffix } from "@/lib/look-presets";
import { realFaceLine } from "@/lib/presenters";
import { modelSupportsLastFrame } from "@/lib/video-composer/transitions";
import {
  buildVideoControlPlan,
  sanitizeVideoControlSummary,
} from "@/lib/video-control-plan";
import type { GenerationControlSummary } from "@/lib/video-repair-plan";
import { ReferenceEditor } from "@/components/reference-editor";
import { useT, useLocale } from "@/lib/i18n";
import { LocalMaterialLibrary } from "./_components/local-material-library";
import { classifyMaterial, MATERIAL_ACCEPT, type PublicLocalMaterial } from "@/lib/material-library";
import { uploadLocalMaterial, type MaterialUploadProgress } from "@/lib/upload-local-material";
import { ProjectHeader } from "@/components/project-header";
import { ModelCapabilityPreflight } from "@/components/model-capability-preflight";
import {
  checkPromptConsistency,
  compileCreativePrompt,
  sanitizeCreativeIntent,
  sanitizeVisualBible,
  type CreativeIntent,
  type VisualBible,
} from "@/lib/production-system";

// shot type labels (label changed to i18n key in the assets namespace, resolved per locale)
const shotTypeLabels: Record<Shot["type"], { key: string; color: string }> = {
  hook: { key: "shotTypeHook", color: "bg-red-500/20 text-red-400" },
  pain_point: { key: "shotTypePainPoint", color: "bg-orange-500/20 text-orange-400" },
  product_reveal: { key: "shotTypeProductReveal", color: "bg-blue-500/20 text-blue-400" },
  demo: { key: "shotTypeDemo", color: "bg-green-500/20 text-green-400" },
  social_proof: { key: "shotTypeSocialProof", color: "bg-purple-500/20 text-purple-400" },
  cta: { key: "shotTypeCta", color: "bg-amber-500/20 text-amber-400" },
};

// platform info for the default image model (used when initiating generation requests)
interface ImageModelTarget {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl?: string;
  supportsAudio?: boolean;
}

// persisted cloud AI task row (from /api/ai/tasks, issue #16 recovery flow)
interface PendingAiTask {
  scriptId?: string | null;
  purpose?: string | null;
  resultUrls?: string[];
  id: string;
  shotId: number | null;
  provider: string;
  model: string;
  taskId: string;
  status: "submitted" | "processing" | "completed" | "failed" | "unknown";
  controlPlan?: GenerationControlSummary | null;
}

// shot types that "feature the product": when product fidelity is enabled, these AI shots use image-to-image (redraw with product photo to lock in the subject)
const PRODUCT_SHOT_TYPES = new Set(["product_reveal", "demo", "cta"]);

async function confirmMediaSpend(submit: (extra: Record<string, unknown>) => Promise<Response>, spendCapUsd: number, locale: string) {
  const res = await submit({ dryRun: true, spendCapUsd });
  const plan = await res.json();
  if (!res.ok) throw new Error(plan.error);
  const zh = locale === "zh";
  const unknown = typeof plan.estimatedUsd !== "number";
  const limit = spendCapUsd > 0 ? " $" + spendCapUsd : zh ? "未设置" : " none";
  if (!unknown && spendCapUsd > 0 && plan.estimatedUsd > spendCapUsd) {
    throw new Error(zh ? "预估费用超过单次上限，未提交。" : "Estimate exceeds your cap. Nothing submitted.");
  }
  const units = plan.duration ? plan.duration + "s" : plan.count + (zh ? " 张" : " images");
  const price = unknown ? (zh ? "无法预估，确认已核价并允许本次按实际用量收费？" : "Unknown rate. Have you checked it and agree to pay for actual usage?")
    : (zh ? "预估 $" : "Estimate $") + plan.estimatedUsd;
  if (!window.confirm([plan.endpoint, plan.model, plan.size, units].join(" · ") + "\n" +
    (zh ? "将向平台发送提示词及所选素材。单次上限" : "Send prompt and selected media to the provider. Limit") + limit + "\n" + price)) return;
  return { spendCapUsd, requestId: plan.requestId, confirmedPreviewKey: plan.previewKey, acknowledgeUnknownPrice: unknown };
}

export default function AssetsPage() {
  const t = useT("assets");
  const tc = useT("common");
  const tm = useT("materials");
  const locale = useLocale();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { providers, defaultImageModel, defaultVideoModel, customModels, imageParams, videoParams, llm, motionIntensity, setMotionIntensity, motionRealism, setMotionRealism, chainMode, setChainMode, visualLook, setVisualLook } = useSettingsStore();
  // beginner/director split: simple mode hides the director panel, the storyboard-grid button
  // and per-shot camera tooling — beginners see shots + generate, nothing else
  const spendCapUsd = useSettingsStore((st) => st.spendCapUsd);
  const uiMode = useSettingsStore((st) => st.uiMode);

  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [exampleCopy, setExampleCopy] = useState(false);
  const [referencePath, setReferencePath] = useState("");
  const [versions, setVersions] = useState<{ id: string; version: number }[]>([]);
  const [productImages, setProductImages] = useState<string[]>([]);
  // product fidelity: when AI generates shots featuring the product, use the original product photo as a reference for redrawing to prevent AI from altering the product (critical for commerce)
  const [productSafe, setProductSafe] = useState(true);
  // after image generation, automatically run image-to-video to produce real motion shots (i2v quality path, replacing fake Ken-Burns camera moves). Only active when a video model is configured.
  const [autoMotion, setAutoMotion] = useState(true);
  const [projectName, setProjectName] = useState("");
  // project type: topic (one-sentence-to-video without a product) uses the free stock library for automatic visuals
  const [contentType, setContentType] = useState<string>("");
  // project product category — unlocks the category physical-realism layers in the i2v motion prompt
  const [projectCategory, setProjectCategory] = useState<string>("");
  const [projectCreativeIntent, setProjectCreativeIntent] = useState<CreativeIntent>({ subject: "" });
  const [projectVisualBible, setProjectVisualBible] = useState<VisualBible>({ characterAnchors: [], productAnchors: [], wardrobeAnchors: [], environmentAnchors: [], lightingAnchors: [], forbiddenChanges: [] });
  // real tail frames of videos generated THIS session (shotId → extracted last-frame URL);
  // tail-chain mode starts the next shot from here for a pixel-continuous cut
  const lastFrameByShot = useRef(new Map<number, string>());
  // shots currently being converted to motion
  const [motionShots, setMotionShots] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isBatchGenerating, setIsBatchGenerating] = useState(false);
  // state for "auto-fill visuals (free stock)" feature
  const [isFillingStock, setIsFillingStock] = useState(false);
  const [stockMsg, setStockMsg] = useState<string | null>(null);
  // cloud paid tasks with unretrieved results (issue #16): submitted/processing/unknown rows
  // persisted server-side the moment the provider acknowledged the task
  const [pendingTasks, setPendingTasks] = useState<PendingAiTask[]>([]);
  const [resumingTasks, setResumingTasks] = useState<Set<string>>(new Set());
  const [taskMsg, setTaskMsg] = useState<string | null>(null);
  const [gatewayPreview, setGatewayPreview] = useState<string | null>(null);
  // per-shot camera editing (preset picker + inline free text): edits persist into the
  // selected script's shots via the scripts PATCH, so the next (re)generation uses them
  const [reuseRows, setReuseRows] = useState<{id: string; filePath: string; shotId: number; scriptId: string | null; scriptTitle?: string}[]>([]);
  const [reuseError, setReuseError] = useState("");
  const [reuseId, setReuseId] = useState("");
  const [reuseShot, setReuseShot] = useState("");
  const displayedScript = useRef("");
  const [scriptId, setScriptId] = useState<string>("");
  const [editingCameraShot, setEditingCameraShot] = useState<number | null>(null);
  const [cameraDraft, setCameraDraft] = useState("");
  const [savingCameraShot, setSavingCameraShot] = useState<number | null>(null);
  // storyboard grid: one generation renders all shots in a 3x3 grid → cells become keyframes
  const [isGridGenerating, setIsGridGenerating] = useState(false);
  const [gridNotice, setGridNotice] = useState<string | null>(null);
  // grid→film: one reference-to-video call turns all keyframes into a full multi-shot film
  const [isFilmGenerating, setIsFilmGenerating] = useState(false);
  const [filmNotice, setFilmNotice] = useState<{ text: string; url?: string } | null>(null);
  /** Priced dryRun awaiting confirmation — nothing has been billed while this is set */
  const [filmPlan, setFilmPlan] = useState<FilmPreview | null>(null);
  const [filmCapAck, setFilmCapAck] = useState(false);
  const filmNeedsCapAck = !!filmPlan && spendCapUsd > 0 && (!filmPlan.estimate || filmPlan.estimate.maxUsd > spendCapUsd);
  // on-camera presenter from the character library; their multi-view sheet rides the
  // grid and film passes as an identity reference so the person stops morphing
  const { characters: presenterLib } = useCharacterStore();
  const [presenterId, setPresenterId] = useState("");
  const presenterSheet = presenterLib.find((c) => c.id === presenterId)?.referenceImages?.[0];

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("filmReview") === "1") {
      setPresenterId(url.searchParams.get("presenter") || "");
      url.searchParams.delete("presenter");
      url.searchParams.delete("filmReview");
      window.history.replaceState(window.history.state, "", url);
      setFilmNotice({ text: t("filmGridReadyReview") });
    }
  }, [t]);

  const doneCount = assets.filter((a) => a.status === "done").length;
  const isReference = Boolean(assets[0]?.referenceCut);
  const canCompose = assets.length > 0 && assets.every((a) => a.status === "done" || Boolean(a.referenceCut?.productImage));
  const allDone = assets.length > 0 && doneCount === assets.length;
  // real/AI mix metering (duration-weighted) — Douyin tilts traffic toward hybrid content at ≥50% real
  const mix = realMixFromRows(assets);
  const enabledCatalogProviders = Object.entries(providers).filter(([name, p]) => isProviderReady(name, p)).map(([name, p]) => ({ name, apiKey: p.apiKey, baseUrl: p.baseUrl }));
  const catalog = useModelCatalog(enabledCatalogProviders);
  const [modelTarget, videoModelTarget] = useMemo((): [ImageModelTarget | null, ImageModelTarget | null] => {
    const enabled = Object.entries(providers).filter(([name, p]) => isProviderReady(name, p)).map(([name, p]) => ({ name, apiKey: p.apiKey, baseUrl: p.baseUrl }));
    const names = new Set(enabled.map((p) => p.name));
    const resolve = (type: "image" | "video", modelId: string) => {
      const model = mergeCustomModels(catalog.models.filter((item) => item.mediaType === type), customModels, type, names).find((item) => item.id === modelId);
      const provider = model && enabled.find((item) => item.name === model.provider);
      return model && provider ? { provider: provider.name, model: modelId, apiKey: provider.apiKey, baseUrl: provider.baseUrl, supportsAudio: model.supportsAudio } : null;
    };
    return [resolve("image", defaultImageModel), resolve("video", defaultVideoModel)];
  }, [providers, customModels, defaultImageModel, defaultVideoModel, catalog.models]);

  // when no image model is configured (modelTarget is null), offer key-free users a free stock fill entry point
  const offerStockFill = !loading && shouldOfferStockFill(assets, contentType, modelTarget !== null);
  // only show the "configure a model" warning when there are still AI shots that need generating (no warning once everything is ready, to avoid contradicting the "all done" state)
  const Tools = isReference ? "details" : "div";
  const showModelWarning = !isReference && !loading && needsImageModelWarning(assets, modelTarget !== null);

  // load real data: project info + selected script shots + resolve the provider for the default image model
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [projectRes, scriptsRes, assetsRes] = await Promise.all([
          fetch(`/api/project/${id}`),
          fetch(`/api/project/${id}/scripts`),
          fetch(`/api/project/${id}/assets?allScripts=1`),
        ]);

        const project = projectRes.ok ? await projectRes.json() : null;
        const scripts = scriptsRes.ok ? await scriptsRes.json() : [];
        const savedAssets = assetsRes.ok ? await assetsRes.json() : [];
        if (cancelled) return;

        const imgs: string[] = project && Array.isArray(project.productImages) ? project.productImages : [];
        if (project) {
          setProjectName(project.name ?? project.productName ?? "");
          setProductImages(imgs);
          setExampleCopy(LOCAL_SHOWCASE_IDS.includes(project.templateId));
          setReferencePath(project.sourceVideoUrl ?? "");
          setContentType(typeof project.contentType === "string" ? project.contentType : "");
          setProjectCategory(typeof project.productCategory === "string" ? project.productCategory : "");
          setProjectCreativeIntent(sanitizeCreativeIntent(project.creativeIntent));
          setProjectVisualBible(sanitizeVisualBible(project.visualBible));
          if (Array.isArray(project.productionWorkflow)) {
            const motionStage = project.productionWorkflow.find((stage: { id?: unknown }) => stage.id === "motion");
            if (motionStage) setAutoMotion(motionStage.enabled !== false);
          }
        }

        // use the selected script (fall back to the first one if none is marked selected)
        const selected = Array.isArray(scripts)
          ? scripts.find((s: { selected?: boolean }) => s.selected) ?? scripts[0]
          : null;

        if (!selected || !Array.isArray(selected.shots) || selected.shots.length === 0) {
          setAssets([]);
          setLoadError(t("errorNoScript"));
          return;
        }
        // remember which script row the view came from — camera edits PATCH back into it
        setVersions(scripts.filter((s: {shots?: Shot[]}) => s.shots?.[0]?.referenceCut));
        displayedScript.current = selected.id;
        setScriptId(selected.id);
        lastFrameByShot.current.clear();
        setReuseRows((Array.isArray(savedAssets) ? savedAssets : []).filter(row => row.scriptId !== selected.id && row.filePath && row.status === "done").map(row => ({ ...row, scriptTitle: scripts.find((script: {id:string}) => script.id === row.scriptId)?.title })));

        // selected script shots + persisted assets → view rows (shared pure function used by "refresh after filling visuals")
        const rows = buildAssetRows(selected.shots as Shot[], Array.isArray(savedAssets) ? savedAssets.filter(row => row.scriptId === selected.id) : [], imgs);
        for (const row of rows) if (row.lastFrameUrl) lastFrameByShot.current.set(row.shotId, row.lastFrameUrl);
        setAssets(rows);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : t("errorLoadFailed"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, t]);

  // re-fetch project / scripts / assets and rebuild view rows (refresh thumbnails after filling visuals, reuses the same pure function)
  const reloadAssets = useCallback(async () => {
    const [projectRes, scriptsRes, assetsRes] = await Promise.all([
      fetch(`/api/project/${id}`),
      fetch(`/api/project/${id}/scripts`),
      fetch(`/api/project/${id}/assets?allScripts=1`),
    ]);
    const project = projectRes.ok ? await projectRes.json() : null;
    const scripts = scriptsRes.ok ? await scriptsRes.json() : [];
    const savedAssets = assetsRes.ok ? await assetsRes.json() : [];
    const imgs: string[] = project && Array.isArray(project.productImages) ? project.productImages : [];
    const selected = Array.isArray(scripts)
      ? scripts.find((s: { selected?: boolean }) => s.selected) ?? scripts[0]
      : null;
    if (selected && Array.isArray(selected.shots)) {
      setVersions(scripts.filter((s: {shots?: Shot[]}) => s.shots?.[0]?.referenceCut));
      displayedScript.current = selected.id;
      setScriptId(selected.id);
        lastFrameByShot.current.clear();
        setReuseRows((Array.isArray(savedAssets) ? savedAssets : []).filter(row => row.scriptId !== selected.id && row.filePath && row.status === "done").map(row => ({ ...row, scriptTitle: scripts.find((script: {id:string}) => script.id === row.scriptId)?.title })));
      const rows = buildAssetRows(selected.shots as Shot[], Array.isArray(savedAssets) ? savedAssets.filter(row => row.scriptId === selected.id) : [], imgs);
      for (const row of rows) if (row.lastFrameUrl) lastFrameByShot.current.set(row.shotId, row.lastFrameUrl);
      setAssets(rows);
    }
  }, [id]);

  // persist a per-shot camera edit into the selected script (scripts PATCH whitelists `camera`),
  // then mirror it into the view rows so the next generateMotion call picks it up immediately
  const saveCamera = useCallback(
    async (shotId: number, text: string) => {
      const trimmed = text.trim();
      setEditingCameraShot(null);
      const current = assets.find((a) => a.shotId === shotId);
      if (!scriptId || trimmed === (current?.camera ?? "")) return;
      setSavingCameraShot(shotId);
      try {
        const res = await fetch(`/api/project/${id}/scripts`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scriptId, shotTexts: [{ shotId, camera: trimmed }] }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.error || t("cameraSaveFailed"));
        }
        setAssets((prev) => prev.map((a) => (a.shotId === shotId ? { ...a, camera: trimmed || undefined } : a)));
      } catch (e) {
        setAssets((prev) =>
          prev.map((a) => (a.shotId === shotId ? { ...a, error: e instanceof Error ? e.message : t("cameraSaveFailed") } : a))
        );
      } finally {
        setSavingCameraShot(null);
      }
    },
    [assets, scriptId, id, t]
  );

  // Apply a named camera preset; sentence language follows the script.
  const applyCameraPreset = useCallback(
    (shotId: number, presetId: string) => {
      const preset = getCameraPreset(presetId);
      const asset = assets.find((a) => a.shotId === shotId);
      if (!preset || !asset) return;
      void saveCamera(shotId, cameraPresetPrompt(preset, `${asset.camera ?? ""}${asset.description ?? ""}`));
    },
    [assets, saveCamera]
  );

  // Combine the currently applied preset with a second compatible move.
  // Only offered while the camera text exactly equals a preset sentence — after mixing it
  // no longer does, which naturally caps the stack at two moves.
  const applyCameraMix = useCallback(
    (shotId: number, basePresetId: string, overlayPresetId: string) => {
      const base = getCameraPreset(basePresetId);
      const overlay = getCameraPreset(overlayPresetId);
      const asset = assets.find((a) => a.shotId === shotId);
      if (!base || !overlay || !asset) return;
      const mixed = mixCameraPrompt(base, overlay, `${asset.camera ?? ""}${asset.description ?? ""}`);
      if (mixed) void saveCamera(shotId, mixed);
    },
    [assets, saveCamera]
  );

  // one-click "auto-fill visuals (free stock)": pull visuals from the free stock library (keyless Openverse images) shot-by-shot using search terms.
  // no image generation key required — this is the key step in the zero-barrier "one-sentence topic video" closed loop.
  // per-shot local image/video upload: a single hidden input, click sets the target shot; onChange uploads
  // then persists as that shot's asset. This unblocks user_upload shots (which had no action = dead end)
  // and lets users replace an AI/stock visual with their own footage.
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadShot = useRef<number | null>(null);
  const [uploadingShot, setUploadingShot] = useState<number | null>(null);
  const shotUploadAbort = useRef<AbortController | null>(null);
  const [shotUploadProgress, setShotUploadProgress] = useState<MaterialUploadProgress | null>(null);
  const [materialLibraryRevision, setMaterialLibraryRevision] = useState(0);
  useEffect(() => () => { shotUploadAbort.current?.abort(); }, [id]);
  const applyLocalMaterial = async (material: PublicLocalMaterial, shotId: number) => {
    const res = await fetch(`/api/project/${id}/assets`, {
      method: "POST", headers: { "Content-Type": "application/json", "Accept-Language": locale },
      body: JSON.stringify({ scriptId, shotId, sourceUrl: material.url, type: "user_upload", provider: "local", prompt: [material.originalName, ...material.tags].join(" ") }),
    });
    if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(data.error || t("uploadFailed")); }
    await reloadAssets();
  };
  const openUploadFor = (shotId: number) => {
    pendingUploadShot.current = shotId;
    uploadInputRef.current?.click();
  };
  const onUploadFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const shotId = pendingUploadShot.current;
    e.target.value = ""; // allow re-picking the same file later
    if (!file || shotId == null || shotUploadAbort.current) return;
    const controller = new AbortController(); shotUploadAbort.current = controller;
    setUploadingShot(shotId);
    try {
      if (classifyMaterial(file.name)) {
        const { material } = await uploadLocalMaterial(id, file, { locale, signal: controller.signal, onProgress: setShotUploadProgress });
        controller.signal.throwIfAborted();
        setMaterialLibraryRevision((value) => value + 1);
        await applyLocalMaterial(material, shotId);
      } else {
        // Preserve the existing GIF / SVG / BMP image-only path.
        const fd = new FormData(); fd.append("files", file); fd.append("projectId", id);
        const up = await fetch("/api/upload", { method: "POST", body: fd, signal: controller.signal });
        const data = await up.json().catch(() => ({}));
        if (!up.ok || !data.paths?.[0]) throw new Error(data.error || t("uploadFailed"));
        const res = await fetch(`/api/project/${id}/assets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scriptId, shotId, sourceUrl: data.paths[0], type: "user_upload" }) });
        if (!res.ok) throw new Error(t("uploadFailed"));
        await reloadAssets();
      }
    } catch (err) {
      setStockMsg(controller.signal.aborted ? tm("cancelled") : err instanceof Error ? err.message : t("uploadFailed"));
    } finally {
      shotUploadAbort.current = null; setShotUploadProgress(null);
      setUploadingShot(null);
      pendingUploadShot.current = null;
    }
  };

  const fillStock = useCallback(async (localOnly = false) => {
    if (isFillingStock) return;
    setIsFillingStock(true);
    setStockMsg(null);
    try {
      const res = await fetch(`/api/project/${id}/stock-fill`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // free sources are primarily Openverse images (video sources require a Pexels/Pixabay key, to be integrated in settings later)
        // llmConfig opt-in: semantic rerank picks the best-matching footage per shot (heuristic fallback inside the route)
        body: JSON.stringify({
          scriptId, source: localOnly ? "local" : "all",
          mediaType: localOnly ? "auto" : "image",
          ...(!localOnly && llm.baseUrl && llm.model ? { llmConfig: { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model } } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("stockFillFailed"));
      await reloadAssets();
      setStockMsg(
        t("stockFilledMsg", { filled: data.filled ?? 0, total: data.total ?? 0 }) +
          (data.sameSourceHits ? t("stockSameSourceMsg", { n: data.sameSourceHits }) : "") +
          // fallback transparency: name the shots that got generic filler footage so the user knows
          // exactly which ones to swap, instead of discovering off-topic visuals in the final video
          (Array.isArray(data.universalFallbacks) && data.universalFallbacks.length
            ? t("stockUniversalFallbackMsg", { shots: data.universalFallbacks.join("、") })
            : "") +
          (Array.isArray(data.unmatchedShots) && data.unmatchedShots.length
            ? t("stockUnmatchedMsg", { shots: data.unmatchedShots.join("、") })
            : "")
      );
    } catch (e) {
      setStockMsg(e instanceof Error ? e.message : t("stockFillFailed"));
    } finally {
      setIsFillingStock(false);
    }
  }, [scriptId, id, isFillingStock, reloadAssets, t, llm.baseUrl, llm.apiKey, llm.model]);

  // load cloud tasks whose results were never retrieved (issue #16) so the user can
  // recover a paid task instead of resubmitting (and paying again)
  const reloadPendingTasks = useCallback(async () => {
    try {
      const res = await fetch(`/api/ai/tasks?projectId=${id}&active=1`);
      if (!res.ok) return;
      const rows = await res.json();
      if (Array.isArray(rows)) setPendingTasks(rows.filter((row: PendingAiTask) => !row.scriptId || row.scriptId === scriptId));
    } catch {
      // recovery UI is best-effort; never block the page on it
    }
  }, [id, scriptId]);

  useEffect(() => {
    reloadPendingTasks();
  }, [reloadPendingTasks]);

  // save a generated video as the shot's asset (shared by the normal flow and task recovery).
  // keyframeUrl = the static first frame the i2v ran from: persisted as thumbnailPath so the
  // keyframe survives the upsert — it powers the per-shot motion re-run and keyframe chaining
  const saveVideoAsset = useCallback(
    async (shotId: number, url: string, prompt: string | undefined, provider: string, model: string, keyframeUrl?: string, generationPlan?: GenerationControlSummary | null, providerTaskId?: string) => {
      const saveRes = await fetch(`/api/project/${id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scriptId, providerTaskId, shotId, type: "ai_generate", sourceUrl: url, prompt, provider, model,
          ...(keyframeUrl && { thumbnailPath: keyframeUrl }),
          ...(generationPlan && { generationPlan }),
        }),
      });
      if (!saveRes.ok) throw new Error((await saveRes.json()).error || t("taskResumeFailed"));
      if (displayedScript.current !== scriptId) return;
      let savedUrl = url;
      let savedLastFrame: string | undefined;
      if (saveRes.ok) {
        const saved = await saveRes.json();
        if (saved.filePath) savedUrl = saved.filePath;
        // the server extracted this clip's REAL last frame — remember it for tail-chaining
        if (typeof saved.lastFrameUrl === "string") {
          savedLastFrame = saved.lastFrameUrl;
          lastFrameByShot.current.set(shotId, saved.lastFrameUrl);
        }
      }
      setAssets((prev) =>
        prev.map((a) =>
          a.shotId === shotId
            ? {
                ...a,
                status: "done",
                thumbnailUrl: keyframeUrl ?? savedUrl,
                isVideo: true,
                keyframeUrl,
                lastFrameUrl: savedLastFrame ?? a.lastFrameUrl,
                generationPlan: generationPlan ?? a.generationPlan,
                error: undefined,
              }
            : a
        )
      );
    },
    [id, scriptId, t]
  );

  // resume a persisted cloud task: query (and wait for) its status, then save the result
  const resumeTask = useCallback(
    async (task: PendingAiTask) => {
      if (!task.scriptId && task.shotId != null) {
        if (!scriptId || !window.confirm(locale === "zh" ? "将此历史任务绑定到当前脚本的同号分镜，再恢复结果？" : "Assign this legacy task to the matching shot in the current script before recovering?")) return;
        const response = await fetch("/api/ai/tasks", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rowId: task.id, projectId: id, scriptId }) });
        if (!response.ok) { setTaskMsg((await response.json()).error); return; }
        task = await response.json();
      }
      const attachReplica = task.purpose === "replicate" && !task.taskId;
      const taskId = attachReplica || (["muxgate", "openrouter", "lxmone"].includes(task.provider) && !task.taskId)
        ? window.prompt(locale === "zh" ? "请填写在原平台核对过的订单号，以恢复已有任务。" : "Enter the existing task ID verified in your provider history.")?.trim()
        : task.taskId;
      if (!taskId) return;
      const prov = providers[task.provider];
      if (!prov?.apiKey) {
        setTaskMsg(t("errorNoVideoModel"));
        return;
      }
      setResumingTasks((prev) => new Set(prev).add(task.id));
      setTaskMsg(null);
      try {
        const res = await fetch("/api/ai/video/task", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            purpose: task.purpose, provider: task.provider,
            apiKey: prov.apiKey,
            baseUrl: prov.baseUrl,
            taskId, attachReplica, projectId: id, rowId: task.id,
            wait: true,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("taskResumeFailed"));
        if (data.status === "simulated") {
          setGatewayPreview(data.previewUrls?.[0] || null);
          await reloadPendingTasks();
          return;
        }
        if (data.compositionId && task.purpose === "replicate") {
          router.push(`/project/${id}/export`);
          return;
        }
        if (data.status === "completed" && data.videoUrls?.[0]) {
          if (task.controlPlan && "kind" in task.controlPlan && task.controlPlan.kind === "repair") {
            const finalizeRes = await fetch(`/api/project/${id}/repair`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "finalize", plan: task.controlPlan, resultUrl: data.videoUrls[0] }),
            });
            const finalized = await finalizeRes.json();
            if (!finalizeRes.ok) throw new Error(finalized.error || t("taskResumeFailed"));
            await reloadAssets();
          } else if (task.shotId != null) {
            const asset = assets.find((a) => a.shotId === task.shotId);
            // best-effort keyframe provenance: the task was submitted from the shot's static frame
            const keyframe = asset && !asset.isVideo ? asset.thumbnailUrl : asset?.keyframeUrl;
            await saveVideoAsset(task.shotId, data.videoUrls[0], asset?.prompt, task.provider, task.model, keyframe, task.controlPlan, task.scriptId ? taskId : undefined);
          }
          setTaskMsg(t("taskResumeDone"));
        } else if (data.status === "failed" || data.status === "cancelled") {
          setTaskMsg(`${t("taskResumeFailed")}${data.error ? `: ${data.error}` : ""}`);
        } else {
          setTaskMsg(t("taskResumeProcessing"));
        }
        await reloadPendingTasks();
      } catch (e) {
        setTaskMsg(e instanceof Error ? e.message : t("taskResumeFailed"));
      } finally {
        setResumingTasks((prev) => {
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        });
      }
    },
    [providers, assets, scriptId, locale, saveVideoAsset, reloadAssets, reloadPendingTasks, id, router, t]
  );

  // convert to motion shot: use the already-generated image for this shot as the first frame, call the image-to-video model, and save the result as the shot's asset (video).
  // Keyframe chaining: when the next shot's static keyframe exists and the model
  // supports a pinned last frame, the clip ends by flowing into the next scene — the transition is
  // generated inside the clip, and the composer's hard concat becomes seamless.
  const generateMotion = useCallback(
    async (shotId: number, firstFrameOverride?: string, lastFrameOverride?: string | null, retake?: RetakeSymptom) => {
      const asset = assets.find((a) => a.shotId === shotId);
      if (asset?.referenceCut?.locked) return;
      // prefer the freshly passed URL for the first frame: during auto-chaining React state hasn't updated yet, so the thumbnailUrl in the closure is stale
      const firstFrame = firstFrameOverride || asset?.thumbnailUrl;
      if (!firstFrame) return;
      if (!videoModelTarget) {
        setAssets((prev) =>
          prev.map((a) => (a.shotId === shotId ? { ...a, error: t("errorNoVideoModel") } : a))
        );
        return;
      }
      // chain target: explicit override wins (null = explicitly no chain); otherwise the next shot's static keyframe
      const chainFrame =
        videoModelTarget.provider === "muxgate" || chainMode !== "pin" || lastFrameOverride === null || !modelSupportsLastFrame(videoModelTarget.model)
          ? undefined
          : lastFrameOverride ??
            // demo-type shots skip auto-chaining (their ending IS the content); explicit override still chains
            (chainByDefault(asset?.type) ? nextChainKeyframe(assets, shotId) : undefined);
      // tail mode: the previous shot's REAL last frame (extracted server-side after its save)
      // becomes this shot's first frame — pixel-continuous seam; falls back to own keyframe
      let tailFirstFrame: string | undefined;
      if (chainMode === "tail" && !firstFrameOverride) {
        const idx = assets.findIndex((a) => a.shotId === shotId);
        const prev = idx > 0 ? assets[idx - 1] : undefined;
        if (prev) tailFirstFrame = prev.lastFrameUrl ?? lastFrameByShot.current.get(prev.shotId);
      }
      const effectiveFirstFrame = tailFirstFrame ?? firstFrame;
      setMotionShots((prev) => new Set(prev).add(shotId));
      // Motion prompt, not the static image prompt: the first frame already fixes the
      // composition — the text's job is camera path + subject action + fidelity constraints
      const motionPrompt = buildMotionPrompt({
        shotType: asset?.type,
        camera: asset?.camera,
        description: asset?.description,
        productShot: asset?.visualSource === "product_image" || PRODUCT_SHOT_TYPES.has(asset?.type ?? ""),
        chainToNext: !!chainFrame,
        intensity: motionIntensity,
        personShot: !!asset?.characterId,
        // a character WITH a line is a talking shot: mid-conversation direction + rotating
        // behavior beats (seeded by shot position so a batch never repeats the same gestures)
        talking: !!asset?.characterId && !!asset?.voiceover?.trim(),
        beatSeed: assets.findIndex((a) => a.shotId === shotId),
        // global look: short lighting anchor keeps the palette from drifting through the i2v pass;
        // "real"-family looks also prepend their camera-identity opener (front tokens weigh most)
        look: getLookPreset(visualLook)?.motion,
        opener: getLookPreset(visualLook)?.opener,
        // category physical-realism layers (tier is a user single-select; "auto" by default)
        category: projectCategory,
        realism: motionRealism,
      });
      // diagnosis retake (user-initiated, billed): patch exactly ONE dimension onto the prompt.
      // Base = the freshly rebuilt prompt — deterministic, so with unchanged settings it equals
      // what the previous submit sent, and the patch is the only difference.
      const projectDirection = compileCreativePrompt({
        ...projectCreativeIntent,
        continuity: [...(projectCreativeIntent.continuity ?? []), ...projectVisualBible.characterAnchors, ...projectVisualBible.wardrobeAnchors, ...projectVisualBible.environmentAnchors, ...projectVisualBible.lightingAnchors],
        productConstraints: [...(projectCreativeIntent.productConstraints ?? []), ...projectVisualBible.productAnchors],
      });
      let finalPrompt = projectDirection.prompt ? `${motionPrompt}. Project direction: ${projectDirection.prompt}` : motionPrompt;
      if (retake) {
        const patched = applyRetakePatch(finalPrompt, retake);
        finalPrompt = patched.prompt;
        setTaskMsg(t("retakeApplied", { change: locale === "zh" ? patched.change.zh : patched.change.en }));
      }
      const assetIndex = assets.findIndex((item) => item.shotId === shotId);
      const previousAsset = assetIndex > 0 ? assets[assetIndex - 1] : undefined;
      const previousTail = previousAsset?.lastFrameUrl ?? (previousAsset ? lastFrameByShot.current.get(previousAsset.shotId) : undefined);
      const characterReference = asset?.characterId
        ? presenterLib.find((character) => character.id === asset.characterId)?.referenceImages?.[0] ?? presenterSheet
        : undefined;
      const productReference = productSafe && (asset?.visualSource === "product_image" || PRODUCT_SHOT_TYPES.has(asset?.type ?? ""))
        ? (asset?.referenceCut?.productImage ?? productImages[0])
        : undefined;
      const controlPlan = buildVideoControlPlan({
        provider: videoModelTarget.provider,
        modelId: videoModelTarget.model,
        supportsAudio: videoModelTarget.supportsAudio,
        firstFrameUrl: effectiveFirstFrame,
        lastFrameUrl: chainFrame,
        characterReferenceUrl: characterReference,
        productReferenceUrl: productReference,
        continuityReferenceUrl: previousTail,
        voiceover: asset?.voiceover,
        speakerVisible: Boolean(asset?.characterId),
        description: asset?.description,
        locale,
      });
      if (controlPlan.promptSuffix) finalPrompt = `${finalPrompt}. ${controlPlan.promptSuffix}`;
      const consistencyFailure = checkPromptConsistency(finalPrompt, projectVisualBible).find((issue) => issue.severity === "fail");
      if (consistencyFailure) {
        setAssets((prev) => prev.map((item) => item.shotId === shotId ? { ...item, error: t("visualBibleBlocked", { anchor: consistencyFailure.anchor }) } : item));
        setMotionShots((prev) => { const next = new Set(prev); next.delete(shotId); return next; });
        return;
      }
      // per-shot duration: the composer's slot follows the script duration (voice-fitted), and the
      // composer trims overshoot from the TAIL — which would cut a chained ending. Round to the
      // model's supported range instead of always sending the global 5s default.
      const videoOptions = buildVideoOptions(videoParams);
      if (projectDirection.negativePrompt) {
        videoOptions.negativePrompt = [videoOptions.negativePrompt, projectDirection.negativePrompt].filter(Boolean).join(", ");
      }
      if (asset?.duration) {
        videoOptions.duration = Math.min(15, Math.max(4, Math.round(asset.duration)));
      }
      if (controlPlan.audioMode === "native") {
        videoOptions.audioEnabled = true;
        if (asset?.voiceover?.trim()) videoOptions.voiceover = asset.voiceover.trim();
        if (controlPlan.audioPrompt) videoOptions.audioPrompt = controlPlan.audioPrompt;
      }
      const referenceImageUrls = controlPlan.referenceInputs.filter((item) => item.mediaType === "image").map((item) => item.url);
      const referenceVideoUrls = controlPlan.referenceInputs.filter((item) => item.mediaType === "video").map((item) => item.url);
      const referenceAudioUrls = controlPlan.referenceInputs.filter((item) => item.mediaType === "audio").map((item) => item.url);
      const controlSummary = sanitizeVideoControlSummary(controlPlan);
      try {
        const request = {
            provider: videoModelTarget.provider,
            model: videoModelTarget.model,
            apiKey: videoModelTarget.apiKey,
            baseUrl: videoModelTarget.baseUrl,
            mode: controlPlan.mode,
            prompt: finalPrompt,
            ...(controlPlan.firstFrameUrl && { imageUrl: controlPlan.firstFrameUrl }),
            ...(controlPlan.lastFrameUrl && { lastImageUrl: controlPlan.lastFrameUrl }),
            ...(referenceImageUrls.length && { referenceImageUrls }),
            ...(referenceVideoUrls.length && { referenceVideoUrls }),
            ...(referenceAudioUrls.length && { referenceAudioUrls }),
            ...(controlSummary && { controlPlan: controlSummary }),
            // issue #16: identify the task server-side so the paid task ID is persisted
            // against this project/shot and stays recoverable after timeout or restart
            projectId: id,
            scriptId,
            shotId,
            // user-defined video parameters (aspect ratio / resolution / duration / frame rate / motion / seed / negative prompt)
            options: videoOptions,
        };
        const submit = (extra: Record<string, unknown>) => fetch("/api/ai/video", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept-Language": locale },
          body: JSON.stringify({ ...request, ...extra }),
        });
        if (exampleCopy && !["muxgate", "openrouter", "lxmone", "local-video"].includes(request.provider)) {
          const destination = request.provider + " · " + request.model;
          if (!window.confirm(locale === "zh"
            ? destination + "\\n此步骤会将商品图和提示词发给外部模型，可能收费。请先向服务商核价。确认提交？"
            : destination + "\\nThis sends your photo and prompt to an external model and may cost money. Have you checked the rate and want to continue?")) return;
        }
        let confirmation = {};
        if (request.provider === "openrouter" || request.provider === "lxmone") {
          const review = await confirmMediaSpend(submit, spendCapUsd, locale);
          if (!review) return;
          confirmation = review;
        }
        if (request.provider === "muxgate") {
          const response = await submit({ dryRun: true, spendCapUsd });
          const preview = await response.json();
          if (!response.ok) throw new Error(preview.error || t("errorImageToVideoFailed"));
          const estimate = typeof preview.estimatedUsd === "number" ? "$" + preview.estimatedUsd : (locale === "zh" ? "未知，请向网关核价" : "Unknown, check gateway rates");
          const limit = spendCapUsd > 0 ? "$" + spendCapUsd : (locale === "zh" ? "未设置" : "None");
          const summary = [preview.endpoint, preview.model, preview.size, preview.duration + "s"].join(" · ");
          const text = preview.simulated
            ? (locale === "zh" ? "模拟运行，不会替换素材。继续？" : "Simulation only. Your footage will not change. Continue?")
            : (locale === "zh" ? "即将发给网关一张首帧和提示词。预估 " + estimate + "，单次上限 " + limit + "。确认提交？"
              : "Send one frame and the prompt to the gateway? Estimate " + estimate + ", limit " + limit + ".");
          if (!window.confirm(summary + "\\n" + text)) return;
          confirmation = { spendCapUsd, requestId: preview.requestId, confirmedPreviewKey: preview.previewKey };
        }
        const res = await submit(confirmation);
        const data = await res.json();
        if (data.status === "simulated") {
          setGatewayPreview(data.previewUrls?.[0] || null);
          return;
        }
        if (!res.ok) {
          // the paid task may already exist in the cloud — surface its ID and the recovery
          // path instead of a bare failure that invites a duplicate (billed) resubmit
          if (data.rowId || data.taskId) await reloadPendingTasks();
          if (data.taskId) {
            throw new Error(
              t("errorWithTaskId", { msg: data.error || t("errorImageToVideoFailed"), taskId: data.taskId })
            );
          }
          throw new Error(data.error || t("errorImageToVideoFailed"));
        }
        const url = data.videoUrls?.[0];
        if (!url) throw new Error(t("errorEmptyResult"));
        // save as this shot's asset (video will be downloaded locally); compose processes it as a video clip (including native audio track detection).
        // Persist the motion prompt actually sent AND the source keyframe (provenance + re-run/chaining)
        await saveVideoAsset(shotId, url, finalPrompt, videoModelTarget.provider, data.modelId || videoModelTarget.model, effectiveFirstFrame, controlSummary, data.taskId && data.recoveryRecorded ? data.taskId : undefined);
      } catch (e) {
        setAssets((prev) =>
          prev.map((a) => (a.shotId === shotId ? { ...a, error: e instanceof Error ? e.message : t("errorImageToVideoFailed") } : a))
        );
      } finally {
        setMotionShots((prev) => {
          const next = new Set(prev);
          next.delete(shotId);
          return next;
        });
      }
    },
    [assets, videoModelTarget, id, scriptId, videoParams, spendCapUsd, exampleCopy, motionIntensity, motionRealism, chainMode, projectCategory, projectCreativeIntent, projectVisualBible, visualLook, productSafe, productImages, presenterLib, presenterSheet, saveVideoAsset, reloadPendingTasks, t, locale]
  );

  // actually generate a single asset. Returns the saved static keyframe URL (undefined on failure) so
  // the batch flow can run a second keyframe-chained motion pass without re-reading stale React state.
  const generateOne = useCallback(
    async (shotId: number, opts?: { skipMotion?: boolean; referenceFrame?: string }): Promise<string | undefined> => {
      const asset = assets.find((a) => a.shotId === shotId);
      if (!asset || asset.referenceCut?.locked) return undefined;
      const productRef = asset.referenceCut?.productImage ?? productImages[0];

      // product image shot: use the product photo directly, no AI call needed (persisted for the composer to read)
      if (asset.visualSource === "product_image") {
        const photo = productImages[0];
        if (!photo) return undefined;
        try {
          const response = await fetch(`/api/project/${id}/assets`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ scriptId, shotId, type: "product_image", sourceUrl: photo }),
          });
          if (!response.ok) throw new Error((await response.json()).error || t("taskResumeFailed"));
          if (displayedScript.current !== scriptId) return undefined;
          setAssets(prev => prev.map(row => row.shotId === shotId ? { ...row, status: "done", thumbnailUrl: photo } : row));
          if (!opts?.skipMotion && autoMotion && videoModelTarget) await generateMotion(shotId, photo);
          return photo;
        } catch (error) {
          if (displayedScript.current === scriptId) setAssets(prev => prev.map(row => row.shotId === shotId
            ? { ...row, error: error instanceof Error ? error.message : t("taskResumeFailed") } : row));
          return undefined;
        }
      }

      // AI-generated shot: requires a default image model to be configured
      if (!modelTarget) {
        setAssets((prev) =>
          prev.map((a) =>
            a.shotId === shotId
              ? { ...a, status: "failed", error: t("errorNoImageModel") }
              : a
          )
        );
        return undefined;
      }

      setAssets((prev) => prev.map((a) => (a.shotId === shotId ? { ...a, status: "generating", error: undefined } : a)));

      // product fidelity: AI shot featuring product + product image available + toggle on → redraw with product image (image-to-image, locks in the product subject)
      const useProductSafe =
        (productSafe || Boolean(opts?.referenceFrame)) && !!productRef && PRODUCT_SHOT_TYPES.has(asset.type);
      const genModel = useProductSafe ? toEditVariant(modelTarget.model) : modelTarget.model;
      const genMode = useProductSafe ? "image-to-image" : "text-to-image";
      if (opts?.referenceFrame && !(modelTarget.provider === "atlas-cloud" || modelTarget.provider === "volcengine" || modelTarget.provider === "imagineart" || modelTarget.provider === "openrouter" ||
          (modelTarget.provider === "lxmone" && genModel === "seedream-5.5") ||
          (modelTarget.provider === "openai" && genModel.startsWith("gpt-image")) ||
          (modelTarget.provider === "fal-ai" && (genModel.includes("/edit") || genModel.includes("/image-to-image") || genModel.includes("/flare/"))))) {
        setAssets((prev) => prev.map((a) => a.shotId === shotId ? { ...a, error: locale === "en" ? "Choose an image model with multi-reference editing." : "请先选择支持多图编辑的图像模型。" } : a));
        return undefined;
      }
      const basePrompt = opts?.referenceFrame
        ? `${asset.prompt || asset.description}。图1是要展示的商品，保持外形、包装和文字。图2只参考景别、构图与光位，不复制其中的人物、商品、文字或标识。`
        : asset.prompt || asset.description;
      // cast shots: pin the anti-"AI face" realism constraint onto the keyframe too,
      // so the person is ordinary-looking from the very first frame the i2v runs on
      const castSuffix = asset.characterId ? `。${realFaceLine(basePrompt)}` : "";
      // global look: one lighting/palette block across every keyframe keeps shots in one video
      // from drifting between styles (the LLM improvises style words per shot otherwise)
      const lookText = lookImageSuffix(visualLook, basePrompt);
      const lookSuffix = lookText ? `。${lookText}` : "";
      // frame-position directive: a keyframe is the frozen instant JUST BEFORE the action,
      // holding visible potential energy — gives the i2v pass a beat to play out instead of
      // animating an already-completed pose
      const frameSuffix = `。${keyframeInstantLine(basePrompt)}`;
      const shotPrompt = useProductSafe
        ? `${basePrompt}。严格保持商品的外观、包装、颜色、logo 和文字完全不变，只重绘符合描述的场景、背景与光线。${castSuffix}${lookSuffix}${frameSuffix}`
        : `${basePrompt}${castSuffix}${lookSuffix}${frameSuffix}`;
      const projectDirection = compileCreativePrompt({
        ...projectCreativeIntent,
        continuity: [...(projectCreativeIntent.continuity ?? []), ...projectVisualBible.characterAnchors, ...projectVisualBible.wardrobeAnchors, ...projectVisualBible.environmentAnchors, ...projectVisualBible.lightingAnchors],
        productConstraints: [...(projectCreativeIntent.productConstraints ?? []), ...projectVisualBible.productAnchors],
      });
      const genPrompt = projectDirection.prompt ? `${shotPrompt}. Project direction: ${projectDirection.prompt}` : shotPrompt;
      const consistencyFailure = checkPromptConsistency(genPrompt, projectVisualBible).find((issue) => issue.severity === "fail");
      if (consistencyFailure) {
        setAssets((prev) => prev.map((item) => item.shotId === shotId ? { ...item, status: "failed", error: t("visualBibleBlocked", { anchor: consistencyFailure.anchor }) } : item));
        return undefined;
      }

      try {
        const submit = (extra: Record<string, unknown>) => fetch("/api/ai/image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: id, scriptId, shotId,
            provider: modelTarget.provider,
            model: genModel,
            ...extra,
            apiKey: modelTarget.apiKey,
            baseUrl: modelTarget.baseUrl,
            mode: genMode,
            prompt: genPrompt,
            ...(opts?.referenceFrame ? { imageUrls: [productRef, opts.referenceFrame] } : useProductSafe ? { imageUrl: productRef } : {}),
            // user-defined image parameters (aspect ratio → dimensions / count / steps / guidance / seed / negative prompt)
            options: (() => {
              const options = buildImageOptions(imageParams);
              if (projectDirection.negativePrompt) options.negativePrompt = [options.negativePrompt, projectDirection.negativePrompt].filter(Boolean).join(", ");
              return options;
            })(),
          }),
        });
        const confirmation = ["openrouter", "lxmone"].includes(modelTarget.provider) ? await confirmMediaSpend(submit, spendCapUsd, locale) : {};
        if (!confirmation) {
          setAssets(prev => prev.map(a => a.shotId === shotId ? asset : a));
          return undefined;
        }
        const res = await submit(confirmation);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("errorGenerateFailed"));
        const url = data.imageUrls?.[0];
        if (!url) throw new Error(t("errorEmptyResult"));
        // persist to database (remote images will be downloaded locally) so the composer can read the real AI asset
        let savedUrl = url;
        const saveRes = await fetch(`/api/project/${id}/assets`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scriptId, shotId, type: "ai_generate", sourceUrl: url,
            prompt: genPrompt, provider: modelTarget.provider, model: genModel,
          }),
        });
        if (saveRes.ok) {
          const saved = await saveRes.json();
          if (saved.filePath) savedUrl = saved.filePath;
        } else throw new Error((await saveRes.json()).error || t("taskResumeFailed"));
        if (displayedScript.current !== scriptId) return;
        setAssets((prev) =>
          prev.map((a) => (a.shotId === shotId ? { ...a, status: "done", thumbnailUrl: savedUrl } : a))
        );
        // auto motion: use the freshly generated image as the first frame and run image-to-video (real camera moves replace fake Ken-Burns); falls back to static image on failure
        if (!opts?.skipMotion && autoMotion && videoModelTarget) await generateMotion(shotId, savedUrl);
        return savedUrl;
      } catch (e) {
        setAssets((prev) =>
          prev.map((a) =>
            a.shotId === shotId ? { ...a, status: "failed", error: e instanceof Error ? e.message : t("errorGenerateFailed") } : a
          )
        );
        return undefined;
      }
    },
    [id, scriptId, assets, modelTarget, productImages, productSafe, imageParams, autoMotion, videoModelTarget, projectCreativeIntent, projectVisualBible, visualLook, generateMotion, locale, t, spendCapUsd]
  );

  // storyboard grid: ONE image generation renders every shot as a 3x3 grid cell (person /
  // outfit / room / light physically identical), the server crops cells into per-shot
  // keyframes — then the normal per-shot "animate" i2v pass takes over
  const runStoryboardGrid = useCallback(async () => {
    if (!modelTarget || !scriptId || isGridGenerating) return;
    setIsGridGenerating(true);
    setGridNotice(null);
    try {
      // identity/product anchoring: with a presenter sheet or product photo attached the
      // grid runs in edit mode (multi-reference) — field-proven to lock person AND product
      const productRef = productSafe ? productImages[0] : undefined;
      const hasRefs = !!presenterSheet || !!productRef;
      const res = await fetch(`/api/project/${id}/storyboard-grid`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scriptId,
          provider: modelTarget.provider,
          model: hasRefs ? toEditVariant(modelTarget.model) : modelTarget.model,
          apiKey: modelTarget.apiKey,
          baseUrl: modelTarget.baseUrl,
          ...(presenterSheet && { characterSheetUrl: presenterSheet }),
          ...(productRef && { productImageUrl: productRef }),
          // the grid itself is 9:16 so each of the 3x3 cells is exactly 9:16 too
          options: buildImageOptions(imageParams ? { ...imageParams, aspectRatio: "9:16", count: 1 } : undefined),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t("gridFailed"));
      await reloadAssets();
      setGridNotice(t("gridDone").replace("{n}", String(data.count ?? "")));
    } catch (e) {
      setGridNotice(e instanceof Error ? e.message : t("gridFailed"));
    } finally {
      setIsGridGenerating(false);
    }
  }, [id, scriptId, modelTarget, imageParams, isGridGenerating, presenterSheet, productSafe, productImages, reloadAssets, t]);

  // grid→film (field-proven 2026-08): every shot keyframe rides ONE Seedance 2.5
  // reference-to-video call with a timecoded multi-shot prompt — native cuts, dialogue
  // spoken verbatim, continuous audio. Lands in compositions (export page shows it).
  /**
   * Free dryRun: price the run and name the model that will actually bill, so this surface
   * gets the same text-level confirmation the script page has (issue #28).
   */
  const previewStoryboardFilm = useCallback(async () => {
    if (!videoModelTarget || !scriptId || isFilmGenerating) return;
    setIsFilmGenerating(true);
    setFilmNotice(null);
    try {
      const res = await fetch(`/api/project/${id}/storyboard-film`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scriptId, dryRun: true, spendCapUsd, ...filmVideoRequest(videoModelTarget, videoParams), characterSheetUrl: presenterSheet }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t("filmFailed"));
      setFilmCapAck(false);
      setFilmPlan(data);
    } catch (e) {
      setFilmNotice({ text: e instanceof Error ? e.message : t("filmFailed") });
    } finally {
      setIsFilmGenerating(false);
    }
  }, [id, scriptId, videoModelTarget, videoParams, presenterSheet, spendCapUsd, isFilmGenerating, t]);

  const runStoryboardFilm = useCallback(async () => {
    if (!videoModelTarget || !scriptId || isFilmGenerating || !filmPlan || (filmNeedsCapAck && !filmCapAck)) return;
    setIsFilmGenerating(true);
    setFilmNotice(null);
    try {
      const res = await fetch(`/api/project/${id}/storyboard-film`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scriptId,
          ...filmVideoRequest(videoModelTarget, videoParams),
          apiKey: videoModelTarget.apiKey,
          confirmedPreviewKey: filmPlan.previewKey,
          spendCapUsd,
          acknowledgeOverCap: filmCapAck,
          characterSheetUrl: presenterSheet,
        }),
      });
      const data = await res.json();
      if (res.status === 409 && data.code === "FILM_PREVIEW_CHANGED") {
        setFilmPlan(data.preview);
        setFilmCapAck(false);
      }
      if (!res.ok) throw new Error(data.error || t("filmFailed"));
      setFilmPlan(null);
      setFilmNotice({ text: t("filmDone"), url: data.url });
    } catch (e) {
      setFilmNotice({ text: e instanceof Error ? e.message : t("filmFailed") });
    } finally {
      setIsFilmGenerating(false);
    }
  }, [id, scriptId, videoModelTarget, videoParams, isFilmGenerating, presenterSheet, spendCapUsd, filmPlan, filmNeedsCapAck, filmCapAck, t]);

  // generate all in one click (sequential, to avoid hitting platform rate limits with concurrent requests).
  // With auto-motion on, this runs TWO passes: (1) every static keyframe, (2) keyframe-chained i2v per shot —
  // chaining needs the NEXT shot's keyframe to exist, which a single interleaved pass can't provide.
  const generateAll = useCallback(async () => {
    const pending = assets.filter((a) => !a.referenceCut?.locked && (a.status === "pending" || a.status === "failed"));
    if (pending.length === 0) return;
    setIsBatchGenerating(true);
    const chained = autoMotion && !!videoModelTarget;
    // freshly saved keyframes by shot — React state in this closure is stale during the loop
    const savedByShot = new Map<number, string>();
    for (const asset of pending) {
      const url = await generateOne(asset.shotId, { skipMotion: chained });
      if (url) savedByShot.set(asset.shotId, url);
    }
    if (chained) {
      // pass 2: i2v in script order; each shot chains into the next shot's keyframe when available.
      // Existing static keyframes (generated in earlier sessions) participate too.
      const staticFrameOf = (a: AssetItem): string | undefined =>
        savedByShot.get(a.shotId) ?? (a.status === "done" && !a.isVideo ? a.thumbnailUrl : undefined);
      for (let i = 0; i < assets.length; i++) {
        const row = assets[i];
        if (row.referenceCut?.locked || row.isVideo) continue; // already a motion/stock video — don't re-bill
        // tail mode: sequential continuation — the previous shot's real tail frame (captured at
        // save time in this very loop) beats the shot's own keyframe as the first frame
        const tailFrame = chainMode === "tail" && i > 0 ? assets[i - 1].lastFrameUrl ?? lastFrameByShot.current.get(assets[i - 1].shotId) : undefined;
        const firstFrame = tailFrame ?? staticFrameOf(row);
        if (!firstFrame) continue;
        const next = assets[i + 1];
        // pin mode pins the next keyframe as the last frame; tail/off modes never pin
        const lastFrame = chainMode === "pin" && next && chainByDefault(row.type) ? staticFrameOf(next) : undefined;
        // null = explicitly no chain (last shot / next frame unavailable)
        await generateMotion(row.shotId, firstFrame, lastFrame ?? null);
      }
    }
    setIsBatchGenerating(false);
  }, [assets, generateOne, generateMotion, autoMotion, videoModelTarget, chainMode]);

  return (
    <div className="min-h-screen grid-bg">
      {/* project context strip: name + step navigation (global chrome lives in AppShell) */}
      <ProjectHeader projectName={projectName || t("untitledProject")} />

      {/* single hidden input reused for every per-shot upload; target shot tracked in pendingUploadShot */}
      <input
        ref={uploadInputRef}
        type="file"
        accept={`${MATERIAL_ACCEPT},.gif,.svg,.bmp`}
        className="hidden"
        onChange={onUploadFileChange}
      />

      <main className={isReference ? "mx-auto max-w-[1520px] px-3 py-4 sm:px-5 xl:px-7" : "mx-auto max-w-4xl px-6 py-8"}>
            {assets[0]?.referenceCut && referencePath && (
              <ReferenceEditor key={id} projectId={id} scriptId={scriptId} versions={versions} source={referencePath} modelName={modelTarget?.model}
                assets={assets} products={productImages} reload={reloadAssets} busy={isBatchGenerating || isGridGenerating || isFilmGenerating || assets.some((a) => a.status === "generating")}
                generate={async (shotId, referenceFrame) => { const media = await generateOne(shotId, { skipMotion: true, referenceFrame }); if (media) await reloadAssets(); return Boolean(media); }} />
            )}

        <Tools className={isReference ? "mt-5 border-y border-border py-3" : undefined}>
          {isReference && <summary className="cursor-pointer text-sm font-medium">{locale === "en" ? "Media library and batch tools" : "素材库与批量工具"}</summary>}
        <ModelCatalogStatus statuses={catalog.statuses} pending={catalog.pending} onRetry={catalog.retry} />
        {/* Action bar: title + generation ACTIONS only. Creative settings live in the
            director panel below so this row stays a stable, scannable set of verbs. */}
        <div className="flex flex-wrap items-center justify-between gap-y-3 mb-4">
          <div>
            <h2 className="text-lg font-semibold">{t("title")}</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              {loading ? tc("loading") : isReference ? (locale === "en" ? `${assets.filter(a => a.thumbnailUrl || a.referenceCut?.productImage).length} of ${assets.length} shots have media` : `${assets.filter(a => a.thumbnailUrl || a.referenceCut?.productImage).length}/${assets.length} 镜已有可合成画面`) : t("assetsReady", { done: doneCount, total: assets.length })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/project/${id}/transcript`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/35 bg-primary/8 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <LuScissors className="h-3.5 w-3.5" />{t("textEditor")}
            </Link>
            {offerStockFill && (
              <Button
                onClick={() => void fillStock()}
                disabled={isFillingStock}
                variant="outline"
                size="sm"
                className="text-xs border-primary/50 text-primary hover:bg-primary/10"
                title={t("stockFillHint")}
              >
                {isFillingStock ? (
                  <>
                    <LuLoaderCircle className="animate-spin w-3.5 h-3.5 mr-1" />
                    {t("stockFilling")}
                  </>
                ) : (
                  <>
                    <LuImage className="w-3.5 h-3.5 mr-1" />
                    {t("stockFill")}
                  </>
                )}
              </Button>
            )}
            {/* Grid & film stay VISIBLE when their prerequisites are unmet (disabled with the
                reason in the tooltip) — hiding them made the features undiscoverable. */}
            {(() => {
              const shotsOk = assets.length >= 2 && assets.length <= 9;
              const gridReady = Boolean(modelTarget) && shotsOk;
              const gridReason = !modelTarget ? t("gridNeedModel") : !shotsOk ? t("gridNeedShots") : t("gridTip");
              const allShotsDone = shotsOk && assets.every((a) => a.status === "done");
              const filmReady = Boolean(videoModelTarget) && allShotsDone;
              const filmReason = !videoModelTarget ? t("filmNeedModel") : !allShotsDone ? t("filmNeedReady") : t("filmTip");
              return (
                <>
                  {uiMode === "pro" && (
                  <Button
                    onClick={runStoryboardGrid}
                    disabled={!gridReady || isGridGenerating || isBatchGenerating}
                    variant="outline"
                    className="text-xs"
                    title={gridReason}
                  >
                    {isGridGenerating ? (
                      <>
                        <LuLoaderCircle className="animate-spin mr-1.5 h-3.5 w-3.5" />
                        {t("gridRunning")}
                      </>
                    ) : (
                      <>{t("gridButton")}</>
                    )}
                  </Button>
                  )}
                  <Button
                    onClick={previewStoryboardFilm}
                    disabled={!filmReady || isFilmGenerating || isGridGenerating || isBatchGenerating}
                    variant="outline"
                    className="text-xs border-primary/50 text-primary hover:bg-primary/10 disabled:border-border/60 disabled:text-muted-foreground"
                    title={filmReason}
                  >
                    {isFilmGenerating ? (
                      <>
                        <LuLoaderCircle className="animate-spin mr-1.5 h-3.5 w-3.5" />
                        {t("filmRunning")}
                      </>
                    ) : (
                      <>{t("filmButton")}</>
                    )}
                  </Button>
                </>
              );
            })()}
            <Button
              onClick={generateAll}
              disabled={isBatchGenerating || allDone || assets.length === 0}
              variant={isReference ? "outline" : "default"}
              className={isReference ? "text-xs" : "brand-gradient text-white text-xs"}
            >
              {isBatchGenerating ? (
                <>
                  <LuLoaderCircle className="animate-spin mr-1.5 h-3.5 w-3.5" />
                  {t("generatingAll")}
                </>
              ) : allDone ? (
                t("allDone")
              ) : (
                <>
                  <LuZap className="w-3.5 h-3.5 mr-1" />
                  {t("generateAll")}
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Director panel: global creative settings applied to every generation pass.
            One labeled container instead of loose pills scattered through the action bar.
            Pro mode only — beginners get working defaults without the vocabulary. */}
        {uiMode === "pro" && (
        <div className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border border-border/50 bg-muted/10 px-3 py-2.5">
          <span className="mr-1 text-xs font-semibold tracking-wide text-muted-foreground">{t("directorPanel")}</span>
          <Link href={`/project/${id}/production`} className="inline-flex h-8 items-center rounded-full border border-primary/30 bg-primary/10 px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            {t("productionConsole")}
          </Link>
          {/* Presenter picker: characters from the library; ones with a multi-view sheet
              anchor the person's identity through the grid and film passes */}
          {presenterLib.length > 0 && (
            <div
              className="flex items-center gap-1 rounded-full border border-border/60 bg-muted/20 pl-2.5 pr-1.5 h-8"
              title={t("presenterTip")}
            >
              <span className="text-xs font-medium text-muted-foreground">{t("presenterLabel")}</span>
              <select
                value={presenterId}
                onChange={(e) => setPresenterId(e.target.value)}
                className="bg-transparent text-xs outline-none h-6 max-w-28 text-foreground"
              >
                <option value="">{t("presenterNone")}</option>
                {presenterLib.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.referenceImages?.[0] ? ` ${t("presenterSheetBadge")}` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}
          {/* Visual-look picker with enumerated lighting/palette
              panel): applies to keyframe image prompts AND pins lighting through the i2v pass */}
          <div
            className="flex items-center gap-1 rounded-full border border-border/60 bg-muted/20 pl-2.5 pr-1.5 h-8"
            title={t("lookTip")}
          >
            <span className="text-xs font-medium text-muted-foreground">{t("lookLabel")}</span>
            <select
              value={visualLook}
              onChange={(e) => setVisualLook(e.target.value)}
              className="bg-transparent text-xs outline-none h-6 max-w-28 text-foreground"
            >
              <option value="none">{t("lookNone")}</option>
              {/* "real" family = raw phone-shot looks (UGC anti-AI-slop path); styled = art-directed */}
              <optgroup label={locale === "zh" ? "实拍感" : "Real-shot"}>
                {LOOK_PRESETS.filter((p) => p.group === "real").map((p) => (
                  <option key={p.id} value={p.id}>
                    {locale === "zh" ? p.name.zh : p.name.en}
                  </option>
                ))}
              </optgroup>
              <optgroup label={locale === "zh" ? "风格化" : "Styled"}>
                {LOOK_PRESETS.filter((p) => p.group !== "real").map((p) => (
                  <option key={p.id} value={p.id}>
                    {locale === "zh" ? p.name.zh : p.name.en}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          {videoModelTarget && (
            <div
              className="flex items-center gap-0.5 rounded-full border border-border/60 bg-muted/20 pl-2.5 pr-1 h-8"
              title={t("motionIntensityTip")}
            >
              <span className="text-xs font-medium text-muted-foreground mr-1">{t("motionIntensity")}</span>
              {(["subtle", "normal", "strong"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setMotionIntensity(v)}
                  className={`rounded-full px-2 h-6 text-xs font-medium transition-all ${
                    motionIntensity === v
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t(`motionIntensity_${v}`)}
                </button>
              ))}
            </div>
          )}
          {videoModelTarget && (
            <div
              className="flex items-center gap-0.5 rounded-full border border-border/60 bg-muted/20 pl-2.5 pr-1 h-8"
              title={t("motionRealismTip")}
            >
              <span className="text-xs font-medium text-muted-foreground mr-1">{t("motionRealism")}</span>
              {(["auto", "constraints", "off"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setMotionRealism(v)}
                  className={`rounded-full px-2 h-6 text-xs font-medium transition-all ${
                    motionRealism === v
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t(`motionRealism_${v}`)}
                </button>
              ))}
            </div>
          )}
          {videoModelTarget && modelSupportsLastFrame(videoModelTarget.model) && (
            <div
              className="flex items-center gap-0.5 rounded-full border border-border/60 bg-muted/20 pl-2.5 pr-1 h-8"
              title={t("chainModeTip")}
            >
              <span className="text-xs font-medium text-muted-foreground mr-1">{t("chainMode")}</span>
              {(["pin", "tail", "off"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setChainMode(v)}
                  className={`rounded-full px-2 h-6 text-xs font-medium transition-all ${
                    chainMode === v
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t(`chainMode_${v}`)}
                </button>
              ))}
            </div>
          )}
          {videoModelTarget && (
            <button
              type="button"
              onClick={() => setAutoMotion((v) => !v)}
              title={t("autoMotionTip")}
              className={`flex items-center gap-1.5 rounded-full border px-3 h-8 text-xs font-medium transition-all ${
                autoMotion
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border/60 bg-muted/20 text-muted-foreground"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${autoMotion ? "bg-primary" : "bg-muted-foreground/40"}`} />
              {t("autoMotion")}{autoMotion ? t("on") : t("off")}
            </button>
          )}
          {productImages.length > 0 && (
            <button
              type="button"
              onClick={() => setProductSafe((v) => !v)}
              title={t("productSafeTip")}
              className={`flex items-center gap-1.5 rounded-full border px-3 h-8 text-xs font-medium transition-all ${
                productSafe
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border/60 bg-muted/20 text-muted-foreground"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${productSafe ? "bg-primary" : "bg-muted-foreground/40"}`} />
              {t("productSafe")}{productSafe ? t("on") : t("off")}
            </button>
          )}
        </div>
        )}

        {uiMode === "pro" && videoModelTarget && (
          <ModelCapabilityPreflight
            modelId={videoModelTarget.model}
            provider={videoModelTarget.provider}
            supportsAudio={videoModelTarget.supportsAudio}
            duration={videoParams.duration}
            resolution={videoParams.resolution}
            aspectRatio={videoParams.aspectRatio}
            chainMode={chainMode}
            audioEnabled={videoModelTarget.supportsAudio === true}
            referenceImageCount={Number(Boolean(presenterSheet)) + Number(Boolean(productSafe && productImages[0]))}
          />
        )}

        {/* storyboard-grid outcome line (success count or error) */}
        {gridNotice && (
          <div className="mb-4 rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
            {gridNotice}
          </div>
        )}

        {/* grid→film outcome: inline preview + export-page pointer, or the error verbatim */}
        {filmPlan && (
          <div className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-xs">
            <p className="font-semibold">{t("filmConfirmTitle", { shots: filmPlan.shotCount, seconds: filmPlan.seconds })}</p>
            <p className="mt-1 break-all text-muted-foreground">{filmPlan.platform} · {filmPlan.model} · {filmPlan.width} × {filmPlan.height}</p>
            {filmPlan.swappedFrom && (
              <p className="mt-1.5 text-amber-600 dark:text-amber-500">
                {t("filmModelSwap", { from: filmPlan.swappedFrom, to: filmPlan.model })}
              </p>
            )}
            <p className="mt-1.5 tabular-nums">
              {filmPlan.estimate
                ? t("filmEstimate", {
                    total: filmPlan.estimate.maxUsd.toFixed(2),
                    unit: filmPlan.estimate.unitUsd,
                    seconds: filmPlan.estimate.seconds,
                  })
                : t("filmEstimateUnknown", { model: filmPlan.model })}
            </p>
            {filmPlan.durationOverflow && <p>{t("filmDurationWarn", { seconds: filmPlan.scriptSeconds, max: filmPlan.modelMaxSeconds })}</p>}
            {!filmPlan.referenceQuota.ok && <p>{t("filmQuotaWarn", { count: filmPlan.referenceQuota.count, max: filmPlan.referenceQuota.limit ?? 0 })}</p>}
            {filmNeedsCapAck && (
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" checked={filmCapAck} onChange={(event) => setFilmCapAck(event.target.checked)} />
                {t("filmCapConfirm", { cap: spendCapUsd })}
              </label>
            )}
            <div className="mt-3 flex gap-2">
              <Button size="sm" className="text-xs" onClick={runStoryboardFilm} disabled={isFilmGenerating || filmPlan.durationOverflow || !filmPlan.referenceQuota.ok || (filmNeedsCapAck && !filmCapAck)}>
                {t("filmConfirmGo")}
              </Button>
              <Button size="sm" variant="outline" className="text-xs" onClick={() => setFilmPlan(null)} disabled={isFilmGenerating}>
                {t("filmConfirmCancel")}
              </Button>
            </div>
          </div>
        )}
        {filmNotice && (
          <div className="mb-4 rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
            <div>{filmNotice.text}</div>
            {filmNotice.url && (
              <video src={filmNotice.url} controls className="mt-2 max-h-64 rounded-md" />
            )}
          </div>
        )}

        {/* auto-fill visuals hint/result (free stock, no key required, preferred path for topic
            videos). Also renders when stockMsg is set alone — per-shot upload errors land there
            and must stay visible even when the stock-fill offer itself is hidden. */}
        {(offerStockFill || stockMsg) && (
          <div className="mb-4 flex items-center gap-2 rounded-lg bg-primary/5 border border-primary/15 px-3 py-2 text-xs text-muted-foreground">
            <LuImage className="w-3.5 h-3.5 text-primary/70 shrink-0" />
            <span>{stockMsg ?? t("stockFillTip")}</span>
          </div>
        )}

        {uploadingShot !== null && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm" role="status">
          <span>{tm("shot", { id: uploadingShot })} · {shotUploadProgress?.verifying ? tm("verifying") : tm("uploading", { percent: shotUploadProgress?.percent ?? 0 })}</span>
          <Button variant="outline" className="min-h-11" onClick={() => shotUploadAbort.current?.abort()}>{tm("cancel")}</Button>
        </div>}
        <LocalMaterialLibrary key={id} projectId={id} refreshKey={materialLibraryRevision}
          shots={assets.filter((asset) => asset.visualSource !== "product_image").map((asset) => ({ shotId: asset.shotId, description: asset.description || "" }))}
          canFill={assets.some((asset) => asset.visualSource !== "product_image" && asset.status !== "done")}
          busy={isBatchGenerating || isGridGenerating || isFilmGenerating || isFillingStock || uploadingShot !== null || motionShots.size > 0 || assets.some((asset) => asset.status === "generating")}
          onUse={applyLocalMaterial} onFill={() => fillStock(true)} />

        {/* cloud paid-task recovery (issue #16): submitted tasks whose results were never
            retrieved — offer resume instead of a duplicate (billed) resubmit */}
        {reuseRows.length > 0 && scriptId && assets.length > 0 && <details className="my-4">
          <summary>{locale === "zh" ? "复用其他脚本或旧项目素材" : "Reuse a take from another script or a legacy project"}</summary>
          <select aria-label={locale === "zh" ? "来源素材" : "Source take"} value={reuseId} onChange={e => setReuseId(e.target.value)}>
            <option value="">{locale === "zh" ? "选择来源素材" : "Select source"}</option>
            {reuseRows.map(row => <option key={row.id} value={row.id}>{row.scriptTitle || row.scriptId?.slice(0,8) || (locale === "zh" ? "历史素材" : "Legacy")} · #{row.shotId} · {row.filePath.split("/").pop()}</option>)}
          </select>
          <select aria-label={locale === "zh" ? "目标分镜" : "Destination shot"} value={reuseShot} onChange={e => setReuseShot(e.target.value)}>
            <option value="">{locale === "zh" ? "选择目标分镜" : "Select destination"}</option>
            {assets.map(row => <option key={row.shotId} value={row.shotId}>#{row.shotId} {row.description}</option>)}
          </select>
          <button disabled={!reuseId || !reuseShot} onClick={async () => {
            try {
              const response = await fetch(`/api/project/${id}/assets`, { method: "PATCH", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reuse: true, assetId: reuseId, scriptId, shotId: Number(reuseShot) }) });
              if (!response.ok) throw new Error((await response.json()).error);
              await reloadAssets(); setReuseId(""); setReuseShot(""); setReuseError("");
            } catch (error) { setReuseError(error instanceof Error ? error.message : t("taskResumeFailed")); }
          }}>{locale === "zh" ? "将素材用于选中分镜" : "Use take for this shot"}</button>
          {reuseError && <p role="alert">{reuseError}</p>}
        </details>}
        {gatewayPreview && <div className="mb-4 text-sm flex items-center gap-3" role="status">
          <a href={gatewayPreview} target="_blank" rel="noopener noreferrer" className="underline">
            {locale === "zh" ? "查看 MuxGate 模拟预览" : "View MuxGate simulation"}
          </a>
          <span>{locale === "zh" ? "正式素材未更改" : "Your footage is unchanged"}</span>
          <Button size="sm" variant="ghost" onClick={() => setGatewayPreview(null)}>{locale === "zh" ? "关闭" : "Close"}</Button>
        </div>}
        {pendingTasks.length > 0 && (
          <div className="mb-6 p-4 rounded-xl bg-blue-500/10 border border-blue-500/30">
            <div className="flex items-start gap-3">
              <LuLoaderCircle className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-medium text-blue-200">
                  {t("pendingTasksTitle", { n: pendingTasks.length })}
                </p>
                <p className="text-xs text-blue-300/80 mt-0.5">{t("pendingTasksDesc")}</p>
                <div className="mt-2 space-y-1.5">
                  {pendingTasks.map((task) => (
                    <div key={task.id} className="flex items-center gap-2 text-xs text-blue-200/90">
                      <span className="truncate">
                        {t("taskLabel", { shot: task.shotId ?? "-", model: task.model, taskId: task.taskId })}
                      </span>
                      <Button
                        onClick={() => resumeTask(task)}
                        disabled={resumingTasks.has(task.id)}
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-[11px] border-blue-500/40 text-blue-300 hover:bg-blue-500/15 shrink-0"
                      >
                        {resumingTasks.has(task.id) ? (
                          <>
                            <LuLoaderCircle className="animate-spin w-3 h-3 mr-1" />
                            {t("btnResumingTask")}
                          </>
                        ) : (
                          t("btnResumeTask")
                        )}
                      </Button>
                    </div>
                  ))}
                </div>
                {taskMsg && <p className="text-xs text-blue-300/80 mt-2">{taskMsg}</p>}
              </div>
            </div>
          </div>
        )}

        {/* no image model configured warning (only shown when there are still AI shots pending generation) */}
        {showModelWarning && (
          <div className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3">
            <LuTriangleAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-amber-200">{t("noModelTitle")}</p>
              <p className="text-xs text-amber-300/80 mt-0.5">
                {t("noModelDesc")}
                <Link href="/settings?tab=image" className="underline ml-1">{t("goToSettings")}</Link>
              </p>
            </div>
          </div>
        )}

        {/* loading state / empty state */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
            <LuLoaderCircle className="w-6 h-6 animate-spin mb-3" />
            <p className="text-sm">{t("loadingShots")}</p>
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <LuImage className="w-10 h-10 text-muted-foreground/40 mb-3" />
            <p className="text-sm text-muted-foreground mb-4">{loadError}</p>
            <Link href={`/project/${id}/script`}>
              <Button variant="outline" size="sm">{t("backToScriptStep")}</Button>
            </Link>
          </div>
        ) : (
          <>
            {/* progress bar */}
            <div className="mb-6">
              <div className="h-2 bg-muted/30 rounded-full overflow-hidden">
                <div
                  className="h-full brand-gradient transition-all duration-700 rounded-full"
                  style={{ width: `${assets.length ? (doneCount / assets.length) * 100 : 0}%` }}
                />
              </div>
              {/* real/AI mix meter — Douyin tilts traffic toward hybrid content at ≥50% real (duration-weighted) */}
              {mix.realRatio != null && (
                <div className="mt-2 flex items-center gap-3 text-[11px] text-muted-foreground" title={t("mixTiltTip")}>
                  <span className="shrink-0">{t("mixLabel")}</span>
                  <div className="h-1.5 w-32 rounded-full overflow-hidden bg-muted/30 flex shrink-0">
                    <div className="h-full bg-emerald-500/80" style={{ width: `${Math.round(mix.realRatio * 100)}%` }} />
                    <div className="h-full bg-violet-500/60" style={{ width: `${100 - Math.round(mix.realRatio * 100)}%` }} />
                  </div>
                  <span className="shrink-0 tabular-nums">
                    {t("mixReal")} {Math.round(mix.realRatio * 100)}% · {t("mixAi")} {100 - Math.round(mix.realRatio * 100)}%
                  </span>
                  {mix.tiltEligible && <span className="text-emerald-500 truncate">✓ {t("mixTiltOk")}</span>}
                </div>
              )}
            </div>

            {/* asset list */}
            <div className="space-y-4">
              {assets.map((asset) => {
                const typeInfo = shotTypeLabels[asset.type];
                // per-shot real/AI chip (same classification as the mix meter above)
                const reality = shotReality({
                  visualSource: asset.visualSource,
                  assetType: asset.assetType,
                  done: asset.status === "done",
                });
                return (
                  <Card key={asset.shotId} className="glass-card overflow-hidden">
                    <CardContent className="p-0"><fieldset disabled={Boolean(asset.referenceCut?.locked)} className="min-w-0 disabled:opacity-65">
                      <div className="flex">
                        {/* left-side index */}
                        <div className="flex flex-col items-center justify-center w-16 py-4 border-r border-border/50 shrink-0">
                          <span className="text-lg font-bold text-muted-foreground/50">
                            {String(asset.shotId).padStart(2, "0")}
                          </span>
                          <Badge className={`${typeInfo.color} border-0 text-[10px] mt-1`}>
                            {t(typeInfo.key)}
                          </Badge>
                          <span className="text-[10px] text-muted-foreground mt-1">{asset.duration}s</span>
                          {reality && (
                            <span
                              className={`text-[9px] mt-1 px-1 rounded ${
                                reality === "real"
                                  ? "bg-emerald-500/15 text-emerald-600"
                                  : "bg-violet-500/15 text-violet-600"
                              }`}
                            >
                              {reality === "real" ? t("badgeReal") : t("badgeAi")}
                            </span>
                          )}
                        </div>

                        {/* center content */}
                        <div className="flex-1 p-4">
                          <p className="text-sm leading-relaxed mb-2">{asset.description}</p>
                          {/* per-shot camera move: named-preset picker + inline free-text edit
                              (curated moves instead of prompt guessing).
                              Edits persist into the script and apply on the next motion generation */}
                          {uiMode === "pro" && (
                          <div className="flex items-center gap-1.5 mb-2 text-xs min-w-0">
                            <span className="shrink-0 text-muted-foreground/70">🎥</span>
                            {editingCameraShot === asset.shotId ? (
                              <input
                                autoFocus
                                value={cameraDraft}
                                onChange={(e) => setCameraDraft(e.target.value)}
                                onBlur={() => saveCamera(asset.shotId, cameraDraft)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") saveCamera(asset.shotId, cameraDraft);
                                  if (e.key === "Escape") setEditingCameraShot(null);
                                }}
                                maxLength={200}
                                className="flex-1 min-w-0 bg-muted/20 border border-border/60 rounded px-2 py-0.5 text-xs outline-none focus:border-primary"
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCameraShot(asset.shotId);
                                  setCameraDraft(asset.camera ?? "");
                                }}
                                title={t("cameraEditTip")}
                                className="min-w-0 truncate text-left text-muted-foreground hover:text-foreground underline decoration-dotted underline-offset-2"
                              >
                                {asset.camera || t("cameraUnset")}
                              </button>
                            )}
                            {savingCameraShot === asset.shotId ? (
                              <LuLoaderCircle className="w-3 h-3 animate-spin shrink-0 text-muted-foreground" />
                            ) : (
                              <select
                                value=""
                                onChange={(e) => e.target.value && applyCameraPreset(asset.shotId, e.target.value)}
                                title={t("cameraPresetTip")}
                                className="shrink-0 bg-muted/20 border border-border/60 rounded px-1 h-5 text-[11px] text-muted-foreground outline-none max-w-24"
                              >
                                <option value="">{t("cameraPresetPick")}</option>
                                <optgroup label={t("cameraRecommendGroup")}>
                                  {recommendedPresets(asset.type).map((p) => (
                                    <option key={`rec-${p.id}`} value={p.id}>
                                      {locale === "zh" ? p.name.zh : p.name.en}
                                    </option>
                                  ))}
                                </optgroup>
                                {(Object.keys(CAMERA_PRESET_CATEGORIES) as CameraPresetCategory[]).map((cat) => (
                                  <optgroup key={cat} label={locale === "zh" ? CAMERA_PRESET_CATEGORIES[cat].zh : CAMERA_PRESET_CATEGORIES[cat].en}>
                                    {CAMERA_PRESETS.filter((p) => p.category === cat).map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {locale === "zh" ? p.name.zh : p.name.en}
                                      </option>
                                    ))}
                                  </optgroup>
                                ))}
                              </select>
                            )}
                            {/* Mix overlay: only while the text is a preset sentence. */}
                            {savingCameraShot !== asset.shotId && editingCameraShot !== asset.shotId && (() => {
                              const base = findPresetByPrompt(asset.camera);
                              if (!base) return null;
                              const sample = `${asset.camera ?? ""}${asset.description ?? ""}`;
                              const candidates = mixablePresets(base, sample);
                              if (candidates.length === 0) return null;
                              return (
                                <select
                                  value=""
                                  onChange={(e) => e.target.value && applyCameraMix(asset.shotId, base.id, e.target.value)}
                                  title={t("cameraMixTip")}
                                  className="shrink-0 bg-muted/20 border border-border/60 rounded px-1 h-5 text-[11px] text-muted-foreground outline-none max-w-20"
                                >
                                  <option value="">{t("cameraMixPick")}</option>
                                  {candidates.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {locale === "zh" ? p.name.zh : p.name.en}
                                    </option>
                                  ))}
                                </select>
                              );
                            })()}
                          </div>
                          )}
                          {asset.prompt && (
                            <p className="text-xs text-muted-foreground bg-muted/20 rounded px-2 py-1.5 mb-2 line-clamp-2">
                              {t("promptLabel", { prompt: asset.prompt })}
                            </p>
                          )}
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span>
                              {asset.assetProvider === "local"
                                ? tm("title")
                                : asset.assetType === "stock_footage"
                                ? t("sourceStock")
                                : asset.assetType === "user_upload"
                                ? t("sourceUserUpload")
                                : asset.visualSource === "product_image"
                                ? t("sourceProductImage")
                                : asset.visualSource === "ai_generate"
                                ? t("sourceAiGenerate")
                                : t("sourceUserUpload")}
                            </span>
                          </div>
                          {/* single error slot for the whole card: generation failures AND
                              non-fatal errors (camera save / i2v) that keep status "done" */}
                          {!asset.isVideo && keyframeStaticWarnings(asset.prompt || asset.description).length > 0 && (
                            <p className="text-xs text-amber-600 dark:text-amber-500 mt-2">
                              {t("keyframeStaticWarn", { words: keyframeStaticWarnings(asset.prompt || asset.description).join("、") })}
                            </p>
                          )}
                          {asset.error && (
                            <p className="text-xs text-destructive mt-2">⚠ {asset.error}</p>
                          )}
                        </div>

                        {/* right-side preview + actions */}
                        <div className="flex flex-col items-center justify-center gap-2 p-4 shrink-0">
                          {/* thumbnail area */}
                          <div className="w-24 h-16 bg-muted/30 rounded-md flex items-center justify-center border border-border/30 overflow-hidden">
                            {asset.status === "done" && asset.thumbnailUrl ? (
                              // i2v shots may carry an mp4 as their preview — render it muted instead of a broken <img>
                              asset.isVideo && /\.(mp4|webm|mov)(\?|$)/i.test(asset.thumbnailUrl) ? (
                                <video src={asset.thumbnailUrl} muted playsInline className="w-full h-full object-cover" />
                              ) : (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={asset.thumbnailUrl} alt={t("assetPreviewAlt")} className="w-full h-full object-cover" />
                              )
                            ) : asset.status === "done" ? (
                              <div className="w-full h-full bg-gradient-to-br from-primary/20 to-primary/5 flex items-center justify-center">
                                <LuCheck className="w-5 h-5 text-primary" />
                              </div>
                            ) : asset.status === "generating" ? (
                              <LuLoaderCircle className="animate-spin h-5 w-5 text-primary" />
                            ) : asset.status === "failed" ? (
                              <LuCircleX className="w-5 h-5 text-destructive" />
                            ) : (
                              <LuImage className="w-4 h-4 text-muted-foreground/40" />
                            )}
                          </div>

                          {/* action buttons (AI-generated shots can be manually generated or retried) */}
                          {asset.visualSource === "ai_generate" && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="text-xs w-24"
                              disabled={asset.status === "generating" || motionShots.has(asset.shotId)}
                              onClick={() => generateOne(asset.shotId)}
                            >
                              {asset.status === "generating"
                                ? t("btnGenerating")
                                : asset.status === "done"
                                ? t("btnRegenerate")
                                : asset.status === "failed"
                                ? tc("retry")
                                : t("btnGenerate")}
                            </Button>
                          )}
                          {/* Upload the creator's own image or video for a non-product shot. */}
                          {asset.visualSource !== "product_image" && (
                            <Button
                              variant={asset.visualSource === "user_upload" && asset.status !== "done" ? "outline" : "ghost"}
                              size="sm"
                              className="text-xs w-24 text-muted-foreground hover:text-primary"
                              disabled={uploadingShot !== null || isBatchGenerating || asset.status === "generating"}
                              onClick={() => openUploadFor(asset.shotId)}
                            >
                              {uploadingShot === asset.shotId ? (
                                <LuLoaderCircle className="animate-spin h-3.5 w-3.5" />
                              ) : (
                                <><LuUpload className="w-3 h-3 mr-1" />{asset.status === "done" ? t("btnReplaceUpload") : t("btnUpload")}</>
                              )}
                            </Button>
                          )}
                          {/* convert to motion shot: existing image asset → image-to-video (real camera moves). Product close-up shots are best kept static to avoid distortion */}
                          {asset.status === "done" && asset.thumbnailUrl && !asset.isVideo && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-xs w-24 text-muted-foreground hover:text-primary"
                              disabled={motionShots.has(asset.shotId)}
                              onClick={() => generateMotion(asset.shotId)}
                              // pre-call transparency (issue #16): show which provider/model this
                              // paid call actually uses, so a t2v/i2v mix-up is visible up front
                              title={
                                videoModelTarget
                                  ? `${t("motionTip")}\n${videoModelTarget.provider} · ${videoModelTarget.model}`
                                  : t("motionTip")
                              }
                            >
                              {motionShots.has(asset.shotId) ? t("btnConvertingMotion") : t("btnConvertMotion")}
                            </Button>
                          )}
                          {asset.isVideo && (
                            <span className="text-[10px] text-primary">{t("motionDone")}</span>
                          )}
                          {/* per-shot fallback (commercial "regenerate one shot" mechanism): re-run ONLY
                              the i2v from the preserved keyframe — never throws away the whole batch.
                              Full keyframe+motion redo stays available via the regenerate button above */}
                          {asset.isVideo && asset.keyframeUrl && videoModelTarget && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-xs w-24 text-muted-foreground hover:text-primary"
                              disabled={motionShots.has(asset.shotId)}
                              onClick={() => generateMotion(asset.shotId, asset.keyframeUrl)}
                              title={`${t("redoMotionTip")}\n${videoModelTarget.provider} · ${videoModelTarget.model}`}
                            >
                              {motionShots.has(asset.shotId) ? t("btnConvertingMotion") : t("btnRedoMotion")}
                            </Button>
                          )}
                          {/* diagnosis retake: pick ONE symptom → resubmit with exactly ONE prompt patch
                              (user-initiated paid call; the notice states what the retake changed) */}
                          {asset.isVideo && asset.keyframeUrl && videoModelTarget && (
                            <select
                              className="h-7 w-24 rounded-md border border-border/60 bg-background px-1 text-[11px] text-muted-foreground"
                              disabled={motionShots.has(asset.shotId)}
                              value=""
                              title={t("retakeDiagTip")}
                              onChange={(e) => {
                                const v = e.target.value as RetakeSymptom | "";
                                if (v) void generateMotion(asset.shotId, asset.keyframeUrl, undefined, v);
                              }}
                            >
                              <option value="">{t("retakeDiag")}</option>
                              {RETAKE_SYMPTOMS.map((sym) => (
                                <option key={sym.id} value={sym.id}>
                                  {locale === "zh" ? sym.label.zh : sym.label.en}
                                </option>
                              ))}
                            </select>
                          )}
                          {/* error text lives in the middle column next to the shot content; not repeated here */}
                        </div>
                      </div>
                    </fieldset></CardContent>
                  </Card>
                );
              })}
            </div>

            {/* bottom action */}
            <div className="mt-8 flex justify-end">
              <Link href={canCompose ? `/project/${id}/video?scriptId=${encodeURIComponent(scriptId)}` : "#"}>
                <Button className="brand-gradient text-white text-sm" disabled={!canCompose}>
                  {t("nextCompose")}
                  <LuArrowRight className="w-4 h-4 ml-1" />
                </Button>
              </Link>
            </div>
          </>
        )}
        </Tools>
      </main>
    </div>
  );
}
