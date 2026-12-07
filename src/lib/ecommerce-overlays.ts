/**
 * Deterministic code-rendered e-commerce motion overlay layer.
 *
 * Generates XML/XSS-safe vector SVG overlay cards (price-drop, spec-bullets, before-after,
 * countdown-bar, cta-pill) and safe-zone-aware FFmpeg `overlay` filtergraph expressions that
 * keep badges clear of TikTok / Douyin / Reels / Shorts bottom captions and right-side buttons.
 *
 * Pure functions, zero I/O — unit-testable and safe for direct SVG rasterization + FFmpeg wiring.
 */
import { getPlatformSpec } from "@/lib/platform-specs";

export type EcommerceOverlayType =
  | "price-drop"
  | "spec-bullets"
  | "before-after"
  | "countdown-bar"
  | "cta-pill";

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

export type EcommerceOverlaySpec =
  | PriceDropOverlaySpec
  | SpecBulletsOverlaySpec
  | BeforeAfterOverlaySpec
  | CountdownBarOverlaySpec
  | CtaPillOverlaySpec;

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
}

export interface OverlayFiltergraphOptions {
  width?: number;
  height?: number;
  platform?: string;
  baseVideoLabel?: string;
  outputLabel?: string;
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
}

export interface OverlayFiltergraphResult {
  filterComplex: string;
  outputLabel: string;
  filters: string[];
  placements: OverlayPlacement[];
  safeZone: SafeZoneRect;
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

/** Default deterministic card dimensions for each overlay type. */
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
 * Deterministically render one of the 5 e-commerce vector overlay cards as an XML/XSS-safe SVG string.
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

/**
 * Build safe-zone-aware FFmpeg `overlay` + `enable='between(t,...)'` filtergraph expressions.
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

  if (!Array.isArray(overlays) || overlays.length === 0) {
    return {
      filterComplex: "",
      outputLabel: baseVideoLabel,
      filters: [],
      placements: [],
      safeZone,
    };
  }

  const maxXBase = safeZone.left + safeZone.width;
  const maxYBase = safeZone.top + safeZone.height;

  const filters: string[] = [];
  const placements: OverlayPlacement[] = [];
  let prevLabel = baseVideoLabel;

  overlays.forEach((item, idx) => {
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

    const inputLabel = item.inputLabel || `[${idx + 1}:v]`;
    const nextLabel = idx === overlays.length - 1 ? finalOutputLabel : `[ov${idx}]`;
    const enableExpr = `between(t,${startSec.toFixed(3)},${endSec.toFixed(3)})`;
    const filter = `${prevLabel}${inputLabel}overlay=x=${cx.value}:y=${cy.value}:enable='${enableExpr}'${nextLabel}`;

    filters.push(filter);
    placements.push({
      id: item.id || `overlay-${idx + 1}`,
      inputLabel,
      x: cx.value,
      y: cy.value,
      width: cardW,
      height: cardH,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      clamped: cx.clamped || cy.clamped,
    });
    prevLabel = nextLabel;
  });

  return {
    filterComplex: filters.join(";"),
    outputLabel: finalOutputLabel,
    filters,
    placements,
    safeZone,
  };
}
