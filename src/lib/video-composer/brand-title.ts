import { join } from "node:path";
import sharp from "sharp";
import { brandTitle, isBrandStyle, type BrandLine, type BrandStyle } from "@/lib/brand-style";
import { createLimiter } from "@/lib/concurrency";

const limit = createLimiter(2);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)));
const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
type Box = { left: number; top: number; width: number; height: number; input: Buffer };

// Pango reads the bundled CJK font explicitly, even on machines without system
// fonts. User copy is plain text. Only validated colors and numbers enter SVG.
async function renderLine(line: BrandLine, text: string, scale: number, maxWidth: number, maxHeight: number) {
  const px = (n: number) => Math.round(n * scale);
  // The shared width is a centered pen stroke (as in HotClip). Painting
  // the fill over the outline leaves only the outer half visible.
  const stroke = line.strokeWidth ? Math.max(1, px(line.strokeWidth / 2)) : 0, shadow = px(line.shadow);
  const padX = Math.min(Math.floor(maxWidth / 4), px(line.paddingX));
  const padY = Math.min(Math.floor(maxHeight / 4), px(line.paddingY));
  const widthLimit = Math.max(1, maxWidth - 2 * (padX + stroke) - shadow);
  const heightLimit = Math.max(1, maxHeight - 2 * (padY + stroke) - shadow);
  // Bound glyph work for long text, then fit the complete label without truncation.
  const fontSize = Math.min(px(line.fontSize), Math.max(8, Math.ceil(Math.sqrt(widthLimit * heightLimit / [...text].length))));
  const glyphs = await sharp({ text: {
    text: escapeText(text), font: "Noto Sans CJK SC " + fontSize,
    fontfile: join(process.cwd(), "public", "fonts", "subtitle.otf"),
    dpi: 72, width: widthLimit, wrap: "word-char", align: line.align,
  } }).resize(widthLimit, heightLimit, { fit: "inside", withoutEnlargement: true })
    .extend({ top: stroke, bottom: stroke, left: stroke, right: stroke, background: "black" })
    .greyscale().raw().toBuffer({ resolveWithObject: true });
  const raw = { width: glyphs.info.width, height: glyphs.info.height, channels: 1 as const };
  const width = raw.width + padX * 2 + shadow, height = raw.height + padY * 2 + shadow;
  const layers: Array<{ input: Buffer; left: number; top: number }> = [];
  async function paint(mask: Buffer, color: string, offset: number) {
    const input = await sharp({ create: { width: raw.width, height: raw.height, channels: 3, background: color } })
      .joinChannel(mask, { raw }).png().toBuffer();
    layers.push({ input, top: padY + offset, left: padX + offset });
  }
  if (shadow) await paint(glyphs.data, line.shadowColor, shadow);
  if (stroke) {
    // libvips morphology treats dark pixels as foreground. Erosion expands
    // the light glyph in this white-on-black coverage mask.
    const outline = await sharp(glyphs.data, { raw }).erode(stroke).greyscale().raw().toBuffer();
    await paint(outline, line.strokeColor, 0);
  }
  await paint(glyphs.data, line.color, 0);
  const rect = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '"><rect width="100%" height="100%" rx="' + px(line.radius) + '" fill="' + line.backgroundColor +
    '" fill-opacity="' + line.backgroundOpacity + '"/></svg>';
  return { width, height, input: await sharp(Buffer.from(rect)).composite(layers).png().toBuffer() };
}

/** The preview and FFmpeg use the very same full-frame transparent overlay. */
export function renderBrandTitle(style: BrandStyle, project: string, width: number, height: number, signal?: AbortSignal) {
  return limit(async () => {
    if (!isBrandStyle(style)) throw new Error("Invalid brand-style.v1");
    const scale = width / 1080;
    const margin = Math.round(style.safeMargin * scale);
    const gap = Math.max(2, Math.round(8 * scale));
    const lines = [{ ...style.title, text: brandTitle(style, project) }];
    if (style.subtitle.text.trim()) lines.push(style.subtitle);
    const split = lines.length === 2 && lines[0].y === lines[1].y &&
      lines[0].align !== lines[1].align && lines.every(l => l.align !== "center");
    const maxWidth = split ? Math.floor((width - margin * 2 - gap) / 2) : width - margin * 2;
    const maxHeight = lines.length === 2 && !split ? Math.floor((height - margin * 2 - gap) / 2) : height - margin * 2;
    const boxes: Box[] = [];
    for (const line of lines) {
      const label = await renderLine(line, line.text, scale, maxWidth, maxHeight);
      const anchor = line.align === "left" ? 0 : line.align === "right" ? 1 : 0.5;
      const minX = split && line.align === "right" ? width - margin - maxWidth : margin;
      boxes.push({ ...label, left: clamp(width * line.x - label.width * anchor, minX, minX + maxWidth - label.width),
        top: clamp(height * line.y - label.height / 2, margin, height - margin - label.height) });
    }
    if (boxes.length === 2) {
      const [a, b] = lines[0].y <= lines[1].y ? boxes : [boxes[1], boxes[0]];
      if (a.left < b.left + b.width && b.left < a.left + a.width && a.top + a.height + gap > b.top) {
        a.top = Math.min(a.top, height - margin - a.height - b.height - gap);
        b.top = a.top + a.height + gap;
      }
    }
    const png = await sharp({ create: { width, height, channels: 4, background: "#00000000" } })
      .composite(boxes.map(({ input, top, left }) => ({ input, top, left }))).png().toBuffer();
    return { png, bounds: boxes.map(({ left, top, width, height }) => ({ left, top, width, height })) };
  }, signal);
}
