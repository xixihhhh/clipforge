/**
 * ClipForge → CutStudio Production Project Bundle Exporter (`cutstudio.project.v1.json`).
 *
 * Packages a ClipForge project's storyboard clips, deterministic `video-qc` scorecard,
 * shot-level C2PA 2.1 `clipforge.provenance.v1` audit bundle, and optional CutBridge-compatible
 * `TimelinePatch` into a portable, zero-host-path `cutstudio.project.v1` JSON project ready
 * for immediate multi-track director editing and NLE export in CutStudio.
 *
 * Pure & deterministic (zero disk / network / FFmpeg I/O).
 */
import { createHash } from "node:crypto";
import {
  framesToSeconds,
  hasLeakedHostPath,
  normalizeNleTimeline,
  resolveNleTimebase,
  resolvePortableMediaPath,
  sanitizePortableFileName,
  secondsToFrames,
  type NleAudioClipInput,
  type NleCaptionInput,
  type NleTimebase,
  type NleVideoClipInput,
  type NormalizedNleTimeline,
} from "@/lib/nle-export";
import {
  PROVENANCE_SCHEMA,
  type LicenseTier,
  type ProvenanceBundle,
  type ShotProvenanceRecord,
} from "@/lib/provenance-audit";
import {
  applyTimelinePatch,
  TIMELINE_PATCH_SCHEMA,
  type TimelinePatch,
  type TimelinePatchResult,
} from "@/lib/timeline-patch";
import type { VideoQcIssue, VideoQcScorecard } from "@/lib/video-qc";

export const CUTSTUDIO_PROJECT_SCHEMA = "cutstudio.project.v1" as const;
export const CLIPFORGE_CUTSTUDIO_GENERATOR = "clipforge@0.20.2" as const;

export interface CutStudioRationalFps {
  num: number;
  den: number;
  dropFrame?: boolean;
}

export interface CutStudioVideoClip {
  id: string;
  shotIndex: number;
  name: string;
  nameZh: string;
  sourcePath: string;
  startFrame: number;
  durationFrames: number;
  sourceInFrame: number;
  engine: "clipforge";
  colorTag: string;
  accentHex: string;
  visualPrompt: string;
  freezeTailFrames?: number;
  qcFlags: string[];
  notes?: string;
}

export interface CutStudioOverlayClip {
  id: string;
  name: string;
  nameZh: string;
  startFrame: number;
  durationFrames: number;
  engine: "screenforge" | "beatdeck";
  overlayType: "spring-zoom" | "beat-lower-third" | "keystroke-hud";
  zoomFactor?: number;
  bpm?: number;
}

export interface CutStudioDubSlot {
  id: string;
  dialogueId: string;
  speaker: string;
  language: string;
  text: string;
  startFrame: number;
  durationFrames: number;
  sourcePath: string;
  fitRatio: number;
  fitStatus: "green" | "yellow" | "red";
}

export interface CutStudioDubTrack {
  id: string;
  name: string;
  language: string;
  active: boolean;
  muted?: boolean;
  slots: CutStudioDubSlot[];
}

export interface CutStudioSubtitleCue {
  id: string;
  startFrame: number;
  durationFrames: number;
  primaryText: string;
  secondaryText: string;
  opticalWrapped: boolean;
  maxCharsPerLine: number;
}

export type CutStudioQcFindingCode =
  | "tail-freeze-frame"
  | "dub-fit-overflow"
  | "dub-fit-tight"
  | "optical-linebreak-needed"
  | "provenance-disclosure-review";

export interface CutStudioQcFinding {
  id: string;
  code: CutStudioQcFindingCode;
  severity: "error" | "warning" | "info";
  clipId?: string;
  startFrame?: number;
  endFrame?: number;
  message: string;
  messageZh: string;
  resolved: boolean;
}

export interface CutStudioProvenanceRecord {
  recordId: string;
  clipId: string;
  shotId: string;
  title: string;
  sourcePath: string;
  generator: string;
  model: string;
  provider: string;
  licenseTier: LicenseTier;
  aiGenerated: boolean;
  digitalSourceType: string;
  sha256: string;
  disclosed: boolean;
  disclosedPlatforms: string[];
  c2paSpecVersion: "2.1";
  recordedAt: string;
}

export interface CutStudioTimelineSnapshot {
  name: string;
  fps: CutStudioRationalFps;
  width: number;
  height: number;
  totalFrames: number;
  v1: CutStudioVideoClip[];
  v2: CutStudioOverlayClip[];
  activeDubTrackId: string;
  dubTracks: CutStudioDubTrack[];
  subtitles: CutStudioSubtitleCue[];
  qcFindings: CutStudioQcFinding[];
  provenance: CutStudioProvenanceRecord[];
}

export interface CutStudioPatchHistorySummary {
  patchId: string;
  appliedAt: string;
  actor: string;
  description: string;
  beforeHash: string;
  afterHash: string;
  appliedOps: number;
  durationDeltaFrames: number;
}

export interface CutStudioProjectV1 {
  schema: typeof CUTSTUDIO_PROJECT_SCHEMA;
  projectId: string;
  title: string;
  titleZh: string;
  premise: string;
  premiseZh: string;
  createdAt: string;
  timeline: CutStudioTimelineSnapshot;
  history: unknown[];
  redoStack: unknown[];
  extensions: {
    clipforge: {
      generator: string;
      exportedAt: string;
      portableVerified: true;
      compositionId: string | null;
      provenanceSchema: typeof PROVENANCE_SCHEMA | null;
      provenanceBundle: ProvenanceBundle | null;
      videoQc: {
        verdict: VideoQcScorecard["verdict"];
        score: number;
        platform: VideoQcScorecard["platform"];
        checkedAt: string;
        issuesCount: number;
        remediationsCount: number;
        summary: VideoQcScorecard["summary"];
      } | null;
      timelinePatchSchema: typeof TIMELINE_PATCH_SCHEMA | null;
      appliedPatches: CutStudioPatchHistorySummary[];
      attachedPatch: TimelinePatch | null;
    };
  };
}

export interface CutStudioShotMetadataInput {
  shotId: number;
  type?: string;
  visualPrompt?: string;
  voiceover?: string;
  secondarySubtitle?: string;
  durationSec?: number;
  sourcePath?: string;
  relativePath?: string;
  fileName?: string;
  sha256?: string;
  model?: string | null;
  provider?: string | null;
}

export interface CutStudioExportInput {
  projectId: string;
  projectName: string;
  titleZh?: string;
  premise?: string;
  premiseZh?: string;
  compositionId?: string | null;
  fps?: number;
  width?: number;
  height?: number;
  aspectRatio?: string;
  language?: string;
  exportedAt?: string;
  /** Pre-normalized timeline (e.g. from persisted timeline-patches.json). */
  timeline?: NormalizedNleTimeline | null;
  /** Raw video clips when building directly from project DB or inline payload. */
  clips?: NleVideoClipInput[];
  audioClips?: NleAudioClipInput[];
  captions?: NleCaptionInput[];
  /** Optional rich storyboard shot metadata (visual prompt, voiceover, shot type). */
  shots?: CutStudioShotMetadataInput[];
  /** Optional deterministic FFmpeg Video QC scorecard. */
  videoQc?: VideoQcScorecard | null;
  /** Optional C2PA 2.1 `clipforge.provenance.v1` audit bundle. */
  provenance?: ProvenanceBundle | null;
  /** Optional CutBridge-compatible TimelinePatch to apply and/or embed in the bundle. */
  timelinePatch?: TimelinePatch | null;
  /** Optional already-applied patch history entries (from timeline-patches.json). */
  patchHistory?: CutStudioPatchHistorySummary[];
}

export interface CutStudioExportSummary {
  schema: typeof CUTSTUDIO_PROJECT_SCHEMA;
  projectId: string;
  fileName: string;
  fps: CutStudioRationalFps;
  width: number;
  height: number;
  totalFrames: number;
  durationSec: number;
  clipsCount: number;
  dubTracksCount: number;
  subtitlesCount: number;
  qcFindingsCount: number;
  provenanceCount: number;
  provenanceRiskLevel: ProvenanceBundle["riskLevel"] | null;
  videoQcVerdict: VideoQcScorecard["verdict"] | null;
  videoQcScore: number | null;
  appliedPatchCount: number;
  portableVerified: true;
  projectDigestSha256: string;
}

export interface CutStudioExportBundleResult {
  schema: typeof CUTSTUDIO_PROJECT_SCHEMA;
  fileName: string;
  project: CutStudioProjectV1;
  summary: CutStudioExportSummary;
  appliedPatchResult?: TimelinePatchResult;
}

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/;
const SHOT_TYPE_ZH: Record<string, string> = {
  hook: "开场钩子",
  pain: "痛点展示",
  solution: "解决方案",
  demo: "产品实测",
  proof: "效果证明",
  cta: "行动号召",
  scene: "场景镜头",
  closing: "片尾落版",
};

const DIGITAL_SOURCE_TYPE_URI: Record<string, string> = {
  trainedAlgorithmicMedia: "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia",
  compositeWithTrainedAlgorithmicMedia:
    "http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia",
  digitalCapture: "http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture",
};

function sanitizeTextForPortableBundle(text: string | null | undefined, fallback = ""): string {
  if (typeof text !== "string") return fallback;
  const cleaned = text
    .replace(/file:\/\/[^\s"'<>]+/gi, "[portable-media]")
    .replace(/(?:\/(?:Users|home|Volumes|private|var|tmp|mnt|opt|root)\/[^\s"'<>]+)/g, (match) => {
      const leaf = sanitizePortableFileName(match, "media.mp4");
      return `media/${leaf}`;
    })
    .replace(/[A-Za-z]:\\[^\s"'<>]+/g, (match) => {
      const leaf = sanitizePortableFileName(match, "media.mp4");
      return `media/${leaf}`;
    })
    .replace(/\.\.\//g, "")
    .trim();
  return cleaned || fallback;
}

function safeStem(name: string, fallback = "clipforge-project"): string {
  const cleaned = name
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

function toCutStudioFps(fpsInput?: number): CutStudioRationalFps {
  const tb = resolveNleTimebase(fpsInput ?? 30);
  if (tb.ntsc) {
    return {
      num: tb.frameDurationDen,
      den: tb.frameDurationNum,
      dropFrame: false,
    };
  }
  return {
    num: tb.timebase,
    den: 1,
  };
}

function computeDeterministicSha256(seed: string): string {
  return createHash("sha256").update(seed).digest("hex");
}

function sanitizeProvenanceBundleForExport(bundle: ProvenanceBundle | null | undefined): ProvenanceBundle | null {
  if (!bundle) return null;
  return {
    ...bundle,
    projectName: sanitizeTextForPortableBundle(bundle.projectName, bundle.projectId),
    shots: bundle.shots.map((shot) => ({
      ...shot,
      sourceUrl:
        shot.sourceUrl && /^https?:\/\//i.test(shot.sourceUrl) && !hasLeakedHostPath(shot.sourceUrl)
          ? shot.sourceUrl
          : null,
      author: shot.author ? sanitizeTextForPortableBundle(shot.author) : null,
      licenseDetail: sanitizeTextForPortableBundle(shot.licenseDetail, shot.licenseTier),
    })),
  };
}

function estimateDubFit(text: string, durationSec: number): { fitRatio: number; fitStatus: "green" | "yellow" | "red" } {
  const trimmed = text.trim();
  if (!trimmed || durationSec <= 0) return { fitRatio: 1, fitStatus: "green" };
  const isCjk = CJK_RE.test(trimmed);
  const units = isCjk ? Array.from(trimmed.replace(/\s+/g, "")).length : trimmed.split(/\s+/).filter(Boolean).length;
  const comfortableRate = isCjk ? 4.2 : 2.6; // chars/sec for CJK, words/sec for English
  const neededSec = units / comfortableRate;
  const fitRatio = Math.max(0.5, Math.min(2.5, Math.round((neededSec / Math.max(0.4, durationSec)) * 100) / 100));
  const fitStatus = fitRatio <= 1.08 ? "green" : fitRatio <= 1.22 ? "yellow" : "red";
  return { fitRatio, fitStatus };
}

function mapVideoQcIssueToCutStudio(
  issue: VideoQcIssue,
  index: number,
  v1: CutStudioVideoClip[],
  timebase: NleTimebase,
  totalFrames: number,
): CutStudioQcFinding {
  let code: CutStudioQcFindingCode = "provenance-disclosure-review";
  if (issue.code === "tail_freeze" || issue.code === "freeze_frame") {
    code = "tail-freeze-frame";
  } else if (issue.code === "safe_zone_conflict" || issue.code === "subtitle_occlusion") {
    code = "optical-linebreak-needed";
  } else if (
    issue.code === "dead_silence" ||
    issue.code === "loudness_drift" ||
    issue.code === "audio_clipping" ||
    issue.code === "missing_audio_stream"
  ) {
    code = issue.level === "fail" ? "dub-fit-overflow" : "dub-fit-tight";
  } else if (issue.code === "black_frame" || issue.code === "abnormal_duration" || issue.code === "missing_video_stream") {
    code = "tail-freeze-frame";
  }

  const startFrame =
    typeof issue.startSec === "number" && Number.isFinite(issue.startSec)
      ? Math.max(0, Math.min(totalFrames, secondsToFrames(issue.startSec, timebase)))
      : undefined;
  const endFrame =
    typeof issue.endSec === "number" && Number.isFinite(issue.endSec)
      ? Math.max(startFrame ?? 0, Math.min(totalFrames, secondsToFrames(issue.endSec, timebase)))
      : undefined;

  let matchedClipId: string | undefined;
  if (startFrame !== undefined && v1.length > 0) {
    const found = v1.find(
      (clip) => startFrame >= clip.startFrame && startFrame < clip.startFrame + clip.durationFrames,
    );
    matchedClipId = found?.id ?? (issue.code === "tail_freeze" ? v1[v1.length - 1]?.id : v1[0]?.id);
  } else if (issue.code === "tail_freeze" && v1.length > 0) {
    matchedClipId = v1[v1.length - 1].id;
  }

  const severity: CutStudioQcFinding["severity"] =
    issue.level === "fail" || issue.severity === "critical" || issue.severity === "high"
      ? "error"
      : issue.level === "warn" || issue.severity === "medium"
        ? "warning"
        : "info";

  return {
    id: `qc-${issue.id || index + 1}`,
    code,
    severity,
    ...(matchedClipId ? { clipId: matchedClipId } : {}),
    ...(startFrame !== undefined ? { startFrame } : {}),
    ...(endFrame !== undefined ? { endFrame } : {}),
    message: sanitizeTextForPortableBundle(issue.message?.en, `Video QC issue: ${issue.code}`),
    messageZh: sanitizeTextForPortableBundle(issue.message?.zh, `视频质检告警：${issue.code}`),
    resolved: false,
  };
}

function resolveDisclosedPlatforms(bundle: ProvenanceBundle | null | undefined, shot?: ShotProvenanceRecord): string[] {
  const platforms: string[] = [];
  if (bundle?.platformDisclosures) {
    if (bundle.platformDisclosures.youtube) platforms.push("YouTube");
    if (bundle.platformDisclosures.tiktok) platforms.push("TikTok");
    if (bundle.platformDisclosures.douyin) platforms.push("Douyin");
  }
  if (shot?.commercialClearance === "cleared" || bundle?.summary?.aigcBadgeBurnedIn === true) {
    for (const p of ["YouTube", "TikTok", "Douyin", "Bilibili", "Xiaohongshu", "Instagram"]) {
      if (!platforms.includes(p)) platforms.push(p);
    }
  }
  return platforms.length > 0 ? platforms : ["YouTube", "TikTok", "Douyin"];
}

/**
 * Build a portable `cutstudio.project.v1.json` bundle from ClipForge project artifacts.
 * Guarantees zero host absolute paths via `hasLeakedHostPath()` self-verification.
 */
export function buildCutStudioProjectBundle(input: CutStudioExportInput): CutStudioExportBundleResult {
  const exportedAt = input.exportedAt || new Date().toISOString();
  const projectId = input.projectId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) || "clipforge-project";
  const cleanProjectName = sanitizeTextForPortableBundle(input.projectName, projectId);
  const titleZh = sanitizeTextForPortableBundle(input.titleZh || cleanProjectName, cleanProjectName);
  const language = input.language?.trim() || (CJK_RE.test(titleZh) ? "zh-CN" : "en-US");

  const shotMetaById = new Map<number, CutStudioShotMetadataInput>();
  for (const shot of input.shots ?? []) {
    if (Number.isFinite(shot.shotId)) shotMetaById.set(shot.shotId, shot);
  }

  // 1. Build or adopt a normalized portable NLE timeline
  let normalizedTimeline: NormalizedNleTimeline;
  if (input.timeline) {
    normalizedTimeline = {
      ...input.timeline,
      portable: true,
      projectId,
      projectName: cleanProjectName,
      clips: input.timeline.clips.map((clip, idx) => {
        const portable = resolvePortableMediaPath({
          path: clip.mediaPath || clip.fileName,
          relativePath: clip.mediaPath,
          fileName: clip.fileName,
          sha256: clip.sha256,
          fallbackName: `shot-${clip.shotId ?? idx + 1}.mp4`,
        });
        return {
          ...clip,
          fileName: portable.fileName,
          mediaPath: portable.mediaPath,
        };
      }),
      audioClips: input.timeline.audioClips.map((audio, idx) => {
        const portable = resolvePortableMediaPath({
          path: audio.mediaPath || audio.fileName,
          relativePath: audio.mediaPath,
          fileName: audio.fileName,
          sha256: audio.sha256,
          fallbackName: `audio-${idx + 1}.wav`,
        });
        return {
          ...audio,
          fileName: portable.fileName,
          mediaPath: portable.mediaPath,
        };
      }),
    };
  } else {
    const rawClips: NleVideoClipInput[] =
      input.clips && input.clips.length > 0
        ? input.clips
        : (input.shots ?? []).map((shot, idx) => ({
            id: `shot-${shot.shotId || idx + 1}`,
            shotId: shot.shotId || idx + 1,
            name: `Shot ${shot.shotId || idx + 1}`,
            path: shot.sourcePath || `shot-${shot.shotId || idx + 1}.mp4`,
            relativePath: shot.relativePath,
            fileName: shot.fileName,
            durationSec: shot.durationSec && shot.durationSec > 0 ? shot.durationSec : 3,
            voiceover: shot.voiceover,
            sha256: shot.sha256,
          }));

    if (rawClips.length === 0) {
      throw new Error("CutStudio export requires at least one video clip or storyboard shot.");
    }

    normalizedTimeline = normalizeNleTimeline({
      projectId,
      projectName: cleanProjectName,
      fps: input.fps ?? 30,
      width: input.width,
      height: input.height,
      aspectRatio: input.aspectRatio ?? "9:16",
      portable: true,
      clips: rawClips,
      audioClips: input.audioClips ?? [],
      captions: input.captions ?? [],
      exportedAt,
    });
  }

  // 2. Optionally apply a non-destructive Timeline Patch before emitting the CutStudio timeline
  let appliedPatchResult: TimelinePatchResult | undefined;
  const appliedPatches: CutStudioPatchHistorySummary[] = [...(input.patchHistory ?? [])];
  if (input.timelinePatch) {
    appliedPatchResult = applyTimelinePatch(normalizedTimeline, input.timelinePatch);
    normalizedTimeline = appliedPatchResult.timeline;
    appliedPatches.push({
      patchId: appliedPatchResult.patchId,
      appliedAt: exportedAt,
      actor: input.timelinePatch.actor || "agent",
      description: sanitizeTextForPortableBundle(
        input.timelinePatch.description || `Applied ${appliedPatchResult.summary.appliedOpsCount} timeline patch op(s)`,
      ),
      beforeHash: appliedPatchResult.beforeHash,
      afterHash: appliedPatchResult.afterHash,
      appliedOps: appliedPatchResult.summary.appliedOpsCount,
      durationDeltaFrames: appliedPatchResult.summary.framesDelta,
    });
  }

  const timebase = normalizedTimeline.timebase;
  const fps = toCutStudioFps(timebase.rate);
  const fpsRate = timebase.rate;
  const provByShot = new Map<number, ShotProvenanceRecord>();
  for (const shotProv of input.provenance?.shots ?? []) {
    provByShot.set(shotProv.shotId, shotProv);
  }

  // 3. Map V1 clips with strictly portable relative paths
  const v1: CutStudioVideoClip[] = normalizedTimeline.clips.map((clip, idx) => {
    const shotNum = clip.shotId ?? idx + 1;
    const meta = shotMetaById.get(shotNum);
    const prov = provByShot.get(shotNum);
    const portable = resolvePortableMediaPath({
      path: clip.mediaPath || clip.fileName,
      relativePath: clip.mediaPath,
      fileName: clip.fileName,
      sha256: clip.sha256 || prov?.outputSha256 || undefined,
      fallbackName: `v1_shot${String(shotNum).padStart(2, "0")}.mp4`,
    });

    const shotTypeKey = (meta?.type || "").toLowerCase();
    const typeZh = SHOT_TYPE_ZH[shotTypeKey] || meta?.type || "分镜";
    const typeEn = meta?.type ? meta.type.replace(/[_-]+/g, " ") : "Shot";
    const seqLabel = String(idx + 1).padStart(2, "0");
    const aiGenerated = prov ? prov.syntheticVisual || prov.assetType === "ai_generated" : true;

    return {
      id: clip.id || `shot-${shotNum}`,
      shotIndex: idx + 1,
      name: `${seqLabel} · ${sanitizeTextForPortableBundle(clip.name, `${typeEn} ${shotNum}`)}`,
      nameZh: `${seqLabel} · ${typeZh}（第 ${shotNum} 镜）`,
      sourcePath: portable.mediaPath,
      startFrame: clip.timelineStartFrame,
      durationFrames: clip.durationFrames,
      sourceInFrame: clip.sourceStartFrame,
      engine: "clipforge",
      colorTag: aiGenerated ? "slate-blue" : "steel-blue",
      accentHex: aiGenerated ? "#60A5FA" : "#3B82F6",
      visualPrompt: sanitizeTextForPortableBundle(
        meta?.visualPrompt || clip.voiceover || clip.name,
        `ClipForge shot ${shotNum}`,
      ),
      qcFlags: [],
      ...(meta?.type ? { notes: `shotType:${meta.type}` } : {}),
    };
  });

  const totalFrames = Math.max(
    normalizedTimeline.totalFrames,
    v1.reduce((max, c) => Math.max(max, c.startFrame + c.durationFrames), 0),
  );

  // 4. Map Video QC findings and annotate affected V1 clips (including tail freeze frames)
  const qcFindings: CutStudioQcFinding[] = [];
  if (input.videoQc && Array.isArray(input.videoQc.issues)) {
    input.videoQc.issues.forEach((issue, idx) => {
      const finding = mapVideoQcIssueToCutStudio(issue, idx, v1, timebase, totalFrames);
      qcFindings.push(finding);
      if (finding.clipId) {
        const clip = v1.find((c) => c.id === finding.clipId);
        if (clip) {
          if (!clip.qcFlags.includes(finding.code)) clip.qcFlags.push(finding.code);
          if (finding.severity === "error") {
            clip.colorTag = "alert-blue";
            clip.accentHex = "#2563EB";
          }
          if (
            (issue.code === "tail_freeze" || issue.code === "freeze_frame") &&
            typeof issue.durationSec === "number" &&
            issue.durationSec > 0
          ) {
            clip.freezeTailFrames = Math.max(1, secondsToFrames(issue.durationSec, timebase));
          }
        }
      }
    });
  }

  // Surface C2PA provenance warnings into CutStudio QC findings so directors see disclosure needs
  if (input.provenance && input.provenance.riskLevel !== "green") {
    const firstRiskReason = input.provenance.riskReasons[0];
    qcFindings.push({
      id: "qc-provenance-review",
      code: "provenance-disclosure-review",
      severity: input.provenance.riskLevel === "red" ? "error" : "warning",
      message: sanitizeTextForPortableBundle(
        firstRiskReason?.en,
        `Provenance audit flagged ${input.provenance.riskLevel.toUpperCase()} compliance risk; review AI disclosure & licenses before publishing.`,
      ),
      messageZh: sanitizeTextForPortableBundle(
        firstRiskReason?.zh,
        `血统审计标记为 ${input.provenance.riskLevel.toUpperCase()} 风险，发布前请复核商业授权与 AI 标识披露。`,
      ),
      resolved: false,
    });
  }

  // 5. Build primary voiceover DubTrack + any patched/additional audio dialogue tracks
  const dubTracks: CutStudioDubTrack[] = [];
  const primarySlots: CutStudioDubSlot[] = [];

  v1.forEach((clip, idx) => {
    const nleClip = normalizedTimeline.clips[idx];
    const meta = shotMetaById.get(nleClip?.shotId ?? idx + 1);
    const voiceText = sanitizeTextForPortableBundle(meta?.voiceover || nleClip?.voiceover || "");
    if (!voiceText) return;
    const durSec = framesToSeconds(clip.durationFrames, timebase);
    const fit = estimateDubFit(voiceText, durSec);
    const dialogueId = `D${String(primarySlots.length + 1).padStart(2, "0")}`;
    primarySlots.push({
      id: `slot-${language.toLowerCase()}-${primarySlots.length + 1}`,
      dialogueId,
      speaker: "Narrator",
      language,
      text: voiceText,
      startFrame: clip.startFrame,
      durationFrames: clip.durationFrames,
      sourcePath: `audio/clipforge_${dialogueId.toLowerCase()}.wav`,
      fitRatio: fit.fitRatio,
      fitStatus: fit.fitStatus,
    });
  });

  const activeDubTrackId = `dub-${language.toLowerCase()}`;
  if (primarySlots.length > 0) {
    dubTracks.push({
      id: activeDubTrackId,
      name: `A1 · ClipForge Voiceover (${language})`,
      language,
      active: true,
      slots: primarySlots,
    });
  }

  // Include any explicit dialogue tracks attached via Timeline Patch (e.g. multilingual dub track)
  normalizedTimeline.audioClips
    .filter((a) => a.role === "dialogue")
    .forEach((audio, idx) => {
      const trackId = audio.id || `dub-extra-${idx + 1}`;
      dubTracks.push({
        id: trackId,
        name: sanitizeTextForPortableBundle(audio.name, `A${dubTracks.length + 1} · Dub Track`),
        language: audio.name.match(/\(([a-zA-Z-]+)\)/)?.[1] || "en-US",
        active: dubTracks.length === 0,
        slots: [
          {
            id: `slot-extra-${idx + 1}`,
            dialogueId: `DX${String(idx + 1).padStart(2, "0")}`,
            speaker: "Dub",
            language: audio.name.match(/\(([a-zA-Z-]+)\)/)?.[1] || "en-US",
            text: sanitizeTextForPortableBundle(audio.name, "Attached dubbing track"),
            startFrame: audio.timelineStartFrame,
            durationFrames: audio.durationFrames,
            sourcePath: audio.mediaPath,
            fitRatio: 1.0,
            fitStatus: "green",
          },
        ],
      });
    });

  // 6. Build bilingual SubtitleCues from captions or shot voiceovers
  const subtitles: CutStudioSubtitleCue[] = [];
  if (normalizedTimeline.captions.length > 0) {
    normalizedTimeline.captions.forEach((cap, idx) => {
      const clean = sanitizeTextForPortableBundle(cap.text);
      if (!clean) return;
      const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
      subtitles.push({
        id: cap.id || `sub-${idx + 1}`,
        startFrame: cap.startFrame,
        durationFrames: cap.durationFrames,
        primaryText: lines[0] ?? clean,
        secondaryText: lines[1] ?? "",
        opticalWrapped: false,
        maxCharsPerLine: 34,
      });
    });
  } else {
    v1.forEach((clip, idx) => {
      const nleClip = normalizedTimeline.clips[idx];
      const meta = shotMetaById.get(nleClip?.shotId ?? idx + 1);
      const primary = sanitizeTextForPortableBundle(meta?.voiceover || nleClip?.voiceover || "");
      if (!primary) return;
      subtitles.push({
        id: `sub-${idx + 1}`,
        startFrame: clip.startFrame,
        durationFrames: clip.durationFrames,
        primaryText: primary,
        secondaryText: sanitizeTextForPortableBundle(meta?.secondarySubtitle || ""),
        opticalWrapped: false,
        maxCharsPerLine: 34,
      });
    });
  }

  // 7. Map C2PA 2.1 provenance records onto every V1 clip
  const sanitizedProvenance = sanitizeProvenanceBundleForExport(input.provenance);
  const provenanceRecords: CutStudioProvenanceRecord[] = v1.map((clip, idx) => {
    const nleClip = normalizedTimeline.clips[idx];
    const shotNum = nleClip?.shotId ?? idx + 1;
    const prov = provByShot.get(shotNum);
    const meta = shotMetaById.get(shotNum);

    const aiGenerated = prov ? prov.syntheticVisual || prov.assetType === "ai_generated" : true;
    const digitalSourceType = prov?.digitalSourceType
      ? (DIGITAL_SOURCE_TYPE_URI[prov.digitalSourceType] ?? DIGITAL_SOURCE_TYPE_URI.trainedAlgorithmicMedia)
      : aiGenerated
        ? DIGITAL_SOURCE_TYPE_URI.trainedAlgorithmicMedia
        : DIGITAL_SOURCE_TYPE_URI.digitalCapture;

    const rawSha = prov?.outputSha256 || prov?.sourceSha256 || nleClip?.sha256 || "";
    const sha256 = /^[a-f0-9]{64}$/i.test(rawSha)
      ? rawSha.toLowerCase()
      : computeDeterministicSha256(`${projectId}:${clip.id}:${clip.sourcePath}:${prov?.modelId ?? meta?.model ?? "clipforge"}`);

    return {
      recordId: `prov-${clip.id}`,
      clipId: clip.id,
      shotId: `S${String(shotNum).padStart(2, "0")}`,
      title: clip.name,
      sourcePath: clip.sourcePath,
      generator: CLIPFORGE_CUTSTUDIO_GENERATOR,
      model: sanitizeTextForPortableBundle(prov?.modelId || meta?.model || (aiGenerated ? "clipforge-ai" : "local-asset")),
      provider: sanitizeTextForPortableBundle(prov?.provider || meta?.provider || (aiGenerated ? "clipforge-provider" : "local-upload")),
      licenseTier: prov?.licenseTier ?? (aiGenerated ? "commercial-api" : "local-original"),
      aiGenerated,
      digitalSourceType,
      sha256,
      disclosed: Boolean(
        !aiGenerated ||
          sanitizedProvenance?.summary?.aigcBadgeBurnedIn === true ||
          prov?.commercialClearance === "cleared",
      ),
      disclosedPlatforms: resolveDisclosedPlatforms(sanitizedProvenance, prov),
      c2paSpecVersion: "2.1",
      recordedAt: sanitizedProvenance?.generatedAt || exportedAt,
    };
  });

  // 8. Assemble portable CutStudioProjectV1
  const timelineName = `ClipForge_${safeStem(cleanProjectName)}_${Math.round(fpsRate)}fps`;
  const premise = sanitizeTextForPortableBundle(
    input.premise,
    `Exported from ClipForge (${v1.length} shots, ${Math.round(framesToSeconds(totalFrames, timebase))}s) with C2PA 2.1 provenance and Video QC findings ready for CutStudio director editing.`,
  );
  const premiseZh = sanitizeTextForPortableBundle(
    input.premiseZh,
    `由 ClipForge 导出的制片工程包（${v1.length} 镜 · ${Math.round(framesToSeconds(totalFrames, timebase))} 秒），内置 C2PA 2.1 血统清单与确定性出片质检结果，支持一键导入 CutStudio 继续多轨导演剪辑与导出 NLE。`,
  );

  const sanitizedAttachedPatch: TimelinePatch | null = input.timelinePatch
    ? (JSON.parse(
        sanitizeTextForPortableBundle(JSON.stringify(input.timelinePatch)),
      ) as TimelinePatch)
    : null;

  const project: CutStudioProjectV1 = {
    schema: CUTSTUDIO_PROJECT_SCHEMA,
    projectId,
    title: cleanProjectName,
    titleZh,
    premise,
    premiseZh,
    createdAt: exportedAt,
    timeline: {
      name: timelineName,
      fps,
      width: normalizedTimeline.width,
      height: normalizedTimeline.height,
      totalFrames,
      v1,
      v2: [],
      activeDubTrackId: dubTracks[0]?.id ?? activeDubTrackId,
      dubTracks,
      subtitles,
      qcFindings,
      provenance: provenanceRecords,
    },
    history: [],
    redoStack: [],
    extensions: {
      clipforge: {
        generator: CLIPFORGE_CUTSTUDIO_GENERATOR,
        exportedAt,
        portableVerified: true,
        compositionId: input.compositionId ?? null,
        provenanceSchema: sanitizedProvenance ? PROVENANCE_SCHEMA : null,
        provenanceBundle: sanitizedProvenance,
        videoQc: input.videoQc
          ? {
              verdict: input.videoQc.verdict,
              score: input.videoQc.score,
              platform: input.videoQc.platform,
              checkedAt: input.videoQc.checkedAt,
              issuesCount: input.videoQc.issues.length,
              remediationsCount: input.videoQc.remediations.length,
              summary: input.videoQc.summary,
            }
          : null,
        timelinePatchSchema:
          appliedPatches.length > 0 || sanitizedAttachedPatch ? TIMELINE_PATCH_SCHEMA : null,
        appliedPatches,
        attachedPatch: sanitizedAttachedPatch,
      },
    },
  };

  // 9. Strict zero-host-path verification gate
  const serialized = JSON.stringify(project, null, 2);
  if (hasLeakedHostPath(serialized)) {
    throw new Error("CutStudio export safety check failed: detected leaked local absolute path.");
  }

  const projectDigestSha256 = computeDeterministicSha256(serialized);
  const fileName = `${safeStem(cleanProjectName, projectId)}.cutstudio.project.v1.json`;

  const summary: CutStudioExportSummary = {
    schema: CUTSTUDIO_PROJECT_SCHEMA,
    projectId,
    fileName,
    fps,
    width: normalizedTimeline.width,
    height: normalizedTimeline.height,
    totalFrames,
    durationSec: Math.round(framesToSeconds(totalFrames, timebase) * 100) / 100,
    clipsCount: v1.length,
    dubTracksCount: dubTracks.length,
    subtitlesCount: subtitles.length,
    qcFindingsCount: qcFindings.length,
    provenanceCount: provenanceRecords.length,
    provenanceRiskLevel: sanitizedProvenance?.riskLevel ?? null,
    videoQcVerdict: input.videoQc?.verdict ?? null,
    videoQcScore: input.videoQc?.score ?? null,
    appliedPatchCount: appliedPatches.length,
    portableVerified: true,
    projectDigestSha256,
  };

  return {
    schema: CUTSTUDIO_PROJECT_SCHEMA,
    fileName,
    project,
    summary,
    ...(appliedPatchResult ? { appliedPatchResult } : {}),
  };
}
