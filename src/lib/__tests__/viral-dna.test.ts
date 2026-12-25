import { describe, expect, it } from "vitest";
import {
  buildControlExtractPlan,
  normalizeViralDnaReport,
  renderViralDnaMarkdown,
  VIRAL_SHOT_MODALITIES,
  viralDnaToShotManifest,
  type ViralDnaInput,
} from "@/lib/viral-dna";
import { importManifestToClipForgeShots, parseUnifiedShotManifest } from "@/lib/shot-manifest";

const SAMPLE_VIRAL_DNA: ViralDnaInput = {
  title: "Sunscreen Mist 15s Viral Deconstruction",
  sourceUrl: "https://example.com/viral/sunscreen-mist",
  platform: "douyin",
  aspectRatio: "9:16",
  fps: 30,
  productCategory: "beauty",
  audioProfile: {
    voiceStyle: "energetic UGC female, 1.1x cadence",
    bgmMood: "upbeat house pluck",
    bgmBpm: 124,
    sfxCues: ["mist spray hiss @0.2s", "cash register slam @8.5s"],
  },
  hook: {
    psychology: ["comment_reply", "visual_contrast", "price_shock"],
    hookWindowSec: 2.5,
    visualHook: "Presenter sprays micro-mist over makeup under harsh daylight with zero smudge.",
    audioHook: "Wait—you really think SPF mist ruins foundation?",
    textHook: "Reply to @mia: Does it ruin makeup?",
    retentionMechanism: "Opens on real buyer skepticism, resolves visually within 2s, then drops factory-direct receipt.",
  },
  complianceFlags: ["Avoid claiming '100% waterproof' — use lab-measured SPF50+ PA++++ only."],
  shots: [
    {
      shotIndex: 1,
      startSec: 0,
      endSec: 2.5,
      modality: "talking_avatar",
      role: "hook",
      visualSummary: "Host holds mist bottle near cheek while answering pinned comment bubble",
      voiceover: "Wait—you really think SPF mist ruins foundation?",
      onScreenText: "Reply to @mia: Does it ruin makeup?",
      cameraLighting: {
        framing: "medium close-up",
        movement: "handheld micro-push",
        lighting: "bright window key + soft bounce",
        lensHint: "35mm f/2.0",
      },
      reversePrompt: "Medium close-up of a cheerful creator holding a frosted mist bottle near cheek in sunlit room, handheld micro-push, crisp daylight.",
      overlayPreset: "live-comment-box",
      beatAligned: true,
      transitionOut: "cut",
    },
    {
      shotIndex: 2,
      startSec: 2.5,
      endSec: 5.0,
      modality: "product_macro",
      role: "product_reveal",
      visualSummary: "Ultra-slow-motion micro-droplet cloud spraying across backlit backdrop",
      voiceover: "Look at this micron nozzle—finer than setting spray.",
      cameraLighting: {
        framing: "extreme macro",
        movement: "slow dolly left",
        lighting: "strong rim backlight",
        colorGrade: "clean neutral airy",
      },
      reversePrompt: "Extreme macro slow-motion shot of ultra-fine translucent sunscreen mist cloud emerging from matte white atomizer, backlit studio rim light.",
      overlayPreset: "ticking-checklist",
      beatAligned: true,
      transitionOut: "whip",
    },
    {
      shotIndex: 3,
      startSec: 5.0,
      endSec: 7.5,
      modality: "live_action",
      role: "demo",
      visualSummary: "Split tissue-blot test showing zero makeup transfer",
      voiceover: "Blot right after—zero foundation transfer.",
      cameraLighting: {
        framing: "tight close-up",
        movement: "static tripod",
        lighting: "soft ring key",
      },
      reversePrompt: "Tight close-up of white blotting paper gently pressed onto freshly misted cheek and lifted clean with zero residue.",
      overlayPreset: "before-after-wipe",
      beatAligned: false,
      transitionOut: "cut",
    },
    {
      shotIndex: 4,
      startSec: 7.5,
      endSec: 9.8,
      modality: "screen_demo",
      role: "social_proof",
      visualSummary: "Lab UV-camera screen recording demonstrating uniform coverage",
      voiceover: "Under a UV camera, every millimeter locks in evenly.",
      cameraLighting: {
        framing: "screen capture",
        movement: "pan zoom callout",
        lighting: "screen-lit neutral",
      },
      reversePrompt: "Clean split-screen UI demonstration showing UV camera sensor scan turning uniform dark purple across skin.",
      beatAligned: true,
      transitionOut: "cut",
    },
    {
      shotIndex: 5,
      startSec: 9.8,
      endSec: 12.2,
      modality: "code_overlay",
      role: "offer",
      visualSummary: "Giant price-drop slam card composited behind presenter shoulders",
      voiceover: "Counter price is 299, today's drop is 99.",
      onScreenText: "¥299 → ¥99",
      cameraLighting: {
        framing: "medium bust",
        movement: "punch-in zoom",
        lighting: "studio key + cyan rim",
      },
      reversePrompt: "Medium bust shot of presenter gesturing toward space behind shoulders reserved for depth-matted giant price slam overlay.",
      overlayPreset: "price-drop-slam",
      beatAligned: true,
      transitionOut: "fade",
    },
    {
      shotIndex: 6,
      startSec: 12.2,
      endSec: 15.0,
      modality: "ai_generated",
      role: "cta",
      visualSummary: "Stylized product pedestal hero shot with water mist shimmer",
      voiceover: "Tap the cart below before the studio bundle sells out.",
      onScreenText: "Tap Cart · Today Only",
      cameraLighting: {
        framing: "hero tabletop",
        movement: "gentle orbit",
        lighting: "warm golden key",
      },
      reversePrompt: "Commercial tabletop hero shot of sleek matte sunscreen mist bottle on travertine stone with soft sunlit water droplets.",
      overlayPreset: "cta-pill",
      beatAligned: true,
      transitionOut: "fade",
    },
  ],
};

describe("viral-dna forensic deconstruction", () => {
  it("normalizes all 6 shot modalities and computes pacing metrics accurately", () => {
    const report = normalizeViralDnaReport(SAMPLE_VIRAL_DNA);

    expect(report.version).toBe("1.0");
    expect(report.pacing.totalDurationSec).toBe(15);
    expect(report.pacing.shotCount).toBe(6);
    expect(report.pacing.avgShotSec).toBe(2.5);
    expect(report.pacing.cutsPer10s).toBeCloseTo(3.33, 2);
    expect(report.pacing.estimatedBpm).toBe(124);
    expect(report.pacing.rhythmProfile).toBe("beat_synced");

    // All 6 modalities classified accurately
    for (const mod of VIRAL_SHOT_MODALITIES) {
      expect(report.modalityBreakdown[mod]).toBe(1);
    }
  });

  it("renders clean, token-efficient VIDEO.md markdown ready for coding agents and directors", () => {
    const md = renderViralDnaMarkdown(SAMPLE_VIRAL_DNA);

    expect(md).toContain("schema: clipforge-viral-dna/1.0");
    expect(md).toContain("# VIDEO.md — Sunscreen Mist 15s Viral Deconstruction");
    expect(md).toContain("## 1. Hook Psychology (0–2.5s)");
    expect(md).toContain("`comment_reply`, `visual_contrast`, `price_shock`");
    expect(md).toContain("## 2. Pacing & Modality Breakdown");
    expect(md).toContain("3.33 cuts / 10s");
    expect(md).toContain("## 3. Forensic Shot Table");
    expect(md).toContain("`live-comment-box`");
    expect(md).toContain("`price-drop-slam`");
    expect(md).toContain("## 4. Reverse-Engineered Shot Prompts");
    expect(md).toContain("## 5. Brand-Safe Remix Directives");
    expect(md).toContain("Compliance Watchlist");
  });

  it("converts directly to ClipForge shot-manifest.json v1.0 and round-trips through importer", () => {
    const manifest = viralDnaToShotManifest(SAMPLE_VIRAL_DNA, {
      projectId: "proj-dna-1",
      sourceUriByShotIndex: {
        1: "/api/files/proj-dna-1/shot1.mp4",
        2: "/api/files/proj-dna-1/shot2.mp4",
      },
      bgmTrackUri: "/api/files/proj-dna-1/bgm.mp3",
      language: "en",
    });

    const validated = parseUnifiedShotManifest(manifest);
    expect(validated.schema_version).toBe("1.0");
    expect(validated.source_tool).toBe("clipforge");
    expect(validated.shots).toHaveLength(6);
    expect(validated.shots[0].id).toBe("shot-001");
    expect(validated.shots[0].hook).toBe("Reply to @mia: Does it ruin makeup?");
    expect(validated.shots[0].source_uri).toBe("/api/files/proj-dna-1/shot1.mp4");
    expect(validated.tracks.some((t) => t.kind === "overlay")).toBe(true);
    expect(validated.tracks.some((t) => t.kind === "audio" && t.role === "bgm")).toBe(true);

    const imported = importManifestToClipForgeShots(validated);
    expect(imported.shots).toHaveLength(6);
    expect(imported.totalDurationSec).toBe(15);
    expect(imported.shots[0].type).toBe("hook");
    expect(imported.shots[5].type).toBe("cta");
  });
});

describe("buildControlExtractPlan", () => {
  it("generates Depth (Video Depth Anything) / OpenPose (DWPose) / Canny plans for Seedance 2.5, MiniMax H3, and Wan VACE", () => {
    const seedance = buildControlExtractPlan({
      sourceVideoUri: "/data/ref/viral-01.mp4",
      targetEngine: "seedance-2.5",
      startSec: 0.5,
      endSec: 5.5,
      brandProductImageUri: "/data/brand/bottle.png",
      replacementActorImageUri: "/data/brand/host.png",
    });
    expect(seedance.targetEngine).toBe("seedance-2.5");
    expect(seedance.signals.map((s) => s.extractor)).toEqual(["video-depth-anything", "dwpose"]);
    expect(seedance.identityLeakGuards.stripOriginalRgb).toBe(true);
    expect(seedance.identityLeakGuards.stripBrandLogosAndWatermarks).toBe(true);
    expect(seedance.enginePayloadTemplate).toMatchObject({
      model: "bytedance/seedance-2.5",
      mode: "reference-to-video",
    });

    const minimax = buildControlExtractPlan({
      sourceVideoUri: "/data/ref/viral-01.mp4",
      targetEngine: "minimax-h3",
      signals: ["openpose", "depth"],
      brandProductImageUri: "/data/brand/bottle.png",
    });
    expect(minimax.targetEngine).toBe("minimax-h3");
    expect(minimax.signals[0].extractor).toBe("dwpose");
    expect(minimax.enginePayloadTemplate).toMatchObject({
      model: "minimax/hailuo-h3",
      strip_source_appearance: true,
    });

    const wanVace = buildControlExtractPlan({
      sourceVideoUri: "/data/ref/viral-01.mp4",
      targetEngine: "wan-vace",
      signals: ["depth", "openpose", "canny"],
      resolution: "720x1280",
    });
    expect(wanVace.fps).toBe(16);
    expect(wanVace.signals.map((s) => s.extractor)).toEqual([
      "video-depth-anything",
      "dwpose",
      "ffmpeg-canny",
    ]);
    expect(wanVace.identityLeakGuards.maskFaceBeforeCanny).toBe(true);
    expect(wanVace.signals[2].commandHint).toContain("edgedetect=");
    expect(wanVace.enginePayloadTemplate).toMatchObject({
      model: "alibaba/wan-2.1-vace-14b",
      src_video_rgb_dropped: true,
    });
  });

  it("rejects empty sourceVideoUri", () => {
    expect(() => buildControlExtractPlan({ sourceVideoUri: "   ", targetEngine: "seedance-2.5" })).toThrow();
  });
});
