/**
 * Cross-Repo Unified `shot-manifest.json` v1.0 Importer & Exporter.
 *
 * Bridges ClipForge, HotClip (`hotclip`), and AI Short Drama (`dramake`) through a single
 * versioned interchange contract (`schema_version: "1.0"`).
 *
 * Pure validation/transform functions + optional file-write helper.
 */
import { mkdir, writeFile } from "fs/promises";
import { dirname } from "path";
import type { Shot } from "@/lib/db/schema";

export const SHOT_MANIFEST_SCHEMA_VERSION = "1.0" as const;

export type ShotManifestSourceTool = "clipforge" | "hotclip" | "dramake";

export type ShotManifestTrackKind = "video" | "audio" | "subtitle" | "overlay";

export interface ShotManifestTrack {
  id: string;
  kind: ShotManifestTrackKind;
  name?: string;
  role?: string;
  uri?: string;
  volume?: number;
  muted?: boolean;
  language?: string;
  metadata?: Record<string, unknown>;
}

export interface ShotManifestSubtitle {
  start_s: number;
  end_s: number;
  text: string;
  speaker?: string;
  language?: string;
}

export interface ShotManifestShot {
  id: string;
  title: string;
  source_uri: string;
  source_in_s: number;
  source_out_s: number;
  timeline_in_s: number;
  timeline_out_s: number;
  speed: number;
  transition_in: string | null;
  transition_out: string | null;
  prompt: string | null;
  hook: string | null;
  score: number | null;
  subtitles: ShotManifestSubtitle[];
}

export interface UnifiedShotManifest {
  schema_version: typeof SHOT_MANIFEST_SCHEMA_VERSION;
  source_tool: ShotManifestSourceTool;
  fps: number;
  aspect_ratio: string;
  tracks: ShotManifestTrack[];
  shots: ShotManifestShot[];
  project_id?: string;
  title?: string;
  created_at?: string;
  metadata?: Record<string, unknown>;
}

export interface ExportShotManifestInput {
  shots: Shot[];
  fps?: number;
  aspectRatio?: string;
  projectId?: string;
  title?: string;
  /** Optional map of shotId → media URI (video clip or generated asset path/URL). */
  sourceUriByShotId?: Record<number, string>;
  /** Optional per-shot quality/viral score map (shotId → 0..100 or 0..1). */
  scoreByShotId?: Record<number, number>;
  /** Optional explicit subtitles per shotId. */
  subtitlesByShotId?: Record<number, ShotManifestSubtitle[]>;
  /** Optional audio/overlay tracks to include alongside the default video/subtitle tracks. */
  voiceoverTrackUri?: string;
  bgmTrackUri?: string;
  extraTracks?: ShotManifestTrack[];
  createdAt?: string;
  metadata?: Record<string, unknown>;
}

export interface ImportedVoiceoverDraftItem {
  shotId: number;
  manifestShotId: string;
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
  language?: string;
}

export interface ImportedClipForgeDraft {
  schemaVersion: typeof SHOT_MANIFEST_SCHEMA_VERSION;
  sourceTool: ShotManifestSourceTool;
  fps: number;
  aspectRatio: string;
  totalDurationSec: number;
  tracks: ShotManifestTrack[];
  shots: Shot[];
  voiceovers: ImportedVoiceoverDraftItem[];
  warnings: string[];
}

export class ShotManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShotManifestError";
  }
}

const VALID_SOURCE_TOOLS = new Set<ShotManifestSourceTool>(["clipforge", "hotclip", "dramake"]);
const CANONICAL_TRACK_KINDS = new Set<ShotManifestTrackKind>([
  "video",
  "audio",
  "subtitle",
  "overlay",
]);
const AUDIO_TRACK_ALIASES = new Set(["audio", "voiceover", "bgm", "music", "sfx", "foley", "dialogue", "narration"]);
const SUBTITLE_TRACK_ALIASES = new Set(["subtitle", "subtitles", "caption", "captions", "text"]);
const OVERLAY_TRACK_ALIASES = new Set(["overlay", "overlays", "graphics", "sticker"]);
const NON_VIDEO_MEDIA_KINDS = new Set([
  ...AUDIO_TRACK_ALIASES,
  ...SUBTITLE_TRACK_ALIASES,
  ...OVERLAY_TRACK_ALIASES,
]);

function normalizeTrackKind(raw: unknown, fieldPath: string): { kind: ShotManifestTrackKind; inferredRole?: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { kind: "video" };
  }
  if (typeof raw !== "string") {
    throw new ShotManifestError(`${fieldPath} must be a string`);
  }
  const lowered = raw.trim().toLowerCase();
  if (lowered === "video" || lowered === "visual") return { kind: "video" };
  if (lowered === "audio") return { kind: "audio" };
  if (AUDIO_TRACK_ALIASES.has(lowered)) return { kind: "audio", inferredRole: lowered };
  if (SUBTITLE_TRACK_ALIASES.has(lowered)) return { kind: "subtitle" };
  if (OVERLAY_TRACK_ALIASES.has(lowered)) return { kind: "overlay" };
  if (CANONICAL_TRACK_KINDS.has(lowered as ShotManifestTrackKind)) {
    return { kind: lowered as ShotManifestTrackKind };
  }
  throw new ShotManifestError(`${fieldPath} "${raw}" is not supported`);
}

function getNonVideoFilterReason(
  rawShot: Record<string, unknown>,
  trackKindById: Map<string, ShotManifestTrackKind>,
): string | null {
  const rawMediaKind = rawShot.media_kind ?? rawShot.mediaKind ?? rawShot.media_type ?? rawShot.kind;
  if (typeof rawMediaKind === "string") {
    const mk = rawMediaKind.trim().toLowerCase();
    if (NON_VIDEO_MEDIA_KINDS.has(mk)) {
      return `media_kind=${mk}`;
    }
  }
  const rawTrackRef = rawShot.track_id ?? rawShot.trackId ?? rawShot.track;
  if (typeof rawTrackRef === "string" && rawTrackRef.trim()) {
    const trackKind = trackKindById.get(rawTrackRef.trim());
    if (trackKind && trackKind !== "video") {
      return `track "${rawTrackRef.trim()}" (${trackKind})`;
    }
  }
  return null;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mapClipForgeTransition(transition: Shot["transition"]): string | null {
  switch (transition) {
    case "direct_concat":
      return "cut";
    case "ffmpeg_fade":
      return "fade";
    case "ai_start_end":
      return "ai_start_end";
    case "ai_reference":
      return "ai_reference";
    default:
      return null;
  }
}

function mapManifestTransitionToClipForge(
  transitionIn: string | null,
  transitionOut: string | null,
): Shot["transition"] {
  const raw = (transitionOut || transitionIn || "").trim().toLowerCase();
  if (!raw || raw === "cut" || raw === "none" || raw === "direct_concat") return "direct_concat";
  if (raw === "ai_start_end") return "ai_start_end";
  if (raw === "ai_reference") return "ai_reference";
  return "ffmpeg_fade";
}

function inferClipForgeShotType(
  shot: ShotManifestShot,
  index: number,
  total: number,
  sourceTool: ShotManifestSourceTool,
): Shot["type"] {
  const titleLower = shot.title.toLowerCase();
  if (shot.hook || index === 0 || titleLower.includes("hook") || titleLower.includes("开场")) {
    return "hook";
  }
  if (
    titleLower.includes("cta") ||
    titleLower.includes("call to action") ||
    titleLower.includes("转化") ||
    (index === total - 1 && total > 1 && sourceTool !== "dramake")
  ) {
    return "cta";
  }
  if (titleLower.includes("pain") || titleLower.includes("痛点")) return "pain_point";
  if (titleLower.includes("reveal") || titleLower.includes("展示") || titleLower.includes("product")) {
    return "product_reveal";
  }
  if (titleLower.includes("proof") || titleLower.includes("review") || titleLower.includes("口碑")) {
    return "social_proof";
  }
  return "demo";
}

/**
 * Export ClipForge shots into a strict cross-repo `UnifiedShotManifest` v1.0 object.
 */
export function exportClipForgeShotManifest(input: ExportShotManifestInput): UnifiedShotManifest {
  if (!Array.isArray(input.shots) || input.shots.length === 0) {
    throw new ShotManifestError("Cannot export shot manifest: shots array must be non-empty");
  }

  const fps =
    typeof input.fps === "number" && Number.isFinite(input.fps) && input.fps > 0 && input.fps <= 240
      ? Number(input.fps.toFixed(3))
      : 30;
  const aspectRatio = (input.aspectRatio || "9:16").trim() || "9:16";

  let cursor = 0;
  const manifestShots: ShotManifestShot[] = input.shots.map((shot, idx) => {
    const duration = Number.isFinite(shot.duration) && shot.duration > 0 ? round3(shot.duration) : 3;
    const timelineIn = round3(cursor);
    const timelineOut = round3(cursor + duration);
    cursor = timelineOut;

    const refStart = shot.referenceCut?.start;
    const refEnd = shot.referenceCut?.end;
    const sourceIn =
      typeof refStart === "number" && Number.isFinite(refStart) && refStart >= 0 ? round3(refStart) : 0;
    const sourceOut =
      typeof refEnd === "number" && Number.isFinite(refEnd) && refEnd > sourceIn
        ? round3(refEnd)
        : round3(sourceIn + duration);

    const sourceUri =
      input.sourceUriByShotId?.[shot.shotId] ??
      shot.referenceCut?.segment?.path ??
      shot.referenceCut?.productImage ??
      "";

    const explicitSubs = input.subtitlesByShotId?.[shot.shotId];
    const subtitles: ShotManifestSubtitle[] =
      Array.isArray(explicitSubs) && explicitSubs.length > 0
        ? explicitSubs.map((s) => ({
            start_s: round3(s.start_s),
            end_s: round3(s.end_s),
            text: s.text,
            ...(s.speaker ? { speaker: s.speaker } : {}),
            ...(s.language ? { language: s.language } : {}),
          }))
        : shot.voiceover?.trim()
          ? [
              {
                start_s: timelineIn,
                end_s: timelineOut,
                text: shot.voiceover.trim(),
                ...(shot.dubLanguage ? { language: shot.dubLanguage } : {}),
              },
            ]
          : [];

    const hookText =
      shot.type === "hook"
        ? (shot.textOverlay?.text?.trim() || shot.voiceover?.trim() || null)
        : null;

    const scoreRaw = input.scoreByShotId?.[shot.shotId];
    const score = typeof scoreRaw === "number" && Number.isFinite(scoreRaw) ? scoreRaw : null;

    return {
      id: `shot-${String(shot.shotId ?? idx + 1).padStart(3, "0")}`,
      title: shot.description?.trim() || `Shot ${shot.shotId ?? idx + 1}`,
      source_uri: sourceUri,
      source_in_s: sourceIn,
      source_out_s: sourceOut,
      timeline_in_s: timelineIn,
      timeline_out_s: timelineOut,
      speed: 1,
      transition_in: idx === 0 ? null : mapClipForgeTransition(shot.transition),
      transition_out: idx === input.shots.length - 1 ? null : mapClipForgeTransition(shot.transition),
      prompt: shot.prompt?.trim() || null,
      hook: hookText,
      score,
      subtitles,
    };
  });

  const tracks: ShotManifestTrack[] = [{ id: "v1", kind: "video", name: "Main Video" }];
  if (input.voiceoverTrackUri) {
    tracks.push({
      id: "a1-vo",
      kind: "audio",
      role: "voiceover",
      name: "Voiceover",
      uri: input.voiceoverTrackUri,
      volume: 1,
    });
  }
  if (input.bgmTrackUri) {
    tracks.push({
      id: "a2-bgm",
      kind: "audio",
      role: "bgm",
      name: "BGM",
      uri: input.bgmTrackUri,
      volume: 0.25,
    });
  }
  if (manifestShots.some((s) => s.subtitles.length > 0)) {
    tracks.push({ id: "t1-sub", kind: "subtitle", name: "Subtitles" });
  }
  if (Array.isArray(input.extraTracks)) {
    for (const [idx, track] of input.extraTracks.entries()) {
      const { kind, inferredRole } = normalizeTrackKind(track.kind, `extraTracks[${idx}].kind`);
      tracks.push({
        ...track,
        kind,
        ...(track.role ? { role: track.role } : inferredRole ? { role: inferredRole } : {}),
      });
    }
  }

  return {
    schema_version: SHOT_MANIFEST_SCHEMA_VERSION,
    source_tool: "clipforge",
    fps,
    aspect_ratio: aspectRatio,
    tracks,
    shots: manifestShots,
    ...(input.projectId ? { project_id: input.projectId } : {}),
    ...(input.title ? { title: input.title } : {}),
    ...(input.createdAt ? { created_at: input.createdAt } : {}),
    ...(input.metadata ? { metadata: input.metadata } : {}),
  };
}

/** Write a `shot-manifest.json` file to disk and return the exported manifest object. */
export async function writeClipForgeShotManifest(
  filePath: string,
  input: ExportShotManifestInput,
): Promise<UnifiedShotManifest> {
  const manifest = exportClipForgeShotManifest(input);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");
  return manifest;
}

function parseTracks(rawTracks: unknown): ShotManifestTrack[] {
  if (Array.isArray(rawTracks)) {
    return rawTracks.map((entry, idx) => {
      if (!isRecord(entry)) {
        throw new ShotManifestError(`tracks[${idx}] must be an object`);
      }
      const rawKind = entry.kind ?? entry.type ?? entry.track_type;
      const { kind, inferredRole } = normalizeTrackKind(rawKind, `tracks[${idx}].kind`);
      const rawId = entry.id ?? entry.track_id;
      const id = typeof rawId === "string" && rawId.trim() ? rawId.trim() : `track-${idx + 1}`;
      const role = typeof entry.role === "string" && entry.role.trim() ? entry.role.trim() : inferredRole;
      return {
        id,
        kind,
        ...(typeof entry.name === "string" ? { name: entry.name } : {}),
        ...(role ? { role } : {}),
        ...(typeof entry.uri === "string" ? { uri: entry.uri } : {}),
        ...(typeof entry.volume === "number" && Number.isFinite(entry.volume) ? { volume: entry.volume } : {}),
        ...(typeof entry.muted === "boolean" ? { muted: entry.muted } : {}),
        ...(typeof entry.language === "string" ? { language: entry.language } : {}),
        ...(isRecord(entry.metadata) ? { metadata: entry.metadata } : {}),
      };
    });
  }

  if (isRecord(rawTracks)) {
    const out: ShotManifestTrack[] = [];
    for (const [key, val] of Object.entries(rawTracks)) {
      if (isRecord(val)) {
        const rawKind = val.kind ?? val.type ?? val.track_type ?? key;
        let kind: ShotManifestTrackKind = "video";
        let inferredRole: string | undefined;
        try {
          const normalized = normalizeTrackKind(rawKind, `tracks.${key}.kind`);
          kind = normalized.kind;
          inferredRole = normalized.inferredRole;
        } catch {
          kind = "video";
        }
        const rawId = val.id ?? val.track_id;
        const id = typeof rawId === "string" && rawId.trim() ? rawId.trim() : key;
        const role = typeof val.role === "string" && val.role.trim() ? val.role.trim() : inferredRole;
        out.push({
          id,
          kind,
          ...(typeof val.name === "string" ? { name: val.name } : { name: key }),
          ...(role ? { role } : {}),
          ...(typeof val.uri === "string" ? { uri: val.uri } : {}),
          ...(typeof val.volume === "number" && Number.isFinite(val.volume) ? { volume: val.volume } : {}),
          ...(typeof val.muted === "boolean" ? { muted: val.muted } : {}),
          ...(typeof val.language === "string" ? { language: val.language } : {}),
          ...(isRecord(val.metadata) ? { metadata: val.metadata } : {}),
        });
      } else if (typeof val === "string") {
        let kind: ShotManifestTrackKind = "video";
        let inferredRole: string | undefined;
        try {
          const normalized = normalizeTrackKind(key, `tracks.${key}`);
          kind = normalized.kind;
          inferredRole = normalized.inferredRole;
        } catch {
          kind = "video";
        }
        out.push({ id: key, kind, name: key, ...(inferredRole ? { role: inferredRole } : {}), uri: val });
      }
    }
    return out;
  }

  throw new ShotManifestError("Manifest must include a 'tracks' array or object");
}

function parseSubtitles(rawSubs: unknown, shotIdx: number, fallbackStart: number, fallbackEnd: number): ShotManifestSubtitle[] {
  if (rawSubs === undefined || rawSubs === null) return [];
  if (!Array.isArray(rawSubs)) {
    throw new ShotManifestError(`shots[${shotIdx}].subtitles must be an array`);
  }
  return rawSubs
    .map((item, subIdx) => {
      if (typeof item === "string") {
        const text = item.trim();
        return text ? { start_s: fallbackStart, end_s: fallbackEnd, text } : null;
      }
      if (!isRecord(item)) {
        throw new ShotManifestError(`shots[${shotIdx}].subtitles[${subIdx}] must be an object or string`);
      }
      const text = typeof item.text === "string" ? item.text.trim() : "";
      if (!text) return null;
      const startVal = Number(item.start_s ?? item.start ?? fallbackStart);
      const endVal = Number(item.end_s ?? item.end ?? fallbackEnd);
      if (!Number.isFinite(startVal) || !Number.isFinite(endVal) || endVal < startVal) {
        throw new ShotManifestError(`shots[${shotIdx}].subtitles[${subIdx}] has invalid start_s/end_s`);
      }
      return {
        start_s: round3(startVal),
        end_s: round3(endVal),
        text,
        ...(typeof item.speaker === "string" && item.speaker.trim() ? { speaker: item.speaker.trim() } : {}),
        ...(typeof item.language === "string" && item.language.trim() ? { language: item.language.trim() } : {}),
      };
    })
    .filter((entry): entry is ShotManifestSubtitle => entry !== null);
}

function requireFiniteNumber(value: unknown, fieldPath: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ShotManifestError(`${fieldPath} must be a finite number`);
  }
  return value;
}

/**
 * Validate and normalize a raw JSON string or object into a strict `UnifiedShotManifest` v1.0.
 */
export function parseUnifiedShotManifest(raw: unknown): UnifiedShotManifest {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      throw new ShotManifestError("Invalid JSON string for shot-manifest.json");
    }
  }

  if (!isRecord(obj)) {
    throw new ShotManifestError("Shot manifest root must be a JSON object");
  }

  if (obj.schema_version !== SHOT_MANIFEST_SCHEMA_VERSION) {
    throw new ShotManifestError(
      `Unsupported schema_version "${String(obj.schema_version)}"; expected "${SHOT_MANIFEST_SCHEMA_VERSION}"`,
    );
  }

  if (typeof obj.source_tool !== "string" || !VALID_SOURCE_TOOLS.has(obj.source_tool as ShotManifestSourceTool)) {
    throw new ShotManifestError(
      `Unsupported source_tool "${String(obj.source_tool)}"; expected one of clipforge, hotclip, dramake`,
    );
  }
  const sourceTool = obj.source_tool as ShotManifestSourceTool;

  const fps = requireFiniteNumber(obj.fps, "fps");
  if (fps <= 0 || fps > 240) {
    throw new ShotManifestError(`fps must be within (0, 240], got ${fps}`);
  }

  if (typeof obj.aspect_ratio !== "string" || !obj.aspect_ratio.trim()) {
    throw new ShotManifestError("aspect_ratio must be a non-empty string");
  }
  const aspectRatio = obj.aspect_ratio.trim();

  const tracks = parseTracks(obj.tracks);
  const trackKindById = new Map<string, ShotManifestTrackKind>(tracks.map((t) => [t.id, t.kind]));

  if (!Array.isArray(obj.shots) || obj.shots.length === 0) {
    throw new ShotManifestError("shots must be a non-empty array");
  }

  const shots: ShotManifestShot[] = [];
  for (let idx = 0; idx < obj.shots.length; idx++) {
    const rawShot = obj.shots[idx];
    if (!isRecord(rawShot)) {
      throw new ShotManifestError(`shots[${idx}] must be an object`);
    }
    // Filter out non-video track entries (e.g. legacy Dramake / third-party audio or subtitle items mixed into shots[])
    if (getNonVideoFilterReason(rawShot, trackKindById) !== null) {
      continue;
    }
    const id = typeof rawShot.id === "string" && rawShot.id.trim() ? rawShot.id.trim() : "";
    if (!id) throw new ShotManifestError(`shots[${idx}].id must be a non-empty string`);

    const title = typeof rawShot.title === "string" ? rawShot.title.trim() : "";
    const sourceUri = typeof rawShot.source_uri === "string" ? rawShot.source_uri.trim() : "";

    const sourceIn = requireFiniteNumber(rawShot.source_in_s, `shots[${idx}].source_in_s`);
    const sourceOut = requireFiniteNumber(rawShot.source_out_s, `shots[${idx}].source_out_s`);
    const timelineIn = requireFiniteNumber(rawShot.timeline_in_s, `shots[${idx}].timeline_in_s`);
    const timelineOut = requireFiniteNumber(rawShot.timeline_out_s, `shots[${idx}].timeline_out_s`);
    const speed = rawShot.speed === undefined ? 1 : requireFiniteNumber(rawShot.speed, `shots[${idx}].speed`);

    if (sourceIn < 0 || sourceOut < sourceIn) {
      throw new ShotManifestError(`shots[${idx}] has invalid source range [${sourceIn}, ${sourceOut}]`);
    }
    if (timelineIn < 0 || timelineOut <= timelineIn) {
      throw new ShotManifestError(`shots[${idx}] has invalid timeline range [${timelineIn}, ${timelineOut}]`);
    }
    if (speed <= 0) {
      throw new ShotManifestError(`shots[${idx}].speed must be > 0`);
    }

    const transitionIn =
      rawShot.transition_in === null || rawShot.transition_in === undefined
        ? null
        : typeof rawShot.transition_in === "string"
          ? rawShot.transition_in
          : (() => {
              throw new ShotManifestError(`shots[${idx}].transition_in must be string or null`);
            })();

    const transitionOut =
      rawShot.transition_out === null || rawShot.transition_out === undefined
        ? null
        : typeof rawShot.transition_out === "string"
          ? rawShot.transition_out
          : (() => {
              throw new ShotManifestError(`shots[${idx}].transition_out must be string or null`);
            })();

    const prompt =
      rawShot.prompt === null || rawShot.prompt === undefined
        ? null
        : typeof rawShot.prompt === "string"
          ? rawShot.prompt
          : (() => {
              throw new ShotManifestError(`shots[${idx}].prompt must be string or null`);
            })();

    const hook =
      rawShot.hook === null || rawShot.hook === undefined
        ? null
        : typeof rawShot.hook === "string"
          ? rawShot.hook
          : (() => {
              throw new ShotManifestError(`shots[${idx}].hook must be string or null`);
            })();

    const score =
      rawShot.score === null || rawShot.score === undefined
        ? null
        : requireFiniteNumber(rawShot.score, `shots[${idx}].score`);

    const subtitles = parseSubtitles(rawShot.subtitles, idx, timelineIn, timelineOut);

    shots.push({
      id,
      title: title || id,
      source_uri: sourceUri,
      source_in_s: round3(sourceIn),
      source_out_s: round3(sourceOut),
      timeline_in_s: round3(timelineIn),
      timeline_out_s: round3(timelineOut),
      speed,
      transition_in: transitionIn,
      transition_out: transitionOut,
      prompt,
      hook,
      score,
      subtitles,
    });
  }

  if (shots.length === 0) {
    throw new ShotManifestError("shots must contain at least one video shot after filtering non-video tracks");
  }

  return {
    schema_version: SHOT_MANIFEST_SCHEMA_VERSION,
    source_tool: sourceTool,
    fps,
    aspect_ratio: aspectRatio,
    tracks,
    shots,
    ...(typeof obj.project_id === "string" ? { project_id: obj.project_id } : {}),
    ...(typeof obj.title === "string" ? { title: obj.title } : {}),
    ...(typeof obj.created_at === "string" ? { created_at: obj.created_at } : {}),
    ...(isRecord(obj.metadata) ? { metadata: obj.metadata } : {}),
  };
}

/**
 * Import a validated `UnifiedShotManifest` v1.0 (from `hotclip`, `dramake`, or `clipforge`)
 * into ClipForge-compatible `Shot[]` and voiceover draft items.
 */
export function importManifestToClipForgeShots(manifestOrRaw: UnifiedShotManifest | unknown): ImportedClipForgeDraft {
  const warnings: string[] = [];

  // Record any non-video entries (audio/subtitle/overlay tracks) that will be filtered out during parsing
  let rawObj: unknown = manifestOrRaw;
  if (typeof manifestOrRaw === "string") {
    try {
      rawObj = JSON.parse(manifestOrRaw);
    } catch {
      rawObj = null;
    }
  }
  if (isRecord(rawObj) && Array.isArray(rawObj.shots)) {
    let rawTrackKinds = new Map<string, ShotManifestTrackKind>();
    try {
      rawTrackKinds = new Map(parseTracks(rawObj.tracks).map((t) => [t.id, t.kind]));
    } catch {
      // parseUnifiedShotManifest will surface the canonical track validation error below
    }
    for (const [idx, entry] of rawObj.shots.entries()) {
      if (!isRecord(entry)) continue;
      const reason = getNonVideoFilterReason(entry, rawTrackKinds);
      if (reason) {
        const label = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `shots[${idx}]`;
        warnings.push(`Filtered non-video manifest entry "${label}" (${reason})`);
      }
    }
  }

  const manifest = parseUnifiedShotManifest(manifestOrRaw);
  const voiceovers: ImportedVoiceoverDraftItem[] = [];

  const shots: Shot[] = manifest.shots.map((mShot, idx) => {
    const shotId = idx + 1;
    const duration = round3(mShot.timeline_out_s - mShot.timeline_in_s);
    const type = inferClipForgeShotType(mShot, idx, manifest.shots.length, manifest.source_tool);

    const hasSourceUri = Boolean(mShot.source_uri);
    const visualSource: Shot["visualSource"] = hasSourceUri
      ? "user_upload"
      : mShot.prompt
        ? "ai_generate"
        : "ai_generate";

    if (!hasSourceUri && !mShot.prompt) {
      warnings.push(`Shot ${mShot.id} has neither source_uri nor prompt; defaulted to ai_generate`);
    }

    const subtitleVoiceover = mShot.subtitles.map((s) => s.text).join(" ").trim();
    const voiceover = subtitleVoiceover || mShot.hook || "";
    const dubLanguage = mShot.subtitles.find((s) => s.language)?.language;

    for (const sub of mShot.subtitles) {
      voiceovers.push({
        shotId,
        manifestShotId: mShot.id,
        startSec: sub.start_s,
        endSec: sub.end_s,
        text: sub.text,
        ...(sub.speaker ? { speaker: sub.speaker } : {}),
        ...(sub.language ? { language: sub.language } : {}),
      });
    }

    if (mShot.subtitles.length === 0 && mShot.hook) {
      voiceovers.push({
        shotId,
        manifestShotId: mShot.id,
        startSec: mShot.timeline_in_s,
        endSec: mShot.timeline_out_s,
        text: mShot.hook,
      });
    }

    const shot: Shot = {
      shotId,
      type,
      duration,
      description: mShot.title || mShot.prompt || `Shot ${shotId}`,
      camera: manifest.source_tool === "dramake" ? "cinematic" : "static",
      visualSource,
      transition: mapManifestTransitionToClipForge(mShot.transition_in, mShot.transition_out),
      voiceover,
      ...(dubLanguage ? { dubLanguage } : {}),
      ...(mShot.prompt ? { prompt: mShot.prompt } : {}),
      ...(mShot.hook ? { textOverlay: { text: mShot.hook, style: "title" } } : {}),
      ...(hasSourceUri || mShot.source_out_s > mShot.source_in_s
        ? {
            referenceCut: {
              start: mShot.source_in_s,
              end: mShot.source_out_s,
              locked: true,
              ...(hasSourceUri
                ? { segment: { path: mShot.source_uri, offset: mShot.source_in_s } }
                : {}),
            },
          }
        : {}),
    };

    return shot;
  });

  const totalDurationSec = round3(
    manifest.shots.reduce((maxEnd, shot) => Math.max(maxEnd, shot.timeline_out_s), 0),
  );

  return {
    schemaVersion: manifest.schema_version,
    sourceTool: manifest.source_tool,
    fps: manifest.fps,
    aspectRatio: manifest.aspect_ratio,
    totalDurationSec,
    tracks: manifest.tracks,
    shots,
    voiceovers,
    warnings,
  };
}
