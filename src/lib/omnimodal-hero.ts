/**
 * Omnimodal 15–30s Native Sync-Audio Hero Shot Presets.
 *
 * Curated single-pass hero-shot recipes for 2026 flagship omnimodal video models
 * that generate continuous video + native lip-synced speech + SFX in one pass:
 * - Seedance 2.5 (up to 30s, up to 12 multi-angle product/actor/voice refs)
 * - Wan 3.0 / 3.0 Prime (up to 30s, R2V multi-speaker dialogue)
 * - MiniMax H3 / H3 Max (up to 15s, high-motion product showcase + 32kHz native stereo)
 *
 * Pure module (no I/O): builds deterministic reference slots, validates duration &
 * reference quotas before any billable submit, and outputs a ready-to-submit prompt
 * and provider options payload.
 */

import { stripPauseMarks } from "@/lib/voice-markup";

export type HeroPresetId =
  | "seedance-2.5-hero-30s"
  | "wan-3.0-dialogue-30s"
  | "wan-3.0-prime-dialogue-30s"
  | "minimax-h3-showcase-15s"
  | "minimax-h3-max-showcase-15s";

export type HeroModelFamily = "seedance-2.5" | "wan-3.0" | "minimax-h3";

export type HeroReferenceRole =
  | "product_hero"
  | "product_angle"
  | "actor_identity"
  | "actor_secondary"
  | "scene_anchor"
  | "voice_sample"
  | "motion_ref";

export type HeroReferenceMediaKind = "image" | "video" | "audio";

export interface HeroReferenceInput {
  url: string;
  role: HeroReferenceRole;
  /** Media kind; inferred from role when omitted (`voice_sample` -> audio, `motion_ref` -> video, else image) */
  kind?: HeroReferenceMediaKind;
  /** Human-readable description of this reference (e.g. "45° studio hero bottle", "Host Mia voice") */
  label?: string;
}

export interface HeroReferenceSlot {
  /** 1-based ordinal within its reference channel */
  index: number;
  /** Citation token injected into the prompt (e.g. "@Image1", "@Audio1", "@Ref1") */
  token: string;
  url: string;
  role: HeroReferenceRole;
  kind: HeroReferenceMediaKind;
  label: string;
}

export interface HeroBeat {
  startSec: number;
  endSec: number;
  visual: string;
  camera?: string;
  sfx?: string;
  dialogue?: string;
  speaker?: string;
}

export interface OmnimodalHeroPreset {
  id: HeroPresetId;
  name: string;
  nameZh: string;
  family: HeroModelFamily;
  modelId: string;
  mode: "video-to-video" | "image-to-video";
  minSeconds: number;
  maxSeconds: number;
  defaultSeconds: number;
  audio: {
    nativeSync: boolean;
    sampleRateHz: number;
    channels: "mono" | "stereo";
    supportsMultiSpeaker: boolean;
    supportsVoiceRef: boolean;
  };
  quotas: {
    maxTotalRefs: number;
    maxImages: number;
    maxVideos: number;
    maxAudios: number;
  };
  /** How prompt tokens cite reference slots */
  tokenSyntax: "seedance" | "refers" | "frame";
  recommendedAspectRatios: readonly string[];
  recommendedResolution: string;
  highlights: readonly string[];
}

export const OMNIMODAL_HERO_PRESETS: readonly OmnimodalHeroPreset[] = [
  {
    id: "seedance-2.5-hero-30s",
    name: "Seedance 2.5 · 30s Omnimodal Hero Shot",
    nameZh: "Seedance 2.5 · 30秒全模态主角整片",
    family: "seedance-2.5",
    modelId: "bytedance/seedance-2.5/reference-to-video",
    mode: "video-to-video",
    minSeconds: 4,
    maxSeconds: 30,
    defaultSeconds: 30,
    audio: {
      nativeSync: true,
      sampleRateHz: 48000,
      channels: "stereo",
      supportsMultiSpeaker: true,
      supportsVoiceRef: true,
    },
    quotas: {
      // Up to 12 multimodal references total (e.g. up to 9 images + up to 3 voice/video refs)
      maxTotalRefs: 12,
      maxImages: 9,
      maxVideos: 3,
      maxAudios: 3,
    },
    tokenSyntax: "seedance",
    recommendedAspectRatios: ["9:16", "16:9", "3:4", "1:1"],
    recommendedResolution: "1080p",
    highlights: [
      "30s single-pass multi-shot continuity with native lip-synced dialogue",
      "Up to 12 multi-angle product, actor identity, motion, and voice references",
      "Sound-bracket syntax ({dialogue}, <sfx>, (music)) for zero-splice audio",
    ],
  },
  {
    id: "wan-3.0-dialogue-30s",
    name: "Wan 3.0 · 30s R2V Multi-Speaker Dialogue",
    nameZh: "万相 3.0 · 30秒多角色原声对话",
    family: "wan-3.0",
    modelId: "alibaba/wan-3.0/reference-to-video",
    mode: "video-to-video",
    minSeconds: 2,
    maxSeconds: 30,
    defaultSeconds: 30,
    audio: {
      nativeSync: true,
      sampleRateHz: 44100,
      channels: "stereo",
      supportsMultiSpeaker: true,
      supportsVoiceRef: true,
    },
    quotas: {
      maxTotalRefs: 8,
      maxImages: 5,
      maxVideos: 2,
      maxAudios: 2,
    },
    tokenSyntax: "refers",
    recommendedAspectRatios: ["9:16", "16:9", "1:1"],
    recommendedResolution: "1080p",
    highlights: [
      "30s R2V multi-speaker dialogue with native audio at economical per-second cost",
      "Consistent dual-presenter framing with screen-direction anchoring",
      "Native 1080p with bundled audio track at no extra surcharge",
    ],
  },
  {
    id: "wan-3.0-prime-dialogue-30s",
    name: "Wan 3.0 Prime · 30s R2V Premium Multi-Speaker",
    nameZh: "万相 3.0 Prime · 30秒高配多角色原声对话",
    family: "wan-3.0",
    modelId: "alibaba/wan-3.0-prime/reference-to-video",
    mode: "video-to-video",
    minSeconds: 2,
    maxSeconds: 30,
    defaultSeconds: 30,
    audio: {
      nativeSync: true,
      sampleRateHz: 44100,
      channels: "stereo",
      supportsMultiSpeaker: true,
      supportsVoiceRef: true,
    },
    quotas: {
      maxTotalRefs: 8,
      maxImages: 5,
      maxVideos: 2,
      maxAudios: 2,
    },
    tokenSyntax: "refers",
    recommendedAspectRatios: ["9:16", "16:9", "1:1"],
    recommendedResolution: "1080p",
    highlights: [
      "Higher facial fidelity and dialogue turn-taking for two-hander commerce skits",
      "Full 2–30s native 1080p R2V generation with synced voices",
    ],
  },
  {
    id: "minimax-h3-showcase-15s",
    name: "MiniMax H3 · 15s High-Motion Product Showcase",
    nameZh: "MiniMax H3 · 15秒高动态商品质感大片",
    family: "minimax-h3",
    modelId: "minimax/h3/reference-to-video",
    mode: "video-to-video",
    minSeconds: 4,
    maxSeconds: 15,
    defaultSeconds: 15,
    audio: {
      nativeSync: true,
      sampleRateHz: 32000,
      channels: "stereo",
      supportsMultiSpeaker: false,
      supportsVoiceRef: true,
    },
    quotas: {
      maxTotalRefs: 6,
      maxImages: 4,
      maxVideos: 1,
      maxAudios: 1,
    },
    tokenSyntax: "refers",
    recommendedAspectRatios: ["9:16", "16:9", "1:1"],
    recommendedResolution: "2K",
    highlights: [
      "15s high-motion camera sweeps and physical product interaction at up to 2K",
      "Native 32kHz stereo soundstage (ASMR foley, pours, clicks, voiceover)",
      "Mixed reference array locks product silhouette across fast whip-pans",
    ],
  },
  {
    id: "minimax-h3-max-showcase-15s",
    name: "MiniMax H3 Max · 15s Fast High-Motion Showcase",
    nameZh: "MiniMax H3 Max · 15秒高效商品动态展演",
    family: "minimax-h3",
    modelId: "minimax/h3-max/image-to-video",
    mode: "image-to-video",
    minSeconds: 5,
    maxSeconds: 15,
    defaultSeconds: 15,
    audio: {
      nativeSync: true,
      sampleRateHz: 32000,
      channels: "stereo",
      supportsMultiSpeaker: false,
      supportsVoiceRef: false,
    },
    quotas: {
      maxTotalRefs: 2,
      maxImages: 2,
      maxVideos: 0,
      maxAudios: 0,
    },
    tokenSyntax: "frame",
    recommendedAspectRatios: ["9:16", "16:9"],
    recommendedResolution: "768P",
    highlights: [
      "Fast 5–15s first-to-last frame high-motion showcase",
      "Economical per-second rate with crisp 32kHz stereo foley cues",
    ],
  },
];

export function listHeroPresets(family?: HeroModelFamily): OmnimodalHeroPreset[] {
  return family
    ? OMNIMODAL_HERO_PRESETS.filter((p) => p.family === family)
    : [...OMNIMODAL_HERO_PRESETS];
}

export function getHeroPreset(idOrModel: string): OmnimodalHeroPreset | undefined {
  const key = idOrModel.trim();
  return OMNIMODAL_HERO_PRESETS.find((p) => p.id === key || p.modelId === key);
}

export interface HeroShotValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  counts: {
    totalRefs: number;
    images: number;
    videos: number;
    audios: number;
    speakers: number;
  };
}

export interface HeroShotPlanInput {
  /** Preset ID or exact model ID */
  presetId: HeroPresetId | string;
  /** Product or subject name */
  productName: string;
  /** Core creative hook / selling proposition */
  hook?: string;
  /** Requested output duration in seconds (defaults to preset.defaultSeconds) */
  durationSeconds?: number;
  /** Aspect ratio, defaults to "9:16" */
  aspectRatio?: string;
  /** Reference assets (product angles, actor sheets, voice clips, motion refs) */
  references: HeroReferenceInput[];
  /** Ordered timecoded story beats */
  beats: HeroBeat[];
  /** Explicit prompt language; auto-detected from text when omitted */
  locale?: "zh" | "en";
  /** Optional style directive (e.g. "commercial macro lighting", "raw handheld UGC") */
  visualStyle?: string;
  /** Optional background soundscape / audio directive */
  soundDesign?: string;
}

export interface HeroShotPlan {
  preset: OmnimodalHeroPreset;
  durationSeconds: number;
  aspectRatio: string;
  locale: "zh" | "en";
  referenceSlots: HeroReferenceSlot[];
  prompt: string;
  validation: HeroShotValidation;
  providerOptions: {
    modelId: string;
    mode: "video-to-video" | "image-to-video";
    duration: number;
    audioEnabled: boolean;
    prompt: string;
    firstFrameUrl?: string;
    lastFrameUrl?: string;
    referenceImageUrls?: string[];
    referenceVideoUrls?: string[];
    referenceAudioUrls?: string[];
  };
}

const CJK_RE = /[\u4e00-\u9fff]/;

const ROLE_LABELS: Record<HeroReferenceRole, { zh: string; en: string }> = {
  product_hero: { zh: "商品主图", en: "hero product view" },
  product_angle: { zh: "商品多角度图", en: "product angle reference" },
  actor_identity: { zh: "主角定妆/人物参考", en: "lead actor identity reference" },
  actor_secondary: { zh: "配角人物参考", en: "secondary actor identity reference" },
  scene_anchor: { zh: "场景参考", en: "scene framing anchor" },
  voice_sample: { zh: "人声音色样本", en: "voice timbre reference" },
  motion_ref: { zh: "动作/运镜参考视频", en: "motion & camera reference clip" },
};

function inferKind(ref: HeroReferenceInput): HeroReferenceMediaKind {
  if (ref.kind) return ref.kind;
  if (ref.role === "voice_sample") return "audio";
  if (ref.role === "motion_ref") return "video";
  return "image";
}

function fmtSec(x: number): string {
  return String(Number(x.toFixed(1)));
}

/** Validate duration bounds, reference slot quotas, speaker counts, and beat timing. */
export function validateHeroShotConfig(
  preset: OmnimodalHeroPreset,
  input: Pick<HeroShotPlanInput, "durationSeconds" | "references" | "beats">
): HeroShotValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  const duration = input.durationSeconds ?? preset.defaultSeconds;
  if (!Number.isFinite(duration) || duration <= 0) {
    errors.push(`Duration must be a positive number (received ${String(duration)}).`);
  } else if (duration < preset.minSeconds || duration > preset.maxSeconds) {
    errors.push(
      `Duration ${duration}s is outside ${preset.name}'s supported range (${preset.minSeconds}–${preset.maxSeconds}s).`
    );
  }

  let images = 0;
  let videos = 0;
  let audios = 0;
  for (const ref of input.references) {
    if (!ref.url?.trim()) {
      errors.push(`Reference with role "${ref.role}" has an empty URL.`);
      continue;
    }
    const kind = inferKind(ref);
    if (kind === "image") images++;
    else if (kind === "video") videos++;
    else audios++;
  }
  const totalRefs = images + videos + audios;

  if (totalRefs === 0) {
    errors.push(`At least 1 reference asset is required for ${preset.name}.`);
  }
  if (totalRefs > preset.quotas.maxTotalRefs) {
    errors.push(
      `Total references (${totalRefs}) exceed ${preset.name}'s limit of ${preset.quotas.maxTotalRefs}.`
    );
  }
  if (images > preset.quotas.maxImages) {
    errors.push(
      `Image references (${images}) exceed ${preset.name}'s image quota of ${preset.quotas.maxImages}.`
    );
  }
  if (videos > preset.quotas.maxVideos) {
    errors.push(
      `Video references (${videos}) exceed ${preset.name}'s video quota of ${preset.quotas.maxVideos}.`
    );
  }
  if (audios > preset.quotas.maxAudios) {
    errors.push(
      `Audio/voice references (${audios}) exceed ${preset.name}'s audio quota of ${preset.quotas.maxAudios}.`
    );
  }
  if (audios > 0 && !preset.audio.supportsVoiceRef) {
    errors.push(`${preset.name} does not accept voice reference audio clips.`);
  }

  const speakers = new Set(
    input.beats
      .map((b) => (b.speaker ?? "").trim())
      .filter(Boolean)
  );
  if (speakers.size > 1 && !preset.audio.supportsMultiSpeaker) {
    warnings.push(
      `${preset.name} is tuned for single-narrator/product showcase rather than ${speakers.size}-speaker dialogue; consider Wan 3.0 or Seedance 2.5 for multi-speaker scripts.`
    );
  }

  if (input.beats.length === 0) {
    errors.push("At least 1 timecoded beat is required.");
  }
  for (let i = 0; i < input.beats.length; i++) {
    const b = input.beats[i];
    if (b.startSec < 0 || b.endSec <= b.startSec) {
      errors.push(`Beat ${i + 1} has invalid timecode range [${b.startSec}s–${b.endSec}s].`);
    }
    if (Number.isFinite(duration) && b.endSec > duration + 0.01) {
      errors.push(
        `Beat ${i + 1} ends at ${b.endSec}s, exceeding requested duration ${duration}s.`
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    counts: {
      totalRefs,
      images,
      videos,
      audios,
      speakers: speakers.size,
    },
  };
}

/** Build ordered reference slots with model-specific prompt citation tokens. */
function buildReferenceSlots(
  preset: OmnimodalHeroPreset,
  references: HeroReferenceInput[],
  locale: "zh" | "en"
): HeroReferenceSlot[] {
  const validRefs = references.filter((r) => Boolean(r.url?.trim()));

  if (preset.tokenSyntax === "seedance") {
    let imgIdx = 0;
    let vidIdx = 0;
    let audIdx = 0;
    return validRefs.map((ref) => {
      const kind = inferKind(ref);
      const label = ref.label?.trim() || ROLE_LABELS[ref.role][locale];
      if (kind === "video") {
        vidIdx++;
        return {
          index: vidIdx,
          token: locale === "zh" ? `@视频${vidIdx}` : `@Video${vidIdx}`,
          url: ref.url.trim(),
          role: ref.role,
          kind,
          label,
        };
      }
      if (kind === "audio") {
        audIdx++;
        return {
          index: audIdx,
          token: locale === "zh" ? `@音频${audIdx}` : `@Audio${audIdx}`,
          url: ref.url.trim(),
          role: ref.role,
          kind,
          label,
        };
      }
      imgIdx++;
      return {
        index: imgIdx,
        token: locale === "zh" ? `@图片${imgIdx}` : `@Image${imgIdx}`,
        url: ref.url.trim(),
        role: ref.role,
        kind,
        label,
      };
    });
  }

  if (preset.tokenSyntax === "frame") {
    return validRefs.map((ref, idx) => {
      const kind = inferKind(ref);
      const label = ref.label?.trim() || ROLE_LABELS[ref.role][locale];
      const token =
        idx === 0
          ? locale === "zh"
            ? "首帧"
            : "FirstFrame"
          : locale === "zh"
            ? "尾帧"
            : "EndFrame";
      return {
        index: idx + 1,
        token,
        url: ref.url.trim(),
        role: ref.role,
        kind,
        label,
      };
    });
  }

  // `refers` array order matches buildAtlasVideoBody: videos first, then images, then audios
  const ordered = [
    ...validRefs.filter((r) => inferKind(r) === "video"),
    ...validRefs.filter((r) => inferKind(r) === "image"),
    ...validRefs.filter((r) => inferKind(r) === "audio"),
  ];
  return ordered.map((ref, idx) => {
    const kind = inferKind(ref);
    const label = ref.label?.trim() || ROLE_LABELS[ref.role][locale];
    return {
      index: idx + 1,
      token: `@Ref${idx + 1}`,
      url: ref.url.trim(),
      role: ref.role,
      kind,
      label,
    };
  });
}

/**
 * Build a validated single-pass Hero Shot execution plan (prompt, reference slot bindings,
 * duration/quota validation, and ready-to-submit provider options).
 */
export function buildHeroShotPlan(input: HeroShotPlanInput): HeroShotPlan {
  const preset = getHeroPreset(input.presetId);
  if (!preset) {
    throw new Error(
      `Unknown omnimodal hero preset "${input.presetId}". Available presets: ${OMNIMODAL_HERO_PRESETS.map((p) => p.id).join(", ")}`
    );
  }

  const locale: "zh" | "en" =
    input.locale ??
    (CJK_RE.test(
      `${input.productName} ${input.hook ?? ""} ${input.beats.map((b) => `${b.visual}${b.dialogue ?? ""}`).join(" ")}`
    )
      ? "zh"
      : "en");

  const durationSeconds = Math.round(input.durationSeconds ?? preset.defaultSeconds);
  const aspectRatio = input.aspectRatio?.trim() || preset.recommendedAspectRatios[0] || "9:16";
  const validation = validateHeroShotConfig(preset, {
    durationSeconds,
    references: input.references,
    beats: input.beats,
  });

  const referenceSlots = buildReferenceSlots(preset, input.references, locale);
  const images = referenceSlots.filter((s) => s.kind === "image").map((s) => s.url);
  const videos = referenceSlots.filter((s) => s.kind === "video").map((s) => s.url);
  const audios = referenceSlots.filter((s) => s.kind === "audio").map((s) => s.url);

  const audioSpecLine =
    locale === "zh"
      ? `原生音画同步：${Math.round(preset.audio.sampleRateHz / 1000)}kHz ${preset.audio.channels === "stereo" ? "立体声" : "单声道"}，台词逐字口型同步${preset.audio.supportsMultiSpeaker ? "，多角色按画面左右方位自然轮流发言" : ""}。${input.soundDesign ? `声音设计：${input.soundDesign}。` : ""}`
      : `Native sync-audio: ${Math.round(preset.audio.sampleRateHz / 1000)}kHz ${preset.audio.channels}, verbatim lip-synced speech${preset.audio.supportsMultiSpeaker ? ", clear multi-speaker turn-taking anchored to screen left/right" : ""}.${input.soundDesign ? ` Sound design: ${input.soundDesign}.` : ""}`;

  const refBindingLines = referenceSlots.map((slot) =>
    locale === "zh"
      ? `- ${slot.token}（${ROLE_LABELS[slot.role].zh}）：${slot.label}`
      : `- ${slot.token} (${ROLE_LABELS[slot.role].en}): ${slot.label}`
  );

  const beatLines = input.beats.map((beat, idx) => {
    const cleanLine = stripPauseMarks((beat.dialogue ?? "").trim());
    const speaker = (beat.speaker ?? "").trim();
    const cam = (beat.camera ?? "").trim();
    const sfx = (beat.sfx ?? "").trim();

    if (locale === "zh") {
      const camPart = cam ? `运镜：${cam}。` : "";
      const sfxPart = sfx ? `音效：<${sfx}>。` : "";
      const dlgPart = cleanLine
        ? `台词${speaker ? `（${speaker}）` : ""}：{${cleanLine}}`
        : "（无台词，保留真实环境音与商品动作音效）";
      return `[${fmtSec(beat.startSec)}-${fmtSec(beat.endSec)}秒] 段落${idx + 1}：${beat.visual}。${camPart}${sfxPart}${dlgPart}`;
    }

    const camPart = cam ? `Camera: ${cam}. ` : "";
    const sfxPart = sfx ? `SFX: <${sfx}>. ` : "";
    const dlgPart = cleanLine
      ? `Dialogue${speaker ? ` (${speaker})` : ""}: {${cleanLine}}`
      : "(no speech — natural ambient & product foley only)";
    return `[${fmtSec(beat.startSec)}-${fmtSec(beat.endSec)}s] Beat ${idx + 1}: ${beat.visual}. ${camPart}${sfxPart}${dlgPart}`;
  });

  const promptParts =
    locale === "zh"
      ? [
          `${aspectRatio} 单次全模态主角大片（${preset.nameZh}），总时长 ${durationSeconds} 秒，核心商品：${input.productName}。`,
          input.hook ? `核心卖点与开场钩子：${input.hook}` : "",
          input.visualStyle ? `视觉风格：${input.visualStyle}` : "",
          audioSpecLine,
          refBindingLines.length > 0 ? `参考素材绑定：\n${refBindingLines.join("\n")}` : "",
          "画面中不出现任何字幕、文字水印或贴片。",
          `分段时间轴：\n${beatLines.join("\n")}`,
        ]
      : [
          `${aspectRatio} single-pass omnimodal Hero Shot (${preset.name}), ${durationSeconds}s total, featured product: ${input.productName}.`,
          input.hook ? `Core hook & value prop: ${input.hook}` : "",
          input.visualStyle ? `Visual direction: ${input.visualStyle}` : "",
          audioSpecLine,
          refBindingLines.length > 0 ? `Reference slot bindings:\n${refBindingLines.join("\n")}` : "",
          "No burned-in captions, text overlays, or watermarks anywhere in frame.",
          `Timecoded beats:\n${beatLines.join("\n")}`,
        ];

  const prompt = promptParts.filter(Boolean).join("\n");

  const providerOptions: HeroShotPlan["providerOptions"] =
    preset.mode === "image-to-video"
      ? {
          modelId: preset.modelId,
          mode: "image-to-video",
          duration: durationSeconds,
          audioEnabled: true,
          prompt,
          ...(images[0] ? { firstFrameUrl: images[0] } : {}),
          ...(images[1] ? { lastFrameUrl: images[1] } : {}),
        }
      : {
          modelId: preset.modelId,
          mode: "video-to-video",
          duration: durationSeconds,
          audioEnabled: true,
          prompt,
          ...(images.length > 0 ? { referenceImageUrls: images } : {}),
          ...(videos.length > 0 ? { referenceVideoUrls: videos } : {}),
          ...(audios.length > 0 ? { referenceAudioUrls: audios } : {}),
        };

  return {
    preset,
    durationSeconds,
    aspectRatio,
    locale,
    referenceSlots,
    prompt,
    validation,
    providerOptions,
  };
}
