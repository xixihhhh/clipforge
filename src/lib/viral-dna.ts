/**
 * Forensic `VIDEO.md` Viral DNA Deconstruction + Control Video Extraction Plan.
 *
 * Inspired by `rea-video` & `reshot`: captures the structural DNA of a winning short video
 * (shot modality classification, hook psychology, pacing BPM / cuts-per-10s, camera/lighting
 * tags, and reverse-engineered prompts) into a token-efficient `VIDEO.md` director's spec,
 * converts cleanly into ClipForge's unified `shot-manifest.json` v1.0 contract, and generates
 * brand-safe Depth (Video Depth Anything) / OpenPose (DWPose) / Canny control-video extraction
 * plans targeting Seedance 2.5, MiniMax H3, and Wan VACE ("copy the shot & choreography,
 * never leak the original actor/brand").
 *
 * Pure functions, zero network/disk I/O — unit-testable and reusable across API, CLI, and MCP.
 */
import type { EcommerceOverlayType } from "@/lib/ecommerce-overlays";
import {
  parseUnifiedShotManifest,
  SHOT_MANIFEST_SCHEMA_VERSION,
  type ShotManifestShot,
  type ShotManifestTrack,
  type UnifiedShotManifest,
} from "@/lib/shot-manifest";

export const VIRAL_DNA_VERSION = "1.0" as const;

export const VIRAL_SHOT_MODALITIES = [
  "live_action",
  "ai_generated",
  "talking_avatar",
  "product_macro",
  "code_overlay",
  "screen_demo",
] as const;

export type ViralShotModality = (typeof VIRAL_SHOT_MODALITIES)[number];

export type ViralShotRole =
  | "hook"
  | "pain_point"
  | "product_reveal"
  | "demo"
  | "social_proof"
  | "offer"
  | "cta";

export type HookPsychologyTag =
  | "curiosity_gap"
  | "pain_agitation"
  | "price_shock"
  | "visual_contrast"
  | "social_proof"
  | "before_after"
  | "authority_claim"
  | "comment_reply"
  | "pattern_interrupt"
  | "fomo_urgency";

export interface ViralDnaCameraLighting {
  /** Shot scale / framing, e.g. "extreme close-up", "medium bust", "overhead flat-lay". */
  framing: string;
  /** Camera motion, e.g. "handheld push-in", "whip pan", "static tripod", "macro orbit". */
  movement: string;
  /** Lighting setup, e.g. "soft window key + rim", "high-contrast studio", "natural ring light". */
  lighting: string;
  /** Optional color grade / LUT summary. */
  colorGrade?: string;
  /** Optional lens focal length / depth-of-field hint. */
  lensHint?: string;
}

export interface ViralDnaShot {
  shotIndex: number;
  startSec: number;
  endSec: number;
  modality: ViralShotModality;
  role: ViralShotRole;
  visualSummary: string;
  voiceover?: string;
  onScreenText?: string;
  cameraLighting: ViralDnaCameraLighting;
  /** Reverse-engineered generative / director prompt stripped of source actor & brand IP. */
  reversePrompt: string;
  /** Optional matched deterministic ClipForge e-commerce overlay card preset. */
  overlayPreset?: EcommerceOverlayType;
  /** True when this shot cut aligns to a musical downbeat/onset. */
  beatAligned?: boolean;
  transitionOut?: "cut" | "fade" | "whip" | "zoom" | "wipe";
  notes?: string;
}

export interface ViralDnaPacing {
  totalDurationSec: number;
  shotCount: number;
  avgShotSec: number;
  cutsPer10s: number;
  estimatedBpm: number | null;
  rhythmProfile: "rapid_hook" | "steady_demo" | "cinematic_build" | "beat_synced";
}

export interface ViralDnaHookAnalysis {
  psychology: HookPsychologyTag[];
  hookWindowSec: number;
  visualHook: string;
  audioHook: string;
  textHook?: string;
  retentionMechanism: string;
}

export interface ViralDnaAudioProfile {
  voiceStyle?: string;
  bgmMood?: string;
  bgmBpm?: number | null;
  sfxCues?: string[];
}

export interface ViralDnaReport {
  version: typeof VIRAL_DNA_VERSION;
  title: string;
  sourceUrl?: string;
  platform?: string;
  aspectRatio: string;
  fps: number;
  productCategory?: string;
  hook: ViralDnaHookAnalysis;
  pacing: ViralDnaPacing;
  modalityBreakdown: Partial<Record<ViralShotModality, number>>;
  audioProfile?: ViralDnaAudioProfile;
  complianceFlags?: string[];
  shots: ViralDnaShot[];
  remixGuidance?: string[];
  createdAt?: string;
}

export interface ViralDnaInput extends Omit<Partial<ViralDnaReport>, "pacing" | "modalityBreakdown" | "shots"> {
  title: string;
  shots: ViralDnaShot[];
  pacing?: Partial<ViralDnaPacing>;
}

export interface ViralDnaToManifestOptions {
  projectId?: string;
  sourceUriByShotIndex?: Record<number, string>;
  voiceoverTrackUri?: string;
  bgmTrackUri?: string;
  language?: string;
  createdAt?: string;
}

export type ControlVideoEngine = "seedance-2.5" | "minimax-h3" | "wan-vace";
export type ControlSignalType = "depth" | "openpose" | "canny";

export interface ControlExtractPlanInput {
  /** Source reference video path or portable URI. */
  sourceVideoUri: string;
  /** Target generative video engine. */
  targetEngine: ControlVideoEngine;
  /** Requested structural control signals (defaults to engine-optimal set). */
  signals?: ControlSignalType[];
  /** Optional output directory prefix for extracted control streams. */
  outputDir?: string;
  /** Optional target window inside the reference video (seconds). */
  startSec?: number;
  endSec?: number;
  /** Target frame rate (default 24 for Seedance/MiniMax, 16 for Wan VACE). */
  fps?: number;
  /** Target resolution string, e.g. "720x1280" or "1080x1920". */
  resolution?: string;
  /** New brand product reference image URI/path to swap into the choreography. */
  brandProductImageUri?: string;
  /** New brand presenter/character reference image URI/path (replaces original actor). */
  replacementActorImageUri?: string;
  /** Optional short shot prompt describing the brand's own scene. */
  targetPrompt?: string;
}

export interface ControlSignalStep {
  type: ControlSignalType;
  extractor: "video-depth-anything" | "dwpose" | "ffmpeg-canny";
  outputPath: string;
  conditioningStrength: number;
  purpose: string;
  commandHint: string;
}

export interface IdentityLeakGuardPolicy {
  stripOriginalRgb: boolean;
  maskFaceBeforeCanny: boolean;
  stripBrandLogosAndWatermarks: boolean;
  replaceActorWithReference: boolean;
  promptNegativeGuards: string[];
}

export interface ControlExtractPlan {
  version: "1.0";
  targetEngine: ControlVideoEngine;
  sourceVideoUri: string;
  window: { startSec: number; endSec: number | null };
  fps: number;
  resolution: string;
  signals: ControlSignalStep[];
  identityLeakGuards: IdentityLeakGuardPolicy;
  enginePayloadTemplate: Record<string, unknown>;
  summary: string;
}

const VALID_MODALITIES = new Set<string>(VIRAL_SHOT_MODALITIES);

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizeModality(value: unknown): ViralShotModality {
  return typeof value === "string" && VALID_MODALITIES.has(value)
    ? (value as ViralShotModality)
    : "live_action";
}

function deriveRhythmProfile(
  avgShotSec: number,
  cutsPer10s: number,
  shots: ViralDnaShot[],
): ViralDnaPacing["rhythmProfile"] {
  const beatAlignedCount = shots.filter((s) => s.beatAligned).length;
  if (shots.length >= 3 && beatAlignedCount / shots.length >= 0.5) return "beat_synced";
  if (cutsPer10s >= 4.5 || avgShotSec <= 2.1) return "rapid_hook";
  if (avgShotSec >= 4.0) return "cinematic_build";
  return "steady_demo";
}

/**
 * Validate and normalize a raw Viral DNA input into a complete `ViralDnaReport`
 * with deterministic pacing telemetry (`cutsPer10s`, `avgShotSec`, `rhythmProfile`)
 * and `modalityBreakdown`.
 */
export function normalizeViralDnaReport(input: ViralDnaInput): ViralDnaReport {
  if (!Array.isArray(input.shots) || input.shots.length === 0) {
    throw new Error("ViralDnaReport requires a non-empty shots array");
  }

  let cursor = 0;
  const shots: ViralDnaShot[] = input.shots.map((raw, idx) => {
    const startSec =
      typeof raw.startSec === "number" && Number.isFinite(raw.startSec) && raw.startSec >= 0
        ? round3(raw.startSec)
        : round3(cursor);
    const endRaw =
      typeof raw.endSec === "number" && Number.isFinite(raw.endSec) && raw.endSec > startSec
        ? round3(raw.endSec)
        : round3(startSec + 2.5);
    cursor = Math.max(cursor, endRaw);

    return {
      shotIndex: typeof raw.shotIndex === "number" && raw.shotIndex > 0 ? Math.round(raw.shotIndex) : idx + 1,
      startSec,
      endSec: endRaw,
      modality: sanitizeModality(raw.modality),
      role: raw.role || (idx === 0 ? "hook" : idx === input.shots.length - 1 ? "cta" : "demo"),
      visualSummary: (raw.visualSummary || "").trim() || `Shot ${idx + 1}`,
      ...(raw.voiceover?.trim() ? { voiceover: raw.voiceover.trim() } : {}),
      ...(raw.onScreenText?.trim() ? { onScreenText: raw.onScreenText.trim() } : {}),
      cameraLighting: {
        framing: raw.cameraLighting?.framing?.trim() || "medium shot",
        movement: raw.cameraLighting?.movement?.trim() || "static",
        lighting: raw.cameraLighting?.lighting?.trim() || "natural soft key",
        ...(raw.cameraLighting?.colorGrade?.trim() ? { colorGrade: raw.cameraLighting.colorGrade.trim() } : {}),
        ...(raw.cameraLighting?.lensHint?.trim() ? { lensHint: raw.cameraLighting.lensHint.trim() } : {}),
      },
      reversePrompt: (raw.reversePrompt || raw.visualSummary || `Shot ${idx + 1}`).trim(),
      ...(raw.overlayPreset ? { overlayPreset: raw.overlayPreset } : {}),
      ...(typeof raw.beatAligned === "boolean" ? { beatAligned: raw.beatAligned } : {}),
      ...(raw.transitionOut ? { transitionOut: raw.transitionOut } : {}),
      ...(raw.notes?.trim() ? { notes: raw.notes.trim() } : {}),
    };
  });

  const totalDurationSec = round3(
    shots.reduce((maxEnd, s) => Math.max(maxEnd, s.endSec), 0),
  );
  const shotCount = shots.length;
  const avgShotSec = round2(totalDurationSec / Math.max(1, shotCount));
  const cutsPer10s = totalDurationSec > 0 ? round2((Math.max(1, shotCount - 1) / totalDurationSec) * 10) : 0;
  const estimatedBpm =
    typeof input.pacing?.estimatedBpm === "number" && Number.isFinite(input.pacing.estimatedBpm)
      ? Math.round(input.pacing.estimatedBpm * 10) / 10
      : typeof input.audioProfile?.bgmBpm === "number" && Number.isFinite(input.audioProfile.bgmBpm)
        ? Math.round(input.audioProfile.bgmBpm * 10) / 10
        : null;

  const modalityBreakdown: Partial<Record<ViralShotModality, number>> = {};
  for (const shot of shots) {
    modalityBreakdown[shot.modality] = (modalityBreakdown[shot.modality] ?? 0) + 1;
  }

  const firstShot = shots[0];
  const hook: ViralDnaHookAnalysis = {
    psychology:
      Array.isArray(input.hook?.psychology) && input.hook.psychology.length > 0
        ? [...new Set(input.hook.psychology)]
        : ["visual_contrast"],
    hookWindowSec:
      typeof input.hook?.hookWindowSec === "number" && Number.isFinite(input.hook.hookWindowSec) && input.hook.hookWindowSec > 0
        ? round2(input.hook.hookWindowSec)
        : round2(Math.min(3.0, Math.max(1.0, firstShot.endSec - firstShot.startSec))),
    visualHook: input.hook?.visualHook?.trim() || firstShot.visualSummary,
    audioHook: input.hook?.audioHook?.trim() || firstShot.voiceover || "Direct rhythmic beat drop",
    ...(input.hook?.textHook?.trim()
      ? { textHook: input.hook.textHook.trim() }
      : firstShot.onScreenText
        ? { textHook: firstShot.onScreenText }
        : {}),
    retentionMechanism:
      input.hook?.retentionMechanism?.trim() ||
      "Rapid opening pattern interrupt followed by tangible product proof within 3 seconds.",
  };

  return {
    version: VIRAL_DNA_VERSION,
    title: (input.title || "Untitled Viral DNA Breakdown").trim(),
    ...(input.sourceUrl?.trim() ? { sourceUrl: input.sourceUrl.trim() } : {}),
    ...(input.platform?.trim() ? { platform: input.platform.trim().toLowerCase() } : {}),
    aspectRatio: (input.aspectRatio || "9:16").trim() || "9:16",
    fps:
      typeof input.fps === "number" && Number.isFinite(input.fps) && input.fps > 0 && input.fps <= 240
        ? Number(input.fps.toFixed(3))
        : 30,
    ...(input.productCategory?.trim() ? { productCategory: input.productCategory.trim() } : {}),
    hook,
    pacing: {
      totalDurationSec,
      shotCount,
      avgShotSec,
      cutsPer10s,
      estimatedBpm,
      rhythmProfile: input.pacing?.rhythmProfile ?? deriveRhythmProfile(avgShotSec, cutsPer10s, shots),
    },
    modalityBreakdown,
    ...(input.audioProfile ? { audioProfile: input.audioProfile } : {}),
    ...(Array.isArray(input.complianceFlags) && input.complianceFlags.length > 0
      ? { complianceFlags: input.complianceFlags.map((f) => f.trim()).filter(Boolean) }
      : {}),
    shots,
    ...(Array.isArray(input.remixGuidance) && input.remixGuidance.length > 0
      ? { remixGuidance: input.remixGuidance.map((g) => g.trim()).filter(Boolean) }
      : {}),
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  };
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n+/g, " ").trim();
}

/**
 * Render a clean, token-efficient forensic `VIDEO.md` ready for Claude Code, Codex,
 * or human directors to remix without re-watching the source video.
 */
export function renderViralDnaMarkdown(reportInput: ViralDnaReport | ViralDnaInput): string {
  const report = normalizeViralDnaReport(reportInput);
  const lines: string[] = [];

  lines.push("---");
  lines.push(`schema: clipforge-viral-dna/${report.version}`);
  lines.push(`title: ${JSON.stringify(report.title)}`);
  if (report.platform) lines.push(`platform: ${report.platform}`);
  if (report.productCategory) lines.push(`category: ${report.productCategory}`);
  lines.push(`aspect_ratio: ${report.aspectRatio}`);
  lines.push(`fps: ${report.fps}`);
  lines.push(`duration_s: ${report.pacing.totalDurationSec}`);
  lines.push(`shots: ${report.pacing.shotCount}`);
  lines.push(`cuts_per_10s: ${report.pacing.cutsPer10s}`);
  if (report.pacing.estimatedBpm != null) lines.push(`bpm: ${report.pacing.estimatedBpm}`);
  lines.push(`rhythm: ${report.pacing.rhythmProfile}`);
  if (report.sourceUrl) lines.push(`source_url: ${report.sourceUrl}`);
  lines.push("---");
  lines.push("");

  lines.push(`# VIDEO.md — ${report.title}`);
  lines.push("");

  // Hook psychology block
  lines.push("## 1. Hook Psychology (0–" + `${report.hook.hookWindowSec}s)`);
  lines.push(`- **Triggers**: ${report.hook.psychology.map((p) => `\`${p}\``).join(", ")}`);
  lines.push(`- **Visual Hook**: ${report.hook.visualHook}`);
  lines.push(`- **Audio Hook**: ${report.hook.audioHook}`);
  if (report.hook.textHook) lines.push(`- **On-Screen Text Hook**: ${report.hook.textHook}`);
  lines.push(`- **Retention Mechanism**: ${report.hook.retentionMechanism}`);
  lines.push("");

  // Pacing & modality telemetry
  lines.push("## 2. Pacing & Modality Breakdown");
  const modalityPairs = Object.entries(report.modalityBreakdown)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([mod, count]) => `\`${mod}\` ×${count}`)
    .join(" · ");
  lines.push(
    `- **Tempo**: ${report.pacing.totalDurationSec}s total · ${report.pacing.shotCount} shots · avg ${report.pacing.avgShotSec}s/shot · **${report.pacing.cutsPer10s} cuts / 10s** · profile \`${report.pacing.rhythmProfile}\`${report.pacing.estimatedBpm ? ` · ~${report.pacing.estimatedBpm} BPM` : ""}`,
  );
  lines.push(`- **Shot Modalities**: ${modalityPairs}`);
  if (report.audioProfile) {
    const audioBits = [
      report.audioProfile.voiceStyle ? `Voice: ${report.audioProfile.voiceStyle}` : "",
      report.audioProfile.bgmMood ? `BGM: ${report.audioProfile.bgmMood}` : "",
      report.audioProfile.bgmBpm ? `${report.audioProfile.bgmBpm} BPM` : "",
      report.audioProfile.sfxCues?.length ? `SFX: ${report.audioProfile.sfxCues.join(", ")}` : "",
    ].filter(Boolean);
    if (audioBits.length > 0) lines.push(`- **Audio Profile**: ${audioBits.join(" | ")}`);
  }
  lines.push("");

  // Compact forensic shot table
  lines.push("## 3. Forensic Shot Table");
  lines.push("| # | Time (s) | Role | Modality | Camera & Lighting | Overlay | Beat | Visual / Copy |");
  lines.push("|---|----------|------|----------|-------------------|---------|------|---------------|");
  for (const shot of report.shots) {
    const timeRange = `${shot.startSec.toFixed(2)}–${shot.endSec.toFixed(2)}`;
    const cam = [shot.cameraLighting.framing, shot.cameraLighting.movement, shot.cameraLighting.lighting]
      .filter(Boolean)
      .join(" / ");
    const overlayCell = shot.overlayPreset ? `\`${shot.overlayPreset}\`` : "—";
    const beatCell = shot.beatAligned ? "YES" : "—";
    const copyBits = [
      shot.visualSummary,
      shot.voiceover ? `VO: "${shot.voiceover}"` : "",
      shot.onScreenText ? `TXT: [${shot.onScreenText}]` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push(
      `| ${shot.shotIndex} | ${timeRange} | \`${shot.role}\` | \`${shot.modality}\` | ${escapeMdCell(cam)} | ${overlayCell} | ${beatCell} | ${escapeMdCell(copyBits)} |`,
    );
  }
  lines.push("");

  // Reverse-engineered prompts section
  lines.push("## 4. Reverse-Engineered Shot Prompts (Brand-Swappable)");
  for (const shot of report.shots) {
    const extraTags = [
      shot.cameraLighting.lensHint ? `lens: ${shot.cameraLighting.lensHint}` : "",
      shot.cameraLighting.colorGrade ? `grade: ${shot.cameraLighting.colorGrade}` : "",
      shot.transitionOut ? `exit: ${shot.transitionOut}` : "",
    ].filter(Boolean);
    lines.push(
      `### Shot ${String(shot.shotIndex).padStart(2, "0")} (${shot.startSec.toFixed(2)}s–${shot.endSec.toFixed(2)}s · \`${shot.modality}\` · \`${shot.role}\`)`,
    );
    lines.push(`> ${shot.reversePrompt}`);
    if (extraTags.length > 0) lines.push(`- **Craft Tags**: ${extraTags.join(" · ")}`);
    if (shot.notes) lines.push(`- **Director Note**: ${shot.notes}`);
    lines.push("");
  }

  // Brand-safe remix & compliance guidance
  lines.push("## 5. Brand-Safe Remix Directives");
  const guidance = report.remixGuidance?.length
    ? report.remixGuidance
    : [
        "Preserve shot cadence, framing geometry, and hook psychology; replace all product visuals, logos, and presenter likeness with original brand assets.",
        "Use Depth / DWPose / Canny control extraction (`buildControlExtractPlan`) instead of raw source RGB so original talent and trademarks never leak into generated shots.",
        "Render price/spec/comment overlays deterministically via ClipForge SVG presets inside target platform safe zones.",
      ];
  for (const item of guidance) {
    lines.push(`- ${item}`);
  }
  if (report.complianceFlags?.length) {
    lines.push("");
    lines.push("### Compliance Watchlist");
    for (const flag of report.complianceFlags) {
      lines.push(`- [!] ${flag}`);
    }
  }
  lines.push("");

  return lines.join("\n");
}

function mapViralTransition(transitionOut?: ViralDnaShot["transitionOut"]): string | null {
  if (!transitionOut || transitionOut === "cut") return "cut";
  return transitionOut;
}

/**
 * Convert a `ViralDnaReport` directly into ClipForge's unified cross-repo
 * `shot-manifest.json` v1.0 schema (validated via `parseUnifiedShotManifest`).
 */
export function viralDnaToShotManifest(
  reportInput: ViralDnaReport | ViralDnaInput,
  opts: ViralDnaToManifestOptions = {},
): UnifiedShotManifest {
  const report = normalizeViralDnaReport(reportInput);

  let cursor = 0;
  const manifestShots: ShotManifestShot[] = report.shots.map((shot, idx) => {
    const duration = round3(Math.max(0.2, shot.endSec - shot.startSec));
    const timelineIn = round3(cursor);
    const timelineOut = round3(cursor + duration);
    cursor = timelineOut;

    const sourceUri = opts.sourceUriByShotIndex?.[shot.shotIndex] ?? "";
    const hookText =
      shot.role === "hook" || idx === 0
        ? (shot.onScreenText || shot.voiceover || report.hook.textHook || null)
        : null;

    const subtitles = shot.voiceover
      ? [
          {
            start_s: timelineIn,
            end_s: timelineOut,
            text: shot.voiceover,
            ...(opts.language ? { language: opts.language } : {}),
          },
        ]
      : [];

    const enrichedPrompt = [
      shot.reversePrompt,
      `[${shot.modality} | ${shot.cameraLighting.framing}, ${shot.cameraLighting.movement}, ${shot.cameraLighting.lighting}]`,
    ].join(" ");

    return {
      id: `shot-${String(shot.shotIndex).padStart(3, "0")}`,
      title: `[${shot.role}] ${shot.visualSummary}`,
      source_uri: sourceUri,
      source_in_s: shot.startSec,
      source_out_s: shot.endSec,
      timeline_in_s: timelineIn,
      timeline_out_s: timelineOut,
      speed: 1,
      transition_in: idx === 0 ? null : mapViralTransition(report.shots[idx - 1]?.transitionOut),
      transition_out: idx === report.shots.length - 1 ? null : mapViralTransition(shot.transitionOut),
      prompt: enrichedPrompt,
      hook: hookText,
      score: shot.beatAligned ? 90 : null,
      subtitles,
    };
  });

  const tracks: ShotManifestTrack[] = [{ id: "v1", kind: "video", name: "Main Video" }];
  if (opts.voiceoverTrackUri) {
    tracks.push({
      id: "a1-vo",
      kind: "audio",
      role: "voiceover",
      name: "Voiceover",
      uri: opts.voiceoverTrackUri,
      volume: 1,
    });
  }
  if (opts.bgmTrackUri) {
    tracks.push({
      id: "a2-bgm",
      kind: "audio",
      role: "bgm",
      name: "BGM",
      uri: opts.bgmTrackUri,
      volume: 0.25,
    });
  }
  if (manifestShots.some((s) => s.subtitles.length > 0)) {
    tracks.push({ id: "t1-sub", kind: "subtitle", name: "Subtitles" });
  }
  const overlayShots = report.shots
    .filter((s) => Boolean(s.overlayPreset))
    .map((s) => ({
      shotIndex: s.shotIndex,
      preset: s.overlayPreset,
      startSec: s.startSec,
      endSec: s.endSec,
      onScreenText: s.onScreenText,
    }));
  if (overlayShots.length > 0) {
    tracks.push({
      id: "ov1",
      kind: "overlay",
      name: "Kinetic E-Commerce Overlays",
      metadata: { overlays: overlayShots },
    });
  }

  const manifest: UnifiedShotManifest = {
    schema_version: SHOT_MANIFEST_SCHEMA_VERSION,
    source_tool: "clipforge",
    fps: report.fps,
    aspect_ratio: report.aspectRatio,
    tracks,
    shots: manifestShots,
    ...(opts.projectId ? { project_id: opts.projectId } : {}),
    title: report.title,
    ...(opts.createdAt ? { created_at: opts.createdAt } : {}),
    metadata: {
      viralDnaVersion: report.version,
      platform: report.platform ?? null,
      hookPsychology: report.hook.psychology,
      cutsPer10s: report.pacing.cutsPer10s,
      estimatedBpm: report.pacing.estimatedBpm,
      rhythmProfile: report.pacing.rhythmProfile,
      modalityBreakdown: report.modalityBreakdown,
    },
  };

  return parseUnifiedShotManifest(manifest);
}

/**
 * Generate a structural Control-Video extraction plan (Video Depth Anything / DWPose / Canny)
 * targeting Seedance 2.5, MiniMax H3, or Wan VACE so teams can replicate exact camera geometry
 * and presenter choreography without ever leaking the source actor's face or original brand IP.
 */
export function buildControlExtractPlan(opts: ControlExtractPlanInput): ControlExtractPlan {
  const sourceVideoUri = (opts.sourceVideoUri || "").trim();
  if (!sourceVideoUri) {
    throw new Error("buildControlExtractPlan requires a non-empty sourceVideoUri");
  }

  const targetEngine: ControlVideoEngine = opts.targetEngine;
  const outputDir = (opts.outputDir || "control-streams").replace(/\/+$/, "");
  const startSec =
    typeof opts.startSec === "number" && Number.isFinite(opts.startSec) && opts.startSec >= 0
      ? round3(opts.startSec)
      : 0;
  const endSec =
    typeof opts.endSec === "number" && Number.isFinite(opts.endSec) && opts.endSec > startSec
      ? round3(opts.endSec)
      : null;

  const defaultFps = targetEngine === "wan-vace" ? 16 : 24;
  const fps =
    typeof opts.fps === "number" && Number.isFinite(opts.fps) && opts.fps > 0 && opts.fps <= 60
      ? Math.round(opts.fps)
      : defaultFps;
  const resolution = (opts.resolution || "720x1280").trim() || "720x1280";

  const defaultSignalsByEngine: Record<ControlVideoEngine, ControlSignalType[]> = {
    "seedance-2.5": ["depth", "openpose"],
    "minimax-h3": ["openpose", "depth"],
    "wan-vace": ["depth", "openpose", "canny"],
  };

  const requestedSignals =
    Array.isArray(opts.signals) && opts.signals.length > 0
      ? [...new Set(opts.signals)]
      : defaultSignalsByEngine[targetEngine];

  const trimArgs = endSec !== null ? `-ss ${startSec} -to ${endSec}` : startSec > 0 ? `-ss ${startSec}` : "";
  const [resW, resH] = resolution.split("x");
  const scaleExpr = resW && resH ? `scale=${resW}:${resH}:force_original_aspect_ratio=decrease,pad=${resW}:${resH}:(ow-iw)/2:(oh-ih)/2` : "scale=720:1280";

  const signals: ControlSignalStep[] = requestedSignals.map((type): ControlSignalStep => {
    if (type === "depth") {
      const outputPath = `${outputDir}/control_depth_vda.mp4`;
      return {
        type: "depth",
        extractor: "video-depth-anything",
        outputPath,
        conditioningStrength: targetEngine === "wan-vace" ? 0.85 : 0.78,
        purpose: "Preserve 3D camera push/pull, spatial depth planes, and foreground/background separation without copying textures or logos.",
        commandHint: `python run_video_depth_anything.py --input "${sourceVideoUri}" --output "${outputPath}" --encoder vitl --fps ${fps} --grayscale${startSec > 0 ? ` --start ${startSec}` : ""}${endSec !== null ? ` --end ${endSec}` : ""}`,
      };
    }

    if (type === "openpose") {
      const outputPath = `${outputDir}/control_openpose_dwpose.mp4`;
      return {
        type: "openpose",
        extractor: "dwpose",
        outputPath,
        conditioningStrength: targetEngine === "minimax-h3" ? 0.9 : 0.82,
        purpose: "Transfer presenter hand gestures, body posture, and product-holding choreography as a skeleton-only map (zero facial identity leak).",
        commandHint: `python extract_dwpose.py --input "${sourceVideoUri}" --output "${outputPath}" --hands --body --no-face-mesh --fps ${fps} --size ${resolution}`,
      };
    }

    const outputPath = `${outputDir}/control_canny_edges.mp4`;
    return {
      type: "canny",
      extractor: "ffmpeg-canny",
      outputPath,
      conditioningStrength: 0.65,
      purpose: "Lock hard architectural edges and product silhouette geometry with face/logo boxes masked out before edge detection.",
      commandHint: `ffmpeg -y ${trimArgs ? `${trimArgs} ` : ""}-i "${sourceVideoUri}" -vf "fps=${fps},${scaleExpr},edgedetect=low=0.12:high=0.28:mode=colormix" -an -c:v libx264 -pix_fmt yuv420p "${outputPath}"`,
    };
  });

  const identityLeakGuards: IdentityLeakGuardPolicy = {
    stripOriginalRgb: true,
    maskFaceBeforeCanny: requestedSignals.includes("canny"),
    stripBrandLogosAndWatermarks: true,
    replaceActorWithReference: Boolean(opts.replacementActorImageUri || requestedSignals.includes("openpose")),
    promptNegativeGuards: [
      "no original reference watermark or platform logo",
      "do not copy source actor facial likeness or clothing text",
      "no competitor packaging, brand marks, or garbled foreign labels",
    ],
  };

  const primaryControlPath = signals[0]?.outputPath ?? `${outputDir}/control_depth_vda.mp4`;
  const secondaryControlPath = signals[1]?.outputPath;
  const brandRef = opts.brandProductImageUri || "<brand_product_image_uri>";
  const actorRef = opts.replacementActorImageUri || "<new_brand_presenter_image_uri>";
  const promptText =
    opts.targetPrompt?.trim() ||
    "Follow the camera trajectory and hand choreography from the structural control video while rendering our brand product and new presenter in clean studio lighting.";

  let enginePayloadTemplate: Record<string, unknown>;
  if (targetEngine === "seedance-2.5") {
    enginePayloadTemplate = {
      model: "bytedance/seedance-2.5",
      mode: "reference-to-video",
      fps,
      resolution,
      references: [
        { token: "@Video1", role: "structural_control", uri: primaryControlPath, signal: signals[0]?.type ?? "depth" },
        ...(secondaryControlPath
          ? [{ token: "@Video2", role: "pose_choreography", uri: secondaryControlPath, signal: signals[1]?.type }]
          : []),
        { token: "@Image1", role: "brand_product", uri: brandRef },
        { token: "@Image2", role: "replacement_actor", uri: actorRef },
      ],
      prompt: `${promptText} Follow @Video1 motion geometry strictly; render @Image1 product and @Image2 presenter only; never copy source textures or logos.`,
      negative_prompt: identityLeakGuards.promptNegativeGuards.join(", "),
    };
  } else if (targetEngine === "minimax-h3") {
    enginePayloadTemplate = {
      model: "minimax/hailuo-h3",
      fps,
      resolution,
      motion_control: {
        control_video_uri: primaryControlPath,
        control_type: signals[0]?.type ?? "openpose",
        strength: signals[0]?.conditioningStrength ?? 0.88,
        ...(secondaryControlPath
          ? { secondary_control_uri: secondaryControlPath, secondary_type: signals[1]?.type }
          : {}),
      },
      subject_reference: [
        { role: "product", image_uri: brandRef },
        { role: "character", image_uri: actorRef },
      ],
      prompt: promptText,
      strip_source_appearance: true,
    };
  } else {
    enginePayloadTemplate = {
      model: "alibaba/wan-2.1-vace-14b",
      task: "vace_control_remix",
      fps,
      resolution,
      control_videos: signals.map((s) => ({
        type: s.type,
        uri: s.outputPath,
        weight: s.conditioningStrength,
      })),
      ref_images: [
        { role: "product", uri: brandRef },
        { role: "presenter", uri: actorRef },
      ],
      src_video_rgb_dropped: true,
      prompt: promptText,
      negative_prompt: identityLeakGuards.promptNegativeGuards.join(", "),
    };
  }

  return {
    version: "1.0",
    targetEngine,
    sourceVideoUri,
    window: { startSec, endSec },
    fps,
    resolution,
    signals,
    identityLeakGuards,
    enginePayloadTemplate,
    summary: `Extract ${signals.map((s) => `${s.type}(${s.extractor})`).join(" + ")} at ${fps}fps (${resolution}) for ${targetEngine} with source RGB stripped to prevent actor/brand leakage.`,
  };
}
