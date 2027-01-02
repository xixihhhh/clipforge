// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildNleOtio, hasLeakedHostPath, normalizeNleTimeline, type NormalizedNleTimeline } from "@/lib/nle-export";
import {
  applyTimelinePatch,
  CUTBRIDGE_PATCH_SCHEMA,
  hashNormalizedTimeline,
  normalizeTimelinePatch,
  TIMELINE_PATCH_SCHEMA,
  TimelinePatchError,
} from "@/lib/timeline-patch";

function makeSampleTimeline(): NormalizedNleTimeline {
  return normalizeNleTimeline({
    projectId: "proj-patch-1",
    projectName: "CutBridge Interop Demo",
    fps: 30,
    width: 1080,
    height: 1920,
    portable: true,
    clips: [
      { id: "shot-1", shotId: 1, name: "Hook", path: "/Users/secret/shot-1.mp4", durationSec: 3, hasAudio: true },
      { id: "shot-2", shotId: 2, name: "Demo", path: "/Users/secret/shot-2.mp4", durationSec: 4, hasAudio: true },
      { id: "shot-3", shotId: 3, name: "CTA", path: "/Users/secret/shot-3.mp4", durationSec: 3, hasAudio: true },
    ],
    audioClips: [
      { id: "bgm-1", name: "BGM", role: "music", path: "/tmp/bgm.mp3", startSec: 0, durationSec: 10, volumeDb: -12 },
    ],
    captions: [
      { id: "cap-1", startSec: 0, endSec: 3, text: "开场 3 秒钩子" },
      { id: "cap-2", startSec: 3, endSec: 7, text: "核心功能演示" },
      { id: "cap-3", startSec: 7, endSec: 10, text: "点击下单" },
    ],
    markers: [
      { timeSec: 0, name: "Shot 1 · hook", color: "YELLOW" },
      { timeSec: 3, name: "Shot 2 · demo", color: "YELLOW" },
      { timeSec: 7, name: "Shot 3 · cta", color: "YELLOW" },
    ],
    exportedAt: "2027-01-02T00:00:00.000Z",
  });
}

describe("timeline-patch non-destructive engine (CutBridge v0.9.0 interop)", () => {
  it("applies and losslessly undoes ripple_delete (by clipId and by time range)", () => {
    const base = makeSampleTimeline();
    const baseHash = hashNormalizedTimeline(base);

    // 1) Delete middle clip shot-2 (4s = 120f) and verify ripple shift of shot-3 + captions + markers
    const deleted = applyTimelinePatch(base, {
      schema: TIMELINE_PATCH_SCHEMA,
      patchId: "p-ripple-1",
      ops: [{ op: "ripple_delete", clipId: "shot-2", reason: "Cut redundant demo" }],
    });
    expect(deleted.beforeHash).toBe(baseHash);
    expect(deleted.afterHash).not.toBe(baseHash);
    expect(deleted.timeline.clips.map((c) => [c.id, c.timelineStartFrame, c.durationFrames])).toEqual([
      ["shot-1", 0, 90],
      ["shot-3", 90, 90],
    ]);
    expect(deleted.timeline.totalFrames).toBe(180);
    expect(deleted.timeline.durationSec).toBe(6);
    expect(deleted.timeline.captions.map((c) => [c.id, c.startSec, c.endSec])).toEqual([
      ["cap-1", 0, 3],
      ["cap-3", 3, 6],
    ]);
    expect(deleted.summary.framesDelta).toBe(-120);

    // Exact lossless undo
    const undone = applyTimelinePatch(deleted.timeline, deleted.inversePatch);
    expect(undone.afterHash).toBe(baseHash);
    expect(undone.timeline.clips).toEqual(base.clips);
    expect(undone.timeline.captions).toEqual(base.captions);
    expect(undone.timeline.markers).toEqual(base.markers);

    // 2) Range-based ripple_delete inside shot-2 (4.0s .. 5.5s)
    const rangeDeleted = applyTimelinePatch(base, {
      schema: CUTBRIDGE_PATCH_SCHEMA,
      patch_id: "cb-ripple-range",
      operations: [{ op: "ripple_delete", start_sec: 4, end_sec: 5.5 }],
    });
    expect(rangeDeleted.timeline.totalFrames).toBe(255); // 300 - 45
    const rangeUndone = applyTimelinePatch(rangeDeleted.timeline, rangeDeleted.inversePatch);
    expect(rangeUndone.afterHash).toBe(baseHash);
  });

  it("applies and losslessly undoes split_at with exact frame continuity", () => {
    const base = makeSampleTimeline();
    const baseHash = hashNormalizedTimeline(base);

    const split = applyTimelinePatch(base, {
      schema: CUTBRIDGE_PATCH_SCHEMA,
      patch_id: "cb-split-1",
      ops: [{ op: "split_at", clip_id: "shot-2", at_sec: 5.0, left_id: "shot-2a", right_id: "shot-2b" }],
    });

    expect(split.timeline.clips).toHaveLength(4);
    expect(split.timeline.clips[1]).toMatchObject({
      id: "shot-2a",
      timelineStartFrame: 90,
      durationFrames: 60,
      sourceStartFrame: 0,
    });
    expect(split.timeline.clips[2]).toMatchObject({
      id: "shot-2b",
      timelineStartFrame: 150,
      durationFrames: 60,
      sourceStartFrame: 60,
    });
    expect(split.timeline.totalFrames).toBe(300);
    expect(split.inversePatch.ops[0].op).toBe("merge_split");

    const undone = applyTimelinePatch(split.timeline, split.inversePatch);
    expect(undone.afterHash).toBe(baseHash);
    expect(undone.timeline.clips).toEqual(base.clips);
  });

  it("applies and losslessly undoes replace_shot (preserving duration and rippling duration) with zero host path leakage", () => {
    const base = makeSampleTimeline();
    const baseHash = hashNormalizedTimeline(base);

    // Replace shot-2 with a 5s retake and allow ripple (preserveDuration: false)
    const replaced = applyTimelinePatch(base, {
      schema: TIMELINE_PATCH_SCHEMA,
      patchId: "p-replace-1",
      ops: [
        {
          op: "replace_shot",
          shotId: 2,
          preserveDuration: false,
          replacement: {
            name: "Demo Retake (LTX-2.5 Pro)",
            path: "/Users/attacker/private/retake-2.mp4",
            durationSec: 5,
            sha256: "a".repeat(64),
          },
        },
      ],
    });

    expect(replaced.timeline.clips[1].mediaPath).toBe(`media/${"a".repeat(64)}/retake-2.mp4`);
    expect(replaced.timeline.clips[1].durationFrames).toBe(150);
    expect(replaced.timeline.clips[2].timelineStartFrame).toBe(240);
    expect(replaced.timeline.totalFrames).toBe(330);
    expect(hasLeakedHostPath(buildNleOtio(replaced.timeline))).toBe(false);

    const undone = applyTimelinePatch(replaced.timeline, replaced.inversePatch);
    expect(undone.afterHash).toBe(baseHash);
    expect(undone.timeline.clips).toEqual(base.clips);
  });

  it("applies and losslessly undoes attach_dub_track (muting source audio & ducking BGM)", () => {
    const base = makeSampleTimeline();
    const baseHash = hashNormalizedTimeline(base);

    const dubbed = applyTimelinePatch(base, {
      schema: CUTBRIDGE_PATCH_SCHEMA,
      patch_id: "cb-dub-ja",
      ops: [
        {
          op: "attach_dub_track",
          track_id: "dub-ja-main",
          language: "ja",
          path: "C:\\Users\\alice\\voice\\dub-ja.wav",
          start_sec: 0,
          duration_sec: 10,
          volume_db: -1,
          mute_source_audio: true,
          duck_music_db: -6,
        },
      ],
    });

    expect(dubbed.timeline.clips.every((c) => c.hasAudio === false)).toBe(true);
    expect(dubbed.timeline.audioClips).toHaveLength(2);
    expect(dubbed.timeline.audioClips[0].volumeDb).toBe(-18); // -12 + (-6)
    expect(dubbed.timeline.audioClips[1]).toMatchObject({
      id: "dub-ja-main",
      role: "dialogue",
      mediaPath: "media/dub-ja.wav",
      volumeDb: -1,
    });
    expect(dubbed.inversePatch.ops[0].op).toBe("detach_dub_track");
    expect(hasLeakedHostPath(buildNleOtio(dubbed.timeline))).toBe(false);

    const undone = applyTimelinePatch(dubbed.timeline, dubbed.inversePatch);
    expect(undone.afterHash).toBe(baseHash);
    expect(undone.timeline.clips.every((c) => c.hasAudio === true)).toBe(true);
    expect(undone.timeline.audioClips).toEqual(base.audioClips);
    expect(undone.timeline.markers).toEqual(base.markers);
  });

  it("applies and losslessly undoes all apply_qc_fix remediations and multi-op compound patches", () => {
    const base = makeSampleTimeline();
    const baseHash = hashNormalizedTimeline(base);

    // Compound patch combining all 5 atomic ops in one transaction
    const compound = applyTimelinePatch(base, {
      schema: TIMELINE_PATCH_SCHEMA,
      patchId: "p-compound-5ops",
      actor: "mcp",
      ops: [
        { op: "split_at", clipId: "shot-2", atSec: 5.0, leftId: "shot-2a", rightId: "shot-2b" },
        {
          op: "replace_shot",
          clipId: "shot-2b",
          replacement: { path: "media/shot-2b-clean.mp4", name: "Demo B Clean" },
        },
        { op: "ripple_delete", clipId: "shot-1" },
        {
          op: "attach_dub_track",
          language: "en",
          path: "media/dub-en.wav",
          muteSourceAudio: true,
          duckMusicDb: -4,
        },
        { op: "apply_qc_fix", fix: "trim_tail_freeze", clipId: "shot-3", trimSec: 0.5 },
        { op: "apply_qc_fix", fix: "normalize_loudness", targetLufs: -14, gainDb: 2 },
        { op: "apply_qc_fix", fix: "clamp_safe_zone", platform: "douyin" },
      ],
    });

    expect(compound.summary.appliedOpsCount).toBe(7);
    expect(compound.summary.opsApplied).toEqual([
      "split_at",
      "replace_shot",
      "ripple_delete",
      "attach_dub_track",
      "apply_qc_fix:trim_tail_freeze",
      "apply_qc_fix:normalize_loudness",
      "apply_qc_fix:clamp_safe_zone",
    ]);
    expect(compound.afterHash).not.toBe(baseHash);
    expect(compound.timeline.markers.some((m) => m.name.includes("Trimmed Tail Freeze"))).toBe(true);
    expect(compound.timeline.markers.some((m) => m.name.includes("EBU R128"))).toBe(true);
    expect(compound.timeline.markers.some((m) => m.name.includes("Safe-Zone Clamped"))).toBe(true);

    // Undoing the entire 7-op compound patch restores exact original timeline bit-for-bit!
    const undone = applyTimelinePatch(compound.timeline, compound.inversePatch);
    expect(undone.afterHash).toBe(baseHash);
    expect(undone.timeline.clips).toEqual(base.clips);
    expect(undone.timeline.audioClips).toEqual(base.audioClips);
    expect(undone.timeline.captions).toEqual(base.captions);
    expect(undone.timeline.markers).toEqual(base.markers);
    expect(undone.timeline.totalFrames).toBe(base.totalFrames);

    // Also test drop_black_frames QC fix + undo
    const blackFixed = applyTimelinePatch(base, {
      schema: TIMELINE_PATCH_SCHEMA,
      patchId: "p-black-1",
      ops: [{ op: "apply_qc_fix", fix: "drop_black_frames", startSec: 0, endSec: 0.5 }],
    });
    expect(blackFixed.timeline.totalFrames).toBe(285);
    expect(applyTimelinePatch(blackFixed.timeline, blackFixed.inversePatch).afterHash).toBe(baseHash);
  });

  it("rejects malformed patches, out-of-bounds splits, and unknown clips with typed TimelinePatchError", () => {
    const base = makeSampleTimeline();

    expect(() => normalizeTimelinePatch({ ops: [] })).toThrow(TimelinePatchError);
    expect(() => applyTimelinePatch(base, { ops: [{ op: "unknown_op" }] })).toThrow(TimelinePatchError);
    expect(() => applyTimelinePatch(base, { ops: [{ op: "split_at", clipId: "shot-1", atSec: 3.0 }] })).toThrow(
      TimelinePatchError,
    );
    expect(() => applyTimelinePatch(base, { ops: [{ op: "ripple_delete", clipId: "shot-999" }] })).toThrow(
      TimelinePatchError,
    );
    expect(() =>
      applyTimelinePatch(base, { ops: [{ op: "apply_qc_fix", fix: "trim_tail_freeze", clipId: "shot-1", trimSec: 5 }] }),
    ).toThrow(TimelinePatchError);
  });
});
