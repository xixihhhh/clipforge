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

export type ShotManifestSourceTool = string;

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
  /** Global seconds on each visual fragment, one identity across cuts. */
  dialogue_id?: string;
  fragment_index?: number;
  start_s: number;
  end_s: number;
  text: string;
  speaker?: string;
  language?: string;
}

export interface ShotManifestShot {
  media_kind?: string;
  metadata?: Record<string, unknown>;
  extensions?: Record<string, unknown>;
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
  /** Optional CutBridge logical cues. Never derive identity by comparing text. */
  dialogues?: Record<string, unknown>;
  schema_version: typeof SHOT_MANIFEST_SCHEMA_VERSION;
  source_tool: ShotManifestSourceTool;
  source?: string | Record<string, unknown>;
  extensions?: Record<string, unknown>;
  warnings?: string[];
  fps: number;
  aspect_ratio: string;
  tracks: ShotManifestTrack[];
  shots: ShotManifestShot[];
  project_id?: string;
  title?: string;
  created_at?: string;
  metadata?: Record<string, unknown>;
}

/** Each visual carries its source entry. Store the envelope only once per script. */
export interface ShotManifestOrigin {
  entry: ShotManifestShot;
  index: number;
  count: number;
  header?: Omit<UnifiedShotManifest, "shots">;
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
  dialogue_id?: string;
  fragment_index?: number;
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
  source?: UnifiedShotManifest["source"];
  metadata?: UnifiedShotManifest["metadata"];
  extensions?: UnifiedShotManifest["extensions"];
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
  for (const rawMediaKind of [rawShot.media_kind, rawShot.mediaKind, rawShot.media_type, rawShot.kind, rawShot.track_kind, rawShot.track_type]) {
    if (typeof rawMediaKind !== "string") continue;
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

  const original = input.shots.find((s) => s.manifestOrigin?.header)?.manifestOrigin?.header;
  const warnings = new Set(original?.warnings ?? []);
  if (!original && input.shots.some((s) => s.manifestOrigin)) {
    warnings.add("The shot containing the original project settings was removed. Check the original manifest for tracks and extensions.");
  }
  const fps = typeof input.fps === "number" && Number.isFinite(input.fps) && input.fps > 0 && input.fps <= 240
    ? input.fps : original?.fps ?? 30;
  const aspectRatio = input.aspectRatio?.trim() || original?.aspect_ratio || "9:16";
  const keepTiming = input.shots.every(({ manifestOrigin: origin, duration }, index) =>
    origin && origin.index === index && origin.count === input.shots.length &&
    round3(origin.entry.timeline_out_s - origin.entry.timeline_in_s) === duration);
  if (!keepTiming && input.shots.some((shot) => shot.manifestOrigin)) {
    warnings.add("The edit order or duration changed. Recheck transition overlaps, subtitles and linked tracks on the rebuilt timeline.");
  }
  let cursor = 0;
  const manifestShots: ShotManifestShot[] = input.shots.map((shot, idx) => {
    const prior = shot.manifestOrigin?.entry;
    const duration = Number.isFinite(shot.duration) && shot.duration > 0 ? round3(shot.duration) : 3;
    const timelineIn = keepTiming && prior ? prior.timeline_in_s : round3(cursor);
    const timelineOut = keepTiming && prior ? prior.timeline_out_s : round3(timelineIn + duration);
    cursor = timelineOut;

    const refStart = shot.referenceCut?.start;
    const refEnd = shot.referenceCut?.end;
    const sourceIn =
      typeof refStart === "number" && Number.isFinite(refStart) && refStart >= 0 ? refStart : 0;
    const sourceOut =
      typeof refEnd === "number" && Number.isFinite(refEnd) && refEnd > sourceIn
        ? refEnd
        : prior?.source_out_s ?? round3(sourceIn + duration * (shot.speed ?? 1));

    const sourceUri =
      input.sourceUriByShotId?.[shot.shotId] ??
      shot.referenceCut?.segment?.path ??
      shot.referenceCut?.productImage ??
      "";

    const priorText = prior?.subtitles.map((cue) => cue.text).join(" ").trim() || prior?.hook || "";
    const singleFragment = prior?.subtitles.length === 1 && !!prior.subtitles[0].dialogue_id;
    const preserveCues = prior && (priorText === shot.voiceover || (singleFragment && !!shot.voiceover?.trim()));
    const explicitSubs = input.subtitlesByShotId?.[shot.shotId] ?? (preserveCues
      ? prior.subtitles.flatMap((cue) => {
          const fragment = singleFragment ? { ...cue, text: shot.voiceover.trim() } : cue;
          if (keepTiming) return [fragment];
          const start_s = round3(Math.max(timelineIn, timelineIn + cue.start_s - prior.timeline_in_s));
          const end_s = round3(Math.min(timelineOut, timelineIn + cue.end_s - prior.timeline_in_s));
          return end_s > start_s ? [{ ...fragment, start_s, end_s }] : [];
        })
      : undefined);
    const subtitles: ShotManifestSubtitle[] =
      Array.isArray(explicitSubs)
        ? explicitSubs.map((s) => ({ ...s }))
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

    const scoreRaw = input.scoreByShotId?.[shot.shotId] ?? prior?.score;
    const score = typeof scoreRaw === "number" && Number.isFinite(scoreRaw) ? scoreRaw : null;

    const keepTransitions = prior && shot.transition === mapManifestTransitionToClipForge(prior.transition_in, prior.transition_out);
    return {
      ...prior,
      id: prior?.id ?? `shot-${String(shot.shotId ?? idx + 1).padStart(3, "0")}`,
      title: shot.description?.trim() || `Shot ${shot.shotId ?? idx + 1}`,
      source_uri: sourceUri,
      source_in_s: sourceIn,
      source_out_s: sourceOut,
      timeline_in_s: timelineIn,
      timeline_out_s: timelineOut,
      speed: shot.speed ?? prior?.speed ?? 1,
      transition_in: keepTransitions ? prior.transition_in : idx === 0 ? null : mapClipForgeTransition(shot.transition),
      transition_out: keepTransitions ? prior.transition_out : idx === input.shots.length - 1 ? null : mapClipForgeTransition(shot.transition),
      prompt: shot.prompt?.trim() || null,
      hook: prior ? (shot.textOverlay?.text ?? prior.hook) : hookText,
      score,
      subtitles,
    };
  });

  const tracks: ShotManifestTrack[] = original?.tracks.length
    ? [...original.tracks] : [{ id: "v1", kind: "video", name: "Main Video" }];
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
  if (!tracks.some((t) => t.kind === "subtitle") && manifestShots.some((s) => s.subtitles.length > 0)) {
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

  const header = { ...original };
  // The sidecar contains absolute microsecond and source ranges, plus a semantic
  // revision. A retime or edit must never silently assert the old ranges or text.
  if (header.dialogues?.schema === "cutbridge.dialogues.v1" &&
      (!keepTiming || fps !== original?.fps || manifestShots.some((shot, i) => {
        const prior = input.shots[i].manifestOrigin?.entry;
        return !prior || shot.source_uri !== prior.source_uri || shot.speed !== prior.speed ||
          shot.source_in_s !== prior.source_in_s || shot.source_out_s !== prior.source_out_s ||
          JSON.stringify(shot.subtitles) !== JSON.stringify(prior.subtitles);
      }))) {
    delete header.dialogues;
    warnings.add("Rebuild dialogues.v1 after editing timing, footage or captions. Original dialogue metadata remains in the imported script.");
  }

  return {
    ...header,
    schema_version: SHOT_MANIFEST_SCHEMA_VERSION,
    source_tool: original?.source_tool ?? "clipforge",
    ...(warnings.size ? { warnings: [...warnings] } : {}),
    fps,
    aspect_ratio: aspectRatio,
    tracks,
    shots: manifestShots,
    ...(input.projectId ? { project_id: input.projectId } : {}),
    ...(input.title ? { title: input.title } : {}),
    ...(input.createdAt ? { created_at: input.createdAt } : {}),
    ...(input.metadata ? { metadata: { ...input.metadata, ...original?.metadata } } : {}),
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

function retainedFields(record: Record<string, unknown>, known: string, scope: string, warnings?: Set<string>) {
  const excluded = new Set(known.split(" "));
  const extra = Object.entries(record).filter(([key]) => !excluded.has(key));
  if (extra.length) {
    warnings?.add(`${scope}: preserved for export only, not applied to the script: ${extra.map(([key]) => key).join(", ")}`);
  }
  return Object.fromEntries(extra);
}

function parseTracks(rawTracks: unknown, warnings?: Set<string>): ShotManifestTrack[] {
  function trackKind(value: unknown, path: string) {
    try {
      return normalizeTrackKind(value, path);
    } catch (err) {
      if (typeof value !== "string") throw err;
      warnings?.add(`${path}: unsupported track "${value}" preserved as an overlay, not rendered`);
      return { kind: "overlay" as const, inferredRole: value };
    }
  }
  const knownTrackFields = "id track_id kind type track_type name role uri muted volume language metadata";
  if (Array.isArray(rawTracks)) {
    return rawTracks.map((entry, idx) => {
      if (!isRecord(entry)) {
        throw new ShotManifestError(`tracks[${idx}] must be an object`);
      }
      const rawKind = entry.kind ?? entry.type ?? entry.track_type;
      const { kind, inferredRole } = trackKind(rawKind, `tracks[${idx}].kind`);
      const rawId = entry.id ?? entry.track_id;
      const id = typeof rawId === "string" && rawId.trim() ? rawId.trim() : `track-${idx + 1}`;
      const role = typeof entry.role === "string" && entry.role.trim() ? entry.role.trim() : inferredRole;
      return {
        ...retainedFields(entry, knownTrackFields, `Track ${id}`, warnings),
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
          const normalized = trackKind(rawKind, `tracks.${key}.kind`);
          kind = normalized.kind;
          inferredRole = normalized.inferredRole;
        } catch {
          kind = "video";
        }
        const rawId = val.id ?? val.track_id;
        const id = typeof rawId === "string" && rawId.trim() ? rawId.trim() : key;
        const role = typeof val.role === "string" && val.role.trim() ? val.role.trim() : inferredRole;
        out.push({
          ...retainedFields(val, knownTrackFields, `Track ${id}`, warnings),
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

function parseSubtitles(rawSubs: unknown, shotIdx: number, fallbackStart: number, fallbackEnd: number, warnings: Set<string>): ShotManifestSubtitle[] {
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
        ...retainedFields(item, "start start_s end end_s text speaker language", `Subtitle ${shotIdx + 1}.${subIdx + 1}`, warnings),
        start_s: startVal,
        end_s: endVal,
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

  // An origin identifies the authoring tool. It never grants capabilities or execution rights.
  if (typeof obj.source_tool !== "string" || !obj.source_tool.trim() || /[\u0000-\u001f\u007f]/.test(obj.source_tool)) {
    throw new ShotManifestError("Unsupported source_tool: expected a non-empty producer name");
  }
  const sourceTool = obj.source_tool.trim();
  const warnings = new Set<string>(Array.isArray(obj.warnings)
    ? obj.warnings.filter((w): w is string => typeof w === "string" && !!w.trim()) : []);
  const extra = retainedFields(obj, "schema_version source_tool source fps aspect_ratio tracks shots project_id title created_at generated_at warnings metadata extensions", "Manifest", warnings);
  for (const key of ["metadata", "extensions"]) {
    const data = obj[key];
    if (isRecord(data) && Object.keys(data).length > 0) {
      warnings.add(`Preserved ${key} for export only: ${Object.keys(data).join(", ")}`);
    }
  }

  const fps = requireFiniteNumber(obj.fps, "fps");
  if (fps <= 0 || fps > 240) {
    throw new ShotManifestError(`fps must be within (0, 240], got ${fps}`);
  }

  if (typeof obj.aspect_ratio !== "string" || !obj.aspect_ratio.trim()) {
    throw new ShotManifestError("aspect_ratio must be a non-empty string");
  }
  const aspectRatio = obj.aspect_ratio.trim();

  const tracks = parseTracks(obj.tracks, warnings);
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
    const reason = getNonVideoFilterReason(rawShot, trackKindById);
    if (reason) {
      const label = typeof rawShot.id === "string" && rawShot.id.trim() ? rawShot.id.trim() : `shots[${idx}]`;
      warnings.add(`Filtered non-video manifest entry "${label}" (${reason})`);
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

    const subtitles = parseSubtitles(rawShot.subtitles, idx, timelineIn, timelineOut, warnings);

    if (speed !== 1) warnings.add(`Shot ${id}: ${speed}× speed is preserved for export only, not applied to the script preview`);
    const priorEnd = shots.at(-1)?.timeline_out_s ?? 0;
    if (Math.abs(priorEnd - timelineIn) > 0.0005) {
      warnings.add(`Shot ${id}: timeline gap or overlap is preserved, but the script preview may differ`);
    }
    for (const transition of [transitionIn, transitionOut]) {
      if (transition && !["cut", "none", "direct_concat", "fade", "ai_start_end", "ai_reference"].includes(transition)) {
        warnings.add(`Shot ${id}: transition "${transition}" is approximated in the script and retained on export`);
      }
    }
    shots.push({
      ...retainedFields(rawShot, "id title source_uri source_in_s source_out_s timeline_in_s timeline_out_s speed transition_in transition_out prompt hook score subtitles", `Shot ${id}`, warnings),
      id,
      title: title || id,
      source_uri: sourceUri,
      source_in_s: sourceIn,
      source_out_s: sourceOut,
      timeline_in_s: timelineIn,
      timeline_out_s: timelineOut,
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
    ...extra,
    source_tool: sourceTool,
    ...(typeof obj.source === "string" || isRecord(obj.source) ? { source: obj.source } : {}),
    ...(isRecord(obj.extensions) ? { extensions: obj.extensions } : {}),
    ...(typeof obj.generated_at === "string" ? { generated_at: obj.generated_at } : {}),
    ...(warnings.size ? { warnings: [...warnings] } : {}),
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
 * Import a validated `UnifiedShotManifest` v1.0 from any compliant producer
 * into ClipForge-compatible `Shot[]` and voiceover draft items.
 */
export function importManifestToClipForgeShots(manifestOrRaw: UnifiedShotManifest | unknown): ImportedClipForgeDraft {
  const manifest = parseUnifiedShotManifest(manifestOrRaw);
  const warnings = [...(manifest.warnings ?? [])];
  for (const track of manifest.tracks) {
    if (track.kind === "overlay" || (track.kind !== "video" && track.uri) || track.metadata) {
      const message = `Track ${track.id} (${track.kind}) is retained, but its media and settings are not automatically composed`;
      if (!warnings.includes(message)) warnings.push(message);
    }
  }

  const { shots: entries, ...header } = manifest;
  header.warnings = warnings;
  const voiceovers: ImportedVoiceoverDraftItem[] = [];

  const shots: Shot[] = entries.map((mShot, idx) => {
    const shotId = idx + 1;
    const duration = round3(mShot.timeline_out_s - mShot.timeline_in_s);
    const type = inferClipForgeShotType(mShot, idx, manifest.shots.length, manifest.source_tool);

    const hasSourceUri = Boolean(mShot.source_uri);
    const visualSource: Shot["visualSource"] = hasSourceUri ? "user_upload" : "ai_generate";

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
        ...(typeof sub.dialogue_id === "string" && { dialogue_id: sub.dialogue_id }),
        ...(Number.isInteger(sub.fragment_index) && { fragment_index: sub.fragment_index }),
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
      speed: mShot.speed,
      manifestOrigin: { entry: mShot, index: idx, count: entries.length, ...(idx === 0 ? { header } : {}) },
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
    source: manifest.source,
    extensions: manifest.extensions,
    metadata: manifest.metadata,
    fps: manifest.fps,
    aspectRatio: manifest.aspect_ratio,
    totalDurationSec,
    tracks: manifest.tracks,
    shots,
    voiceovers,
    warnings,
  };
}
