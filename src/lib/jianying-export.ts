/**
 * Jianying / CapCut Editable Draft Exporter.
 *
 * Generates standard Jianying/CapCut editable draft bundles (`draft_content.json` +
 * `draft_meta_info.json`) with microsecond timestamps, video segments, voiceover audio track,
 * BGM track with volume ducking metadata & keyframes, and editable caption text track.
 */
import { mkdir, writeFile } from "fs/promises";
import { basename, join } from "path";
import { slotText, type CaptionSlot } from "./subtitle-export";

export const JIANYING_TIMEBASE_US = 1_000_000;

export interface JianyingVideoClipInput {
  kind?: "video" | "photo";
  id?: string;
  name?: string;
  path: string;
  /** Clip duration on the output timeline, in seconds. */
  durationSec: number;
  /** Optional start offset inside the source file, in seconds (default 0). */
  sourceStartSec?: number;
  /** Optional explicit timeline placement start, in seconds (defaults to sequential cursor). */
  timelineStartSec?: number;
  width?: number;
  height?: number;
  speed?: number;
  volume?: number;
  hasAudio?: boolean;
}

export interface JianyingVoiceoverInput {
  id?: string;
  name?: string;
  path: string;
  startSec: number;
  durationSec: number;
  sourceStartSec?: number;
  volume?: number;
}

export interface JianyingBgmDuckingConfig {
  enabled?: boolean;
  /** Normal BGM linear volume 0..1 when no voiceover is speaking (default 0.35). */
  baseVolume?: number;
  /** Ducked BGM linear volume 0..1 during voiceover windows (default 0.12). */
  duckedVolume?: number;
  /** Ducking attenuation in dB (computed if omitted). */
  duckDb?: number;
  /** Attack/release fade margin around each voiceover window, in seconds (default 0.15). */
  fadeSec?: number;
}

export interface JianyingBgmInput {
  id?: string;
  name?: string;
  path: string;
  /** Optional BGM duration in seconds (defaults to full timeline duration). */
  durationSec?: number;
  startSec?: number;
  volume?: number;
  loop?: boolean;
  ducking?: JianyingBgmDuckingConfig;
}

export interface JianyingCaptionInput {
  id?: string;
  text: string;
  startSec: number;
  endSec: number;
  fontSize?: number;
  color?: string;
}

export interface JianyingDraftInput {
  draftId?: string;
  draftName: string;
  fps?: number;
  width?: number;
  height?: number;
  aspectRatio?: string;
  draftRootPath?: string;
  draftFoldPath?: string;
  /** Optional fixed creation/modification timestamp in microseconds (useful for deterministic tests). */
  nowMicros?: number;
  clips: JianyingVideoClipInput[];
  voiceovers?: JianyingVoiceoverInput[];
  bgm?: JianyingBgmInput | null;
  captions?: JianyingCaptionInput[];
}

export interface JianyingTimeRangeUs {
  start: number;
  duration: number;
}

export interface JianyingDuckingWindowUs {
  start: number;
  duration: number;
  target_volume: number;
}

export interface JianyingDuckingMetadata {
  enabled: boolean;
  base_volume: number;
  ducked_volume: number;
  duck_db: number;
  fade_us: number;
  windows: JianyingDuckingWindowUs[];
}

export interface JianyingKeyframeValue {
  id: string;
  time_offset: number;
  values: number[];
  curveType: "Line";
}

export interface JianyingKeyframeList {
  id: string;
  material_id: string;
  property_type: "KFTypeVolume";
  keyframe_list: JianyingKeyframeValue[];
}

export interface JianyingSegment {
  id: string;
  material_id: string;
  target_timerange: JianyingTimeRangeUs;
  source_timerange: JianyingTimeRangeUs;
  speed: number;
  volume: number;
  visible: boolean;
  render_index: number;
  extra_material_refs: string[];
  common_keyframes: JianyingKeyframeList[];
  clip?: {
    alpha: number;
    flip: { horizontal: boolean; vertical: boolean };
    rotation: number;
    scale: { x: number; y: number };
    transform: { x: number; y: number };
  };
  ducking?: JianyingDuckingMetadata;
}

export interface JianyingTrack {
  id: string;
  type: "video" | "audio" | "text";
  name: string;
  attribute: number;
  flag: number;
  segments: JianyingSegment[];
}

export interface JianyingDraftContent {
  id: string;
  name: string;
  version: number;
  new_version: string;
  fps: number;
  duration: number;
  create_time: number;
  update_time: number;
  canvas_config: {
    width: number;
    height: number;
    ratio: string;
  };
  platform: {
    os: string;
    os_version: string;
    app_id: number;
    app_version: string;
    app_source: string;
  };
  materials: {
    videos: Array<{
      id: string;
      type: "video" | "photo";
      path: string;
      material_name: string;
      duration: number;
      width: number;
      height: number;
      has_audio: boolean;
      source_platform: number;
    }>;
    audios: Array<{
      id: string;
      type: "music" | "voiceover";
      category_name: "voiceover" | "bgm";
      name: string;
      path: string;
      duration: number;
      volume_ducking?: JianyingDuckingMetadata;
    }>;
    texts: Array<{
      id: string;
      type: "subtitle";
      content: string;
      base_content: string;
      font_size: number;
      text_color: string;
      alignment: number;
    }>;
    speeds: Array<{
      id: string;
      curve_speed: null;
      mode: number;
      speed: number;
      type: "speed";
    }>;
    canvases: unknown[];
    sound_channel_mappings: unknown[];
    vocal_separations: unknown[];
    beats: unknown[];
    stickers: unknown[];
    transitions: unknown[];
    effects: unknown[];
  };
  tracks: JianyingTrack[];
  extra_info: {
    generator: "clipforge";
    schema: "jianying-draft-v1";
  };
}

export interface JianyingDraftMetaInfo {
  draft_id: string;
  draft_name: string;
  draft_fold_path: string;
  draft_root_path: string;
  draft_removable_storage_device: string;
  draft_is_invisible: boolean;
  tm_draft_create: number;
  tm_draft_modified: number;
  tm_duration: number;
  draft_timeline_materials_size_: number;
  draft_materials: Array<{
    type: number;
    value: Array<{
      id: string;
      file_Path: string;
      extra_info: string;
      duration: number;
      type: number;
      metetype: string;
    }>;
  }>;
}

export interface JianyingDraftBundle {
  draftId: string;
  draftName: string;
  durationUs: number;
  fps: number;
  width: number;
  height: number;
  draftContent: JianyingDraftContent;
  draftMetaInfo: JianyingDraftMetaInfo;
  summary: {
    videoSegments: number;
    voiceoverSegments: number;
    bgmSegments: number;
    captionSegments: number;
    bgmDuckingEnabled: boolean;
    bgmDuckingWindows: number;
  };
}

export interface WrittenJianyingDraft {
  outDir: string;
  contentPath: string;
  metaPath: string;
  draft: JianyingDraftBundle;
}

export function secondsToMicros(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * JIANYING_TIMEBASE_US);
}

function clampUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, Number(value.toFixed(4))));
}

function makeDeterministicIdFactory(prefix: string) {
  let seq = 0;
  return (tag: string, explicit?: string): string => {
    if (explicit && explicit.trim()) return explicit.trim();
    seq += 1;
    return `${prefix}-${tag}-${String(seq).padStart(4, "0")}`;
  };
}

function buildTextContentPayload(text: string, fontSize: number, colorHex: string): string {
  const cleanColor = /^#[0-9a-fA-F]{6}$/.test(colorHex) ? colorHex : "#FFFFFF";
  const r = Number.parseInt(cleanColor.slice(1, 3), 16) / 255;
  const g = Number.parseInt(cleanColor.slice(3, 5), 16) / 255;
  const b = Number.parseInt(cleanColor.slice(5, 7), 16) / 255;
  return JSON.stringify({
    text,
    styles: [
      {
        fill: { content: { solid: { color: [r, g, b] } } },
        font: { id: "", path: "" },
        range: [0, text.length],
        size: fontSize,
      },
    ],
  });
}

function buildBgmDucking(
  bgm: JianyingBgmInput,
  bgmStartUs: number,
  bgmDurationUs: number,
  voiceoverRangesUs: JianyingTimeRangeUs[],
  nextId: (tag: string) => string,
  materialId: string,
): { metadata: JianyingDuckingMetadata; keyframes: JianyingKeyframeList[] } {
  const cfg = bgm.ducking ?? {};
  const enabled = cfg.enabled !== false && voiceoverRangesUs.length > 0;
  const baseVolume = clampUnit(cfg.baseVolume ?? bgm.volume ?? 0.35, 0.35);
  const duckedVolume = clampUnit(cfg.duckedVolume ?? Math.min(baseVolume, 0.12), 0.12);
  const duckDb =
    typeof cfg.duckDb === "number" && Number.isFinite(cfg.duckDb)
      ? Number(cfg.duckDb.toFixed(2))
      : baseVolume > 0 && duckedVolume > 0
        ? Number((20 * Math.log10(duckedVolume / baseVolume)).toFixed(2))
        : -12;
  const fadeUs = secondsToMicros(cfg.fadeSec ?? 0.15);

  const bgmEndUs = bgmStartUs + bgmDurationUs;
  const windows: JianyingDuckingWindowUs[] = [];

  if (enabled) {
    const sorted = [...voiceoverRangesUs].sort((a, b) => a.start - b.start);
    for (const vo of sorted) {
      const start = Math.max(bgmStartUs, vo.start);
      const end = Math.min(bgmEndUs, vo.start + vo.duration);
      if (end <= start) continue;
      const last = windows[windows.length - 1];
      if (last && start <= last.start + last.duration + fadeUs * 2) {
        last.duration = Math.max(last.duration, end - last.start);
      } else {
        windows.push({ start, duration: end - start, target_volume: duckedVolume });
      }
    }
  }

  const keyframeList: JianyingKeyframeValue[] = [];
  if (enabled && windows.length > 0) {
    for (const w of windows) {
      const relStart = Math.max(0, w.start - bgmStartUs);
      const relEnd = Math.min(bgmDurationUs, w.start + w.duration - bgmStartUs);
      const fadeInAt = Math.max(0, relStart - fadeUs);
      const fadeOutAt = Math.min(bgmDurationUs, relEnd + fadeUs);

      keyframeList.push(
        { id: nextId("kf"), time_offset: fadeInAt, values: [baseVolume], curveType: "Line" },
        { id: nextId("kf"), time_offset: relStart, values: [duckedVolume], curveType: "Line" },
        { id: nextId("kf"), time_offset: relEnd, values: [duckedVolume], curveType: "Line" },
        { id: nextId("kf"), time_offset: fadeOutAt, values: [baseVolume], curveType: "Line" },
      );
    }
  }

  const metadata: JianyingDuckingMetadata = {
    enabled: enabled && windows.length > 0,
    base_volume: baseVolume,
    ducked_volume: duckedVolume,
    duck_db: duckDb,
    fade_us: fadeUs,
    windows,
  };

  const keyframes: JianyingKeyframeList[] =
    keyframeList.length > 0
      ? [
          {
            id: nextId("kflist"),
            material_id: materialId,
            property_type: "KFTypeVolume",
            keyframe_list: keyframeList,
          },
        ]
      : [];

  return { metadata, keyframes };
}

function makeCaption(cap: JianyingCaptionInput, nextId: ReturnType<typeof makeDeterministicIdFactory>) {
  const text = (cap.text || "").trim();
  if (!text) return;
  const startUs = secondsToMicros(cap.startSec);
  const endUs = secondsToMicros(cap.endSec);
  const durationUs = endUs - startUs;
  if (durationUs <= 0) return;

  const fontSize =
    typeof cap.fontSize === "number" && Number.isFinite(cap.fontSize) && cap.fontSize > 0 ? cap.fontSize : 8;
  const textColor = cap.color?.trim() || "#FFFFFF";
  const materialId = nextId("txt", cap.id);

  const material: JianyingDraftContent["materials"]["texts"][number] = {
    id: materialId,
    type: "subtitle",
    content: buildTextContentPayload(text, fontSize, textColor),
    base_content: text,
    font_size: fontSize,
    text_color: textColor,
    alignment: 1,
  };
  const segment: JianyingSegment = {
    id: nextId("txtseg"),
    material_id: materialId,
    target_timerange: { start: startUs, duration: durationUs },
    source_timerange: { start: 0, duration: durationUs },
    speed: 1.0,
    volume: 1.0,
    visible: true,
    render_index: 14000,
    extra_material_refs: [],
    common_keyframes: [],
    clip: {
      alpha: 1.0,
      flip: { horizontal: false, vertical: false },
      rotation: 0.0,
      scale: { x: 1.0, y: 1.0 },
      transform: { x: 0.0, y: -0.75 },
    },
  };
  return { material, segment, endUs };
}

/**
 * Build a complete Jianying / CapCut editable draft bundle (`draft_content.json` + `draft_meta_info.json`).
 */
export function buildClipForgeJianyingDraft(input: JianyingDraftInput): JianyingDraftBundle {
  if (!Array.isArray(input.clips) || input.clips.length === 0) {
    throw new Error("Jianying draft export requires at least one video clip");
  }

  const draftId = input.draftId?.trim() || crypto.randomUUID().toUpperCase();
  const draftName = (input.draftName || "ClipForge Draft").trim();
  const fps =
    typeof input.fps === "number" && Number.isFinite(input.fps) && input.fps >= 1 && input.fps <= 240
      ? Number(input.fps.toFixed(3))
      : 30;
  const width =
    typeof input.width === "number" && Number.isFinite(input.width) && input.width > 0
      ? Math.round(input.width)
      : 1080;
  const height =
    typeof input.height === "number" && Number.isFinite(input.height) && input.height > 0
      ? Math.round(input.height)
      : 1920;
  const ratio = input.aspectRatio?.trim() || (width === height ? "1:1" : width < height ? "9:16" : "16:9");
  const nowMicros =
    typeof input.nowMicros === "number" && Number.isFinite(input.nowMicros)
      ? Math.round(input.nowMicros)
      : Date.now() * 1000;

  const nextId = makeDeterministicIdFactory(draftId.slice(0, 8).toLowerCase());

  const videos: JianyingDraftContent["materials"]["videos"] = [];
  const audios: JianyingDraftContent["materials"]["audios"] = [];
  const texts: JianyingDraftContent["materials"]["texts"] = [];
  const speeds: JianyingDraftContent["materials"]["speeds"] = [];
  const tracks: JianyingTrack[] = [];

  // 1. Video track
  const videoSegments: JianyingSegment[] = [];
  let timelineCursorUs = 0;

  for (const clip of input.clips) {
    const durationUs = Math.max(secondsToMicros(clip.durationSec), 100_000);
    const speed =
      typeof clip.speed === "number" && Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1.0;
    const sourceStartUs = secondsToMicros(clip.sourceStartSec ?? 0);
    const sourceDurationUs = Math.max(Math.round(durationUs * speed), durationUs);
    const targetStartUs =
      typeof clip.timelineStartSec === "number" && Number.isFinite(clip.timelineStartSec)
        ? secondsToMicros(clip.timelineStartSec)
        : timelineCursorUs;

    const materialId = nextId("vid", clip.id);
    const speedId = nextId("spd");
    const segId = nextId("vseg");

    videos.push({
      id: materialId,
      type: clip.kind ?? "video",
      path: clip.path,
      material_name: clip.name?.trim() || basename(clip.path) || "clip.mp4",
      duration: sourceStartUs + sourceDurationUs,
      width: clip.width ?? width,
      height: clip.height ?? height,
      has_audio: clip.hasAudio ?? true,
      source_platform: 0,
    });
    speeds.push({
      id: speedId,
      curve_speed: null,
      mode: 0,
      speed,
      type: "speed",
    });
    videoSegments.push({
      id: segId,
      material_id: materialId,
      target_timerange: { start: targetStartUs, duration: durationUs },
      source_timerange: { start: sourceStartUs, duration: sourceDurationUs },
      speed,
      volume: clampUnit(clip.volume ?? 1.0, 1.0),
      visible: true,
      render_index: 0,
      extra_material_refs: [speedId],
      common_keyframes: [],
      clip: {
        alpha: 1.0,
        flip: { horizontal: false, vertical: false },
        rotation: 0.0,
        scale: { x: 1.0, y: 1.0 },
        transform: { x: 0.0, y: 0.0 },
      },
    });

    timelineCursorUs = Math.max(timelineCursorUs, targetStartUs + durationUs);
  }

  tracks.push({
    id: nextId("trk-video"),
    type: "video",
    name: "video",
    attribute: 0,
    flag: 0,
    segments: videoSegments,
  });

  // 2. Voiceover audio track
  const voiceoverSegments: JianyingSegment[] = [];
  const voiceoverRangesUs: JianyingTimeRangeUs[] = [];
  for (const vo of input.voiceovers ?? []) {
    const startUs = secondsToMicros(vo.startSec);
    const durationUs = secondsToMicros(vo.durationSec);
    if (durationUs <= 0 || !vo.path.trim()) continue;
    const sourceStartUs = secondsToMicros(vo.sourceStartSec ?? 0);
    const materialId = nextId("vo", vo.id);
    const speedId = nextId("spd");

    audios.push({
      id: materialId,
      type: "voiceover",
      category_name: "voiceover",
      name: vo.name?.trim() || basename(vo.path) || "voiceover.mp3",
      path: vo.path,
      duration: sourceStartUs + durationUs,
    });
    speeds.push({
      id: speedId,
      curve_speed: null,
      mode: 0,
      speed: 1.0,
      type: "speed",
    });
    voiceoverSegments.push({
      id: nextId("voseg"),
      material_id: materialId,
      target_timerange: { start: startUs, duration: durationUs },
      source_timerange: { start: sourceStartUs, duration: durationUs },
      speed: 1.0,
      volume: clampUnit(vo.volume ?? 1.0, 1.0),
      visible: true,
      render_index: 0,
      extra_material_refs: [speedId],
      common_keyframes: [],
    });
    voiceoverRangesUs.push({ start: startUs, duration: durationUs });
    timelineCursorUs = Math.max(timelineCursorUs, startUs + durationUs);
  }

  if (voiceoverSegments.length > 0) {
    tracks.push({
      id: nextId("trk-vo"),
      type: "audio",
      name: "voiceover",
      attribute: 0,
      flag: 0,
      segments: voiceoverSegments,
    });
  }

  // 3. BGM track (with volume ducking metadata & keyframes)
  const bgmSegments: JianyingSegment[] = [];
  let bgmDuckingEnabled = false;
  let bgmDuckingWindows = 0;

  if (input.bgm && input.bgm.path.trim()) {
    const bgmStartUs = secondsToMicros(input.bgm.startSec ?? 0);
    const bgmDurationUs =
      typeof input.bgm.durationSec === "number" && Number.isFinite(input.bgm.durationSec) && input.bgm.durationSec > 0
        ? secondsToMicros(input.bgm.durationSec)
        : Math.max(timelineCursorUs - bgmStartUs, 100_000);
    const materialId = nextId("bgm", input.bgm.id);
    const speedId = nextId("spd");
    const ducking = buildBgmDucking(
      input.bgm,
      bgmStartUs,
      bgmDurationUs,
      voiceoverRangesUs,
      nextId,
      materialId,
    );

    bgmDuckingEnabled = ducking.metadata.enabled;
    bgmDuckingWindows = ducking.metadata.windows.length;

    audios.push({
      id: materialId,
      type: "music",
      category_name: "bgm",
      name: input.bgm.name?.trim() || basename(input.bgm.path) || "bgm.mp3",
      path: input.bgm.path,
      duration: bgmDurationUs,
      volume_ducking: ducking.metadata,
    });
    speeds.push({
      id: speedId,
      curve_speed: null,
      mode: 0,
      speed: 1.0,
      type: "speed",
    });
    bgmSegments.push({
      id: nextId("bgmseg"),
      material_id: materialId,
      target_timerange: { start: bgmStartUs, duration: bgmDurationUs },
      source_timerange: { start: 0, duration: bgmDurationUs },
      speed: 1.0,
      volume: ducking.metadata.base_volume,
      visible: true,
      render_index: 0,
      extra_material_refs: [speedId],
      common_keyframes: ducking.keyframes,
      ducking: ducking.metadata,
    });
    tracks.push({
      id: nextId("trk-bgm"),
      type: "audio",
      name: "bgm",
      attribute: 0,
      flag: 0,
      segments: bgmSegments,
    });
  }

  // 4. Editable caption text track
  const captionSegments: JianyingSegment[] = [];
  for (const cap of input.captions ?? []) {
    const caption = makeCaption(cap, nextId);
    if (!caption) continue;
    texts.push(caption.material);
    captionSegments.push(caption.segment);
    const { endUs } = caption;
    timelineCursorUs = Math.max(timelineCursorUs, endUs);
  }

  if (captionSegments.length > 0) {
    tracks.push({
      id: nextId("trk-txt"),
      type: "text",
      name: "captions",
      attribute: 0,
      flag: 0,
      segments: captionSegments,
    });
  }

  const draftContent: JianyingDraftContent = {
    id: draftId,
    name: draftName,
    version: 360000,
    new_version: "110.0.0",
    fps,
    duration: timelineCursorUs,
    create_time: Math.floor(nowMicros / JIANYING_TIMEBASE_US),
    update_time: Math.floor(nowMicros / JIANYING_TIMEBASE_US),
    canvas_config: { width, height, ratio },
    platform: {
      os: "mac",
      os_version: "14.0",
      app_id: 3704,
      app_version: "5.9.0",
      app_source: "lv",
    },
    materials: {
      videos,
      audios,
      texts,
      speeds,
      canvases: [],
      sound_channel_mappings: [],
      vocal_separations: [],
      beats: [],
      stickers: [],
      transitions: [],
      effects: [],
    },
    tracks,
    extra_info: {
      generator: "clipforge",
      schema: "jianying-draft-v1",
    },
  };

  const draftMetaInfo: JianyingDraftMetaInfo = {
    draft_id: draftId,
    draft_name: draftName,
    draft_fold_path: input.draftFoldPath ?? "",
    draft_root_path: input.draftRootPath ?? "",
    draft_removable_storage_device: "",
    draft_is_invisible: false,
    tm_draft_create: nowMicros,
    tm_draft_modified: nowMicros,
    tm_duration: timelineCursorUs,
    draft_timeline_materials_size_: videos.length + audios.length + texts.length,
    draft_materials: [
      {
        type: 0,
        value: videos.map((v) => ({
          id: v.id,
          file_Path: v.path,
          extra_info: v.material_name,
          duration: v.duration,
          type: 0,
          metetype: v.type,
        })),
      },
      {
        type: 3,
        value: audios.map((a) => ({
          id: a.id,
          file_Path: a.path,
          extra_info: a.name,
          duration: a.duration,
          type: 3,
          metetype: a.category_name,
        })),
      },
      {
        type: 8,
        value: texts.map((t) => ({
          id: t.id,
          file_Path: "",
          extra_info: t.base_content,
          duration: 0,
          type: 8,
          metetype: "text",
        })),
      },
    ],
  };

  return {
    draftId,
    draftName,
    durationUs: timelineCursorUs,
    fps,
    width,
    height,
    draftContent,
    draftMetaInfo,
    summary: {
      videoSegments: videoSegments.length,
      voiceoverSegments: voiceoverSegments.length,
      bgmSegments: bgmSegments.length,
      captionSegments: captionSegments.length,
      bgmDuckingEnabled,
      bgmDuckingWindows,
    },
  };
}

/** Patch only the named caption materials. Untouched segments, timing, video,
 * voice, music, automation and all their IDs survive unchanged. */
export function reviseJianyingCaptions(
  draft: Pick<JianyingDraftBundle, "draftContent" | "draftMetaInfo">, changed: CaptionSlot[],
) {
  if (!changed.length) return draft;
  const { draftContent: content, draftMetaInfo: meta } = draft;
  const track = content.tracks.find(t => t.type === "text" && t.name === "captions");
  const segments = new Map(track?.segments.map(s => [s.material_id, s]));
  const texts = new Map(content.materials.texts.map(t => [t.id, t]));
  const entries = new Map(meta.draft_materials.find(g => g.type === 8)?.value.map(v => [v.id, v]));
  for (const slot of changed) {
    const id = "caption-" + slot.shotId;
    const text = slotText(slot);
    const current = texts.get(id);
    if (!text) {
      segments.delete(id);
      texts.delete(id);
      entries.delete(id);
      continue;
    }
    if (current) {
      texts.set(id, { ...current, base_content: text, content: buildTextContentPayload(text, current.font_size, current.text_color) });
    } else {
      const item = makeCaption({ id, text, startSec: slot.startMs / 1000, endSec: slot.endMs / 1000 }, makeDeterministicIdFactory(id));
      if (!item) throw new Error("Invalid caption interval");
      segments.set(id, item.segment);
      texts.set(id, item.material);
    }
    entries.set(id, { id, extra_info: text, duration: 0, file_Path: "", type: 8, metetype: "text" });
  }
  const nextTrack: JianyingTrack = {
    id: content.id + "-captions", type: "text", name: "captions", attribute: 0, flag: 0, ...track,
    segments: [...segments.values()].sort((a, b) => a.target_timerange.start - b.target_timerange.start),
  };
  const tracks = content.tracks.filter(t => t !== track);
  if (nextTrack.segments.length) tracks.push(nextTrack);
  return {
    draftContent: { ...content, tracks, materials: { ...content.materials, texts: [...texts.values()] } },
    draftMetaInfo: { ...meta,
      draft_timeline_materials_size_: meta.draft_timeline_materials_size_ + texts.size - content.materials.texts.length,
      draft_materials: meta.draft_materials.map(g => g.type === 8 ? { ...g, value: [...entries.values()] } : g),
    },
  };
}

/**
 * Write `draft_content.json` and `draft_meta_info.json` to `outDir`.
 */
export async function writeClipForgeJianyingDraft(
  outDir: string,
  input: JianyingDraftInput,
): Promise<WrittenJianyingDraft> {
  const draft = buildClipForgeJianyingDraft({
    ...input,
    draftFoldPath: input.draftFoldPath ?? outDir,
  });
  await mkdir(outDir, { recursive: true });
  const contentPath = join(outDir, "draft_content.json");
  const metaPath = join(outDir, "draft_meta_info.json");
  await Promise.all([
    writeFile(contentPath, `${JSON.stringify(draft.draftContent, null, 2)}\n`, "utf-8"),
    writeFile(metaPath, `${JSON.stringify(draft.draftMetaInfo, null, 2)}\n`, "utf-8"),
  ]);
  return { outDir, contentPath, metaPath, draft };
}
