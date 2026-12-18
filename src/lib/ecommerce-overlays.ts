/**
 * Deterministic code-rendered e-commerce motion overlay layer.
 *
 * Generates XML/XSS-safe vector SVG overlay cards across 10 presets:
 *   - Core 5: price-drop, spec-bullets, before-after, countdown-bar, cta-pill
 *   - Kinetic 5: price-drop-slam, live-comment-box, ticking-checklist, tactile-receipt, before-after-wipe
 *
 * Also builds safe-zone-aware FFmpeg `overlay` filtergraph expressions supporting:
 *   - Kinetic entrance motion (`slide-up`, `pop-in`, `fade`) via deterministic time expressions & alpha fade
 *   - Optional 3-layer foreground depth matte (`background → overlay card → matted foreground subject`)
 *     for the viral "giant price text behind presenter's shoulders" look.
 *
 * Pure functions, zero I/O — unit-testable and safe for direct SVG rasterization + FFmpeg wiring.
 */
import { getPlatformSpec } from "@/lib/platform-specs";

export const ECOMMERCE_OVERLAY_TYPES = [
  "price-drop",
  "spec-bullets",
  "before-after",
  "countdown-bar",
  "cta-pill",
  "price-drop-slam",
  "live-comment-box",
  "ticking-checklist",
  "tactile-receipt",
  "before-after-wipe",
] as const;

export type EcommerceOverlayType = (typeof ECOMMERCE_OVERLAY_TYPES)[number];

export type OverlayAnimationType = "none" | "slide-up" | "pop-in" | "fade";

export type OverlayDepthLayer = "behind-subject" | "front";

export type ForegroundMatteMode = "rgba" | "luma-mask";

export interface PriceDropOverlaySpec {
  type: "price-drop";
  originalPrice: string | number;
  promoPrice: string | number;
  currency?: string;
  discountBadge?: string;
  label?: string;
  accentColor?: string;
}

export interface SpecBulletsOverlaySpec {
  type: "spec-bullets";
  title: string;
  /** Up to 3 crisp selling-point bullets (extra items are clamped). */
  bullets: string[];
  accentColor?: string;
}

export interface BeforeAfterOverlaySpec {
  type: "before-after";
  beforeLabel?: string;
  afterLabel?: string;
  accentColor?: string;
}

export interface CountdownBarOverlaySpec {
  type: "countdown-bar";
  label: string;
  timerText: string;
  /** Visual urgency progress 0..1 (default 0.72). */
  progress?: number;
  accentColor?: string;
}

export interface CtaPillOverlaySpec {
  type: "cta-pill";
  text: string;
  platform?: string;
  accentColor?: string;
  subtext?: string;
}

/** Bold strike-through `¥999 → ¥99` slam card with explosive discount ribbon. */
export interface PriceDropSlamOverlaySpec {
  type: "price-drop-slam";
  originalPrice: string | number;
  promoPrice: string | number;
  currency?: string;
  slamTag?: string;
  subtitle?: string;
  accentColor?: string;
}

/** Authentic UGC social comment-reply bubble ("Replying to @user"). */
export interface LiveCommentBoxOverlaySpec {
  type: "live-comment-box";
  author: string;
  comment: string;
  replyLabel?: string;
  avatarInitials?: string;
  platform?: string;
  accentColor?: string;
}

/** 3-bullet checked selling points card with completion progress pill. */
export interface TickingChecklistOverlaySpec {
  type: "ticking-checklist";
  title: string;
  /** Up to 3 crisp selling points (extra items are clamped). */
  items?: string[];
  /** Alias for `items` so callers using spec-bullets naming work seamlessly. */
  bullets?: string[];
  /** Number of items marked checked (0..3, defaults to all items checked). */
  checkedCount?: number;
  badge?: string;
  accentColor?: string;
}

export interface TactileReceiptLineItem {
  label: string;
  value: string;
}

/** Editorial paper price/value breakdown receipt card with serrated edges. */
export interface TactileReceiptOverlaySpec {
  type: "tactile-receipt";
  header?: string;
  items: TactileReceiptLineItem[];
  totalLabel?: string;
  totalValue: string;
  footer?: string;
  accentColor?: string;
}

/** Split comparison badge header with central wipe handle. */
export interface BeforeAfterWipeOverlaySpec {
  type: "before-after-wipe";
  beforeLabel?: string;
  afterLabel?: string;
  /** Split position across card width 0.25..0.75 (default 0.5). */
  splitPct?: number;
  metricBadge?: string;
  accentColor?: string;
}

export type EcommerceOverlaySpec =
  | PriceDropOverlaySpec
  | SpecBulletsOverlaySpec
  | BeforeAfterOverlaySpec
  | CountdownBarOverlaySpec
  | CtaPillOverlaySpec
  | PriceDropSlamOverlaySpec
  | LiveCommentBoxOverlaySpec
  | TickingChecklistOverlaySpec
  | TactileReceiptOverlaySpec
  | BeforeAfterWipeOverlaySpec;

export interface RenderOverlaySvgOptions {
  width?: number;
  height?: number;
  fontFamily?: string;
  idPrefix?: string;
}

export type OverlayAnchor =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export interface OverlayFilterItem {
  id?: string;
  /** Optional spec to derive default dimensions & anchor automatically. */
  spec?: EcommerceOverlaySpec;
  /** FFmpeg input stream label (defaults to `[1:v]`, `[2:v]`, ...). */
  inputLabel?: string;
  width?: number;
  height?: number;
  startSec: number;
  endSec: number;
  anchor?: OverlayAnchor;
  /** Desired x/y before safe-zone clamping (overrides anchor if both provided). */
  x?: number;
  y?: number;
  /** Optional kinetic entrance animation (defaults to `"none"` for static overlay compatibility). */
  animation?: OverlayAnimationType;
  /** Kinetic entrance duration in seconds (default 0.35s, clamped to item window). */
  animationDurationSec?: number;
  /** Depth layer when `foregroundMattePath` / `foregroundMatteLabel` is active (default `"behind-subject"`). */
  layer?: OverlayDepthLayer;
}

export interface OverlayFiltergraphOptions {
  width?: number;
  height?: number;
  platform?: string;
  baseVideoLabel?: string;
  outputLabel?: string;
  /**
   * Optional 3-layer foreground depth matte file path (e.g. RGBA matted presenter clip/PNG
   * or grayscale luma mask). Enables `background → overlay card → matted foreground subject`.
   */
  foregroundMattePath?: string;
  /** Explicit FFmpeg stream label for the foreground matte input (defaults to `[overlays.length + 1:v]`). */
  foregroundMatteLabel?: string;
  /** How the foreground matte carries transparency: `"rgba"` (default) or `"luma-mask"` (`alphamerge`). */
  foregroundMatteMode?: ForegroundMatteMode;
}

export interface SafeZoneRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface OverlayPlacement {
  id: string;
  inputLabel: string;
  x: number;
  y: number;
  width: number;
  height: number;
  startSec: number;
  endSec: number;
  clamped: boolean;
  animation: OverlayAnimationType;
  layer: OverlayDepthLayer;
}

export interface OverlayFiltergraphResult {
  filterComplex: string;
  outputLabel: string;
  filters: string[];
  placements: OverlayPlacement[];
  safeZone: SafeZoneRect;
  hasForegroundMatte: boolean;
  foregroundMatteLabel?: string;
  foregroundMattePath?: string;
}

const DEFAULT_FONT_FAMILY = "Inter, PingFang SC, Noto Sans SC, sans-serif";

const PLATFORM_BRAND_COLORS: Record<string, string> = {
  tiktok: "#FE2C55",
  douyin: "#FE2C55",
  shopify: "#008060",
  reels: "#E1306C",
  shorts: "#FF0000",
  xiaohongshu: "#FF2442",
  kuaishou: "#FF4906",
  shipinhao: "#FA9D3B",
};

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const VALID_ANIMATIONS = new Set<OverlayAnimationType>(["none", "slide-up", "pop-in", "fade"]);

/** Escape XML special characters and strip control chars to guarantee XML/XSS-safe SVG output. */
export function escapeXml(raw: unknown): string {
  const str = String(raw ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Validate hex colors strictly so untrusted input cannot inject SVG attributes or CSS. */
export function sanitizeHexColor(color: string | undefined, fallback: string): string {
  if (typeof color === "string") {
    const trimmed = color.trim();
    if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  }
  return fallback;
}

function sanitizeIdPrefix(prefix: string | undefined, fallback: string): string {
  const cleaned = (prefix ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24);
  return cleaned || fallback;
}

function sanitizeFontFamily(fontFamily?: string): string {
  const cleaned = (fontFamily ?? DEFAULT_FONT_FAMILY)
    .replace(/[^a-zA-Z0-9\s,\-_]/g, "")
    .trim();
  return cleaned || DEFAULT_FONT_FAMILY;
}

function formatPriceText(value: string | number, currency: string): string {
  const text = String(value).trim();
  if (!currency) return text;
  if (text.startsWith(currency)) return text;
  return `${currency}${text}`;
}

function computeDiscountBadge(originalPrice: string | number, promoPrice: string | number): string | null {
  const orig = Number(String(originalPrice).replace(/[^0-9.]/g, ""));
  const promo = Number(String(promoPrice).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(orig) || !Number.isFinite(promo) || orig <= 0 || promo < 0 || promo >= orig) {
    return null;
  }
  const pct = Math.round(((orig - promo) / orig) * 100);
  return pct > 0 ? `-${pct}%` : null;
}

function wrapShortLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const hasCjk = /[\u4e00-\u9fff]/.test(cleaned);
  const limit = hasCjk ? Math.max(8, Math.round(maxCharsPerLine * 0.6)) : maxCharsPerLine;
  const lines: string[] = [];

  if (hasCjk) {
    const chars = Array.from(cleaned);
    for (let i = 0; i < chars.length && lines.length < maxLines; i += limit) {
      const slice = chars.slice(i, i + limit).join("");
      const isLast = lines.length === maxLines - 1 && i + limit < chars.length;
      lines.push(isLast ? `${slice.slice(0, Math.max(1, slice.length - 1))}…` : slice);
    }
    return lines;
  }

  const words = cleaned.split(" ");
  let current = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = current ? `${current} ${word}` : word;
    if (next.length <= limit || !current) {
      current = next.slice(0, limit + 2);
    } else {
      lines.push(current);
      if (lines.length === maxLines - 1) {
        const rest = words.slice(i).join(" ");
        lines.push(rest.length > limit ? `${rest.slice(0, limit - 1)}…` : rest);
        return lines;
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

function buildSerratedReceiptPath(x: number, y: number, w: number, h: number, toothW = 18, toothH = 8): string {
  const count = Math.max(6, Math.floor(w / toothW));
  const step = w / count;
  const parts: string[] = [`M ${x} ${y + toothH}`];
  for (let i = 0; i < count; i++) {
    const midX = (x + (i + 0.5) * step).toFixed(1);
    const endX = (x + (i + 1) * step).toFixed(1);
    parts.push(`L ${midX} ${y}`);
    parts.push(`L ${endX} ${y + toothH}`);
  }
  parts.push(`L ${x + w} ${y + h - toothH}`);
  for (let i = count - 1; i >= 0; i--) {
    const midX = (x + (i + 0.5) * step).toFixed(1);
    const startX = (x + i * step).toFixed(1);
    parts.push(`L ${midX} ${y + h}`);
    parts.push(`L ${startX} ${y + h - toothH}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

/** Default deterministic card dimensions for each of the 10 overlay presets. */
export function measureEcommerceOverlay(
  spec: EcommerceOverlaySpec,
  opts?: RenderOverlaySvgOptions,
): { width: number; height: number } {
  const defaults: Record<EcommerceOverlayType, { width: number; height: number }> = {
    "price-drop": { width: 520, height: 180 },
    "spec-bullets": { width: 560, height: 260 },
    "before-after": { width: 560, height: 96 },
    "countdown-bar": { width: 640, height: 112 },
    "cta-pill": { width: 560, height: 112 },
    "price-drop-slam": { width: 640, height: 220 },
    "live-comment-box": { width: 620, height: 176 },
    "ticking-checklist": { width: 580, height: 276 },
    "tactile-receipt": { width: 480, height: 340 },
    "before-after-wipe": { width: 660, height: 124 },
  };
  const base = defaults[spec.type];
  const width =
    typeof opts?.width === "number" && Number.isFinite(opts.width) && opts.width >= 120
      ? Math.round(opts.width)
      : base.width;
  const height =
    typeof opts?.height === "number" && Number.isFinite(opts.height) && opts.height >= 48
      ? Math.round(opts.height)
      : base.height;
  return { width, height };
}

/**
 * Deterministically render one of the 10 e-commerce vector overlay cards as an XML/XSS-safe SVG string.
 */
export function renderEcommerceOverlaySvg(
  spec: EcommerceOverlaySpec,
  opts?: RenderOverlaySvgOptions,
): string {
  const { width, height } = measureEcommerceOverlay(spec, opts);
  const font = escapeXml(sanitizeFontFamily(opts?.fontFamily));
  const idPrefix = sanitizeIdPrefix(opts?.idPrefix, `cf-${spec.type}`);

  switch (spec.type) {
    case "price-drop": {
      const accent = sanitizeHexColor(spec.accentColor, "#FF3B30");
      const currency = typeof spec.currency === "string" ? spec.currency.trim() : "$";
      const origStr = escapeXml(formatPriceText(spec.originalPrice, currency));
      const promoStr = escapeXml(formatPriceText(spec.promoPrice, currency));
      const badgeRaw = spec.discountBadge?.trim() || computeDiscountBadge(spec.originalPrice, spec.promoPrice) || "DEAL";
      const badge = escapeXml(badgeRaw);
      const label = escapeXml(spec.label?.trim() || "LIMITED PRICE DROP");

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">`,
        `<defs>`,
        `<linearGradient id="${idPrefix}-bg" x1="0%" y1="0%" x2="100%" y2="100%">`,
        `<stop offset="0%" stop-color="#141418" stop-opacity="0.95"/>`,
        `<stop offset="100%" stop-color="#221922" stop-opacity="0.95"/>`,
        `</linearGradient>`,
        `</defs>`,
        `<rect x="4" y="4" width="${width - 8}" height="${height - 8}" rx="24" fill="url(#${idPrefix}-bg)" stroke="${accent}" stroke-width="3"/>`,
        `<rect x="28" y="22" width="132" height="36" rx="18" fill="${accent}"/>`,
        `<text x="94" y="46" fill="#FFFFFF" font-family="${font}" font-size="20" font-weight="800" text-anchor="middle">${badge}</text>`,
        `<text x="176" y="46" fill="#D4D4D8" font-family="${font}" font-size="18" font-weight="700" letter-spacing="1">${label}</text>`,
        `<text x="28" y="132" fill="#FFFFFF" font-family="${font}" font-size="60" font-weight="900">${promoStr}</text>`,
        `<g opacity="0.72">`,
        `<text x="${width - 32}" y="126" fill="#A1A1AA" font-family="${font}" font-size="30" font-weight="600" text-anchor="end" text-decoration="line-through">${origStr}</text>`,
        `</g>`,
        `</svg>`,
      ].join("");
    }

    case "spec-bullets": {
      const accent = sanitizeHexColor(spec.accentColor, "#22C55E");
      const title = escapeXml((spec.title || "KEY SPECS").trim());
      const bullets = (Array.isArray(spec.bullets) ? spec.bullets : [])
        .map((b) => String(b ?? "").trim())
        .filter(Boolean)
        .slice(0, 3);

      const bulletRows = bullets
        .map((item, idx) => {
          const cy = 104 + idx * 54;
          const textY = cy + 8;
          return [
            `<circle cx="42" cy="${cy}" r="12" fill="${accent}"/>`,
            `<path d="M36 ${cy} L40 ${cy + 5} L48 ${cy - 5}" fill="none" stroke="#09090B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
            `<text x="68" y="${textY}" fill="#F4F4F5" font-family="${font}" font-size="24" font-weight="600">${escapeXml(item)}</text>`,
          ].join("");
        })
        .join("");

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}">`,
        `<rect x="4" y="4" width="${width - 8}" height="${height - 8}" rx="24" fill="#111116" fill-opacity="0.92" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="2"/>`,
        `<rect x="28" y="24" width="6" height="30" rx="3" fill="${accent}"/>`,
        `<text x="48" y="48" fill="#FFFFFF" font-family="${font}" font-size="26" font-weight="800">${title}</text>`,
        `<line x1="28" y1="70" x2="${width - 28}" y2="70" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1.5"/>`,
        bulletRows,
        `</svg>`,
      ].join("");
    }

    case "before-after": {
      const accent = sanitizeHexColor(spec.accentColor, "#10B981");
      const beforeLabel = escapeXml((spec.beforeLabel || "BEFORE").trim());
      const afterLabel = escapeXml((spec.afterLabel || "AFTER").trim());
      const half = Math.floor((width - 36) / 2);
      const pillH = height - 20;
      const textY = Math.round(height / 2 + 9);

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${beforeLabel} / ${afterLabel}">`,
        `<rect x="8" y="10" width="${half}" height="${pillH}" rx="${Math.round(pillH / 2)}" fill="#18181B" fill-opacity="0.9" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="2"/>`,
        `<text x="${8 + Math.round(half / 2)}" y="${textY}" fill="#E4E4E7" font-family="${font}" font-size="26" font-weight="800" text-anchor="middle">${beforeLabel}</text>`,
        `<line x1="${Math.round(width / 2)}" y1="14" x2="${Math.round(width / 2)}" y2="${height - 14}" stroke="#FFFFFF" stroke-opacity="0.5" stroke-width="2" stroke-dasharray="4 4"/>`,
        `<rect x="${width - 8 - half}" y="10" width="${half}" height="${pillH}" rx="${Math.round(pillH / 2)}" fill="${accent}" fill-opacity="0.95"/>`,
        `<text x="${width - 8 - Math.round(half / 2)}" y="${textY}" fill="#FFFFFF" font-family="${font}" font-size="26" font-weight="800" text-anchor="middle">${afterLabel}</text>`,
        `</svg>`,
      ].join("");
    }

    case "countdown-bar": {
      const accent = sanitizeHexColor(spec.accentColor, "#F97316");
      const label = escapeXml((spec.label || "FLASH SALE ENDS IN").trim());
      const timerText = escapeXml((spec.timerText || "00:15:00").trim());
      const progressRaw = typeof spec.progress === "number" && Number.isFinite(spec.progress) ? spec.progress : 0.72;
      const progress = Math.max(0.05, Math.min(1, progressRaw));
      const trackWidth = width - 48;
      const fillWidth = Math.round(trackWidth * progress);

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label} ${timerText}">`,
        `<rect x="4" y="4" width="${width - 8}" height="${height - 8}" rx="20" fill="#181214" fill-opacity="0.94" stroke="${accent}" stroke-width="2.5"/>`,
        `<text x="26" y="48" fill="#FFFFFF" font-family="${font}" font-size="24" font-weight="800">${label}</text>`,
        `<rect x="${width - 188}" y="18" width="164" height="44" rx="12" fill="${accent}"/>`,
        `<text x="${width - 106}" y="48" fill="#FFFFFF" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="24" font-weight="800" text-anchor="middle">${timerText}</text>`,
        `<rect x="24" y="${height - 28}" width="${trackWidth}" height="12" rx="6" fill="#FFFFFF" fill-opacity="0.18"/>`,
        `<rect x="24" y="${height - 28}" width="${fillWidth}" height="12" rx="6" fill="${accent}"/>`,
        `</svg>`,
      ].join("");
    }

    case "cta-pill": {
      const platformKey = (spec.platform || "").trim().toLowerCase();
      const defaultBrand = PLATFORM_BRAND_COLORS[platformKey] ?? "#FE2C55";
      const accent = sanitizeHexColor(spec.accentColor, defaultBrand);
      const text = escapeXml((spec.text || "Shop Now").trim());
      const subtext = spec.subtext?.trim() ? escapeXml(spec.subtext.trim()) : "";
      const radius = Math.round((height - 12) / 2);

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${text}">`,
        `<defs>`,
        `<linearGradient id="${idPrefix}-pill" x1="0%" y1="0%" x2="100%" y2="0%">`,
        `<stop offset="0%" stop-color="${accent}"/>`,
        `<stop offset="100%" stop-color="${accent}" stop-opacity="0.86"/>`,
        `</linearGradient>`,
        `</defs>`,
        `<rect x="6" y="6" width="${width - 12}" height="${height - 12}" rx="${radius}" fill="url(#${idPrefix}-pill)" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="2"/>`,
        subtext
          ? `<text x="${Math.round(width / 2)}" y="${Math.round(height * 0.48)}" fill="#FFFFFF" font-family="${font}" font-size="30" font-weight="900" text-anchor="middle">${text}</text><text x="${Math.round(width / 2)}" y="${Math.round(height * 0.78)}" fill="#FFFFFF" fill-opacity="0.9" font-family="${font}" font-size="18" font-weight="600" text-anchor="middle">${subtext}</text>`
          : `<text x="${Math.round(width / 2)}" y="${Math.round(height / 2 + 11)}" fill="#FFFFFF" font-family="${font}" font-size="32" font-weight="900" text-anchor="middle">${text}</text>`,
        `</svg>`,
      ].join("");
    }

    case "price-drop-slam": {
      const accent = sanitizeHexColor(spec.accentColor, "#FF2E4D");
      const currency = typeof spec.currency === "string" ? spec.currency.trim() : "¥";
      const origStr = escapeXml(formatPriceText(spec.originalPrice, currency));
      const promoStr = escapeXml(formatPriceText(spec.promoPrice, currency));
      const discount = computeDiscountBadge(spec.originalPrice, spec.promoPrice);
      const slamTag = escapeXml(spec.slamTag?.trim() || (discount ? `SLAM ${discount}` : "PRICE SLAM"));
      const subtitle = escapeXml(spec.subtitle?.trim() || "DIRECT FACTORY DROP");

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${origStr} to ${promoStr}">`,
        `<defs>`,
        `<linearGradient id="${idPrefix}-slam" x1="0%" y1="0%" x2="100%" y2="100%">`,
        `<stop offset="0%" stop-color="#0D0D12" stop-opacity="0.96"/>`,
        `<stop offset="100%" stop-color="#24101A" stop-opacity="0.96"/>`,
        `</linearGradient>`,
        `</defs>`,
        `<rect x="10" y="18" width="${width - 20}" height="${height - 28}" rx="26" fill="url(#${idPrefix}-slam)" stroke="${accent}" stroke-width="4"/>`,
        `<path d="M 30 18 L 222 18 L 204 54 L 30 54 Z" fill="${accent}"/>`,
        `<text x="116" y="42" fill="#FFFFFF" font-family="${font}" font-size="20" font-weight="900" letter-spacing="1" text-anchor="middle">${slamTag}</text>`,
        `<text x="${width - 34}" y="44" fill="#FDE047" font-family="${font}" font-size="18" font-weight="800" letter-spacing="1.2" text-anchor="end">${subtitle}</text>`,
        `<g>`,
        `<text x="44" y="148" fill="#A1A1AA" font-family="${font}" font-size="44" font-weight="800">${origStr}</text>`,
        `<line x1="36" y1="138" x2="218" y2="112" stroke="${accent}" stroke-width="7" stroke-linecap="round"/>`,
        `</g>`,
        `<path d="M 244 128 L 288 128 M 274 114 L 290 128 L 274 142" fill="none" stroke="#FDE047" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`,
        `<text x="314" y="158" fill="#FFFFFF" font-family="${font}" font-size="78" font-weight="900" letter-spacing="-2">${promoStr}</text>`,
        `<rect x="314" y="172" width="${Math.max(120, width - 350)}" height="8" rx="4" fill="${accent}"/>`,
        `</svg>`,
      ].join("");
    }

    case "live-comment-box": {
      const platformKey = (spec.platform || "").trim().toLowerCase();
      const defaultBrand = PLATFORM_BRAND_COLORS[platformKey] ?? "#FE2C55";
      const accent = sanitizeHexColor(spec.accentColor, defaultBrand);
      const authorRaw = (spec.author || "@buyer_ugc").trim();
      const author = escapeXml(authorRaw);
      const replyLabel = escapeXml(spec.replyLabel?.trim() || `Reply to ${authorRaw}`);
      const initials = escapeXml(
        (spec.avatarInitials?.trim() || authorRaw.replace(/^@/, "").slice(0, 2) || "UG").toUpperCase(),
      );
      const commentLines = wrapShortLines(spec.comment || "Does this actually work?", 34, 2);
      const renderedLines = (commentLines.length > 0 ? commentLines : ["Does this actually work?"])
        .map(
          (line, idx) =>
            `<text x="96" y="${108 + idx * 32}" fill="#18181B" font-family="${font}" font-size="25" font-weight="800">${escapeXml(line)}</text>`,
        )
        .join("");

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${replyLabel}">`,
        `<path d="M 28 12 H ${width - 28} Q ${width - 8} 12 ${width - 8} 32 V ${height - 34} Q ${width - 8} ${height - 14} ${width - 28} ${height - 14} H 66 L 34 ${height - 2} L 42 ${height - 14} H 28 Q 8 ${height - 14} 8 ${height - 34} V 32 Q 8 12 28 12 Z" fill="#FFFFFF" fill-opacity="0.96" stroke="#18181B" stroke-opacity="0.12" stroke-width="2"/>`,
        `<circle cx="52" cy="74" r="28" fill="${accent}"/>`,
        `<text x="52" y="83" fill="#FFFFFF" font-family="${font}" font-size="22" font-weight="900" text-anchor="middle">${initials}</text>`,
        `<rect x="96" y="28" width="16" height="16" rx="4" fill="${accent}" fill-opacity="0.16"/>`,
        `<path d="M 101 36 L 106 31 M 101 36 L 106 41 M 101 36 H 110" fill="none" stroke="${accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
        `<text x="120" y="42" fill="#71717A" font-family="${font}" font-size="18" font-weight="700">${replyLabel}</text>`,
        `<text x="${width - 28}" y="42" fill="${accent}" font-family="${font}" font-size="16" font-weight="800" text-anchor="end">${author}</text>`,
        renderedLines,
        `</svg>`,
      ].join("");
    }

    case "ticking-checklist": {
      const accent = sanitizeHexColor(spec.accentColor, "#22C55E");
      const title = escapeXml((spec.title || "3 REASONS IT SELLS OUT").trim());
      const rawItems = Array.isArray(spec.items) && spec.items.length > 0 ? spec.items : spec.bullets;
      const items = (Array.isArray(rawItems) ? rawItems : [])
        .map((item) => String(item ?? "").trim())
        .filter(Boolean)
        .slice(0, 3);
      const effectiveItems = items.length > 0 ? items : ["Verified quality", "Fast results", "Zero guesswork"];
      const checkedCount =
        typeof spec.checkedCount === "number" && Number.isFinite(spec.checkedCount)
          ? Math.max(0, Math.min(effectiveItems.length, Math.round(spec.checkedCount)))
          : effectiveItems.length;
      const badge = escapeXml(spec.badge?.trim() || `${checkedCount}/${effectiveItems.length} CHECKED`);

      const rows = effectiveItems
        .map((item, idx) => {
          const rowY = 82 + idx * 58;
          const isChecked = idx < checkedCount;
          return [
            `<rect x="24" y="${rowY}" width="${width - 48}" height="48" rx="14" fill="${isChecked ? accent : "#FFFFFF"}" fill-opacity="${isChecked ? "0.14" : "0.06"}" stroke="${isChecked ? accent : "#FFFFFF"}" stroke-opacity="${isChecked ? "0.55" : "0.15"}" stroke-width="1.5"/>`,
            `<rect x="38" y="${rowY + 10}" width="28" height="28" rx="8" fill="${isChecked ? accent : "none"}" stroke="${isChecked ? accent : "#A1A1AA"}" stroke-width="2.5"/>`,
            isChecked
              ? `<path d="M 45 ${rowY + 24} L 50 ${rowY + 30} L 60 ${rowY + 18}" fill="none" stroke="#09090B" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`
              : "",
            `<text x="80" y="${rowY + 32}" fill="${isChecked ? "#FFFFFF" : "#D4D4D8"}" font-family="${font}" font-size="23" font-weight="700">${escapeXml(item)}</text>`,
          ].join("");
        })
        .join("");

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}">`,
        `<rect x="4" y="4" width="${width - 8}" height="${height - 8}" rx="24" fill="#101218" fill-opacity="0.94" stroke="${accent}" stroke-opacity="0.65" stroke-width="2.5"/>`,
        `<text x="28" y="48" fill="#FFFFFF" font-family="${font}" font-size="25" font-weight="900">${title}</text>`,
        `<rect x="${width - 178}" y="22" width="152" height="34" rx="17" fill="${accent}"/>`,
        `<text x="${width - 102}" y="45" fill="#09090B" font-family="${font}" font-size="16" font-weight="900" text-anchor="middle">${badge}</text>`,
        rows,
        `</svg>`,
      ].join("");
    }

    case "tactile-receipt": {
      const accent = sanitizeHexColor(spec.accentColor, "#EA580C");
      const header = escapeXml((spec.header || "VALUE BREAKDOWN").trim());
      const totalLabel = escapeXml((spec.totalLabel || "TODAY TOTAL").trim());
      const totalValue = escapeXml((spec.totalValue || "$29.00").trim());
      const footer = escapeXml((spec.footer || "DIRECT FROM STUDIO · NO MARKUP").trim());
      const rawItems = Array.isArray(spec.items) ? spec.items : [];
      const items = rawItems
        .filter((item) => item && typeof item.label === "string" && item.label.trim())
        .slice(0, 4);
      const effectiveItems: TactileReceiptLineItem[] =
        items.length > 0
          ? items
          : [
              { label: "Retail Value", value: "$89.00" },
              { label: "Bundle Bonus", value: "$20.00" },
              { label: "Creator Drop", value: "-$80.00" },
            ];

      const paperPath = buildSerratedReceiptPath(12, 8, width - 24, height - 16);
      const mono = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

      const lineRows = effectiveItems
        .map((item, idx) => {
          const y = 112 + idx * 38;
          return [
            `<text x="38" y="${y}" fill="#27272A" font-family="${mono}" font-size="20" font-weight="600">${escapeXml(item.label.trim())}</text>`,
            `<text x="${width - 38}" y="${y}" fill="#18181B" font-family="${mono}" font-size="20" font-weight="700" text-anchor="end">${escapeXml(String(item.value ?? "").trim())}</text>`,
          ].join("");
        })
        .join("");

      const dividerY = height - 98;

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${header}">`,
        `<path d="${paperPath}" fill="#FAF7F0" stroke="#D6D3D1" stroke-width="2"/>`,
        `<rect x="34" y="30" width="10" height="24" rx="2" fill="${accent}"/>`,
        `<text x="54" y="49" fill="#18181B" font-family="${mono}" font-size="22" font-weight="900" letter-spacing="1.5">${header}</text>`,
        `<line x1="34" y1="70" x2="${width - 34}" y2="70" stroke="#A8A29E" stroke-width="2" stroke-dasharray="6 6"/>`,
        lineRows,
        `<line x1="34" y1="${dividerY}" x2="${width - 34}" y2="${dividerY}" stroke="#18181B" stroke-width="2.5" stroke-dasharray="8 5"/>`,
        `<text x="38" y="${dividerY + 40}" fill="#18181B" font-family="${mono}" font-size="23" font-weight="900">${totalLabel}</text>`,
        `<text x="${width - 38}" y="${dividerY + 42}" fill="${accent}" font-family="${mono}" font-size="30" font-weight="900" text-anchor="end">${totalValue}</text>`,
        `<text x="${Math.round(width / 2)}" y="${height - 26}" fill="#78716C" font-family="${mono}" font-size="14" font-weight="700" text-anchor="middle">${footer}</text>`,
        `</svg>`,
      ].join("");
    }

    case "before-after-wipe": {
      const accent = sanitizeHexColor(spec.accentColor, "#06B6D4");
      const beforeLabel = escapeXml((spec.beforeLabel || "BEFORE").trim());
      const afterLabel = escapeXml((spec.afterLabel || "AFTER").trim());
      const splitRaw = typeof spec.splitPct === "number" && Number.isFinite(spec.splitPct) ? spec.splitPct : 0.5;
      const splitPct = Math.max(0.25, Math.min(0.75, splitRaw));
      const splitX = Math.round(width * splitPct);
      const metricBadge = spec.metricBadge?.trim() ? escapeXml(spec.metricBadge.trim()) : "";
      const barY = metricBadge ? 42 : 16;
      const barH = metricBadge ? height - 54 : height - 32;
      const midY = Math.round(barY + barH / 2);

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${beforeLabel} / ${afterLabel}">`,
        metricBadge
          ? `<rect x="${Math.round(width / 2 - 120)}" y="6" width="240" height="28" rx="14" fill="#0F172A" fill-opacity="0.92" stroke="${accent}" stroke-width="1.5"/><text x="${Math.round(width / 2)}" y="25" fill="#F8FAFC" font-family="${font}" font-size="15" font-weight="800" text-anchor="middle">${metricBadge}</text>`
          : "",
        `<rect x="10" y="${barY}" width="${Math.max(80, splitX - 10)}" height="${barH}" rx="18" fill="#18181B" fill-opacity="0.92" stroke="#FFFFFF" stroke-opacity="0.25" stroke-width="2"/>`,
        `<text x="${Math.round((10 + splitX) / 2)}" y="${midY + 9}" fill="#E4E4E7" font-family="${font}" font-size="25" font-weight="800" text-anchor="middle">${beforeLabel}</text>`,
        `<rect x="${splitX}" y="${barY}" width="${Math.max(80, width - 10 - splitX)}" height="${barH}" rx="18" fill="${accent}" fill-opacity="0.95"/>`,
        `<text x="${Math.round((splitX + width - 10) / 2)}" y="${midY + 9}" fill="#09090B" font-family="${font}" font-size="25" font-weight="900" text-anchor="middle">${afterLabel}</text>`,
        `<line x1="${splitX}" y1="${barY - 6}" x2="${splitX}" y2="${barY + barH + 6}" stroke="#FFFFFF" stroke-width="4"/>`,
        `<circle cx="${splitX}" cy="${midY}" r="22" fill="#FFFFFF" stroke="#09090B" stroke-width="3"/>`,
        `<path d="M ${splitX - 10} ${midY} L ${splitX - 4} ${midY - 6} M ${splitX - 10} ${midY} L ${splitX - 4} ${midY + 6} M ${splitX + 10} ${midY} L ${splitX + 4} ${midY - 6} M ${splitX + 10} ${midY} L ${splitX + 4} ${midY + 6}" fill="none" stroke="#09090B" stroke-width="2.5" stroke-linecap="round"/>`,
        `</svg>`,
      ].join("");
    }
  }
}

/**
 * Compute platform safe-zone bounds so overlays stay clear of TikTok/Douyin/Reels/Shorts
 * bottom captions, product anchors, top tabs, and right-side engagement buttons.
 */
export function getPlatformSafeZone(platform: string | undefined, width: number, height: number): SafeZoneRect {
  const key = (platform ?? "").trim().toLowerCase();

  let topPct = 0.10;
  let bottomPct = 0.22;
  let leftPct = 0.04;
  let rightPct = 0.14;

  if (key === "douyin") {
    topPct = 0.12;
    bottomPct = 0.26;
    leftPct = 0.04;
    rightPct = 0.16;
  } else if (key === "tiktok") {
    topPct = 0.11;
    bottomPct = 0.24;
    leftPct = 0.04;
    rightPct = 0.16;
  } else if (key === "reels") {
    topPct = 0.10;
    bottomPct = 0.23;
    leftPct = 0.04;
    rightPct = 0.15;
  } else if (key === "shorts") {
    topPct = 0.10;
    bottomPct = 0.22;
    leftPct = 0.04;
    rightPct = 0.15;
  } else if (key === "xiaohongshu") {
    topPct = 0.10;
    bottomPct = 0.20;
    leftPct = 0.04;
    rightPct = 0.12;
  } else if (key === "kuaishou" || key === "shipinhao") {
    topPct = 0.11;
    bottomPct = 0.24;
    leftPct = 0.04;
    rightPct = 0.15;
  }

  const left = Math.round(width * leftPct);
  const right = Math.round(width * rightPct);
  const top = Math.round(height * topPct);
  const bottom = Math.round(height * bottomPct);

  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(0, width - left - right),
    height: Math.max(0, height - top - bottom),
  };
}

function defaultAnchorForSpec(spec?: EcommerceOverlaySpec): OverlayAnchor {
  if (!spec) return "bottom-center";
  switch (spec.type) {
    case "countdown-bar":
      return "top-center";
    case "spec-bullets":
      return "top-left";
    case "before-after":
      return "top-center";
    case "price-drop":
      return "bottom-left";
    case "cta-pill":
      return "bottom-center";
    case "price-drop-slam":
      return "center";
    case "live-comment-box":
      return "top-left";
    case "ticking-checklist":
      return "top-left";
    case "tactile-receipt":
      return "center";
    case "before-after-wipe":
      return "top-center";
  }
}

function resolveAnchorCoordinates(
  anchor: OverlayAnchor,
  cardW: number,
  cardH: number,
  safe: SafeZoneRect,
): { x: number; y: number } {
  const safeRightEdge = safe.left + safe.width;
  const safeBottomEdge = safe.top + safe.height;

  let x = safe.left;
  if (anchor.endsWith("-center") || anchor === "center") {
    x = Math.round(safe.left + (safe.width - cardW) / 2);
  } else if (anchor.endsWith("-right")) {
    x = safeRightEdge - cardW;
  }

  let y = safe.top;
  if (anchor === "center") {
    y = Math.round(safe.top + (safe.height - cardH) / 2);
  } else if (anchor.startsWith("bottom-")) {
    y = safeBottomEdge - cardH;
  }

  return { x, y };
}

function clampCoordinate(value: number, min: number, max: number): { value: number; clamped: boolean } {
  if (max < min) {
    // Card is wider/taller than safe box: pin to safe origin
    return { value: min, clamped: value !== min };
  }
  const clampedVal = Math.max(min, Math.min(max, Math.round(value)));
  return { value: clampedVal, clamped: clampedVal !== Math.round(value) };
}

function buildKineticOverlayChain(params: {
  prevLabel: string;
  inputLabel: string;
  nextLabel: string;
  x: number;
  y: number;
  cardH: number;
  startSec: number;
  endSec: number;
  animation: OverlayAnimationType;
  animationDurationSec?: number;
  stepIdx: number;
}): string[] {
  const { prevLabel, inputLabel, nextLabel, x, y, cardH, startSec, endSec, animation, stepIdx } = params;
  const st = startSec.toFixed(3);
  const et = endSec.toFixed(3);
  const enableExpr = `between(t,${st},${et})`;

  if (animation === "none") {
    return [`${prevLabel}${inputLabel}overlay=x=${x}:y=${y}:enable='${enableExpr}'${nextLabel}`];
  }

  const maxAnimDur = Math.max(0.08, Math.min(1.5, (endSec - startSec) * 0.6));
  const rawDur =
    typeof params.animationDurationSec === "number" && Number.isFinite(params.animationDurationSec)
      ? params.animationDurationSec
      : 0.35;
  const animDur = Math.max(0.08, Math.min(maxAnimDur, rawDur));
  const durStr = animDur.toFixed(3);
  const animEndStr = (startSec + animDur).toFixed(3);
  const prepLabel = `[ov_anim_${stepIdx}]`;

  if (animation === "fade") {
    return [
      `${inputLabel}format=rgba,fade=t=in:st=${st}:d=${durStr}:alpha=1${prepLabel}`,
      `${prevLabel}${prepLabel}overlay=x=${x}:y=${y}:enable='${enableExpr}'${nextLabel}`,
    ];
  }

  if (animation === "slide-up") {
    const travel = Math.max(48, Math.round(cardH * 0.45));
    const fadeDur = Math.max(0.06, animDur * 0.65).toFixed(3);
    const yExpr = `if(lt(t,${st}),${y + travel},if(lt(t,${animEndStr}),${y}+${travel}*pow(1-(t-${st})/${durStr},2),${y}))`;
    return [
      `${inputLabel}format=rgba,fade=t=in:st=${st}:d=${fadeDur}:alpha=1${prepLabel}`,
      `${prevLabel}${prepLabel}overlay=x=${x}:y='${yExpr}':enable='${enableExpr}'${nextLabel}`,
    ];
  }

  // pop-in: springy upward entrance with subtle damped overshoot + alpha fade-in
  const popDist = Math.max(36, Math.round(cardH * 0.32));
  const overshoot = Math.max(16, Math.round(cardH * 0.22));
  const fadeDur = Math.max(0.06, animDur * 0.5).toFixed(3);
  const yExpr = `if(lt(t,${st}),${y + popDist},if(lt(t,${animEndStr}),${y}+${popDist}*pow(1-(t-${st})/${durStr},2)-${overshoot}*sin(PI*(t-${st})/${durStr})*(1-(t-${st})/${durStr}),${y}))`;
  return [
    `${inputLabel}format=rgba,fade=t=in:st=${st}:d=${fadeDur}:alpha=1${prepLabel}`,
    `${prevLabel}${prepLabel}overlay=x=${x}:y='${yExpr}':enable='${enableExpr}'${nextLabel}`,
  ];
}

/**
 * Build safe-zone-aware FFmpeg `overlay` + `enable='between(t,...)'` filtergraph expressions,
 * with optional kinetic entrance animations (`slide-up`, `pop-in`, `fade`) and optional 3-layer
 * foreground depth matte (`background → overlay card → matted foreground subject`).
 */
export function buildOverlayFiltergraph(
  overlays: OverlayFilterItem[],
  opts: OverlayFiltergraphOptions = {},
): OverlayFiltergraphResult {
  const platformSpec = opts.platform ? getPlatformSpec(opts.platform) : undefined;
  const width =
    typeof opts.width === "number" && Number.isFinite(opts.width) && opts.width > 0
      ? Math.round(opts.width)
      : (platformSpec?.w ?? 1080);
  const height =
    typeof opts.height === "number" && Number.isFinite(opts.height) && opts.height > 0
      ? Math.round(opts.height)
      : (platformSpec?.h ?? 1920);

  const safeZone = getPlatformSafeZone(opts.platform, width, height);
  const baseVideoLabel = opts.baseVideoLabel || "[0:v]";
  const finalOutputLabel = opts.outputLabel || "[vout]";
  const fgMattePath = typeof opts.foregroundMattePath === "string" && opts.foregroundMattePath.trim()
    ? opts.foregroundMattePath.trim()
    : undefined;
  const hasForegroundMatte = Boolean(fgMattePath || opts.foregroundMatteLabel);
  const foregroundMatteMode: ForegroundMatteMode = opts.foregroundMatteMode === "luma-mask" ? "luma-mask" : "rgba";

  if (!Array.isArray(overlays) || overlays.length === 0) {
    return {
      filterComplex: "",
      outputLabel: baseVideoLabel,
      filters: [],
      placements: [],
      safeZone,
      hasForegroundMatte: false,
    };
  }

  const maxXBase = safeZone.left + safeZone.width;
  const maxYBase = safeZone.top + safeZone.height;

  interface ResolvedOverlay {
    id: string;
    inputLabel: string;
    x: number;
    y: number;
    cardW: number;
    cardH: number;
    startSec: number;
    endSec: number;
    clamped: boolean;
    animation: OverlayAnimationType;
    animationDurationSec?: number;
    layer: OverlayDepthLayer;
  }

  const resolved: ResolvedOverlay[] = overlays.map((item, idx) => {
    const measured = item.spec ? measureEcommerceOverlay(item.spec) : { width: 520, height: 140 };
    const cardW =
      typeof item.width === "number" && Number.isFinite(item.width) && item.width > 0
        ? Math.round(item.width)
        : measured.width;
    const cardH =
      typeof item.height === "number" && Number.isFinite(item.height) && item.height > 0
        ? Math.round(item.height)
        : measured.height;

    const startSec = Math.max(0, Number.isFinite(item.startSec) ? item.startSec : 0);
    const endSec = Math.max(startSec + 0.05, Number.isFinite(item.endSec) ? item.endSec : startSec + 3);

    const anchor = item.anchor ?? defaultAnchorForSpec(item.spec);
    const anchorPos = resolveAnchorCoordinates(anchor, cardW, cardH, safeZone);
    const rawX = typeof item.x === "number" && Number.isFinite(item.x) ? item.x : anchorPos.x;
    const rawY = typeof item.y === "number" && Number.isFinite(item.y) ? item.y : anchorPos.y;

    const cx = clampCoordinate(rawX, safeZone.left, maxXBase - cardW);
    const cy = clampCoordinate(rawY, safeZone.top, maxYBase - cardH);

    const animation: OverlayAnimationType =
      item.animation && VALID_ANIMATIONS.has(item.animation) ? item.animation : "none";
    const layer: OverlayDepthLayer = item.layer === "front" ? "front" : "behind-subject";

    return {
      id: item.id || `overlay-${idx + 1}`,
      inputLabel: item.inputLabel || `[${idx + 1}:v]`,
      x: cx.value,
      y: cy.value,
      cardW,
      cardH,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      clamped: cx.clamped || cy.clamped,
      animation,
      animationDurationSec: item.animationDurationSec,
      layer,
    };
  });

  const placements: OverlayPlacement[] = resolved.map((r) => ({
    id: r.id,
    inputLabel: r.inputLabel,
    x: r.x,
    y: r.y,
    width: r.cardW,
    height: r.cardH,
    startSec: r.startSec,
    endSec: r.endSec,
    clamped: r.clamped,
    animation: r.animation,
    layer: r.layer,
  }));

  const filters: string[] = [];

  if (!hasForegroundMatte) {
    let prevLabel = baseVideoLabel;
    resolved.forEach((item, idx) => {
      const nextLabel = idx === resolved.length - 1 ? finalOutputLabel : `[ov${idx}]`;
      const chain = buildKineticOverlayChain({
        prevLabel,
        inputLabel: item.inputLabel,
        nextLabel,
        x: item.x,
        y: item.y,
        cardH: item.cardH,
        startSec: item.startSec,
        endSec: item.endSec,
        animation: item.animation,
        animationDurationSec: item.animationDurationSec,
        stepIdx: idx,
      });
      filters.push(...chain);
      prevLabel = nextLabel;
    });

    return {
      filterComplex: filters.join(";"),
      outputLabel: finalOutputLabel,
      filters,
      placements,
      safeZone,
      hasForegroundMatte: false,
    };
  }

  // 3-layer Foreground Depth Matte compositing:
  // Layer 1: background video
  // Layer 2: behind-subject overlays (giant price text behind presenter's shoulders)
  // Layer 3: matted foreground subject
  // Optional Layer 4: front overlays (e.g. bottom CTA pill in front of subject)
  const fgInputLabel = opts.foregroundMatteLabel || `[${overlays.length + 1}:v]`;
  const behindItems = resolved.filter((item) => item.layer !== "front");
  const frontItems = resolved.filter((item) => item.layer === "front");

  let prevLabel = baseVideoLabel;
  if (foregroundMatteMode === "luma-mask") {
    filters.push(`${baseVideoLabel}split=2[bg_depth_base][fg_depth_src]`);
    prevLabel = "[bg_depth_base]";
  }

  let stepIdx = 0;
  for (let i = 0; i < behindItems.length; i++) {
    const item = behindItems[i];
    const nextLabel = `[ov_behind_${i}]`;
    filters.push(
      ...buildKineticOverlayChain({
        prevLabel,
        inputLabel: item.inputLabel,
        nextLabel,
        x: item.x,
        y: item.y,
        cardH: item.cardH,
        startSec: item.startSec,
        endSec: item.endSec,
        animation: item.animation,
        animationDurationSec: item.animationDurationSec,
        stepIdx: stepIdx++,
      }),
    );
    prevLabel = nextLabel;
  }

  const afterFgLabel = frontItems.length === 0 ? finalOutputLabel : "[ov_fg_merged]";
  if (foregroundMatteMode === "luma-mask") {
    filters.push(`[fg_depth_src]format=rgba[fg_depth_rgba]`);
    filters.push(`${fgInputLabel}scale=${width}:${height}:flags=lanczos,format=gray[fg_depth_mask]`);
    filters.push(`[fg_depth_rgba][fg_depth_mask]alphamerge[fg_matte]`);
    filters.push(`${prevLabel}[fg_matte]overlay=x=0:y=0:shortest=1${afterFgLabel}`);
  } else {
    filters.push(`${fgInputLabel}scale=${width}:${height}:flags=lanczos,format=rgba[fg_matte]`);
    filters.push(`${prevLabel}[fg_matte]overlay=x=0:y=0:shortest=1${afterFgLabel}`);
  }
  prevLabel = afterFgLabel;

  for (let i = 0; i < frontItems.length; i++) {
    const item = frontItems[i];
    const nextLabel = i === frontItems.length - 1 ? finalOutputLabel : `[ov_front_${i}]`;
    filters.push(
      ...buildKineticOverlayChain({
        prevLabel,
        inputLabel: item.inputLabel,
        nextLabel,
        x: item.x,
        y: item.y,
        cardH: item.cardH,
        startSec: item.startSec,
        endSec: item.endSec,
        animation: item.animation,
        animationDurationSec: item.animationDurationSec,
        stepIdx: stepIdx++,
      }),
    );
    prevLabel = nextLabel;
  }

  return {
    filterComplex: filters.join(";"),
    outputLabel: finalOutputLabel,
    filters,
    placements,
    safeZone,
    hasForegroundMatte: true,
    foregroundMatteLabel: fgInputLabel,
    ...(fgMattePath ? { foregroundMattePath: fgMattePath } : {}),
  };
}
