import presets from "./brand-style-presets.json";

export interface BrandLine {
  text: string;
  align: "left" | "center" | "right";
  x: number;
  y: number;
  fontSize: number;
  color: string;
  strokeWidth: number;
  strokeColor: string;
  shadow: number;
  shadowColor: string;
  backgroundColor: string;
  backgroundOpacity: number;
  radius: number;
  paddingX: number;
  paddingY: number;
}

export interface BrandStyle {
  schema: "brand-style.v1";
  name: string;
  preset: "hook-banner" | "editorial-lower-third" | "podcast-speaker-tag" | "promo-highlight-pill";
  safeMargin: number;
  title: BrandLine;
  subtitle: BrandLine;
}

export const BRAND_PRESETS = presets as BrandStyle[];
const hasShape = (value: unknown, shape: object): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === Object.keys(shape).length && Object.keys(shape).every(k => Object.hasOwn(value, k));
const integer = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const ratio = (v: unknown) => typeof v === "number" && v >= 0 && v <= 1;
const color = (v: unknown) => typeof v === "string" && /^#[a-fA-F0-9]{6}$/.test(v);
const singleLine = (v: unknown, length: number) => typeof v === "string" &&
  [...v].length <= length && !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(v);

function isLine(v: unknown): v is BrandLine {
  return hasShape(v, BRAND_PRESETS[0].title) && singleLine(v.text, 120) &&
    (v.align === "left" || v.align === "center" || v.align === "right") &&
    ratio(v.x) && ratio(v.y) && integer(v.fontSize, 16, 160) && color(v.color) &&
    integer(v.strokeWidth, 0, 12) && color(v.strokeColor) && integer(v.shadow, 0, 16) && color(v.shadowColor) &&
    color(v.backgroundColor) && ratio(v.backgroundOpacity) && integer(v.radius, 0, 100) &&
    integer(v.paddingX, 0, 80) && integer(v.paddingY, 0, 80);
}

/** Reject invalid styles instead of coercing or dropping HotClip fields. */
export function isBrandStyle(v: unknown): v is BrandStyle {
  return hasShape(v, BRAND_PRESETS[0]) && v.schema === "brand-style.v1" &&
    typeof v.name === "string" && !!v.name.trim() && singleLine(v.name, 80) &&
    BRAND_PRESETS.some(p => p.preset === v.preset) && integer(v.safeMargin, 0, 200) && isLine(v.title) && isLine(v.subtitle);
}

export function parseBrandStyle(text: string): BrandStyle | null {
  try {
    if (text.length > 16384) return null;
    const value = JSON.parse(text.replace(/^\uFEFF/, ""));
    return isBrandStyle(value) ? value : null;
  } catch { return null; }
}

export function brandTitle(style: BrandStyle, project: string) {
  return style.title.text.trim() || [...project.replace(/[\p{Cc}\p{Cs}\u2028\u2029]/gu, " ").trim()].slice(0, 120).join("") || "ClipForge";
}

/** When the user first turns on an invisible stroke, start with a contrasting
 * color. Never normalize imported values or re-color an existing stroke. */
export function withStrokeWidth(line: BrandLine, strokeWidth: number) {
  if (line.strokeWidth || !strokeWidth || line.color.toLowerCase() !== line.strokeColor.toLowerCase()) return { strokeWidth };
  const [r, g, b] = [1, 3, 5].map(i => parseInt(line.color.slice(i, i + 2), 16));
  return { strokeWidth, strokeColor: r * 0.299 + g * 0.587 + b * 0.114 > 128 ? "#101820" : "#FFFFFF" };
}
