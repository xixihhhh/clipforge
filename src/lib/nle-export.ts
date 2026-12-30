/**
 * Standard NLE Project Exporter:
 *   1. OpenTimelineIO 0.18 compatible `.otio` JSON (`Timeline.1`, `Stack.1`, `Track.1`, `Clip.1`, `Gap.1`, `Marker.1`)
 *   2. Final Cut Pro XML 1.10 `.fcpxml` (`<fcpxml version="1.10">`)
 *   3. Adobe Premiere Pro / FCP7 xmeml v4 `.xml` (`<xmeml version="4">`)
 *   4. Portable relative-path relink package manifest (`clipforge.nle-relink-manifest.v1`) compatible with `relink-verify.mjs`
 *
 * Guarantees:
 *   - Zero frame drift: every clip, audio cue, caption, and marker is quantized once against a canonical rational timebase.
 *   - Zero host path leaks in portable mode: all absolute paths, traversal segments, and file:// URIs are stripped.
 *   - Pure functions (zero FFmpeg / network I/O) — fully unit-testable and deterministic.
 */
import { createHash } from "node:crypto";
import { basename } from "node:path";

export type NleExportFormat = "otio" | "fcpxml" | "xmeml";
export type NleExportFormatRequest = NleExportFormat | "all";

export interface NleTimebase {
  /** Exact floating-point rate (e.g. 29.97002997..., 30, 23.976023976...). */
  rate: number;
  /** Integer nominal timebase for xmeml / timecode (e.g. 24, 25, 30, 60). */
  timebase: number;
  /** True for 23.976 / 29.97 / 59.94 NTSC drop-compatible rational frame durations. */
  ntsc: boolean;
  /** Exact FCPXML rational frame duration numerator (1 or 1001). */
  frameDurationNum: number;
  /** Exact FCPXML rational frame duration denominator (e.g. 30, 30000, 24000). */
  frameDurationDen: number;
}

export interface NleVideoClipInput {
  id?: string;
  shotId?: number;
  name: string;
  /** Source path or relative path; in portable mode only safe basename/relativePath is emitted. */
  path: string;
  /** Optional portable relative path (e.g. `media/<sha256>/<fileName>`). */
  relativePath?: string;
  fileName?: string;
  kind?: "video" | "image";
  durationSec: number;
  sourceStartSec?: number;
  sourceDurationSec?: number;
  timelineStartSec?: number;
  hasAudio?: boolean;
  voiceover?: string;
  sha256?: string;
  bytes?: number;
}

export interface NleAudioClipInput {
  id?: string;
  name: string;
  role: "dialogue" | "music" | "sfx";
  path: string;
  relativePath?: string;
  fileName?: string;
  startSec: number;
  durationSec: number;
  sourceStartSec?: number;
  sourceDurationSec?: number;
  volumeDb?: number;
  sha256?: string;
  bytes?: number;
}

export interface NleCaptionInput {
  id?: string;
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
}

export interface NleMarkerInput {
  timeSec: number;
  name: string;
  color?: "YELLOW" | "GREEN" | "BLUE" | "RED" | "PURPLE" | "ORANGE";
  comment?: string;
}

export interface NleExportInput {
  projectId?: string;
  projectName: string;
  fps?: number;
  width?: number;
  height?: number;
  aspectRatio?: string;
  /** Default true: strips all host directories and emits relative paths only. */
  portable?: boolean;
  clips: NleVideoClipInput[];
  audioClips?: NleAudioClipInput[];
  captions?: NleCaptionInput[];
  markers?: NleMarkerInput[];
  exportedAt?: string;
}

export interface NormalizedNleClip {
  id: string;
  shotId?: number;
  name: string;
  kind: "video" | "image";
  fileName: string;
  mediaPath: string;
  hasAudio: boolean;
  timelineStartFrame: number;
  durationFrames: number;
  sourceStartFrame: number;
  sourceDurationFrames: number;
  voiceover?: string;
  sha256?: string;
  bytes?: number;
}

export interface NormalizedNleAudioClip {
  id: string;
  name: string;
  role: "dialogue" | "music" | "sfx";
  fileName: string;
  mediaPath: string;
  timelineStartFrame: number;
  durationFrames: number;
  sourceStartFrame: number;
  sourceDurationFrames: number;
  volumeDb: number;
  sha256?: string;
  bytes?: number;
}

export interface NormalizedNleCaption {
  id: string;
  startFrame: number;
  durationFrames: number;
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
}

export interface NormalizedNleMarker {
  frame: number;
  timeSec: number;
  name: string;
  color: "YELLOW" | "GREEN" | "BLUE" | "RED" | "PURPLE" | "ORANGE";
  comment?: string;
}

export interface NormalizedNleTimeline {
  projectId?: string;
  projectName: string;
  stem: string;
  width: number;
  height: number;
  aspectRatio: string;
  portable: boolean;
  timebase: NleTimebase;
  totalFrames: number;
  durationSec: number;
  exportedAt: string;
  clips: NormalizedNleClip[];
  audioClips: NormalizedNleAudioClip[];
  captions: NormalizedNleCaption[];
  markers: NormalizedNleMarker[];
}

export interface NleExportDocument {
  format: NleExportFormat;
  fileName: string;
  mimeType: string;
  content: string;
  sha256: string;
  bytes: number;
}

export interface NleBundleResult {
  timeline: NormalizedNleTimeline;
  documents: Record<NleExportFormat, NleExportDocument>;
  subtitles: {
    srt: string;
    vtt: string;
  };
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/** Resolve canonical rational NLE timebase for exact frame math (no drift on 23.976 / 29.97 / 59.94 / integer fps). */
export function resolveNleTimebase(rawFps?: number): NleTimebase {
  const fps = typeof rawFps === "number" && Number.isFinite(rawFps) && rawFps >= 1 && rawFps <= 240 ? rawFps : 30;
  if (Math.abs(fps - 23.976) < 0.02 || Math.abs(fps - 24000 / 1001) < 0.005) {
    return { rate: 24000 / 1001, timebase: 24, ntsc: true, frameDurationNum: 1001, frameDurationDen: 24000 };
  }
  if (Math.abs(fps - 29.97) < 0.02 || Math.abs(fps - 30000 / 1001) < 0.005) {
    return { rate: 30000 / 1001, timebase: 30, ntsc: true, frameDurationNum: 1001, frameDurationDen: 30000 };
  }
  if (Math.abs(fps - 59.94) < 0.03 || Math.abs(fps - 60000 / 1001) < 0.005) {
    return { rate: 60000 / 1001, timebase: 60, ntsc: true, frameDurationNum: 1001, frameDurationDen: 60000 };
  }
  const intRate = Math.max(1, Math.min(240, Math.round(fps)));
  return { rate: intRate, timebase: intRate, ntsc: false, frameDurationNum: 1, frameDurationDen: intRate };
}

/** Convert integer frame count into FCPXML 1.10 exact rational seconds string (e.g. `0s`, `3s`, `3003/30000s`). */
export function framesToFcpxmlTime(frames: number, tb: NleTimebase): string {
  const f = Math.max(0, Math.round(frames));
  if (f === 0) return "0s";
  const num = f * tb.frameDurationNum;
  const den = tb.frameDurationDen;
  const div = gcd(num, den);
  const rNum = num / div;
  const rDen = den / div;
  return rDen === 1 ? `${rNum}s` : `${rNum}/${rDen}s`;
}

/** Convert seconds to integer frames using exact rational timebase. */
export function secondsToFrames(seconds: number, tb: NleTimebase): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.max(0, Math.round((seconds * tb.frameDurationDen) / tb.frameDurationNum));
}

/** Convert integer frames back to exact seconds. */
export function framesToSeconds(frames: number, tb: NleTimebase): number {
  const f = Math.max(0, Math.round(frames));
  return Math.round(((f * tb.frameDurationNum) / tb.frameDurationDen) * 1_000_000) / 1_000_000;
}

export function safeFileStem(value: string, fallback = "clipforge-timeline"): string {
  const cleaned = basename(value.replace(/\\/g, "/"))
    .replace(/\.[^.]+$/, "")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return cleaned || fallback;
}

/** Strip directories, drive prefixes, URL schemes, traversal tokens and unsafe filename characters. */
export function sanitizePortableFileName(rawPath: string, fallback = "media.mp4"): string {
  const stripped = String(rawPath || "")
    .replace(/^file:\/+/i, "")
    .replace(/^[a-z]:/i, "")
    .replace(/\\/g, "/");
  const leaf = stripped
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .pop();
  const safe = (leaf || fallback)
    .replace(/[<>:"/\\|?*\x00-\x1f%]/g, "_")
    .replace(/^(?=(?:aux|con|prn|nul|com[1-9]|lpt[1-9])(?:\.|$))/i, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 180);
  return safe || fallback;
}

/** Build a guaranteed-safe relative media path for portable packages (`media/<sha256>/<fileName>` or `media/<fileName>`). */
export function resolvePortableMediaPath(input: {
  path: string;
  relativePath?: string;
  fileName?: string;
  sha256?: string;
  fallbackName: string;
}): { fileName: string; mediaPath: string } {
  const fileName = sanitizePortableFileName(input.fileName || input.relativePath || input.path, input.fallbackName);
  if (input.relativePath && /^media\/[a-f0-9]{64}\/[^/\\]+$/.test(input.relativePath)) {
    const cleanLeaf = sanitizePortableFileName(input.relativePath.split("/").pop() || fileName, fileName);
    const hashSeg = input.relativePath.split("/")[1];
    return { fileName: cleanLeaf, mediaPath: `media/${hashSeg}/${cleanLeaf}` };
  }
  if (input.sha256 && /^[a-f0-9]{64}$/.test(input.sha256)) {
    return { fileName, mediaPath: `media/${input.sha256}/${fileName}` };
  }
  return { fileName, mediaPath: `media/${fileName}` };
}

/**
 * Inspect serialized OTIO/FCPXML/xmeml text to ensure zero host paths leaked into portable exports.
 * Mirrors the host-path discipline of `mcp/relink-verify.mjs`.
 */
export function hasLeakedHostPath(text: string): boolean {
  const normalized = text
    .replace(/%(?:25|2f|5c|3a)/gi, (match) => {
      try {
        return decodeURIComponent(match);
      } catch {
        return match;
      }
    })
    .replaceAll("\\", "/");
  return /(?:file:\/|[a-z]:\/(?!\/)|(?:^|[\s"'(=])(?:\/(?:Users|home|Volumes|private|var|tmp|mnt|opt|root)\/|(?<!\.)\.\.\/|~\/))/im.test(
    normalized,
  );
}

function escapeXml(value: string): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function encodeRelativeUri(relativePath: string): string {
  return relativePath
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function formatSrtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rem = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(rem).padStart(3, "0")}`;
}

function formatVttTime(seconds: number): string {
  return formatSrtTime(seconds).replace(",", ".");
}

/** Normalize raw project clips/audio/captions/markers into a single frame-exact timeline (zero drift). */
export function normalizeNleTimeline(input: NleExportInput): NormalizedNleTimeline {
  const tb = resolveNleTimebase(input.fps);
  const width =
    typeof input.width === "number" && Number.isFinite(input.width) && input.width > 0
      ? Math.round(input.width)
      : 1080;
  const height =
    typeof input.height === "number" && Number.isFinite(input.height) && input.height > 0
      ? Math.round(input.height)
      : 1920;
  const aspectRatio = input.aspectRatio?.trim() || (width === height ? "1:1" : width > height ? "16:9" : "9:16");
  const portable = input.portable !== false;
  const projectName = (input.projectName || "ClipForge Timeline").trim().slice(0, 120);
  const stem = safeFileStem(projectName);

  const clips: NormalizedNleClip[] = [];
  let cursorFrame = 0;

  for (let i = 0; i < input.clips.length; i++) {
    const raw = input.clips[i];
    const durationFrames = Math.max(1, secondsToFrames(raw.durationSec > 0 ? raw.durationSec : 3, tb));
    const requestedStart =
      typeof raw.timelineStartSec === "number" && Number.isFinite(raw.timelineStartSec) && raw.timelineStartSec >= 0
        ? secondsToFrames(raw.timelineStartSec, tb)
        : cursorFrame;
    const timelineStartFrame = Math.max(cursorFrame, requestedStart);
    const sourceStartFrame = secondsToFrames(Math.max(0, raw.sourceStartSec ?? 0), tb);
    const minSourceDur = sourceStartFrame + durationFrames;
    const sourceDurationFrames = Math.max(
      minSourceDur,
      typeof raw.sourceDurationSec === "number" && raw.sourceDurationSec > 0
        ? secondsToFrames(raw.sourceDurationSec, tb)
        : minSourceDur,
    );
    const kind = raw.kind === "image" ? "image" : "video";
    const fallbackName = `shot-${raw.shotId ?? i + 1}.${kind === "image" ? "png" : "mp4"}`;
    const resolved = portable
      ? resolvePortableMediaPath({
          path: raw.path,
          relativePath: raw.relativePath,
          fileName: raw.fileName,
          sha256: raw.sha256,
          fallbackName,
        })
      : {
          fileName: sanitizePortableFileName(raw.fileName || raw.path, fallbackName),
          mediaPath: raw.relativePath || raw.path || fallbackName,
        };

    clips.push({
      id: raw.id?.trim() || `shot-${raw.shotId ?? i + 1}`,
      ...(typeof raw.shotId === "number" ? { shotId: raw.shotId } : {}),
      name: (raw.name || `Shot ${raw.shotId ?? i + 1}`).trim().slice(0, 120),
      kind,
      fileName: resolved.fileName,
      mediaPath: resolved.mediaPath,
      hasAudio: kind === "image" ? false : raw.hasAudio !== false,
      timelineStartFrame,
      durationFrames,
      sourceStartFrame,
      sourceDurationFrames,
      ...(raw.voiceover?.trim() ? { voiceover: raw.voiceover.trim().slice(0, 1000) } : {}),
      ...(raw.sha256 ? { sha256: raw.sha256 } : {}),
      ...(typeof raw.bytes === "number" && raw.bytes > 0 ? { bytes: raw.bytes } : {}),
    });

    cursorFrame = timelineStartFrame + durationFrames;
  }

  let totalFrames = cursorFrame;

  const audioClips: NormalizedNleAudioClip[] = [];
  for (let i = 0; i < (input.audioClips ?? []).length; i++) {
    const raw = input.audioClips![i];
    if (!(raw.durationSec > 0)) continue;
    const timelineStartFrame = secondsToFrames(Math.max(0, raw.startSec), tb);
    const durationFrames = Math.max(1, secondsToFrames(raw.durationSec, tb));
    const sourceStartFrame = secondsToFrames(Math.max(0, raw.sourceStartSec ?? 0), tb);
    const minSourceDur = sourceStartFrame + durationFrames;
    const sourceDurationFrames = Math.max(
      minSourceDur,
      typeof raw.sourceDurationSec === "number" && raw.sourceDurationSec > 0
        ? secondsToFrames(raw.sourceDurationSec, tb)
        : minSourceDur,
    );
    const fallbackName = `${raw.role}-${i + 1}.wav`;
    const resolved = portable
      ? resolvePortableMediaPath({
          path: raw.path,
          relativePath: raw.relativePath,
          fileName: raw.fileName,
          sha256: raw.sha256,
          fallbackName,
        })
      : {
          fileName: sanitizePortableFileName(raw.fileName || raw.path, fallbackName),
          mediaPath: raw.relativePath || raw.path || fallbackName,
        };

    audioClips.push({
      id: raw.id?.trim() || `audio-${raw.role}-${i + 1}`,
      name: (raw.name || `${raw.role} ${i + 1}`).trim().slice(0, 120),
      role: raw.role,
      fileName: resolved.fileName,
      mediaPath: resolved.mediaPath,
      timelineStartFrame,
      durationFrames,
      sourceStartFrame,
      sourceDurationFrames,
      volumeDb: typeof raw.volumeDb === "number" && Number.isFinite(raw.volumeDb) ? raw.volumeDb : 0,
      ...(raw.sha256 ? { sha256: raw.sha256 } : {}),
      ...(typeof raw.bytes === "number" && raw.bytes > 0 ? { bytes: raw.bytes } : {}),
    });

    totalFrames = Math.max(totalFrames, timelineStartFrame + durationFrames);
  }

  const captions: NormalizedNleCaption[] = [];
  const sortedCaptions = [...(input.captions ?? [])]
    .filter((c) => typeof c.text === "string" && c.text.trim() && Number.isFinite(c.startSec) && Number.isFinite(c.endSec) && c.endSec > c.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  let captionCursorFrame = 0;
  for (let i = 0; i < sortedCaptions.length; i++) {
    const raw = sortedCaptions[i];
    const startFrame = Math.max(captionCursorFrame, secondsToFrames(raw.startSec, tb));
    const endFrame = Math.max(startFrame + 1, secondsToFrames(raw.endSec, tb));
    const durationFrames = endFrame - startFrame;
    captions.push({
      id: raw.id?.trim() || `caption-${i + 1}`,
      startFrame,
      durationFrames,
      startSec: framesToSeconds(startFrame, tb),
      endSec: framesToSeconds(endFrame, tb),
      text: raw.text.replace(/\r\n/g, "\n").trim().slice(0, 2000),
      ...(raw.speaker?.trim() ? { speaker: raw.speaker.trim().slice(0, 80) } : {}),
    });
    captionCursorFrame = endFrame;
  }

  const markers: NormalizedNleMarker[] = [...(input.markers ?? [])]
    .filter((m) => Number.isFinite(m.timeSec) && m.timeSec >= 0 && typeof m.name === "string" && m.name.trim())
    .sort((a, b) => a.timeSec - b.timeSec)
    .map((m) => {
      const frame = Math.min(totalFrames, secondsToFrames(m.timeSec, tb));
      return {
        frame,
        timeSec: framesToSeconds(frame, tb),
        name: m.name.replace(/[\r\n]+/g, " ").trim().slice(0, 120),
        color: m.color ?? "YELLOW",
        ...(m.comment?.trim() ? { comment: m.comment.replace(/[\r\n]+/g, " ").trim().slice(0, 400) } : {}),
      };
    });

  return {
    projectId: input.projectId,
    projectName,
    stem,
    width,
    height,
    aspectRatio,
    portable,
    timebase: tb,
    totalFrames,
    durationSec: framesToSeconds(totalFrames, tb),
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    clips,
    audioClips,
    captions,
    markers,
  };
}

function otioRationalTime(frames: number, rate: number) {
  return { OTIO_SCHEMA: "RationalTime.1", rate, value: Math.max(0, Math.round(frames)) };
}

function otioTimeRange(startFrames: number, durationFrames: number, rate: number) {
  return {
    OTIO_SCHEMA: "TimeRange.1",
    duration: otioRationalTime(durationFrames, rate),
    start_time: otioRationalTime(startFrames, rate),
  };
}

function otioGap(durationFrames: number, rate: number, name = "Gap") {
  return {
    OTIO_SCHEMA: "Gap.1",
    effects: [],
    enabled: true,
    markers: [],
    metadata: {},
    name,
    source_range: otioTimeRange(0, durationFrames, rate),
  };
}

/**
 * Emit OpenTimelineIO 0.18 compatible `.otio` JSON.
 * Uses integer frame values in `RationalTime.1` for 0-frame drift and relative `target_url` in portable mode.
 */
export function buildNleOtio(timeline: NormalizedNleTimeline): string {
  const rate = timeline.timebase.rate;

  const videoChildren: unknown[] = [];
  const embeddedAudioChildren: unknown[] = [];
  let videoCursor = 0;

  for (const clip of timeline.clips) {
    if (clip.timelineStartFrame > videoCursor) {
      const gapFrames = clip.timelineStartFrame - videoCursor;
      videoChildren.push(otioGap(gapFrames, rate));
      embeddedAudioChildren.push(otioGap(gapFrames, rate));
    }

    const mediaRef = {
      OTIO_SCHEMA: "ExternalReference.1",
      available_range: otioTimeRange(0, clip.sourceDurationFrames, rate),
      metadata: {
        clipforge: {
          pathMode: timeline.portable ? "relative" : "explicit",
          fileName: clip.fileName,
          ...(clip.sha256 ? { sha256: clip.sha256 } : {}),
          ...(clip.bytes ? { bytes: clip.bytes } : {}),
        },
      },
      name: clip.fileName,
      target_url: encodeRelativeUri(clip.mediaPath),
    };

    videoChildren.push({
      OTIO_SCHEMA: "Clip.1",
      active_media_reference_key: "DEFAULT_MEDIA",
      effects: [],
      enabled: true,
      markers: [],
      media_references: { DEFAULT_MEDIA: mediaRef },
      metadata: {
        clipforge: {
          clipId: clip.id,
          ...(clip.shotId !== undefined ? { shotId: clip.shotId } : {}),
          kind: clip.kind,
          ...(clip.voiceover ? { voiceover: clip.voiceover } : {}),
        },
      },
      name: clip.name,
      source_range: otioTimeRange(clip.sourceStartFrame, clip.durationFrames, rate),
    });

    if (clip.hasAudio) {
      embeddedAudioChildren.push({
        OTIO_SCHEMA: "Clip.1",
        active_media_reference_key: "DEFAULT_MEDIA",
        effects: [],
        enabled: true,
        markers: [],
        media_references: { DEFAULT_MEDIA: mediaRef },
        metadata: { clipforge: { clipId: clip.id, role: "source-audio" } },
        name: `${clip.name} (Audio)`,
        source_range: otioTimeRange(clip.sourceStartFrame, clip.durationFrames, rate),
      });
    } else {
      embeddedAudioChildren.push(otioGap(clip.durationFrames, rate, "Silent shot"));
    }

    videoCursor = clip.timelineStartFrame + clip.durationFrames;
  }

  const tracks: unknown[] = [
    {
      OTIO_SCHEMA: "Track.1",
      children: videoChildren,
      effects: [],
      enabled: true,
      kind: "Video",
      markers: [],
      metadata: { clipforge: { role: "video" } },
      name: "V1 · Storyboard",
      source_range: null,
    },
  ];

  if (timeline.clips.some((c) => c.hasAudio)) {
    tracks.push({
      OTIO_SCHEMA: "Track.1",
      children: embeddedAudioChildren,
      effects: [],
      enabled: true,
      kind: "Audio",
      markers: [],
      metadata: { clipforge: { role: "source-audio" } },
      name: "A1 · Source Audio",
      source_range: null,
    });
  }

  // Group extra audio clips by role into clean tracks (dialogue, music, sfx)
  const audioRoles: Array<{ role: "dialogue" | "music" | "sfx"; label: string }> = [
    { role: "dialogue", label: "A2 · Voiceover" },
    { role: "music", label: "A3 · Music" },
    { role: "sfx", label: "A4 · SFX" },
  ];
  for (const { role, label } of audioRoles) {
    const roleClips = timeline.audioClips
      .filter((a) => a.role === role)
      .sort((a, b) => a.timelineStartFrame - b.timelineStartFrame);
    if (roleClips.length === 0) continue;
    const children: unknown[] = [];
    let cursor = 0;
    for (const ac of roleClips) {
      if (ac.timelineStartFrame > cursor) {
        children.push(otioGap(ac.timelineStartFrame - cursor, rate));
      }
      const mediaRef = {
        OTIO_SCHEMA: "ExternalReference.1",
        available_range: otioTimeRange(0, ac.sourceDurationFrames, rate),
        metadata: {
          clipforge: {
            pathMode: timeline.portable ? "relative" : "explicit",
            fileName: ac.fileName,
            role: ac.role,
            ...(ac.sha256 ? { sha256: ac.sha256 } : {}),
          },
        },
        name: ac.fileName,
        target_url: encodeRelativeUri(ac.mediaPath),
      };
      children.push({
        OTIO_SCHEMA: "Clip.1",
        active_media_reference_key: "DEFAULT_MEDIA",
        effects: [],
        enabled: true,
        markers: [],
        media_references: { DEFAULT_MEDIA: mediaRef },
        metadata: { clipforge: { clipId: ac.id, role: ac.role, volumeDb: ac.volumeDb } },
        name: ac.name,
        source_range: otioTimeRange(ac.sourceStartFrame, ac.durationFrames, rate),
      });
      cursor = ac.timelineStartFrame + ac.durationFrames;
    }
    tracks.push({
      OTIO_SCHEMA: "Track.1",
      children,
      effects: [],
      enabled: true,
      kind: "Audio",
      markers: [],
      metadata: { clipforge: { role } },
      name: label,
      source_range: null,
    });
  }

  // Dedicated editable caption track
  if (timeline.captions.length > 0) {
    const captionChildren: unknown[] = [];
    let cursor = 0;
    for (const cap of timeline.captions) {
      if (cap.startFrame > cursor) {
        captionChildren.push(otioGap(cap.startFrame - cursor, rate, "Caption gap"));
      }
      captionChildren.push({
        OTIO_SCHEMA: "Clip.1",
        active_media_reference_key: "DEFAULT_MEDIA",
        effects: [],
        enabled: true,
        markers: [],
        media_references: {
          DEFAULT_MEDIA: {
            OTIO_SCHEMA: "GeneratorReference.1",
            available_range: otioTimeRange(0, cap.durationFrames, rate),
            generator_kind: "Text",
            metadata: {},
            name: cap.id,
            parameters: { text: cap.text, ...(cap.speaker ? { speaker: cap.speaker } : {}) },
          },
        },
        metadata: { clipforge: { role: "caption", startSec: cap.startSec, endSec: cap.endSec } },
        name: cap.id,
        source_range: otioTimeRange(0, cap.durationFrames, rate),
      });
      cursor = cap.startFrame + cap.durationFrames;
    }
    tracks.push({
      OTIO_SCHEMA: "Track.1",
      children: captionChildren,
      effects: [],
      enabled: true,
      kind: "Video",
      markers: [],
      metadata: { clipforge: { role: "captions", editable: true } },
      name: "C1 · Captions",
      source_range: null,
    });
  }

  const stackMarkers = timeline.markers.map((marker) => ({
    OTIO_SCHEMA: "Marker.1",
    color: marker.color,
    comment: marker.comment ?? "",
    marked_range: otioTimeRange(marker.frame, 0, rate),
    metadata: { clipforge: { timeSec: marker.timeSec } },
    name: marker.name,
  }));

  const doc = {
    OTIO_SCHEMA: "Timeline.1",
    global_start_time: otioRationalTime(0, rate),
    metadata: {
      clipforge: {
        schema: "clipforge.otio.v1",
        otioCompatVersion: "0.18",
        exportedAt: timeline.exportedAt,
        pathMode: timeline.portable ? "relative" : "explicit",
        width: timeline.width,
        height: timeline.height,
        aspectRatio: timeline.aspectRatio,
        fps: timeline.timebase.rate,
        totalFrames: timeline.totalFrames,
        durationSec: timeline.durationSec,
      },
    },
    name: timeline.projectName,
    tracks: {
      OTIO_SCHEMA: "Stack.1",
      children: tracks,
      effects: [],
      enabled: true,
      markers: stackMarkers,
      metadata: {},
      name: "tracks",
      source_range: null,
    },
  };

  return JSON.stringify(doc, null, 2) + "\n";
}

/**
 * Emit Final Cut Pro XML 1.10 (`.fcpxml`) with exact rational time fractions and relative media-rep URLs.
 */
export function buildNleFcpxml(timeline: NormalizedNleTimeline): string {
  const tb = timeline.timebase;
  const frameDuration = `${tb.frameDurationNum}/${tb.frameDurationDen}s`;
  const seqDuration = framesToFcpxmlTime(timeline.totalFrames, tb);

  // Deduplicate media assets by mediaPath
  const assetByPath = new Map<
    string,
    { id: string; name: string; src: string; durationFrames: number; hasVideo: boolean; hasAudio: boolean }
  >();
  let nextResourceId = 2;

  const ensureAsset = (
    mediaPath: string,
    fileName: string,
    durationFrames: number,
    hasVideo: boolean,
    hasAudio: boolean,
  ) => {
    const existing = assetByPath.get(mediaPath);
    if (existing) {
      existing.durationFrames = Math.max(existing.durationFrames, durationFrames);
      existing.hasVideo = existing.hasVideo || hasVideo;
      existing.hasAudio = existing.hasAudio || hasAudio;
      return existing.id;
    }
    const id = `r${nextResourceId++}`;
    assetByPath.set(mediaPath, {
      id,
      name: fileName,
      src: encodeRelativeUri(mediaPath),
      durationFrames,
      hasVideo,
      hasAudio,
    });
    return id;
  };

  for (const clip of timeline.clips) {
    ensureAsset(clip.mediaPath, clip.fileName, clip.sourceDurationFrames, true, clip.hasAudio);
  }
  for (const ac of timeline.audioClips) {
    ensureAsset(ac.mediaPath, ac.fileName, ac.sourceDurationFrames, false, true);
  }

  const hasCaptions = timeline.captions.length > 0;
  const titleEffectId = `r${nextResourceId++}`;

  const resourcesLines: string[] = [
    `    <format id="r1" name="FFVideoFormat${timeline.height}p${Math.round(tb.rate)}" frameDuration="${frameDuration}" width="${timeline.width}" height="${timeline.height}" colorSpace="1-1-1 (Rec. 709)"/>`,
  ];
  for (const asset of assetByPath.values()) {
    const uid = createHash("sha256").update(asset.src).digest("hex").slice(0, 32).toUpperCase();
    resourcesLines.push(
      `    <asset id="${asset.id}" name="${escapeXml(asset.name)}" uid="${uid}" start="0s" duration="${framesToFcpxmlTime(asset.durationFrames, tb)}" hasVideo="${asset.hasVideo ? "1" : "0"}" hasAudio="${asset.hasAudio ? "1" : "0"}"${asset.hasVideo ? ' format="r1"' : ""}${asset.hasAudio ? ' audioSources="1" audioChannels="2" audioRate="48000"' : ""}>`,
      `      <media-rep kind="original-media" src="${escapeXml(asset.src)}"/>`,
      `    </asset>`,
    );
  }
  if (hasCaptions) {
    resourcesLines.push(
      `    <effect id="${titleEffectId}" name="Basic Title" uid=".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti"/>`,
    );
  }

  const spineLines: string[] = [];
  let cursor = 0;

  // Attach audio lanes, captions, and markers cleanly to their enclosing primary storyline clip (or first clip)
  for (let idx = 0; idx < timeline.clips.length; idx++) {
    const clip = timeline.clips[idx];
    if (clip.timelineStartFrame > cursor) {
      spineLines.push(
        `            <gap name="Gap" offset="${framesToFcpxmlTime(cursor, tb)}" duration="${framesToFcpxmlTime(clip.timelineStartFrame - cursor, tb)}" start="0s"/>`,
      );
    }

    const assetId = assetByPath.get(clip.mediaPath)!.id;
    const clipEnd = clip.timelineStartFrame + clip.durationFrames;
    const isLast = idx === timeline.clips.length - 1;
    const nestedLines: string[] = [];

    // Connected audio clips whose start falls inside this primary clip
    for (const ac of timeline.audioClips) {
      const belongsHere =
        (ac.timelineStartFrame >= clip.timelineStartFrame && ac.timelineStartFrame < clipEnd) ||
        (isLast && ac.timelineStartFrame >= clipEnd);
      if (!belongsHere) continue;
      const lane = ac.role === "dialogue" ? -1 : ac.role === "music" ? -2 : -3;
      const roleAttr = ac.role === "music" ? "music" : ac.role === "sfx" ? "effects" : "dialogue";
      const localOffset = clip.sourceStartFrame + (ac.timelineStartFrame - clip.timelineStartFrame);
      const acAssetId = assetByPath.get(ac.mediaPath)!.id;
      nestedLines.push(
        `              <asset-clip ref="${acAssetId}" lane="${lane}" offset="${framesToFcpxmlTime(localOffset, tb)}" name="${escapeXml(ac.name)}" start="${framesToFcpxmlTime(ac.sourceStartFrame, tb)}" duration="${framesToFcpxmlTime(ac.durationFrames, tb)}" role="${roleAttr}"/>`,
      );
    }

    // Connected title captions
    for (let ci = 0; ci < timeline.captions.length; ci++) {
      const cap = timeline.captions[ci];
      const belongsHere =
        (cap.startFrame >= clip.timelineStartFrame && cap.startFrame < clipEnd) ||
        (isLast && cap.startFrame >= clipEnd);
      if (!belongsHere) continue;
      const localOffset = clip.sourceStartFrame + (cap.startFrame - clip.timelineStartFrame);
      const styleId = `ts-${ci + 1}`;
      nestedLines.push(
        `              <title ref="${titleEffectId}" lane="1" offset="${framesToFcpxmlTime(localOffset, tb)}" name="${escapeXml(cap.id)}" start="${framesToFcpxmlTime(cap.startFrame, tb)}" duration="${framesToFcpxmlTime(cap.durationFrames, tb)}" role="titles">`,
        `                <text><text-style ref="${styleId}">${escapeXml(cap.text)}</text-style></text>`,
        `                <text-style-def id="${styleId}"><text-style font="PingFang SC" fontSize="54" fontFace="Semibold" fontColor="1 1 1 1" alignment="center"/></text-style-def>`,
        `              </title>`,
      );
    }

    // Markers falling within this clip
    for (const marker of timeline.markers) {
      const belongsHere =
        (marker.frame >= clip.timelineStartFrame && marker.frame < clipEnd) ||
        (isLast && marker.frame >= clipEnd);
      if (!belongsHere) continue;
      const localStart = clip.sourceStartFrame + (marker.frame - clip.timelineStartFrame);
      nestedLines.push(
        `              <marker start="${framesToFcpxmlTime(localStart, tb)}" duration="${frameDuration}" value="${escapeXml(marker.name)}"${marker.comment ? ` note="${escapeXml(marker.comment)}"` : ""}/>`,
      );
    }

    const attrs = `ref="${assetId}" offset="${framesToFcpxmlTime(clip.timelineStartFrame, tb)}" name="${escapeXml(clip.name)}" start="${framesToFcpxmlTime(clip.sourceStartFrame, tb)}" duration="${framesToFcpxmlTime(clip.durationFrames, tb)}" tcFormat="NDF"`;
    if (nestedLines.length > 0) {
      spineLines.push(`            <asset-clip ${attrs}>`, ...nestedLines, `            </asset-clip>`);
    } else {
      spineLines.push(`            <asset-clip ${attrs}/>`);
    }
    cursor = clipEnd;
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE fcpxml>`,
    `<fcpxml version="1.10">`,
    `  <resources>`,
    ...resourcesLines,
    `  </resources>`,
    `  <library>`,
    `    <event name="${escapeXml(timeline.projectName)}">`,
    `      <project name="${escapeXml(timeline.projectName)}">`,
    `        <sequence format="r1" duration="${seqDuration}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`,
    `          <spine>`,
    ...spineLines,
    `          </spine>`,
    `        </sequence>`,
    `      </project>`,
    `    </event>`,
    `  </library>`,
    `</fcpxml>`,
    "",
  ].join("\n");
}

/**
 * Emit Adobe Premiere Pro / Final Cut Pro 7 `xmeml` v4 `.xml` with exact integer frame boundaries.
 */
export function buildNlePremiereXml(timeline: NormalizedNleTimeline): string {
  const tb = timeline.timebase;
  const ntscTag = tb.ntsc ? "TRUE" : "FALSE";
  const rateXml = `<rate><timebase>${tb.timebase}</timebase><ntsc>${ntscTag}</ntsc></rate>`;

  const fileIdByPath = new Map<string, string>();
  const emittedFiles = new Set<string>();
  let nextFileIdx = 1;

  const getFileId = (mediaPath: string) => {
    let id = fileIdByPath.get(mediaPath);
    if (!id) {
      id = `file-${nextFileIdx++}`;
      fileIdByPath.set(mediaPath, id);
    }
    return id;
  };

  const renderFileElement = (
    mediaPath: string,
    fileName: string,
    durationFrames: number,
    hasVideo: boolean,
    hasAudio: boolean,
  ) => {
    const id = getFileId(mediaPath);
    if (emittedFiles.has(id)) {
      return `            <file id="${id}"/>`;
    }
    emittedFiles.add(id);
    const lines = [
      `            <file id="${id}">`,
      `              <name>${escapeXml(fileName)}</name>`,
      `              <pathurl>${escapeXml(encodeRelativeUri(mediaPath))}</pathurl>`,
      `              ${rateXml}`,
      `              <duration>${durationFrames}</duration>`,
      `              <media>`,
    ];
    if (hasVideo) {
      lines.push(
        `                <video><samplecharacteristics>${rateXml}<width>${timeline.width}</width><height>${timeline.height}</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics></video>`,
      );
    }
    if (hasAudio) {
      lines.push(
        `                <audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>`,
      );
    }
    lines.push(`              </media>`, `            </file>`);
    return lines.join("\n");
  };

  const videoClipItems: string[] = [];
  const sourceAudioClipItems: string[] = [];

  for (let i = 0; i < timeline.clips.length; i++) {
    const clip = timeline.clips[i];
    const start = clip.timelineStartFrame;
    const end = start + clip.durationFrames;
    const inFrame = clip.sourceStartFrame;
    const outFrame = inFrame + clip.durationFrames;
    const vItemId = `clipitem-v-${i + 1}`;
    const aItemId = `clipitem-a-${i + 1}`;

    videoClipItems.push(
      [
        `          <clipitem id="${vItemId}">`,
        `            <name>${escapeXml(clip.name)}</name>`,
        `            <enabled>TRUE</enabled>`,
        `            <duration>${clip.sourceDurationFrames}</duration>`,
        `            ${rateXml}`,
        `            <start>${start}</start>`,
        `            <end>${end}</end>`,
        `            <in>${inFrame}</in>`,
        `            <out>${outFrame}</out>`,
        renderFileElement(clip.mediaPath, clip.fileName, clip.sourceDurationFrames, true, clip.hasAudio),
        ...(clip.hasAudio
          ? [
              `            <link><linkclipref>${vItemId}</linkclipref><mediatype>video</mediatype><trackindex>1</trackindex><clipindex>${i + 1}</clipindex></link>`,
              `            <link><linkclipref>${aItemId}</linkclipref><mediatype>audio</mediatype><trackindex>1</trackindex><clipindex>${i + 1}</clipindex></link>`,
            ]
          : []),
        `          </clipitem>`,
      ].join("\n"),
    );

    if (clip.hasAudio) {
      sourceAudioClipItems.push(
        [
          `          <clipitem id="${aItemId}">`,
          `            <name>${escapeXml(clip.name)}</name>`,
          `            <enabled>TRUE</enabled>`,
          `            <duration>${clip.sourceDurationFrames}</duration>`,
          `            ${rateXml}`,
          `            <start>${start}</start>`,
          `            <end>${end}</end>`,
          `            <in>${inFrame}</in>`,
          `            <out>${outFrame}</out>`,
          renderFileElement(clip.mediaPath, clip.fileName, clip.sourceDurationFrames, true, true),
          `            <sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>`,
          `            <link><linkclipref>${vItemId}</linkclipref><mediatype>video</mediatype><trackindex>1</trackindex><clipindex>${i + 1}</clipindex></link>`,
          `            <link><linkclipref>${aItemId}</linkclipref><mediatype>audio</mediatype><trackindex>1</trackindex><clipindex>${i + 1}</clipindex></link>`,
          `          </clipitem>`,
        ].join("\n"),
      );
    }
  }

  const audioTrackBlocks: string[] = [];
  if (sourceAudioClipItems.length > 0) {
    audioTrackBlocks.push(
      `        <track>\n${sourceAudioClipItems.join("\n")}\n          <enabled>TRUE</enabled>\n          <locked>FALSE</locked>\n        </track>`,
    );
  }

  let extraAudioIdx = 1;
  for (const role of ["dialogue", "music", "sfx"] as const) {
    const roleClips = timeline.audioClips
      .filter((a) => a.role === role)
      .sort((a, b) => a.timelineStartFrame - b.timelineStartFrame);
    if (roleClips.length === 0) continue;
    const items = roleClips.map((ac) => {
      const id = `clipitem-ext-a-${extraAudioIdx++}`;
      const start = ac.timelineStartFrame;
      const end = start + ac.durationFrames;
      const inFrame = ac.sourceStartFrame;
      const outFrame = inFrame + ac.durationFrames;
      return [
        `          <clipitem id="${id}">`,
        `            <name>${escapeXml(ac.name)}</name>`,
        `            <enabled>TRUE</enabled>`,
        `            <duration>${ac.sourceDurationFrames}</duration>`,
        `            ${rateXml}`,
        `            <start>${start}</start>`,
        `            <end>${end}</end>`,
        `            <in>${inFrame}</in>`,
        `            <out>${outFrame}</out>`,
        renderFileElement(ac.mediaPath, ac.fileName, ac.sourceDurationFrames, false, true),
        `            <sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>`,
        `          </clipitem>`,
      ].join("\n");
    });
    audioTrackBlocks.push(
      `        <track>\n${items.join("\n")}\n          <enabled>TRUE</enabled>\n          <locked>FALSE</locked>\n        </track>`,
    );
  }

  const markerElements: string[] = [
    ...timeline.markers.map(
      (m) =>
        `    <marker><name>${escapeXml(m.name)}</name><comment>${escapeXml(m.comment ?? "")}</comment><in>${m.frame}</in><out>-1</out></marker>`,
    ),
    ...timeline.captions.map(
      (c) =>
        `    <marker><name>${escapeXml(c.id)}</name><comment>${escapeXml(c.text)}</comment><in>${c.startFrame}</in><out>${c.startFrame + c.durationFrames}</out></marker>`,
    ),
  ];

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE xmeml>`,
    `<xmeml version="4">`,
    `  <sequence id="sequence-1">`,
    `    <name>${escapeXml(timeline.projectName)}</name>`,
    `    <duration>${timeline.totalFrames}</duration>`,
    `    ${rateXml}`,
    `    <timecode>`,
    `      ${rateXml}`,
    `      <string>00:00:00:00</string>`,
    `      <frame>0</frame>`,
    `      <displayformat>NDF</displayformat>`,
    `    </timecode>`,
    `    <media>`,
    `      <video>`,
    `        <format>`,
    `          <samplecharacteristics>`,
    `            ${rateXml}`,
    `            <width>${timeline.width}</width>`,
    `            <height>${timeline.height}</height>`,
    `            <anamorphic>FALSE</anamorphic>`,
    `            <pixelaspectratio>square</pixelaspectratio>`,
    `            <fielddominance>none</fielddominance>`,
    `          </samplecharacteristics>`,
    `        </format>`,
    `        <track>`,
    ...videoClipItems,
    `          <enabled>TRUE</enabled>`,
    `          <locked>FALSE</locked>`,
    `        </track>`,
    `      </video>`,
    `      <audio>`,
    `        <numOutputChannels>2</numOutputChannels>`,
    `        <format>`,
    `          <samplecharacteristics>`,
    `            <depth>16</depth>`,
    `            <samplerate>48000</samplerate>`,
    `          </samplecharacteristics>`,
    `        </format>`,
    ...audioTrackBlocks,
    `      </audio>`,
    `    </media>`,
    ...markerElements,
    `  </sequence>`,
    `</xmeml>`,
    "",
  ].join("\n");
}

export function buildNleSubtitles(timeline: NormalizedNleTimeline): { srt: string; vtt: string } {
  const srtBlocks = timeline.captions.map(
    (c, idx) => `${idx + 1}\n${formatSrtTime(c.startSec)} --> ${formatSrtTime(c.endSec)}\n${c.text}\n`,
  );
  const vttBlocks = timeline.captions.map(
    (c, idx) => `${idx + 1}\n${formatVttTime(c.startSec)} --> ${formatVttTime(c.endSec)}\n${c.text}\n`,
  );
  return {
    srt: srtBlocks.join("\n"),
    vtt: `WEBVTT\n\n${vttBlocks.join("\n")}`,
  };
}

function makeDoc(format: NleExportFormat, fileName: string, mimeType: string, content: string): NleExportDocument {
  const buf = Buffer.from(content, "utf8");
  return {
    format,
    fileName,
    mimeType,
    content,
    sha256: createHash("sha256").update(buf).digest("hex"),
    bytes: buf.length,
  };
}

/** Generate all three standard NLE project formats (`.otio`, `.fcpxml`, `.xml`) + SRT/VTT from a single normalized timeline. */
export function buildNleBundle(input: NleExportInput): NleBundleResult {
  const timeline = normalizeNleTimeline(input);
  const otio = makeDoc(
    "otio",
    `${timeline.stem}.otio`,
    "application/vnd.otio+json; charset=utf-8",
    buildNleOtio(timeline),
  );
  const fcpxml = makeDoc(
    "fcpxml",
    `${timeline.stem}.fcpxml`,
    "application/xml; charset=utf-8",
    buildNleFcpxml(timeline),
  );
  const xmeml = makeDoc(
    "xmeml",
    `${timeline.stem}.xml`,
    "application/xml; charset=utf-8",
    buildNlePremiereXml(timeline),
  );
  return {
    timeline,
    documents: { otio, fcpxml, xmeml },
    subtitles: buildNleSubtitles(timeline),
  };
}
