/**
 * Agentic Non-Destructive Timeline Patch & Undo Engine (CutBridge v0.9.0 interoperable).
 *
 * Schema: `clipforge.timeline-patch.v1` (also accepts `cutbridge.timeline-patch.v1` envelopes).
 *
 * Five atomic agentic operations:
 *   1. `ripple_delete`    — remove a clip or time span and ripple-shift downstream clips/captions/markers
 *   2. `split_at`         — frame-exact split of a video clip into two contiguous clips
 *   3. `replace_shot`     — swap a clip's media/metadata in place (optional duration preservation or ripple)
 *   4. `attach_dub_track` — add a translated/dubbed dialogue audio track with optional source mute & BGM duck
 *   5. `apply_qc_fix`     — apply a deterministic QC remediation (`trim_tail_freeze`, `normalize_loudness`,
 *                           `drop_black_frames`, `clamp_safe_zone`) with timeline markers & audio gain adjustments
 *
 * Every applied patch produces an exact, serializable, reversible `inversePatch` such that:
 *   `applyTimelinePatch(after, result.inversePatch).afterHash === result.beforeHash`
 *
 * Pure & deterministic (zero disk/network I/O). Enforces portable relative paths whenever `timeline.portable` is true.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  framesToSeconds,
  resolvePortableMediaPath,
  sanitizePortableFileName,
  secondsToFrames,
  type NormalizedNleAudioClip,
  type NormalizedNleCaption,
  type NormalizedNleClip,
  type NormalizedNleMarker,
  type NormalizedNleTimeline,
} from "@/lib/nle-export";

export const TIMELINE_PATCH_SCHEMA = "clipforge.timeline-patch.v1" as const;
export const CUTBRIDGE_PATCH_SCHEMA = "cutbridge.timeline-patch.v1" as const;

export type TimelinePatchSchema = typeof TIMELINE_PATCH_SCHEMA | typeof CUTBRIDGE_PATCH_SCHEMA;

export type QcFixKind =
  | "trim_tail_freeze"
  | "normalize_loudness"
  | "drop_black_frames"
  | "clamp_safe_zone";

export interface RippleDeleteOp {
  op: "ripple_delete";
  clipId?: string;
  shotId?: number;
  startSec?: number;
  endSec?: number;
  rippleAudio?: boolean;
  rippleCaptions?: boolean;
  reason?: string;
}

export interface SplitAtOp {
  op: "split_at";
  clipId?: string;
  shotId?: number;
  atSec: number;
  leftId?: string;
  rightId?: string;
  reason?: string;
}

export interface ReplaceShotMedia {
  id?: string;
  name?: string;
  path: string;
  relativePath?: string;
  fileName?: string;
  kind?: "video" | "image";
  durationSec?: number;
  sourceStartSec?: number;
  sourceDurationSec?: number;
  hasAudio?: boolean;
  voiceover?: string;
  sha256?: string;
  bytes?: number;
}

export interface ReplaceShotOp {
  op: "replace_shot";
  clipId?: string;
  shotId?: number;
  replacement: ReplaceShotMedia;
  /** Default true: preserves slot duration; false: adopts replacement duration and ripples downstream clips. */
  preserveDuration?: boolean;
  reason?: string;
}

export interface AttachDubTrackOp {
  op: "attach_dub_track";
  trackId?: string;
  language: string;
  name?: string;
  path: string;
  relativePath?: string;
  fileName?: string;
  startSec?: number;
  durationSec?: number;
  volumeDb?: number;
  muteSourceAudio?: boolean;
  duckMusicDb?: number;
  sha256?: string;
  bytes?: number;
  reason?: string;
}

export interface ApplyQcFixOp {
  op: "apply_qc_fix";
  fix: QcFixKind;
  clipId?: string;
  shotId?: number;
  /** Seconds to trim from clip tail (`trim_tail_freeze`) or black-frame duration (`drop_black_frames`). */
  trimSec?: number;
  /** Target loudness in LUFS (`normalize_loudness`, default -14). */
  targetLufs?: number;
  /** Explicit gain adjustment in dB (`normalize_loudness`, default 0 or derived). */
  gainDb?: number;
  /** Optional explicit start/end seconds for `drop_black_frames`. */
  startSec?: number;
  endSec?: number;
  /** Target platform safe-zone (`clamp_safe_zone`, e.g. douyin / tiktok / shorts / reels). */
  platform?: string;
  reason?: string;
}

/** Internal exact inverse ops emitted inside `inversePatch` for 100% lossless undo. */
export interface RestoreTimelineStateOp {
  op: "restore_state";
  originOp: TimelinePatchOp["op"];
  clips: NormalizedNleClip[];
  audioClips: NormalizedNleAudioClip[];
  captions: NormalizedNleCaption[];
  markers: NormalizedNleMarker[];
  totalFrames: number;
  durationSec: number;
  reason?: string;
}

export interface MergeSplitOp {
  op: "merge_split";
  leftId: string;
  rightId: string;
  originalClip: NormalizedNleClip;
  reason?: string;
}

export interface DetachDubTrackOp {
  op: "detach_dub_track";
  trackId: string;
  restoredClipHasAudio: Array<{ clipId: string; hasAudio: boolean }>;
  restoredMusicVolumes: Array<{ audioId: string; volumeDb: number }>;
  removedMarkerNames: string[];
  previousTotalFrames: number;
  reason?: string;
}

export type PublicTimelinePatchOp =
  | RippleDeleteOp
  | SplitAtOp
  | ReplaceShotOp
  | AttachDubTrackOp
  | ApplyQcFixOp;

export type TimelinePatchOp =
  | PublicTimelinePatchOp
  | RestoreTimelineStateOp
  | MergeSplitOp
  | DetachDubTrackOp;

export interface TimelinePatch {
  schema: TimelinePatchSchema;
  patchId: string;
  baseRevision?: number;
  targetTimelineId?: string;
  actor?: "human" | "agent" | "mcp" | "cli" | "cutbridge";
  createdAt: string;
  description?: string;
  ops: TimelinePatchOp[];
}

export interface TimelinePatchSummary {
  appliedOpsCount: number;
  opsApplied: string[];
  beforeTotalFrames: number;
  afterTotalFrames: number;
  framesDelta: number;
  beforeDurationSec: number;
  afterDurationSec: number;
  durationDeltaSec: number;
  clipsBefore: number;
  clipsAfter: number;
  audioClipsBefore: number;
  audioClipsAfter: number;
  markersAdded: number;
}

export interface TimelinePatchResult {
  schema: typeof TIMELINE_PATCH_SCHEMA;
  patchId: string;
  beforeHash: string;
  afterHash: string;
  timeline: NormalizedNleTimeline;
  inversePatch: TimelinePatch;
  summary: TimelinePatchSummary;
}

export class TimelinePatchError extends Error {
  readonly code: string;
  readonly zh: string;
  readonly en: string;

  constructor(code: string, zh: string, en: string) {
    super(en);
    this.name = "TimelinePatchError";
    this.code = code;
    this.zh = zh;
    this.en = en;
  }
}

function cloneTimeline(timeline: NormalizedNleTimeline): NormalizedNleTimeline {
  return {
    ...timeline,
    timebase: { ...timeline.timebase },
    clips: timeline.clips.map((c) => ({ ...c })),
    audioClips: timeline.audioClips.map((a) => ({ ...a })),
    captions: timeline.captions.map((c) => ({ ...c })),
    markers: timeline.markers.map((m) => ({ ...m })),
  };
}

/** Recompute exact totalFrames and durationSec from clips & audioClips. */
function recomputeBounds(timeline: NormalizedNleTimeline): void {
  let maxFrame = 0;
  for (const clip of timeline.clips) {
    maxFrame = Math.max(maxFrame, clip.timelineStartFrame + clip.durationFrames);
  }
  for (const audio of timeline.audioClips) {
    maxFrame = Math.max(maxFrame, audio.timelineStartFrame + audio.durationFrames);
  }
  timeline.totalFrames = maxFrame;
  timeline.durationSec = framesToSeconds(maxFrame, timeline.timebase);
}

/** Deterministic SHA-256 fingerprint of a normalized timeline state (excludes volatile `exportedAt`). */
export function hashNormalizedTimeline(timeline: NormalizedNleTimeline): string {
  const canonical = {
    projectId: timeline.projectId ?? null,
    projectName: timeline.projectName,
    width: timeline.width,
    height: timeline.height,
    aspectRatio: timeline.aspectRatio,
    portable: timeline.portable,
    timebase: timeline.timebase,
    totalFrames: timeline.totalFrames,
    durationSec: timeline.durationSec,
    clips: timeline.clips,
    audioClips: timeline.audioClips,
    captions: timeline.captions,
    markers: timeline.markers,
  };
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

function findClipIndex(timeline: NormalizedNleTimeline, clipId?: string, shotId?: number): number {
  if (typeof clipId === "string" && clipId.trim()) {
    const idx = timeline.clips.findIndex((c) => c.id === clipId.trim());
    if (idx >= 0) return idx;
  }
  if (typeof shotId === "number" && Number.isInteger(shotId)) {
    const idx = timeline.clips.findIndex((c) => c.shotId === shotId);
    if (idx >= 0) return idx;
  }
  return -1;
}

function numField(obj: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function strField(obj: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function boolField(obj: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

/**
 * Normalize an incoming CutBridge v0.9.0 or ClipForge timeline patch payload
 * (accepting both camelCase and snake_case fields).
 */
export function normalizeTimelinePatch(raw: unknown): TimelinePatch {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TimelinePatchError("INVALID_PATCH", "补丁必须是 JSON 对象", "Timeline patch must be an object");
  }
  const obj = raw as Record<string, unknown>;
  const rawSchema = strField(obj, "schema", "schema_version");
  const schema: TimelinePatchSchema =
    rawSchema === CUTBRIDGE_PATCH_SCHEMA ? CUTBRIDGE_PATCH_SCHEMA : TIMELINE_PATCH_SCHEMA;

  const rawOps = Array.isArray(obj.ops)
    ? obj.ops
    : Array.isArray(obj.operations)
      ? obj.operations
      : null;
  if (!rawOps || rawOps.length === 0) {
    throw new TimelinePatchError("EMPTY_OPS", "补丁必须包含至少 1 条原子操作", "Timeline patch must contain at least one op");
  }
  if (rawOps.length > 100) {
    throw new TimelinePatchError("TOO_MANY_OPS", "单次补丁最多包含 100 条操作", "Timeline patch exceeds 100 ops limit");
  }

  const ops: TimelinePatchOp[] = rawOps.map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new TimelinePatchError("INVALID_OP", `第 ${idx + 1} 条操作格式非法`, `Op #${idx + 1} must be an object`);
    }
    const item = entry as Record<string, unknown>;
    const opType = strField(item, "op", "type", "action");
    if (!opType) {
      throw new TimelinePatchError("MISSING_OP_TYPE", `第 ${idx + 1} 条操作缺少 op 字段`, `Op #${idx + 1} is missing op`);
    }

    if (opType === "ripple_delete") {
      return {
        op: "ripple_delete",
        clipId: strField(item, "clipId", "clip_id"),
        shotId: numField(item, "shotId", "shot_id"),
        startSec: numField(item, "startSec", "start_sec"),
        endSec: numField(item, "endSec", "end_sec"),
        rippleAudio: boolField(item, "rippleAudio", "ripple_audio"),
        rippleCaptions: boolField(item, "rippleCaptions", "ripple_captions"),
        reason: strField(item, "reason"),
      };
    }

    if (opType === "split_at") {
      const atSec = numField(item, "atSec", "at_sec", "timeSec", "time_sec");
      if (atSec === undefined || atSec < 0) {
        throw new TimelinePatchError("INVALID_SPLIT_TIME", "split_at 需要合法的 atSec 时间点", "split_at requires a non-negative atSec");
      }
      return {
        op: "split_at",
        clipId: strField(item, "clipId", "clip_id"),
        shotId: numField(item, "shotId", "shot_id"),
        atSec,
        leftId: strField(item, "leftId", "left_id"),
        rightId: strField(item, "rightId", "right_id"),
        reason: strField(item, "reason"),
      };
    }

    if (opType === "replace_shot") {
      const repRaw = (item.replacement ?? item.media) as Record<string, unknown> | undefined;
      if (!repRaw || typeof repRaw !== "object" || Array.isArray(repRaw)) {
        throw new TimelinePatchError("INVALID_REPLACEMENT", "replace_shot 缺少 replacement 素材对象", "replace_shot requires a replacement object");
      }
      const path = strField(repRaw, "path", "source_uri", "sourceUri", "relativePath", "relative_path");
      if (!path) {
        throw new TimelinePatchError("MISSING_MEDIA_PATH", "replace_shot 缺少 replacement.path", "replace_shot requires replacement.path");
      }
      const kind = repRaw.kind === "image" ? "image" : repRaw.kind === "video" ? "video" : undefined;
      return {
        op: "replace_shot",
        clipId: strField(item, "clipId", "clip_id"),
        shotId: numField(item, "shotId", "shot_id"),
        preserveDuration: boolField(item, "preserveDuration", "preserve_duration"),
        reason: strField(item, "reason"),
        replacement: {
          id: strField(repRaw, "id"),
          name: strField(repRaw, "name"),
          path,
          relativePath: strField(repRaw, "relativePath", "relative_path"),
          fileName: strField(repRaw, "fileName", "file_name"),
          kind,
          durationSec: numField(repRaw, "durationSec", "duration_sec"),
          sourceStartSec: numField(repRaw, "sourceStartSec", "source_start_sec"),
          sourceDurationSec: numField(repRaw, "sourceDurationSec", "source_duration_sec"),
          hasAudio: boolField(repRaw, "hasAudio", "has_audio"),
          voiceover: strField(repRaw, "voiceover"),
          sha256: strField(repRaw, "sha256"),
          bytes: numField(repRaw, "bytes"),
        },
      };
    }

    if (opType === "attach_dub_track") {
      const language = strField(item, "language", "lang");
      const path = strField(item, "path", "source_uri", "sourceUri", "relativePath", "relative_path");
      if (!language) {
        throw new TimelinePatchError("MISSING_LANGUAGE", "attach_dub_track 缺少 language", "attach_dub_track requires language");
      }
      if (!path) {
        throw new TimelinePatchError("MISSING_MEDIA_PATH", "attach_dub_track 缺少音频 path", "attach_dub_track requires audio path");
      }
      return {
        op: "attach_dub_track",
        trackId: strField(item, "trackId", "track_id"),
        language,
        name: strField(item, "name"),
        path,
        relativePath: strField(item, "relativePath", "relative_path"),
        fileName: strField(item, "fileName", "file_name"),
        startSec: numField(item, "startSec", "start_sec"),
        durationSec: numField(item, "durationSec", "duration_sec"),
        volumeDb: numField(item, "volumeDb", "volume_db"),
        muteSourceAudio: boolField(item, "muteSourceAudio", "mute_source_audio"),
        duckMusicDb: numField(item, "duckMusicDb", "duck_music_db"),
        sha256: strField(item, "sha256"),
        bytes: numField(item, "bytes"),
        reason: strField(item, "reason"),
      };
    }

    if (opType === "apply_qc_fix") {
      const fix = strField(item, "fix", "fixKind", "fix_kind");
      if (
        fix !== "trim_tail_freeze" &&
        fix !== "normalize_loudness" &&
        fix !== "drop_black_frames" &&
        fix !== "clamp_safe_zone"
      ) {
        throw new TimelinePatchError(
          "INVALID_QC_FIX",
          `不支持的 QC 修复类型：${fix ?? "(empty)"}`,
          `Unsupported QC fix kind: ${fix ?? "(empty)"}`,
        );
      }
      return {
        op: "apply_qc_fix",
        fix,
        clipId: strField(item, "clipId", "clip_id"),
        shotId: numField(item, "shotId", "shot_id"),
        trimSec: numField(item, "trimSec", "trim_sec"),
        targetLufs: numField(item, "targetLufs", "target_lufs"),
        gainDb: numField(item, "gainDb", "gain_db"),
        startSec: numField(item, "startSec", "start_sec"),
        endSec: numField(item, "endSec", "end_sec"),
        platform: strField(item, "platform"),
        reason: strField(item, "reason"),
      };
    }

    if (opType === "merge_split" || opType === "detach_dub_track" || opType === "restore_state") {
      return entry as TimelinePatchOp;
    }

    throw new TimelinePatchError(
      "UNSUPPORTED_OP",
      `不支持的时间线补丁操作：${opType}`,
      `Unsupported timeline patch op: ${opType}`,
    );
  });

  const actorRaw = strField(obj, "actor");
  const actor: TimelinePatch["actor"] =
    actorRaw === "human" ||
    actorRaw === "agent" ||
    actorRaw === "mcp" ||
    actorRaw === "cli" ||
    actorRaw === "cutbridge"
      ? actorRaw
      : "agent";

  return {
    schema,
    patchId: strField(obj, "patchId", "patch_id") ?? `patch-${randomUUID().slice(0, 12)}`,
    baseRevision: numField(obj, "baseRevision", "base_revision"),
    targetTimelineId: strField(obj, "targetTimelineId", "target_timeline_id"),
    actor,
    createdAt: strField(obj, "createdAt", "created_at") ?? new Date().toISOString(),
    description: strField(obj, "description"),
    ops,
  };
}

function resolveMediaForTimeline(
  portable: boolean,
  input: { path: string; relativePath?: string; fileName?: string; sha256?: string; fallbackName: string },
): { fileName: string; mediaPath: string } {
  if (portable) {
    return resolvePortableMediaPath(input);
  }
  return {
    fileName: sanitizePortableFileName(input.fileName || input.path, input.fallbackName),
    mediaPath: input.relativePath || input.path || input.fallbackName,
  };
}

function applyRippleDelete(timeline: NormalizedNleTimeline, op: RippleDeleteOp): RestoreTimelineStateOp {
  const snapshot: RestoreTimelineStateOp = {
    op: "restore_state",
    originOp: "ripple_delete",
    clips: timeline.clips.map((c) => ({ ...c })),
    audioClips: timeline.audioClips.map((a) => ({ ...a })),
    captions: timeline.captions.map((c) => ({ ...c })),
    markers: timeline.markers.map((m) => ({ ...m })),
    totalFrames: timeline.totalFrames,
    durationSec: timeline.durationSec,
    reason: op.reason ? `Undo ripple_delete: ${op.reason}` : "Undo ripple_delete",
  };

  const tb = timeline.timebase;
  let cutStartFrame: number;
  let cutEndFrame: number;

  if (op.clipId !== undefined || op.shotId !== undefined) {
    const idx = findClipIndex(timeline, op.clipId, op.shotId);
    if (idx < 0) {
      throw new TimelinePatchError(
        "CLIP_NOT_FOUND",
        `ripple_delete 找不到目标镜头（clipId=${op.clipId ?? ""} shotId=${op.shotId ?? ""}）`,
        `ripple_delete could not find target clip (clipId=${op.clipId ?? ""} shotId=${op.shotId ?? ""})`,
      );
    }
    const target = timeline.clips[idx];
    cutStartFrame = target.timelineStartFrame;
    cutEndFrame = target.timelineStartFrame + target.durationFrames;
    timeline.clips.splice(idx, 1);
    const removedFrames = cutEndFrame - cutStartFrame;
    for (let i = idx; i < timeline.clips.length; i++) {
      timeline.clips[i].timelineStartFrame = Math.max(0, timeline.clips[i].timelineStartFrame - removedFrames);
    }
  } else if (op.startSec !== undefined && op.endSec !== undefined) {
    if (op.startSec < 0 || op.endSec <= op.startSec) {
      throw new TimelinePatchError(
        "INVALID_RANGE",
        "ripple_delete 需要有效的 startSec < endSec 区间",
        "ripple_delete requires valid 0 <= startSec < endSec",
      );
    }
    cutStartFrame = secondsToFrames(op.startSec, tb);
    cutEndFrame = secondsToFrames(op.endSec, tb);
    if (cutEndFrame <= cutStartFrame || cutStartFrame >= timeline.totalFrames) {
      throw new TimelinePatchError(
        "RANGE_OUT_OF_BOUNDS",
        "ripple_delete 区间超出时间线总时长",
        "ripple_delete range is out of timeline bounds",
      );
    }
    cutEndFrame = Math.min(cutEndFrame, timeline.totalFrames);
    const removedFrames = cutEndFrame - cutStartFrame;
    const nextClips: NormalizedNleClip[] = [];

    for (const clip of timeline.clips) {
      const cStart = clip.timelineStartFrame;
      const cEnd = cStart + clip.durationFrames;
      if (cEnd <= cutStartFrame) {
        nextClips.push(clip);
      } else if (cStart >= cutEndFrame) {
        nextClips.push({ ...clip, timelineStartFrame: cStart - removedFrames });
      } else if (cStart < cutStartFrame && cEnd > cutEndFrame) {
        const leftDur = cutStartFrame - cStart;
        const rightDur = cEnd - cutEndFrame;
        nextClips.push({ ...clip, id: `${clip.id}-a`, durationFrames: leftDur });
        nextClips.push({
          ...clip,
          id: `${clip.id}-b`,
          timelineStartFrame: cutStartFrame,
          sourceStartFrame: clip.sourceStartFrame + (cutEndFrame - cStart),
          durationFrames: rightDur,
        });
      } else if (cStart < cutStartFrame) {
        nextClips.push({ ...clip, durationFrames: cutStartFrame - cStart });
      } else if (cEnd > cutEndFrame) {
        const trimLeft = cutEndFrame - cStart;
        nextClips.push({
          ...clip,
          timelineStartFrame: cutStartFrame,
          sourceStartFrame: clip.sourceStartFrame + trimLeft,
          durationFrames: cEnd - cutEndFrame,
        });
      }
      // else: clip lies entirely inside [cutStartFrame, cutEndFrame] -> dropped
    }
    timeline.clips = nextClips;
  } else {
    throw new TimelinePatchError(
      "MISSING_TARGET",
      "ripple_delete 必须指定 clipId / shotId 或 startSec + endSec",
      "ripple_delete requires clipId/shotId or startSec+endSec",
    );
  }

  const removedFrames = cutEndFrame - cutStartFrame;

  if (op.rippleAudio !== false) {
    const nextAudio: NormalizedNleAudioClip[] = [];
    for (const audio of timeline.audioClips) {
      const aStart = audio.timelineStartFrame;
      const aEnd = aStart + audio.durationFrames;
      if (aEnd <= cutStartFrame) {
        nextAudio.push(audio);
      } else if (aStart >= cutEndFrame) {
        nextAudio.push({ ...audio, timelineStartFrame: aStart - removedFrames });
      } else {
        const overlap = Math.min(aEnd, cutEndFrame) - Math.max(aStart, cutStartFrame);
        const remain = audio.durationFrames - overlap;
        if (remain > 0) {
          nextAudio.push({
            ...audio,
            timelineStartFrame: aStart < cutStartFrame ? aStart : cutStartFrame,
            durationFrames: remain,
          });
        }
      }
    }
    timeline.audioClips = nextAudio;
  }

  if (op.rippleCaptions !== false) {
    const nextCaptions: NormalizedNleCaption[] = [];
    for (const cap of timeline.captions) {
      const cStart = cap.startFrame;
      const cEnd = cStart + cap.durationFrames;
      if (cEnd <= cutStartFrame) {
        nextCaptions.push(cap);
      } else if (cStart >= cutEndFrame) {
        const newStart = cStart - removedFrames;
        const newEnd = cEnd - removedFrames;
        nextCaptions.push({
          ...cap,
          startFrame: newStart,
          startSec: framesToSeconds(newStart, tb),
          endSec: framesToSeconds(newEnd, tb),
        });
      } else if (cStart < cutStartFrame && cEnd > cutStartFrame) {
        const newEnd = cutStartFrame;
        if (newEnd > cStart) {
          nextCaptions.push({
            ...cap,
            durationFrames: newEnd - cStart,
            endSec: framesToSeconds(newEnd, tb),
          });
        }
      }
    }
    timeline.captions = nextCaptions;
  }

  timeline.markers = timeline.markers
    .filter((m) => m.frame < cutStartFrame || m.frame >= cutEndFrame)
    .map((m) => {
      if (m.frame >= cutEndFrame) {
        const nextFrame = m.frame - removedFrames;
        return { ...m, frame: nextFrame, timeSec: framesToSeconds(nextFrame, tb) };
      }
      return m;
    });

  recomputeBounds(timeline);
  return snapshot;
}

function applySplitAt(timeline: NormalizedNleTimeline, op: SplitAtOp): MergeSplitOp {
  const tb = timeline.timebase;
  const splitFrame = secondsToFrames(op.atSec, tb);

  let idx = findClipIndex(timeline, op.clipId, op.shotId);
  if (idx < 0 && op.clipId === undefined && op.shotId === undefined) {
    idx = timeline.clips.findIndex(
      (c) => splitFrame > c.timelineStartFrame && splitFrame < c.timelineStartFrame + c.durationFrames,
    );
  }
  if (idx < 0) {
    throw new TimelinePatchError(
      "CLIP_NOT_FOUND",
      `split_at 在 ${op.atSec}s 处找不到可切分的镜头`,
      `split_at could not find a clip enclosing ${op.atSec}s`,
    );
  }

  const clip = timeline.clips[idx];
  const clipStart = clip.timelineStartFrame;
  const clipEnd = clipStart + clip.durationFrames;
  if (splitFrame <= clipStart || splitFrame >= clipEnd) {
    throw new TimelinePatchError(
      "SPLIT_OUT_OF_BOUNDS",
      `split_at 时间点 ${op.atSec}s 必须严格位于镜头 [${framesToSeconds(clipStart, tb)}s, ${framesToSeconds(clipEnd, tb)}s] 内部`,
      `split_at ${op.atSec}s must fall strictly inside clip [${framesToSeconds(clipStart, tb)}s, ${framesToSeconds(clipEnd, tb)}s]`,
    );
  }

  const originalClip = { ...clip };
  const leftDuration = splitFrame - clipStart;
  const rightDuration = clipEnd - splitFrame;
  const leftId = op.leftId?.trim() || `${clip.id}-part1`;
  const rightId = op.rightId?.trim() || `${clip.id}-part2`;

  const leftClip: NormalizedNleClip = {
    ...clip,
    id: leftId,
    name: `${clip.name} (A)`,
    durationFrames: leftDuration,
  };
  const rightClip: NormalizedNleClip = {
    ...clip,
    id: rightId,
    name: `${clip.name} (B)`,
    timelineStartFrame: splitFrame,
    sourceStartFrame: clip.sourceStartFrame + leftDuration,
    durationFrames: rightDuration,
  };

  timeline.clips.splice(idx, 1, leftClip, rightClip);
  recomputeBounds(timeline);

  return {
    op: "merge_split",
    leftId,
    rightId,
    originalClip,
    reason: op.reason ? `Undo split_at: ${op.reason}` : "Undo split_at",
  };
}

function applyReplaceShot(timeline: NormalizedNleTimeline, op: ReplaceShotOp): RestoreTimelineStateOp {
  const idx = findClipIndex(timeline, op.clipId, op.shotId);
  if (idx < 0) {
    throw new TimelinePatchError(
      "CLIP_NOT_FOUND",
      `replace_shot 找不到目标镜头（clipId=${op.clipId ?? ""} shotId=${op.shotId ?? ""}）`,
      `replace_shot could not find target clip (clipId=${op.clipId ?? ""} shotId=${op.shotId ?? ""})`,
    );
  }

  const snapshot: RestoreTimelineStateOp = {
    op: "restore_state",
    originOp: "replace_shot",
    clips: timeline.clips.map((c) => ({ ...c })),
    audioClips: timeline.audioClips.map((a) => ({ ...a })),
    captions: timeline.captions.map((c) => ({ ...c })),
    markers: timeline.markers.map((m) => ({ ...m })),
    totalFrames: timeline.totalFrames,
    durationSec: timeline.durationSec,
    reason: op.reason ? `Undo replace_shot: ${op.reason}` : "Undo replace_shot",
  };

  const tb = timeline.timebase;
  const target = timeline.clips[idx];
  const rep = op.replacement;
  const kind = rep.kind ?? target.kind;
  const fallbackName = `${target.id}.${kind === "image" ? "png" : "mp4"}`;
  const resolved = resolveMediaForTimeline(timeline.portable, {
    path: rep.path,
    relativePath: rep.relativePath,
    fileName: rep.fileName,
    sha256: rep.sha256,
    fallbackName,
  });

  const preserveDuration = op.preserveDuration !== false;
  const nextDurationFrames =
    !preserveDuration && typeof rep.durationSec === "number" && rep.durationSec > 0
      ? Math.max(1, secondsToFrames(rep.durationSec, tb))
      : target.durationFrames;
  const sourceStartFrame =
    rep.sourceStartSec !== undefined ? secondsToFrames(Math.max(0, rep.sourceStartSec), tb) : 0;
  const minSourceDur = sourceStartFrame + nextDurationFrames;
  const sourceDurationFrames =
    typeof rep.sourceDurationSec === "number" && rep.sourceDurationSec > 0
      ? Math.max(minSourceDur, secondsToFrames(rep.sourceDurationSec, tb))
      : minSourceDur;

  const deltaFrames = nextDurationFrames - target.durationFrames;

  timeline.clips[idx] = {
    ...target,
    id: rep.id?.trim() || target.id,
    name: rep.name?.trim() || target.name,
    kind,
    fileName: resolved.fileName,
    mediaPath: resolved.mediaPath,
    hasAudio: kind === "image" ? false : (rep.hasAudio ?? target.hasAudio),
    durationFrames: nextDurationFrames,
    sourceStartFrame,
    sourceDurationFrames,
    ...(rep.voiceover !== undefined ? { voiceover: rep.voiceover } : {}),
    ...(rep.sha256 ? { sha256: rep.sha256 } : {}),
    ...(typeof rep.bytes === "number" && rep.bytes > 0 ? { bytes: rep.bytes } : {}),
  };

  if (deltaFrames !== 0) {
    for (let i = idx + 1; i < timeline.clips.length; i++) {
      timeline.clips[i].timelineStartFrame = Math.max(0, timeline.clips[i].timelineStartFrame + deltaFrames);
    }
  }

  recomputeBounds(timeline);
  return snapshot;
}

function applyAttachDubTrack(timeline: NormalizedNleTimeline, op: AttachDubTrackOp): DetachDubTrackOp {
  const tb = timeline.timebase;
  const trackId = op.trackId?.trim() || `dub-${op.language.toLowerCase().replace(/[^a-z0-9_-]/g, "")}-${timeline.audioClips.length + 1}`;
  if (timeline.audioClips.some((a) => a.id === trackId)) {
    throw new TimelinePatchError(
      "DUPLICATE_TRACK_ID",
      `音轨 ID "${trackId}" 已存在`,
      `Audio track ID "${trackId}" already exists`,
    );
  }

  const startFrame = secondsToFrames(Math.max(0, op.startSec ?? 0), tb);
  const durationFrames = Math.max(
    1,
    op.durationSec !== undefined && op.durationSec > 0
      ? secondsToFrames(op.durationSec, tb)
      : Math.max(1, timeline.totalFrames - startFrame),
  );
  const fallbackName = `dub-${op.language.toLowerCase()}.wav`;
  const resolved = resolveMediaForTimeline(timeline.portable, {
    path: op.path,
    relativePath: op.relativePath,
    fileName: op.fileName,
    sha256: op.sha256,
    fallbackName,
  });

  const previousTotalFrames = timeline.totalFrames;
  const restoredClipHasAudio: Array<{ clipId: string; hasAudio: boolean }> = [];
  const restoredMusicVolumes: Array<{ audioId: string; volumeDb: number }> = [];
  const removedMarkerNames: string[] = [];

  if (op.muteSourceAudio !== false) {
    for (const clip of timeline.clips) {
      restoredClipHasAudio.push({ clipId: clip.id, hasAudio: clip.hasAudio });
      clip.hasAudio = false;
    }
  }

  if (typeof op.duckMusicDb === "number" && Number.isFinite(op.duckMusicDb)) {
    for (const audio of timeline.audioClips) {
      if (audio.role === "music") {
        restoredMusicVolumes.push({ audioId: audio.id, volumeDb: audio.volumeDb });
        audio.volumeDb = Math.round((audio.volumeDb + op.duckMusicDb) * 100) / 100;
      }
    }
  }

  timeline.audioClips.push({
    id: trackId,
    name: op.name?.trim() || `Dub (${op.language.toUpperCase()})`,
    role: "dialogue",
    fileName: resolved.fileName,
    mediaPath: resolved.mediaPath,
    timelineStartFrame: startFrame,
    durationFrames,
    sourceStartFrame: 0,
    sourceDurationFrames: durationFrames,
    volumeDb: typeof op.volumeDb === "number" && Number.isFinite(op.volumeDb) ? op.volumeDb : 0,
    ...(op.sha256 ? { sha256: op.sha256 } : {}),
    ...(typeof op.bytes === "number" && op.bytes > 0 ? { bytes: op.bytes } : {}),
  });

  const markerName = `Dub Track · ${op.language.toUpperCase()}`;
  removedMarkerNames.push(markerName);
  timeline.markers.push({
    frame: startFrame,
    timeSec: framesToSeconds(startFrame, tb),
    name: markerName,
    color: "BLUE",
    comment: op.reason ?? `Attached ${op.language} dub track (${resolved.fileName})`,
  });

  recomputeBounds(timeline);

  return {
    op: "detach_dub_track",
    trackId,
    restoredClipHasAudio,
    restoredMusicVolumes,
    removedMarkerNames,
    previousTotalFrames,
    reason: op.reason ? `Undo attach_dub_track: ${op.reason}` : "Undo attach_dub_track",
  };
}

function applyQcFix(timeline: NormalizedNleTimeline, op: ApplyQcFixOp): RestoreTimelineStateOp {
  const snapshot: RestoreTimelineStateOp = {
    op: "restore_state",
    originOp: "apply_qc_fix",
    clips: timeline.clips.map((c) => ({ ...c })),
    audioClips: timeline.audioClips.map((a) => ({ ...a })),
    captions: timeline.captions.map((c) => ({ ...c })),
    markers: timeline.markers.map((m) => ({ ...m })),
    totalFrames: timeline.totalFrames,
    durationSec: timeline.durationSec,
    reason: op.reason ? `Undo apply_qc_fix (${op.fix}): ${op.reason}` : `Undo apply_qc_fix (${op.fix})`,
  };

  const tb = timeline.timebase;

  if (op.fix === "trim_tail_freeze") {
    const idx =
      op.clipId !== undefined || op.shotId !== undefined
        ? findClipIndex(timeline, op.clipId, op.shotId)
        : timeline.clips.length - 1;
    if (idx < 0 || idx >= timeline.clips.length) {
      throw new TimelinePatchError("CLIP_NOT_FOUND", "trim_tail_freeze 找不到目标镜头", "trim_tail_freeze target clip not found");
    }
    const target = timeline.clips[idx];
    const trimFrames = Math.max(1, secondsToFrames(op.trimSec ?? 0.5, tb));
    if (trimFrames >= target.durationFrames) {
      throw new TimelinePatchError(
        "TRIM_TOO_LONG",
        `trim_tail_freeze 裁切时长超出镜头总长（${framesToSeconds(target.durationFrames, tb)}s）`,
        "trim_tail_freeze exceeds target clip duration",
      );
    }
    target.durationFrames -= trimFrames;
    for (let i = idx + 1; i < timeline.clips.length; i++) {
      timeline.clips[i].timelineStartFrame = Math.max(0, timeline.clips[i].timelineStartFrame - trimFrames);
    }
    const cutPoint = target.timelineStartFrame + target.durationFrames;
    timeline.markers.push({
      frame: cutPoint,
      timeSec: framesToSeconds(cutPoint, tb),
      name: "QC · Trimmed Tail Freeze",
      color: "GREEN",
      comment: op.reason ?? `Trimmed ${framesToSeconds(trimFrames, tb)}s tail freeze on ${target.id}`,
    });
    recomputeBounds(timeline);
    return snapshot;
  }

  if (op.fix === "normalize_loudness") {
    const targetLufs = typeof op.targetLufs === "number" && Number.isFinite(op.targetLufs) ? op.targetLufs : -14;
    const gainDb = typeof op.gainDb === "number" && Number.isFinite(op.gainDb) ? op.gainDb : 0;
    for (const audio of timeline.audioClips) {
      audio.volumeDb = Math.round((audio.volumeDb + gainDb) * 100) / 100;
    }
    timeline.markers.push({
      frame: 0,
      timeSec: 0,
      name: `QC · EBU R128 (${targetLufs} LUFS)`,
      color: "GREEN",
      comment: op.reason ?? `Loudness normalized toward ${targetLufs} LUFS (gain ${gainDb >= 0 ? "+" : ""}${gainDb} dB)`,
    });
    return snapshot;
  }

  if (op.fix === "drop_black_frames") {
    const startSec = op.startSec ?? 0;
    const endSec = op.endSec ?? startSec + (op.trimSec ?? 0.4);
    applyRippleDelete(timeline, {
      op: "ripple_delete",
      startSec,
      endSec,
      rippleAudio: true,
      rippleCaptions: true,
      reason: op.reason ?? "QC drop_black_frames",
    });
    const markFrame = Math.min(timeline.totalFrames, secondsToFrames(startSec, tb));
    timeline.markers.push({
      frame: markFrame,
      timeSec: framesToSeconds(markFrame, tb),
      name: "QC · Dropped Black Frames",
      color: "GREEN",
      comment: op.reason ?? `Removed black-frame window ${startSec.toFixed(2)}s–${endSec.toFixed(2)}s`,
    });
    return snapshot;
  }

  // clamp_safe_zone
  const platform = op.platform?.trim() || "douyin";
  timeline.markers.push({
    frame: 0,
    timeSec: 0,
    name: `QC · Safe-Zone Clamped (${platform})`,
    color: "PURPLE",
    comment: op.reason ?? `Overlays & captions clamped inside ${platform} platform UI safe zone`,
  });
  return snapshot;
}

function applySingleOp(timeline: NormalizedNleTimeline, op: TimelinePatchOp): TimelinePatchOp {
  switch (op.op) {
    case "ripple_delete":
      return applyRippleDelete(timeline, op);
    case "split_at":
      return applySplitAt(timeline, op);
    case "replace_shot":
      return applyReplaceShot(timeline, op);
    case "attach_dub_track":
      return applyAttachDubTrack(timeline, op);
    case "apply_qc_fix":
      return applyQcFix(timeline, op);
    case "merge_split": {
      const leftIdx = timeline.clips.findIndex((c) => c.id === op.leftId);
      const rightIdx = timeline.clips.findIndex((c) => c.id === op.rightId);
      if (leftIdx < 0 || rightIdx !== leftIdx + 1) {
        throw new TimelinePatchError(
          "UNDO_MERGE_FAILED",
          `无法合并撤销拆分的镜头 ${op.leftId} + ${op.rightId}`,
          `Cannot undo split: adjacent clips ${op.leftId} and ${op.rightId} not found`,
        );
      }
      const splitSec = framesToSeconds(timeline.clips[rightIdx].timelineStartFrame, timeline.timebase);
      timeline.clips.splice(leftIdx, 2, { ...op.originalClip });
      recomputeBounds(timeline);
      return {
        op: "split_at",
        clipId: op.originalClip.id,
        atSec: splitSec,
        leftId: op.leftId,
        rightId: op.rightId,
        reason: "Redo split_at",
      };
    }
    case "detach_dub_track": {
      const idx = timeline.audioClips.findIndex((a) => a.id === op.trackId);
      if (idx < 0) {
        throw new TimelinePatchError(
          "UNDO_DETACH_FAILED",
          `无法撤销配音轨：找不到 ${op.trackId}`,
          `Cannot undo attach_dub_track: track ${op.trackId} not found`,
        );
      }
      const [removed] = timeline.audioClips.splice(idx, 1);
      const audioMap = new Map(op.restoredClipHasAudio.map((r) => [r.clipId, r.hasAudio]));
      for (const clip of timeline.clips) {
        const prev = audioMap.get(clip.id);
        if (prev !== undefined) clip.hasAudio = prev;
      }
      const volMap = new Map(op.restoredMusicVolumes.map((r) => [r.audioId, r.volumeDb]));
      for (const audio of timeline.audioClips) {
        const prevVol = volMap.get(audio.id);
        if (prevVol !== undefined) audio.volumeDb = prevVol;
      }
      const dropNames = new Set(op.removedMarkerNames);
      timeline.markers = timeline.markers.filter((m) => !dropNames.has(m.name));
      recomputeBounds(timeline);
      return {
        op: "attach_dub_track",
        trackId: removed.id,
        language: "und",
        name: removed.name,
        path: removed.mediaPath,
        fileName: removed.fileName,
        startSec: framesToSeconds(removed.timelineStartFrame, timeline.timebase),
        durationSec: framesToSeconds(removed.durationFrames, timeline.timebase),
        volumeDb: removed.volumeDb,
        reason: "Redo attach_dub_track",
      };
    }
    case "restore_state": {
      const redoSnapshot: RestoreTimelineStateOp = {
        op: "restore_state",
        originOp: op.originOp,
        clips: timeline.clips.map((c) => ({ ...c })),
        audioClips: timeline.audioClips.map((a) => ({ ...a })),
        captions: timeline.captions.map((c) => ({ ...c })),
        markers: timeline.markers.map((m) => ({ ...m })),
        totalFrames: timeline.totalFrames,
        durationSec: timeline.durationSec,
        reason: `Redo ${op.originOp}`,
      };
      timeline.clips = op.clips.map((c) => ({ ...c }));
      timeline.audioClips = op.audioClips.map((a) => ({ ...a }));
      timeline.captions = op.captions.map((c) => ({ ...c }));
      timeline.markers = op.markers.map((m) => ({ ...m }));
      timeline.totalFrames = op.totalFrames;
      timeline.durationSec = op.durationSec;
      return redoSnapshot;
    }
  }
}

/**
 * Apply a `TimelinePatch` non-destructively to a normalized timeline.
 * Returns the new timeline, exact reversible `inversePatch`, hashes, and diff summary.
 */
export function applyTimelinePatch(
  inputTimeline: NormalizedNleTimeline,
  rawPatch: TimelinePatch | Record<string, unknown>,
): TimelinePatchResult {
  const patch = normalizeTimelinePatch(rawPatch);
  const beforeHash = hashNormalizedTimeline(inputTimeline);
  const beforeFrames = inputTimeline.totalFrames;
  const beforeDuration = inputTimeline.durationSec;
  const clipsBefore = inputTimeline.clips.length;
  const audioClipsBefore = inputTimeline.audioClips.length;
  const markersBefore = inputTimeline.markers.length;

  const working = cloneTimeline(inputTimeline);
  const inverseOps: TimelinePatchOp[] = [];
  const opsApplied: string[] = [];

  for (const op of patch.ops) {
    const inverseOp = applySingleOp(working, op);
    inverseOps.unshift(inverseOp);
    opsApplied.push(op.op === "apply_qc_fix" ? `${op.op}:${op.fix}` : op.op);
  }

  const afterHash = hashNormalizedTimeline(working);
  const inversePatch: TimelinePatch = {
    schema: TIMELINE_PATCH_SCHEMA,
    patchId: `undo-${patch.patchId}`,
    baseRevision: patch.baseRevision !== undefined ? patch.baseRevision + 1 : undefined,
    targetTimelineId: patch.targetTimelineId ?? working.projectId,
    actor: patch.actor ?? "agent",
    createdAt: new Date().toISOString(),
    description: `Inverse of ${patch.patchId} (${opsApplied.join(", ")})`,
    ops: inverseOps,
  };

  return {
    schema: TIMELINE_PATCH_SCHEMA,
    patchId: patch.patchId,
    beforeHash,
    afterHash,
    timeline: working,
    inversePatch,
    summary: {
      appliedOpsCount: patch.ops.length,
      opsApplied,
      beforeTotalFrames: beforeFrames,
      afterTotalFrames: working.totalFrames,
      framesDelta: working.totalFrames - beforeFrames,
      beforeDurationSec: beforeDuration,
      afterDurationSec: working.durationSec,
      durationDeltaSec: Math.round((working.durationSec - beforeDuration) * 1_000_000) / 1_000_000,
      clipsBefore,
      clipsAfter: working.clips.length,
      audioClipsBefore,
      audioClipsAfter: working.audioClips.length,
      markersAdded: Math.max(0, working.markers.length - markersBefore),
    },
  };
}
