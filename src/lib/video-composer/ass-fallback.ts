import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ffmpegBin } from "@/lib/ffmpeg-path";
import { expectedDimensions } from "./qc";
import { resolveChineseFontFamily, wrapCaption, type ComposeConfig } from "./composer";
import { assEscapeText, buildKaraokeAss, toAssTime, type KaraokeLine } from "./karaoke";
import { CAPTION_SAFE_BOTTOM_RATIO, CAPTION_SAFE_BOTTOM_RATIO_NOCARD } from "./safe-zone";

// Some bundled Linux builds include libass and the subtitles filter, but
// omit drawtext. Detect the actual executable, including user-installed builds.
const capabilities = new Map<string, Promise<boolean>>();
export function needsAssFallback(binary = ffmpegBin()) {
  let result = capabilities.get(binary);
  if (!result) {
    result = promisify(execFile)(binary, ["-hide_banner", "-filters"], { timeout: 5000, maxBuffer: 2_000_000 })
      .then(({ stdout }) => !/^\s*\S+\s+drawtext\s+V->V/m.test(stdout) && /^\s*\S+\s+subtitles\s+V->V/m.test(stdout));
    capabilities.set(binary, result);
    result.catch(() => capabilities.delete(binary));
  }
  return result;
}

/** Preserve whole cues and overlay timing, including the visible AIGC label.
 * All user copy is escaped as ASS text, never interpolated into filter syntax. */
export function buildFallbackAss(config: ComposeConfig, karaoke?: KaraokeLine[]) {
  const { width, height } = expectedDimensions(config.output.resolution, config.output.aspectRatio)!;
  const size = config.subtitle?.fontSize ?? Math.round(width * (config.subtitle?.fontSizeRatio ?? .05));
  const bottom = config.productCard ? CAPTION_SAFE_BOTTOM_RATIO : config.subtitle?.bottomInset ?? CAPTION_SAFE_BOTTOM_RATIO_NOCARD;
  const header = buildKaraokeAss(karaoke ?? [], {
    fontName: resolveChineseFontFamily(), fontSize: size, playResX: width, playResY: height, marginV: Math.round(height * bottom),
  });
  const events: string[] = [];
  const add = (item: { text: string; startTime: number; endTime: number }, font: number, tags: string, layer: number) => {
    const text = assEscapeText(wrapCaption(item.text, font, width));
    if (text && item.endTime > item.startTime) {
      events.push("Dialogue: " + layer + "," + toAssTime(item.startTime) + "," + toAssTime(item.endTime) +
        ",K,,0,0,0,,{\\fs" + font + tags + "}" + text);
    }
  };
  if (!karaoke) for (const cue of config.subtitle?.texts ?? []) add(cue, size, "\\1c&HFFFFFF&", 0);
  const styles = {
    badge: [.032, .025, "FFFFFF"], title: [.06, .06, "FFFFFF"],
    highlight: [.058, .2, "00FFFF"], price: [.075, .12, "605AFF"],
  } as const;
  for (const overlay of config.overlays ?? []) {
    const [ratio, top, color] = styles[overlay.style];
    const badge = overlay.style === "badge";
    const position = Math.round(width * (badge ? .03 : .5)) + "," + Math.round(height * top);
    add(overlay, Math.round(width * ratio), "\\an" + (badge ? 7 : 8) + "\\pos(" + position + ")\\1c&H" + color + "&", 1);
  }
  return header + events.join("\n") + "\n";
}
