/**
 * Subtitle export — converts script shot voiceover text into standard subtitle formats (SRT / WebVTT).
 *
 * ClipForge normally burns subtitles directly into the video (drawtext / karaoke ASS) and does not
 * expose them to users; however, creators often need editable .srt/.vtt files for: re-editing,
 * uploading platform-native subtitles, accessibility/localization, and proofreading.
 * Timestamps are accumulated using the scripted duration (shot.duration, in seconds) —
 * pure function, zero dependencies, unit-testable.
 * Note: export is based on scripted durations; millisecond-level drift from the final render
 * (which snaps to actual TTS durations) is expected but acceptable as an editable draft.
 */

import { stripPauseMarks } from "./voice-markup";

export interface SubtitleCue {
  index: number; // 1-based index
  startMs: number;
  endMs: number;
  text: string;
}

/** Minimum visible duration for empty tracks, to avoid zero-length cues */
const MIN_CUE_MS = 500;

interface ShotLike {
  duration?: number; // seconds (scripted planned duration)
  voiceover?: string;
}

/**
 * Converts a shot array into sequential subtitle cues: accumulates the timeline by duration,
 * skipping shots with empty voiceover (but their duration still advances the cursor to keep
 * subsequent cues aligned).
 * @param gapMs Gap between adjacent cues in milliseconds (default 0, continuous)
 */
export function shotsToCues(shots: ShotLike[], opts: { gapMs?: number } = {}): SubtitleCue[] {
  const gapMs = Math.max(0, opts.gapMs ?? 0);
  const cues: SubtitleCue[] = [];
  let cursorMs = 0;
  let index = 0;
  for (const shot of shots) {
    const durMs = Math.max(0, Math.round((Number(shot.duration) || 0) * 1000));
    const text = (shot.voiceover ?? "").trim();
    if (text) {
      const startMs = cursorMs;
      // cue duration respects the actual shot duration to stay in sync with the timeline and
      // prevent adjacent cues from overlapping (short shots are not padded to 500ms);
      // only fall back to MIN_CUE_MS when duration is missing or zero (degenerate input that
      // may cause slight overlap with the next cue — already an abnormal case)
      const cueLen = durMs > 0 ? durMs : MIN_CUE_MS;
      const endMs = Math.max(startMs + cueLen - gapMs, startMs + 1);
      cues.push({ index: ++index, startMs, endMs, text });
    }
    cursorMs += durMs; // advance the timeline by the planned duration regardless of voiceover presence
  }
  return cues;
}

/** Milliseconds → SRT timestamp HH:MM:SS,mmm */
export function formatSrtTime(ms: number): string {
  return formatClock(ms, ",");
}

/** Milliseconds → WebVTT timestamp HH:MM:SS.mmm */
export function formatVttTime(ms: number): string {
  return formatClock(ms, ".");
}

function formatClock(ms: number, msSep: "," | "."): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  const millis = t % 1000;
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${p2(h)}:${p2(m)}:${p2(s)}${msSep}${String(millis).padStart(3, "0")}`;
}

/** Build SRT text */
export function buildSrt(cues: SubtitleCue[]): string {
  return (
    cues
      .map((c) => `${c.index}\n${formatSrtTime(c.startMs)} --> ${formatSrtTime(c.endMs)}\n${c.text}`)
      .join("\n\n") + (cues.length ? "\n" : "")
  );
}

/** Build WebVTT text (with WEBVTT header) */
export function buildVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map((c) => `${c.index}\n${formatVttTime(c.startMs)} --> ${formatVttTime(c.endMs)}\n${c.text}`)
    .join("\n\n");
  return `WEBVTT\n\n${body}${cues.length ? "\n" : ""}`;
}

/** Convenience: convert shots directly to SRT/VTT */
export function shotsToSrt(shots: ShotLike[], opts?: { gapMs?: number }): string {
  return buildSrt(shotsToCues(shots, opts));
}
export function shotsToVtt(shots: ShotLike[], opts?: { gapMs?: number }): string {
  return buildVtt(shotsToCues(shots, opts));
}

/** A slot survives even when its caption is deleted. IDs refer to the original
 * storyboard, never a cue index (silent or skipped scenes would shift indices). */
export interface CaptionSlot {
  shotId: number;
  startMs: number;
  endMs: number;
  text: string;
  price: string;
  source: "video" | "image" | "composition";
}

export interface CaptionEdit {
  shotId: number;
  text?: string;
  price?: string;
}

export function slotText(slot: Pick<CaptionSlot, "text" | "price">) {
  return [slot.text, slot.price].filter(Boolean).join("\n");
}

export interface CaptionBlock {
  shotId: number;
  srt: string;
  vtt: string;
}

/** The numeric cue index is only a file-level prefix. Keep it outside each
 * cached block so inserting or deleting a line never retimes later shots. */
export function revisionSubtitleFiles(slots: CaptionSlot[], previous: CaptionBlock[] = [], changed: Set<number> = new Set()) {
  const cached = new Map(previous.map(b => [b.shotId, b]));
  const blocks = slots.flatMap(slot => {
    const { shotId, startMs, endMs } = slot;
    const prior = cached.get(shotId);
    if (prior && !changed.has(shotId)) return [prior];
    const text = slotText(slot);
    if (!text) return [];
    const vttText = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return [{
      shotId,
      srt: formatSrtTime(startMs) + " --> " + formatSrtTime(endMs) + "\n" + text,
      vtt: formatVttTime(startMs) + " --> " + formatVttTime(endMs) + "\n" + vttText,
    }];
  });
  const file = (format: "srt" | "vtt") => blocks.map((block, i) => (i + 1) + "\n" + block[format] + "\n").join("\n");
  return { blocks, srt: file("srt"), vtt: "WEBVTT\n\n" + file("vtt") };
}

export class CaptionEditError extends Error {}

/** Only edited slots are replaced. Source range and media identity are immutable. */
export function reviseSubtitles(original: CaptionSlot[], edits: CaptionEdit[]) {
  if (!Array.isArray(edits) || edits.length > original.length) throw new CaptionEditError("请核对要修改的分镜");
  const valid = new Set(original.map(s => s.shotId));
  const byId = new Map<number, CaptionEdit>();
  for (const edit of edits) {
    if (!edit || !Number.isSafeInteger(edit.shotId) || !valid.has(edit.shotId) || byId.has(edit.shotId) ||
        (edit.text === undefined && edit.price === undefined) ||
        Object.keys(edit).some(key => !["shotId", "text", "price"].includes(key))) {
      throw new CaptionEditError("请检查分镜编号，每个镜头只能修改一次字幕或价格");
    }
    for (const [value, max] of [[edit.text, 1000], [edit.price, 80]] as const) {
      if (value !== undefined && (typeof value !== "string" || value.length > max || value.includes("\0"))) {
        throw new CaptionEditError("请检查字幕和价格的格式或长度");
      }
    }
    byId.set(edit.shotId, edit);
  }
  const changes: Array<{
    shotId: number; startMs: number; endMs: number; oldText: string; newText: string;
    oldCaption: string; newCaption: string; oldPrice: string; newPrice: string;
  }> = [];
  const slots = original.map(slot => {
    const edit = byId.get(slot.shotId);
    if (!edit) return slot;
    const text = edit.text == null ? slot.text : stripPauseMarks(edit.text.replace(/[\r\n]+/g, " "));
    const price = edit.price == null ? slot.price : edit.price.replace(/[\r\n]+/g, " ").trim();
    if (text === slot.text && price === slot.price) return slot;
    const next = { ...slot, text, price };
    changes.push({
      shotId: slot.shotId, startMs: slot.startMs, endMs: slot.endMs,
      oldText: slotText(slot), newText: slotText(next),
      oldCaption: slot.text, newCaption: text, oldPrice: slot.price, newPrice: price,
    });
    return next;
  });
  return {
    slots,
    diff: {
      schema: "clipforge.revision-diff.v1", changes, affectedShotIds: changes.map(c => c.shotId),
      reusableVideoShotIds: slots.filter(s => s.source !== "image").map(s => s.shotId),
      reusableImageShotIds: slots.filter(s => s.source === "image").map(s => s.shotId),
      compositionFallbackShotIds: slots.filter(s => s.source === "composition").map(s => s.shotId),
      estimatedAdditionalModelCostUsd: 0, estimatedAdditionalModelCost: "$0.00", videoGenerationRequests: 0,
    },
  };
}
