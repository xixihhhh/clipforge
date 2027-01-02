#!/usr/bin/env node
/**
 * ClipForge MCP Server — exposes ClipForge's "one-sentence-to-video" pipeline as MCP tools,
 * allowing any MCP client (Claude Desktop / Claude Code / Cursor, etc.) to drive video generation directly.
 *
 * Design: this service is a thin wrapper around the ClipForge HTTP API (reusing all its orchestration:
 * DB / FFmpeg / free TTS / free stock), communicating with the client via stdio.
 * Only "generate script" requires an LLM Key; Openverse stock + Edge TTS are fully key-free.
 *
 * Environment variables:
 *   CLIPFORGE_BASE_URL     ClipForge instance URL (default http://localhost:3000; run `pnpm dev` / `pnpm start` first)
 *   CLIPFORGE_LLM_BASE_URL LLM endpoint (OpenAI-compatible, e.g. https://api.atlascloud.ai/v1)
 *   CLIPFORGE_LLM_API_KEY  LLM key (required for script generation; omitting it gives a clear prompt in create_video / generate_script)
 *   CLIPFORGE_LLM_MODEL    LLM model name (e.g. deepseek-ai/deepseek-v4-pro)
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { verifyRelink } from "./relink-verify.mjs";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const BASE_URL = (process.env.CLIPFORGE_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");

function absUrl(path) {
  if (!path || typeof path !== "string") return undefined;
  return /^https?:\/\//i.test(path) ? path : `${BASE_URL}${path.startsWith("/") ? "" : "/"}${path}`;
}
const LLM = {
  baseUrl: process.env.CLIPFORGE_LLM_BASE_URL || "",
  apiKey: process.env.CLIPFORGE_LLM_API_KEY || "",
  model: process.env.CLIPFORGE_LLM_MODEL || "",
};

// Free stock source keys (optional): when provided, adds high-quality Pexels/Pixabay video; without them, keyless Wikimedia video + Openverse images are still available
const STOCK_KEYS = {};
if (process.env.CLIPFORGE_PIXABAY_KEY) STOCK_KEYS.pixabay = process.env.CLIPFORGE_PIXABAY_KEY;
if (process.env.CLIPFORGE_PEXELS_KEY) STOCK_KEYS.pexels = process.env.CLIPFORGE_PEXELS_KEY;

const NARRATION_STYLES = ["knowledge", "story", "lifestyle", "inspiration", "travel"];
const FOOTAGE_KINDS = ["auto", "image", "video"];
const ASPECT_RATIOS = ["9:16", "16:9", "1:1"]; // 9:16 portrait (Douyin/Kuaishou/Reels/Shorts) · 16:9 landscape · 1:1 square
const QUALITY_PRESETS = ["fast", "standard", "hd"]; // maps to real FFmpeg encoding: resolution + x264 preset + crf
const CAPTION_PRESETS = ["standard", "bold", "minimal", "karaoke"]; // caption style presets (mirrors src/lib/caption-presets.ts)

// Deterministic code-rendered e-commerce overlay card presets (10 presets — zero AI text hallucination,
// supporting kinetic entrance animations slide-up/pop-in/fade and optional 3-layer foreground depth matte)
const ECOMMERCE_OVERLAY_PRESETS = [
  {
    id: "price-drop",
    name: "Price Drop / Anchor Slash",
    zhName: "价格直降 / 划线锚点卡",
    description: "Strikethrough original price → bold promo price + discount pill; positioned inside vertical platform safe zones.",
    safeZone: "lower-left",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: true,
    fields: ["originalPrice", "promoPrice", "currency", "discountBadge", "label"],
    bestFor: ["flash-sale", "promo-hook", "price-anchor"],
  },
  {
    id: "spec-bullets",
    name: "Spec Bullets / Selling-Point Stack",
    zhName: "核心参数 / 卖点清单卡",
    description: "3 high-contrast bullet rows highlighting measurable specs (ingredients, battery, fabric, certifications) with zero garbled AI text.",
    safeZone: "upper-mid",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: true,
    fields: ["title", "bullets", "accentColor"],
    bestFor: ["3c-tech", "skincare-ingredients", "comparison"],
  },
  {
    id: "before-after",
    name: "Before / After Comparison Split",
    zhName: "前后对比标签卡",
    description: "Clean labeled Before / After dual-pill header; pairs with product-fidelity shots and ad-law safe wording.",
    safeZone: "top-split",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: false,
    fields: ["beforeLabel", "afterLabel", "accentColor"],
    bestFor: ["home-cleaning", "beauty-texture", "workflow-speedup"],
  },
  {
    id: "countdown-bar",
    name: "Countdown / Window Progress Bar",
    zhName: "限时进度条 / 倒计时卡",
    description: "Deterministic stepped offer-window bar; pairs with ClipForge compliance checks (no fabricated scarcity).",
    safeZone: "top-banner",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: false,
    fields: ["label", "timerText", "progress", "accentColor"],
    bestFor: ["live-promo", "campaign-window", "bundle-deal"],
  },
  {
    id: "cta-pill",
    name: "Bottom-Safe CTA Pill",
    zhName: "底部安全区购买胶囊",
    description: "High-contrast floating call-to-action pill anchored above Douyin / TikTok / Reels bottom caption & UI chrome.",
    safeZone: "bottom-safe",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: false,
    fields: ["text", "subtext", "platform", "accentColor"],
    bestFor: ["cart-prompt", "end-card", "dual-cta-70pct"],
  },
  {
    id: "price-drop-slam",
    name: "Price Drop Slam Card",
    zhName: "价格暴击 / 划线冲击卡",
    description: "Bold strike-through ¥999 → ¥99 slam card engineered for kinetic entrance and 3-layer foreground depth matte behind presenter shoulders.",
    safeZone: "center",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: true,
    fields: ["originalPrice", "promoPrice", "currency", "slamTag", "subtitle", "accentColor"],
    bestFor: ["3-layer-depth-matte", "price-shock-hook", "factory-direct"],
  },
  {
    id: "live-comment-box",
    name: "Live UGC Comment Reply Bubble",
    zhName: "真实评论区回复气泡",
    description: "Authentic TikTok/Douyin comment-reply bubble ('Reply to @user') for high-retention 0–3s UGC objection-answering hooks.",
    safeZone: "top-left",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: false,
    fields: ["author", "comment", "replyLabel", "avatarInitials", "platform", "accentColor"],
    bestFor: ["ugc-reply-hook", "objection-handling", "social-proof"],
  },
  {
    id: "ticking-checklist",
    name: "Ticking 3-Bullet Checklist",
    zhName: "三步勾选卖点清单",
    description: "3-bullet checked selling points card with completion progress badge (e.g. 3/3 CHECKED) for rapid proof stacks.",
    safeZone: "top-left",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: true,
    fields: ["title", "items", "checkedCount", "badge", "accentColor"],
    bestFor: ["beat-synced-proof", "3-reasons-hook", "spec-verification"],
  },
  {
    id: "tactile-receipt",
    name: "Tactile Value Receipt",
    zhName: "编辑风纸质价值小票",
    description: "Editorial serrated paper receipt card showing itemized price/value breakdown and transparent savings.",
    safeZone: "center",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: true,
    fields: ["header", "items", "totalLabel", "totalValue", "footer", "accentColor"],
    bestFor: ["bundle-value-stack", "transparent-pricing", "de-influencing"],
  },
  {
    id: "before-after-wipe",
    name: "Before / After Split Wipe Header",
    zhName: "前后划屏对比标尺",
    description: "Split comparison badge header with central wipe chevrons and optional metric badge for transformation hooks.",
    safeZone: "top-center",
    animations: ["none", "slide-up", "pop-in", "fade"],
    depthMatteCompatible: false,
    fields: ["beforeLabel", "afterLabel", "splitPct", "metricBadge", "accentColor"],
    bestFor: ["before-after-demo", "cleaning-test", "color-grade-compare"],
  },
];
const OVERLAY_PRESET_IDS = ECOMMERCE_OVERLAY_PRESETS.map((p) => p.id);
const OVERLAY_ANIMATIONS = ["none", "slide-up", "pop-in", "fade"];

// Unified cross-repo shot-manifest.json v1.0 specification (hotclip ↔ ai-short-drama-skill / Dramake ↔ clipforge)
const SHOT_MANIFEST_V1_SPEC = {
  schema_version: "1.0",
  fileName: "shot-manifest.json",
  interoperableRepos: [
    "xixihhhh/hotclip",
    "xixihhhh/ai-short-drama-skill",
    "xixihhhh/clipforge",
    "xixihhhh/screenforge",
    "xixihhhh/nodereel",
    "xixihhhh/muxgate",
    "xixihhhh/cutbridge",
  ],
  description:
    "Unified portable shot-level manifest for handing clips, storyboards, voiceover timings, prompts, and hooks across HotClip, Dramake, and ClipForge without local absolute paths.",
  topLevelFields: {
    schema_version: 'Literal "1.0"',
    source_tool: "Non-empty producer identifier. Any valid v1.0 producer is accepted.",
    source: "Original source string or object, preserved on round-trip",
    extensions: "Producer-specific data retained for export",
    metadata: "Project metadata retained for export",
    warnings: "Review unrendered fields, transitions, speed and unlinked media",
    fps: "Nominal timeline frame rate (default 30)",
    aspect_ratio: '"9:16" | "16:9" | "1:1" | "3:4"',
    tracks: "Array of track entries ({ id, kind: video|audio|subtitle|overlay, role?, name?, uri? })",
    shots: "Ordered array of primary video and still-image shots",
    project_id: "Optional source project identifier",
    title: "Human-readable cut or episode title",
    created_at: "Optional ISO-8601 timestamp",
  },
  shotFields: {
    id: 'Stable shot string ID (e.g. "shot-001")',
    title: "Shot title or visual summary",
    source_uri: "Portable URI (/api/files/..., https://...) or empty string",
    source_in_s: "Source clip in-point (seconds)",
    source_out_s: "Source clip out-point (seconds)",
    timeline_in_s: "Timeline start time (seconds)",
    timeline_out_s: "Timeline end time (seconds)",
    speed: "Playback speed multiplier (> 0, default 1)",
    transition_in: '"cut" | "fade" | "ai_start_end" | "ai_reference" | null',
    transition_out: '"cut" | "fade" | "ai_start_end" | "ai_reference" | null',
    prompt: "Optional visual generation prompt or null",
    hook: "Optional opening hook text or null",
    score: "Optional viral/quality score number or null",
    subtitles: "Final timeline seconds: { start_s, end_s, text, speaker?, language? }[]",
  },
};

/** footage resolution: default "auto" — delegates to stock-fill per shot ("video first, fall back to image" — fully key-free); image/video are explicit overrides */
function resolveMediaType(footage) {
  return FOOTAGE_KINDS.includes(footage) ? footage : "auto";
}

/** Build the compose request body from tool args: free TTS (optional voice) + aspect ratio + quality preset */
function composeBody(args) {
  const body = { freeTts: { enabled: true } };
  if (typeof args.voice === "string" && args.voice) body.freeTts.voice = args.voice;
  if (ASPECT_RATIOS.includes(args.aspectRatio)) body.aspectRatio = args.aspectRatio;
  if (QUALITY_PRESETS.includes(args.quality)) body.renderPreset = args.quality;
  if (args.bgm === true) body.freeBgm = true; // automatically add a free CC background music track
  if (["upbeat", "chill", "energetic", "emotional"].includes(args.bgmMood)) body.bgmMood = args.bgmMood; // BGM mood
  if (Number.isFinite(args.bgmVolume) && args.bgmVolume >= 0.05 && args.bgmVolume <= 0.4) body.bgmVolume = Math.round(args.bgmVolume * 100) / 100; // normalized 0.05-0.4 mix level
  if (args.audioStems === true) body.exportAudioStems = true; // render editable voice/BGM WAV stems after the main composition
  if (args.bgmDuck === true) body.bgmDuck = true; // voiceover ducking (makes narration clearer)
  if (args.karaoke === true) body.karaoke = true; // karaoke word-by-word captions
  if (CAPTION_PRESETS.includes(args.captionPreset)) body.captionPreset = args.captionPreset; // caption style preset
  if (args.productCard === true) body.productCard = true; // product card overlay (only applies when product image exists)
  if (args.aiDisclosure === false) body.aigcBadge = false; // opt OUT of the default-on visible AIGC badge
  if (typeof args.ctaText === "string" && args.ctaText.trim()) body.ctaText = args.ctaText.trim(); // end-card purchase CTA
  if (OVERLAY_PRESET_IDS.includes(args.overlayPreset)) body.overlayPreset = args.overlayPreset; // code-rendered e-commerce overlay card
  if (args.ecommerceOverlay && typeof args.ecommerceOverlay === "object") body.ecommerceOverlay = args.ecommerceOverlay;
  if (typeof args.platform === "string" && args.platform.trim()) body.platform = args.platform.trim();
  return body;
}

/**
 * Pick the default free voice based on the writing system of the topic text (used when no voice is explicitly specified).
 * Without this, English/Japanese/Korean topics would be read with the Chinese default voice, producing garbled pronunciation.
 * Returns null = use the server-side Chinese default.
 * Hiragana/Katakana → Japanese, Hangul → Korean, CJK → Chinese (null), everything else (Latin, etc.) → English.
 * Latin-script languages like Spanish cannot be distinguished by script alone — must be specified explicitly.
 */
export function defaultVoiceForTopic(topic) {
  const t = String(topic || "");
  if (/[぀-ヿ]/.test(t)) return "ja-JP-NanamiNeural"; // hiragana/katakana → Japanese
  if (/[가-힯]/.test(t)) return "ko-KR-SunHiNeural"; // hangul → Korean (bundled Noto CJK subtitle font covers hangul)
  if (/[一-鿿]/.test(t)) return null; // CJK → Chinese default
  return "en-US-AriaNeural"; // Latin etc. → English
}

/** Shared "output options" JSON-Schema properties for create_video / compose */
const OUTPUT_OPTION_PROPS = {
  voice: { type: "string", description: "Edge TTS 音色 value（如 zh-CN-XiaoxiaoNeural / en-US-AriaNeural，必须来自 clipforge_list_voices，猜测的 id 会合成失败或读错语种）。create_video 不指定则按主题语言自动挑（英文主题→英文音色，日/韩同理；中文→晓晓）" },
  aspectRatio: { type: "string", enum: ASPECT_RATIOS, description: "画幅，默认 9:16 竖屏" },
  quality: { type: "string", enum: QUALITY_PRESETS, description: "画质预设 fast/standard/hd，默认 standard" },
  bgm: {
    type: "boolean",
    description: "是否自动加一段免费 CC 背景音乐（Openverse keyless，混在旁白下方自动压低）。CC 音乐多需署名，默认 false",
  },
  karaoke: {
    type: "boolean",
    description: "卡拉OK逐字高亮字幕（整句留屏、逐字随旁白变色，2026 爆款字幕样式）。默认 false（默认是 rapid 短句卡字幕）",
  },
  captionPreset: {
    type: "string",
    enum: CAPTION_PRESETS,
    description:
      "字幕样式预设：standard 白字半透明底板（默认）/ bold 大号粗描边无底板（高留存爆款风）/ minimal 小号细描边（纪实干净画面）/ karaoke 逐字高亮（等价 karaoke=true）",
  },
  productCard: {
    type: "boolean",
    description: "带货商品卡贴片（左下角商品图缩略+名+价+购买引导）。仅对有商品图的带货项目生效，topic 视频无效。默认 false",
  },
  bgmMood: {
    type: "string",
    enum: ["upbeat", "chill", "energetic", "emotional"],
    description: "免费 BGM 的情绪（需 bgm=true）：upbeat 欢快 / chill 舒缓 / energetic 动感 / emotional 情感。不传则按商品品类自动挑",
  },
  bgmDuck: {
    type: "boolean",
    description: "旁白闪避：旁白一响自动压低 BGM、停顿回升，旁白更清晰（需有 BGM）。默认 false",
  },
  bgmVolume: {
    type: "number",
    minimum: 0.05,
    maximum: 0.4,
    description: "背景音乐混音强度，0.05-0.4（默认 0.18）；有旁白时仍会自动闪避",
  },
  audioStems: {
    type: "boolean",
    description: "额外导出可编辑的旁白和 BGM WAV 音轨；完成后从 composition.timelineUrl sidecar 的 audioStems 读取下载地址；默认 false（会增加一次音频渲染）",
  },
  aiDisclosure: {
    type: "boolean",
    description:
      "「内容由 AI 生成」显式角标（片头左上角 ≥2 秒，2026-07 抖音新规要求，仅 AI 配音也须标注）。默认 true（自动烧录）；设 false 关闭——发布门禁会提示限流风险。GB45438 隐式文件元数据始终写入，不受此开关影响",
  },
  ctaText: {
    type: "string",
    description: "片尾购买 CTA 文案（如「👇 点击下方小黄车下单」），不传则不加片尾 CTA",
  },
  overlayPreset: {
    type: "string",
    enum: OVERLAY_PRESET_IDS,
    description: "可选 10 款代码渲染电商信息卡预设（price-drop / spec-bullets / before-after / countdown-bar / cta-pill / price-drop-slam / live-comment-box / ticking-checklist / tactile-receipt / before-after-wipe），支持动效与安全区防遮挡",
  },
  ecommerceOverlay: {
    type: "object",
    description: "可选自定义电商信息卡配置（如 { type: 'price-drop-slam', originalPrice: '999', promoPrice: '99', animation: 'slide-up', layer: 'behind-subject', startSec: 1, endSec: 5 }）",
  },
  platform: {
    type: "string",
    description: "可选目标平台安全区（tiktok / douyin / reels / shorts / xiaohongshu），用于电商信息卡防遮挡定位",
  },
};

/** Shared projectId schema property — most tools operate on an existing project */
const PROJECT_ID_PROP = {
  type: "string",
  description: "项目 ID（来自 clipforge_list_projects，或 create/ingest/generate 类工具返回的 projectId）",
};

const TRANSCRIPT_PLAN_PROP = {
  type: "object",
  description: "完整剪辑计划快照；先 inspect 获取词 ID 和 latestPlan，再修改后 preview",
  properties: {
    version: { type: "number", enum: [1] },
    removedWordIds: { type: "array", items: { type: "string" }, description: "要删除的稳定词 ID 数组" },
    removeSilence: { type: "boolean" },
    silencePaddingMs: { type: "number", description: "静音两端保留毫秒，0-1000" },
    wordPaddingMs: { type: "number", description: "删词两端扩展毫秒，0-250" },
    burnSubtitles: { type: "boolean" },
    captionReplacements: { type: "array", maxItems: 200, description: "字幕词组校对，只影响字幕；同一组词 ID 必须连续且各组不重叠", items: { type: "object", properties: { wordIds: { type: "array", minItems: 1, maxItems: 100, items: { type: "string" } }, text: { type: "string", minLength: 1, maxLength: 240 } }, required: ["wordIds", "text"] } },
    sourceRange: {
      type: "object", description: "可选：只保留原片的这个连续区间（秒），区间内仍可删词/去静音；省略则使用完整原片",
      properties: { start: { type: "number", minimum: 0 }, end: { type: "number", minimum: 0 } },
      required: ["start", "end"],
    },
  },
  required: ["version", "removedWordIds", "removeSilence", "silencePaddingMs", "wordPaddingMs", "burnSubtitles"],
};

/** Call the ClipForge HTTP API; throws an error with the backend error message on non-2xx responses */
async function api(path, { method = "GET", body, timeoutMs = 600000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  let text;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    // Reading the body must also be within the timeout guard: fetch only resolves when response headers arrive; the timer must stay active to abort a stalled body read
    text = await res.text();
  } catch (e) {
    if (e?.name === "AbortError") throw new Error(`请求超时：${path}`);
    throw new Error(`连不上 ClipForge（${BASE_URL}）。请先启动实例：pnpm dev 或 pnpm start。原始错误：${e?.message || e}`);
  } finally {
    clearTimeout(timer);
  }
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error || data?.raw || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.payload = data;
    throw err;
  }
  return data;
}

/** Ensure LLM config is ready before generating a script; otherwise throw an actionable error */
function requireLlm() {
  if (!LLM.baseUrl || !LLM.apiKey || !LLM.model) {
    throw new Error(
      "生成脚本需要 LLM。请为 MCP 服务设置环境变量：CLIPFORGE_LLM_BASE_URL、CLIPFORGE_LLM_API_KEY、CLIPFORGE_LLM_MODEL（OpenAI 兼容接口，如 Atlas Cloud / DeepSeek / OpenRouter）。",
    );
  }
}

/**
 * Poll for compose result until done/failed (compose is async: it returns compositionId immediately and runs in the background).
 * Pass the compositionId returned by POST to poll that exact run — polling "latest" is racy when
 * concurrent composes (retries, A/B variants) exist. No-id fallback kept for older servers whose
 * GET does not support ?compositionId=. Client deadline (660s) intentionally exceeds the server-side
 * render timeout (600s, composer COMPOSE_TIMEOUT_MS) so slow-but-successful renders aren't misreported.
 */
async function pollCompose(projectId, { compositionId, timeoutMs = 660000, intervalMs = 2500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const query = compositionId ? `?compositionId=${encodeURIComponent(compositionId)}` : "";
  // Note: loops within the given time budget; Date.now() is used only for timeout control, not randomness
  for (;;) {
    const { composition } = await api(`/api/project/${projectId}/compose${query}`);
    const status = composition?.status;
    if (status === "done") return composition;
    if (status === "failed") throw new Error("合成失败（FFmpeg/TTS 出错），请检查素材与脚本");
    if (Date.now() > deadline) throw new Error("合成超时，可稍后用 clipforge_get_video 再查结果");
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

function absVideoUrl(composition) {
  return composition?.url ? `${BASE_URL}${composition.url}` : null;
}

function ok(textObj) {
  const text = typeof textObj === "string" ? textObj : JSON.stringify(textObj, null, 2);
  return { content: [{ type: "text", text }] };
}

// ---- Tool definitions (JSON Schema, no zod required) ----
const TOOLS = [
  {
    name: "clipforge_create_video",
    description:
      "一句话成片：输入一个主题，自动写旁白脚本→判官团（节奏/口语/创意/结构/画面五判官）自动挑刺并重写弱句→从免费素材库配齐画面→免费 AI 配音+字幕→FFmpeg 合成竖屏短视频，返回可下载的视频地址。需要为 MCP 配置 LLM 环境变量；素材与配音全程免 Key。",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "一句话主题，如「在家如何泡一杯手冲咖啡」" },
        narrationStyle: { type: "string", enum: NARRATION_STYLES, description: "旁白风格，默认 knowledge" },
        durationSec: { type: "number", description: "目标时长（秒），默认 25，建议 15-60" },
        footage: {
          type: "string",
          enum: FOOTAGE_KINDS,
          description: "画面类型：auto（默认，逐镜视频优先、配不到再退图片，全程免 Key）/ image（只图片，最快）/ video（只视频）",
        },
        wait: {
          type: "boolean",
          description:
            "默认 true=等合成完成后返回视频地址（最长约 11 分钟，MCP 客户端超时较短时可能被掐断）。false=提交合成后立即返回 compositionId，用 clipforge_get_video { projectId, compositionId } 轮询取片——长视频/严格超时环境推荐 false。",
        },
        ...OUTPUT_OPTION_PROPS,
      },
      required: ["topic"],
    },
  },
  {
    name: "clipforge_ingest_product",
    description:
      "贴一个商品页链接，自动抓取标题/价格/商品图（解析优先级 schema.org JSON-LD > OpenGraph > Twitter Card > 标题/meta），可一键建带货项目并下载前几张商品图。带货成片的「链接优先」入口。返回 projectId、解析出的商品信息与已下载商品图列表。不需要 LLM；对带标准 OG/JSON-LD 标签的页面（Shopify、独立站、TikTok Shop 等）支持最好，部分平台有反爬可能解析不全。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "商品页链接（http/https）" },
        createProject: {
          type: "boolean",
          description: "是否一键建带货项目并下载前几张商品图，默认 true；false 则仅返回解析出的商品信息不落库",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "clipforge_product_script",
    description:
      "带货脚本一条龙：贴商品链接 → 自动抓取商品信息（标题/价/图）→ LLM 生成多套带货分镜脚本，返回 projectId 与脚本数据。等于 clipforge_ingest_product + 网页端「生成带货脚本」两步合一，agent 一句话即可从链接到脚本。生成时会自动结合你已发布视频的转化数据（数据飞轮）偏向更能卖的风格/钩子。之后用 clipforge_compose { projectId } 出片。需要 LLM 环境变量。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "商品页链接（http/https）" },
        styleType: {
          type: "string",
          enum: ["pain_point", "scene", "comparison", "story", "drama", "reversal", "interview", "unboxing", "product_pov", "talking_head", "auto"],
          description:
            "脚本风格（四大形态）：剧情形 drama 情景短剧(双角色冲突对话+免费多音色)/reversal 反转剧场/interview 街头采访(主持人+路人)/story 剧情故事；物品形 unboxing 开箱测评/product_pov 物品拟人(商品第一人称)/comparison 对比测评；口播形 talking_head 达人口播/pain_point 痛点种草；场景形 scene 场景安利。默认 auto（按历史转化数据智能推荐）",
        },
        durationSec: { type: "number", description: "目标时长（秒），默认 30，建议 15-60" },
        category: {
          type: "string",
          enum: ["beauty", "food", "home", "fashion", "tech", "other"],
          description: "商品品类（美妆/食品/家居/服饰/数码/其他），用于风格模板与转化数据分品类回流；不填则按 beauty 兜底",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "clipforge_generate_script",
    description:
      "只生成去商品化的旁白分镜脚本（不配画面/不合成），返回 projectId 与各分镜（含英文素材检索词）。需要 LLM 环境变量。",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "一句话主题" },
        narrationStyle: { type: "string", enum: NARRATION_STYLES, description: "旁白风格，默认 knowledge" },
        durationSec: { type: "number", description: "目标时长（秒），默认 25，建议 15-60" },
      },
      required: ["topic"],
    },
  },
  {
    name: "clipforge_search_stock",
    description:
      "从免费可商用素材库检索画面（keyless Openverse 图片优先；配了 Pexels/Pixabay Key 的实例还会聚合视频）。返回候选列表（title/provider/license/author/预览图与来源页链接），只检索不下载——用于人工挑素材或核对授权；自动配画面无需先调它（create_video/compose 内置逐镜配片）。检索词建议英文。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "检索词（建议英文，召回更好）" },
        mediaType: { type: "string", enum: ["image", "video", "audio"], description: "媒体类型，默认 image" },
        limit: { type: "number", description: "返回条数，默认 8" },
      },
      required: ["query"],
    },
  },
  {
    name: "clipforge_list_projects",
    description: "列出 ClipForge 里的项目。返回项目数组（id / 名称 / 类型 / 状态 / 主题），后续工具的 projectId 从这里取。不需要 LLM。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "clipforge_compose",
    description:
      "为一个已有脚本+素材的项目执行合成（免费 Edge TTS 配音+字幕），返回可下载的视频地址。用于 generate_script 之后单独出片。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        scriptId: { type: "string", description: "要配片和合成的脚本变体 ID；省略时使用当前选中脚本" },
        brandStyle: { type: "object", description: "可选，完整的 HotClip 或 ClipForge brand-style.v1 对象，替换分镜标题。" },
        projectId: PROJECT_ID_PROP,
        autoFillStock: { type: "boolean", description: "合成前是否先自动从免费素材库配齐缺画面的分镜，默认 true" },
        footage: { type: "string", enum: FOOTAGE_KINDS, description: "自动配画面的类型，默认 auto" },
        wait: {
          type: "boolean",
          description:
            "默认 true=等合成完成后返回视频地址。false=提交后立即返回 compositionId，用 clipforge_get_video { projectId, compositionId } 轮询——长视频/严格超时环境推荐 false。",
        },
        ...OUTPUT_OPTION_PROPS,
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_update_shots",
    description:
      "单句精修：只改指定分镜的台词/画面描述/运镜，不动其他镜头——配合 clipforge_gate / clipforge_qc 的反馈做点改（如「第3镜台词拖」），改完重新 clipforge_compose 出片即可，不必整篇重生成（重生成会丢掉判官团已做的重写）。建议改完台词可再跑一次判官（重新 compose 前无强制要求）。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        scriptId: { type: "string", description: "要改的脚本 id；缺省时改当前选中的脚本" },
        shots: {
          type: "array",
          description: "要修改的分镜列表（只传要改的字段）",
          items: {
            type: "object",
            properties: {
              shotId: { type: "number", description: "分镜编号" },
              voiceover: { type: "string", description: "新台词（长度尽量与原句相当，配音时长钉在分镜槽里）" },
              description: { type: "string", description: "新画面描述（写可见动作：谁做什么）" },
              camera: { type: "string", description: "新运镜描述" },
            },
            required: ["shotId"],
          },
        },
      },
      required: ["projectId", "shots"],
    },
  },
  {
    name: "clipforge_list_voices",
    description: "列出可用的免费 Edge TTS 多语言音色（中/英/日/韩/西）。返回音色数组（value/label/gender/lang）与默认音色，create_video / compose 的 voice 参数只能从这里选。不需要 LLM。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "clipforge_get_video",
    description:
      "查询某项目合成的视频结果，不触发重新合成——用于轮询 create_video/compose 的异步产物或取回此前做过的视频。传 compositionId 可查指定那一次合成（并发合成时防串片）；缺省查最新一次。返回状态（composing/done/failed/none）与可下载的 mp4 地址。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "某次合成的 id（compose/create_video 在 wait:false 时返回）；缺省查最新一次" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_trends",
    description:
      "拉某地区每日热搜，建议「该做什么主题」。返回话题数组（含热度 + 相关新闻背景），条目可直接当 clipforge_create_video 的 topic。免 Key，不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: { geo: { type: "string", description: "地区两字母码，如 US/JP/GB，默认 US（en 系国家覆盖最全）" } },
    },
  },
  {
    name: "clipforge_import_script",
    description:
      "把你已经写好的整段旁白导入某项目，自动切成分镜（免 AI 生成），之后用 clipforge_compose 出片。配合本地素材即「自带稿子+自带素材」全自主成片。返回 scriptId 与切出的分镜数。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        script: { type: "string", description: "你写好的整段旁白文案" },
        title: { type: "string", description: "可选标题" },
      },
      required: ["projectId", "script"],
    },
  },
  {
    name: "clipforge_dub",
    description:
      "把某项目当前脚本翻成目标语种、存为译制版（出海：同片换语种发不同市场，画面不变只换声音字幕）。返回推荐音色，再用 clipforge_compose 传该 voice 出译制版。需要 LLM 环境变量。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        targetLang: { type: "string", description: "目标语种码，如 en。免费音色覆盖 en/ja/ko/es/zh/fr/de，其它语种可译出但需自备音色" },
      },
      required: ["projectId", "targetLang"],
    },
  },
  {
    name: "clipforge_cover",
    description:
      "从某项目最新成片抽一帧 + 叠加大标题生成封面图/缩略图（提升点击率）。返回封面 PNG 地址。需先合成过视频。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        title: { type: "string", description: "封面标题（短而吸睛）" },
        position: { type: "string", enum: ["center", "lower", "upper"], description: "标题位置，默认 center" },
        frameAt: { type: "number", description: "抽帧位置（秒），默认 1" },
      },
      required: ["projectId", "title"],
    },
  },
  {
    name: "clipforge_shop_qr",
    description:
      "为某项目的商品链接生成「扫码购买」二维码 PNG（适合私域分发：微信群/朋友圈/详情页）。编码的链接自动打 UTM 追踪参数（utm_source=平台、campaign=clipforge）。返回二维码 PNG 地址与实际编码的 shopLink；指定国内平台时返回 warning 提示站外导流风险（抖音等平台处罚成片内二维码，独立 PNG 不受影响）。项目需已有商品链接（ingest 商品链接会自动保留），或用 url 传入。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        url: { type: "string", description: "商品链接（不填则用项目已存的 shopUrl）" },
        platform: { type: "string", description: "投放平台（作为 utm_source，如 douyin/tiktok/xiaohongshu）" },
        size: { type: "number", description: "二维码边长像素，默认 512" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_end_card",
    description:
      "把「扫码购买」二维码烧进某项目最新成片的片尾最后几秒（后处理，不改合成管线），引导扫码转化。⚠️ 站外导流风险：platform=douyin 默认拒绝（抖音 2026-07 起成片内二维码首违关橱窗 7 天、二违永久收回带货权限，force=true 可强制）；其他国内平台会生成但返回 warning；tiktok/reels/shorts 无此风险。二维码编码项目商品链接（UTM 追踪）。返回处理后的新 mp4 地址与 shopLink（不覆盖原片），必要时含 warning。需先合成过视频、且项目有商品链接（或用 url 传入）。CTA 文字默认关闭（易与视频自带贴片重叠），可 ctaText 开启。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        url: { type: "string", description: "商品链接（不填则用项目已存的 shopUrl）" },
        platform: {
          type: "string",
          description: "目标平台（作为 utm_source 并触发平台风险把关）：douyin 默认拒绝烧码、kuaishou/xiaohongshu/shipinhao 带警告、tiktok/reels/shorts 无风险。不传则按「未知平台」附带提醒",
        },
        force: { type: "boolean", description: "true = 明知抖音站外导流处罚仍强制烧码（仅私域分发场景建议）。默认 false" },
        seconds: { type: "number", description: "片尾展示二维码的秒数，默认 3" },
        ctaText: { type: "string", description: "二维码上方 CTA 文字（可选，默认不加，避免与视频贴片重叠）" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_export_platform",
    description:
      "把某项目成片按目标平台规格导出（后处理重编码，不改合成管线）：按平台画幅选择模糊填充、黑边留白或指定位置裁切 + 按平台编码预算限制码率（CRF+VBV 双约束，抖音 6000kbps / Reels 5000 / 其余 8000）+ 导出后 ffprobe 实测回读，返回「实测码率 vs 编码目标」双语报告（report.withinCap 仅表示符合本地编码预算，平台仍可能重新编码）。默认使用最新一次成功合成；可传 compositionId 固定某次成功合成，便于批量/审计复现。支持 douyin|kuaishou|xiaohongshu|shipinhao|tiktok|reels|shorts。需先合成过视频。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        platform: { type: "string", enum: ["douyin", "kuaishou", "xiaohongshu", "shipinhao", "tiktok", "reels", "shorts"], description: "目标平台" },
        compositionId: { type: "string", description: "指定要导出的成功合成 ID（不填则使用最新一次成功合成）" },
        framing: { type: "object", description: "构图设置，默认 blur 完整保留。crop 会裁掉画幅外的内容和烧录字幕，请先预览。", properties: {
          mode: { type: "string", enum: ["blur", "fit", "crop"] },
          positionX: { type: "number", minimum: 0, maximum: 1, description: "水平裁切位置，0 左、0.5 中、1 右" },
          positionY: { type: "number", minimum: 0, maximum: 1, description: "垂直裁切位置，0 上、0.5 中、1 下" },
        } },
        preview: { type: "boolean", description: "true 只生成内存中的 JPEG 构图预览，不导出整片" },
        previewTime: { type: "number", minimum: 0, description: "原片预览秒数，默认 0，超出时长时取末帧附近" },
      },
      required: ["projectId", "platform"],
    },
  },
  {
    name: "clipforge_qc",
    description:
      "对某项目最新成片跑自动质检（后处理，不改合成管线）：流完整性/时长/分辨率校验 + 黑屏(blackdetect)/长静音(silencedetect)/响度漂移(EBU R128 对 -14 LUFS)/画面冻结检测，返回结构化双语报告（status: ok|warn|fail + 逐项 checks）。批量出片后发布前把关用：fail 的片子别直接发。需先合成过视频。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "指定要质检的合成 ID（不填则用最新一次合成）" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_master",
    description:
      "分析成片真实拼接点前后的亮度/色度/饱和度差异，并测量整片 EBU R128 响度。默认 apply=false，只返回证据与建议：不改文件、不调用模型、不会产生模型费用。apply=true 时必须显式选择 normalizeAudio 或 deflicker，并创建新的非破坏母版版本，不覆盖原片；normalizeAudio 使用两遍响度标准化，deflicker 会重编码画面且可能抹平纹理，只应在确认画面存在时间闪烁时启用。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "指定要分析或精修的成功合成 ID；不填则使用最新一次成功合成" },
        apply: { type: "boolean", description: "默认 false，仅分析。true 时创建新的母版版本" },
        normalizeAudio: { type: "boolean", description: "两遍 EBU R128 响度标准化到 -14 LUFS；仅 apply=true 时执行" },
        deflicker: { type: "boolean", description: "时间去闪烁，会重编码画面；仅确认存在闪烁且 apply=true 时启用" },
        label: { type: "string", description: "新母版版本名称，最长 60 字符" },
        wait: { type: "boolean", description: "apply=true 时默认等待完成；false 立即返回 compositionId，之后用 clipforge_get_video 精确轮询" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_gate",
    description:
      "发布门禁（交付/发布前必跑的一键聚合检查）：脚本发布就绪（广告法风险词/开场钩子/时长/CTA/前3秒亮品）+ 成片质检（黑屏/静音/响度/流完整性）+ 素材授权（商用风险/署名要求）三层一次跑完，返回单一 status: pass|warn|fail 与逐项双语说明（report.items[].problems 列具体问题）。语义：fail=有必须修复的问题，先修复再交付；warn=需人工确认的风险（许可复核/署名），交付时必须把这些风险明示给用户；pass=自动检查无拦截项。strict=true 时 warn 也使返回的 ok 为 false。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "指定要检查的合成 ID（不填则用最新一次成功合成）" },
        strict: { type: "boolean", description: "严格模式：warn 也视为拦截（ok=false），投流前建议开" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_credits",
    description:
      "导出某项目的素材授权清单：逐镜溯源（来源/作者/许可）+ 商用风险分级（NC/ND/未知许可标记「需人工复核」）+ CC BY 素材的可直接粘贴署名行 + BGM 授权。投流/广告审核要授权凭证时用，或发布前自查素材商用安全。返回结构化 JSON（summary.commercialSafe 表示是否无风险项）。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_native_feel",
    description:
      "把某项目最新成片重渲成「原生实拍感」（后处理，不改合成管线）：手持微抖动（确定性正弦驱动，可用 seed 让 A/B 变体动线不同）+ 轻颗粒 + 轻微去精致化调色。应对 2026 平台对「过度精致 AI 感」内容的降权，让 AI 成片更像手机实拍。返回处理后的新 mp4 地址（不覆盖原片）。需先合成过视频。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        strength: { type: "string", enum: ["subtle", "medium"], description: "力度：subtle 轻微(默认) / medium 明显手持感" },
        seed: { type: "number", description: "抖动相位种子（不同变体传不同值避免动线一致）" },
        grain: { type: "boolean", description: "是否加颗粒，默认 true" },
        vignette: { type: "boolean", description: "是否加轻晕影，默认 false（观感明显，按需开）" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_preview_gif",
    description:
      "从某项目最新成片切一小段转成循环 GIF 预览（分享 / 嵌入 / 列表 hover 用）。返回 GIF 地址。需先合成过视频。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        startSec: { type: "number", description: "起始秒，默认 0" },
        durationSec: { type: "number", description: "时长秒（1-10），默认 4" },
        width: { type: "number", description: "宽度 px，默认 360" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_contact_sheet",
    description:
      "把某项目最新成片渲成一张速览图 PNG：默认 smart 模式按真实场景切换抽帧——拼接点缩略图带红框、波形时间轴上红线标出所有检测到的切点，一眼看出黑屏/字幕遮挡/拼接突兀/爆音/静音尾巴。返回速览图 PNG 地址、切点秒数组 cuts、抽帧时刻 frameTimes（proxy=true 时另含审片小样地址）。合成后建议调用并查看这张图再告知用户成片可用。proxy=true 额外生成短边≤720、烧录时间码的审片小样 mp4，便于人工按精确时刻反馈。需先合成过视频。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        frames: { type: "number", description: "胶片条帧数（4-12），默认 8" },
        thumbWidth: { type: "number", description: "单帧宽度 px（120-320），默认 180" },
        mode: { type: "string", enum: ["smart", "even"], description: "抽帧模式：smart=场景切点优先（默认）；even=均匀抽帧" },
        proxy: { type: "boolean", description: "true 时同时生成 720p 时间码审片小样" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_export_subtitle",
    description:
      "导出某项目脚本字幕为 SRT 或 WebVTT（二次剪辑 / 平台原生字幕 / 无障碍）。返回字幕文本内容（subtitle 字段，可直接存为 .srt/.vtt 文件）。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        format: { type: "string", enum: ["srt", "vtt"], description: "字幕格式，默认 srt" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_revise_subtitles",
    description: "本地改外挂字幕或价格，新增模型费用 $0.00。先 dryRun=true 预览，字幕和价格行须一致。返回 SRT、VTT、剪映草稿、revision-diff.json 与 relink-manifest.json。默认不含素材，旧口播与烧录字不变。检查 spokenAudioRisk，只有用户明确听校后才能确认。异机用 clipforge_relink_verify 核对，重导新 MP4 并重新审片。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "要修改的已完成成片 ID" },
        baseRevisionId: { type: "string", description: "可选，在上次导出的字幕版本上继续修改" },
        sourceKey: { type: "string", description: "预览返回的版本标识，用于检测冲突" },
        dryRun: { type: "boolean", description: "只预览变更，不写文件" },
        portable: { type: "boolean", description: "ZIP 附带离线重链校验器" },
        includeMedia: { type: "boolean", description: "仅在用户明确授权分享时随便携包附带本地素材，最多 128 MiB" },
        audioReview: { type: "string", enum: ["unconfirmed", "confirmed", "needs_redub"] },
        audioReviewKey: { type: "string", description: "本次预览里 spokenAudioRisk.reviewKey，修改后需重新预览" },
        edits: { type: "array", items: {
          type: "object", additionalProperties: false, required: ["shotId"],
          properties: {
            shotId: { type: "integer", description: "原分镜 ID，非字幕序号" },
            text: { type: "string", maxLength: 1000, description: "替换字幕，空串删除" },
            price: { type: "string", maxLength: 80, description: "独立价格行，空串删除" },
          },
        } },
      },
      required: ["projectId", "compositionId", "edits"],
    },
  },
  {
    name: "clipforge_relink_verify",
    description: "只读离线核验已解压的字幕包、剪映草稿相对路径、逐个素材字节和 SHA-256、口播听校状态。失败返回非零 exitCode。通过也仍须重导并审片。",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["packageDir"],
      properties: { packageDir: { type: "string", minLength: 1 }, mediaDir: { type: "string", minLength: 1 } },
    },
  },
  {
    name: "clipforge_find_clips",
    description: "从已转写素材按原话、句末和停顿查找短片段。纯本地只读，不调用模型、不生成视频。返回每段原话、sourceRange、plan 和 latestRevision；可把候选 plan 交给 clipforge_transcript_edit 预演，确认后生成新版本。按字面匹配原话并使用时间规则整理建议。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        mediaId: { type: "string", description: "已完成转写的原片 ID" },
        query: { type: "string", maxLength: 160, description: "可选：匹配原话的关键词或短语" },
        targetSeconds: { type: "number", minimum: 5, maximum: 120, description: "目标片段时长，默认 30 秒" },
        limit: { type: "integer", minimum: 1, maximum: 12, description: "最多返回数量，默认 6" },
      },
      required: ["projectId", "mediaId"],
    },
  },
  {
    name: "clipforge_transcript_inspect",
    description:
      "检查一条已导入原片的本地逐字稿和当前剪辑版本。分页返回稳定词 ID、时间戳、latestRevision/latestPlan 和最新执行状态；不修改任何数据。长逐字稿用 offset/limit 分页读取。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        mediaId: { type: "string", description: "导入原片 ID（网页文字剪辑工作台或媒体 API 返回）" },
        offset: { type: "number", description: "词偏移，默认 0" },
        limit: { type: "number", description: "本页词数，默认 500，最大 2000" },
      },
      required: ["projectId", "mediaId"],
    },
  },
  {
    name: "clipforge_transcript_edit",
    description:
      "预演或应用文字剪辑计划。默认 apply=false，只返回删除词数、区间、缩短时长和下一 revision，不写库也不渲染；只有用户明确确认后才传 apply=true。正式应用必须携带 inspect 返回的 baseRevision 和稳定 operationId，重复 operationId 幂等，不覆盖原片或旧版本。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        mediaId: { type: "string", description: "导入原片 ID" },
        baseRevision: { type: "number", description: "inspect 返回的 latestRevision；版本变化时服务端拒绝应用" },
        operationId: { type: "string", description: "8-128 字符稳定操作 ID；apply=true 必填，重试必须复用同一个值" },
        plan: TRANSCRIPT_PLAN_PROP,
        apply: { type: "boolean", description: "默认 false=只预演；用户看过 diff 并明确确认后才能设 true" },
      },
      required: ["projectId", "mediaId", "baseRevision", "plan"],
    },
  },
  {
    name: "clipforge_timeline_export",
    description:
      "把文字剪辑计划导出为专业时间线。OTIO 保留可编辑视频/音频切片，EDL 用于传统 NLE 交换，CSV 用于人工审阅；只返回文件内容和元数据，不写库、不渲染、不包含本机绝对路径。先用 clipforge_transcript_inspect 获取 latestPlan，修改后可先用 transcript_edit dry-run 审阅。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        mediaId: { type: "string", description: "导入原片 ID" },
        format: { type: "string", enum: ["otio", "edl", "csv"], description: "默认 otio" },
        revision: { type: "number", description: "可选版本号，仅写入交付元数据和文件名" },
        plan: TRANSCRIPT_PLAN_PROP,
      },
      required: ["projectId", "mediaId", "plan"],
    },
  },
  {
    name: "clipforge_carousel",
    description:
      "把某项目脚本渲成小红书图文卡片（标题卡 + 逐条要点卡，渐变底，默认 3:4），返回各卡片图地址。视频之外的图文输出。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        width: { type: "number", description: "卡片宽 px，默认 1080" },
        height: { type: "number", description: "卡片高 px，默认 1440（3:4）" },
        theme: { type: "string", enum: ["night", "warm", "mint", "mono", "rose"], description: "卡片主题色，默认 night" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_compile_variant_matrix",
    description:
      "1-Reference → N×M A/B 变体矩阵编译器（v0.12.0）：按 Hook × Voice × Language × CTA 组合批量生成带标签测试变体，内置预算上限（budgetCapUsd）保护。默认 dryRun=true 只返回编译计划、变体总数与预估成本/耗时，不渲染不扣费；确认后再传 dryRun=false 执行。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        scriptId: { type: "string", description: "可选脚本变体 ID；缺省使用当前选中脚本" },
        hooks: { type: "array", items: { type: "string" }, description: "开场钩子变体列表（钩子文案或钩子类型 ID）" },
        voices: { type: "array", items: { type: "string" }, description: "配音音色列表（来自 clipforge_list_voices）" },
        languages: { type: "array", items: { type: "string" }, description: "目标语种列表（如 ['zh', 'en', 'fr', 'de']）" },
        ctas: { type: "array", items: { type: "string" }, description: "片尾 / 口播 CTA 变体列表" },
        captionPresets: { type: "array", items: { type: "string", enum: CAPTION_PRESETS }, description: "可选字幕样式变体列表" },
        overlayPreset: { type: "string", enum: OVERLAY_PRESET_IDS, description: "可选代码渲染电商信息卡预设（见 clipforge_list_ecommerce_overlay_presets）" },
        budgetCapUsd: { type: "number", minimum: 0, description: "本次矩阵编译的最高预算上限（USD）；超预算时在干跑/提交前拦截" },
        budgetStrategy: { type: "string", enum: ["prune", "reject"], description: "超预算策略：prune（默认，裁剪至预算内）或 reject（直接拒绝执行）" },
        estimatedUnitCostUsd: { type: "number", minimum: 0, description: "单条变体预估费用（USD，默认 0.15）" },
        maxVariants: { type: "integer", minimum: 1, maximum: 64, description: "最大编译变体数上限（防笛卡尔积过大）" },
        dryRun: { type: "boolean", description: "默认 true：只编译矩阵并返回变体清单与预估费用，不写库不渲染；明确确认后再设 false" },
        wait: { type: "boolean", description: "dryRun=false 时是否阻塞等待，默认 false（返回任务/批次 ID）" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_export_jianying_draft",
    description:
      "导出剪映专业版 / CapCut Desktop 可编辑草稿包（v0.12.0）：保留分镜时间线、独立可编辑字幕轨、分离人声/BGM 音轨与电商贴片元数据，不覆盖原成片。需先合成过视频或存在有效项目素材。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "指定要导出的成功合成 ID（不填则使用最新一次成功合成）" },
        target: { type: "string", enum: ["jianying", "capcut"], description: "草稿格式目标：jianying（剪映专业版，默认）或 capcut（CapCut Desktop）" },
        draftName: { type: "string", description: "可选草稿名称（最长 80 字符）" },
        includeSubtitles: { type: "boolean", description: "是否导出独立可编辑字幕轨，默认 true" },
        includeAudioStems: { type: "boolean", description: "是否导出分离的人声与 BGM 音轨，默认 true" },
        includeOverlays: { type: "boolean", description: "是否携带电商信息卡贴片元数据，默认 true" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_probe_video_relay",
    description:
      "自定义视频中转站 / 聚合网关一键探测诊断（v0.12.0，解决 #59）：非破坏性探测目标网关的 /models 列表与视频任务接口形态（OpenAI 兼容 / Atlas / fal / Ark / ComfyUI 等），不提交任何计费任务，也不回显 API Key。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        baseUrl: { type: "string", description: "中转站 / 网关 Base URL（http/https，如 https://relay.example.com/v1）" },
        apiKey: { type: "string", description: "可选 API Key（仅用于本次只读探测，不会被落盘或回显）" },
        model: { type: "string", description: "可选待核验的视频模型 ID（检查是否存在于 /models 及对应请求体形态）" },
        providerHint: {
          type: "string",
          enum: ["auto", "openai-compatible", "atlas", "fal", "volcengine", "alibaba", "comfyui"],
          description: "可选协议提示，默认 auto 自动探测",
        },
      },
      required: ["baseUrl"],
    },
  },
  {
    name: "clipforge_list_ecommerce_overlay_presets",
    description:
      "返回 ClipForge 的 10 款确定性代码渲染电商信息卡预设（含 5 款动效新卡：price-drop-slam / live-comment-box / ticking-checklist / tactile-receipt / before-after-wipe，支持 slide-up/pop-in/fade 入场动效与三层前景景深遮罩）以及跨仓库统一的 shot-manifest.json v1.0 协议规范。纯本地元数据工具，无需网络请求，不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        presetId: {
          type: "string",
          enum: OVERLAY_PRESET_IDS,
          description: "可选：只查询其中某一个预设的详情；缺省返回全部 10 款预设",
        },
        includeManifestSpec: {
          type: "boolean",
          description: "是否在返回结果中附带 shot-manifest.json v1.0 完整规范，默认 true",
        },
      },
    },
  },
  {
    name: "clipforge_export_review_page",
    description:
      "导出离线审片包（review.html、final.mp4、review-meta.json）：内置抖音/TikTok/小红书/Reels/Shorts 安全区开关、QC 与 GB45438 合规徽章、分镜跳转列表与点击画面标柱生成可复制 Claude Code / clipforge-mcp 修订补丁。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "可选指定成功合成 ID，默认最新一次成片" },
        platform: {
          type: "string",
          enum: ["douyin", "tiktok", "xiaohongshu", "reels", "shorts", "off"],
          description: "默认开启的平台安全区叠加层，默认 douyin",
        },
        videoSrc: { type: "string", description: "默认 ./final.mp4。其他自定义地址仅供预览，不能签回" },
        save: { type: "boolean", description: "是否保存独立的审片目录，默认 true" },
        includeQc: { type: "boolean", description: "是否在审片页头部附带实时 FFmpeg 视频 QC 检查结果，默认 false" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_render_viral_dna",
    description:
      "把结构化爆款拆解数据（含 6 类镜头模态、钩子心理学、每 10 秒切镜率/BPM、光影运镜与反推提示词）渲染为高信息密度 VIDEO.md，并同步转换为 shot-manifest.json v1.0 与可选 Seedance 2.5 / MiniMax H3 / Wan VACE 去原人物/去原品牌控制视频提取计划。纯本地零费用工具，无需网络与 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "爆款拆解标题" },
        sourceUrl: { type: "string", description: "可选原视频链接" },
        platform: { type: "string", description: "目标平台（douyin / tiktok / xiaohongshu / reels / shorts）" },
        aspectRatio: { type: "string", description: "画幅，默认 9:16" },
        fps: { type: "number", minimum: 1, maximum: 240, description: "帧率，默认 30" },
        productCategory: { type: "string", description: "商品品类" },
        hook: { type: "object", description: "钩子心理学分析（psychology[], hookWindowSec, visualHook, audioHook, textHook, retentionMechanism）" },
        audioProfile: { type: "object", description: "音频与节奏画像（voiceStyle, bgmMood, bgmBpm, sfxCues）" },
        shots: {
          type: "array",
          description: "分镜数组（每镜含 startSec, endSec, modality, role, visualSummary, reversePrompt, cameraLighting 等）",
          items: { type: "object" },
        },
        targetEngine: {
          type: "string",
          enum: ["seedance-2.5", "minimax-h3", "wan-vace"],
          description: "可选：附带生成目标视频模型的 Depth (Video Depth Anything) / OpenPose (DWPose) / Canny 控制流提取计划",
        },
        sourceVideoUri: { type: "string", description: "传入 targetEngine 时用于控制流提取的源视频路径/URI" },
        brandProductImageUri: { type: "string", description: "可选：替换为我方品牌商品参考图" },
        replacementActorImageUri: { type: "string", description: "可选：替换为我方出镜人参考图（杜绝泄露原演员脸部）" },
      },
      required: ["title", "shots"],
    },
  },
  {
    name: "clipforge_beat_sync_plan",
    description:
      "零 AI 费用 BGM 踩点自动剪辑规划器：把分镜切点/贴片入场时间或分镜时长数组吸附到最近强节拍（默认 ±0.25s 容差），严格保证最短镜头时长与单调递增时间戳。支持传入实测节拍列表或按 BPM 生成节拍网格。纯本地工具，无需网络与 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        cuts: {
          type: "array",
          description: "待吸附的时间点数组（秒数或 { id, timeSec, kind: 'cut'|'overlay'|'hook'|'cta', locked }）",
          items: {},
        },
        shotDurations: {
          type: "array",
          description: "可选替代 cuts：按分镜时长数组（秒）自动计算内部切点并输出踩点后分镜时长（总时长守恒）",
          items: { type: "number" },
        },
        beats: {
          type: "array",
          description: "节拍时间点数组（秒数或 { timeSec, strength, isDownbeat }）",
          items: {},
        },
        bpm: { type: "number", minimum: 40, maximum: 240, description: "未传 beats 时可按 BPM 自动生成节拍网格" },
        totalDurationSec: { type: "number", minimum: 0.5, description: "成片总时长（秒）" },
        toleranceSec: { type: "number", minimum: 0.01, maximum: 2, description: "节拍吸附容差（秒，默认 0.25）" },
        minShotDurationSec: { type: "number", minimum: 0.1, maximum: 10, description: "最短镜头保护时长（秒，默认 0.6）" },
        minStrength: { type: "number", minimum: 0, maximum: 1, description: "最低节拍强度阈值（默认 0.2）" },
      },
    },
  },
  {
    name: "clipforge_visual_critic_prompt",
    description:
      "成片后多模态 VLM 视觉质检提示词与缺陷自动修复路由器：对比 [原商品图, 成片接触表] 与平台安全区（douyin/tiktok/xiaohongshu/reels/shorts）；若传入 vlmResponse，立即把 5 类缺陷分流为 $0 坐标重排补丁（overlay_covers_face / overlay_covers_product / safe_zone_breach / caption_clipped）与有界重生成修复建议（product_label_morph → video-repair-plan）。纯本地工具，无需网络与 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          enum: ["douyin", "tiktok", "xiaohongshu", "reels", "shorts"],
          description: "目标平台安全区，默认 douyin",
        },
        originalProductPhotoUri: { type: "string", description: "商品原图路径或 URI（Image 1）" },
        renderedContactSheetUri: { type: "string", description: "成片接触表路径或 URI（Image 2）" },
        projectId: { type: "string", description: "可选项目 ID（用于生成 /api/project/<id>/repair 修复接口建议）" },
        productName: { type: "string", description: "可选商品名称" },
        width: { type: "number", description: "成片宽 px（缺省按平台规范）" },
        height: { type: "number", description: "成片高 px（缺省按平台规范）" },
        durationSec: { type: "number", description: "可选成片总时长（秒，用于计算有界修复窗）" },
        frameTimes: { type: "array", items: { type: "number" }, description: "可选接触表各格采样时间戳（秒）" },
        overlays: { type: "array", items: { type: "object" }, description: "可选当前贴片坐标列表（{ id, type, x, y, width, height }）" },
        locale: { type: "string", enum: ["zh", "en"], description: "提示词语言，默认 en" },
        vlmResponse: {
          type: ["string", "object"],
          description: "可选：把 VLM 返回的 JSON 文本或对象直接喂回此处，立即解析并输出 $0 自动重排补丁与有界修复建议",
        },
      },
    },
  },
  {
    name: "clipforge_export_shot_manifest",
    description:
      "把项目的当前选中脚本分镜与关联素材导出为跨仓库统一 shot-manifest.json v1.0（保留来源和扩展，分享前请检查本地素材路径与导出提示）。只读操作，不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        scriptId: { type: "string", description: "可选脚本变体 ID；省略时使用当前选中/最新脚本" },
        fps: { type: "number", minimum: 1, maximum: 240, description: "可选时间线帧率，默认 30" },
        aspectRatio: { type: "string", enum: ASPECT_RATIOS, description: "可选画幅覆盖，默认取最近一次成片或 9:16" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_import_shot_manifest",
    description:
      "把跨仓库 shot-manifest.json v1.0（支持符合 v1.0 的外部来源）校验并导入为项目的新选中脚本分镜，同时自动关联便携式素材 URI（/api/files/... 或 https://...）。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        manifest: {
          type: ["object", "string"],
          description: "符合 schema_version='1.0' 的 shot-manifest.json 对象或 JSON 字符串",
        },
        title: { type: "string", description: "可选导入后的脚本标题覆盖" },
      },
      required: ["projectId", "manifest"],
    },
  },
  {
    name: "clipforge_run_video_qc",
    description:
      "确定性出片硬质检网关（零付费 API，纯 FFmpeg/ffprobe）：检测黑帧（blackdetect）、AI 视频尾段冻结帧（freezedetect 含 EOF 尾帧）、死寂静音/爆音削波（silencedetect + astats + EBU R128）、流完整性/分辨率/帧率、以及抖音/小红书/YouTube Shorts/Instagram Reels 界面安全区与字幕遮挡冲突；输出 0-100 评分卡（PASS/WARN/FAIL + 精确时间戳 + 一键修复建议），可选 applyFix 执行确定性本地修复（trim_tail_freeze / normalize_loudness）。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "可选指定成片 ID；省略时质检最新一条已完成成片" },
        platform: {
          type: "string",
          enum: ["douyin", "xiaohongshu", "shorts", "reels", "tiktok"],
          description: "目标平台安全区，默认 douyin",
        },
        checkPlatforms: {
          oneOf: [
            { type: "string", enum: ["all"] },
            { type: "array", items: { type: "string", enum: ["douyin", "xiaohongshu", "shorts", "reels", "tiktok"] } },
          ],
          description: "可选同时核查多个平台安全区（传 'all' 一次性检查抖音/小红书/Shorts/Reels）",
        },
        captionBottomMarginRatio: { type: "number", minimum: 0, maximum: 0.6, description: "可选显式字幕底边距占比（0..0.6）用于安全区冲突校验" },
        hasProductCard: { type: "boolean", description: "是否叠加商品卡（影响字幕安全底边距估算）" },
        requireAudio: { type: "boolean", description: "是否要求必须包含音轨，默认 true" },
        applyFix: {
          type: "string",
          enum: ["trim_tail_freeze", "normalize_loudness"],
          description: "可选：直接执行零费用确定性本地修复（裁切尾段冻结帧或 EBU R128 响度归一化）并复检输出新成片，不覆盖原片",
        },
        trimEndSec: { type: "number", minimum: 0.5, description: "applyFix=trim_tail_freeze 时的可选裁切终点秒数（省略时自动取检测到的尾段冻结起点）" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_export_nle_package",
    description:
      "标准 NLE 工程直出：把 ClipForge 项目/分镜时间线导出为 OpenTimelineIO 0.18 (.otio)、Final Cut Pro XML 1.10 (.fcpxml)、Premiere/FCP7 xmeml v4 (.xml)，零帧漂移且支持便携相对路径回链包模式（含 relink-manifest.json 与离线 relink-verify.mjs，不含本机绝对路径）。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "可选指定成片 ID" },
        format: {
          type: "string",
          enum: ["all", "otio", "fcpxml", "xmeml"],
          description: "导出格式：all（同时生成 .otio/.fcpxml/.xml + 字幕）或单选一种，默认 all",
        },
        fps: { type: "number", minimum: 1, maximum: 240, description: "时间线帧率（支持 23.976/24/25/29.97/30/59.94/60），默认 30" },
        platform: { type: "string", description: "可选目标平台规格（douyin/xiaohongshu/shorts/reels/tiktok），自动推导宽高" },
        portable: { type: "boolean", description: "便携相对路径回链包模式（剥离本机路径并附带 relink-verify.mjs），默认 true" },
        includeMedia: { type: "boolean", description: "是否在便携包内附带有权分享的本地素材（≤128 MiB，需 portable=true），默认 false" },
        outputDir: { type: "string", description: "可选写入当前项目输出目录内的子目录名" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_apply_timeline_patch",
    description:
      "Agentic 时间线非破坏补丁与应用/撤销引擎（CutBridge v0.9.0 互通）：支持 ripple_delete、split_at、replace_shot、attach_dub_track、apply_qc_fix 五种原子操作，自动返回可无损还原的 inversePatch 与前后哈希；支持 dryRun 预演与 undo=true 撤销。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "可选指定成片 ID" },
        ops: {
          type: "array",
          description: "原子操作数组（每项含 op: ripple_delete | split_at | replace_shot | attach_dub_track | apply_qc_fix）",
          items: { type: "object" },
        },
        patch: {
          type: "object",
          description: "可选完整 TimelinePatch 对象（兼容 clipforge.timeline-patch.v1 与 cutbridge.timeline-patch.v1）",
        },
        undo: { type: "boolean", description: "true = 撤销最近一次或指定 patchId 的补丁，无损还原时间线" },
        patchId: { type: "string", description: "可选补丁 ID（或撤销目标 patchId）" },
        baseRevision: { type: "integer", minimum: 0, description: "可选乐观锁版本号（冲突时返回 409）" },
        dryRun: { type: "boolean", description: "true = 仅预演变更并返回 inversePatch 与哈希，不持久化；默认 false" },
        includeOtio: { type: "boolean", description: "是否在返回结果中附带更新后的 OTIO 0.18 文档，默认 false" },
        fps: { type: "number", minimum: 1, maximum: 240, description: "可选时间线帧率，默认 30" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_export_provenance",
    description:
      "镜头级 C2PA / 商用血统合规审计包（clipforge.provenance.v1）：逐镜记录镜头 ID、模型 ID/版本、提供方、许可等级（commercial-api / open-weights-apache2 / open-weights-community / local-original / unknown）、源素材与产物 SHA-256、合成音画/配音标识、抖音/TikTok/YouTube AI 披露建议与整体合规风险分级（green/amber/red），并附带确定性 SHA-256 封印核验（可传入 verifyBundle 离线拦截篡改哈希或缺失商用许可）。不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "可选指定成片 ID" },
        strictCommercial: { type: "boolean", description: "严格商用模式：将 open-weights-community 同样视为需阻塞复核项，默认 false" },
        persist: { type: "boolean", description: "是否将 provenance.c2pa.json 落盘到项目输出目录，默认 false" },
        verifyBundle: {
          type: "object",
          description: "可选：传入待复验的 clipforge.provenance.v1 审计包，执行确定性哈希篡改与商用许可核验",
        },
      },
      required: ["projectId"],
    },
  },
  {
    name: "clipforge_export_cutstudio_bundle",
    description:
      "一键导出标准 CutStudio 制片工程包（cutstudio.project.v1.json）：将 ClipForge 项目的分镜片段、已生成的 video-qc 质检结果、C2PA 2.1 clipforge.provenance.v1 血统清单以及可选 Timeline Patch 统一打包为便携零本机绝对路径 JSON，支持一键导入 CutStudio 继续多轨导演剪辑与导出 NLE。纯只读导出，不需要 LLM。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: PROJECT_ID_PROP,
        compositionId: { type: "string", description: "可选指定成片 ID" },
        fps: { type: "number", minimum: 1, maximum: 240, description: "可选时间线帧率（默认 30，支持 24/23.976/25/29.97/30/60）" },
        includePatches: { type: "boolean", description: "是否自动合并项目已保存的 Timeline Patch 变更（默认 true）" },
        runVideoQc: { type: "boolean", description: "是否在导出前对成片运行实时确定性 FFmpeg Video QC 质检（默认 false）" },
        platform: {
          type: "string",
          enum: ["douyin", "xiaohongshu", "shorts", "reels", "tiktok"],
          description: "可选目标平台（runVideoQc=true 时用于安全区检查，默认 douyin）",
        },
        timelinePatch: {
          type: "object",
          description: "可选：在导出前非破坏性应用并嵌入一份 CutBridge 兼容的 TimelinePatch（clipforge.timeline-patch.v1）",
        },
        ops: {
          type: "array",
          description: "可选：直接传入原子时间线操作数组（ripple_delete / split_at / replace_shot / attach_dub_track / apply_qc_fix）",
          items: { type: "object" },
        },
        videoQc: {
          type: "object",
          description: "可选：直接注入已生成的 video-qc scorecard 对象",
        },
        provenance: {
          type: "object",
          description: "可选：直接注入已生成的 clipforge.provenance.v1 血统审计包",
        },
      },
      required: ["projectId"],
    },
  },
];

// ---- Tool handlers ----
async function handleCreateVideo(args) {
  requireLlm();
  const topic = String(args.topic || "").trim();
  if (topic.length < 2) throw new Error("topic 太短，请给一个完整的一句话主题");
  const narrationStyle = NARRATION_STYLES.includes(args.narrationStyle) ? args.narrationStyle : "knowledge";
  const targetDuration = Number.isFinite(args.durationSec) ? Number(args.durationSec) : 25;

  // 1) generate script
  const scriptRes = await api("/api/topic/script", {
    method: "POST",
    body: { topic, narrationStyle, targetDuration, llmConfig: LLM },
  });
  const projectId = scriptRes.projectId;
  const shots = scriptRes?.scripts?.[0]?.shots ?? [];

  // 1.5) judge pass: four narrow judges (pacing/spoken-voice/freshness/structure) tear the lines
  // apart and weak ones are rewritten in place — the hands-off chain keeps the quality bar, the
  // agent never operates the panel. Best-effort: a failed pass never blocks the video.
  let judgeRewrites = 0;
  const scriptId = scriptRes?.scripts?.[0]?.id;
  if (scriptId) {
    try {
      const report = await api(`/api/project/${projectId}/script-judge`, {
        method: "POST",
        body: { scriptId, llmConfig: LLM },
      });
      // tier gate (judge v2): auto-apply invariant/default only — taste tier is opinion, not defect;
      // the visual judge's description rewrites ride the same shotTexts PATCH
      const gated = (rows) => (Array.isArray(rows) ? rows.filter((r) => r.tier !== "taste") : []);
      const shotTexts = new Map();
      for (const r of gated(report?.rewrites)) shotTexts.set(r.shotId, { shotId: r.shotId, voiceover: r.voiceover });
      for (const r of gated(report?.descriptionRewrites)) {
        shotTexts.set(r.shotId, { ...(shotTexts.get(r.shotId) ?? { shotId: r.shotId }), description: r.description });
      }
      if (shotTexts.size > 0) {
        await api(`/api/project/${projectId}/scripts`, {
          method: "PATCH",
          body: { scriptId, shotTexts: Array.from(shotTexts.values()) },
        });
        judgeRewrites = shotTexts.size;
      }
    } catch {
      /* quality pass is best-effort */
    }
  }

  // 2) match visuals: free Openverse images by default; with Pexels/Pixabay keys, fetches video B-roll per footage setting
  const mediaType = resolveMediaType(args.footage);
  const fill = await api(`/api/project/${projectId}/stock-fill`, {
    method: "POST",
    body: { scriptId, source: "all", mediaType, apiKeys: STOCK_KEYS, ...(LLM.baseUrl && LLM.model ? { llmConfig: LLM } : {}) },
  });
  // if no visuals were matched at all, don't force a compose (it would produce a blank/failed video) — return an actionable hint instead
  if (!fill.filled) {
    return ok({
      ok: false,
      projectId,
      footage: mediaType,
      footageFilled: `0/${fill.total}`,
      error:
        "免费素材库没给这个主题配到任何画面，无法合成。换个更常见/更具体的主题，或为实例配 Pexels/Pixabay Key（CLIPFORGE_PEXELS_KEY）后重试。",
    });
  }

  // 3) compose (free Edge TTS voiceover + captions; optional voice/aspect ratio/quality)
  const body = { ...composeBody(args), scriptId, brandStyle: args.brandStyle };
  // if no voice is explicitly specified, pick a default based on the topic language (English topic → English voice, to avoid Chinese voice reading English)
  if (!body.freeTts.voice) {
    const v = defaultVoiceForTopic(topic);
    if (v) body.freeTts.voice = v;
  }
  // actual voice sent to the backend (including auto-detection above); do NOT call composeBody(args) again — that would produce a fresh body without detection, reporting the wrong voice
  const usedVoice = body.freeTts.voice || "zh-CN-XiaoxiaoNeural";
  // POST returns the compositionId of this run — poll that exact one, not "latest"
  const { compositionId } = await api(`/api/project/${projectId}/compose`, { method: "POST", body });
  // wait:false — non-blocking submit (see handleCompose): script/judge/footage results are
  // already known, only the render is left running in the background
  if (args.wait === false) {
    return ok({
      ok: true,
      projectId,
      compositionId,
      status: "composing",
      topic,
      narrationStyle,
      voice: usedVoice,
      shots: shots.length,
      ...(judgeRewrites ? { judgeRewrites } : {}),
      footageFilled: `${fill.filled}/${fill.total}`,
      next: `合成已在后台进行。用 clipforge_get_video { projectId: "${projectId}", compositionId: "${compositionId}" } 轮询取片。`,
    });
  }
  const composition = await pollCompose(projectId, { compositionId });

  return ok({
    ok: true,
    projectId,
    topic,
    narrationStyle,
    footage: mediaType,
    voice: usedVoice,
    aspectRatio: ASPECT_RATIOS.includes(args.aspectRatio) ? args.aspectRatio : "9:16",
    shots: shots.length,
    // judge panel: how many weak lines were auto-rewritten before composing
    ...(judgeRewrites ? { judgeRewrites } : {}),
    footageFilled: `${fill.filled}/${fill.total}`,
    // material continuity: how many shots reused a provider+author already picked by a same-entity shot
    ...(fill.sameSourceHits ? { sameSourceShots: fill.sameSourceHits } : {}),
    videoUrl: absVideoUrl(composition),
    status: composition.status,
    hint: "videoUrl 可直接下载/播放（mp4）。在 ClipForge 网页 /project/" + projectId + "/export 可进一步多平台导出。",
  });
}

async function handleGenerateScript(args) {
  requireLlm();
  const topic = String(args.topic || "").trim();
  if (topic.length < 2) throw new Error("topic 太短");
  const narrationStyle = NARRATION_STYLES.includes(args.narrationStyle) ? args.narrationStyle : "knowledge";
  const targetDuration = Number.isFinite(args.durationSec) ? Number(args.durationSec) : 25;
  const res = await api("/api/topic/script", {
    method: "POST",
    body: { topic, narrationStyle, targetDuration, llmConfig: LLM },
  });
  const script = res?.scripts?.[0];
  return ok({
    ok: true,
    projectId: res.projectId,
    title: script?.title ?? "",
    shots: (script?.shots ?? []).map((s) => ({
      shotId: s.shotId,
      duration: s.duration,
      voiceover: s.voiceover,
      stockKeywords: s.stockKeywords ?? [],
    })),
    next: "用 clipforge_compose { projectId } 出片。",
  });
}

async function handleSearchStock(args) {
  const query = String(args.query || "").trim();
  if (!query) throw new Error("query 不能为空");
  const mediaType = ["image", "video", "audio"].includes(args.mediaType) ? args.mediaType : "image";
  const perPage = Number.isFinite(args.limit) ? Math.max(1, Math.min(30, Number(args.limit))) : 8;
  const res = await api("/api/stock/search", {
    method: "POST",
    body: { query, source: "all", mediaType, perPage, download: false, apiKeys: STOCK_KEYS },
  });
  const candidates = (res.candidates ?? []).slice(0, perPage).map((c) => ({
    title: c.title,
    provider: c.source,
    mediaType: c.mediaType,
    preview: c.previewImage,
    pageUrl: c.pageUrl,
    license: c.license,
    author: c.author,
  }));
  return ok({ ok: true, query, count: candidates.length, candidates, skippedSources: res.skippedSources ?? [] });
}

async function handleListProjects() {
  const rows = await api("/api/project");
  const list = (Array.isArray(rows) ? rows : []).map((p) => ({
    id: p.id,
    name: p.name,
    contentType: p.contentType,
    status: p.status,
    topic: p.topic ?? undefined,
  }));
  return ok({ ok: true, count: list.length, projects: list });
}

async function handleCompose(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const scripts = await api(`/api/project/${projectId}/scripts`);
  const scriptId = args.scriptId ?? scripts.find(row => row.selected)?.id ?? scripts[0]?.id;
  const autoFill = args.autoFillStock !== false;
  if (autoFill) {
    await api(`/api/project/${projectId}/stock-fill`, {
      method: "POST",
      body: { scriptId, source: "all", mediaType: resolveMediaType(args.footage), apiKeys: STOCK_KEYS, ...(LLM.baseUrl && LLM.model ? { llmConfig: LLM } : {}) },
    }).catch(() => {}); // stock-fill failure does not block compose (project may already have assets)
  }
  const body = { ...composeBody(args), scriptId };
  // if no voice is explicitly specified, pick a default based on the project topic language (same logic as create_video) — otherwise Japanese/Korean topics via compose would fall back to the Chinese default voice and mispronounce
  if (!body.freeTts.voice) {
    const proj = await api(`/api/project/${projectId}`).catch(() => null);
    const v = proj && proj.topic ? defaultVoiceForTopic(String(proj.topic)) : null;
    if (v) body.freeTts.voice = v;
  }
  // POST returns the compositionId of this run — poll that exact one, not "latest"
  const { compositionId } = await api(`/api/project/${projectId}/compose`, { method: "POST", body });
  // wait:false — non-blocking submit: hand back the compositionId instead of holding the MCP
  // call open for up to 11 minutes (strict-timeout clients would kill the call and orphan the run)
  if (args.wait === false) {
    return ok({
      ok: true,
      projectId,
      compositionId,
      status: "composing",
      next: `合成已在后台进行。用 clipforge_get_video { projectId: "${projectId}", compositionId: "${compositionId}" } 轮询取片。`,
    });
  }
  const composition = await pollCompose(projectId, { compositionId });
  return ok({ ok: true, projectId, voice: body.freeTts.voice || "zh-CN-XiaoxiaoNeural", videoUrl: absVideoUrl(composition), status: composition.status });
}

/**
 * Targeted per-shot copy edits (voiceover / description / camera) through the scripts PATCH —
 * the surgical-fix loop for gate/qc feedback without regenerating the whole script.
 */
async function handleUpdateShots(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const patches = (Array.isArray(args.shots) ? args.shots : [])
    .filter((sh) => sh && Number.isFinite(sh.shotId))
    .map((sh) => ({
      shotId: Number(sh.shotId),
      ...(typeof sh.voiceover === "string" && sh.voiceover.trim() ? { voiceover: sh.voiceover.trim() } : {}),
      ...(typeof sh.description === "string" && sh.description.trim() ? { description: sh.description.trim() } : {}),
      ...(typeof sh.camera === "string" && sh.camera.trim() ? { camera: sh.camera.trim() } : {}),
    }))
    .filter((sh) => Object.keys(sh).length > 1);
  if (patches.length === 0) throw new Error("shots 里没有可应用的修改（每项至少带 voiceover/description/camera 之一）");
  let scriptId = typeof args.scriptId === "string" && args.scriptId.trim() ? args.scriptId.trim() : "";
  if (!scriptId) {
    const scripts = await api(`/api/project/${projectId}/scripts`);
    const selected = (Array.isArray(scripts) ? scripts : []).find((x) => x.selected) ?? (Array.isArray(scripts) ? scripts[0] : null);
    if (!selected?.id) throw new Error("该项目没有脚本可改——先生成或导入脚本");
    scriptId = selected.id;
  }
  await api(`/api/project/${projectId}/scripts`, { method: "PATCH", body: { scriptId, shotTexts: patches } });
  return ok({
    ok: true,
    projectId,
    scriptId,
    updatedShots: patches.map((sh) => sh.shotId),
    next: `已改 ${patches.length} 个分镜。重新 clipforge_compose { projectId: "${projectId}" } 出片使修改生效。`,
  });
}

async function handleListVoices() {
  const res = await api("/api/tts/free");
  return ok({ ok: true, default: res.default, voices: res.voices ?? [] });
}

async function handleGetVideo(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  // compositionId pins the query to one specific run — concurrent composes (retries, A/B
  // variants) would otherwise cross results under "latest"
  const compositionId = typeof args.compositionId === "string" && args.compositionId.trim() ? args.compositionId.trim() : "";
  const query = compositionId ? `?compositionId=${encodeURIComponent(compositionId)}` : "";
  const { composition } = await api(`/api/project/${projectId}/compose${query}`);
  if (!composition) {
    return ok({ ok: true, projectId, status: "none", videoUrl: null, hint: "该项目还没有合成记录，用 clipforge_compose 出片。" });
  }
  return ok({
    ok: true,
    projectId,
    status: composition.status,
    videoUrl: absVideoUrl(composition),
    timelineUrl: composition.timelineUrl ? `${BASE_URL}${composition.timelineUrl}` : null,
  });
}

async function handleIngestProduct(args) {
  const url = String(args.url || "").trim();
  if (!/^https?:\/\/.+/i.test(url)) throw new Error("url 必须是合法的 http/https 商品链接");
  const createProject = args.createProject !== false; // create the project and download images by default
  const data = await api("/api/ingest/product", { method: "POST", body: { url, createProject } });
  return ok({
    ok: true,
    projectId: data.projectId ?? null,
    product: data.product ?? null,
    productImages: data.productImages ?? [],
    hint: data.projectId
      ? "已建带货项目并抓取商品图。下一步：用 clipforge_product_script 直接从链接生成带货脚本（需 LLM），或 clipforge_compose 出片。"
      : "仅解析、未建项目（createProject=false）。",
  });
}

// One-shot commerce script: ingest a product URL → generate a commerce script server-side (needs LLM).
// Chains the two existing routes (/api/ingest/product then /api/llm/script) so agents skip the manual
// hand-off. The script route already folds in the performance-feedback flywheel by category.
async function handleProductScript(args) {
  requireLlm();
  const url = String(args.url || "").trim();
  if (!/^https?:\/\/.+/i.test(url)) throw new Error("url 必须是合法的 http/https 商品链接");

  // Step 1: ingest the product (creates the project + downloads images; no LLM needed)
  const ingest = await api("/api/ingest/product", { method: "POST", body: { url, createProject: true } });
  const projectId = ingest.projectId;
  if (!projectId) throw new Error("未能从该链接建项目（可能被反爬或缺少标准商品标签），请换一个链接或改用网页端上传商品图。");
  const productName = ingest.product?.title?.trim();
  if (!productName) throw new Error("未能解析出商品标题，无法生成带货脚本。请换一个带标准 OG/JSON-LD 标签的链接。");

  // Step 2: generate the commerce script from the ingested product data (LLM)
  const styleType = ["pain_point", "scene", "comparison", "story", "drama", "reversal", "interview", "unboxing", "product_pov", "talking_head", "auto"].includes(args.styleType) ? args.styleType : "auto";
  const targetDuration = Number.isFinite(args.durationSec) ? Number(args.durationSec) : 30;
  const scriptRes = await api("/api/llm/script", {
    method: "POST",
    body: {
      projectId,
      productName,
      productDescription: ingest.product?.description ?? "",
      productImages: ingest.productImages ?? [],
      ...(args.category ? { category: args.category } : {}),
      styleType,
      targetDuration,
      llmConfig: LLM,
    },
  });

  const scripts = Array.isArray(scriptRes?.scripts) ? scriptRes.scripts : [];
  return ok({
    ok: true,
    projectId,
    product: ingest.product ?? null,
    productImages: ingest.productImages ?? [],
    scripts: scripts.map((s) => ({
      id: s.id,
      title: s.title ?? "",
      styleType: s.styleType,
      totalDuration: s.totalDuration ?? 0,
      selected: s.selected ?? false,
      shots: (s.shots ?? []).map((sh) => ({
        shotId: sh.shotId,
        duration: sh.duration,
        voiceover: sh.voiceover,
        stockKeywords: sh.stockKeywords ?? [],
      })),
    })),
    next: `已生成 ${scripts.length} 套带货脚本（默认选中第一套）。下一步用 clipforge_compose { projectId: "${projectId}" } 配画面+配音+合成出片。`,
  });
}

// Trending topics → suggest what to make next
async function handleTrends(args) {
  const geo = typeof args.geo === "string" && /^[a-z]{2}$/i.test(args.geo) ? args.geo : "US";
  const res = await api(`/api/trends?geo=${encodeURIComponent(geo)}`);
  return ok({ ok: true, geo: res.geo, count: res.count ?? (res.topics || []).length, topics: res.topics ?? [] });
}

// Import a user-written script → split into shots (no LLM)
async function handleImportScript(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const script = String(args.script || "").trim();
  if (script.length < 2) throw new Error("script 太短，请给完整旁白文案");
  const res = await api(`/api/project/${projectId}/import-script`, {
    method: "POST",
    body: { script, title: typeof args.title === "string" ? args.title : undefined },
  });
  return ok({ ok: true, projectId, scriptId: res.scriptId, shots: res.shots, next: "用 clipforge_compose { projectId } 出片。" });
}

// Dub: translate the current script into another language (needs LLM)
async function handleDub(args) {
  requireLlm();
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const targetLang = String(args.targetLang || "").trim();
  if (!targetLang) throw new Error("targetLang 不能为空（如 en/ja/ko/es）");
  const res = await api(`/api/project/${projectId}/dub`, { method: "POST", body: { targetLang, llmConfig: LLM } });
  return ok({
    ok: true,
    projectId,
    targetLang,
    scriptId: res.scriptId,
    recommendedVoice: res.recommendedVoice ?? null,
    next: `用 clipforge_compose { projectId, voice: "${res.recommendedVoice || "<目标语种音色>"}" } 出译制版。`,
  });
}

// Cover/thumbnail: frame + bold title overlay from the latest composed video
async function handleCover(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const title = String(args.title || "").trim();
  if (!title) throw new Error("title 不能为空");
  const body = { title };
  if (["center", "lower", "upper"].includes(args.position)) body.position = args.position;
  if (Number.isFinite(args.frameAt)) body.frameAt = args.frameAt;
  const res = await api(`/api/project/${projectId}/cover`, { method: "POST", body });
  return ok({ ok: true, projectId, cover: res.cover ? `${BASE_URL}${res.cover}` : null });
}

// Shop "scan to buy" QR from the project's shop link (UTM-tagged)
async function handleShopQr(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {};
  if (typeof args.url === "string" && args.url.trim()) body.url = args.url.trim();
  if (typeof args.platform === "string" && args.platform.trim()) body.platform = args.platform.trim();
  if (Number.isFinite(args.size)) body.size = args.size;
  const res = await api(`/api/project/${projectId}/shop-qr`, { method: "POST", body });
  return ok({
    ok: true,
    projectId,
    qr: res.qr ? `${BASE_URL}${res.qr}` : null,
    shopLink: res.shopLink ?? null,
    ...(res.warning ? { warning: res.warning } : {}),
  });
}

// Burn a "scan to buy" QR onto the last few seconds of the composed video
async function handleEndCard(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {};
  if (typeof args.url === "string" && args.url.trim()) body.url = args.url.trim();
  if (typeof args.platform === "string" && args.platform.trim()) body.platform = args.platform.trim();
  if (args.force === true) body.force = true; // override the douyin off-site-diversion refusal
  if (Number.isFinite(args.seconds)) body.seconds = args.seconds;
  if (typeof args.ctaText === "string" && args.ctaText.trim()) body.ctaText = args.ctaText.trim();
  const res = await api(`/api/project/${projectId}/end-card`, { method: "POST", body });
  return ok({
    ok: true,
    projectId,
    video: res.video ? `${BASE_URL}${res.video}` : null,
    shopLink: res.shopLink ?? null,
    ...(res.warning ? { warning: res.warning } : {}),
  });
}

// Automated quality check over the latest composed video (streams / black / silence / loudness / freeze)
async function handleQc(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {};
  if (typeof args.compositionId === "string" && args.compositionId.trim()) body.compositionId = args.compositionId.trim();
  const res = await api(`/api/project/${projectId}/qc`, { method: "POST", body });
  return ok({ ok: res.status !== "fail", projectId, compositionId: res.compositionId ?? null, status: res.status, checks: res.checks ?? [] });
}

// Read-only continuity/loudness analysis by default; explicit apply options create
// a new composition version and never overwrite the selected source composition.
async function handleMaster(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const apply = args.apply === true;
  const normalizeAudio = args.normalizeAudio === true;
  const deflicker = args.deflicker === true;
  if (!apply && (normalizeAudio || deflicker)) {
    throw new Error("normalizeAudio / deflicker 需要同时设置 apply=true；apply=false 时仅分析");
  }
  if (apply && !normalizeAudio && !deflicker) {
    throw new Error("apply=true 时必须至少选择 normalizeAudio 或 deflicker");
  }
  const body = { action: apply ? "render" : "analyze" };
  if (typeof args.compositionId === "string" && args.compositionId.trim()) body.compositionId = args.compositionId.trim();
  if (apply) {
    body.normalizeAudio = normalizeAudio;
    body.deflicker = deflicker;
    if (typeof args.label === "string" && args.label.trim()) body.label = args.label.trim();
  }
  const res = await api(`/api/project/${projectId}/mastering`, { method: "POST", body });
  if (!apply) {
    return ok({ ok: true, projectId, compositionId: res.compositionId ?? null, analysis: res.analysis ?? null });
  }
  if (args.wait === false) {
    return ok({
      ok: true,
      projectId,
      compositionId: res.compositionId,
      status: res.status,
      analysis: res.analysis ?? null,
      options: res.options ?? null,
      next: `母版正在后台生成。用 clipforge_get_video { projectId: "${projectId}", compositionId: "${res.compositionId}" } 轮询取片。`,
    });
  }
  const composition = await pollCompose(projectId, { compositionId: res.compositionId });
  return ok({
    ok: true,
    projectId,
    compositionId: composition.id,
    status: composition.status,
    videoUrl: absVideoUrl(composition),
    analysis: res.analysis ?? null,
    options: res.options ?? null,
  });
}

// Platform export with anti-recompression bitrate cap + measured-vs-line report
async function handleExportPlatform(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const platform = String(args.platform || "").trim();
  if (!platform) throw new Error("platform 不能为空");
  const body = { platform };
  if (args.compositionId !== undefined) {
    if (typeof args.compositionId !== "string" || !/^[a-zA-Z0-9-]+$/.test(args.compositionId.trim())) throw new Error("无效的成片版本 ID");
    body.compositionId = args.compositionId.trim();
  }
  for (const key of ["framing", "preview", "previewTime"]) if (args[key] !== undefined) body[key] = args[key];
  const res = await api(`/api/project/${projectId}/export-platform`, { method: "POST", body });
  if (args.preview === true) return { content: [
    { type: "text", text: JSON.stringify({ compositionId: res.compositionId, platform, framing: res.framing, previewTime: res.previewTime, size: res.size }) },
    { type: "image", data: res.preview.split(",")[1], mimeType: "image/jpeg" },
  ] };
  return ok({ ok: true, projectId, compositionId: res.compositionId ?? null, platform, platformName: res.platformName, framing: res.framing, url: res.url, size: res.size, report: res.report ?? null });
}

// Release gate: aggregated pre-publish verdict (script readiness + video QC + asset licenses)
async function handleGate(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {};
  if (typeof args.compositionId === "string" && args.compositionId.trim()) body.compositionId = args.compositionId.trim();
  const res = await api(`/api/project/${projectId}/gate`, { method: "POST", body });
  const status = res.report?.status ?? "fail";
  const blocked = status === "fail" || (args.strict === true && status !== "pass");
  return ok({ ok: !blocked, projectId, compositionId: res.compositionId ?? null, status, report: res.report ?? null });
}

// Asset license manifest (per-shot provenance + commercial-risk flags + attribution lines)
async function handleCredits(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const m = await api(`/api/project/${projectId}/credits`);
  return ok({ ok: true, projectId, summary: m.summary, items: m.items ?? [], bgm: m.bgm ?? null });
}

// Hand-shot look post-process over the latest composed video
async function handleNativeFeel(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {};
  if (args.strength === "medium" || args.strength === "subtle") body.strength = args.strength;
  if (Number.isFinite(args.seed)) body.seed = args.seed;
  if (typeof args.grain === "boolean") body.grain = args.grain;
  if (args.vignette === true) body.vignette = true;
  const res = await api(`/api/project/${projectId}/native-feel`, { method: "POST", body });
  return ok({ ok: true, projectId, video: res.video ? `${BASE_URL}${res.video}` : null, strength: res.strength ?? null });
}

// GIF preview from the latest composed video
async function handlePreviewGif(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {};
  if (Number.isFinite(args.startSec)) body.startSec = args.startSec;
  if (Number.isFinite(args.durationSec)) body.durationSec = args.durationSec;
  if (Number.isFinite(args.width)) body.width = args.width;
  const res = await api(`/api/project/${projectId}/preview-gif`, { method: "POST", body });
  return ok({ ok: true, projectId, gif: res.gif ? `${BASE_URL}${res.gif}` : null });
}

// Contact sheet: one-image overview (filmstrip + waveform) of the latest composed video — the
// agent-side eyeball check: fetch the PNG and *look* at it before telling the user the video is good
async function handleContactSheet(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {};
  if (Number.isFinite(args.frames)) body.frames = args.frames;
  if (Number.isFinite(args.thumbWidth)) body.thumbWidth = args.thumbWidth;
  if (args.mode === "even" || args.mode === "smart") body.mode = args.mode;
  if (args.proxy === true) body.proxy = true;
  const res = await api(`/api/project/${projectId}/contact-sheet`, { method: "POST", body });
  return ok({
    ok: true,
    projectId,
    sheet: res.sheet ? `${BASE_URL}${res.sheet}` : null,
    layout: res.layout ?? null,
    mode: res.mode ?? null,
    cuts: res.cuts ?? [],
    frameTimes: res.frameTimes ?? [],
    proxy: res.proxy ? `${BASE_URL}${res.proxy}` : null,
  });
}

// Export the project's subtitles as SRT/WebVTT (the route returns text, wrapped as { raw } by api())
async function handleExportSubtitle(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const format = args.format === "vtt" ? "vtt" : "srt";
  const data = await api(`/api/project/${projectId}/subtitle?format=${format}`);
  const subtitle = typeof data === "string" ? data : data.raw ?? "";
  return ok({ ok: true, projectId, format, subtitle });
}

async function handleReviseSubtitles(args) {
  const { projectId, compositionId, baseRevisionId, sourceKey, edits, dryRun } = args;
  if (![projectId, compositionId].every(id => typeof id === "string" && /^[a-zA-Z0-9-]{1,128}$/.test(id)) || !Array.isArray(edits))
    throw new Error("请提供 projectId、compositionId 和 edits");
  const result = await api(`/api/project/${projectId}/subtitle`, { method: "POST",
    body: { compositionId, baseRevisionId, sourceKey, edits, dryRun, portable: args.portable, includeMedia: args.includeMedia,
      audioReview: args.audioReview, audioReviewKey: args.audioReviewKey } });
  if (!result.revisionDiff?.spokenAudioRisk || (args.portable && !result.revisionDiff.portable)) {
    throw new Error("当前实例不支持音轨检查，请更新 ClipForge。");
  }
  if (result.downloadUrl) result.downloadUrl = BASE_URL + result.downloadUrl;
  if (result.files) result.files = Object.fromEntries(Object.entries(result.files).map(([name, path]) => [name, BASE_URL + path]));
  return ok({ ok: true, projectId, ...result });
}

async function handleFindClips(args) {
  const projectId = String(args.projectId || "").trim();
  const mediaId = String(args.mediaId || "").trim();
  if (!projectId || !mediaId) throw new Error("projectId 和 mediaId 不能为空");
  const params = new URLSearchParams({ query: String(args.query ?? ""), targetSeconds: String(args.targetSeconds ?? 30), limit: String(args.limit ?? 6) });
  return ok(await api(`/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}/clips?${params}`));
}

async function handleTranscriptInspect(args) {
  const projectId = String(args.projectId || "").trim();
  const mediaId = String(args.mediaId || "").trim();
  if (!projectId || !mediaId) throw new Error("projectId 和 mediaId 不能为空");
  const offset = Number.isInteger(args.offset) ? Math.max(0, Number(args.offset)) : 0;
  const limit = Number.isInteger(args.limit) ? Math.min(2000, Math.max(1, Number(args.limit))) : 500;
  const result = await api(`/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}/edit?offset=${offset}&limit=${limit}`);
  return ok({
    ok: true,
    ...result,
    next: result.transcript?.hasMore
      ? `继续读取 offset=${result.transcript.wordOffset + result.transcript.words.length}；修改完整 plan 后先调用 clipforge_transcript_edit（apply=false）预演。`
      : "修改完整 plan 后先调用 clipforge_transcript_edit（apply=false）预演；向用户展示 diff，确认后才 apply=true。",
  });
}

async function handleTranscriptEdit(args) {
  const projectId = String(args.projectId || "").trim();
  const mediaId = String(args.mediaId || "").trim();
  if (!projectId || !mediaId) throw new Error("projectId 和 mediaId 不能为空");
  if (!Number.isInteger(args.baseRevision) || Number(args.baseRevision) < 0) throw new Error("baseRevision 必须来自 clipforge_transcript_inspect");
  if (!args.plan || typeof args.plan !== "object") throw new Error("plan 不能为空");
  const apply = args.apply === true;
  const operationId = typeof args.operationId === "string" ? args.operationId.trim() : "";
  if (apply && !operationId) throw new Error("apply=true 必须提供稳定 operationId；重试时复用同一个值");
  const result = await api(`/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}/edit`, {
    method: "POST",
    body: {
      action: apply ? "apply" : "preview",
      operationId: operationId || undefined,
      actor: "mcp",
      baseRevision: Number(args.baseRevision),
      plan: args.plan,
    },
  });
  return ok({
    ok: true,
    projectId,
    mediaId,
    ...result,
    next: apply
      ? "剪辑版本已提交；用 clipforge_transcript_inspect 查看 latestEdit.status，完成后再做 QC。"
      : "这是 dry-run，尚未写库或渲染。把 proposal.diff/summary 展示给用户；明确确认后用同一 plan、baseRevision 与 proposal.operationId 调用 apply=true。",
  });
}

async function handleTimelineExport(args) {
  const projectId = String(args.projectId || "").trim();
  const mediaId = String(args.mediaId || "").trim();
  if (!projectId || !mediaId) throw new Error("projectId 和 mediaId 不能为空");
  if (!args.plan || typeof args.plan !== "object") throw new Error("plan 不能为空");
  const format = ["otio", "edl", "csv"].includes(args.format) ? args.format : "otio";
  const result = await api(`/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}/timeline`, {
    method: "POST",
    body: {
      format,
      plan: args.plan,
      inline: true,
      ...(Number.isInteger(args.revision) && args.revision > 0 ? { revision: args.revision } : {}),
    },
  });
  return ok({
    ok: true,
    projectId,
    mediaId,
    format,
    fileName: result.fileName,
    mimeType: result.mimeType,
    clips: result.clips,
    duration: result.duration,
    frameRate: result.frameRate,
    content: result.content,
    next: `把 content 原样保存为 ${result.fileName}；导入剪辑软件后按原文件名重链素材。`,
  });
}

// Image-card carousel from the script (Xiaohongshu 图文)
async function handleCarousel(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {};
  if (Number.isFinite(args.width)) body.width = args.width;
  if (Number.isFinite(args.height)) body.height = args.height;
  if (typeof args.theme === "string") body.theme = args.theme;
  const res = await api(`/api/project/${projectId}/carousel`, { method: "POST", body });
  return ok({ ok: true, projectId, count: res.count, cards: (res.cards || []).map((c) => `${BASE_URL}${c}`) });
}

// 1-Reference -> NxM Variant Matrix compiler (dry-run default true, with budget cap guard)
async function handleCompileVariantMatrix(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const dryRun = args.dryRun !== false;
  const body = { dryRun };
  if (typeof args.scriptId === "string" && args.scriptId.trim()) body.scriptId = args.scriptId.trim();
  if (Array.isArray(args.hooks) && args.hooks.length > 0) body.hooks = args.hooks.map((v) => String(v).trim()).filter(Boolean);
  if (Array.isArray(args.voices) && args.voices.length > 0) body.voices = args.voices.map((v) => String(v).trim()).filter(Boolean);
  if (Array.isArray(args.languages) && args.languages.length > 0) body.languages = args.languages.map((v) => String(v).trim()).filter(Boolean);
  if (Array.isArray(args.ctas) && args.ctas.length > 0) body.ctas = args.ctas.map((v) => String(v).trim()).filter(Boolean);
  if (Array.isArray(args.ctaOverlays) && args.ctaOverlays.length > 0) body.ctaOverlays = args.ctaOverlays;
  if (Array.isArray(args.captionPresets) && args.captionPresets.length > 0) {
    body.captionPresets = args.captionPresets.filter((v) => CAPTION_PRESETS.includes(v));
  }
  if (OVERLAY_PRESET_IDS.includes(args.overlayPreset)) body.overlayPreset = args.overlayPreset;
  if (Number.isFinite(args.budgetCapUsd) && Number(args.budgetCapUsd) >= 0) body.budgetCapUsd = Number(args.budgetCapUsd);
  if (Number.isFinite(args.maxBudgetUsd) && Number(args.maxBudgetUsd) >= 0) body.maxBudgetUsd = Number(args.maxBudgetUsd);
  if (args.budgetStrategy === "prune" || args.budgetStrategy === "reject") body.budgetStrategy = args.budgetStrategy;
  if (Number.isFinite(args.estimatedUnitCostUsd) && Number(args.estimatedUnitCostUsd) >= 0) {
    body.estimatedUnitCostUsd = Number(args.estimatedUnitCostUsd);
  }
  if (Number.isInteger(args.maxVariants) && Number(args.maxVariants) >= 1) body.maxVariants = Number(args.maxVariants);
  if (typeof args.wait === "boolean") body.wait = args.wait;
  if (LLM.baseUrl && LLM.apiKey && LLM.model) body.llmConfig = LLM;

  const res = await api(`/api/project/${encodeURIComponent(projectId)}/variant-matrix`, { method: "POST", body });
  const executed = res.executed === true;
  const queuedJobs = Array.isArray(res.queuedJobs) ? res.queuedJobs : [];
  const mode = typeof res.mode === "string" ? res.mode : (dryRun ? "dry_run" : executed ? "queued" : "plan_only");
  const next = dryRun
    ? "当前为 dryRun 预演，未渲染未扣费。确认变体数量与预算上限后，传 dryRun: false 正式执行。"
    : executed && queuedJobs.length > 0
      ? `已实际入队 ${queuedJobs.length} 条变体合成任务（见 queuedJobs[].compositionId）；可用 clipforge_get_video 或导出页查看每条变体产出。`
      : `仅完成变体矩阵编译（mode=${mode}，未启动任何渲染任务${res.executionNotice ? `：${res.executionNotice}` : ""}）。请先确认项目已生成素材后再执行。`;
  return ok({
    ok: res.ok !== false && res.success !== false,
    projectId,
    dryRun,
    executed,
    mode,
    queuedJobs,
    ...res,
    next,
  });
}

// Editable Jianying Pro / CapCut Desktop draft export
async function handleExportJianyingDraft(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const target = args.target === "capcut" ? "capcut" : "jianying";
  const body = { target };
  if (typeof args.compositionId === "string" && args.compositionId.trim()) {
    if (!/^[a-zA-Z0-9-]+$/.test(args.compositionId.trim())) throw new Error("无效的成片版本 ID");
    body.compositionId = args.compositionId.trim();
  }
  if (typeof args.draftName === "string" && args.draftName.trim()) body.draftName = args.draftName.trim().slice(0, 80);
  if (typeof args.includeSubtitles === "boolean") body.includeSubtitles = args.includeSubtitles;
  if (typeof args.includeAudioStems === "boolean") body.includeAudioStems = args.includeAudioStems;
  if (typeof args.includeOverlays === "boolean") body.includeOverlays = args.includeOverlays;

  const res = await api(`/api/project/${encodeURIComponent(projectId)}/export-jianying`, { method: "POST", body });
  const rawUrl = res.downloadUrl || res.url || null;
  const downloadUrl = rawUrl ? (/^https?:\/\//i.test(rawUrl) ? rawUrl : `${BASE_URL}${rawUrl}`) : null;
  return ok({
    ok: res.ok !== false,
    projectId,
    target,
    ...res,
    ...(downloadUrl ? { downloadUrl } : {}),
    next:
      target === "capcut"
        ? "下载草稿包并解压到 CapCut Desktop 草稿目录即可继续二次精修（保留时间线、可编辑字幕轨与音轨）。"
        : "下载草稿包并解压到剪映专业版草稿目录即可继续二次精修（保留时间线、可编辑字幕轨与音轨）。",
  });
}

// Non-destructive custom video relay /models & endpoint-shape diagnostic (#59)
async function handleProbeVideoRelay(args) {
  const baseUrl = String(args.baseUrl || "").trim();
  if (!/^https?:\/\/.+/i.test(baseUrl)) throw new Error("baseUrl 必须是合法的 http/https 网关地址");
  const body = { baseUrl };
  if (typeof args.apiKey === "string" && args.apiKey.trim()) body.apiKey = args.apiKey.trim();
  if (typeof args.model === "string" && args.model.trim()) body.model = args.model.trim();
  if (["auto", "openai-compatible", "atlas", "fal", "volcengine", "alibaba", "comfyui"].includes(args.providerHint)) {
    body.providerHint = args.providerHint;
  }

  const res = await api("/api/settings/probe-video-relay", { method: "POST", body, timeoutMs: 30000 });
  return ok({
    ...res,
    baseUrl: res.normalizedBaseUrl,
    note: "只读查询不提交计费任务。模型可见不代表可以生成、查单或下载视频。",
  });
}

// Local metadata tool: 10 deterministic code-rendered e-commerce overlay presets + shot-manifest.json v1.0 spec
async function handleListEcommerceOverlayPresets(args) {
  const presetId = typeof args.presetId === "string" && args.presetId.trim() ? args.presetId.trim() : "";
  const presets = presetId ? ECOMMERCE_OVERLAY_PRESETS.filter((p) => p.id === presetId) : ECOMMERCE_OVERLAY_PRESETS;
  if (presetId && presets.length === 0) {
    throw new Error(`未知 overlay preset：${presetId}。可用预设：${OVERLAY_PRESET_IDS.join("、")}`);
  }
  const includeManifestSpec = args.includeManifestSpec !== false;
  return ok({
    ok: true,
    version: "0.6.1",
    count: presets.length,
    animations: OVERLAY_ANIMATIONS,
    supportsForegroundDepthMatte: true,
    presets,
    ...(includeManifestSpec ? { shotManifestSpec: SHOT_MANIFEST_V1_SPEC } : {}),
  });
}

// Offline 9:16 phone-frame review.html export
async function handleExportReviewPage(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  if (args.revisionId != null || args.baseRevisionId != null || args.captionRevisionId != null ||
      (args.scope != null && args.scope !== "composition")) {
    throw new Error("审片仅适用于成片。字幕修订请先重导新 MP4 并重新审片。");
  }
  const body = {
    platform: typeof args.platform === "string" && args.platform.trim() ? args.platform.trim() : "douyin",
    save: args.save !== false,
    includeHtml: false,
    includeQc: args.includeQc === true,
  };
  if (typeof args.compositionId === "string" && args.compositionId.trim()) {
    body.compositionId = args.compositionId.trim();
  }
  if (typeof args.videoSrc === "string" && args.videoSrc.trim()) {
    body.videoSrc = args.videoSrc.trim();
  }
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/review-html`, { method: "POST", body });
  const reviewUrl = res.reviewUrl ? `${BASE_URL}${res.reviewUrl}` : `${BASE_URL}/api/project/${encodeURIComponent(projectId)}/review-html`;
  return ok({
    ok: res.ok !== false,
    projectId,
    compositionId: res.compositionId ?? null,
    platform: res.platform ?? body.platform,
    reviewUrl,
    ...(res.packageUrl ? { packageUrl: `${BASE_URL}${res.packageUrl}` } : {}),
    portable: res.portable,
    scope: res.scope, revisionId: res.revisionId,
    deliveryId: res.deliveryId, mediaSha256: res.mediaSha256, projectRevision: res.projectRevision,
    ...(res.filePath ? { filePath: res.filePath } : {}),
    shotCount: res.shotCount ?? 0,
    badges: res.badges ?? [],
    sizeBytes: res.sizeBytes ?? 0,
    next: "下载 packageUrl 并完整解压，或保留 filePath 所在目录。打开 review.html，选择同目录 final.mp4 核对本版，再导出 JSON 到导出页的导入审片意见入口。",
  });
}

function mcpSafeZoneForPlatform(platform, width, height) {
  const key = String(platform || "douyin").trim().toLowerCase();
  const ratios = {
    douyin: { top: 0.12, bottom: 0.26, left: 0.04, right: 0.16, w: 1080, h: 1920 },
    tiktok: { top: 0.11, bottom: 0.24, left: 0.04, right: 0.16, w: 1080, h: 1920 },
    xiaohongshu: { top: 0.10, bottom: 0.20, left: 0.04, right: 0.12, w: 1080, h: 1440 },
    reels: { top: 0.10, bottom: 0.23, left: 0.04, right: 0.15, w: 1080, h: 1920 },
    shorts: { top: 0.10, bottom: 0.22, left: 0.04, right: 0.15, w: 1080, h: 1920 },
  };
  const cfg = ratios[key] || ratios.tiktok;
  const w = Number.isFinite(width) && width > 0 ? Math.round(width) : cfg.w;
  const h = Number.isFinite(height) && height > 0 ? Math.round(height) : cfg.h;
  const left = Math.round(w * cfg.left);
  const right = Math.round(w * cfg.right);
  const top = Math.round(h * cfg.top);
  const bottom = Math.round(h * cfg.bottom);
  return {
    platform: Object.prototype.hasOwnProperty.call(ratios, key) ? key : "tiktok",
    dimensions: { width: w, height: h },
    safeZone: { left, top, right, bottom, width: Math.max(0, w - left - right), height: Math.max(0, h - top - bottom) },
  };
}

// Local zero-cost forensic VIDEO.md + shot-manifest v1.0 + optional control-video extraction plan
async function handleRenderViralDna(args) {
  const title = String(args.title || "").trim();
  if (!title) throw new Error("title 不能为空");
  if (!Array.isArray(args.shots) || args.shots.length === 0) throw new Error("shots 必须是非空数组");

  const round3 = (n) => Math.round(n * 1000) / 1000;
  const validMods = new Set(["live_action", "ai_generated", "talking_avatar", "product_macro", "code_overlay", "screen_demo"]);
  let cursor = 0;
  const shots = args.shots.map((raw, idx) => {
    const startSec = Number.isFinite(raw?.startSec) && raw.startSec >= 0 ? round3(raw.startSec) : round3(cursor);
    const endSec = Number.isFinite(raw?.endSec) && raw.endSec > startSec ? round3(raw.endSec) : round3(startSec + 2.5);
    cursor = Math.max(cursor, endSec);
    return {
      shotIndex: Number.isFinite(raw?.shotIndex) && raw.shotIndex > 0 ? Math.round(raw.shotIndex) : idx + 1,
      startSec,
      endSec,
      modality: validMods.has(raw?.modality) ? raw.modality : "live_action",
      role: raw?.role || (idx === 0 ? "hook" : idx === args.shots.length - 1 ? "cta" : "demo"),
      visualSummary: String(raw?.visualSummary || `Shot ${idx + 1}`).trim(),
      voiceover: typeof raw?.voiceover === "string" && raw.voiceover.trim() ? raw.voiceover.trim() : undefined,
      onScreenText: typeof raw?.onScreenText === "string" && raw.onScreenText.trim() ? raw.onScreenText.trim() : undefined,
      cameraLighting: {
        framing: String(raw?.cameraLighting?.framing || "medium shot"),
        movement: String(raw?.cameraLighting?.movement || "static"),
        lighting: String(raw?.cameraLighting?.lighting || "natural soft key"),
      },
      reversePrompt: String(raw?.reversePrompt || raw?.visualSummary || `Shot ${idx + 1}`).trim(),
      overlayPreset: OVERLAY_PRESET_IDS.includes(raw?.overlayPreset) ? raw.overlayPreset : undefined,
      beatAligned: Boolean(raw?.beatAligned),
      transitionOut: raw?.transitionOut || "cut",
    };
  });

  const totalDurationSec = round3(shots.reduce((m, s) => Math.max(m, s.endSec), 0));
  const cutsPer10s = totalDurationSec > 0 ? Math.round((Math.max(1, shots.length - 1) / totalDurationSec) * 1000) / 100 : 0;
  const avgShotSec = Math.round((totalDurationSec / shots.length) * 100) / 100;
  const modalityBreakdown = {};
  for (const s of shots) modalityBreakdown[s.modality] = (modalityBreakdown[s.modality] || 0) + 1;

  const fps = Number.isFinite(args.fps) && args.fps > 0 && args.fps <= 240 ? Number(args.fps) : 30;
  const aspectRatio = typeof args.aspectRatio === "string" && args.aspectRatio.trim() ? args.aspectRatio.trim() : "9:16";
  const platform = typeof args.platform === "string" && args.platform.trim() ? args.platform.trim().toLowerCase() : "douyin";
  const hook = args.hook && typeof args.hook === "object" ? args.hook : {};
  const psychology = Array.isArray(hook.psychology) && hook.psychology.length > 0 ? hook.psychology : ["visual_contrast"];

  const mdLines = [
    "---",
    "schema: clipforge-viral-dna/1.0",
    `title: ${JSON.stringify(title)}`,
    `platform: ${platform}`,
    `aspect_ratio: ${aspectRatio}`,
    `fps: ${fps}`,
    `duration_s: ${totalDurationSec}`,
    `shots: ${shots.length}`,
    `cuts_per_10s: ${cutsPer10s}`,
    "---",
    "",
    `# VIDEO.md — ${title}`,
    "",
    `## 1. Hook Psychology (0–${Number(hook.hookWindowSec) || Math.min(3, shots[0].endSec)}s)`,
    `- **Triggers**: ${psychology.map((p) => `\`${p}\``).join(", ")}`,
    `- **Visual Hook**: ${hook.visualHook || shots[0].visualSummary}`,
    `- **Audio Hook**: ${hook.audioHook || shots[0].voiceover || "Rhythmic beat drop"}`,
    "",
    "## 2. Pacing & Modality Breakdown",
    `- **Tempo**: ${totalDurationSec}s · ${shots.length} shots · avg ${avgShotSec}s/shot · **${cutsPer10s} cuts / 10s**`,
    `- **Modalities**: ${Object.entries(modalityBreakdown).map(([k, v]) => `\`${k}\` ×${v}`).join(" · ")}`,
    "",
    "## 3. Forensic Shot Table",
    "| # | Time (s) | Role | Modality | Camera & Lighting | Overlay | Visual / Copy |",
    "|---|----------|------|----------|-------------------|---------|---------------|",
    ...shots.map(
      (s) =>
        `| ${s.shotIndex} | ${s.startSec.toFixed(2)}–${s.endSec.toFixed(2)} | \`${s.role}\` | \`${s.modality}\` | ${s.cameraLighting.framing} / ${s.cameraLighting.movement} / ${s.cameraLighting.lighting} | ${s.overlayPreset ? `\`${s.overlayPreset}\`` : "—"} | ${s.visualSummary.replace(/\|/g, "\\|")} |`,
    ),
    "",
    "## 4. Reverse-Engineered Shot Prompts",
    ...shots.flatMap((s) => [
      `### Shot ${String(s.shotIndex).padStart(2, "0")} (${s.startSec.toFixed(2)}s–${s.endSec.toFixed(2)}s · \`${s.modality}\`)`,
      `> ${s.reversePrompt}`,
      "",
    ]),
  ];

  let mCursor = 0;
  const manifestShots = shots.map((s, idx) => {
    const dur = round3(Math.max(0.2, s.endSec - s.startSec));
    const tIn = round3(mCursor);
    const tOut = round3(mCursor + dur);
    mCursor = tOut;
    return {
      id: `shot-${String(s.shotIndex).padStart(3, "0")}`,
      title: `[${s.role}] ${s.visualSummary}`,
      source_uri: "",
      source_in_s: s.startSec,
      source_out_s: s.endSec,
      timeline_in_s: tIn,
      timeline_out_s: tOut,
      speed: 1,
      transition_in: idx === 0 ? null : shots[idx - 1].transitionOut,
      transition_out: idx === shots.length - 1 ? null : s.transitionOut,
      prompt: s.reversePrompt,
      hook: s.role === "hook" || idx === 0 ? s.onScreenText || s.voiceover || null : null,
      score: s.beatAligned ? 90 : null,
      subtitles: s.voiceover ? [{ start_s: tIn, end_s: tOut, text: s.voiceover }] : [],
    };
  });

  const shotManifest = {
    schema_version: "1.0",
    source_tool: "clipforge",
    fps,
    aspect_ratio: aspectRatio,
    tracks: [
      { id: "v1", kind: "video", name: "Main Video" },
      ...(manifestShots.some((s) => s.subtitles.length > 0) ? [{ id: "t1-sub", kind: "subtitle", name: "Subtitles" }] : []),
    ],
    shots: manifestShots,
    title,
    metadata: { viralDnaVersion: "1.0", platform, hookPsychology: psychology, cutsPer10s, modalityBreakdown },
  };

  let controlExtractPlan = null;
  if (["seedance-2.5", "minimax-h3", "wan-vace"].includes(args.targetEngine)) {
    const src = String(args.sourceVideoUri || "<source_video.mp4>").trim();
    const eng = args.targetEngine;
    const defaultSignals = eng === "wan-vace" ? ["depth", "openpose", "canny"] : eng === "minimax-h3" ? ["openpose", "depth"] : ["depth", "openpose"];
    controlExtractPlan = {
      version: "1.0",
      targetEngine: eng,
      sourceVideoUri: src,
      fps: eng === "wan-vace" ? 16 : 24,
      signals: defaultSignals.map((t) => ({
        type: t,
        extractor: t === "depth" ? "video-depth-anything" : t === "openpose" ? "dwpose" : "ffmpeg-canny",
        outputPath: `control-streams/control_${t}.mp4`,
      })),
      identityLeakGuards: {
        stripOriginalRgb: true,
        stripBrandLogosAndWatermarks: true,
        replaceActorWithReference: true,
      },
      brandProductImageUri: args.brandProductImageUri || "<brand_product_image_uri>",
      replacementActorImageUri: args.replacementActorImageUri || "<new_brand_presenter_image_uri>",
    };
  }

  return ok({
    ok: true,
    videoMd: mdLines.join("\n"),
    pacing: { totalDurationSec, shotCount: shots.length, avgShotSec, cutsPer10s },
    modalityBreakdown,
    shotManifest,
    ...(controlExtractPlan ? { controlExtractPlan } : {}),
  });
}

// Local zero-cost BGM beat-sync cut planner
async function handleBeatSyncPlan(args) {
  const round3 = (n) => Math.round(n * 1000) / 1000;
  const toleranceSec = Number.isFinite(args.toleranceSec) ? Math.max(0.01, Math.min(2, Number(args.toleranceSec))) : 0.25;
  const minShotDurationSec = Number.isFinite(args.minShotDurationSec) ? Math.max(0.1, Math.min(10, Number(args.minShotDurationSec))) : 0.6;
  const minStrength = Number.isFinite(args.minStrength) ? Math.max(0, Math.min(1, Number(args.minStrength))) : 0.2;

  let totalDurationSec = Number.isFinite(args.totalDurationSec) && args.totalDurationSec > 0 ? round3(Number(args.totalDurationSec)) : undefined;
  let rawCuts = Array.isArray(args.cuts) ? args.cuts : [];
  let originalDurations = null;

  if (Array.isArray(args.shotDurations) && args.shotDurations.length > 1) {
    originalDurations = args.shotDurations.map((d) => round3(Math.max(0.1, Number(d) || 1)));
    let acc = 0;
    rawCuts = [];
    for (let i = 0; i < originalDurations.length - 1; i++) {
      acc = round3(acc + originalDurations[i]);
      rawCuts.push({ id: `shot-${i + 1}-to-${i + 2}`, timeSec: acc, kind: "cut" });
    }
    totalDurationSec = round3(acc + originalDurations[originalDurations.length - 1]);
  }

  if (rawCuts.length === 0) {
    throw new Error("请提供非空的 cuts 或至少 2 段的 shotDurations");
  }

  let beats = [];
  if (Array.isArray(args.beats) && args.beats.length > 0) {
    beats = args.beats
      .map((b, idx) =>
        typeof b === "number"
          ? { timeSec: round3(b), strength: 0.8, isDownbeat: idx % 4 === 0 }
          : { timeSec: round3(Number(b?.timeSec) || 0), strength: Number.isFinite(b?.strength) ? Number(b.strength) : 0.8, isDownbeat: Boolean(b?.isDownbeat) },
      )
      .filter((b) => b.timeSec >= 0 && b.strength >= minStrength)
      .sort((a, b) => a.timeSec - b.timeSec);
  } else if (Number.isFinite(args.bpm) && Number(args.bpm) >= 40) {
    const bpm = Math.max(40, Math.min(240, Number(args.bpm)));
    const interval = 60 / bpm;
    const span = totalDurationSec || Math.max(...rawCuts.map((c) => (typeof c === "number" ? c : Number(c?.timeSec) || 0))) + 4;
    for (let idx = 0, t = 0; t <= span + 1e-6 && idx < 2000; idx++, t += interval) {
      beats.push({ timeSec: round3(t), strength: idx % 4 === 0 ? 1 : 0.72, isDownbeat: idx % 4 === 0 });
    }
  } else {
    throw new Error("请提供 beats 节拍数组或 bpm（用于生成节拍网格）");
  }

  const normalized = rawCuts
    .map((c, idx) =>
      typeof c === "number"
        ? { id: `cut-${idx + 1}`, timeSec: round3(Math.max(0, c)), kind: "cut", locked: false }
        : { id: String(c?.id || `cut-${idx + 1}`), timeSec: round3(Math.max(0, Number(c?.timeSec) || 0)), kind: c?.kind || "cut", locked: Boolean(c?.locked) },
    )
    .sort((a, b) => a.timeSec - b.timeSec);

  const cutCount = normalized.filter((i) => i.kind === "cut").length;
  let prevCut = 0;
  let cutRank = 0;
  const items = normalized.map((item) => {
    const isCut = item.kind === "cut";
    if (item.locked || item.timeSec <= 0) {
      if (isCut) {
        prevCut = Math.max(prevCut, item.timeSec);
        cutRank++;
      }
      return { id: item.id, kind: item.kind, originalSec: item.timeSec, snappedSec: item.timeSec, deltaSec: 0, snapped: false, reason: item.locked ? "locked" : "boundary" };
    }
    const minAllowed = isCut ? round3(prevCut + minShotDurationSec) : 0;
    const remainingAfter = isCut ? Math.max(0, cutCount - 1 - cutRank) : 0;
    const maxAllowed = isCut && totalDurationSec ? round3(totalDurationSec - (remainingAfter + 1) * minShotDurationSec) : totalDurationSec ?? Infinity;
    const cands = beats.filter((b) => Math.abs(b.timeSec - item.timeSec) <= toleranceSec + 1e-9 && b.timeSec >= minAllowed - 1e-9 && b.timeSec <= maxAllowed + 1e-9);
    if (cands.length > 0) {
      cands.sort((a, b) => (Math.abs(a.timeSec - item.timeSec) - a.strength * 0.04 - (isCut && a.isDownbeat ? 0.025 : 0)) - (Math.abs(b.timeSec - item.timeSec) - b.strength * 0.04 - (isCut && b.isDownbeat ? 0.025 : 0)));
      const best = cands[0];
      if (isCut) {
        prevCut = best.timeSec;
        cutRank++;
      }
      return { id: item.id, kind: item.kind, originalSec: item.timeSec, snappedSec: best.timeSec, deltaSec: round3(best.timeSec - item.timeSec), snapped: true, beatTimeSec: best.timeSec, beatStrength: best.strength, reason: "snapped" };
    }
    let fallback = item.timeSec;
    let reason = "no_beat_in_window";
    if (isCut && fallback < minAllowed) {
      fallback = maxAllowed >= minAllowed ? minAllowed : Math.max(prevCut + 0.05, fallback);
      reason = "clamped_min_duration";
    }
    if (isCut) {
      prevCut = round3(fallback);
      cutRank++;
    }
    return { id: item.id, kind: item.kind, originalSec: item.timeSec, snappedSec: round3(fallback), deltaSec: round3(fallback - item.timeSec), snapped: false, reason };
  });

  let snappedDurations = null;
  if (originalDurations && totalDurationSec) {
    snappedDurations = [];
    let prev = 0;
    for (const it of items) {
      snappedDurations.push(round3(it.snappedSec - prev));
      prev = it.snappedSec;
    }
    snappedDurations.push(round3(totalDurationSec - prev));
  }

  return ok({
    ok: true,
    toleranceSec,
    minShotDurationSec,
    snappedCount: items.filter((i) => i.snapped).length,
    totalCount: items.length,
    items,
    ...(snappedDurations ? { originalDurations, snappedDurations } : {}),
  });
}

// Local multimodal VLM visual critic prompt builder & optional response parser ($0 reposition vs bounded repair)
async function handleVisualCriticPrompt(args) {
  const { platform, dimensions, safeZone } = mcpSafeZoneForPlatform(args.platform, Number(args.width), Number(args.height));
  const originalUri = String(args.originalProductPhotoUri || "<original_product_photo>").trim();
  const sheetUri = String(args.renderedContactSheetUri || "<rendered_contact_sheet>").trim();
  const isZh = args.locale === "zh";

  const systemPrompt = isZh
    ? "你是 ClipForge 成片视觉质检官。对比 Image 1（商品原图）与 Image 2（成片接触表），仅使用 5 种缺陷码输出 JSON：overlay_covers_face, overlay_covers_product, safe_zone_breach, product_label_morph, caption_clipped。"
    : "You are ClipForge's Post-Compose VLM Frame Critic. Compare Image 1 (originalProductPhoto) vs Image 2 (renderedContactSheet) and emit strict JSON using only these 5 defect codes: overlay_covers_face, overlay_covers_product, safe_zone_breach, product_label_morph, caption_clipped.";

  const userPrompt = [
    `Target platform: ${platform} (${dimensions.width}x${dimensions.height})`,
    `Safe interior box: x=[${safeZone.left}..${safeZone.left + safeZone.width}], y=[${safeZone.top}..${safeZone.top + safeZone.height}] (clear top ${safeZone.top}px, bottom ${safeZone.bottom}px, right ${safeZone.right}px).`,
    args.productName ? `Product: ${args.productName}` : "",
    Array.isArray(args.frameTimes) && args.frameTimes.length > 0 ? `Frames: ${args.frameTimes.map((t, i) => `[${i}]=${Number(t).toFixed(2)}s`).join(", ")}` : "",
    "Emit JSON { overallScore, summary, defects: [{ code, severity, frameIndex?, timeSec?, shotId?, overlayId?, region?, summary }] }.",
  ].filter(Boolean).join("\n");

  let parsedAudit = null;
  if (args.vlmResponse !== undefined) {
    let obj = null;
    if (args.vlmResponse && typeof args.vlmResponse === "object") {
      obj = args.vlmResponse;
    } else if (typeof args.vlmResponse === "string") {
      const fenced = args.vlmResponse.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const candidate = fenced ? fenced[1].trim() : args.vlmResponse.trim();
      try { obj = JSON.parse(candidate); } catch { obj = null; }
    }
    const validCodes = new Set(["overlay_covers_face", "overlay_covers_product", "safe_zone_breach", "product_label_morph", "caption_clipped"]);
    const defects = Array.isArray(obj?.defects) ? obj.defects.filter((d) => d && validCodes.has(d.code)) : [];
    const autoRepositionPatches = [];
    const repairRecommendations = [];
    for (const d of defects) {
      if (d.code === "product_label_morph") {
        const t = Number.isFinite(d.timeSec) ? Number(d.timeSec) : 1.0;
        const dur = Number.isFinite(args.durationSec) && args.durationSec > 0 ? Number(args.durationSec) : 10;
        const start = Math.max(0, Math.round((t - 0.75) * 1000) / 1000);
        const end = Math.min(dur, Math.round((t + 0.75) * 1000) / 1000);
        repairRecommendations.push({
          defectCode: "product_label_morph",
          shotId: Number.isInteger(d.shotId) && d.shotId > 0 ? d.shotId : 1,
          requestedScope: d.region ? "region" : "temporal",
          window: { start, end },
          repairPlanEndpoint: `/api/project/${args.projectId || "<projectId>"}/repair`,
          reason: d.summary || "Product label/packaging drift requires bounded generative repair.",
        });
      } else {
        autoRepositionPatches.push({
          costUsd: 0,
          target: d.code === "caption_clipped" ? "caption" : "overlay",
          ...(d.overlayId ? { overlayId: d.overlayId } : {}),
          defectCode: d.code,
          offsetX: d.code === "safe_zone_breach" ? -Math.round(dimensions.width * 0.08) : 0,
          offsetY: d.code === "overlay_covers_face" ? Math.round(dimensions.height * 0.22) : -Math.round(dimensions.height * 0.14),
          recommendedAnchor: d.code === "overlay_covers_product" ? "top-left" : "bottom-left",
          reason: d.summary || `Zero-cost layout nudge for ${d.code}`,
        });
      }
    }
    parsedAudit = {
      verdict: defects.some((d) => d.severity === "critical" || d.code === "product_label_morph") ? "fail" : defects.length > 0 ? "warn" : "pass",
      defectsCount: defects.length,
      autoRepositionPatches,
      repairRecommendations,
    };
  }

  return ok({
    ok: true,
    platform,
    dimensions,
    safeZone,
    images: [
      { role: "original_product_photo", uri: originalUri },
      { role: "rendered_contact_sheet", uri: sheetUri },
    ],
    systemPrompt,
    userPrompt,
    ...(parsedAudit ? { parsedAudit } : {}),
  });
}

// Export project script & assets as unified cross-repo shot-manifest.json v1.0
async function handleExportShotManifest(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const query = new URLSearchParams();
  if (typeof args.scriptId === "string" && args.scriptId.trim()) query.set("scriptId", args.scriptId.trim());
  if (Number.isFinite(args.fps) && Number(args.fps) > 0) query.set("fps", String(Number(args.fps)));
  if (ASPECT_RATIOS.includes(args.aspectRatio)) query.set("aspectRatio", args.aspectRatio);
  const qs = query.toString();
  const manifest = await api(`/api/project/${encodeURIComponent(projectId)}/shot-manifest${qs ? `?${qs}` : ""}`);
  return ok({
    ok: true,
    projectId,
    shotsCount: Array.isArray(manifest?.shots) ? manifest.shots.length : 0,
    manifest,
    warnings: manifest.warnings ?? [],
    next: "可将 manifest 保存为 shot-manifest.json。请先检查素材关联与导出提示，再交给其他编辑器。",
  });
}

// Import unified cross-repo shot-manifest.json v1.0 into project scripts & assets
async function handleImportShotManifest(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  if (!args.manifest) throw new Error("manifest 不能为空");
  const body = {
    manifest: args.manifest,
    ...(typeof args.title === "string" && args.title.trim() ? { title: args.title.trim() } : {}),
  };
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/shot-manifest`, { method: "POST", body });
  return ok({
    ok: res.success !== false,
    projectId,
    ...res,
    next: `已将 shot-manifest v${res.schemaVersion || "1.0"} 导入为脚本 ${res.scriptId}（${res.shotsCount ?? 0} 镜）；接下来可用 clipforge_compose 出片或用 clipforge_compile_variant_matrix 生成 A/B 变体矩阵。`,
  });
}

// Deterministic Video QC Gate (pure FFmpeg/ffprobe, zero paid API)
async function handleRunVideoQc(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {
    ...(typeof args.compositionId === "string" && args.compositionId.trim() ? { compositionId: args.compositionId.trim() } : {}),
    ...(typeof args.platform === "string" && args.platform.trim() ? { platform: args.platform.trim() } : {}),
    ...(args.checkPlatforms !== undefined ? { checkPlatforms: args.checkPlatforms } : {}),
    ...(typeof args.captionBottomMarginRatio === "number" ? { captionBottomMarginRatio: args.captionBottomMarginRatio } : {}),
    ...(typeof args.hasProductCard === "boolean" ? { hasProductCard: args.hasProductCard } : {}),
    ...(typeof args.requireAudio === "boolean" ? { requireAudio: args.requireAudio } : {}),
    ...(typeof args.applyFix === "string" && args.applyFix.trim() ? { applyFix: args.applyFix.trim() } : {}),
    ...(typeof args.trimEndSec === "number" ? { trimEndSec: args.trimEndSec } : {}),
  };
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/video-qc`, { method: "POST", body });
  const verdict = res?.scorecard?.verdict || "UNKNOWN";
  const score = res?.scorecard?.score ?? 0;
  return ok({
    ok: verdict !== "FAIL",
    projectId,
    compositionId: res.compositionId,
    ...(res.appliedFix ? { appliedFix: res.appliedFix, fixedUrl: absUrl(res.fixedUrl), fixedFileName: res.fixedFileName } : {}),
    scorecard: res.scorecard,
    next:
      verdict === "PASS"
        ? `确定性出片质检通过（${score}/100），可以安全进入多平台或 NLE 导出。`
        : `确定性出片质检结果 ${verdict}（${score}/100），请检查 scorecard.issues 的精确时间戳并按 remediations 修复（可传 applyFix='trim_tail_freeze' 或 'normalize_loudness' 一键本地修复）。`,
  });
}

// Standard NLE Export (OTIO 0.18 / FCPXML 1.10 / Premiere xmeml v4 + portable relink package)
async function handleExportNlePackage(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {
    ...(typeof args.compositionId === "string" && args.compositionId.trim() ? { compositionId: args.compositionId.trim() } : {}),
    ...(typeof args.format === "string" && args.format.trim() ? { format: args.format.trim() } : { format: "all" }),
    ...(Number.isFinite(args.fps) && Number(args.fps) > 0 ? { fps: Number(args.fps) } : {}),
    ...(typeof args.platform === "string" && args.platform.trim() ? { platform: args.platform.trim() } : {}),
    portable: args.portable !== false,
    ...(args.includeMedia === true ? { includeMedia: true } : {}),
    ...(typeof args.outputDir === "string" && args.outputDir.trim() ? { outputDir: args.outputDir.trim() } : {}),
  };
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/export-nle`, { method: "POST", body });
  return ok({
    ok: res.success !== false,
    projectId,
    packageId: res.packageId,
    portable: res.portable,
    mediaIncluded: res.mediaIncluded,
    formats: res.formats,
    summary: res.summary,
    downloadZipUrl: res.downloadZipUrl ? absUrl(res.downloadZipUrl) : undefined,
    verifyCommand: res.verifyCommand,
    files: res.files,
    next: res.portable
      ? "便携 NLE 工程包已生成（零本机路径、零帧漂移）。解压后可运行 relink-verify.mjs 或 clipforge_relink_verify 离线校验完整性，再直接导入 DaVinci Resolve / Final Cut Pro / Premiere Pro。"
      : "NLE 工程文件已生成，可直接导入支持 OTIO / FCPXML 1.10 / Premiere xmeml v4 的非编软件。",
  });
}

// Agentic Non-Destructive Timeline Patch (CutBridge v0.9.0 compatible)
async function handleApplyTimelinePatch(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");
  const body = {
    ...(typeof args.compositionId === "string" && args.compositionId.trim() ? { compositionId: args.compositionId.trim() } : {}),
    ...(Array.isArray(args.ops) ? { ops: args.ops } : {}),
    ...(args.patch && typeof args.patch === "object" ? { patch: args.patch } : {}),
    ...(args.undo === true ? { undo: true } : {}),
    ...(typeof args.patchId === "string" && args.patchId.trim() ? { patchId: args.patchId.trim() } : {}),
    ...(Number.isInteger(args.baseRevision) ? { baseRevision: args.baseRevision } : {}),
    ...(args.dryRun === true ? { dryRun: true } : {}),
    ...(args.includeOtio === true ? { includeOtio: true } : {}),
    ...(Number.isFinite(args.fps) && Number(args.fps) > 0 ? { fps: Number(args.fps) } : {}),
    actor: "mcp",
  };
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/timeline-patch`, { method: "POST", body });
  return ok({
    ok: res.ok !== false,
    schema: res.schema,
    projectId,
    dryRun: res.dryRun,
    undo: res.undo,
    revision: res.revision,
    patchId: res.patchId,
    beforeHash: res.beforeHash,
    afterHash: res.afterHash,
    summary: res.summary,
    inversePatch: res.inversePatch,
    ...(res.otio ? { otio: res.otio } : {}),
    next: res.undo
      ? `已无损撤销时间线补丁，当前 rev ${res.revision}。`
      : res.dryRun
        ? "时间线补丁预演通过（未落盘）；确认后去掉 dryRun=true 即可正式应用，或保留 inversePatch 随时撤销。"
        : `时间线补丁已应用（rev ${res.revision}），已生成可无损还原的 inversePatch；随时可传 undo=true 撤销。`,
  });
}

// Shot-Level C2PA / Commercial Provenance Compliance Audit Bundle
async function handleExportProvenance(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");

  if (args.verifyBundle && typeof args.verifyBundle === "object") {
    const res = await api(`/api/project/${encodeURIComponent(projectId)}/provenance`, {
      method: "POST",
      body: {
        action: "verify",
        bundle: args.verifyBundle,
        strictCommercial: args.strictCommercial === true,
      },
    });
    return ok({
      ok: res.ok !== false,
      projectId,
      verification: res.verification,
    });
  }

  if (args.persist === true) {
    const res = await api(`/api/project/${encodeURIComponent(projectId)}/provenance`, {
      method: "POST",
      body: {
        ...(typeof args.compositionId === "string" && args.compositionId.trim() ? { compositionId: args.compositionId.trim() } : {}),
        strictCommercial: args.strictCommercial === true,
        persist: true,
      },
    });
    return ok({
      ok: res.ok !== false,
      projectId,
      bundle: res.bundle,
      verification: res.verification,
      downloadUrl: res.downloadUrl ? absUrl(res.downloadUrl) : undefined,
      persistedFileUrl: res.persistedFileUrl ? absUrl(res.persistedFileUrl) : undefined,
    });
  }

  const query = new URLSearchParams();
  if (typeof args.compositionId === "string" && args.compositionId.trim()) query.set("compositionId", args.compositionId.trim());
  if (args.strictCommercial === true) query.set("strictCommercial", "1");
  const qs = query.toString();
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/provenance${qs ? `?${qs}` : ""}`);
  return ok({
    ok: res.ok !== false,
    projectId,
    bundle: res.bundle,
    verification: res.verification,
    downloadUrl: res.downloadUrl ? absUrl(res.downloadUrl) : undefined,
    next: `已导出 clipforge.provenance.v1 血统合规审计包（整体风险：${res.bundle?.riskLevel ?? "unknown"}），附带 SHA-256 封印与抖音/TikTok/YouTube AI 披露建议。`,
  });
}

// One-Click CutStudio Production Bundle Export (cutstudio.project.v1.json, read-only & zero host paths)
async function handleExportCutstudioBundle(args) {
  const projectId = String(args.projectId || "").trim();
  if (!projectId) throw new Error("projectId 不能为空");

  const hasPostOverrides =
    Boolean(args.timelinePatch && typeof args.timelinePatch === "object") ||
    (Array.isArray(args.ops) && args.ops.length > 0) ||
    Boolean(args.videoQc && typeof args.videoQc === "object") ||
    Boolean(args.provenance && typeof args.provenance === "object") ||
    args.runVideoQc === true;

  let res;
  if (hasPostOverrides) {
    res = await api(`/api/project/${encodeURIComponent(projectId)}/export-cutstudio`, {
      method: "POST",
      body: {
        ...(typeof args.compositionId === "string" && args.compositionId.trim() ? { compositionId: args.compositionId.trim() } : {}),
        ...(Number.isFinite(args.fps) && Number(args.fps) > 0 ? { fps: Number(args.fps) } : {}),
        includePatches: args.includePatches !== false,
        runVideoQc: args.runVideoQc === true,
        ...(typeof args.platform === "string" && args.platform.trim() ? { platform: args.platform.trim() } : {}),
        ...(args.timelinePatch && typeof args.timelinePatch === "object" ? { timelinePatch: args.timelinePatch } : {}),
        ...(Array.isArray(args.ops) && args.ops.length > 0 ? { ops: args.ops } : {}),
        ...(args.videoQc && typeof args.videoQc === "object" ? { videoQc: args.videoQc } : {}),
        ...(args.provenance && typeof args.provenance === "object" ? { provenance: args.provenance } : {}),
        persist: false,
      },
    });
  } else {
    const query = new URLSearchParams();
    if (typeof args.compositionId === "string" && args.compositionId.trim()) query.set("compositionId", args.compositionId.trim());
    if (Number.isFinite(args.fps) && Number(args.fps) > 0) query.set("fps", String(Number(args.fps)));
    if (args.includePatches === false) query.set("includePatches", "0");
    const qs = query.toString();
    res = await api(`/api/project/${encodeURIComponent(projectId)}/export-cutstudio${qs ? `?${qs}` : ""}`);
  }

  return ok({
    ok: res.ok !== false,
    schema: res.schema || "cutstudio.project.v1",
    projectId,
    fileName: res.fileName,
    portableVerified: res.portableVerified === true,
    downloadUrl: res.downloadUrl ? absUrl(res.downloadUrl) : undefined,
    summary: res.summary,
    project: res.project,
    next: `已导出零本机路径的 CutStudio 工程包 ${res.fileName || "cutstudio.project.v1.json"}（${res.summary?.clipsCount ?? 0} 镜 · C2PA 2.1 血统 ${res.summary?.provenanceCount ?? 0} 条 · QC ${res.summary?.qcFindingsCount ?? 0} 项），可直接运行 \`cutstudio run ./${res.fileName || "cutstudio.project.v1.json"}\` 或在 CutStudio 浏览器总台继续导演剪辑与 NLE 导出。`,
  });
}

const HANDLERS = {
  clipforge_create_video: handleCreateVideo,
  clipforge_ingest_product: handleIngestProduct,
  clipforge_product_script: handleProductScript,
  clipforge_generate_script: handleGenerateScript,
  clipforge_search_stock: handleSearchStock,
  clipforge_list_projects: handleListProjects,
  clipforge_compose: handleCompose,
  clipforge_update_shots: handleUpdateShots,
  clipforge_list_voices: handleListVoices,
  clipforge_get_video: handleGetVideo,
  clipforge_trends: handleTrends,
  clipforge_import_script: handleImportScript,
  clipforge_dub: handleDub,
  clipforge_cover: handleCover,
  clipforge_shop_qr: handleShopQr,
  clipforge_end_card: handleEndCard,
  clipforge_export_platform: handleExportPlatform,
  clipforge_qc: handleQc,
  clipforge_master: handleMaster,
  clipforge_gate: handleGate,
  clipforge_credits: handleCredits,
  clipforge_native_feel: handleNativeFeel,
  clipforge_preview_gif: handlePreviewGif,
  clipforge_contact_sheet: handleContactSheet,
  clipforge_export_subtitle: handleExportSubtitle,
  clipforge_revise_subtitles: handleReviseSubtitles,
  clipforge_relink_verify: async args => {
    const result = await verifyRelink(args);
    return { ...ok(result), isError: !result.ok };
  },
  clipforge_transcript_inspect: handleTranscriptInspect,
  clipforge_find_clips: handleFindClips,
  clipforge_transcript_edit: handleTranscriptEdit,
  clipforge_timeline_export: handleTimelineExport,
  clipforge_carousel: handleCarousel,
  clipforge_compile_variant_matrix: handleCompileVariantMatrix,
  clipforge_export_jianying_draft: handleExportJianyingDraft,
  clipforge_probe_video_relay: handleProbeVideoRelay,
  clipforge_list_ecommerce_overlay_presets: handleListEcommerceOverlayPresets,
  clipforge_export_shot_manifest: handleExportShotManifest,
  clipforge_import_shot_manifest: handleImportShotManifest,
  clipforge_export_review_page: handleExportReviewPage,
  clipforge_render_viral_dna: handleRenderViralDna,
  clipforge_beat_sync_plan: handleBeatSyncPlan,
  clipforge_visual_critic_prompt: handleVisualCriticPrompt,
  clipforge_run_video_qc: handleRunVideoQc,
  clipforge_export_nle_package: handleExportNlePackage,
  clipforge_apply_timeline_patch: handleApplyTimelinePatch,
  clipforge_export_provenance: handleExportProvenance,
  clipforge_export_cutstudio_bundle: handleExportCutstudioBundle,
};

// Unprefixed aliases for the v0.12.0+ tools so callers referencing either short or clipforge_-prefixed names work seamlessly
const TOOL_ALIASES = {
  relink_verify: "clipforge_relink_verify",
  compile_variant_matrix: "clipforge_compile_variant_matrix",
  export_jianying_draft: "clipforge_export_jianying_draft",
  probe_video_relay: "clipforge_probe_video_relay",
  list_ecommerce_overlay_presets: "clipforge_list_ecommerce_overlay_presets",
  export_shot_manifest: "clipforge_export_shot_manifest",
  import_shot_manifest: "clipforge_import_shot_manifest",
  export_review_page: "clipforge_export_review_page",
  render_viral_dna: "clipforge_render_viral_dna",
  beat_sync_plan: "clipforge_beat_sync_plan",
  visual_critic_prompt: "clipforge_visual_critic_prompt",
  run_video_qc: "clipforge_run_video_qc",
  export_nle_package: "clipforge_export_nle_package",
  apply_timeline_patch: "clipforge_apply_timeline_patch",
  export_provenance: "clipforge_export_provenance",
  export_cutstudio_bundle: "clipforge_export_cutstudio_bundle",
};

// Standard MCP ToolAnnotations for all 47 tools (Claude / Codex official directory compliance)
const TOOL_ANNOTATIONS = {
  clipforge_create_video: {
    title: "Create Video End-to-End",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  clipforge_ingest_product: {
    title: "Ingest Product Page URL",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  clipforge_product_script: {
    title: "Generate Commerce Script from URL",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  clipforge_generate_script: {
    title: "Generate Topic Narration Script",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  clipforge_search_stock: {
    title: "Search Free Stock Media",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  clipforge_list_projects: {
    title: "List ClipForge Projects",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_compose: {
    title: "Compose Video with TTS & Captions",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  clipforge_update_shots: {
    title: "Update Script Shot Lines",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_list_voices: {
    title: "List Free TTS Voices",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_get_video: {
    title: "Get Composed Video Status",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_trends: {
    title: "Fetch Daily Trending Topics",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  clipforge_import_script: {
    title: "Import Written Narration Script",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  clipforge_dub: {
    title: "Translate & Dub Script",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  clipforge_cover: {
    title: "Generate Video Cover Thumbnail",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_shop_qr: {
    title: "Generate Shop QR Code PNG",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_end_card: {
    title: "Burn QR End-Card onto Video",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_export_platform: {
    title: "Export Platform-Spec Video",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_qc: {
    title: "Run Automated Video QC",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_master: {
    title: "Analyze or Master Audio & Continuity",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  clipforge_gate: {
    title: "Run Pre-Publish Release Gate",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_credits: {
    title: "Export Asset Credits & Licenses",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_native_feel: {
    title: "Apply Handheld Native-Feel Look",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_preview_gif: {
    title: "Render Looping Preview GIF",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_contact_sheet: {
    title: "Render Video Contact Sheet",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_export_subtitle: {
    title: "Export Project Subtitles (SRT/VTT)",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_revise_subtitles: {
    title: "Revise Captions & Price Overlays",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  clipforge_relink_verify: {
    title: "Verify Offline Relink Package",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_find_clips: {
    title: "Find Short Clips from Transcript",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_transcript_inspect: {
    title: "Inspect Media Transcript & Plan",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_transcript_edit: {
    title: "Preview or Apply Transcript Edit",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_timeline_export: {
    title: "Export Transcript Timeline (OTIO/EDL/CSV)",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_carousel: {
    title: "Render Image-Card Carousel",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_compile_variant_matrix: {
    title: "Compile A/B Variant Matrix",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  clipforge_export_jianying_draft: {
    title: "Export Jianying / CapCut Draft",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_probe_video_relay: {
    title: "Probe Custom Video Relay Gateway",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  clipforge_list_ecommerce_overlay_presets: {
    title: "List E-Commerce Overlay Presets",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_export_review_page: {
    title: "Export Offline Review Page Bundle",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_render_viral_dna: {
    title: "Render Viral DNA & Control Plan",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_beat_sync_plan: {
    title: "Plan BGM Beat-Sync Cuts",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_visual_critic_prompt: {
    title: "Build or Parse VLM Visual Critic",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_export_shot_manifest: {
    title: "Export Cross-Repo Shot Manifest",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_import_shot_manifest: {
    title: "Import Cross-Repo Shot Manifest",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  clipforge_run_video_qc: {
    title: "Run Deterministic Video QC Gate",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  clipforge_export_nle_package: {
    title: "Export Standard NLE Package",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_apply_timeline_patch: {
    title: "Apply or Undo Timeline Patch",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  clipforge_export_provenance: {
    title: "Export or Verify C2PA Provenance",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  clipforge_export_cutstudio_bundle: {
    title: "Export CutStudio Project Bundle",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
};

const ANNOTATED_TOOLS = TOOLS.map((tool) => {
  const annotations = TOOL_ANNOTATIONS[tool.name];
  if (!annotations) {
    throw new Error(`Missing MCP annotations for tool: ${tool.name}`);
  }
  return { ...tool, annotations };
});

// ---- Start MCP server ----
const server = new Server(
  { name: "clipforge", version: "0.6.2" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: ANNOTATED_TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const resolvedName = TOOL_ALIASES[req.params.name] || req.params.name;
  const handler = HANDLERS[resolvedName];
  if (!handler) {
    // Name the valid tools so the calling model can self-correct instead of retrying blind
    return {
      content: [{ type: "text", text: `未知工具：${req.params.name}。可用工具：${Object.keys(HANDLERS).join("、")}` }],
      isError: true,
    };
  }
  try {
    return await handler(req.params.arguments ?? {});
  } catch (e) {
    return { content: [{ type: "text", text: `调用失败：${e?.message || e}` }], isError: true };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
// startup log goes to stderr (stdout is reserved for the MCP protocol)
console.error(`ClipForge MCP server 已启动 · 目标实例 ${BASE_URL}`);
