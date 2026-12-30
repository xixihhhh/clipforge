#!/usr/bin/env node
/**
 * ClipForge CLI — generate a video from a topic in one command: auto-write script, match footage, add voiceover, and compose.
 *
 * Thin wrapper around the ClipForge HTTP API (same orchestration as mcp/clipforge-mcp.mjs: DB / FFmpeg / free TTS / free stock),
 * zero third-party deps, pure Node. Requires a running instance (pnpm dev / pnpm start). Stock + voiceover need no API key; only script generation needs an LLM key.
 *
 * Usage:
 *   node bin/clipforge.mjs create --topic "在家手冲咖啡" [--duration 25] [--style knowledge]
 *        [--footage auto|image|video] [--voice <id>] [--aspect 9:16|16:9|1:1]
 *        [--quality fast|standard|hd] [--bgm] [--bgm-mood upbeat] [--bgm-volume 5-40] [--audio-stems] [--karaoke] [--caption standard|bold|minimal|karaoke]
 *        [--cta "👇 点击下方下单"] [--json]
 *   node bin/clipforge.mjs compose --project <id> [same compose options]   compose an existing project with script + assets
 *   node bin/clipforge.mjs list                     list projects
 *   node bin/clipforge.mjs voices                   list free voices
 *   node bin/clipforge.mjs get --project <id>       fetch the latest composed video URL
 *   node bin/clipforge.mjs --help | --version
 *
 * Environment variables (same as MCP):
 *   CLIPFORGE_BASE_URL (default http://localhost:3000)
 *   CLIPFORGE_LLM_BASE_URL / CLIPFORGE_LLM_API_KEY / CLIPFORGE_LLM_MODEL (required for create, OpenAI-compatible)
 *   CLIPFORGE_PEXELS_KEY / CLIPFORGE_PIXABAY_KEY (optional, for supplemental paid high-quality video sources)
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync, rmSync, writeFileSync } from "fs";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { verifyRelink } from "../mcp/relink-verify.mjs";

const BASE_URL = (process.env.CLIPFORGE_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const LLM = {
  baseUrl: process.env.CLIPFORGE_LLM_BASE_URL || "",
  apiKey: process.env.CLIPFORGE_LLM_API_KEY || "",
  model: process.env.CLIPFORGE_LLM_MODEL || "",
};
const STOCK_KEYS = {};
if (process.env.CLIPFORGE_PIXABAY_KEY) STOCK_KEYS.pixabay = process.env.CLIPFORGE_PIXABAY_KEY;
if (process.env.CLIPFORGE_PEXELS_KEY) STOCK_KEYS.pexels = process.env.CLIPFORGE_PEXELS_KEY;

const NARRATION_STYLES = ["knowledge", "story", "lifestyle", "inspiration", "travel"];
const FOOTAGE_KINDS = ["auto", "image", "video"];
const ASPECT_RATIOS = ["9:16", "16:9", "1:1"];
const QUALITY_PRESETS = ["fast", "standard", "hd"];
const BGM_MOODS = ["upbeat", "chill", "energetic", "emotional"];
const CAPTION_PRESETS = ["standard", "bold", "minimal", "karaoke"]; // caption style presets (mirrors src/lib/caption-presets.ts)

function parseBgmVolume(value) {
  const raw = Number(value);
  if (!Number.isFinite(raw)) return null;
  const normalized = raw > 1 ? raw / 100 : raw;
  return normalized >= 0.05 && normalized <= 0.4 ? Math.round(normalized * 100) / 100 : null;
}

/** Read own package version (parent of bin/ is the repo root) */
function readVersion() {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));
    return pkg.version || "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/**
 * Minimal argv parser (zero deps): first non-flag token becomes the subcommand; --key value reads a value, --flag sets true.
 * Exported for unit testing (see __tests__).
 */
export function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith("--")) {
      const eqBody = tok.slice(2);
      const eq = eqBody.indexOf("=");
      if (eq !== -1) {
        out.flags[eqBody.slice(0, eq)] = eqBody.slice(eq + 1); // --key=value syntax
        continue;
      }
      const key = eqBody;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        out.flags[key] = true; // boolean flag
      } else {
        out.flags[key] = next;
        i++;
      }
    } else {
      out._.push(tok);
    }
  }
  return out;
}

/** Build a compose request body from flags (equivalent to MCP composeBody, CLI-style input) */
export function composeBodyFromFlags(flags) {
  const body = { freeTts: { enabled: true } };
  if (typeof flags.voice === "string") body.freeTts.voice = flags.voice;
  if (ASPECT_RATIOS.includes(flags.aspect)) body.aspectRatio = flags.aspect;
  if (QUALITY_PRESETS.includes(flags.quality)) body.renderPreset = flags.quality;
  if (flags.bgm === true) body.freeBgm = true;
  if (BGM_MOODS.includes(flags["bgm-mood"])) body.bgmMood = flags["bgm-mood"];
  const bgmVolume = parseBgmVolume(flags["bgm-volume"]);
  if (bgmVolume !== null) body.bgmVolume = bgmVolume;
  if (flags["audio-stems"] === true) body.exportAudioStems = true;
  if (flags["bgm-duck"] === true) body.bgmDuck = true;
  if (flags.karaoke === true) body.karaoke = true;
  if (CAPTION_PRESETS.includes(flags.caption)) body.captionPreset = flags.caption;
  if (flags["product-card"] === true) body.productCard = true;
  // AIGC visible badge is ON by default (2026-07 platform labeling rules); --no-ai-badge opts out.
  // --ai-disclosure is kept as an accepted no-op for backward compatibility (it used to opt in).
  if (flags["no-ai-badge"] === true) body.aigcBadge = false;
  if (typeof flags.cta === "string" && flags.cta.trim()) body.ctaText = flags.cta.trim();
  return body;
}

/** Pick a default free voice based on topic language (same logic as MCP defaultVoiceForTopic); null = use server-side Chinese default */
export function defaultVoiceForTopic(topic) {
  const t = String(topic || "");
  if (/[぀-ヿ]/.test(t)) return "ja-JP-NanamiNeural";
  if (/[가-힯]/.test(t)) return "ko-KR-SunHiNeural";
  if (/[一-鿿]/.test(t)) return null;
  return "en-US-AriaNeural";
}

/** Call the ClipForge HTTP API; throws with the backend error message on non-2xx responses */
async function api(path, { method = "GET", body, timeoutMs = 600000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res, text;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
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
  if (!res.ok) throw new Error(data?.error || data?.raw || `HTTP ${res.status}`);
  return data;
}

/**
 * Poll the compose result until done/failed.
 * Pass the compositionId returned by POST to poll that exact run — polling "latest" is racy when
 * concurrent composes (retries, A/B variants) exist. No-id fallback kept for older servers whose
 * GET does not support ?compositionId=. Client deadline (660s) intentionally exceeds the server-side
 * render timeout (600s, composer COMPOSE_TIMEOUT_MS) so slow-but-successful renders aren't misreported.
 */
async function pollCompose(projectId, { compositionId, timeoutMs = 660000, intervalMs = 2500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const query = compositionId ? `?compositionId=${encodeURIComponent(compositionId)}` : "";
  for (;;) {
    const { composition } = await api(`/api/project/${projectId}/compose${query}`);
    const status = composition?.status;
    if (status === "done") return composition;
    if (status === "failed") throw new Error("合成失败（FFmpeg/TTS 出错），请检查素材与脚本");
    if (Date.now() > deadline) throw new Error("合成超时，可稍后用 `get --project` 再查");
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

const absVideoUrl = (c) => (c?.url ? `${BASE_URL}${c.url}` : null);
/** Progress goes to stderr (stdout is reserved for the final result, so scripts can pipe the videoUrl) */
const step = (m) => process.stderr.write(`· ${m}\n`);

function requireLlm() {
  if (!LLM.baseUrl || !LLM.apiKey || !LLM.model) {
    throw new Error(
      "create 需要 LLM。请设置环境变量 CLIPFORGE_LLM_BASE_URL、CLIPFORGE_LLM_API_KEY、CLIPFORGE_LLM_MODEL（OpenAI 兼容，如 Atlas Cloud / DeepSeek / OpenRouter）。",
    );
  }
}

/**
 * Judge pass — the same quality bar the web hands-off chains run: five narrow judges
 * (pacing / spoken voice / freshness / structure / visuals) tear the lines apart and
 * their length-preserving rewrites are applied in place BEFORE footage/voice work.
 * Best-effort: any failure returns 0 and the chain continues with the original lines.
 * Returns the number of rewritten lines.
 */
async function judgePass(projectId, scriptId) {
  if (!scriptId) return 0;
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
    if (shotTexts.size === 0) return 0;
    await api(`/api/project/${projectId}/scripts`, {
      method: "PATCH",
      body: { scriptId, shotTexts: Array.from(shotTexts.values()) },
    });
    return shotTexts.size;
  } catch {
    return 0;
  }
}

async function cmdCreate(flags) {
  requireLlm();
  const topic = String(flags.topic || "").trim();
  if (topic.length < 2) throw new Error("--topic 太短，请给一句完整主题，如 --topic \"在家手冲咖啡\"");
  const narrationStyle = NARRATION_STYLES.includes(flags.style) ? flags.style : "knowledge";
  const targetDuration = Number.isFinite(Number(flags.duration)) && flags.duration ? Number(flags.duration) : 25;
  const mediaType = FOOTAGE_KINDS.includes(flags.footage) ? flags.footage : "auto";

  step(`写脚本：「${topic}」（${narrationStyle} · ${targetDuration}s）`);
  const scriptRes = await api("/api/topic/script", {
    method: "POST",
    body: { topic, narrationStyle, targetDuration, llmConfig: LLM },
  });
  const projectId = scriptRes.projectId;
  const shots = scriptRes?.scripts?.[0]?.shots ?? [];
  step(`脚本完成：${shots.length} 个分镜 · 项目 ${projectId}`);

  // judge pass: weak lines get rewritten before any footage/voice work (best-effort, never fatal)
  const judged = await judgePass(projectId, scriptRes?.scripts?.[0]?.id);
  if (judged) step(`判官团过词：重写 ${judged} 句`);

  step(`配画面（${mediaType}，免费素材库）…`);
  const fill = await api(`/api/project/${projectId}/stock-fill`, {
    method: "POST",
    body: { source: "all", mediaType, apiKeys: STOCK_KEYS, ...(LLM.baseUrl && LLM.model ? { llmConfig: LLM } : {}) },
  });
  if (!fill.filled) {
    throw new Error(
      `免费素材库没给「${topic}」配到画面，无法合成。换个更常见/具体的主题，或设置 CLIPFORGE_PEXELS_KEY 后重试。`,
    );
  }
  step(`画面就绪：${fill.filled}/${fill.total}${fill.sameSourceHits ? ` · 同源连贯 ${fill.sameSourceHits} 镜` : ""}`);

  const body = composeBodyFromFlags(flags);
  if (!body.freeTts.voice) {
    const v = defaultVoiceForTopic(topic);
    if (v) body.freeTts.voice = v;
  }
  const usedVoice = body.freeTts.voice || "zh-CN-XiaoxiaoNeural";
  step(`合成中（Edge TTS 配音 · 音色 ${usedVoice}）…`);
  // POST returns the compositionId of this run — poll that exact one, not "latest"
  const { compositionId } = await api(`/api/project/${projectId}/compose`, { method: "POST", body });
  const composition = await pollCompose(projectId, { compositionId });

  return {
    ok: true,
    projectId,
    topic,
    voice: usedVoice,
    aspectRatio: ASPECT_RATIOS.includes(flags.aspect) ? flags.aspect : "9:16",
    shots: shots.length,
    footageFilled: `${fill.filled}/${fill.total}`,
    videoUrl: absVideoUrl(composition),
    status: composition.status,
  };
}

// Product link → commerce script (→ optional full render). Chains ingest + /api/llm/script so a
// single command turns a shop URL into a ready带货脚本; add --compose to render all the way to a video.
async function cmdProduct(flags) {
  requireLlm();
  const url = String(flags.url || "").trim();
  if (!/^https?:\/\/.+/i.test(url)) throw new Error('--url 必须是合法的 http/https 商品链接，如 --url "https://item.example.com/123"');

  step(`抓取商品信息：${url}`);
  const ingest = await api("/api/ingest/product", { method: "POST", body: { url, createProject: true } });
  const projectId = ingest.projectId;
  if (!projectId) throw new Error("未能从该链接建项目（可能被反爬或缺少标准商品标签），请换一个链接。");
  const productName = ingest.product?.title?.trim();
  if (!productName) throw new Error("未能解析出商品标题，无法生成带货脚本，请换一个带标准 OG/JSON-LD 标签的链接。");
  step(`商品：${productName}${ingest.product?.priceText ? ` · ${ingest.product.priceText}` : ""} · 图 ${ingest.productImages?.length ?? 0} 张`);

  const styleType = ["pain_point", "scene", "comparison", "story", "drama", "reversal", "interview", "unboxing", "product_pov", "talking_head", "auto"].includes(flags.style) ? flags.style : "auto";
  const targetDuration = Number.isFinite(Number(flags.duration)) && flags.duration ? Number(flags.duration) : 30;
  step(`写带货脚本（${styleType} · ${targetDuration}s）…`);
  const scriptRes = await api("/api/llm/script", {
    method: "POST",
    body: {
      projectId,
      productName,
      productDescription: ingest.product?.description ?? "",
      productImages: ingest.productImages ?? [],
      ...(flags.category ? { category: String(flags.category) } : {}),
      styleType,
      targetDuration,
      llmConfig: LLM,
    },
  });
  const scripts = Array.isArray(scriptRes?.scripts) ? scriptRes.scripts : [];
  step(`脚本完成：${scripts.length} 套方案 · 项目 ${projectId}`);

  // Without --compose, stop at scripts (mirrors clipforge_product_script MCP tool)
  if (!flags.compose) {
    step(`下一步：clipforge compose --project ${projectId}（配画面+配音+合成出片）`);
    return { ok: true, projectId, product: ingest.product ?? null, scripts: scripts.length };
  }

  // --compose: go all the way to a rendered video (product-image + free stock fill)
  // judge pass on the selected (first) variant — the compose below reads the same one
  const judged = await judgePass(projectId, scripts[0]?.id);
  if (judged) step(`判官团过词：重写 ${judged} 句`);

  const mediaType = FOOTAGE_KINDS.includes(flags.footage) ? flags.footage : "auto";
  step(`配画面（${mediaType}，商品图 + 免费素材库）…`);
  const fill = await api(`/api/project/${projectId}/stock-fill`, {
    method: "POST",
    body: { source: "all", mediaType, apiKeys: STOCK_KEYS, ...(LLM.baseUrl && LLM.model ? { llmConfig: LLM } : {}) },
  });
  step(`画面就绪：${fill.filled ?? 0}/${fill.total ?? 0}${fill.sameSourceHits ? ` · 同源连贯 ${fill.sameSourceHits} 镜` : ""}`);

  const body = composeBodyFromFlags(flags);
  const usedVoice = body.freeTts.voice || "zh-CN-XiaoxiaoNeural";
  step(`合成中（Edge TTS 配音 · 音色 ${usedVoice}）…`);
  const { compositionId } = await api(`/api/project/${projectId}/compose`, { method: "POST", body });
  const composition = await pollCompose(projectId, { compositionId });
  return {
    ok: true,
    projectId,
    product: ingest.product ?? null,
    scripts: scripts.length,
    voice: usedVoice,
    footageFilled: `${fill.filled ?? 0}/${fill.total ?? 0}`,
    videoUrl: absVideoUrl(composition),
    status: composition.status,
  };
}

async function cmdCompose(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = composeBodyFromFlags(flags);
  if (flags["brand-style"] !== undefined) {
    if (typeof flags["brand-style"] !== "string") throw new Error("请提供品牌样式 JSON 文件");
    body.brandStyle = JSON.parse(readFileSync(flags["brand-style"], "utf8").replace(/^\uFEFF/, ""));
  }
  if (flags["no-fill"] !== true) {
    step("自动配缺失画面…");
    await api(`/api/project/${projectId}/stock-fill`, {
      method: "POST",
      body: { source: "all", mediaType: FOOTAGE_KINDS.includes(flags.footage) ? flags.footage : "auto", apiKeys: STOCK_KEYS, ...(LLM.baseUrl && LLM.model ? { llmConfig: LLM } : {}) },
    }).catch(() => {});
  }
  if (!body.freeTts.voice) {
    const proj = await api(`/api/project/${projectId}`).catch(() => null);
    const v = proj?.topic ? defaultVoiceForTopic(String(proj.topic)) : null;
    if (v) body.freeTts.voice = v;
  }
  step("合成中…");
  // POST returns the compositionId of this run — poll that exact one, not "latest"
  const { compositionId } = await api(`/api/project/${projectId}/compose`, { method: "POST", body });
  const composition = await pollCompose(projectId, { compositionId });
  return { ok: true, projectId, voice: body.freeTts.voice || "zh-CN-XiaoxiaoNeural", videoUrl: absVideoUrl(composition), status: composition.status };
}

async function cmdList() {
  const rows = await api("/api/project");
  const projects = (Array.isArray(rows) ? rows : []).map((p) => ({ id: p.id, name: p.name, contentType: p.contentType, status: p.status }));
  return { ok: true, count: projects.length, projects };
}

async function cmdVoices() {
  const res = await api("/api/tts/free");
  return { ok: true, default: res.default, voices: res.voices ?? [] };
}

// Cover/thumbnail: render a cover image from the latest composed video with a bold title overlay
async function cmdCover(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const title = String(flags.title || "").trim();
  if (!title) throw new Error('--title 不能为空（如 --title "手冲咖啡 三步搞定"）');
  const body = { title };
  if (["center", "lower", "upper"].includes(flags.position)) body.position = flags.position;
  if (flags.frame && Number.isFinite(Number(flags.frame))) body.frameAt = Number(flags.frame);
  const res = await api(`/api/project/${projectId}/cover`, { method: "POST", body });
  step(`封面已生成：${res.cover}`);
  return { ok: true, projectId, cover: res.cover };
}

// Shop QR: generate a scannable "scan to buy" QR for the project's shop link (UTM-tagged)
async function cmdQr(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {};
  if (typeof flags.url === "string" && flags.url.trim()) body.url = flags.url.trim();
  if (typeof flags.platform === "string" && flags.platform.trim()) body.platform = flags.platform.trim();
  if (flags.size && Number.isFinite(Number(flags.size))) body.size = Number(flags.size);
  const res = await api(`/api/project/${projectId}/shop-qr`, { method: "POST", body });
  step(`商品二维码已生成：${res.qr}`);
  if (res.shopLink) step(`追踪链接：${res.shopLink}`);
  if (res.warning?.zh) step(`⚠️ ${res.warning.zh}`);
  return { ok: true, projectId, qr: res.qr, shopLink: res.shopLink };
}

// End-card: burn a "scan to buy" QR onto the last few seconds of the composed video
async function cmdEndcard(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {};
  if (typeof flags.url === "string" && flags.url.trim()) body.url = flags.url.trim();
  if (typeof flags.platform === "string" && flags.platform.trim()) body.platform = flags.platform.trim();
  // --force overrides the douyin off-site-diversion refusal (in-video QR risks shop-window closure there)
  if (flags.force === true) body.force = true;
  if (flags.seconds && Number.isFinite(Number(flags.seconds))) body.seconds = Number(flags.seconds);
  if (typeof flags.cta === "string" && flags.cta.trim()) body.ctaText = flags.cta.trim();
  const res = await api(`/api/project/${projectId}/end-card`, { method: "POST", body });
  step(`片尾扫码购买成片已生成：${res.video}`);
  if (res.warning?.zh) step(`⚠️ ${res.warning.zh}`);
  return { ok: true, projectId, video: res.video, shopLink: res.shopLink };
}

// Native feel: hand-shot look post-process (handheld micro-jitter + grain + de-polish color)
async function cmdNative(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {};
  if (flags.strength === "medium" || flags.strength === "subtle") body.strength = flags.strength;
  if (flags.seed && Number.isFinite(Number(flags.seed))) body.seed = Number(flags.seed);
  if (flags["no-grain"]) body.grain = false;
  if (flags.vignette) body.vignette = true;
  const res = await api(`/api/project/${projectId}/native-feel`, { method: "POST", body });
  step(`原生感成片已生成（${res.strength}）：${res.video}`);
  return { ok: true, projectId, video: res.video, strength: res.strength };
}

// Credits: export the asset license manifest (per-shot provenance + commercial-risk flags + attribution lines)
async function cmdCredits(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const lang = flags.lang === "en" ? "en" : "zh";
  if (flags.format === "md") {
    const res = await api(`/api/project/${projectId}/credits?format=md&lang=${lang}`);
    // markdown comes back as text (api() wraps non-JSON as { raw }) — print it verbatim for piping to a file
    process.stdout.write(typeof res.raw === "string" ? res.raw : JSON.stringify(res, null, 2));
    return { ok: true, projectId };
  }
  const m = await api(`/api/project/${projectId}/credits`);
  step(`素材 ${m.summary.total} 项：需署名 ${m.summary.needsAttribution}，需人工复核 ${m.summary.needsReview}`);
  step(m.summary.commercialSafe ? "✓ 未发现商用限制素材" : "⚠ 有素材需人工复核，投流前请确认或替换");
  for (const i of [...(m.items || []), ...(m.bgm ? [m.bgm] : [])]) {
    if (i.attributionLine) step(`署名: ${i.attributionLine}`);
    if (i.risk === "review") step(`复核: ${i.shotId >= 0 ? `分镜${i.shotId + 1}` : "BGM"} · ${i.license || "许可未知"}`);
  }
  return { ok: true, projectId, summary: m.summary, items: m.items, bgm: m.bgm };
}

// Release gate: one aggregated pre-publish verdict (script readiness + video QC + asset licenses).
// Exit code 2 when the gate blocks (fail, or warn under --strict) so shell scripts and agents can gate on it.
async function cmdGate(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {};
  if (typeof flags.composition === "string" && flags.composition.trim()) body.compositionId = flags.composition.trim();
  const res = await api(`/api/project/${projectId}/gate`, { method: "POST", body });
  const icon = { pass: "✓", warn: "⚠", fail: "✗" };
  for (const item of res.report?.items || []) {
    step(`${icon[item.status] || "·"} ${item.message?.zh || item.id}`);
    for (const p of item.problems || []) step(`    · ${p.zh || p.en || ""}`);
  }
  const status = res.report?.status;
  step(res.report?.verdict?.zh || (status === "pass" ? "发布门禁通过" : "发布门禁未通过"));
  const blocked = status === "fail" || (flags.strict === true && status !== "pass");
  if (blocked && flags.strict === true && status === "warn") step("（--strict 模式：警告项也视为拦截）");
  return { ok: !blocked, projectId, status, report: res.report, exitCode: blocked ? 2 : 0 };
}

// Platform export: re-encode the latest composed video to a platform's specs with the
// anti-recompression bitrate cap, and print the measured-vs-line report
async function cmdExport(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const platform = String(flags.platform || "").trim();
  if (!platform) throw new Error("--platform 不能为空（douyin|kuaishou|xiaohongshu|shipinhao|tiktok|reels|shorts）");
  const body = { platform };
  if (flags.composition !== undefined) {
    if (typeof flags.composition !== "string" || !/^[a-zA-Z0-9-]+$/.test(flags.composition.trim())) throw new Error("无效的成片版本 ID");
    body.compositionId = flags.composition.trim();
  }
  if (flags.framing !== undefined || flags['position-x'] !== undefined || flags['position-y'] !== undefined) {
    body.framing = { mode: flags.framing || "blur" };
    for (const [flag, key] of [["position-x", "positionX"], ["position-y", "positionY"]]) {
      if (flags[flag] !== undefined) {
        const value = typeof flags[flag] === "boolean" ? NaN : Number(flags[flag]);
        if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`--${flag} 需要 0 到 1 之间的数字`);
        body.framing[key] = value;
      }
    }
  }
  if (flags.preview === true) {
    body.preview = true;
    body.previewTime = flags.time === undefined ? 0 : Number(flags.time);
    if (typeof flags.time === "boolean" || !Number.isFinite(body.previewTime) || body.previewTime < 0) throw new Error("--time 需要非负秒数");
  }
  const res = await api(`/api/project/${projectId}/export-platform`, { method: "POST", body });
  if (body.preview) return { ok: true, projectId, ...res };
  step(`${res.platformName} 导出完成（${res.size}）：${res.url}`);
  if (res.report) step(`${res.report.withinCap ? "✓" : "⚠"} ${res.report.message?.zh || ""}`);
  return { ok: true, projectId, compositionId: res.compositionId ?? null, platform, framing: res.framing, url: res.url, size: res.size, report: res.report };
}

// QC: run the automated quality check over the latest composed video (black frames / silence / loudness / streams)
async function cmdQc(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {};
  if (typeof flags.composition === "string" && flags.composition.trim()) body.compositionId = flags.composition.trim();
  const res = await api(`/api/project/${projectId}/qc`, { method: "POST", body });
  const icon = { ok: "✓", warn: "⚠", fail: "✗" };
  for (const c of res.checks || []) step(`${icon[c.level] || "·"} ${c.message?.zh || c.id}`);
  step(res.status === "ok" ? "质检通过" : res.status === "warn" ? "质检有警告，建议人工复核" : "质检不通过，请勿直接发布");
  return { ok: res.status !== "fail", projectId, status: res.status, checks: res.checks };
}

// Local master: analyze shot-boundary continuity and loudness by default; only
// create a new non-destructive composition when --apply names an explicit operation.
async function cmdMaster(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const apply = flags.apply === true;
  const normalizeAudio = flags["normalize-audio"] === true;
  const deflicker = flags.deflicker === true;
  if (!apply && (normalizeAudio || deflicker)) {
    throw new Error("--normalize-audio / --deflicker 需要同时添加 --apply；不加处理项时默认只分析");
  }
  if (apply && !normalizeAudio && !deflicker) {
    throw new Error("--apply 需要至少选择 --normalize-audio 或 --deflicker");
  }
  const body = { action: apply ? "render" : "analyze" };
  if (typeof flags.composition === "string" && flags.composition.trim()) body.compositionId = flags.composition.trim();
  if (apply) {
    body.normalizeAudio = normalizeAudio;
    body.deflicker = deflicker;
    if (typeof flags.label === "string" && flags.label.trim()) body.label = flags.label.trim();
  }
  const res = await api(`/api/project/${projectId}/mastering`, { method: "POST", body });
  const analysis = res.analysis || {};
  const summary = analysis.summary || {};
  const loudness = analysis.loudness;
  step(`连续性分析：${summary.total || 0} 个切点，${(summary.review || 0) + (summary.strong || 0)} 个建议复核`);
  if (loudness) step(`整片响度：${Number(loudness.inputI).toFixed(1)} LUFS，真峰值 ${Number(loudness.inputTp).toFixed(1)} dBTP`);
  if (analysis.recommendations?.normalizeAudio) step("建议：可启用两遍响度母版（--apply --normalize-audio）");
  for (const item of (analysis.boundaries || []).filter((entry) => entry.level !== "ok")) {
    step(`⚠ ${Number(item.at).toFixed(2)}s · 连续性 ${item.score}/100 · 亮度差 ${item.lumaDelta}% · 色度差 ${item.chromaDelta}%`);
  }
  if (!apply) return { ok: true, projectId, compositionId: res.compositionId, analysis };
  step(`母版版本已提交：${res.compositionId}`);
  if (flags["no-wait"] === true) {
    return { ok: true, projectId, compositionId: res.compositionId, status: res.status, analysis, options: res.options };
  }
  const composition = await pollCompose(projectId, { compositionId: res.compositionId });
  return {
    ok: true,
    projectId,
    compositionId: composition.id,
    status: composition.status,
    videoUrl: absVideoUrl(composition),
    analysis,
    options: res.options,
  };
}

// GIF preview: turn a slice of the latest composed video into a shareable looping GIF
async function cmdPreview(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {};
  if (flags.start && Number.isFinite(Number(flags.start))) body.startSec = Number(flags.start);
  if (flags.duration && Number.isFinite(Number(flags.duration))) body.durationSec = Number(flags.duration);
  if (flags.width && Number.isFinite(Number(flags.width))) body.width = Number(flags.width);
  const res = await api(`/api/project/${projectId}/preview-gif`, { method: "POST", body });
  step(`预览 GIF 已生成：${res.gif}`);
  return { ok: true, projectId, gif: res.gif };
}

// Contact sheet: one PNG overview of the latest composed video for eyeball QC.
// Smart mode (default) samples real scene cuts and marks splice points; --proxy adds a
// short-side-720 review clip with burned-in timecode for frame-accurate human feedback.
async function cmdSheet(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {};
  if (flags.frames && Number.isFinite(Number(flags.frames))) body.frames = Number(flags.frames);
  if (flags["thumb-width"] && Number.isFinite(Number(flags["thumb-width"]))) body.thumbWidth = Number(flags["thumb-width"]);
  if (flags.mode === "even" || flags.mode === "smart") body.mode = flags.mode;
  if (flags.proxy === true) body.proxy = true;
  const res = await api(`/api/project/${projectId}/contact-sheet`, { method: "POST", body });
  const cutNote = res.mode === "smart" ? `，检测到 ${(res.cuts || []).length} 个拼接点` : "";
  step(`成片速览已生成：${res.sheet}（${res.layout.frames} 帧胶片条${res.layout.waveHeight ? " + 波形" : ""}${cutNote}）`);
  if (res.proxy) step(`审片小样（720p+时间码）：${res.proxy}`);
  return { ok: true, projectId, ...res };
}

// Carousel: render image cards (title + key lines) from the script for image-first platforms (Xiaohongshu)
async function cmdCarousel(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {};
  if (flags.width && Number.isFinite(Number(flags.width))) body.width = Number(flags.width);
  if (flags.height && Number.isFinite(Number(flags.height))) body.height = Number(flags.height);
  if (typeof flags.theme === "string") body.theme = flags.theme;
  const res = await api(`/api/project/${projectId}/carousel`, { method: "POST", body });
  step(`图文卡片已生成 ${res.count} 张：`);
  (res.cards || []).forEach((c, i) => process.stderr.write(`  ${i}. ${c}\n`));
  return { ok: true, projectId, count: res.count, cards: res.cards };
}

// Trending topics: suggest what topic to produce next (then use create --topic).
// Default = domestic boards (Douyin hot search / Toutiao fallback, matching the web landing page);
// pass --geo for Google Trends daily searches of a region instead.
async function cmdTrends(flags) {
  const geo = typeof flags.geo === "string" ? flags.geo : "";
  const res = await api(geo ? `/api/trends?geo=${encodeURIComponent(geo)}` : "/api/trends?source=cn");
  const topics = res.topics || [];
  step(`${res.geo || res.source || "cn"} 热搜选题 ${topics.length} 条：`);
  topics.forEach((t, i) => process.stderr.write(`  ${i + 1}. ${t.title}${t.traffic ? ` (${t.traffic})` : ""}\n`));
  return { ok: true, source: res.source, geo: res.geo, count: topics.length, topics };
}

async function cmdGet(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const { composition } = await api(`/api/project/${projectId}/compose`);
  if (!composition) return { ok: true, projectId, status: "none", videoUrl: null, timelineUrl: null };
  return {
    ok: true,
    projectId,
    status: composition.status,
    videoUrl: absVideoUrl(composition),
    timelineUrl: composition.timelineUrl ? `${BASE_URL}${composition.timelineUrl}` : null,
  };
}

async function cmdClips(flags) {
  const projectId = String(flags.project || "").trim();
  const mediaId = String(flags.media || "").trim();
  if (!projectId || !mediaId) throw new Error("--project 和 --media 不能为空");
  const params = new URLSearchParams({ query: String(flags.query ?? ""), targetSeconds: String(flags.seconds ?? 30), limit: String(flags.limit ?? 6) });
  return api(`/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}/clips?${params}`);
}

async function cmdTranscriptInspect(flags) {
  const projectId = String(flags.project || "").trim();
  const mediaId = String(flags.media || "").trim();
  if (!projectId || !mediaId) throw new Error("--project 和 --media 不能为空");
  const offset = Number.isInteger(Number(flags.offset)) ? Math.max(0, Number(flags.offset)) : 0;
  const limit = Number.isInteger(Number(flags.limit)) ? Math.min(2000, Math.max(1, Number(flags.limit))) : 500;
  return api(`/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}/edit?offset=${offset}&limit=${limit}`);
}

async function cmdTranscriptEdit(flags) {
  const projectId = String(flags.project || "").trim();
  const mediaId = String(flags.media || "").trim();
  if (!projectId || !mediaId) throw new Error("--project 和 --media 不能为空");
  if (!flags.plan) throw new Error("用 --plan <edit-plan.json> 提供网页导出的剪辑计划");
  let envelope;
  try {
    envelope = JSON.parse(readFileSync(String(flags.plan), "utf8"));
  } catch (error) {
    throw new Error(`剪辑计划 JSON 无法读取：${error?.message || error}`);
  }
  const plan = envelope?.plan && typeof envelope.plan === "object" ? envelope.plan : envelope;
  const revisionValue = flags.revision ?? envelope?.baseRevision;
  const baseRevision = Number(revisionValue);
  if (!Number.isInteger(baseRevision) || baseRevision < 0) throw new Error("--revision 必须是 transcript 返回的 latestRevision，或写在计划 JSON 的 baseRevision");
  const apply = flags.apply === true;
  const operationId = String(flags.operation || envelope?.operationId || "").trim();
  if (apply && !operationId) throw new Error("--apply 必须搭配 --operation <稳定ID>，或使用网页导出的 operationId；重试时复用同一个值");
  const result = await api(`/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}/edit`, {
    method: "POST",
    body: {
      action: apply ? "apply" : "preview",
      operationId: operationId || undefined,
      actor: "cli",
      baseRevision,
      plan,
    },
  });
  step(apply ? "剪辑版本已提交；可用 transcript 命令查询 latestEdit.status" : "dry-run 完成：未写库、未渲染；确认 diff 后再加 --apply");
  return { ok: true, projectId, mediaId, ...result };
}

async function cmdTimelineExport(flags) {
  const projectId = String(flags.project || "").trim();
  const mediaId = String(flags.media || "").trim();
  if (!projectId || !mediaId) throw new Error("--project 和 --media 不能为空");
  if (!flags.plan) throw new Error("用 --plan <edit-plan.json> 提供网页导出的剪辑计划");
  const format = ["otio", "edl", "csv"].includes(flags.format) ? flags.format : "otio";
  let envelope;
  try {
    envelope = JSON.parse(readFileSync(String(flags.plan), "utf8"));
  } catch (error) {
    throw new Error(`剪辑计划 JSON 无法读取：${error?.message || error}`);
  }
  const plan = envelope?.plan && typeof envelope.plan === "object" ? envelope.plan : envelope;
  const revision = Number(flags.revision ?? envelope?.baseRevision);
  const result = await api(`/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}/timeline`, {
    method: "POST",
    body: { format, plan, inline: true, ...(Number.isInteger(revision) && revision > 0 ? { revision } : {}) },
  });
  const outputPath = String(flags.out || result.fileName || `clipforge-draft.${format}`);
  writeFileSync(outputPath, result.content, "utf8");
  step(`专业时间线已导出：${outputPath}（${result.clips} 段 · ${result.frameRate}fps）`);
  return { ok: true, projectId, mediaId, format, outputPath, clips: result.clips, duration: result.duration, frameRate: result.frameRate };
}

// Import your own script: split a pre-written script into shots and save as the current script, then use compose to render (combine with local assets for a fully self-sufficient pipeline)
async function cmdImport(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  let script = typeof flags.text === "string" ? flags.text : "";
  if (!script && flags.file) script = readFileSync(String(flags.file), "utf8");
  if (!script.trim()) throw new Error('用 --file <路径> 或 --text "你的脚本文案" 提供稿子');
  const res = await api(`/api/project/${projectId}/import-script`, {
    method: "POST",
    body: { script, title: typeof flags.title === "string" ? flags.title : undefined },
  });
  step(`已导入 ${res.shots} 个分镜（约 ${res.totalDuration}s）。下一步：clipforge compose --project ${projectId}`);
  return { ok: true, projectId, ...res };
}

// Dubbing / localization: translate the current script into the target language and save as a dubbed version; compose with the recommended voice to produce a localized voiceover (for international distribution)
async function cmdDub(flags) {
  requireLlm();
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const lang = String(flags.lang || "").trim();
  if (!lang) throw new Error('--lang 不能为空（如 --lang en）');
  const res = await api(`/api/project/${projectId}/dub`, { method: "POST", body: { targetLang: lang, llmConfig: LLM } });
  step(`已生成 ${lang} 译制脚本（${res.shots} 镜）。下一步：clipforge compose --project ${projectId} --voice ${res.recommendedVoice || "<目标语种音色>"}`);
  return { ok: true, projectId, ...res };
}

// Unified cross-repo shot-manifest.json v1.0 export / import (HotClip ↔ Dramake ↔ ClipForge)
async function cmdShotManifest(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");

  if (flags.import) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(String(flags.import), "utf8"));
    } catch (error) {
      throw new Error(`shot-manifest JSON 无法读取：${error?.message || error}`);
    }
    const res = await api(`/api/project/${encodeURIComponent(projectId)}/shot-manifest`, {
      method: "POST",
      body: {
        manifest,
        ...(typeof flags.title === "string" && flags.title.trim() ? { title: flags.title.trim() } : {}),
      },
    });
    step(`已导入 shot-manifest v${res.schemaVersion}（${res.shotsCount} 镜 · 来源 ${res.sourceTool} · scriptId=${res.scriptId}）`);
    return { ok: true, projectId, ...res };
  }

  const query = new URLSearchParams();
  if (typeof flags.script === "string" && flags.script.trim()) query.set("scriptId", flags.script.trim());
  if (Number.isFinite(Number(flags.fps)) && Number(flags.fps) > 0) query.set("fps", String(Number(flags.fps)));
  if (ASPECT_RATIOS.includes(flags.aspect)) query.set("aspectRatio", flags.aspect);
  const qs = query.toString();
  const manifest = await api(`/api/project/${encodeURIComponent(projectId)}/shot-manifest${qs ? `?${qs}` : ""}`);
  if (typeof flags.out === "string" && flags.out.trim()) {
    const outPath = flags.out.trim();
    writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    step(`shot-manifest.json v1.0 已导出：${outPath}（${manifest.shots?.length ?? 0} 镜 · ${manifest.fps}fps）`);
    return { ok: true, projectId, outputPath: outPath, shotsCount: manifest.shots?.length ?? 0, manifest };
  }
  step(`shot-manifest.json v1.0 已导出（${manifest.shots?.length ?? 0} 镜 · ${manifest.fps}fps）`);
  return { ok: true, projectId, shotsCount: manifest.shots?.length ?? 0, manifest };
}

async function cmdReviseSubtitles(flags) {
  const { project, composition, edits, out } = flags;
  if (![project, composition].every(id => typeof id === "string" && /^[a-zA-Z0-9-]{1,128}$/.test(id)) ||
      typeof edits !== "string") throw new Error("请提供 --project、--composition 和 --edits JSON 文件");
  const changes = JSON.parse(readFileSync(edits, "utf8"));
  const dryRun = flags["dry-run"] === true;
  const portable = flags.portable === true;
  if (flags["include-media"] && !portable) throw new Error("附带授权素材需同时指定 --portable");
  if (!dryRun && out !== undefined && (typeof out !== "string" || !/\.zip$/i.test(out) || existsSync(out))) {
    throw new Error("请用 --out 指定一个新的 .zip 文件");
  }
  const result = await api("/api/project/" + project + "/subtitle", { method: "POST", body: {
    compositionId: composition, edits: Array.isArray(changes) ? changes : changes.edits, dryRun, portable,
    baseRevisionId: flags["base-revision"], sourceKey: flags["source-key"], includeMedia: flags["include-media"] === true,
    audioReview: flags["audio-review"], audioReviewKey: flags["audio-review-key"],
  } });
  if (!result.revisionDiff?.spokenAudioRisk || (portable && !result.revisionDiff.portable)) {
    throw new Error("当前实例不支持音轨检查，请更新 ClipForge。");
  }
  if (!dryRun && (portable || out)) {
    if (!result.downloadUrl?.startsWith("/api/project/" + project + "/subtitle?")) throw new Error("修改包下载地址无效");
    const target = out || "captions-" + result.revisionId + ".zip";
    const response = await fetch(BASE_URL + result.downloadUrl, { redirect: "error" });
    if (!response.ok || !response.body || response.headers.get("content-type") !== "application/zip") {
      throw new Error("下载失败，请核对素材和字幕版本");
    }
    const stream = createWriteStream(target, { flags: "wx" });
    let created = false;
    stream.once("open", () => { created = true; });
    try { await pipeline(response.body, stream); }
    catch (err) { if (created) rmSync(target, { force: true }); throw err; }
    result.outputPath = target;
  }
  return result;
}

async function cmdRelinkVerify(flags) {
  if (Object.keys(flags).some(name => !["package", "media-dir", "json"].includes(name))) {
    throw new Error("请指定 --package 解压目录，可选 --media-dir 素材目录");
  }
  return verifyRelink({ packageDir: flags.package ?? ".", mediaDir: flags["media-dir"] });
}

// Offline 9:16 phone-frame review.html exporter with toggleable platform safe-zone overlays & revision patch synthesizer
async function cmdReview(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  if (Object.keys(flags).some(key => /^(?:caption-?|base-?)?revision(?:-?id)?$/i.test(key)) ||
      (flags.scope != null && flags.scope !== "composition")) {
    throw new Error("审片仅适用于成片。字幕修订请先重导新 MP4 并重新审片。");
  }
  const outPath = typeof flags.out === "string" && flags.out.trim() ? flags.out.trim() : "";
  const body = {
    platform: typeof flags.platform === "string" && flags.platform.trim() ? flags.platform.trim() : "douyin",
    save: !outPath,
    includeHtml: Boolean(outPath),
    includeQc: flags.qc === true,
  };
  if (typeof flags.composition === "string" && flags.composition.trim()) body.compositionId = flags.composition.trim();
  if (typeof flags["video-src"] === "string" && flags["video-src"].trim()) body.videoSrc = flags["video-src"].trim();

  if (outPath && /\.zip$/i.test(outPath)) {
    const query = new URLSearchParams({ format: "zip", platform: body.platform });
    if (body.compositionId) query.set("compositionId", body.compositionId);
    if (body.includeQc) query.set("qc", "1");
    const packageUrl = `${BASE_URL}/api/project/${encodeURIComponent(projectId)}/review-html?${query}`;
    const response = await fetch(packageUrl, { redirect: "error" });
    if (!response.ok || !response.body || response.headers.get("content-type") !== "application/zip") {
      throw new Error("无法下载审片包，请检查成片和 ClipForge 版本");
    }
    await pipeline(response.body, createWriteStream(outPath, { flags: "wx" }));
    step(`审片包已保存到 ${outPath}，完整解压后打开 review.html`);
    return { ok: true, projectId, outputPath: outPath, packageUrl };
  }
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/review-html`, { method: "POST", body });
  const reviewUrl = res.reviewUrl ? `${BASE_URL}${res.reviewUrl}` : `${BASE_URL}/api/project/${encodeURIComponent(projectId)}/review-html`;
  if (outPath && typeof res.html === "string") {
    // Preserve the original --out review.html workflow and bring the adjacent media along.
    if (res.portable) {
      const video = join(dirname(outPath), "final.mp4");
      const meta = join(dirname(outPath), "review-meta.json");
      if (!/\.html?$/i.test(outPath) || !res.mediaUrl?.startsWith("/api/output/") || !res.reviewMeta) {
        throw new Error("请使用 --out review.zip 或 --out review.html");
      }
      if (existsSync(meta) && JSON.parse(readFileSync(meta, "utf8")).deliveryId !== res.deliveryId) {
        throw new Error("此目录已有其他版本的审片包，请换一个目录");
      }
      const existing = existsSync(video);
      if (!existing) {
        const media = await fetch(BASE_URL + res.mediaUrl, { redirect: "error" });
        if (!media.ok || !media.body) throw new Error("无法下载成片，请重新导出");
        await pipeline(media.body, createWriteStream(video, { flags: "wx" }));
      }
      const hash = createHash("sha256");
      for await (const bytes of createReadStream(video)) hash.update(bytes);
      if (hash.digest("hex") !== res.mediaSha256) {
        if (!existing) rmSync(video);
        throw new Error("成片与本版不符，请换一个空目录重新导出");
      }
      if (!existsSync(meta)) writeFileSync(meta, JSON.stringify(res.reviewMeta, null, 2), { flag: "wx" });
    }
    writeFileSync(outPath, res.html, "utf8");
    step(`离线手机框审片页已导出：${outPath}（${res.shotCount ?? 0} 镜 · 安全区默认 ${res.platform || body.platform}）`);
    return {
      ok: true,
      projectId,
      compositionId: res.compositionId ?? null,
      platform: res.platform ?? body.platform,
      outputPath: outPath,
      reviewUrl,
      shotCount: res.shotCount ?? 0,
      sizeBytes: res.sizeBytes ?? 0,
    };
  }
  step(`审片页已就绪：${reviewUrl}${res.filePath ? `（本地副本：${res.filePath}）` : ""}`);
  return {
    ok: true,
    projectId,
    compositionId: res.compositionId ?? null,
    platform: res.platform ?? body.platform,
    reviewUrl,
    ...(res.filePath ? { filePath: res.filePath } : {}),
    shotCount: res.shotCount ?? 0,
    sizeBytes: res.sizeBytes ?? 0,
  };
}

/** Deterministic Video QC Gate: black frames, tail freeze, dead silence, clipping, platform safe-zone collisions */
async function cmdVideoQc(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const body = {
    ...(typeof flags.composition === "string" && flags.composition.trim() ? { compositionId: flags.composition.trim() } : {}),
    ...(typeof flags.platform === "string" && flags.platform.trim() ? { platform: flags.platform.trim() } : {}),
    ...(typeof flags["check-platforms"] === "string" && flags["check-platforms"].trim()
      ? {
          checkPlatforms:
            flags["check-platforms"].trim() === "all"
              ? "all"
              : flags["check-platforms"].split(",").map((s) => s.trim()).filter(Boolean),
        }
      : {}),
    ...(typeof flags["apply-fix"] === "string" && flags["apply-fix"].trim() ? { applyFix: flags["apply-fix"].trim() } : {}),
    ...(flags["trim-end"] !== undefined && Number.isFinite(Number(flags["trim-end"])) ? { trimEndSec: Number(flags["trim-end"]) } : {}),
  };
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/video-qc`, { method: "POST", body });
  const card = res.scorecard;
  step(`确定性出片质检：${card.verdict} (${card.score}/100) · 发现 ${card.issues.length} 项问题`);
  return {
    ok: card.verdict !== "FAIL",
    exitCode: card.verdict === "FAIL" ? 2 : 0,
    ...res,
  };
}

/** Export standard NLE project package (.otio / .fcpxml 1.10 / Premiere xmeml v4) with optional --portable relink ZIP */
async function cmdExportNle(flags) {
  const projectId = String(flags.project || "").trim();
  if (!projectId) throw new Error("--project 不能为空");
  const portable = flags["no-portable"] ? false : true;
  const includeMedia = flags["include-media"] === true;
  if (includeMedia && !portable) throw new Error("附带素材需要开启 --portable");
  const out = flags.out;
  if (out !== undefined && (typeof out !== "string" || !/\.zip$/i.test(out) || existsSync(out))) {
    throw new Error("请用 --out 指定一个新的 .zip 文件");
  }
  const body = {
    format: typeof flags.format === "string" && flags.format.trim() ? flags.format.trim() : "all",
    ...(Number.isFinite(Number(flags.fps)) && Number(flags.fps) > 0 ? { fps: Number(flags.fps) } : {}),
    ...(typeof flags.platform === "string" && flags.platform.trim() ? { platform: flags.platform.trim() } : {}),
    ...(typeof flags.composition === "string" && flags.composition.trim() ? { compositionId: flags.composition.trim() } : {}),
    portable,
    includeMedia,
  };
  const res = await api(`/api/project/${encodeURIComponent(projectId)}/export-nle`, { method: "POST", body });
  if (out && res.downloadZipUrl) {
    const response = await fetch(BASE_URL + res.downloadZipUrl, { redirect: "error" });
    if (!response.ok || !response.body) throw new Error("下载 NLE 便携包失败");
    await pipeline(response.body, createWriteStream(out, { flags: "wx" }));
    step(`NLE 便携工程包已保存：${out}`);
    return { ...res, savedZip: out };
  }
  step(`NLE 工程已导出（${(res.formats || []).join("/")} · portable=${res.portable}）`);
  return res;
}

const HELP = `ClipForge CLI · 命令行一句话出片

用法：
  clipforge create --topic "在家手冲咖啡" [--duration 25] [--style knowledge]
                   [--footage auto|image|video] [--voice <id>] [--aspect 9:16|16:9|1:1]
                   [--quality fast|standard|hd] [--bgm] [--bgm-mood upbeat] [--bgm-volume 5-40] [--audio-stems] [--karaoke] [--cta "..."] [--json]
                   [--caption standard|bold|minimal|karaoke]   字幕样式预设(标准底板/重击大字/极简/逐字高亮)
  clipforge product --url "<商品链接>" [--style pain_point|scene|comparison|story|drama|reversal|interview|unboxing|product_pov|talking_head|auto] [--duration 30]
                   [--category beauty|food|home|fashion|tech|other] [--compose 同款成片选项]   贴链接→带货脚本(加 --compose 直接出片)
  clipforge import --project <id> (--file <路径> | --text "你的脚本") [--title "..."]   自带脚本出片
  clipforge dub --project <id> --lang en                                              配音译制(换语种,出海)
  clipforge compose --project <id> [同款成片选项] [--no-fill] [--brand-style style.json]
  clipforge trends [--geo US]   拉热搜选题(默认抖音/头条国内榜;--geo 走 Google Trends)
  clipforge list                列出项目
  clipforge voices              列出免费 Edge TTS 音色
  clipforge cover --project <id> --title "手冲咖啡 三步搞定" [--position center|lower|upper]   生成封面图
  clipforge qr --project <id> [--platform douyin --url <shopUrl> --size 512]   生成商品「扫码购买」二维码(UTM追踪)
  clipforge endcard --project <id> [--platform douyin --seconds 3 --cta "扫码购买"]   把扫码购买二维码烧进成片片尾(需先合成)
  clipforge export --project <id> --platform douyin|kuaishou|xiaohongshu|shipinhao|tiktok|reels|shorts [--composition <id>] [--framing blur|fit|crop] [--position-x 0..1] [--position-y 0..1] [--preview --time 0]   指定版本、构图预览与平台导出
  clipforge qc --project <id> [--composition <id>]   成片质检(黑屏/静音/响度/流完整性,批量出片前把关)
  clipforge video-qc --project <id> [--platform douyin] [--check-platforms all] [--apply-fix trim_tail_freeze|normalize_loudness]
                                确定性出片硬质检网关（黑帧/尾段冻结帧/静音削波/平台安全区字幕遮挡，支持一键本地修复）
  clipforge export-nle --project <id> [--format all|otio|fcpxml|xmeml] [--fps 30] [--portable] [--include-media] [--out nle.zip]
                                导出标准 NLE 工程（OTIO 0.18 / FCPXML 1.10 / Premiere xmeml v4）与便携回链包（配套 relink-verify）
  clipforge master --project <id> [--composition <id>]   分析切点连续性与响度(默认只读,不调用模型)
                   [--apply --normalize-audio|--deflicker] [--label "投流母版" --no-wait]
                                显式应用后生成新版本且不覆盖原片;deflicker 会重编码画面,仅在确认闪烁时使用
  clipforge gate --project <id> [--strict] [--composition <id>]   发布门禁:一条命令聚合 脚本就绪+成片质检+素材授权 三层检查
                                fail(或 --strict 下 warn)退出码为 2,可直接接进脚本/CI 拦截发布
  clipforge credits --project <id> [--format md --lang zh|en]   素材授权清单(商用风险+署名行,投流审核用)
  clipforge native --project <id> [--strength subtle|medium --seed 3 --no-grain --vignette]   原生感处理(手持感+颗粒,反AI精致感)
  clipforge preview --project <id> [--start 0 --duration 4 --width 360]   生成预览 GIF
  clipforge sheet --project <id> [--frames 8 --proxy --mode smart|even]   成片速览一张图(scene感知抽帧+拼接点标注+波形;--proxy 出720p时间码审片小样)
  clipforge carousel --project <id> [--theme night|warm|mint|mono|rose]   生成小红书图文卡片(标题+逐条要点)
  clipforge transcript --project <id> --media <id> [--offset 0 --limit 500]   分页检查逐字稿、latestRevision 和当前计划
  clipforge clips --project <id> --media <id> [--query 关键词 --seconds 30 --limit 6]   本地片段建议(只读)，返回原话、时间范围和可预演 plan
  clipforge transcript-edit --project <id> --media <id> --plan edit-plan.json [--revision 0 --operation <id> --apply]
                                默认只预演 diff；用户确认后加 --apply，重试必须复用 operation ID
  clipforge timeline --project <id> --media <id> --plan edit-plan.json [--format otio|edl|csv --out edit.otio]
                                导出可编辑专业时间线；素材按原文件名重链，不写本机绝对路径
  clipforge shot-manifest --project <id> [--out shot-manifest.json] [--script <id>] [--fps 30] [--aspect 9:16]
                                导出跨仓库 shot-manifest.json v1.0（HotClip / Dramake / ClipForge 互通）
  clipforge shot-manifest --project <id> --import shot-manifest.json [--title "..."]
  clipforge revise-subtitles --project <id> --composition <id> --edits edits.json [--dry-run] [--portable] [--out changes.zip]
      [--include-media] 仅附带有权分享的本地素材，合计最多 128 MiB
      [--audio-review confirmed|needs_redub --audio-review-key <reviewKey>] 先预览听校。旧口播和烧录字不会改变。
  clipforge relink-verify --package <解压目录> [--media-dir <素材目录>]  离线核验，缺片、摘要不符或声音待处理时失败
                                导入 shot-manifest.json v1.0 为新的选中脚本分镜并关联素材
  clipforge review --project <id> [--composition <id>] [--platform douyin|tiktok|xiaohongshu|reels|shorts] [--out review.zip | --out review.html] [--qc]  解压或保留完整目录再审片
                                导出离线 9:16 手机框审片页（平台安全区开关 + QC/合规徽章 + 分镜跳转 + 点击画面生成修订补丁）
  clipforge get --project <id>  查最新成片地址
  clipforge --help | --version

环境变量：
  CLIPFORGE_BASE_URL（默认 http://localhost:3000，需先 pnpm dev/start）
  CLIPFORGE_LLM_BASE_URL / CLIPFORGE_LLM_API_KEY / CLIPFORGE_LLM_MODEL（create 必需）
  CLIPFORGE_PEXELS_KEY / CLIPFORGE_PIXABAY_KEY（可选）

进度打印到 stderr，最终结果（含 videoUrl）打印到 stdout，便于管道取值。`;

const COMMANDS = { "revise-subtitles": cmdReviseSubtitles, "relink-verify": cmdRelinkVerify, "video-qc": cmdVideoQc, "export-nle": cmdExportNle, create: cmdCreate, product: cmdProduct, import: cmdImport, dub: cmdDub, compose: cmdCompose, cover: cmdCover, qr: cmdQr, endcard: cmdEndcard, export: cmdExport, qc: cmdQc, master: cmdMaster, gate: cmdGate, credits: cmdCredits, native: cmdNative, preview: cmdPreview, sheet: cmdSheet, carousel: cmdCarousel, clips: cmdClips, transcript: cmdTranscriptInspect, "transcript-edit": cmdTranscriptEdit, timeline: cmdTimelineExport, "shot-manifest": cmdShotManifest, review: cmdReview, list: cmdList, voices: cmdVoices, get: cmdGet, trends: cmdTrends };

async function main() {
  const { _, flags } = parseArgs(process.argv.slice(2));
  if (flags.version || flags.v) {
    process.stdout.write(`${readVersion()}\n`);
    return 0;
  }
  const cmd = _[0];
  if (!cmd || flags.help || flags.h || cmd === "help") {
    process.stdout.write(HELP + "\n");
    return cmd && !COMMANDS[cmd] ? 1 : 0;
  }
  const handler = COMMANDS[cmd];
  if (!handler) {
    process.stderr.write(`未知命令：${cmd}\n\n${HELP}\n`);
    return 1;
  }
  if (cmd === "relink-verify" && _[1] && !flags.package) flags.package = _[1];
  const result = await handler(flags);
  if (flags.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else {
    if (result.videoUrl) {
      step("完成 ✓");
      process.stdout.write(result.videoUrl + "\n");
    } else {
      process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    }
  }
  // commands with gate semantics (e.g. `gate`) surface their own exit code; everything else exits 0
  return typeof result?.exitCode === "number" ? result.exitCode : 0;
}

// Only run when executed as an entry point (not when imported by unit tests)
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main()
    .then((code) => { process.exitCode = code ?? 0; })
    .catch((e) => {
      process.stderr.write(`✗ ${e?.message || e}\n`);
      process.exit(1);
    });
}
