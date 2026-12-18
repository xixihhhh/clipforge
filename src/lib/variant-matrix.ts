/**
 * 1 Reference Video → N×M A/B Variant Matrix Compiler.
 *
 * Deterministically compiles a base shot plan (from a reference video or project script)
 * across combinatorial axes — hooks × voices × languages × CTA overlays — with strict
 * variant count caps, budget gating, and dry-run cost estimation before any paid render runs.
 *
 * Pure functions, zero I/O — safe for headless CLI/MCP callers, API routes, and unit tests.
 */
import type { Shot } from "@/lib/db/schema";
import type { EcommerceOverlayType } from "@/lib/ecommerce-overlays";

export const DEFAULT_MAX_VARIANTS = 24;
export const HARD_MAX_VARIANTS = 100;
export const DEFAULT_ESTIMATED_UNIT_COST_USD = 0.15;

export type KnownVariantLanguage = "en" | "zh" | "es" | "ja" | "fr" | "de";
export type VariantLanguage = KnownVariantLanguage | (string & {});

export interface VariantHookSpec {
  id: string;
  label: string;
  /** Replacement voiceover/opening hook text; null preserves the base shot's original hook. */
  text: string | null;
  /** Optional hook pattern id (e.g. from HOOK_PATTERNS) for performance attribution. */
  hookId?: string;
}

export interface VariantVoiceSpec {
  id: string;
  label: string;
  speed?: number;
}

export interface VariantCtaSpec {
  id: string;
  label: string;
  /** Replacement CTA overlay text; null preserves the base CTA shot's original overlay. */
  text: string | null;
  style?: "title" | "subtitle" | "highlight" | "price";
  /** Optional spoken CTA copy when overriding a dedicated CTA shot's voiceover. */
  voiceover?: string;
}

export type VariantHookInput = string | (Partial<VariantHookSpec> & { text: string });
export type VariantVoiceInput = string | (Partial<VariantVoiceSpec> & { id: string });
export type VariantCtaInput = string | (Partial<VariantCtaSpec> & { text: string });

export type VariantMatrixShotInput = Partial<Shot> & {
  shotId?: number;
  duration?: number;
  voiceover?: string;
};

export type BudgetGateStrategy = "prune" | "reject";

export interface VariantMatrixInput {
  /** Base shot plan from a reference video or project script. */
  shots: VariantMatrixShotInput[];
  /** Opening hook variations (substituted into the hook/first shot). */
  hooks?: VariantHookInput[];
  /** TTS voice variations. */
  voices?: VariantVoiceInput[];
  /** Target dubbing / caption languages (e.g. en, zh, es, ja, fr, de). */
  languages?: VariantLanguage[];
  /** Ending CTA overlay variations (substituted into the CTA/last shot). */
  ctaOverlays?: VariantCtaInput[];
  /** Alias for `ctaOverlays` accepted by MCP/external callers. */
  ctas?: VariantCtaInput[];
  /** Optional caption preset variations (e.g. standard, bold, minimal, karaoke). */
  captionPresets?: string[];
  /** Optional code-rendered e-commerce overlay card preset applied across variants. */
  overlayPreset?: EcommerceOverlayType;
  /** Maximum variants to emit (default 24, hard cap 100). */
  maxVariants?: number;
  /** Estimated USD cost per rendered variant (default 0.15). */
  estimatedUnitCostUsd?: number;
  /** Optional total USD budget ceiling for the matrix run. */
  maxBudgetUsd?: number;
  /** Alias for `maxBudgetUsd` used by MCP (`budgetCapUsd`). When both are supplied, the stricter ceiling wins. */
  budgetCapUsd?: number;
  /**
   * How to handle an over-budget matrix:
   * - "prune" (default): flag budgetExceeded and keep only the affordable prefix of variants.
   * - "reject": flag budgetExceeded and refuse execution (empty variants list).
   */
  budgetStrategy?: BudgetGateStrategy;
  /** Default true — compile plan and cost estimate without authorizing billable renders. */
  dryRun?: boolean;
  /** Optional project/source reference identifier recorded on the compiled plan. */
  sourceRef?: string;
}

export interface VariantMatrixItem {
  id: string;
  index: number;
  label: string;
  hook: VariantHookSpec;
  voice: VariantVoiceSpec;
  language: string;
  ctaOverlay: VariantCtaSpec;
  captionPreset?: string;
  overlayPreset?: EcommerceOverlayType;
  shots: Shot[];
  estimatedCostUsd: number;
}

export interface VariantMatrixAxisBreakdown {
  hooks: Record<string, number>;
  voices: Record<string, number>;
  languages: Record<string, number>;
  ctaOverlays: Record<string, number>;
}

export interface VariantBudgetGate {
  status: "ok" | "pruned" | "refused";
  budgetExceeded: boolean;
  maxBudgetUsd: number | null;
  requestedCostUsd: number;
  plannedCostUsd: number;
  droppedCount: number;
  canExecute: boolean;
  message: string;
}

export interface VariantMatrixSummary {
  cartesianTotal: number;
  totalVariants: number;
  truncatedByMaxVariants: number;
  prunedByBudget: number;
  estimatedUnitCostUsd: number;
  totalEstimatedCostUsd: number;
  unprunedEstimatedCostUsd: number;
  axesCounts: {
    hooks: number;
    voices: number;
    languages: number;
    ctaOverlays: number;
    captionPresets?: number;
  };
  axisBreakdown: VariantMatrixAxisBreakdown;
}

export interface VariantMatrixPlan {
  dryRun: boolean;
  sourceRef?: string;
  maxVariants: number;
  estimatedUnitCostUsd: number;
  maxBudgetUsd: number | null;
  overlayPreset?: EcommerceOverlayType;
  captionPresets?: string[];
  budgetExceeded: boolean;
  budgetGate: VariantBudgetGate;
  variants: VariantMatrixItem[];
  summary: VariantMatrixSummary;
}

function roundUsd(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text);
}

function slugPart(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20);
  return cleaned || fallback;
}

function normalizeShots(rawShots: VariantMatrixShotInput[]): Shot[] {
  if (!Array.isArray(rawShots) || rawShots.length === 0) {
    throw new Error("Variant matrix requires at least one base shot");
  }
  const n = rawShots.length;
  return rawShots.map((raw, idx) => {
    const durationRaw = Number(raw.duration);
    const duration = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw * 100) / 100 : 3;
    const defaultType: Shot["type"] = idx === 0 ? "hook" : idx === n - 1 ? "cta" : "demo";
    const voiceover = typeof raw.voiceover === "string" ? raw.voiceover : "";
    const description =
      typeof raw.description === "string" && raw.description.trim()
        ? raw.description
        : voiceover || `Shot ${idx + 1}`;

    return {
      ...raw,
      shotId: typeof raw.shotId === "number" && Number.isFinite(raw.shotId) ? raw.shotId : idx + 1,
      type: raw.type ?? defaultType,
      duration,
      description,
      camera: typeof raw.camera === "string" && raw.camera.trim() ? raw.camera : "static",
      visualSource: raw.visualSource ?? "ai_generate",
      transition: raw.transition ?? "ffmpeg_fade",
      voiceover,
      ...(raw.textOverlay ? { textOverlay: { ...raw.textOverlay } } : {}),
      ...(raw.stockKeywords ? { stockKeywords: [...raw.stockKeywords] } : {}),
      ...(raw.referenceCut
        ? {
            referenceCut: {
              ...raw.referenceCut,
              ...(raw.referenceCut.segment ? { segment: { ...raw.referenceCut.segment } } : {}),
            },
          }
        : {}),
    };
  });
}

function normalizeHooks(hooks?: VariantHookInput[]): VariantHookSpec[] {
  const valid = (hooks ?? []).filter((item) =>
    typeof item === "string" ? item.trim().length > 0 : Boolean(item && typeof item.text === "string" && item.text.trim().length > 0),
  );
  if (valid.length === 0) {
    return [{ id: "hook-default", label: "Original Hook", text: null }];
  }
  return valid.map((item, idx) => {
    if (typeof item === "string") {
      const text = item.trim();
      return {
        id: `hook-${idx + 1}`,
        label: text.length > 28 ? `${text.slice(0, 28)}…` : text,
        text,
      };
    }
    const text = item.text.trim();
    return {
      id: item.id?.trim() || `hook-${idx + 1}`,
      label: item.label?.trim() || (text.length > 28 ? `${text.slice(0, 28)}…` : text),
      text,
      ...(item.hookId ? { hookId: item.hookId } : {}),
    };
  });
}

function normalizeVoices(voices?: VariantVoiceInput[]): VariantVoiceSpec[] {
  const valid = (voices ?? []).filter((item) =>
    typeof item === "string" ? item.trim().length > 0 : Boolean(item && typeof item.id === "string" && item.id.trim().length > 0),
  );
  if (valid.length === 0) {
    return [{ id: "default", label: "Default Voice" }];
  }
  return valid.map((item) => {
    if (typeof item === "string") {
      const id = item.trim();
      return { id, label: id };
    }
    const id = item.id.trim();
    return {
      id,
      label: item.label?.trim() || id,
      ...(typeof item.speed === "number" && Number.isFinite(item.speed) ? { speed: item.speed } : {}),
    };
  });
}

function normalizeLanguages(languages: VariantLanguage[] | undefined, baseShots: Shot[]): string[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of languages ?? []) {
    if (typeof raw !== "string") continue;
    const code = raw.trim().toLowerCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    cleaned.push(code);
  }
  if (cleaned.length > 0) return cleaned;
  const sampleText = baseShots.map((s) => `${s.voiceover} ${s.description}`).join(" ");
  return [hasCjk(sampleText) ? "zh" : "en"];
}

function normalizeCtaOverlays(ctaOverlays?: VariantCtaInput[]): VariantCtaSpec[] {
  const valid = (ctaOverlays ?? []).filter((item) =>
    typeof item === "string" ? item.trim().length > 0 : Boolean(item && typeof item.text === "string" && item.text.trim().length > 0),
  );
  if (valid.length === 0) {
    return [{ id: "cta-default", label: "Original CTA", text: null, style: "highlight" }];
  }
  return valid.map((item, idx) => {
    if (typeof item === "string") {
      const text = item.trim();
      return {
        id: `cta-${idx + 1}`,
        label: text.length > 24 ? `${text.slice(0, 24)}…` : text,
        text,
        style: "highlight",
      };
    }
    const text = item.text.trim();
    return {
      id: item.id?.trim() || `cta-${idx + 1}`,
      label: item.label?.trim() || (text.length > 24 ? `${text.slice(0, 24)}…` : text),
      text,
      style: item.style ?? "highlight",
      ...(typeof item.voiceover === "string" && item.voiceover.trim() ? { voiceover: item.voiceover.trim() } : {}),
    };
  });
}

function cloneAndSubstituteShots(
  baseShots: Shot[],
  hook: VariantHookSpec,
  language: string,
  ctaOverlay: VariantCtaSpec,
): Shot[] {
  const hookIdx = (() => {
    const found = baseShots.findIndex((s) => s.type === "hook");
    return found >= 0 ? found : 0;
  })();

  const ctaIdx = (() => {
    for (let i = baseShots.length - 1; i >= 0; i--) {
      if (baseShots[i].type === "cta") return i;
    }
    return baseShots.length - 1;
  })();

  return baseShots.map((shot, idx) => {
    const next: Shot = {
      ...shot,
      dubLanguage: language,
      ...(shot.textOverlay ? { textOverlay: { ...shot.textOverlay } } : {}),
      ...(shot.stockKeywords ? { stockKeywords: [...shot.stockKeywords] } : {}),
      ...(shot.referenceCut
        ? {
            referenceCut: {
              ...shot.referenceCut,
              ...(shot.referenceCut.segment ? { segment: { ...shot.referenceCut.segment } } : {}),
            },
          }
        : {}),
    };

    if (idx === hookIdx && hook.text !== null) {
      next.voiceover = hook.text;
      next.textOverlay = {
        text: hook.text,
        style: shot.textOverlay?.style ?? "title",
      };
    }

    if (idx === ctaIdx && ctaOverlay.text !== null) {
      next.textOverlay = {
        text: ctaOverlay.text,
        style: ctaOverlay.style ?? "highlight",
      };
      if (idx !== hookIdx) {
        if (ctaOverlay.voiceover) {
          next.voiceover = ctaOverlay.voiceover;
        } else if (!next.voiceover.trim()) {
          next.voiceover = ctaOverlay.text;
        }
      }
    }

    return next;
  });
}

function clampMaxVariants(raw?: number): number {
  if (raw === undefined || raw === null) return DEFAULT_MAX_VARIANTS;
  if (!Number.isFinite(raw)) return DEFAULT_MAX_VARIANTS;
  return Math.max(1, Math.min(HARD_MAX_VARIANTS, Math.floor(raw)));
}

function resolveUnitCost(raw?: number): number {
  if (raw === undefined || raw === null) return DEFAULT_ESTIMATED_UNIT_COST_USD;
  if (!Number.isFinite(raw) || raw < 0) {
    throw new Error("estimatedUnitCostUsd must be a non-negative finite number");
  }
  return roundUsd(raw);
}

function resolveMaxBudget(raw?: number): number | null {
  if (raw === undefined || raw === null) return null;
  if (!Number.isFinite(raw) || raw < 0) {
    throw new Error("maxBudgetUsd must be a non-negative finite number");
  }
  return roundUsd(raw);
}

function countAxisBreakdown(variants: VariantMatrixItem[]): VariantMatrixAxisBreakdown {
  const hooks: Record<string, number> = {};
  const voices: Record<string, number> = {};
  const languages: Record<string, number> = {};
  const ctaOverlays: Record<string, number> = {};

  for (const variant of variants) {
    hooks[variant.hook.id] = (hooks[variant.hook.id] ?? 0) + 1;
    voices[variant.voice.id] = (voices[variant.voice.id] ?? 0) + 1;
    languages[variant.language] = (languages[variant.language] ?? 0) + 1;
    ctaOverlays[variant.ctaOverlay.id] = (ctaOverlays[variant.ctaOverlay.id] ?? 0) + 1;
  }

  return { hooks, voices, languages, ctaOverlays };
}

function normalizeCaptionPresets(raw?: string[]): string[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const item of raw ?? []) {
    if (typeof item !== "string") continue;
    const code = item.trim().toLowerCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    cleaned.push(code);
  }
  return cleaned;
}

function resolveEffectiveBudget(maxBudgetUsd?: number, budgetCapUsd?: number): number | null {
  const a = resolveMaxBudget(maxBudgetUsd);
  const b = resolveMaxBudget(budgetCapUsd);
  if (a !== null && b !== null) return Math.min(a, b);
  return a ?? b;
}

/**
 * Compile a deterministic N×M A/B variant matrix across hooks, voices, languages, and CTA overlays.
 */
export function compileVariantMatrix(input: VariantMatrixInput): VariantMatrixPlan {
  const baseShots = normalizeShots(input.shots);
  const hooks = normalizeHooks(input.hooks);
  const voices = normalizeVoices(input.voices);
  const languages = normalizeLanguages(input.languages, baseShots);
  const ctaOverlays = normalizeCtaOverlays(input.ctaOverlays ?? input.ctas);
  const explicitCaptionPresets = normalizeCaptionPresets(input.captionPresets);
  const captionAxis: Array<string | undefined> =
    explicitCaptionPresets.length > 0 ? explicitCaptionPresets : [undefined];
  const overlayPreset = input.overlayPreset;

  const maxVariants = clampMaxVariants(input.maxVariants);
  const estimatedUnitCostUsd = resolveUnitCost(input.estimatedUnitCostUsd);
  const maxBudgetUsd = resolveEffectiveBudget(input.maxBudgetUsd, input.budgetCapUsd);
  const budgetStrategy: BudgetGateStrategy = input.budgetStrategy === "reject" ? "reject" : "prune";
  const dryRun = input.dryRun !== false;

  const cartesianTotal =
    hooks.length * voices.length * languages.length * ctaOverlays.length * captionAxis.length;

  // Deterministically generate Cartesian product up to maxVariants
  const cappedCandidates: VariantMatrixItem[] = [];
  outer: for (const hook of hooks) {
    for (const voice of voices) {
      for (const language of languages) {
        for (const ctaOverlay of ctaOverlays) {
          for (const captionPreset of captionAxis) {
            if (cappedCandidates.length >= maxVariants) break outer;
            const index = cappedCandidates.length + 1;
            const idParts = [
              `v${String(index).padStart(3, "0")}`,
              slugPart(hook.id, "hook"),
              slugPart(voice.id, "voice"),
              slugPart(language, "lang"),
              slugPart(ctaOverlay.id, "cta"),
            ];
            if (captionPreset) idParts.push(slugPart(captionPreset, "cap"));
            const id = idParts.join("_");

            const labelParts = [hook.label, voice.label, language.toUpperCase(), ctaOverlay.label];
            if (captionPreset) labelParts.push(captionPreset);
            const label = labelParts.join(" × ");

            cappedCandidates.push({
              id,
              index,
              label,
              hook: { ...hook },
              voice: { ...voice },
              language,
              ctaOverlay: { ...ctaOverlay },
              ...(captionPreset ? { captionPreset } : {}),
              ...(overlayPreset ? { overlayPreset } : {}),
              shots: cloneAndSubstituteShots(baseShots, hook, language, ctaOverlay),
              estimatedCostUsd: estimatedUnitCostUsd,
            });
          }
        }
      }
    }
  }

  const truncatedByMaxVariants = Math.max(0, cartesianTotal - cappedCandidates.length);
  const unprunedEstimatedCostUsd = roundUsd(cappedCandidates.length * estimatedUnitCostUsd);

  let variants = cappedCandidates;
  let budgetExceeded = false;
  let prunedByBudget = 0;
  let gateStatus: VariantBudgetGate["status"] = "ok";
  let gateMessage = "Within budget limits";

  if (maxBudgetUsd !== null && unprunedEstimatedCostUsd > maxBudgetUsd + 1e-9) {
    budgetExceeded = true;
    const maxAffordable =
      estimatedUnitCostUsd > 0 ? Math.floor((maxBudgetUsd + 1e-9) / estimatedUnitCostUsd) : cappedCandidates.length;

    if (budgetStrategy === "reject") {
      variants = [];
      prunedByBudget = cappedCandidates.length;
      gateStatus = "refused";
      gateMessage = `Estimated cost $${unprunedEstimatedCostUsd.toFixed(2)} exceeds maxBudgetUsd $${maxBudgetUsd.toFixed(2)}; execution refused`;
    } else {
      variants = cappedCandidates.slice(0, Math.max(0, maxAffordable));
      prunedByBudget = cappedCandidates.length - variants.length;
      gateStatus = variants.length > 0 ? "pruned" : "refused";
      gateMessage =
        variants.length > 0
          ? `Estimated cost $${unprunedEstimatedCostUsd.toFixed(2)} exceeded maxBudgetUsd $${maxBudgetUsd.toFixed(2)}; pruned ${prunedByBudget} variant(s) to fit budget`
          : `Single variant cost $${estimatedUnitCostUsd.toFixed(2)} exceeds maxBudgetUsd $${maxBudgetUsd.toFixed(2)}; 0 variants affordable`;
    }
  }

  const totalEstimatedCostUsd = roundUsd(variants.length * estimatedUnitCostUsd);
  const canExecute = !dryRun && gateStatus !== "refused" && variants.length > 0;

  return {
    dryRun,
    ...(input.sourceRef ? { sourceRef: input.sourceRef } : {}),
    maxVariants,
    estimatedUnitCostUsd,
    maxBudgetUsd,
    ...(overlayPreset ? { overlayPreset } : {}),
    ...(explicitCaptionPresets.length > 0 ? { captionPresets: explicitCaptionPresets } : {}),
    budgetExceeded,
    budgetGate: {
      status: gateStatus,
      budgetExceeded,
      maxBudgetUsd,
      requestedCostUsd: unprunedEstimatedCostUsd,
      plannedCostUsd: totalEstimatedCostUsd,
      droppedCount: prunedByBudget,
      canExecute,
      message: gateMessage,
    },
    variants,
    summary: {
      cartesianTotal,
      totalVariants: variants.length,
      truncatedByMaxVariants,
      prunedByBudget,
      estimatedUnitCostUsd,
      totalEstimatedCostUsd,
      unprunedEstimatedCostUsd,
      axesCounts: {
        hooks: hooks.length,
        voices: voices.length,
        languages: languages.length,
        ctaOverlays: ctaOverlays.length,
        ...(explicitCaptionPresets.length > 0 ? { captionPresets: explicitCaptionPresets.length } : {}),
      },
      axisBreakdown: countAxisBreakdown(variants),
    },
  };
}
