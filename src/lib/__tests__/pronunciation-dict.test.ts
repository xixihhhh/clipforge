// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DEFAULT_COMMERCE_PRONUNCIATIONS,
  applyPronunciationDict,
  applyPronunciationDictDetailed,
  detectPhoneticScheme,
  entriesFromPronunciationMap,
  formatIndexTTSOverride,
  mergePronunciationDicts,
  type PronunciationEntry,
} from "@/lib/pronunciation-dict";

describe("pronunciation-dict: phonetic detection & IndexTTS-2.5 formatting", () => {
  it("detects Pinyin, CMU ARPAbet, and Japanese Kana schemes accurately", () => {
    expect(detectPhoneticScheme("bo1 se4 yin1")).toBe("pinyin");
    expect(detectPhoneticScheme("S K IH1 N S UW1 T IH0 K AH0 L Z")).toBe("cmu");
    expect(detectPhoneticScheme("シセイドー")).toBe("kana");
    expect(detectPhoneticScheme("plain spoken alias")).toBeUndefined();
  });

  it("formats IndexTTS-2.5 inline phonetic overrides without double-wrapping", () => {
    expect(
      formatIndexTTSOverride({ spoken: "波色因", phonetic: "bo1 se4 yin1", scheme: "pinyin" })
    ).toBe("[bo1 se4 yin1]");
    expect(
      formatIndexTTSOverride({ spoken: "Skin-soo-tih-kuls", phonetic: "S K IH1 N", scheme: "cmu" })
    ).toBe("{S K IH1 N}");
    expect(
      formatIndexTTSOverride({ spoken: "Shee-say-doh", phonetic: "シセイドー", scheme: "kana" })
    ).toBe("シセイドー");
    expect(
      formatIndexTTSOverride({ spoken: "波色因", phonetic: "[bo1 se4 yin1]" })
    ).toBe("[bo1 se4 yin1]");
    expect(
      formatIndexTTSOverride({ spoken: "plain fallback" })
    ).toBe("plain fallback");
  });

  it("converts ad-hoc pronunciationMap into typed entries", () => {
    const entries = entriesFromPronunciationMap({
      "玻色因": "bo1 se4 yin1",
      Skinceuticals: "S K IH1 N S UW1 T IH0 K AH0 L Z",
      Shiseido: "シセイドー",
      "X-Pro": "Ex Pro",
    });
    expect(entries).toHaveLength(4);
    expect(entries.find((e) => e.term === "玻色因")).toMatchObject({
      phonetic: "bo1 se4 yin1",
      scheme: "pinyin",
    });
    expect(entries.find((e) => e.term === "Skinceuticals")).toMatchObject({
      scheme: "cmu",
    });
    expect(entries.find((e) => e.term === "Shiseido")).toMatchObject({
      scheme: "kana",
    });
    expect(entries.find((e) => e.term === "X-Pro")).toMatchObject({
      spoken: "Ex Pro",
    });
  });
});

describe("pronunciation-dict: DEFAULT_COMMERCE_PRONUNCIATIONS & applyPronunciationDict", () => {
  it("contains curated commerce ingredients, brands, and SKU codes", () => {
    const terms = new Set(DEFAULT_COMMERCE_PRONUNCIATIONS.map((e) => e.term));
    expect(terms.has("玻色因")).toBe(true);
    expect(terms.has("烟酰胺")).toBe(true);
    expect(terms.has("Skinceuticals")).toBe(true);
    expect(terms.has("La Roche-Posay")).toBe(true);
    expect(terms.has("Shiseido")).toBe(true);
    expect(terms.has("SPF50+")).toBe(true);
  });

  it("applies plain spoken aliases for standard engines (Edge/OpenAI/MiniMax)", () => {
    const input = "Try Skinceuticals serum with SPF50+ and La Mer cream!";
    const out = applyPronunciationDict(input, undefined, { style: "plain" });
    expect(out).toBe("Try Skin-soo-tih-kuls serum with S P F fifty plus and Lah Mare cream!");

    const zhInput = "这瓶精华含高浓度玻色因和烟酰胺，搭配SK-II神仙水更好用";
    const zhOut = applyPronunciationDict(zhInput, undefined, { style: "plain" });
    expect(zhOut).toBe("这瓶精华含高浓度波色因和烟先安，搭配S K Two神仙水更好用");
  });

  it("applies IndexTTS-2.5 inline Pinyin/CMU/Kana override notation", () => {
    const input = "修丽可Skinceuticals核心成分玻色因，对比Shiseido经典系列";
    const res = applyPronunciationDictDetailed(input, undefined, { style: "index-tts" });
    expect(res.text).toBe(
      "[xiu1 li4 ke3]{S K IH1 N S UW1 T IH0 K AH0 L Z}核心成分[bo1 se4 yin1]，对比シセイドー经典系列"
    );
    expect(res.applied.map((m) => m.term)).toEqual(["修丽可", "Skinceuticals", "玻色因", "Shiseido"]);
    expect(res.applied.every((m) => m.count === 1)).toBe(true);
  });

  it("uses longest-match-first and single-pass replacement (no double substitution)", () => {
    const custom: PronunciationEntry[] = [
      { term: "La", spoken: "Lah" },
      { term: "La Roche-Posay", spoken: "Lah Rosh Po-zay" },
      { term: "Lah", spoken: "SHOULD-NOT-REAPPLY" },
    ];
    const out = applyPronunciationDict("La Roche-Posay vs La", custom, { style: "plain" });
    expect(out).toBe("Lah Rosh Po-zay vs Lah");
  });

  it("respects Latin word boundaries, case sensitivity, and language filters", () => {
    const custom: PronunciationEntry[] = [
      { term: "Aesop", spoken: "Ee-sop", lang: "en" },
      { term: "mAh", spoken: "milliamp hours", caseSensitive: true, lang: "en" },
      { term: "玻色因", spoken: "波色因", phonetic: "bo1 se4 yin1", scheme: "pinyin", lang: "zh" },
    ];
    // Must not corrupt words containing "Aesop" as substring
    expect(applyPronunciationDict("Aesop and Aesopic", custom)).toBe("Ee-sop and Aesopic");
    // Case-sensitive mAh should not match "mah"
    expect(applyPronunciationDict("5000mAh vs mah", custom)).toBe("5000milliamp hours vs mah");
    // Language filter isolates zh vs en entries
    expect(applyPronunciationDict("Aesop 玻色因", custom, { lang: "zh-CN" })).toBe("Aesop 波色因");
    expect(applyPronunciationDict("Aesop 玻色因", custom, { lang: "en-US" })).toBe("Ee-sop 玻色因");
  });

  it("merges brand dictionaries and lets explicit overrides win", () => {
    const base: PronunciationEntry[] = [
      { term: "BrandX", spoken: "Brand Eks", phonetic: "B R AE1 N D", scheme: "cmu" },
    ];
    const brandOverride: PronunciationEntry[] = [
      { term: "brandx", spoken: "Brand Cross" },
    ];
    const merged = mergePronunciationDicts(base, brandOverride);
    expect(merged).toHaveLength(1);
    expect(merged[0].spoken).toBe("Brand Cross");

    const withMap = applyPronunciationDict("玻色因和BrandX", merged, {
      style: "index-tts",
      includeDefaults: true,
      overrides: { "玻色因": "bo2 se4 yin1" },
    });
    expect(withMap).toBe("[bo2 se4 yin1]和Brand Cross");
  });
});
