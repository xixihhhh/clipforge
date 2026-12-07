import { describe, it, expect } from "vitest";
import {
  OMNIMODAL_HERO_PRESETS,
  getHeroPreset,
  listHeroPresets,
  validateHeroShotConfig,
  buildHeroShotPlan,
  type HeroReferenceInput,
} from "@/lib/omnimodal-hero";

describe("OMNIMODAL_HERO_PRESETS catalog", () => {
  it("curates Seedance 2.5 (30s, 12 refs), Wan 3.0 / Prime (30s R2V), and MiniMax H3 / Max (15s, 32kHz stereo)", () => {
    expect(OMNIMODAL_HERO_PRESETS.length).toBeGreaterThanOrEqual(5);

    const seedance = getHeroPreset("seedance-2.5-hero-30s")!;
    expect(seedance.modelId).toBe("bytedance/seedance-2.5/reference-to-video");
    expect(seedance.maxSeconds).toBe(30);
    expect(seedance.quotas.maxTotalRefs).toBe(12);
    expect(seedance.audio.nativeSync).toBe(true);
    expect(seedance.audio.supportsVoiceRef).toBe(true);

    const wan = getHeroPreset("wan-3.0-dialogue-30s")!;
    const wanPrime = getHeroPreset("wan-3.0-prime-dialogue-30s")!;
    expect(wan.maxSeconds).toBe(30);
    expect(wanPrime.maxSeconds).toBe(30);
    expect(wan.audio.supportsMultiSpeaker).toBe(true);
    expect(wanPrime.audio.supportsMultiSpeaker).toBe(true);

    const h3 = getHeroPreset("minimax-h3-showcase-15s")!;
    const h3Max = getHeroPreset("minimax-h3-max-showcase-15s")!;
    expect(h3.maxSeconds).toBe(15);
    expect(h3.audio.sampleRateHz).toBe(32000);
    expect(h3.audio.channels).toBe("stereo");
    expect(h3Max.maxSeconds).toBe(15);
    expect(h3Max.audio.sampleRateHz).toBe(32000);

    expect(listHeroPresets("wan-3.0")).toHaveLength(2);
    expect(listHeroPresets("minimax-h3")).toHaveLength(2);
  });
});

describe("buildHeroShotPlan", () => {
  it("builds a 30s Seedance 2.5 plan with up to 12 multi-angle product/actor/voice refs", () => {
    const refs: HeroReferenceInput[] = [
      { url: "https://cdn.example/prod-front.png", role: "product_hero", label: "Front bottle" },
      { url: "https://cdn.example/prod-45.png", role: "product_angle", label: "45-degree cap closeup" },
      { url: "https://cdn.example/prod-back.png", role: "product_angle", label: "Ingredients label" },
      { url: "https://cdn.example/prod-in-hand.png", role: "product_angle" },
      { url: "https://cdn.example/prod-pour.png", role: "product_angle" },
      { url: "https://cdn.example/actor-sheet.png", role: "actor_identity", label: "Mia 4-view sheet" },
      { url: "https://cdn.example/actor-2.png", role: "actor_secondary", label: "Ben co-host" },
      { url: "https://cdn.example/kitchen.png", role: "scene_anchor", label: "Morning sunlit counter" },
      { url: "https://cdn.example/close-table.png", role: "scene_anchor" },
      { url: "https://cdn.example/voice-mia.wav", role: "voice_sample", label: "Mia warm alto" },
      { url: "https://cdn.example/voice-ben.wav", role: "voice_sample", label: "Ben baritone" },
      { url: "https://cdn.example/whip-pan.mp4", role: "motion_ref", label: "Fast orbit camera" },
    ];

    const plan = buildHeroShotPlan({
      presetId: "seedance-2.5-hero-30s",
      productName: "Cold Brew Concentrate",
      hook: "Café-grade iced latte in 5 seconds",
      durationSeconds: 30,
      references: refs,
      beats: [
        {
          startSec: 0,
          endSec: 10,
          visual: "Mia pours concentrate over clear ice on a sunlit counter",
          camera: "slow macro push-in",
          sfx: "crisp ice clink and liquid pour",
          speaker: "Mia",
          dialogue: "Five seconds [pause] and my five-dollar iced latte habit is gone.",
        },
        {
          startSec: 10,
          endSec: 20,
          visual: "Ben takes a sip and reacts with raised eyebrows",
          speaker: "Ben",
          dialogue: "Wait, that actually tastes like cold drip?",
        },
        {
          startSec: 20,
          endSec: 30,
          visual: "Hero bottle spins to center frame beside frosted glass",
          camera: "orbiting macro reveal",
          sfx: "clean glass set-down",
        },
      ],
    });

    expect(plan.validation.ok).toBe(true);
    expect(plan.validation.counts).toEqual({
      totalRefs: 12,
      images: 9,
      videos: 1,
      audios: 2,
      speakers: 2,
    });
    expect(plan.referenceSlots).toHaveLength(12);
    expect(plan.referenceSlots.some((s) => s.token === "@Image1")).toBe(true);
    expect(plan.referenceSlots.some((s) => s.token === "@Audio1")).toBe(true);
    expect(plan.referenceSlots.some((s) => s.token === "@Video1")).toBe(true);
    // [pause] marker must be stripped before native speech generation
    expect(plan.prompt).not.toContain("[pause]");
    expect(plan.prompt).toContain("{Five seconds and my five-dollar iced latte habit is gone.}");
    expect(plan.prompt).toContain("<crisp ice clink and liquid pour>");
    expect(plan.providerOptions).toMatchObject({
      modelId: "bytedance/seedance-2.5/reference-to-video",
      mode: "video-to-video",
      duration: 30,
      audioEnabled: true,
    });
    expect(plan.providerOptions.referenceImageUrls).toHaveLength(9);
    expect(plan.providerOptions.referenceAudioUrls).toHaveLength(2);
    expect(plan.providerOptions.referenceVideoUrls).toHaveLength(1);
  });

  it("builds a Chinese Wan 3.0 Prime multi-speaker R2V plan with @Ref ordering", () => {
    const plan = buildHeroShotPlan({
      presetId: "wan-3.0-prime-dialogue-30s",
      productName: "便携筋膜枪",
      durationSeconds: 24,
      references: [
        { url: "https://cdn.example/product.png", role: "product_hero" },
        { url: "https://cdn.example/host-a.png", role: "actor_identity", label: "小美" },
        { url: "https://cdn.example/host-b.png", role: "actor_secondary", label: "大壮" },
        { url: "https://cdn.example/demo.mp4", role: "motion_ref" },
      ],
      beats: [
        { startSec: 0, endSec: 12, visual: "小美揉着肩膀递给大壮试用", speaker: "小美", dialogue: "加班肩颈僵得要命" },
        { startSec: 12, endSec: 24, visual: "大壮打开筋膜枪贴合斜方肌演示", speaker: "大壮", dialogue: "你试这个三档变频，三分钟就松了" },
      ],
    });

    expect(plan.locale).toBe("zh");
    expect(plan.validation.ok).toBe(true);
    // In `refers` mode, videos lead (@Ref1), then images (@Ref2..4)
    expect(plan.referenceSlots[0]).toMatchObject({ token: "@Ref1", kind: "video" });
    expect(plan.referenceSlots[1]).toMatchObject({ token: "@Ref2", kind: "image" });
    expect(plan.prompt).toContain("多角色按画面左右方位自然轮流发言");
    expect(plan.prompt).toContain("台词（小美）：{加班肩颈僵得要命}");
    expect(plan.prompt).toContain("台词（大壮）：{你试这个三档变频，三分钟就松了}");
  });

  it("builds a MiniMax H3 15s 32kHz stereo showcase plan and warns on multi-speaker scripts", () => {
    const plan = buildHeroShotPlan({
      presetId: "minimax-h3-showcase-15s",
      productName: "Titanium Espresso Tamper",
      durationSeconds: 15,
      soundDesign: "crisp metal click and espresso extraction hiss",
      references: [
        { url: "https://cdn.example/tamper.png", role: "product_hero" },
        { url: "https://cdn.example/tamper-side.png", role: "product_angle" },
      ],
      beats: [
        { startSec: 0, endSec: 7, visual: "Rapid whip-pan down to portafilter", speaker: "HostA", dialogue: "Listen to this click." },
        { startSec: 7, endSec: 15, visual: "High-speed espresso tiger-striping macro", speaker: "HostB", dialogue: "Calibrated every time." },
      ],
    });

    expect(plan.validation.ok).toBe(true);
    expect(plan.validation.warnings).toHaveLength(1);
    expect(plan.prompt).toContain("32kHz stereo");
    expect(plan.providerOptions.modelId).toBe("minimax/h3/reference-to-video");
  });

  it("enforces duration ceiling, ref quotas, voice-ref capability, and beat bounds", () => {
    const h3 = getHeroPreset("minimax-h3-showcase-15s")!;
    const badH3 = validateHeroShotConfig(h3, {
      durationSeconds: 25, // exceeds 15s ceiling
      references: Array.from({ length: 7 }, (_, i) => ({
        url: `https://cdn.example/${i}.png`,
        role: "product_angle" as const,
      })),
      beats: [{ startSec: 0, endSec: 25, visual: "Too long" }],
    });
    expect(badH3.ok).toBe(false);
    expect(badH3.errors.some((e) => /outside.*4–15s/i.test(e))).toBe(true);
    expect(badH3.errors.some((e) => /Total references \(7\) exceed/i.test(e))).toBe(true);
    expect(badH3.errors.some((e) => /Image references \(7\) exceed/i.test(e))).toBe(true);

    const h3Max = getHeroPreset("minimax-h3-max-showcase-15s")!;
    const voiceRejected = validateHeroShotConfig(h3Max, {
      durationSeconds: 10,
      references: [
        { url: "https://cdn.example/first.png", role: "product_hero" },
        { url: "https://cdn.example/voice.wav", role: "voice_sample" },
      ],
      beats: [{ startSec: 0, endSec: 12, visual: "Exceeds duration" }],
    });
    expect(voiceRejected.ok).toBe(false);
    expect(voiceRejected.errors.some((e) => /does not accept voice reference/i.test(e))).toBe(true);
    expect(voiceRejected.errors.some((e) => /exceeding requested duration 10s/i.test(e))).toBe(true);
  });

  it("throws on unknown preset ID", () => {
    expect(() =>
      buildHeroShotPlan({
        presetId: "unknown-model-999",
        productName: "Test",
        references: [{ url: "https://cdn.example/a.png", role: "product_hero" }],
        beats: [{ startSec: 0, endSec: 5, visual: "Shot" }],
      })
    ).toThrow(/Unknown omnimodal hero preset/);
  });
});
