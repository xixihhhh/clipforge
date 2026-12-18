/**
 * Node-side adapter bridging pure SVG e-commerce overlay cards (`src/lib/ecommerce-overlays.ts`)
 * into rasterized transparent PNG inputs consumable by FFmpeg's `overlay` filtergraph.
 */
import { mkdir } from "fs/promises";
import { join } from "path";
import {
  measureEcommerceOverlay,
  renderEcommerceOverlaySvg,
  type EcommerceOverlaySpec,
  type EcommerceOverlayType,
  type OverlayAnchor,
} from "@/lib/ecommerce-overlays";

const VALID_OVERLAY_TYPES = new Set<EcommerceOverlayType>([
  "price-drop",
  "spec-bullets",
  "before-after",
  "countdown-bar",
  "cta-pill",
]);

export function isEcommerceOverlayType(value: unknown): value is EcommerceOverlayType {
  return typeof value === "string" && VALID_OVERLAY_TYPES.has(value as EcommerceOverlayType);
}

export interface EcommerceOverlayRequestItem {
  id?: string;
  spec: EcommerceOverlaySpec;
  startSec?: number;
  endSec?: number;
  anchor?: OverlayAnchor;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface EcommerceOverlayContext {
  productName?: string;
  productPrice?: string;
  ctaText?: string;
  bullets?: string[];
  platform?: string;
  totalDuration: number;
}

export interface NormalizedEcommerceOverlayItem {
  id: string;
  spec: EcommerceOverlaySpec;
  startSec: number;
  endSec: number;
  anchor?: OverlayAnchor;
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface RenderedEcommerceOverlayAsset extends NormalizedEcommerceOverlayItem {
  imagePath: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function parsePriceNumber(raw?: string): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function inferCurrency(raw?: string): string {
  if (!raw) return "$";
  const m = raw.trim().match(/^([^\d\s.,-]{1,3})/);
  return m?.[1] || "$";
}

/** Build a sensible default spec for a named preset from project/compose context. */
export function buildDefaultOverlaySpec(
  preset: EcommerceOverlayType,
  ctx: EcommerceOverlayContext
): EcommerceOverlaySpec {
  const title = (ctx.productName || "").trim();
  const isCjk = /[\u4e00-\u9fff]/.test(`${title} ${ctx.ctaText ?? ""} ${(ctx.bullets ?? []).join(" ")}`);

  switch (preset) {
    case "price-drop": {
      const currency = inferCurrency(ctx.productPrice);
      const promoNum = parsePriceNumber(ctx.productPrice);
      const promoPrice = promoNum !== null ? promoNum.toFixed(promoNum % 1 === 0 ? 0 : 2) : "29";
      const origNum = promoNum !== null ? Math.round(promoNum * 1.45 * 100) / 100 : 49;
      const originalPrice = origNum.toFixed(origNum % 1 === 0 ? 0 : 2);
      return {
        type: "price-drop",
        originalPrice,
        promoPrice,
        currency,
        label: title || (isCjk ? "限时特惠" : "LIMITED PRICE DROP"),
      };
    }
    case "spec-bullets": {
      const bullets = (ctx.bullets ?? []).map((b) => b.trim()).filter(Boolean).slice(0, 3);
      return {
        type: "spec-bullets",
        title: title || (isCjk ? "核心卖点" : "KEY SPECS"),
        bullets:
          bullets.length > 0
            ? bullets
            : isCjk
              ? ["精选品质", "高效实用", "限时优惠"]
              : ["Studio-grade quality", "Ready in seconds", "Limited offer"],
      };
    }
    case "before-after":
      return {
        type: "before-after",
        beforeLabel: isCjk ? "使用前" : "BEFORE",
        afterLabel: isCjk ? "使用后" : "AFTER",
      };
    case "countdown-bar":
      return {
        type: "countdown-bar",
        label: title || (isCjk ? "限时抢购" : "FLASH SALE ENDS IN"),
        timerText: "00:15:00",
        progress: 0.72,
      };
    case "cta-pill":
      return {
        type: "cta-pill",
        text: (ctx.ctaText || "").trim() || (isCjk ? "点击下方立即购买" : "Shop Now"),
        platform: ctx.platform,
      };
  }
}

function defaultWindowForType(
  type: EcommerceOverlayType,
  totalDuration: number
): { startSec: number; endSec: number } {
  const total = Math.max(1, Number.isFinite(totalDuration) ? totalDuration : 6);
  if (type === "cta-pill") {
    const start = Math.max(0, Number((total - Math.min(3.5, total * 0.45)).toFixed(3)));
    return { startSec: start, endSec: Number(total.toFixed(3)) };
  }
  if (type === "price-drop") {
    const start = Number(Math.min(1.0, total * 0.15).toFixed(3));
    const end = Number(Math.min(total, start + Math.min(5.0, total * 0.6)).toFixed(3));
    return { startSec: start, endSec: Math.max(start + 0.5, end) };
  }
  const start = Number(Math.min(0.5, total * 0.1).toFixed(3));
  const end = Number(Math.min(total, start + Math.min(4.5, total * 0.55)).toFixed(3));
  return { startSec: start, endSec: Math.max(start + 0.5, end) };
}

function coerceSpec(raw: unknown, ctx: EcommerceOverlayContext): EcommerceOverlaySpec | null {
  if (!isRecord(raw) || !isEcommerceOverlayType(raw.type)) return null;
  const defaults = buildDefaultOverlaySpec(raw.type, ctx);
  return { ...defaults, ...raw, type: raw.type } as EcommerceOverlaySpec;
}

/**
 * Normalize `overlayPreset`, `ecommerceOverlay`, and/or `ecommerceOverlays` request fields
 * into validated, timeline-clamped overlay render specs. Pure function.
 */
export function normalizeEcommerceOverlayRequests(
  input: {
    overlayPreset?: unknown;
    ecommerceOverlay?: unknown;
    ecommerceOverlays?: unknown;
  },
  ctx: EcommerceOverlayContext
): NormalizedEcommerceOverlayItem[] {
  const rawItems: Array<Record<string, unknown>> = [];

  if (Array.isArray(input.ecommerceOverlays)) {
    for (const entry of input.ecommerceOverlays) {
      if (isRecord(entry)) rawItems.push(entry);
    }
  }

  if (isRecord(input.ecommerceOverlay)) {
    rawItems.push(input.ecommerceOverlay);
  } else if (typeof input.ecommerceOverlay === "string" && isEcommerceOverlayType(input.ecommerceOverlay)) {
    rawItems.push({ spec: buildDefaultOverlaySpec(input.ecommerceOverlay, ctx) });
  }

  if (rawItems.length === 0 && isEcommerceOverlayType(input.overlayPreset)) {
    rawItems.push({ spec: buildDefaultOverlaySpec(input.overlayPreset, ctx) });
  }

  const total = Math.max(0.5, Number.isFinite(ctx.totalDuration) ? ctx.totalDuration : 6);
  const out: NormalizedEcommerceOverlayItem[] = [];

  rawItems.slice(0, 6).forEach((entry, idx) => {
    const rawSpec = isRecord(entry.spec) ? entry.spec : entry;
    const spec = coerceSpec(rawSpec, ctx);
    if (!spec) return;

    const measured = measureEcommerceOverlay(spec, {
      width: typeof entry.width === "number" ? entry.width : undefined,
      height: typeof entry.height === "number" ? entry.height : undefined,
    });
    const fallbackWin = defaultWindowForType(spec.type, total);
    const startRaw = typeof entry.startSec === "number" && Number.isFinite(entry.startSec) ? entry.startSec : fallbackWin.startSec;
    const endRaw = typeof entry.endSec === "number" && Number.isFinite(entry.endSec) ? entry.endSec : fallbackWin.endSec;
    const startSec = Math.max(0, Math.min(total - 0.1, startRaw));
    const endSec = Math.max(startSec + 0.1, Math.min(total, endRaw));

    out.push({
      id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim().slice(0, 32) : `ecom-${idx + 1}`,
      spec,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      ...(typeof entry.anchor === "string" ? { anchor: entry.anchor as OverlayAnchor } : {}),
      ...(typeof entry.x === "number" && Number.isFinite(entry.x) ? { x: Math.round(entry.x) } : {}),
      ...(typeof entry.y === "number" && Number.isFinite(entry.y) ? { y: Math.round(entry.y) } : {}),
      width: measured.width,
      height: measured.height,
    });
  });

  return out;
}

/**
 * Rasterize normalized SVG e-commerce overlay cards into transparent PNG files on disk.
 * Falls back gracefully (empty list + warning) if sharp is unavailable so video composition never crashes.
 */
export async function renderEcommerceOverlaysToFiles(
  items: NormalizedEcommerceOverlayItem[],
  outputDir: string
): Promise<{ overlays: RenderedEcommerceOverlayAsset[]; warning?: string }> {
  if (items.length === 0) return { overlays: [] };

  let sharpMod: typeof import("sharp");
  try {
    sharpMod = (await import("sharp")).default as unknown as typeof import("sharp");
  } catch (error) {
    console.warn("[compose] sharp unavailable for e-commerce SVG overlay rasterization; skipping overlays:", error);
    return { overlays: [], warning: "ecommerce_overlay_raster_unavailable" };
  }

  await mkdir(outputDir, { recursive: true });
  const rendered: RenderedEcommerceOverlayAsset[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const svg = renderEcommerceOverlaySvg(item.spec, {
      width: item.width,
      height: item.height,
      idPrefix: `cf-ov-${i + 1}`,
    });
    const imagePath = join(outputDir, `overlay_${i + 1}_${item.spec.type}.png`);
    const sharpFn = sharpMod as unknown as (input: Buffer) => { png: () => { toFile: (p: string) => Promise<unknown> } };
    await sharpFn(Buffer.from(svg, "utf8")).png().toFile(imagePath);
    rendered.push({ ...item, imagePath });
  }

  return { overlays: rendered };
}
