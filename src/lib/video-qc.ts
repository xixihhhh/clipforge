/**
 * Deterministic Video QC Gate (Zero-Spend, Pure FFmpeg/ffprobe).
 *
 * Inspects a rendered video with zero external/paid API calls:
 *   1. Black frames (`blackdetect`) with exact start/end/duration timestamps
 *   2. AI video tail freeze frames & mid-clip frozen picture (`freezedetect`, incl. open EOF freezes)
 *   3. Dead silence (`silencedetect`, incl. open trailing silence) & audio clipping / loudness (`astats` + `ebur128`)
 *   4. Stream integrity: missing video/audio streams, resolution mismatch, FPS out-of-range, abnormal duration
 *   5. Platform UI safe-zone & subtitle occlusion conflicts across Douyin, Xiaohongshu, YouTube Shorts,
 *      Instagram Reels, and TikTok
 *
 * Produces a structured QC scorecard (`PASS` / `WARN` / `FAIL`, 0-100 score, timestamped issues,
 * and deterministic one-click fix suggestions with zero paid API cost) plus safe non-destructive
 * FFmpeg remediations (`trim_tail_freeze`, `normalize_loudness`).
 */
import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { getPlatformSafeZone, type SafeZoneRect } from "@/lib/ecommerce-overlays";
import { ffmpegBin, ffprobeBin } from "@/lib/ffmpeg-path";
import { getPlatformSpec } from "@/lib/platform-specs";
import { CAPTION_SAFE_BOTTOM_RATIO, CAPTION_SAFE_BOTTOM_RATIO_NOCARD } from "@/lib/video-composer/safe-zone";
import type { SubtitleStyle } from "@/lib/db/schema";

const execFileAsync = promisify(execFile);

export const VIDEO_QC_PLATFORMS = ["douyin", "xiaohongshu", "shorts", "reels", "tiktok"] as const;
export type VideoQcPlatform = (typeof VIDEO_QC_PLATFORMS)[number];

export type VideoQcVerdict = "PASS" | "WARN" | "FAIL";
export type VideoQcSeverity = "critical" | "high" | "medium" | "low";
export type VideoQcLevel = "fail" | "warn" | "info";

export type VideoQcIssueCode =
  | "missing_video_stream"
  | "missing_audio_stream"
  | "abnormal_duration"
  | "resolution_mismatch"
  | "fps_out_of_range"
  | "black_frame"
  | "tail_freeze"
  | "freeze_frame"
  | "dead_silence"
  | "audio_clipping"
  | "loudness_drift"
  | "safe_zone_conflict"
  | "subtitle_occlusion";

export type VideoQcRemediationAction =
  | "trim_tail_freeze"
  | "normalize_loudness"
  | "trim_black_frames"
  | "fill_or_trim_silence"
  | "raise_subtitle_safe_zone"
  | "transcode_platform_spec"
  | "add_audio_track";

export interface VideoQcSegment {
  startSec: number;
  endSec: number;
  durationSec: number;
  /** True when the segment ran continuously through end-of-file without closing. */
  atEndOfFile?: boolean;
}

export interface VideoQcAstats {
  peakLevelDb: number | null;
  rmsLevelDb: number | null;
  maxLevel: number | null;
  minLevel: number | null;
  flatFactor: number | null;
  peakCount: number | null;
  dynamicRangeDb: number | null;
}

export interface VideoQcProbe {
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  videoCodec?: string;
  audioCodec?: string;
  audioSampleRate?: number;
  audioChannels?: number;
}

export interface VideoQcSignals {
  black: VideoQcSegment[];
  freeze: VideoQcSegment[];
  silence: VideoQcSegment[];
  astats: VideoQcAstats;
  loudnessLufs: number | null;
  truePeakDbfs: number | null;
  loudnessRangeLu: number | null;
}

export interface VideoQcCaptionCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface VideoQcOverlayBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  startSec?: number;
  endSec?: number;
}

export interface VideoQcOptions {
  platform?: VideoQcPlatform | string;
  /** Also check additional platforms in the safe-zone matrix. */
  checkPlatforms?: Array<VideoQcPlatform | string>;
  expectedWidth?: number;
  expectedHeight?: number;
  expectedDurationSec?: number;
  minFps?: number;
  maxFps?: number;
  requireAudio?: boolean;
  /** Subtitle layout parameters for deterministic platform safe-zone & occlusion checks. */
  subtitleStyle?: Partial<SubtitleStyle> | null;
  /** Explicit subtitle bottom clearance ratio (0..0.5), overrides default estimate from subtitleStyle. */
  captionBottomMarginRatio?: number;
  /** True when an e-commerce product card is stacked above the subtitle. */
  hasProductCard?: boolean;
  /** Optional subtitle cues (used to detect long lines colliding with right-side engagement bar). */
  captionCues?: VideoQcCaptionCue[];
  /** Optional rendered overlay boxes to check against platform UI occlusion zones. */
  overlays?: VideoQcOverlayBox[];
  /** Detection threshold overrides (mostly for testing / strict batch modes). */
  thresholds?: Partial<VideoQcThresholds>;
  signal?: AbortSignal;
}

export interface VideoQcThresholds {
  blackMinSec: number;
  blackFailSec: number;
  blackPixTh: number;
  freezeNoiseDb: number;
  freezeMinSec: number;
  /** Freeze ending within this distance from EOF is classified as an AI tail freeze. */
  tailFreezeEndToleranceSec: number;
  tailFreezeMinSec: number;
  midFreezeMinSec: number;
  silenceNoiseDb: number;
  silenceMinSec: number;
  silenceFailSec: number;
  loudnessTargetLufs: number;
  loudnessWarnDeltaLu: number;
  loudnessFailBelowLufs: number;
  clippingPeakDbThreshold: number;
  clippingTruePeakDbfsThreshold: number;
  clippingFlatFactorThreshold: number;
}

export const DEFAULT_VIDEO_QC_THRESHOLDS: VideoQcThresholds = {
  blackMinSec: 0.35,
  blackFailSec: 1.0,
  blackPixTh: 0.1,
  freezeNoiseDb: -60,
  freezeMinSec: 1.0,
  tailFreezeEndToleranceSec: 0.35,
  tailFreezeMinSec: 1.0,
  midFreezeMinSec: 3.0,
  silenceNoiseDb: -50,
  silenceMinSec: 2.0,
  silenceFailSec: 4.0,
  loudnessTargetLufs: -14,
  loudnessWarnDeltaLu: 4,
  loudnessFailBelowLufs: -30,
  clippingPeakDbThreshold: -0.2,
  clippingTruePeakDbfsThreshold: -0.3,
  clippingFlatFactorThreshold: 0.01,
};

export interface VideoQcIssue {
  id: string;
  code: VideoQcIssueCode;
  severity: VideoQcSeverity;
  level: VideoQcLevel;
  startSec?: number;
  endSec?: number;
  durationSec?: number;
  platform?: VideoQcPlatform;
  message: { zh: string; en: string };
  metrics?: Record<string, number | string | boolean>;
  remediationId?: string;
}

export interface VideoQcRemediation {
  id: string;
  action: VideoQcRemediationAction;
  title: { zh: string; en: string };
  description: { zh: string; en: string };
  autoFixable: boolean;
  estimatedCostUsd: 0;
  ffmpegPreviewArgs?: string[];
  fixParams?: Record<string, unknown>;
}

export interface VideoQcPlatformSafeZoneCheck {
  platform: VideoQcPlatform;
  platformName: string;
  safeZone: SafeZoneRect;
  bottomOcclusionPct: number;
  rightOcclusionPct: number;
  topOcclusionPct: number;
  captionClearancePct: number;
  conflicts: number;
  status: "PASS" | "WARN" | "FAIL";
}

export interface VideoQcScorecard {
  schemaVersion: "1.0";
  verdict: VideoQcVerdict;
  score: number;
  platform: VideoQcPlatform;
  checkedAt: string;
  probe: VideoQcProbe;
  signals: VideoQcSignals;
  safeZones: VideoQcPlatformSafeZoneCheck[];
  issues: VideoQcIssue[];
  remediations: VideoQcRemediation[];
  summary: {
    totalIssues: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    zh: string;
    en: string;
  };
}

const VALID_PLATFORM_SET = new Set<string>(VIDEO_QC_PLATFORMS);

const PLATFORM_DISPLAY_NAMES: Record<VideoQcPlatform, string> = {
  douyin: "抖音",
  xiaohongshu: "小红书",
  shorts: "YouTube Shorts",
  reels: "Instagram Reels",
  tiktok: "TikTok",
};

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function normalizeQcPlatform(raw?: string | null): VideoQcPlatform {
  const key = (raw ?? "").trim().toLowerCase();
  if (VALID_PLATFORM_SET.has(key)) return key as VideoQcPlatform;
  return "douyin";
}

function parseNumberOrNull(raw?: string | null): number | null {
  if (raw == null) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === "-inf" || trimmed === "inf" || trimmed === "nan") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export function parseFrameRateString(raw?: string | null, fallback = 0): number {
  if (!raw || typeof raw !== "string") return fallback;
  const [n, d = "1"] = raw.trim().split("/");
  const num = Number(n);
  const den = Number(d);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return fallback;
  const fps = num / den;
  return Number.isFinite(fps) && fps > 0 ? round3(fps) : fallback;
}

/** Parse FFmpeg `blackdetect` stderr lines into timestamped segments. */
export function parseBlackDetect(stderr: string, durationSec?: number): VideoQcSegment[] {
  const out: VideoQcSegment[] = [];
  const closedRe = /black_start:\s*(-?[\d.]+)\s+black_end:\s*(-?[\d.]+)\s+black_duration:\s*(-?[\d.]+)/g;
  for (const m of stderr.matchAll(closedRe)) {
    const startSec = Math.max(0, round3(parseFloat(m[1])));
    const endSec = Math.max(startSec, round3(parseFloat(m[2])));
    const dur = round3(parseFloat(m[3]));
    out.push({
      startSec,
      endSec,
      durationSec: Number.isFinite(dur) && dur >= 0 ? dur : round3(endSec - startSec),
      ...(durationSec && endSec >= durationSec - 0.1 ? { atEndOfFile: true } : {}),
    });
  }
  return out;
}

/**
 * Parse FFmpeg `freezedetect` stderr lines, including open trailing freezes at EOF
 * (FFmpeg emits `freeze_start` without a closing `freeze_end` when the video ends frozen).
 */
export function parseFreezeDetect(stderr: string, durationSec?: number): VideoQcSegment[] {
  const out: VideoQcSegment[] = [];
  const re = /freeze_(start|end|duration):\s*(-?[\d.]+)/g;
  let pendingStart: number | null = null;
  let pendingDuration: number | null = null;

  for (const m of stderr.matchAll(re)) {
    const kind = m[1];
    const value = parseFloat(m[2]);
    if (!Number.isFinite(value)) continue;
    if (kind === "start") {
      if (pendingStart !== null && durationSec && durationSec > pendingStart) {
        out.push({
          startSec: round3(Math.max(0, pendingStart)),
          endSec: round3(durationSec),
          durationSec: round3(Math.max(0, durationSec - pendingStart)),
          atEndOfFile: true,
        });
      }
      pendingStart = Math.max(0, value);
      pendingDuration = null;
    } else if (kind === "duration") {
      pendingDuration = Math.max(0, value);
    } else if (kind === "end") {
      const endSec = Math.max(0, value);
      const startSec = pendingStart !== null ? pendingStart : Math.max(0, endSec - (pendingDuration ?? 0));
      const dur = pendingDuration ?? Math.max(0, endSec - startSec);
      out.push({
        startSec: round3(startSec),
        endSec: round3(endSec),
        durationSec: round3(dur),
        ...(durationSec && endSec >= durationSec - 0.15 ? { atEndOfFile: true } : {}),
      });
      pendingStart = null;
      pendingDuration = null;
    }
  }

  // Open trailing freeze running all the way to EOF (classic AI video tail-freeze artifact)
  if (pendingStart !== null) {
    const endSec =
      typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > pendingStart
        ? durationSec
        : pendingStart + (pendingDuration ?? 0);
    const dur = pendingDuration ?? Math.max(0, endSec - pendingStart);
    if (dur > 0 || (durationSec && durationSec > pendingStart)) {
      out.push({
        startSec: round3(pendingStart),
        endSec: round3(endSec),
        durationSec: round3(Math.max(0, dur)),
        atEndOfFile: true,
      });
    }
  }

  return out;
}

/** Parse FFmpeg `silencedetect` stderr lines, closing trailing EOF silence when duration is known. */
export function parseSilenceDetect(stderr: string, durationSec?: number): VideoQcSegment[] {
  const out: VideoQcSegment[] = [];
  const re = /silence_(start|end):\s*(-?[\d.]+)(?:\s*\|\s*silence_duration:\s*(-?[\d.]+))?/g;
  let pendingStart: number | null = null;

  for (const m of stderr.matchAll(re)) {
    const value = parseFloat(m[2]);
    if (!Number.isFinite(value)) continue;
    if (m[1] === "start") {
      pendingStart = Math.max(0, value);
    } else {
      const endSec = Math.max(0, value);
      const parsedDur = m[3] ? parseFloat(m[3]) : NaN;
      const startSec = pendingStart !== null ? pendingStart : Math.max(0, endSec - (Number.isFinite(parsedDur) ? parsedDur : 0));
      const dur = Number.isFinite(parsedDur) ? Math.max(0, parsedDur) : Math.max(0, endSec - startSec);
      out.push({
        startSec: round3(startSec),
        endSec: round3(endSec),
        durationSec: round3(dur),
        ...(durationSec && endSec >= durationSec - 0.1 ? { atEndOfFile: true } : {}),
      });
      pendingStart = null;
    }
  }

  if (pendingStart !== null) {
    const endSec =
      typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec >= pendingStart
        ? durationSec
        : pendingStart;
    out.push({
      startSec: round3(pendingStart),
      endSec: round3(endSec),
      durationSec: round3(Math.max(0, endSec - pendingStart)),
      atEndOfFile: true,
    });
  }

  return out;
}

/** Parse FFmpeg `astats` Overall summary block (falls back to full log when single-channel). */
export function parseAstatsOverall(stderr: string): VideoQcAstats {
  const overallIdx = stderr.lastIndexOf("] Overall");
  const slice = overallIdx >= 0 ? stderr.slice(overallIdx) : stderr;
  const pick = (label: string) => {
    const match = slice.match(new RegExp(`${label}:\\s*(-?[\\d.]+|-inf|inf|nan)`, "i"));
    return parseNumberOrNull(match?.[1]);
  };
  return {
    peakLevelDb: pick("Peak level dB"),
    rmsLevelDb: pick("RMS level dB"),
    maxLevel: pick("Max level"),
    minLevel: pick("Min level"),
    flatFactor: pick("Flat factor"),
    peakCount: pick("Peak count"),
    dynamicRangeDb: pick("Dynamic range"),
  };
}

/** Parse FFmpeg `ebur128=peak=true` summary block (last Integrated Loudness, True Peak, LRA). */
export function parseEbur128(stderr: string): {
  loudnessLufs: number | null;
  truePeakDbfs: number | null;
  loudnessRangeLu: number | null;
} {
  let loudnessLufs: number | null = null;
  let truePeakDbfs: number | null = null;
  let loudnessRangeLu: number | null = null;

  for (const m of stderr.matchAll(/\bI:\s*(-?[\d.]+)\s*LUFS/g)) {
    const n = parseNumberOrNull(m[1]);
    if (n !== null) loudnessLufs = n;
  }
  for (const m of stderr.matchAll(/\bPeak:\s*(-?[\d.]+)\s*dBFS/g)) {
    const n = parseNumberOrNull(m[1]);
    if (n !== null) truePeakDbfs = n;
  }
  for (const m of stderr.matchAll(/\bLRA:\s*(-?[\d.]+)\s*LU\b/g)) {
    const n = parseNumberOrNull(m[1]);
    if (n !== null) loudnessRangeLu = n;
  }

  return { loudnessLufs, truePeakDbfs, loudnessRangeLu };
}

/** Estimate effective caption character display units (CJK = 1.0, ASCII = 0.55). */
function visualCharUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1.0 : 0.55;
  }
  return units;
}

/**
 * Evaluate platform UI safe-zone and subtitle/overlay occlusion conflicts for one or more platforms.
 * Pure function — deterministic, zero FFmpeg or network calls.
 */
export function evaluateSafeZoneConflicts(
  probe: Pick<VideoQcProbe, "hasVideo" | "width" | "height">,
  options: VideoQcOptions = {},
): {
  safeZones: VideoQcPlatformSafeZoneCheck[];
  issues: VideoQcIssue[];
  remediations: VideoQcRemediation[];
} {
  const safeZones: VideoQcPlatformSafeZoneCheck[] = [];
  const issues: VideoQcIssue[] = [];
  const remediations: VideoQcRemediation[] = [];

  if (!probe.hasVideo || probe.width <= 0 || probe.height <= 0) {
    return { safeZones, issues, remediations };
  }

  const primaryPlatform = normalizeQcPlatform(options.platform);
  const rawTargets = options.checkPlatforms?.length ? options.checkPlatforms : [primaryPlatform];
  const platforms: VideoQcPlatform[] = [];
  for (const item of rawTargets) {
    const normalized = normalizeQcPlatform(item);
    if (!platforms.includes(normalized)) platforms.push(normalized);
  }

  const isPortrait = probe.height >= probe.width;
  const subPos = options.subtitleStyle?.position ?? "bottom";
  const fontSize =
    typeof options.subtitleStyle?.fontSize === "number" && options.subtitleStyle.fontSize > 0
      ? options.subtitleStyle.fontSize
      : Math.round(probe.height * 0.036);
  const defaultClearance = options.hasProductCard
    ? CAPTION_SAFE_BOTTOM_RATIO
    : CAPTION_SAFE_BOTTOM_RATIO_NOCARD;
  const captionBottomRatio =
    typeof options.captionBottomMarginRatio === "number" && Number.isFinite(options.captionBottomMarginRatio)
      ? Math.max(0, Math.min(0.6, options.captionBottomMarginRatio))
      : subPos === "center"
        ? 0.45
        : subPos === "top"
          ? 0.82
          : defaultClearance;

  let addedSubtitleFix = false;

  for (const platform of platforms) {
    const safeZone = getPlatformSafeZone(platform, probe.width, probe.height);
    const bottomOcclusionPct = round1((safeZone.bottom / probe.height) * 100);
    const rightOcclusionPct = round1((safeZone.right / probe.width) * 100);
    const topOcclusionPct = round1((safeZone.top / probe.height) * 100);
    const captionClearancePct = round1(captionBottomRatio * 100);
    let platformConflicts = 0;
    let platformHasFail = false;

    // 1. Subtitle bottom / top UI occlusion check (when subtitles exist or explicit margin/style was provided)
    const shouldCheckSubtitleLayout =
      options.captionBottomMarginRatio !== undefined ||
      options.subtitleStyle != null ||
      (options.captionCues?.length ?? 0) > 0 ||
      options.hasProductCard === true;

    if (isPortrait && shouldCheckSubtitleLayout) {
      if (subPos === "bottom") {
        const bottomEdgePx = Math.round(probe.height * captionBottomRatio);
        const overlapPx = safeZone.bottom - bottomEdgePx;
        if (overlapPx > 8) {
          platformConflicts++;
          const severe = overlapPx >= Math.round(probe.height * 0.06);
          if (severe) platformHasFail = true;
          const remediationId = "fix-raise-subtitle-safe-zone";
          const recommendedMarginV = safeZone.bottom + Math.round(probe.height * 0.015);
          issues.push({
            id: `subtitle-occlusion-bottom-${platform}`,
            code: "subtitle_occlusion",
            severity: severe ? "high" : "medium",
            level: severe ? "fail" : "warn",
            platform,
            remediationId,
            message: {
              zh: `${PLATFORM_DISPLAY_NAMES[platform]} 底部界面安全区遮挡字幕：字幕底边距 ${bottomEdgePx}px（${captionClearancePct}%），落入底部 ${safeZone.bottom}px（${bottomOcclusionPct}%）操作栏/文案区，重叠约 ${overlapPx}px`,
              en: `${PLATFORM_DISPLAY_NAMES[platform]} bottom UI occludes subtitles: caption clearance is ${bottomEdgePx}px (${captionClearancePct}%) inside the ${safeZone.bottom}px (${bottomOcclusionPct}%) bottom HUD zone (~${overlapPx}px overlap)`,
            },
            metrics: {
              bottomEdgePx,
              safeBottomPx: safeZone.bottom,
              overlapPx,
              recommendedMarginV,
            },
          });
          if (!addedSubtitleFix) {
            addedSubtitleFix = true;
            remediations.push({
              id: remediationId,
              action: "raise_subtitle_safe_zone",
              title: {
                zh: `抬高字幕安全边距至 MarginV ≥ ${recommendedMarginV}px`,
                en: `Raise subtitle MarginV to at least ${recommendedMarginV}px`,
              },
              description: {
                zh: `在 ASS 字幕样式或合成参数中将底部边距提升至 ${recommendedMarginV}px（占画高 ${round1((recommendedMarginV / probe.height) * 100)}%），避开 ${PLATFORM_DISPLAY_NAMES[platform]} 底部描述与按钮区。`,
                en: `Increase subtitle bottom clearance to ${recommendedMarginV}px (${round1((recommendedMarginV / probe.height) * 100)}% of frame height) to clear ${PLATFORM_DISPLAY_NAMES[platform]} bottom UI controls.`,
              },
              autoFixable: false,
              estimatedCostUsd: 0,
              fixParams: {
                platform,
                recommendedMarginV,
                recommendedBottomRatio: round3(recommendedMarginV / probe.height),
              },
            });
          }
        }
      } else if (subPos === "top") {
        const topMarginPx = Math.round(probe.height * 0.06);
        if (topMarginPx < safeZone.top) {
          platformConflicts++;
          issues.push({
            id: `subtitle-occlusion-top-${platform}`,
            code: "subtitle_occlusion",
            severity: "medium",
            level: "warn",
            platform,
            message: {
              zh: `${PLATFORM_DISPLAY_NAMES[platform]} 顶部状态栏/标签区（${safeZone.top}px）可能遮挡顶部字幕`,
              en: `${PLATFORM_DISPLAY_NAMES[platform]} top header zone (${safeZone.top}px) may overlap top-aligned subtitles`,
            },
            metrics: { topMarginPx, safeTopPx: safeZone.top },
          });
        }
      }
    }

    // 2. Subtitle line width vs right-side engagement bar collision
    if (options.captionCues?.length) {
      const safeWidthPx = safeZone.width;
      const estimatedGlyphPx = Math.max(18, Math.round(fontSize * 0.92));
      for (let i = 0; i < options.captionCues.length; i++) {
        const cue = options.captionCues[i];
        const lines = cue.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const widestLinePx = lines.reduce((max, line) => Math.max(max, Math.round(visualCharUnits(line) * estimatedGlyphPx)), 0);
        if (widestLinePx > safeWidthPx) {
          platformConflicts++;
          issues.push({
            id: `subtitle-right-bar-${platform}-${i + 1}`,
            code: "subtitle_occlusion",
            severity: "medium",
            level: "warn",
            platform,
            startSec: round3(Math.max(0, cue.startSec)),
            endSec: round3(Math.max(cue.startSec, cue.endSec)),
            durationSec: round3(Math.max(0, cue.endSec - cue.startSec)),
            message: {
              zh: `${PLATFORM_DISPLAY_NAMES[platform]} 字幕第 ${i + 1} 句过宽（约 ${widestLinePx}px > 安全区宽 ${safeWidthPx}px），右侧互动按钮栏会遮挡末尾文字`,
              en: `${PLATFORM_DISPLAY_NAMES[platform]} caption cue #${i + 1} is too wide (~${widestLinePx}px > safe width ${safeWidthPx}px) and collides with the right engagement bar`,
            },
            metrics: { cueIndex: i + 1, widestLinePx, safeWidthPx },
          });
        }
      }
    }

    // 3. Explicit overlay boxes vs safe zone
    if (options.overlays?.length) {
      const safeRightEdge = safeZone.left + safeZone.width;
      const safeBottomEdge = safeZone.top + safeZone.height;
      for (const box of options.overlays) {
        const boxRight = box.x + box.width;
        const boxBottom = box.y + box.height;
        const breaches: string[] = [];
        if (box.x < safeZone.left) breaches.push("left");
        if (box.y < safeZone.top) breaches.push("top");
        if (boxRight > safeRightEdge) breaches.push("right");
        if (boxBottom > safeBottomEdge) breaches.push("bottom");
        if (breaches.length > 0) {
          platformConflicts++;
          platformHasFail = true;
          issues.push({
            id: `safe-zone-overlay-${platform}-${box.id}`,
            code: "safe_zone_conflict",
            severity: "high",
            level: "fail",
            platform,
            ...(typeof box.startSec === "number" ? { startSec: round3(box.startSec) } : {}),
            ...(typeof box.endSec === "number" ? { endSec: round3(box.endSec) } : {}),
            message: {
              zh: `${PLATFORM_DISPLAY_NAMES[platform]} 贴片「${box.id}」超出界面安全区（越界方向：${breaches.join("/")}）`,
              en: `${PLATFORM_DISPLAY_NAMES[platform]} overlay "${box.id}" breaches UI safe zone (${breaches.join("/")})`,
            },
            metrics: {
              overlayId: box.id,
              breaches: breaches.join(","),
              safeLeft: safeZone.left,
              safeTop: safeZone.top,
              safeRightEdge,
              safeBottomEdge,
            },
          });
        }
      }
    }

    safeZones.push({
      platform,
      platformName: PLATFORM_DISPLAY_NAMES[platform],
      safeZone,
      bottomOcclusionPct,
      rightOcclusionPct,
      topOcclusionPct,
      captionClearancePct,
      conflicts: platformConflicts,
      status: platformHasFail ? "FAIL" : platformConflicts > 0 ? "WARN" : "PASS",
    });
  }

  return { safeZones, issues, remediations };
}

/**
 * Pure deterministic evaluator: converts ffprobe + FFmpeg signal outputs + safe-zone rules
 * into a structured QC scorecard with score (0-100), verdict (`PASS`/`WARN`/`FAIL`),
 * timestamped issues, and zero-spend remediations.
 */
export function evaluateVideoQc(
  probe: VideoQcProbe,
  signals: VideoQcSignals,
  options: VideoQcOptions = {},
): VideoQcScorecard {
  const th: VideoQcThresholds = { ...DEFAULT_VIDEO_QC_THRESHOLDS, ...(options.thresholds ?? {}) };
  const platform = normalizeQcPlatform(options.platform);
  const platformSpec = getPlatformSpec(platform);
  const requireAudio = options.requireAudio !== false;

  const issues: VideoQcIssue[] = [];
  const remediations: VideoQcRemediation[] = [];
  const remediationIds = new Set<string>();
  const addRemediation = (rem: VideoQcRemediation) => {
    if (remediationIds.has(rem.id)) return;
    remediationIds.add(rem.id);
    remediations.push(rem);
  };

  // 1. Stream integrity
  if (!probe.hasVideo) {
    issues.push({
      id: "missing-video-stream",
      code: "missing_video_stream",
      severity: "critical",
      level: "fail",
      message: { zh: "成片缺少视频轨，无法播放或发布", en: "Output file has no video stream" },
    });
  }

  if (!probe.hasAudio && requireAudio) {
    const remId = "fix-add-audio-track";
    issues.push({
      id: "missing-audio-stream",
      code: "missing_audio_stream",
      severity: "critical",
      level: "fail",
      remediationId: remId,
      message: {
        zh: "成片缺少音轨（配音/BGM 丢失），平台可能判定为异常静音素材",
        en: "Output file has no audio stream (voiceover/BGM missing)",
      },
    });
    addRemediation({
      id: remId,
      action: "add_audio_track",
      title: { zh: "补齐配音或背景音乐音轨", en: "Re-mux with voiceover or BGM audio track" },
      description: {
        zh: "请回到合成页启用配音/BGM 重新混音，或混入标准 48kHz AAC 立体声音轨后再导出。",
        en: "Enable voiceover or background music in Compose, or mux a standard 48kHz stereo AAC audio stream.",
      },
      autoFixable: false,
      estimatedCostUsd: 0,
    });
  }

  // 2. Duration check
  if (probe.durationSec < 0.5) {
    issues.push({
      id: "abnormal-duration",
      code: "abnormal_duration",
      severity: "critical",
      level: "fail",
      durationSec: round3(probe.durationSec),
      message: {
        zh: `成片时长过短或损坏（${probe.durationSec.toFixed(2)} 秒）`,
        en: `Output duration is abnormally short or corrupt (${probe.durationSec.toFixed(2)}s)`,
      },
      metrics: { durationSec: round3(probe.durationSec) },
    });
  } else if (options.expectedDurationSec && options.expectedDurationSec > 0) {
    const drift = Math.abs(probe.durationSec - options.expectedDurationSec);
    const tolerance = Math.max(1.5, options.expectedDurationSec * 0.12);
    if (drift > tolerance) {
      issues.push({
        id: "duration-drift",
        code: "abnormal_duration",
        severity: "medium",
        level: "warn",
        durationSec: round3(probe.durationSec),
        message: {
          zh: `时长偏差较大：实际 ${probe.durationSec.toFixed(2)}s，预期 ${options.expectedDurationSec.toFixed(2)}s`,
          en: `Duration drift: got ${probe.durationSec.toFixed(2)}s vs expected ${options.expectedDurationSec.toFixed(2)}s`,
        },
        metrics: { actualSec: round3(probe.durationSec), expectedSec: round3(options.expectedDurationSec), driftSec: round3(drift) },
      });
    }
  }

  // 3. Resolution & FPS checks
  if (probe.hasVideo) {
    const expW = options.expectedWidth;
    const expH = options.expectedHeight;
    if (expW && expH && (probe.width !== expW || probe.height !== expH)) {
      const remId = "fix-transcode-platform-spec";
      issues.push({
        id: "resolution-mismatch",
        code: "resolution_mismatch",
        severity: "medium",
        level: "warn",
        remediationId: remId,
        message: {
          zh: `分辨率与预期不符：实际 ${probe.width}×${probe.height}，预期 ${expW}×${expH}`,
          en: `Resolution mismatch: got ${probe.width}x${probe.height}, expected ${expW}x${expH}`,
        },
        metrics: { width: probe.width, height: probe.height, expectedWidth: expW, expectedHeight: expH },
      });
      addRemediation({
        id: remId,
        action: "transcode_platform_spec",
        title: { zh: `按目标规格 ${expW}×${expH} 重编码`, en: `Transcode to target ${expW}x${expH}` },
        description: {
          zh: "使用多平台导出面板以模糊背景或等比适配重编码，避免平台二次强压导致画质糊化。",
          en: "Use the Multi-Platform Export panel to transcode to target dimensions without distorting captions.",
        },
        autoFixable: false,
        estimatedCostUsd: 0,
        fixParams: { targetWidth: expW, targetHeight: expH, platform },
      });
    } else if (probe.width < 360 || probe.height < 360) {
      issues.push({
        id: "resolution-too-low",
        code: "resolution_mismatch",
        severity: "high",
        level: "fail",
        message: {
          zh: `分辨率过低（${probe.width}×${probe.height}），不满足短视频发布清晰度最低标准`,
          en: `Resolution too low (${probe.width}x${probe.height}) for short-video delivery`,
        },
        metrics: { width: probe.width, height: probe.height },
      });
    }

    const minFps = options.minFps ?? 20;
    const maxFps = options.maxFps ?? platformSpec?.maxFps ?? 60;
    if (probe.fps <= 0 || probe.fps < minFps || probe.fps > maxFps) {
      issues.push({
        id: "fps-out-of-range",
        code: "fps_out_of_range",
        severity: probe.fps < 15 ? "high" : "medium",
        level: probe.fps < 15 ? "fail" : "warn",
        message: {
          zh: `帧率异常：实际 ${probe.fps.toFixed(2)} fps（建议 ${minFps}–${maxFps} fps）`,
          en: `Frame rate out of recommended range: ${probe.fps.toFixed(2)} fps (expected ${minFps}-${maxFps} fps)`,
        },
        metrics: { fps: probe.fps, minFps, maxFps },
      });
    }
  }

  // 4. Black frames
  if (probe.hasVideo && signals.black.length > 0) {
    const blackSegments = signals.black.filter((seg) => seg.durationSec >= th.blackMinSec);
    if (blackSegments.length > 0) {
      const remId = "fix-trim-black-frames";
      for (let i = 0; i < blackSegments.length; i++) {
        const seg = blackSegments[i];
        const isFail = seg.durationSec >= th.blackFailSec || (probe.durationSec > 0 && seg.durationSec / probe.durationSec > 0.1);
        issues.push({
          id: `black-frame-${i + 1}`,
          code: "black_frame",
          severity: isFail ? "high" : "medium",
          level: isFail ? "fail" : "warn",
          startSec: seg.startSec,
          endSec: seg.endSec,
          durationSec: seg.durationSec,
          remediationId: remId,
          message: {
            zh: `检测到黑帧片段 ${seg.startSec.toFixed(2)}s–${seg.endSec.toFixed(2)}s（持续 ${seg.durationSec.toFixed(2)}s）`,
            en: `Black frames detected at ${seg.startSec.toFixed(2)}s–${seg.endSec.toFixed(2)}s (${seg.durationSec.toFixed(2)}s)`,
          },
          metrics: { startSec: seg.startSec, endSec: seg.endSec, durationSec: seg.durationSec },
        });
      }
      addRemediation({
        id: remId,
        action: "trim_black_frames",
        title: { zh: "裁切黑帧片段并检查对应分镜素材", en: "Trim black frames and inspect source shot" },
        description: {
          zh: `共发现 ${blackSegments.length} 段黑屏（首段起始 ${blackSegments[0].startSec.toFixed(2)}s），建议移除黑帧区间或替换对应镜头素材。`,
          en: `Found ${blackSegments.length} black segment(s) starting at ${blackSegments[0].startSec.toFixed(2)}s. Trim the affected interval or replace the broken shot.`,
        },
        autoFixable: false,
        estimatedCostUsd: 0,
        fixParams: { segments: blackSegments },
      });
    }
  }

  // 5. Tail freeze (AI video end-of-clip freeze) & mid-clip freeze
  if (probe.hasVideo && signals.freeze.length > 0) {
    let earliestTailTrimSec: number | null = null;
    for (let i = 0; i < signals.freeze.length; i++) {
      const seg = signals.freeze[i];
      const isTail =
        Boolean(seg.atEndOfFile) ||
        (probe.durationSec > 0 && probe.durationSec - seg.endSec <= th.tailFreezeEndToleranceSec);

      if (isTail && seg.durationSec >= th.tailFreezeMinSec) {
        const remId = "fix-trim-tail-freeze";
        const trimTo = round3(Math.max(0.5, seg.startSec));
        if (earliestTailTrimSec === null || trimTo < earliestTailTrimSec) earliestTailTrimSec = trimTo;
        const isSevere = seg.durationSec >= 1.5;
        issues.push({
          id: `tail-freeze-${i + 1}`,
          code: "tail_freeze",
          severity: isSevere ? "high" : "medium",
          level: isSevere ? "fail" : "warn",
          startSec: seg.startSec,
          endSec: seg.endSec,
          durationSec: seg.durationSec,
          remediationId: remId,
          message: {
            zh: `检测到 AI 尾段冻结帧 ${seg.startSec.toFixed(2)}s–${seg.endSec.toFixed(2)}s（静止 ${seg.durationSec.toFixed(2)}s），极易拉低完播率`,
            en: `Tail freeze detected at ${seg.startSec.toFixed(2)}s–${seg.endSec.toFixed(2)}s (${seg.durationSec.toFixed(2)}s static tail)`,
          },
          metrics: { startSec: seg.startSec, endSec: seg.endSec, durationSec: seg.durationSec, trimEndSec: trimTo },
        });
      } else if (!isTail && seg.durationSec >= th.midFreezeMinSec) {
        issues.push({
          id: `freeze-frame-${i + 1}`,
          code: "freeze_frame",
          severity: "medium",
          level: "warn",
          startSec: seg.startSec,
          endSec: seg.endSec,
          durationSec: seg.durationSec,
          message: {
            zh: `检测到中段画面长时间静止 ${seg.startSec.toFixed(2)}s–${seg.endSec.toFixed(2)}s（持续 ${seg.durationSec.toFixed(2)}s）`,
            en: `Mid-clip frozen picture at ${seg.startSec.toFixed(2)}s–${seg.endSec.toFixed(2)}s (${seg.durationSec.toFixed(2)}s)`,
          },
          metrics: { startSec: seg.startSec, endSec: seg.endSec, durationSec: seg.durationSec },
        });
      }
    }

    if (earliestTailTrimSec !== null) {
      addRemediation({
        id: "fix-trim-tail-freeze",
        action: "trim_tail_freeze",
        title: {
          zh: `一键裁切尾段冻结帧（保留至 ${earliestTailTrimSec.toFixed(2)}s）`,
          en: `Trim tail freeze at ${earliestTailTrimSec.toFixed(2)}s`,
        },
        description: {
          zh: `确定性 FFmpeg 精确裁切掉 ${earliestTailTrimSec.toFixed(2)}s 之后的静止尾帧，保持音画同步且不产生额外 AI 费用。`,
          en: `Deterministically trim the static tail after ${earliestTailTrimSec.toFixed(2)}s with FFmpeg while keeping A/V sync at $0 cost.`,
        },
        autoFixable: true,
        estimatedCostUsd: 0,
        ffmpegPreviewArgs: ["-t", earliestTailTrimSec.toFixed(3), "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"],
        fixParams: { trimEndSec: earliestTailTrimSec },
      });
    }
  }

  // 6. Dead silence, clipping, and loudness drift
  if (probe.hasAudio) {
    const silenceSegs = signals.silence.filter((seg) => seg.durationSec >= th.silenceMinSec);
    if (silenceSegs.length > 0) {
      const remId = "fix-fill-or-trim-silence";
      const totalSilence = round3(silenceSegs.reduce((sum, s) => sum + s.durationSec, 0));
      for (let i = 0; i < silenceSegs.length; i++) {
        const seg = silenceSegs[i];
        const isFail = seg.durationSec >= th.silenceFailSec || (probe.durationSec > 0 && totalSilence / probe.durationSec > 0.35);
        issues.push({
          id: `dead-silence-${i + 1}`,
          code: "dead_silence",
          severity: isFail ? "high" : "medium",
          level: isFail ? "fail" : "warn",
          startSec: seg.startSec,
          endSec: seg.endSec,
          durationSec: seg.durationSec,
          remediationId: remId,
          message: {
            zh: `检测到死寂静音 ${seg.startSec.toFixed(2)}s–${seg.endSec.toFixed(2)}s（持续 ${seg.durationSec.toFixed(2)}s）`,
            en: `Dead silence detected at ${seg.startSec.toFixed(2)}s–${seg.endSec.toFixed(2)}s (${seg.durationSec.toFixed(2)}s)`,
          },
          metrics: { startSec: seg.startSec, endSec: seg.endSec, durationSec: seg.durationSec },
        });
      }
      addRemediation({
        id: remId,
        action: "fill_or_trim_silence",
        title: { zh: "压缩静音段或补配背景音乐", en: "Trim dead air or add soft background music" },
        description: {
          zh: `共检测到 ${silenceSegs.length} 段死寂静音（累计 ${totalSilence.toFixed(2)}s），建议使用文字剪辑去静音或在合成页开启免费 BGM。`,
          en: `Detected ${silenceSegs.length} silent gap(s) (${totalSilence.toFixed(2)}s total). Trim silence in Transcript Edit or enable background music.`,
        },
        autoFixable: false,
        estimatedCostUsd: 0,
        fixParams: { segments: silenceSegs },
      });
    }

    const peakDb = signals.astats.peakLevelDb;
    const flatFactor = signals.astats.flatFactor;
    const truePeak = signals.truePeakDbfs;
    const isClipping =
      (truePeak !== null && truePeak >= th.clippingTruePeakDbfsThreshold) ||
      (peakDb !== null && peakDb >= th.clippingPeakDbThreshold) ||
      (flatFactor !== null && flatFactor >= th.clippingFlatFactorThreshold && peakDb !== null && peakDb > -1.0);

    let needsLoudnormFix = false;

    if (isClipping) {
      needsLoudnormFix = true;
      issues.push({
        id: "audio-clipping",
        code: "audio_clipping",
        severity: "high",
        level: "fail",
        remediationId: "fix-normalize-loudness",
        message: {
          zh: `检测到爆音削波风险：Peak=${peakDb !== null ? `${peakDb.toFixed(2)} dBFS` : "N/A"}，True Peak=${truePeak !== null ? `${truePeak.toFixed(1)} dBFS` : "N/A"}`,
          en: `Audio clipping detected: Peak=${peakDb !== null ? `${peakDb.toFixed(2)} dBFS` : "N/A"}, True Peak=${truePeak !== null ? `${truePeak.toFixed(1)} dBFS` : "N/A"}`,
        },
        metrics: {
          ...(peakDb !== null ? { peakLevelDb: round3(peakDb) } : {}),
          ...(truePeak !== null ? { truePeakDbfs: round3(truePeak) } : {}),
          ...(flatFactor !== null ? { flatFactor: round3(flatFactor) } : {}),
        },
      });
    }

    if (signals.loudnessLufs !== null) {
      if (signals.loudnessLufs < th.loudnessFailBelowLufs) {
        needsLoudnormFix = true;
        issues.push({
          id: "loudness-too-quiet",
          code: "loudness_drift",
          severity: "high",
          level: "fail",
          remediationId: "fix-normalize-loudness",
          message: {
            zh: `综合响度过低（${signals.loudnessLufs.toFixed(1)} LUFS），接近听不见，目标 ${th.loudnessTargetLufs} LUFS`,
            en: `Integrated loudness too quiet (${signals.loudnessLufs.toFixed(1)} LUFS vs target ${th.loudnessTargetLufs} LUFS)`,
          },
          metrics: { loudnessLufs: round1(signals.loudnessLufs), targetLufs: th.loudnessTargetLufs },
        });
      } else if (Math.abs(signals.loudnessLufs - th.loudnessTargetLufs) > th.loudnessWarnDeltaLu) {
        needsLoudnormFix = true;
        issues.push({
          id: "loudness-drift",
          code: "loudness_drift",
          severity: "medium",
          level: "warn",
          remediationId: "fix-normalize-loudness",
          message: {
            zh: `综合响度偏离短视频标准：${signals.loudnessLufs.toFixed(1)} LUFS（建议 ${th.loudnessTargetLufs} ± ${th.loudnessWarnDeltaLu} LUFS）`,
            en: `Loudness drift: ${signals.loudnessLufs.toFixed(1)} LUFS (recommended ${th.loudnessTargetLufs} +/- ${th.loudnessWarnDeltaLu} LUFS)`,
          },
          metrics: { loudnessLufs: round1(signals.loudnessLufs), targetLufs: th.loudnessTargetLufs },
        });
      }
    }

    if (needsLoudnormFix) {
      addRemediation({
        id: "fix-normalize-loudness",
        action: "normalize_loudness",
        title: {
          zh: "一键 EBU R128 响度归一化（-14 LUFS / -1.5 dBTP）",
          en: "Normalize loudness to -14 LUFS / -1.5 dBTP",
        },
        description: {
          zh: "无损直通视频轨，仅对音轨执行 FFmpeg loudnorm 归一化并限制真峰值至 -1.5 dBTP，消除爆音或过轻。",
          en: "Stream-copy video losslessly while applying FFmpeg EBU R128 loudnorm (-14 LUFS, -1.5 dBTP true peak) to eliminate clipping and volume drift.",
        },
        autoFixable: true,
        estimatedCostUsd: 0,
        ffmpegPreviewArgs: ["-c:v", "copy", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart"],
        fixParams: { targetLufs: -14, targetTruePeakDbfs: -1.5 },
      });
    }
  }

  // 7. Platform UI safe-zone & subtitle occlusion
  const safeZoneResult = evaluateSafeZoneConflicts(probe, options);
  issues.push(...safeZoneResult.issues);
  for (const rem of safeZoneResult.remediations) addRemediation(rem);

  // 8. Deterministic score & verdict
  const deductionBySeverity: Record<VideoQcSeverity, number> = {
    critical: 35,
    high: 22,
    medium: 10,
    low: 4,
  };
  let score = 100;
  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;

  for (const issue of issues) {
    score -= deductionBySeverity[issue.severity];
    if (issue.severity === "critical") criticalCount++;
    else if (issue.severity === "high") highCount++;
    else if (issue.severity === "medium") mediumCount++;
    else lowCount++;
  }
  score = Math.max(0, Math.min(100, score));

  const hasFail = issues.some((issue) => issue.level === "fail");
  const hasWarn = issues.some((issue) => issue.level === "warn");
  const verdict: VideoQcVerdict = hasFail ? "FAIL" : hasWarn ? "WARN" : "PASS";

  const summaryZh =
    verdict === "PASS"
      ? `质检通过（${score}/100）：画面、音频、帧率与 ${PLATFORM_DISPLAY_NAMES[platform]} 安全区均无缺陷。`
      : verdict === "WARN"
        ? `质检警告（${score}/100）：发现 ${issues.length} 项待确认问题，建议复核或一键修复后发布。`
        : `质检拦截（${score}/100）：发现 ${issues.length} 项缺陷（高危/阻断 ${criticalCount + highCount} 项），请先修复再发布。`;

  const summaryEn =
    verdict === "PASS"
      ? `QC PASS (${score}/100): visuals, audio, frame rate, and ${PLATFORM_DISPLAY_NAMES[platform]} safe zones are clean.`
      : verdict === "WARN"
        ? `QC WARN (${score}/100): ${issues.length} warning(s) detected; review or apply fixes before publishing.`
        : `QC FAIL (${score}/100): ${issues.length} issue(s) found (${criticalCount + highCount} blocking); fix before publishing.`;

  return {
    schemaVersion: "1.0",
    verdict,
    score,
    platform,
    checkedAt: new Date().toISOString(),
    probe,
    signals,
    safeZones: safeZoneResult.safeZones,
    issues,
    remediations,
    summary: {
      totalIssues: issues.length,
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
      zh: summaryZh,
      en: summaryEn,
    },
  };
}

/** Probe video & audio stream metadata via ffprobe (no shell interpolation). */
export async function probeVideoForQc(videoPath: string, signal?: AbortSignal): Promise<VideoQcProbe> {
  const { stdout } = await execFileAsync(
    ffprobeBin(),
    [
      "-v", "error",
      "-show_entries", "format=duration",
      "-show_entries", "stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,sample_rate,channels",
      "-of", "json",
      videoPath,
    ],
    { maxBuffer: 8 * 1024 * 1024, timeout: 30_000, signal },
  );

  const parsed = JSON.parse(String(stdout)) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      sample_rate?: string;
      channels?: number;
    }>;
  };
  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  const duration = Number(parsed.format?.duration ?? 0);

  return {
    hasVideo: Boolean(video),
    hasAudio: Boolean(audio),
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    fps: video ? parseFrameRateString(video.avg_frame_rate || video.r_frame_rate, 0) : 0,
    durationSec: Number.isFinite(duration) && duration > 0 ? round3(duration) : 0,
    ...(video?.codec_name ? { videoCodec: video.codec_name } : {}),
    ...(audio?.codec_name ? { audioCodec: audio.codec_name } : {}),
    ...(audio?.sample_rate ? { audioSampleRate: Number(audio.sample_rate) || undefined } : {}),
    ...(typeof audio?.channels === "number" ? { audioChannels: audio.channels } : {}),
  };
}

/** Run single-pass deterministic FFmpeg QC signal extraction (blackdetect, freezedetect, silencedetect, astats, ebur128). */
export async function collectVideoQcSignals(
  videoPath: string,
  probe: VideoQcProbe,
  thresholds: VideoQcThresholds = DEFAULT_VIDEO_QC_THRESHOLDS,
  signal?: AbortSignal,
): Promise<VideoQcSignals> {
  const emptyAstats: VideoQcAstats = {
    peakLevelDb: null,
    rmsLevelDb: null,
    maxLevel: null,
    minLevel: null,
    flatFactor: null,
    peakCount: null,
    dynamicRangeDb: null,
  };
  if (!probe.hasVideo && !probe.hasAudio) {
    return {
      black: [],
      freeze: [],
      silence: [],
      astats: emptyAstats,
      loudnessLufs: null,
      truePeakDbfs: null,
      loudnessRangeLu: null,
    };
  }

  const args = ["-hide_banner", "-nostats", "-i", videoPath];
  if (probe.hasVideo) {
    args.push(
      "-vf",
      `blackdetect=d=${thresholds.blackMinSec}:pix_th=${thresholds.blackPixTh},freezedetect=n=${thresholds.freezeNoiseDb}dB:d=${thresholds.freezeMinSec}`,
    );
  }
  if (probe.hasAudio) {
    args.push(
      "-af",
      `silencedetect=n=${thresholds.silenceNoiseDb}dB:d=${thresholds.silenceMinSec},astats=metadata=0:reset=0,ebur128=peak=true`,
    );
  }
  args.push("-f", "null", "-");

  const { stderr } = await execFileAsync(ffmpegBin(), args, {
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120_000,
    signal,
  });
  const text = String(stderr ?? "");
  const ebu = parseEbur128(text);

  return {
    black: probe.hasVideo ? parseBlackDetect(text, probe.durationSec) : [],
    freeze: probe.hasVideo ? parseFreezeDetect(text, probe.durationSec) : [],
    silence: probe.hasAudio ? parseSilenceDetect(text, probe.durationSec) : [],
    astats: probe.hasAudio ? parseAstatsOverall(text) : emptyAstats,
    loudnessLufs: ebu.loudnessLufs,
    truePeakDbfs: ebu.truePeakDbfs,
    loudnessRangeLu: ebu.loudnessRangeLu,
  };
}

/** Run the full deterministic Video QC Gate on a local media file. */
export async function runVideoQc(videoPath: string, options: VideoQcOptions = {}): Promise<VideoQcScorecard> {
  const th: VideoQcThresholds = { ...DEFAULT_VIDEO_QC_THRESHOLDS, ...(options.thresholds ?? {}) };
  const probe = await probeVideoForQc(videoPath, options.signal);
  const signals = await collectVideoQcSignals(videoPath, probe, th, options.signal);
  return evaluateVideoQc(probe, signals, options);
}

/**
 * Execute a deterministic, zero-spend local FFmpeg fix (`trim_tail_freeze` or `normalize_loudness`)
 * to a new output path without mutating the source file, then re-verify with `runVideoQc`.
 */
export async function applyVideoQcFix(input: {
  videoPath: string;
  outputPath: string;
  action: "trim_tail_freeze" | "normalize_loudness";
  trimEndSec?: number;
  qcOptions?: VideoQcOptions;
}): Promise<{ outputPath: string; scorecard: VideoQcScorecard }> {
  await mkdir(dirname(input.outputPath), { recursive: true });
  const args: string[] = ["-nostdin", "-v", "error", "-y", "-i", input.videoPath];

  if (input.action === "trim_tail_freeze") {
    const trimEnd =
      typeof input.trimEndSec === "number" && Number.isFinite(input.trimEndSec) && input.trimEndSec >= 0.5
        ? input.trimEndSec
        : null;
    if (trimEnd === null) {
      throw new Error("trimEndSec 必须 >= 0.5 秒");
    }
    args.push(
      "-t", trimEnd.toFixed(3),
      "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
      "-movflags", "+faststart",
      input.outputPath,
    );
  } else {
    args.push(
      "-c:v", "copy",
      "-af", "loudnorm=I=-14:TP=-1.5:LRA=11",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
      "-movflags", "+faststart",
      input.outputPath,
    );
  }

  try {
    await execFileAsync(ffmpegBin(), args, { maxBuffer: 16 * 1024 * 1024, timeout: 180_000 });
    const scorecard = await runVideoQc(input.outputPath, input.qcOptions);
    return { outputPath: input.outputPath, scorecard };
  } catch (error) {
    await rm(input.outputPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
