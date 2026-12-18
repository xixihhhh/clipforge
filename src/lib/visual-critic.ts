/**
 * Post-Compose VLM Frame Critic.
 *
 * Compares `[originalProductPhoto, renderedContactSheet]` against platform UI safe zones
 * (`douyin`, `tiktok`, `xiaohongshu`, `reels`, `shorts`), parses machine-readable visual
 * defects, and splits remediation into:
 *   1. `$0 Auto-Reposition Patches` (concrete `offsetX`/`offsetY`/anchor nudges for layout
 *      defects: `overlay_covers_face`, `overlay_covers_product`, `safe_zone_breach`,
 *      `caption_clipped`) — zero re-generation cost!
 *   2. Bounded Generative Repair Recommendations (linked to ClipForge's `video-repair-plan.ts`
 *      `deriveRepairWindow` + `sanitizeRepairRegion`) for `product_label_morph`.
 *
 * Pure functions, zero network I/O — testable with mocked VLM responses and reusable by MCP/API.
 */
import {
  getPlatformSafeZone,
  type OverlayAnchor,
  type OverlayPlacement,
  type SafeZoneRect,
} from "@/lib/ecommerce-overlays";
import { getPlatformSpec } from "@/lib/platform-specs";
import {
  deriveRepairWindow,
  sanitizeRepairRegion,
  type RepairRegion,
  type RepairWindow,
} from "@/lib/video-repair-plan";

export const VISUAL_CRITIC_PLATFORMS = [
  "douyin",
  "tiktok",
  "xiaohongshu",
  "reels",
  "shorts",
] as const;

export type VisualCriticPlatform = (typeof VISUAL_CRITIC_PLATFORMS)[number];

export const VISUAL_CRITIC_DEFECT_CODES = [
  "overlay_covers_face",
  "overlay_covers_product",
  "safe_zone_breach",
  "product_label_morph",
  "caption_clipped",
] as const;

export type VisualCriticDefectCode = (typeof VISUAL_CRITIC_DEFECT_CODES)[number];

export type VisualCriticSeverity = "low" | "medium" | "high" | "critical";

export interface VisualCriticPromptInput {
  platform: VisualCriticPlatform | string;
  originalProductPhotoUri: string;
  renderedContactSheetUri: string;
  width?: number;
  height?: number;
  productName?: string;
  frameTimes?: number[];
  overlays?: Array<{
    id: string;
    type?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    startSec?: number;
    endSec?: number;
  }>;
  locale?: "zh" | "en";
}

export interface VisualCriticPromptBundle {
  platform: VisualCriticPlatform;
  dimensions: { width: number; height: number };
  safeZone: SafeZoneRect;
  images: [
    { role: "original_product_photo"; uri: string },
    { role: "rendered_contact_sheet"; uri: string },
  ];
  systemPrompt: string;
  userPrompt: string;
  responseJsonSchema: Record<string, unknown>;
}

export interface VisualCriticDefect {
  code: VisualCriticDefectCode;
  severity: VisualCriticSeverity;
  frameIndex?: number;
  timeSec?: number;
  shotId?: number;
  overlayId?: string;
  /** Normalized frame bbox [0..1] where the defect was observed. */
  region?: RepairRegion;
  summary: string;
  evidence?: string;
}

/** Zero-cost deterministic overlay / caption layout nudge computed from a layout defect. */
export interface AutoRepositionPatch {
  costUsd: 0;
  target: "overlay" | "caption";
  overlayId?: string;
  defectCode: Exclude<VisualCriticDefectCode, "product_label_morph">;
  offsetX: number;
  offsetY: number;
  recommendedAnchor?: OverlayAnchor;
  scaleFactor?: number;
  reason: string;
}

/** Bounded generative repair recommendation linked to ClipForge's `video-repair-plan.ts`. */
export interface BoundedRepairRecommendation {
  defectCode: "product_label_morph";
  shotId: number;
  window: RepairWindow;
  requestedScope: "temporal" | "region";
  region?: RepairRegion;
  reason: string;
  repairPlanEndpoint: string;
  repairRequestBody: {
    shotId: number;
    requestedScope: "temporal" | "region";
    requestedWindow: RepairWindow;
    requestedRegion?: RepairRegion;
    issueSummary: string;
  };
}

export interface VisualCriticParseContext {
  platform: VisualCriticPlatform | string;
  projectId?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  frameTimes?: number[];
  overlays?: Array<{
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
}

export interface VisualCriticReport {
  platform: VisualCriticPlatform;
  verdict: "pass" | "warn" | "fail";
  overallScore: number;
  dimensions: { width: number; height: number };
  safeZone: SafeZoneRect;
  defects: VisualCriticDefect[];
  autoRepositionPatches: AutoRepositionPatch[];
  repairRecommendations: BoundedRepairRecommendation[];
  estimatedFixCostUsd: number;
  summary: string;
  parseWarnings: string[];
}

const VALID_PLATFORMS = new Set<string>(VISUAL_CRITIC_PLATFORMS);
const VALID_DEFECT_CODES = new Set<string>(VISUAL_CRITIC_DEFECT_CODES);
const VALID_SEVERITIES = new Set<VisualCriticSeverity>(["low", "medium", "high", "critical"]);

function normalizePlatform(raw?: string): VisualCriticPlatform {
  const key = (raw ?? "tiktok").trim().toLowerCase();
  return VALID_PLATFORMS.has(key) ? (key as VisualCriticPlatform) : "tiktok";
}

function resolveDimensions(platform: VisualCriticPlatform, width?: number, height?: number): { width: number; height: number } {
  const spec = getPlatformSpec(platform);
  const w = typeof width === "number" && Number.isFinite(width) && width > 0 ? Math.round(width) : (spec?.w ?? 1080);
  const h = typeof height === "number" && Number.isFinite(height) && height > 0 ? Math.round(height) : (spec?.h ?? 1920);
  return { width: w, height: h };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Build a deterministic multimodal VLM frame-critic prompt comparing
 * `[originalProductPhoto, renderedContactSheet]` against exact platform safe-zone bounds.
 */
export function buildVisualCriticPrompt(input: VisualCriticPromptInput): VisualCriticPromptBundle {
  const platform = normalizePlatform(input.platform);
  const dimensions = resolveDimensions(platform, input.width, input.height);
  const safeZone = getPlatformSafeZone(platform, dimensions.width, dimensions.height);

  const topPct = Math.round((safeZone.top / dimensions.height) * 100);
  const bottomPct = Math.round((safeZone.bottom / dimensions.height) * 100);
  const leftPct = Math.round((safeZone.left / dimensions.width) * 100);
  const rightPct = Math.round((safeZone.right / dimensions.width) * 100);

  const responseJsonSchema = {
    type: "object",
    required: ["overallScore", "defects", "summary"],
    properties: {
      overallScore: { type: "number", minimum: 0, maximum: 100 },
      summary: { type: "string" },
      defects: {
        type: "array",
        items: {
          type: "object",
          required: ["code", "severity", "summary"],
          properties: {
            code: { type: "string", enum: [...VISUAL_CRITIC_DEFECT_CODES] },
            severity: { type: "string", enum: ["low", "medium", "high", "critical"] },
            frameIndex: { type: "integer", minimum: 0 },
            timeSec: { type: "number", minimum: 0 },
            shotId: { type: "integer", minimum: 1 },
            overlayId: { type: "string" },
            region: {
              type: "object",
              properties: {
                x: { type: "number", minimum: 0, maximum: 1 },
                y: { type: "number", minimum: 0, maximum: 1 },
                width: { type: "number", minimum: 0.05, maximum: 1 },
                height: { type: "number", minimum: 0.05, maximum: 1 },
              },
            },
            summary: { type: "string" },
            evidence: { type: "string" },
          },
        },
      },
    },
  };

  const isZh = input.locale === "zh";
  const systemPrompt = isZh
    ? [
        "你是 ClipForge 严苛的成片视觉质检官（Post-Compose VLM Frame Critic）。",
        "你将收到两张图：Image 1 = 商品原图（originalProductPhoto），Image 2 = 成片接触表（renderedContactSheet，每格对应一个采样时刻）。",
        "只报告有明确画面证据的缺陷，绝不编造。只允许使用以下 5 种机器可读缺陷码：",
        "- overlay_covers_face：贴片/信息卡遮挡了出镜人物面部或眼睛",
        "- overlay_covers_product：贴片/信息卡遮挡了核心商品主体或关键卖点区域",
        "- safe_zone_breach：贴片、关键文字或 CTA 落入了平台 UI 遮挡区（顶部标签、右侧点赞栏、底部文案与小黄车区）",
        "- product_label_morph：与商品原图对比，成片中商品包装、Logo、文字标签发生明显变形/乱码/颜色失真",
        "- caption_clipped：字幕被画面边缘裁切、过长换行溢出或撞到底部平台 UI 区",
        "严格输出单个 JSON 对象，不要包含额外解释文本。",
      ].join("\n")
    : [
        "You are ClipForge's strict Post-Compose VLM Frame Critic.",
        "You receive two images: Image 1 = originalProductPhoto (ground-truth product reference), Image 2 = renderedContactSheet (sampled video strip).",
        "Report ONLY visually evidenced defects using strictly these 5 machine-readable defect codes:",
        "- overlay_covers_face: an overlay card/badge obscures a presenter's face or eyes",
        "- overlay_covers_product: an overlay card/badge obscures the hero product or key demo area",
        "- safe_zone_breach: any overlay, key callout, or CTA crosses into platform UI chrome (top bar, right action column, bottom captions/cart anchor)",
        "- product_label_morph: compared against originalProductPhoto, the product packaging, brand mark, or label text visibly warps, melts, or hallucinates",
        "- caption_clipped: burned-in captions clip against left/right edges or collide with the bottom platform UI zone",
        "Return strictly ONE valid JSON object matching the schema with no surrounding prose.",
      ].join("\n");

  const frameMap = Array.isArray(input.frameTimes) && input.frameTimes.length > 0
    ? input.frameTimes.map((t, i) => `frame[${i}]=${t.toFixed(2)}s`).join(", ")
    : "evenly sampled contact sheet frames left-to-right";

  const overlayLines = Array.isArray(input.overlays) && input.overlays.length > 0
    ? input.overlays
        .map(
          (ov) =>
            `- id=${ov.id}${ov.type ? ` (${ov.type})` : ""}${ov.x != null && ov.y != null ? ` pos=(${ov.x},${ov.y})` : ""}${ov.width && ov.height ? ` size=${ov.width}x${ov.height}` : ""}${ov.startSec != null ? ` window=${ov.startSec}-${ov.endSec ?? "?"}s` : ""}`,
        )
        .join("\n")
    : "- (inspect visible burned-in overlays directly from contact sheet)";

  const userPrompt = [
    `Target platform: ${platform} (${dimensions.width}x${dimensions.height})`,
    `Product: ${input.productName?.trim() || "Unknown product (verify strictly against Image 1)"}`,
    `Platform UI Safe Zone (keep ALL overlays & captions inside):`,
    `- Keep clear of TOP ${topPct}% (${safeZone.top}px), BOTTOM ${bottomPct}% (${safeZone.bottom}px), LEFT ${leftPct}% (${safeZone.left}px), RIGHT ${rightPct}% (${safeZone.right}px)`,
    `- Safe interior box: x=[${safeZone.left}..${safeZone.left + safeZone.width}], y=[${safeZone.top}..${safeZone.top + safeZone.height}]`,
    `Contact sheet frame timestamps: ${frameMap}`,
    `Known overlays:\n${overlayLines}`,
    `Compare Image 1 (originalProductPhoto) vs Image 2 (renderedContactSheet). Emit JSON with { overallScore, summary, defects }.`,
  ].join("\n\n");

  return {
    platform,
    dimensions,
    safeZone,
    images: [
      { role: "original_product_photo", uri: input.originalProductPhotoUri.trim() },
      { role: "rendered_contact_sheet", uri: input.renderedContactSheetUri.trim() },
    ],
    systemPrompt,
    userPrompt,
    responseJsonSchema,
  };
}

function extractJsonObject(raw: unknown): { data: Record<string, unknown> | null; warning?: string } {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { data: raw as Record<string, unknown> };
  }
  if (typeof raw !== "string" || !raw.trim()) {
    return { data: null, warning: "empty_vlm_response" };
  }

  const trimmed = raw.trim();
  // Try direct JSON first
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { data: parsed as Record<string, unknown> };
    }
  } catch {
    // Fall through to fenced / brace extraction
  }

  // Try ```json ... ``` fenced block
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { data: parsed as Record<string, unknown> };
      }
    } catch {
      // Fall through
    }
  }

  // Fallback: outermost `{ ... }` slice
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { data: parsed as Record<string, unknown> };
      }
    } catch {
      // Invalid JSON
    }
  }

  return { data: null, warning: "unparseable_vlm_json" };
}

function buildAutoRepositionPatchForDefect(
  defect: VisualCriticDefect,
  dimensions: { width: number; height: number },
  safeZone: SafeZoneRect,
  overlayLookup: Map<string, { id: string; x: number; y: number; width: number; height: number }>,
): AutoRepositionPatch | null {
  if (defect.code === "product_label_morph") return null;

  const { width, height } = dimensions;
  const safeRight = safeZone.left + safeZone.width;
  const safeBottom = safeZone.top + safeZone.height;
  const knownOverlay = defect.overlayId ? overlayLookup.get(defect.overlayId) : undefined;

  if (defect.code === "caption_clipped") {
    const region = defect.region;
    const isHorizontalClip = Boolean(region && (region.x < 0.05 || region.x + region.width > 0.92));
    const liftPx = Math.max(84, Math.round(height * 0.06));
    return {
      costUsd: 0,
      target: "caption",
      defectCode: "caption_clipped",
      offsetX: 0,
      offsetY: -liftPx,
      recommendedAnchor: "bottom-center",
      ...(isHorizontalClip ? { scaleFactor: 0.88 } : {}),
      reason: isHorizontalClip
        ? `Shrink caption width to 88% and lift by ${liftPx}px to clear platform edge & bottom UI chrome ($0 re-compose).`
        : `Lift caption baseline by ${liftPx}px above platform bottom UI chrome ($0 re-compose).`,
    };
  }

  if (defect.code === "safe_zone_breach") {
    let boxLeft: number;
    let boxTop: number;
    let boxRight: number;
    let boxBottom: number;

    if (knownOverlay) {
      boxLeft = knownOverlay.x;
      boxTop = knownOverlay.y;
      boxRight = knownOverlay.x + knownOverlay.width;
      boxBottom = knownOverlay.y + knownOverlay.height;
    } else if (defect.region) {
      boxLeft = Math.round(defect.region.x * width);
      boxTop = Math.round(defect.region.y * height);
      boxRight = Math.round((defect.region.x + defect.region.width) * width);
      boxBottom = Math.round((defect.region.y + defect.region.height) * height);
    } else {
      // Conservative default nudge away from right & bottom chrome
      return {
        costUsd: 0,
        target: "overlay",
        ...(defect.overlayId ? { overlayId: defect.overlayId } : {}),
        defectCode: "safe_zone_breach",
        offsetX: -Math.round(width * 0.08),
        offsetY: -Math.round(height * 0.08),
        recommendedAnchor: "bottom-left",
        reason: "Nudge overlay inward and upward into platform safe zone ($0 re-compose).",
      };
    }

    let dx = 0;
    let dy = 0;
    if (boxLeft < safeZone.left) dx = safeZone.left - boxLeft;
    else if (boxRight > safeRight) dx = safeRight - boxRight;

    if (boxTop < safeZone.top) dy = safeZone.top - boxTop;
    else if (boxBottom > safeBottom) dy = safeBottom - boxBottom;

    if (dx === 0 && dy === 0) {
      dy = -Math.round(height * 0.05);
    }

    const recommendedAnchor: OverlayAnchor = dy < 0 ? "bottom-left" : dy > 0 ? "top-left" : "bottom-left";
    return {
      costUsd: 0,
      target: "overlay",
      ...(defect.overlayId ? { overlayId: defect.overlayId } : {}),
      defectCode: "safe_zone_breach",
      offsetX: Math.round(dx),
      offsetY: Math.round(dy),
      recommendedAnchor,
      reason: `Shift overlay by (${Math.round(dx)}px, ${Math.round(dy)}px) so bounding box stays strictly within platform safe zone ($0 re-compose).`,
    };
  }

  if (defect.code === "overlay_covers_face") {
    // Faces typically occupy upper-center; move card down into lower-left safe slot (or up if face is low)
    const faceCenterY = defect.region ? defect.region.y + defect.region.height / 2 : 0.34;
    const moveDown = faceCenterY < 0.58;
    const targetY = moveDown ? safeBottom - (knownOverlay?.height ?? 180) : safeZone.top;
    const currentY = knownOverlay?.y ?? Math.round(faceCenterY * height);
    const offsetY = Math.round(targetY - currentY) || (moveDown ? Math.round(height * 0.24) : -Math.round(height * 0.2));
    return {
      costUsd: 0,
      target: "overlay",
      ...(defect.overlayId ? { overlayId: defect.overlayId } : {}),
      defectCode: "overlay_covers_face",
      offsetX: knownOverlay ? Math.round(safeZone.left - knownOverlay.x) : 0,
      offsetY,
      recommendedAnchor: moveDown ? "bottom-left" : "top-left",
      reason: `Reposition overlay to ${moveDown ? "bottom-left" : "top-left"} safe zone to clear presenter face ($0 re-compose).`,
    };
  }

  // overlay_covers_product: shift to opposite vertical half of safe zone
  const prodCenterY = defect.region ? defect.region.y + defect.region.height / 2 : 0.56;
  const moveUp = prodCenterY >= 0.45;
  const targetY = moveUp ? safeZone.top : safeBottom - (knownOverlay?.height ?? 180);
  const currentY = knownOverlay?.y ?? Math.round(prodCenterY * height);
  const offsetY = Math.round(targetY - currentY) || (moveUp ? -Math.round(height * 0.25) : Math.round(height * 0.22));

  return {
    costUsd: 0,
    target: "overlay",
    ...(defect.overlayId ? { overlayId: defect.overlayId } : {}),
    defectCode: "overlay_covers_product",
    offsetX: knownOverlay ? Math.round(safeZone.left - knownOverlay.x) : 0,
    offsetY,
    recommendedAnchor: moveUp ? "top-left" : "bottom-left",
    reason: `Move overlay to ${moveUp ? "top-left" : "bottom-left"} safe zone so hero product stays unobstructed ($0 re-compose).`,
  };
}

/**
 * Parse a multimodal VLM critic response into structured defects, `$0` auto-reposition
 * patches for layout issues, and bounded `video-repair-plan.ts` recommendations for
 * generative label morphing.
 */
export function parseVisualCriticResponse(
  rawResponse: string | unknown,
  context: VisualCriticParseContext,
): VisualCriticReport {
  const platform = normalizePlatform(context.platform);
  const dimensions = resolveDimensions(platform, context.width, context.height);
  const safeZone = getPlatformSafeZone(platform, dimensions.width, dimensions.height);
  const durationSec =
    typeof context.durationSec === "number" && Number.isFinite(context.durationSec) && context.durationSec > 0
      ? context.durationSec
      : Math.max(5, ...(context.frameTimes ?? [5]));
  const parseWarnings: string[] = [];

  const extracted = extractJsonObject(rawResponse);
  if (!extracted.data) {
    if (extracted.warning) parseWarnings.push(extracted.warning);
    return {
      platform,
      verdict: "warn",
      overallScore: 0,
      dimensions,
      safeZone,
      defects: [],
      autoRepositionPatches: [],
      repairRecommendations: [],
      estimatedFixCostUsd: 0,
      summary: "VLM response could not be parsed as JSON; manual eyeball review required.",
      parseWarnings,
    };
  }

  const rawDefects = Array.isArray(extracted.data.defects) ? extracted.data.defects : [];
  const defects: VisualCriticDefect[] = [];
  const seenKeys = new Set<string>();

  for (const item of rawDefects) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawCode = typeof rec.code === "string" ? rec.code.trim().toLowerCase() : "";
    if (!VALID_DEFECT_CODES.has(rawCode)) {
      parseWarnings.push(`ignored_unknown_defect_code:${rawCode || "empty"}`);
      continue;
    }
    const code = rawCode as VisualCriticDefectCode;
    const rawSev = typeof rec.severity === "string" ? rec.severity.trim().toLowerCase() : "medium";
    const severity: VisualCriticSeverity = VALID_SEVERITIES.has(rawSev as VisualCriticSeverity)
      ? (rawSev as VisualCriticSeverity)
      : "medium";
    const frameIndex =
      typeof rec.frameIndex === "number" && Number.isInteger(rec.frameIndex) && rec.frameIndex >= 0
        ? rec.frameIndex
        : undefined;
    const timeSec =
      typeof rec.timeSec === "number" && Number.isFinite(rec.timeSec) && rec.timeSec >= 0
        ? round2(rec.timeSec)
        : frameIndex !== undefined && Array.isArray(context.frameTimes) && typeof context.frameTimes[frameIndex] === "number"
          ? round2(context.frameTimes[frameIndex])
          : undefined;
    const shotId =
      typeof rec.shotId === "number" && Number.isInteger(rec.shotId) && rec.shotId > 0
        ? rec.shotId
        : undefined;
    const overlayId = typeof rec.overlayId === "string" && rec.overlayId.trim() ? rec.overlayId.trim() : undefined;
    const region = sanitizeRepairRegion(rec.region);
    const summary = typeof rec.summary === "string" && rec.summary.trim() ? rec.summary.trim() : code;
    const evidence = typeof rec.evidence === "string" && rec.evidence.trim() ? rec.evidence.trim() : undefined;

    const dedupeKey = `${code}:${frameIndex ?? ""}:${overlayId ?? ""}:${shotId ?? ""}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    defects.push({
      code,
      severity,
      ...(frameIndex !== undefined ? { frameIndex } : {}),
      ...(timeSec !== undefined ? { timeSec } : {}),
      ...(shotId !== undefined ? { shotId } : {}),
      ...(overlayId ? { overlayId } : {}),
      ...(region ? { region } : {}),
      summary,
      ...(evidence ? { evidence } : {}),
    });
  }

  const overlayLookup = new Map<string, { id: string; x: number; y: number; width: number; height: number }>();
  for (const ov of context.overlays ?? []) {
    overlayLookup.set(ov.id, ov);
  }

  const autoRepositionPatches: AutoRepositionPatch[] = [];
  const repairRecommendations: BoundedRepairRecommendation[] = [];

  for (const defect of defects) {
    if (defect.code === "product_label_morph") {
      const { window } = deriveRepairWindow(durationSec, {
        issues: [
          {
            code: "product_label_morph",
            dimension: "subject-fidelity",
            severity: defect.severity === "low" || defect.severity === "medium" ? "warning" : "critical",
            summary: defect.summary,
            suggestedFix: "Run bounded region/temporal retake anchored to originalProductPhoto.",
            ...(defect.timeSec !== undefined ? { time: defect.timeSec } : {}),
          },
        ],
      });
      const shotId = defect.shotId ?? 1;
      const requestedScope: "temporal" | "region" = defect.region ? "region" : "temporal";
      const projectPathId = context.projectId?.trim() || "<projectId>";

      repairRecommendations.push({
        defectCode: "product_label_morph",
        shotId,
        window,
        requestedScope,
        ...(defect.region ? { region: defect.region } : {}),
        reason: `Product label/packaging drift cannot be fixed by shifting overlays; trigger bounded ${requestedScope} retake via video-repair-plan (${window.start.toFixed(2)}s–${window.end.toFixed(2)}s).`,
        repairPlanEndpoint: `/api/project/${projectPathId}/repair`,
        repairRequestBody: {
          shotId,
          requestedScope,
          requestedWindow: window,
          ...(defect.region ? { requestedRegion: defect.region } : {}),
          issueSummary: defect.summary,
        },
      });
    } else {
      const patch = buildAutoRepositionPatchForDefect(defect, dimensions, safeZone, overlayLookup);
      if (patch) autoRepositionPatches.push(patch);
    }
  }

  const rawScore = Number(extracted.data.overallScore);
  const penalty = defects.reduce((acc, d) => {
    if (d.severity === "critical") return acc + 35;
    if (d.severity === "high") return acc + 22;
    if (d.severity === "medium") return acc + 12;
    return acc + 5;
  }, 0);
  const overallScore = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, Math.round(rawScore)))
    : Math.max(0, 100 - penalty);

  const hasCritical = defects.some((d) => d.severity === "critical");
  const hasSevereMorph = defects.some(
    (d) => d.code === "product_label_morph" && (d.severity === "high" || d.severity === "critical"),
  );
  const highCount = defects.filter((d) => d.severity === "high").length;

  const verdict: VisualCriticReport["verdict"] =
    hasCritical || hasSevereMorph || highCount >= 2 ? "fail" : defects.length > 0 ? "warn" : "pass";

  // Layout patches are strictly $0; generative repairs carry a bounded retake estimate
  const estimatedFixCostUsd = round2(repairRecommendations.length * 0.18);

  const summary =
    typeof extracted.data.summary === "string" && extracted.data.summary.trim()
      ? extracted.data.summary.trim()
      : defects.length === 0
        ? `No visual defects detected against ${platform} safe zones.`
        : `Detected ${defects.length} defect(s): ${autoRepositionPatches.length} $0 auto-reposition patch(es), ${repairRecommendations.length} bounded generative repair(s).`;

  return {
    platform,
    verdict,
    overallScore,
    dimensions,
    safeZone,
    defects,
    autoRepositionPatches,
    repairRecommendations,
    estimatedFixCostUsd,
    summary,
    parseWarnings,
  };
}

/**
 * Apply `$0` `AutoRepositionPatch` nudges onto existing overlay placements and re-clamp
 * strictly inside the target platform's safe zone. Pure function.
 */
export function applyAutoRepositionPatches<
  T extends Pick<OverlayPlacement, "id" | "x" | "y" | "width" | "height">,
>(
  placements: T[],
  patches: AutoRepositionPatch[],
  opts: { platform: VisualCriticPlatform | string; width?: number; height?: number },
): T[] {
  const platform = normalizePlatform(opts.platform);
  const dims = resolveDimensions(platform, opts.width, opts.height);
  const safe = getPlatformSafeZone(platform, dims.width, dims.height);
  const maxRight = safe.left + safe.width;
  const maxBottom = safe.top + safe.height;

  const overlayPatches = patches.filter((p) => p.target === "overlay");
  if (overlayPatches.length === 0) return placements.map((p) => ({ ...p }));

  return placements.map((item) => {
    const matched = overlayPatches.filter((p) => !p.overlayId || p.overlayId === item.id);
    if (matched.length === 0) return { ...item };

    let nextX = item.x;
    let nextY = item.y;
    for (const patch of matched) {
      nextX += patch.offsetX;
      nextY += patch.offsetY;
    }

    const clampedX = Math.max(safe.left, Math.min(Math.max(safe.left, maxRight - item.width), Math.round(nextX)));
    const clampedY = Math.max(safe.top, Math.min(Math.max(safe.top, maxBottom - item.height), Math.round(nextY)));
    return { ...item, x: clampedX, y: clampedY };
  });
}
