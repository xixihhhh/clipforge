/**
 * Brand / SKU / Ingredient Pronunciation Dictionary.
 *
 * Pure data & string transformation utilities (client + server safe, zero server-only deps).
 * Solves a top commerce voiceover pain point: TTS engines frequently mispronounce skincare
 * ingredients (玻色因 / 烟酰胺 / 神经酰胺), overseas brand names (Skinceuticals / La Roche-Posay /
 * L'Occitane / Shiseido), and SKU/spec codes (SPF50+ / PA++++ / mAh / 4K60).
 *
 * Supports two output modes:
 * - "plain": spoken-text phonetic aliases safe for standard engines (Edge TTS, OpenAI, MiniMax,
 *   Atlas, fal.ai, Kokoro-FastAPI, Qwen3-TTS, CosyVoice, MOSS-TTS-Nano).
 * - "index-tts": inline Pinyin (`[bo1 se4 yin1]`), CMU ARPAbet (`{S K IH1 N ...}`), and Japanese
 *   Kana (`シセイドー`) pronunciation override notation for IndexTTS-2.5.
 */

export type PronunciationStyle = "plain" | "index-tts";

export type PronunciationCategory =
  | "brand"
  | "ingredient"
  | "sku"
  | "unit"
  | "abbreviation"
  | "custom";

export type PhoneticScheme = "pinyin" | "cmu" | "kana";

export interface PronunciationEntry {
  /** Exact term/token to match (e.g. "玻色因", "Skinceuticals", "SPF50+") */
  term: string;
  /** Spoken plain-text alias for standard TTS engines */
  spoken: string;
  /** Optional IndexTTS-2.5 inline phonetic override (numbered Pinyin, CMU ARPAbet, or Kana) */
  phonetic?: string;
  /** Phonetic notation system used in `phonetic` */
  scheme?: PhoneticScheme;
  /** Optional language tag ("zh", "en", "ja", "multi"); omitted means all languages */
  lang?: string;
  /** Optional organizational category */
  category?: PronunciationCategory;
  /** Whether Latin matching is case-sensitive (default: false) */
  caseSensitive?: boolean;
  /** Optional human-readable note */
  notes?: string;
}

export interface PronunciationApplyOptions {
  /** Output style: "plain" (spoken aliases) or "index-tts" (inline Pinyin/CMU/Kana). Default: "plain" */
  style?: PronunciationStyle;
  /**
   * Whether to layer DEFAULT_COMMERCE_PRONUNCIATIONS beneath caller-supplied entries.
   * Defaults to `true` when `entries` is omitted/undefined, and `false` when caller passes an explicit array.
   */
  includeDefaults?: boolean;
  /** Ad-hoc `term -> override` map (e.g. IndexTTS-2.5 `pronunciationMap`); highest precedence */
  overrides?: Record<string, string>;
  /** Optional language tag filter (e.g. "zh", "zh-CN", "en-US", "ja") */
  lang?: string;
}

export interface PronunciationMatchSummary {
  term: string;
  replacement: string;
  count: number;
}

export interface PronunciationApplyResult {
  text: string;
  applied: PronunciationMatchSummary[];
}

/** Curated e-commerce / beauty / skincare / CPG / tech pronunciation dictionary. */
export const DEFAULT_COMMERCE_PRONUNCIATIONS: readonly PronunciationEntry[] = [
  // ---- Skincare & Beauty Ingredients (ZH) ----
  {
    term: "玻色因",
    spoken: "波色因",
    phonetic: "bo1 se4 yin1",
    scheme: "pinyin",
    lang: "zh",
    category: "ingredient",
    notes: "Prevent polyphone misreading on 色 (shai3 vs se4)",
  },
  {
    term: "烟酰胺",
    spoken: "烟先安",
    phonetic: "yan1 xian1 an4",
    scheme: "pinyin",
    lang: "zh",
    category: "ingredient",
    notes: "Niacinamide: 酰 reads xian1, 胺 reads an4",
  },
  {
    term: "神经酰胺",
    spoken: "神经先安",
    phonetic: "shen2 jing1 xian1 an4",
    scheme: "pinyin",
    lang: "zh",
    category: "ingredient",
    notes: "Ceramide: correct technical pronunciation",
  },
  {
    term: "视黄醇",
    spoken: "视黄醇",
    phonetic: "shi4 huang2 chun2",
    scheme: "pinyin",
    lang: "zh",
    category: "ingredient",
    notes: "Retinol",
  },
  {
    term: "角鲨烷",
    spoken: "角杀完",
    phonetic: "jiao3 sha1 wan2",
    scheme: "pinyin",
    lang: "zh",
    category: "ingredient",
    notes: "Squalane: avoid jue2 / wan4 misreads",
  },
  {
    term: "依克多因",
    spoken: "依克多因",
    phonetic: "yi1 ke4 duo1 yin1",
    scheme: "pinyin",
    lang: "zh",
    category: "ingredient",
    notes: "Ectoin",
  },
  {
    term: "麦角硫因",
    spoken: "麦角流因",
    phonetic: "mai4 jiao3 liu2 yin1",
    scheme: "pinyin",
    lang: "zh",
    category: "ingredient",
    notes: "Ergothioneine",
  },
  {
    term: "重磅纯棉",
    spoken: "重磅纯棉",
    phonetic: "zhong4 bang4 chun2 mian2",
    scheme: "pinyin",
    lang: "zh",
    category: "sku",
    notes: "Polyphone 重 reads zhong4 (heavyweight), not chong2",
  },
  // ---- Global Beauty / Lifestyle Brands ----
  {
    term: "Skinceuticals",
    spoken: "Skin-soo-tih-kuls",
    phonetic: "S K IH1 N S UW1 T IH0 K AH0 L Z",
    scheme: "cmu",
    lang: "en",
    category: "brand",
  },
  {
    term: "La Roche-Posay",
    spoken: "Lah Rosh Po-zay",
    phonetic: "L AA1 R OW1 SH P OW0 Z EY1",
    scheme: "cmu",
    lang: "en",
    category: "brand",
  },
  {
    term: "L'Occitane",
    spoken: "Lock-see-tahn",
    phonetic: "L AA1 K S IY0 T AA1 N",
    scheme: "cmu",
    lang: "en",
    category: "brand",
  },
  {
    term: "La Mer",
    spoken: "Lah Mare",
    phonetic: "L AA1 M EH1 R",
    scheme: "cmu",
    lang: "en",
    category: "brand",
  },
  {
    term: "Kiehl's",
    spoken: "Keels",
    phonetic: "K IY1 L Z",
    scheme: "cmu",
    lang: "en",
    category: "brand",
  },
  {
    term: "Aesop",
    spoken: "Ee-sop",
    phonetic: "IY1 S AA2 P",
    scheme: "cmu",
    lang: "en",
    category: "brand",
  },
  {
    term: "Shiseido",
    spoken: "Shee-say-doh",
    phonetic: "シセイドー",
    scheme: "kana",
    lang: "ja",
    category: "brand",
  },
  {
    term: "SK-II",
    spoken: "S K Two",
    phonetic: "EH1 S K EY1 T UW1",
    scheme: "cmu",
    lang: "multi",
    category: "brand",
  },
  {
    term: "Lululemon",
    spoken: "Loo-loo-lemon",
    phonetic: "L UW1 L UW0 L EH1 M AH0 N",
    scheme: "cmu",
    lang: "en",
    category: "brand",
  },
  {
    term: "修丽可",
    spoken: "修丽可",
    phonetic: "xiu1 li4 ke3",
    scheme: "pinyin",
    lang: "zh",
    category: "brand",
  },
  {
    term: "赫莲娜",
    spoken: "赫莲娜",
    phonetic: "he4 lian2 na4",
    scheme: "pinyin",
    lang: "zh",
    category: "brand",
  },
  // ---- SKU / Spec / Unit Codes ----
  {
    term: "SPF50+",
    spoken: "S P F fifty plus",
    phonetic: "EH1 S P IY1 EH1 F F IH1 F T IY0 P L AH1 S",
    scheme: "cmu",
    lang: "en",
    category: "sku",
  },
  {
    term: "PA++++",
    spoken: "P A four plus",
    phonetic: "P IY1 EY1 F AO1 R P L AH1 S",
    scheme: "cmu",
    lang: "en",
    category: "sku",
  },
  {
    term: "4K60",
    spoken: "four K sixty",
    phonetic: "F AO1 R K EY1 S IH1 K S T IY0",
    scheme: "cmu",
    lang: "en",
    category: "sku",
  },
  {
    term: "Type-C",
    spoken: "Type C",
    phonetic: "T AY1 P S IY1",
    scheme: "cmu",
    lang: "multi",
    category: "sku",
  },
  {
    term: "mAh",
    spoken: "milliamp hours",
    phonetic: "M IH1 L IY0 AE2 M P AW1 ER0 Z",
    scheme: "cmu",
    lang: "en",
    category: "unit",
    caseSensitive: true,
  },
];

const PINYIN_TOKEN_RE = /^[a-züv]+[1-5]$/i;
const CMU_TOKEN_RE = /^[A-Z]{1,2}[0-2]?$/;
const KANA_ONLY_RE = /^[\u3040-\u309F\u30A0-\u30FFー・\s]+$/;

/** Infer phonetic notation scheme from a raw phonetic string. */
export function detectPhoneticScheme(phonetic: string): PhoneticScheme | undefined {
  const trimmed = phonetic.trim();
  if (!trimmed) return undefined;
  const unwrapped = trimmed.replace(/^[\[{<]|[\]}>]$/g, "").trim();
  if (!unwrapped) return undefined;
  if (KANA_ONLY_RE.test(unwrapped)) return "kana";
  const tokens = unwrapped.split(/\s+/).filter(Boolean);
  if (tokens.length > 0 && tokens.every((t) => PINYIN_TOKEN_RE.test(t))) return "pinyin";
  if (tokens.length > 0 && tokens.every((t) => CMU_TOKEN_RE.test(t)) && /[0-2]/.test(unwrapped)) {
    return "cmu";
  }
  return undefined;
}

/**
 * Format an entry as an IndexTTS-2.5 inline phonetic override token:
 * - Pinyin → `[bo1 se4 yin1]`
 * - CMU ARPAbet → `{S K IH1 N ...}`
 * - Japanese Kana → `シセイドー` (passed cleanly without redundant brackets)
 * Already-delimited phonetic overrides (`[...]`, `{...}`, `<...>`) are preserved verbatim.
 */
export function formatIndexTTSOverride(entry: Pick<PronunciationEntry, "spoken" | "phonetic" | "scheme">): string {
  const raw = entry.phonetic?.trim();
  if (!raw) return entry.spoken;
  if (
    (raw.startsWith("[") && raw.endsWith("]")) ||
    (raw.startsWith("{") && raw.endsWith("}")) ||
    (raw.startsWith("<") && raw.endsWith(">"))
  ) {
    return raw;
  }
  const scheme = entry.scheme ?? detectPhoneticScheme(raw);
  if (scheme === "pinyin") return `[${raw}]`;
  if (scheme === "cmu") return `{${raw}}`;
  if (scheme === "kana") return raw;
  // Fallback for custom phonetic guides
  return `[${raw}]`;
}

/** Convert an ad-hoc `term -> pronunciation` map into structured PronunciationEntry records. */
export function entriesFromPronunciationMap(map: Record<string, string>): PronunciationEntry[] {
  const entries: PronunciationEntry[] = [];
  for (const [rawTerm, rawValue] of Object.entries(map)) {
    const term = rawTerm.trim();
    const value = rawValue.trim();
    if (!term || !value) continue;
    const scheme = detectPhoneticScheme(value);
    const isAlreadyTagged =
      (value.startsWith("[") && value.endsWith("]")) ||
      (value.startsWith("{") && value.endsWith("}")) ||
      (value.startsWith("<") && value.endsWith(">"));
    entries.push({
      term,
      spoken: value,
      ...(scheme || isAlreadyTagged ? { phonetic: value, ...(scheme ? { scheme } : {}) } : {}),
      category: "custom",
    });
  }
  return entries;
}

/**
 * Merge multiple pronunciation dictionaries. Later lists override earlier lists on matching terms
 * (case-insensitive for Latin terms, exact match for CJK/case-sensitive terms).
 */
export function mergePronunciationDicts(
  ...lists: Array<readonly PronunciationEntry[] | undefined | null>
): PronunciationEntry[] {
  const byKey = new Map<string, PronunciationEntry>();
  for (const list of lists) {
    if (!list) continue;
    for (const entry of list) {
      const term = entry.term.trim();
      if (!term) continue;
      const key = entry.caseSensitive ? `exact:${term}` : `ci:${term.toLowerCase()}`;
      byKey.set(key, { ...entry, term });
    }
  }
  return Array.from(byKey.values());
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function primaryLang(lang?: string): string {
  return (lang ?? "").trim().toLowerCase().split(/[-_]/)[0];
}

function entryMatchesLang(entry: PronunciationEntry, targetLang?: string): boolean {
  const target = primaryLang(targetLang);
  if (!target) return true;
  const entryLang = primaryLang(entry.lang);
  if (!entryLang || entryLang === "multi") return true;
  return entryLang === target;
}

function buildTermPattern(term: string): string {
  const escaped = escapeRegExp(term);
  // Letters must not glue onto adjacent letters (e.g. "Aesop" must not match inside "Aesopic"),
  // while still matching immediately after digits in SKU/unit codes like "5000mAh".
  // Digits must not glue onto adjacent digits/letters (e.g. "4K60" must not match inside "14K60").
  const prefix = /^[A-Za-z]/.test(term)
    ? "(?<![A-Za-z])"
    : /^[0-9]/.test(term)
      ? "(?<![A-Za-z0-9])"
      : "";
  const suffix = /[A-Za-z]$/.test(term)
    ? "(?![A-Za-z])"
    : /[0-9]$/.test(term)
      ? "(?![A-Za-z0-9])"
      : "";
  return `${prefix}${escaped}${suffix}`;
}

/**
 * Apply brand/SKU/ingredient pronunciation replacements in a single longest-match-first pass
 * (preventing double-substitution or overlapping-term corruption) and return match telemetry.
 */
export function applyPronunciationDictDetailed(
  text: string,
  entries?: readonly PronunciationEntry[],
  options: PronunciationApplyOptions = {}
): PronunciationApplyResult {
  if (!text) return { text, applied: [] };

  const style: PronunciationStyle = options.style ?? "plain";
  const includeDefaults = options.includeDefaults ?? entries === undefined;
  const overrideEntries = options.overrides ? entriesFromPronunciationMap(options.overrides) : [];

  const merged = mergePronunciationDicts(
    includeDefaults ? DEFAULT_COMMERCE_PRONUNCIATIONS : undefined,
    entries,
    overrideEntries
  ).filter((entry) => entryMatchesLang(entry, options.lang));

  if (merged.length === 0) return { text, applied: [] };

  // Longest-match-first so "La Roche-Posay" beats "La" and "SPF50+" beats "SPF50"
  const sorted = [...merged].sort((a, b) => b.term.length - a.term.length);

  const exactMap = new Map<string, PronunciationEntry>();
  const ciMap = new Map<string, PronunciationEntry>();
  for (const entry of sorted) {
    if (entry.caseSensitive) {
      exactMap.set(entry.term, entry);
    } else {
      ciMap.set(entry.term.toLowerCase(), entry);
    }
  }

  const pattern = sorted.map((e) => buildTermPattern(e.term)).join("|");
  // Global case-insensitive scan; caseSensitive entries are verified inside the callback
  const regex = new RegExp(pattern, "gi");
  const counts = new Map<string, PronunciationMatchSummary>();

  const transformed = text.replace(regex, (matched) => {
    const entry = exactMap.get(matched) ?? ciMap.get(matched.toLowerCase());
    if (!entry) return matched;
    if (entry.caseSensitive && matched !== entry.term) return matched;

    const replacement =
      style === "index-tts" ? formatIndexTTSOverride(entry) : entry.spoken;

    const prev = counts.get(entry.term);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(entry.term, { term: entry.term, replacement, count: 1 });
    }
    return replacement;
  });

  return {
    text: transformed,
    applied: Array.from(counts.values()),
  };
}

/**
 * Apply brand/SKU/ingredient pronunciation replacements and return the transformed text.
 */
export function applyPronunciationDict(
  text: string,
  entries?: readonly PronunciationEntry[],
  options?: PronunciationApplyOptions
): string {
  return applyPronunciationDictDetailed(text, entries, options).text;
}
