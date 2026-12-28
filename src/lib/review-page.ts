/**
 * Self-contained offline Phone-Frame `review.html` generator.
 *
 * Inspired by `ffmpeg-skill` & `openfilm`: produces a single zero-dependency offline HTML
 * review deck showing the composed video inside a 9:16 phone frame with toggleable
 * Douyin / TikTok / Xiaohongshu / Reels / Shorts safe-zone overlays, QC & compliance
 * badges, interactive shot-timeline jump list, and click-to-annotate revision controls that
 * synthesize an exact prompt & JSON patch copyable straight into Claude Code / `clipforge-mcp`.
 *
 * Pure function, zero I/O — XSS-hardened and unit-testable.
 */
import { getPlatformSafeZone } from "@/lib/ecommerce-overlays";

export type ReviewBadgeStatus = "pass" | "warn" | "fail" | "info";

export interface ReviewBadge {
  id: string;
  label: string;
  status: ReviewBadgeStatus;
  detail?: string;
}

export interface ReviewShotItem {
  shotId: number;
  startSec: number;
  endSec: number;
  role?: string;
  description: string;
  voiceover?: string;
  overlayPreset?: string;
}

export interface ReviewIdentity {
  deliveryId: string;
  mediaSha256: string;
  projectRevision: string;
}

export interface ReviewPageInput {
  identity?: ReviewIdentity;
  timing?: string;
  projectId: string;
  projectName: string;
  compositionId?: string | null;
  /** Playable URL or relative local path (e.g. `/api/output/<id>/final.mp4` or `./final.mp4`). */
  videoSrc: string;
  /** Optional contact sheet preview image URL/path. */
  contactSheetSrc?: string | null;
  /** Default safe-zone overlay platform on open (`douyin` | `tiktok` | `xiaohongshu` | `reels` | `shorts` | `off`). */
  defaultPlatform?: string;
  aspectRatio?: string;
  resolution?: string;
  durationSec?: number;
  fps?: number;
  /** GB 45438-2025 explicit AIGC label burn-in state. */
  aigcBadge?: boolean | null;
  badges?: ReviewBadge[];
  shots?: ReviewShotItem[];
  generatedAt?: string;
}

const SAFE_URL_PROTOCOLS = /^(?:https?:\/\/|\/|\.\/|\.\.\/|blob:|data:video\/|data:image\/)/i;

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function sanitizeReviewMediaUrl(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (/^(?:javascript|vbscript|data:text\/html)/i.test(trimmed)) return "";
  if (SAFE_URL_PROTOCOLS.test(trimmed)) return trimmed;
  // Allow clean relative filenames without scheme (e.g. "final.mp4", "assets/video.mp4")
  if (!trimmed.includes(":") && !trimmed.startsWith("//")) return trimmed;
  return "";
}

function buildSafeZonePercentages(): Record<
  string,
  { label: string; topPct: number; bottomPct: number; leftPct: number; rightPct: number }
> {
  const platforms: Array<{ key: string; label: string; w: number; h: number }> = [
    { key: "douyin", label: "Douyin 抖音", w: 1080, h: 1920 },
    { key: "tiktok", label: "TikTok", w: 1080, h: 1920 },
    { key: "xiaohongshu", label: "Xiaohongshu 小红书", w: 1080, h: 1440 },
    { key: "reels", label: "Instagram Reels", w: 1080, h: 1920 },
    { key: "shorts", label: "YouTube Shorts", w: 1080, h: 1920 },
  ];
  const out: Record<
    string,
    { label: string; topPct: number; bottomPct: number; leftPct: number; rightPct: number }
  > = {};
  for (const p of platforms) {
    const z = getPlatformSafeZone(p.key, p.w, p.h);
    out[p.key] = {
      label: p.label,
      topPct: Number(((z.top / p.h) * 100).toFixed(2)),
      bottomPct: Number(((z.bottom / p.h) * 100).toFixed(2)),
      leftPct: Number(((z.left / p.w) * 100).toFixed(2)),
      rightPct: Number(((z.right / p.w) * 100).toFixed(2)),
    };
  }
  return out;
}

/**
 * Render a single self-contained offline HTML review page (`review.html`).
 */
export function renderOfflineReviewHtml(input: ReviewPageInput): string {
  const projectName = (input.projectName || input.projectId || "ClipForge Review").trim();
  const projectId = (input.projectId || "unknown").trim();
  const compositionId = input.compositionId?.trim() || "latest";
  const videoSrc = sanitizeReviewMediaUrl(input.videoSrc);
  const contactSheetSrc = sanitizeReviewMediaUrl(input.contactSheetSrc);
  const safeZones = buildSafeZonePercentages();
  const requestedPlatform = (input.defaultPlatform || "douyin").trim().toLowerCase();
  const defaultPlatform =
    requestedPlatform === "off" || Object.prototype.hasOwnProperty.call(safeZones, requestedPlatform)
      ? requestedPlatform
      : "douyin";
  const fps = typeof input.fps === "number" && Number.isFinite(input.fps) && input.fps > 0 ? input.fps : 30;
  const generatedAt = input.generatedAt || new Date().toISOString();

  const normalizedShots: ReviewShotItem[] = (Array.isArray(input.shots) ? input.shots : []).map((shot, idx) => ({
    shotId: typeof shot.shotId === "number" && shot.shotId > 0 ? Math.round(shot.shotId) : idx + 1,
    startSec: Number((Number.isFinite(shot.startSec) ? Math.max(0, shot.startSec) : 0).toFixed(3)),
    endSec: Number((Number.isFinite(shot.endSec) ? Math.max(shot.startSec + 0.001, shot.endSec) : 3).toFixed(3)),
    ...(shot.role ? { role: shot.role } : {}),
    description: (shot.description || `Shot ${idx + 1}`).trim(),
    ...(shot.voiceover?.trim() ? { voiceover: shot.voiceover.trim() } : {}),
    ...(shot.overlayPreset?.trim() ? { overlayPreset: shot.overlayPreset.trim() } : {}),
  }));

  const inferredDuration =
    typeof input.durationSec === "number" && Number.isFinite(input.durationSec) && input.durationSec > 0
      ? Number(input.durationSec.toFixed(2))
      : normalizedShots.length > 0
        ? Number(normalizedShots[normalizedShots.length - 1].endSec.toFixed(2))
        : 0;

  const badges: ReviewBadge[] = Array.isArray(input.badges) && input.badges.length > 0
    ? input.badges
    : [
        {
          id: "aigc-gb45438",
          label: "GB 45438 AIGC Label",
          status: input.aigcBadge === true ? "pass" : input.aigcBadge === false ? "warn" : "info",
          detail:
            input.aigcBadge === true
              ? "Explicit AIGC badge burned in + implicit metadata attached."
              : input.aigcBadge === false
                ? "Explicit AIGC badge disabled; confirm platform compliance before publishing."
                : "AIGC label state not recorded on this render.",
        },
        {
          id: "offline-deck",
          label: "Self-Contained Review Deck",
          status: "info",
          detail: "Zero external assets; annotations stay local in browser.",
        },
      ];

  const payload = {
    projectId,
    projectName,
    compositionId,
    identity: input.identity,
    defaultPlatform,
    aspectRatio: input.aspectRatio || "9:16",
    resolution: input.resolution || "1080p",
    durationSec: inferredDuration,
    fps,
    generatedAt,
    safeZones,
    shots: normalizedShots,
    badges,
  };

  const badgeHtml = badges
    .map((b) => {
      const cls = `badge badge-${escapeHtml(b.status)}`;
      const titleAttr = b.detail ? ` title="${escapeHtml(b.detail)}"` : "";
      return `<span class="${cls}"${titleAttr}><span class="dot"></span>${escapeHtml(b.label)}</span>`;
    })
    .join("");

  const safeZoneButtons = [
    `<button type="button" class="sz-btn" data-platform="off">Safe Zone: Off</button>`,
    ...Object.entries(safeZones).map(
      ([key, cfg]) => `<button type="button" class="sz-btn" data-platform="${escapeHtml(key)}">${escapeHtml(cfg.label)}</button>`,
    ),
  ].join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ClipForge Review — ${escapeHtml(projectName)}</title>
<style>
  :root {
    --bg: #0b0d12;
    --panel: #121620;
    --panel-2: #181e2b;
    --border: rgba(255, 255, 255, 0.09);
    --text: #eef2f7;
    --muted: #94a3b8;
    --accent: #ff5c1a;
    --pass: #22c55e;
    --warn: #f59e0b;
    --fail: #ef4444;
    --info: #38bdf8;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, "PingFang SC", "Noto Sans SC", sans-serif;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: radial-gradient(circle at top right, #181d2c 0%, var(--bg) 52%);
    color: var(--text);
    font-family: var(--sans);
    min-height: 100vh;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 22px;
    border-bottom: 1px solid var(--border);
    background: rgba(11, 13, 18, 0.88);
    backdrop-filter: blur(8px);
    position: sticky;
    top: 0;
    z-index: 20;
  }
  .brand { display: flex; align-items: center; gap: 10px; min-width: 0; overflow-wrap: anywhere; }
  .brand-mark {
    width: 30px; height: 30px; border-radius: 8px;
    background: linear-gradient(135deg, #ff5c1a, #f97316);
    display: grid; place-items: center; font-weight: 900; color: #0b0d12; font-size: 14px;
  }
  .title-wrap h1 { margin: 0; font-size: 16px; font-weight: 800; letter-spacing: -0.01em; }
  .title-wrap p { margin: 2px 0 0; font-size: 12px; color: var(--muted); font-family: var(--mono); }
  .badges { display: flex; flex-wrap: wrap; gap: 8px; }
  .badge {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 12px; font-weight: 700; padding: 5px 10px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--panel-2);
  }
  .badge .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--info); }
  .badge-pass { border-color: rgba(34, 197, 94, 0.35); color: #86efac; }
  .badge-pass .dot { background: var(--pass); }
  .badge-warn { border-color: rgba(245, 158, 11, 0.4); color: #fcd34d; }
  .badge-warn .dot { background: var(--warn); }
  .badge-fail { border-color: rgba(239, 68, 68, 0.45); color: #fca5a5; }
  .badge-fail .dot { background: var(--fail); }
  .badge-info { border-color: rgba(56, 189, 248, 0.35); color: #bae6fd; }
  main {
    display: grid;
    grid-template-columns: minmax(320px, 410px) minmax(340px, 1fr);
    gap: 22px;
    max-width: 1360px;
    margin: 0 auto;
    padding: 20px 22px 40px;
  }
  @media (max-width: 960px) {
    main { grid-template-columns: minmax(0, 1fr); }
    header { position: static; }
  }
  .phone-col { display: flex; flex-direction: column; align-items: center; gap: 14px; }
  .sz-bar { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; width: 100%; }
  .sz-btn {
    background: var(--panel); color: var(--muted); border: 1px solid var(--border);
    border-radius: 999px; padding: 6px 11px; font-size: 12px; font-weight: 700; cursor: pointer;
    transition: all 0.14s ease;
  }
  .sz-btn:hover { color: var(--text); border-color: rgba(255, 255, 255, 0.24); }
  .sz-btn.active { background: var(--accent); color: #0c0e12; border-color: var(--accent); }
  .phone-bezel {
    width: 100%;
    max-width: 360px;
    padding: 12px;
    border-radius: 36px;
    background: linear-gradient(160deg, #222836, #0f1219);
    border: 2px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  }
  .phone-notch {
    width: 96px; height: 18px; margin: 0 auto 10px;
    border-radius: 999px; background: #050608;
  }
  .stage {
    position: relative;
    width: 100%;
    aspect-ratio: 9 / 16;
    border-radius: 24px;
    overflow: hidden;
    background: #05060a;
    cursor: crosshair;
  }
  .stage video {
    width: 100%; height: 100%; object-fit: contain; display: block; background: #000;
  }
  .sz-layer {
    position: absolute; inset: 0; pointer-events: none; display: none;
  }
  .sz-layer.visible { display: block; }
  .sz-band {
    position: absolute;
    background: rgba(239, 68, 68, 0.24);
    border: 1px dashed rgba(248, 113, 113, 0.65);
    font-size: 10px; font-family: var(--mono); color: #fecaca;
    display: flex; align-items: center; justify-content: center;
    text-transform: uppercase; letter-spacing: 0.06em;
  }
  .sz-safe-box {
    position: absolute;
    border: 1.5px dashed rgba(34, 197, 94, 0.85);
    box-shadow: inset 0 0 0 1px rgba(34, 197, 94, 0.2);
  }
  .sz-tag {
    position: absolute; top: 6px; left: 8px;
    font-size: 10px; font-family: var(--mono); font-weight: 700;
    background: rgba(9, 12, 18, 0.82); color: #86efac; padding: 2px 6px; border-radius: 6px;
  }
  .pin-layer { position: absolute; inset: 0; pointer-events: none; }
  .pin {
    position: absolute;
    transform: translate(-50%, -50%);
    width: 24px; height: 24px; border-radius: 50%;
    background: var(--accent); color: #0c0e12;
    font-size: 11px; font-weight: 900; font-family: var(--mono);
    display: grid; place-items: center;
    border: 2px solid #fff;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.55);
    pointer-events: auto;
    cursor: pointer;
  }
  .pin.dim { opacity: 0.35; }
  .transport {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 8px; width: 100%; max-width: 360px;
    background: var(--panel); border: 1px solid var(--border);
    border-radius: 14px; padding: 10px 12px;
  }
  .tc { font-family: var(--mono); font-size: 12px; font-weight: 700; color: #f8fafc; }
  .btn-row { align-items: center; display: flex; flex-wrap: wrap; gap: 6px; }
  .btn {
    background: var(--panel-2); color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 700; cursor: pointer;
  }
  .btn:hover { border-color: rgba(255, 255, 255, 0.28); }
  .btn-primary { background: var(--accent); color: #0c0e12; border-color: var(--accent); }
  .btn:disabled, textarea:disabled { opacity: 0.45; cursor: not-allowed; }
  #verify-status { font-size: 13px; line-height: 1.55; margin: 0 0 10px; }
  #verify-file { max-width: 100%; font-size: 12px; margin-bottom: 12px; }
  .right-col { min-width: 0; overflow-wrap: anywhere; display: flex; flex-direction: column; gap: 16px; }
  .card {
    background: var(--panel); border: 1px solid var(--border);
    border-radius: 16px; padding: 16px;
  }
  .card h2 {
    margin: 0 0 10px; font-size: 14px; font-weight: 800; letter-spacing: 0.01em;
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
  }
  .muted { color: var(--muted); font-size: 12px; }
  .shots-list {
    display: flex; flex-direction: column; gap: 8px; max-height: 280px; overflow-y: auto;
  }
  .shot-item {
    display: grid; grid-template-columns: 78px 1fr auto; gap: 10px; align-items: start;
    padding: 9px 11px; border-radius: 10px; border: 1px solid var(--border);
    background: var(--panel-2); cursor: pointer; text-align: left; color: inherit;
    transition: border-color 0.14s ease, background 0.14s ease;
  }
  .shot-item:hover { border-color: rgba(255, 255, 255, 0.25); }
  .shot-item.active { border-color: var(--accent); background: rgba(255, 92, 26, 0.12); }
  .shot-time { font-family: var(--mono); font-size: 11px; color: #fdba74; font-weight: 700; }
  .shot-desc { font-size: 13px; font-weight: 600; line-height: 1.35; }
  .shot-vo { font-size: 12px; color: var(--muted); margin-top: 3px; }
  .shot-role {
    font-family: var(--mono); font-size: 10px; padding: 2px 6px; border-radius: 6px;
    background: rgba(255, 255, 255, 0.08); color: #cbd5e1;
  }
  .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
  select, input, textarea {
    width: 100%; background: #0c0f17; color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; padding: 8px 10px; font-family: var(--sans); font-size: 13px;
  }
  textarea { min-height: 66px; resize: vertical; }
  .ann-list { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; max-height: 200px; overflow-y: auto; }
  .ann-row {
    display: flex; justify-content: space-between; gap: 10px; align-items: start;
    padding: 8px 10px; border-radius: 10px; background: var(--panel-2); border: 1px solid var(--border);
    font-size: 12px;
  }
  .ann-meta { font-family: var(--mono); font-size: 11px; color: #fdba74; }
  pre.patch-out {
    margin: 8px 0 0; padding: 12px; border-radius: 10px;
    background: #080a0f; border: 1px solid var(--border);
    font-family: var(--mono); font-size: 11.5px; line-height: 1.55;
    color: #dbeafe; overflow-x: auto; max-height: 240px; white-space: pre-wrap;
  }
  .tabs { display: flex; gap: 6px; margin-bottom: 8px; }
  .tab { padding: 5px 10px; font-size: 12px; font-weight: 700; border-radius: 8px; border: 1px solid var(--border); background: var(--panel-2); color: var(--muted); cursor: pointer; }
  .tab.active { color: #0c0e12; background: #f8fafc; border-color: #f8fafc; }
  .sheet-img { width: 100%; border-radius: 10px; border: 1px solid var(--border); margin-top: 8px; display: block; }
  .toast {
    position: fixed; bottom: 20px; right: 20px;
    background: #22c55e; color: #052e16; font-weight: 800; font-size: 12px;
    padding: 8px 14px; border-radius: 999px; opacity: 0; pointer-events: none;
    transition: opacity 0.18s ease;
  }
  .toast.show { opacity: 1; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <div class="brand-mark">CF</div>
    <div class="title-wrap">
      <h1>${escapeHtml(projectName)}</h1>
      <p>${escapeHtml(input.identity?.deliveryId.slice(0, 12) || compositionId)} · ${escapeHtml(input.aspectRatio || "9:16")} · ${escapeHtml(input.resolution || "1080p")}</p>
    </div>
  </div>
  <div class="badges">${badgeHtml}</div>
</header>

<main>
  <section class="phone-col">
    <div class="sz-bar" id="sz-bar">${safeZoneButtons}</div>
    <div class="phone-bezel">
      <div class="phone-notch"></div>
      <div class="stage" id="phone-stage" title="Click anywhere on frame to pin a revision note">
        ${
          videoSrc
            ? `<video id="review-video" src="${escapeHtml(videoSrc)}" controls playsinline preload="metadata"></video>`
            : `<div style="height:100%;display:grid;place-items:center;padding:24px;text-align:center;color:#94a3b8;font-size:13px;">No video source attached yet. Pass <code>--video-src ./final.mp4</code> or compose first.</div>`
        }
        <div class="sz-layer" id="sz-layer">
          <div class="sz-band" id="sz-top">TOP UI</div>
          <div class="sz-band" id="sz-right">ACTIONS</div>
          <div class="sz-band" id="sz-bottom">CAPTIONS + CART</div>
          <div class="sz-band" id="sz-left"></div>
          <div class="sz-safe-box" id="sz-safe-box"><span class="sz-tag" id="sz-tag">SAFE</span></div>
        </div>
        <div class="pin-layer" id="pin-layer"></div>
      </div>
    </div>

    <div class="transport">
      <span class="tc" id="timecode-hud">00:00.00 / ${escapeHtml(inferredDuration.toFixed(2))}s</span>
      <div class="btn-row">
        <button type="button" class="btn" id="btn-step-back">-1s</button>
        <button type="button" class="btn" id="btn-frame-back">-1f</button>
        <button type="button" class="btn" id="btn-frame-fwd">+1f</button>
        <button type="button" class="btn" id="btn-step-fwd">+1s</button>
        <button type="button" class="btn btn-primary" id="btn-pin-now">+ Pin Note</button>
      </div>
    </div>
    <p class="muted" style="margin:0;text-align:center">Tip: Click directly on the phone frame to drop an exact (time, x%, y%) revision pin. Shortcuts: Space play/pause, ←/→ step.</p>
  </section>

  <section class="right-col">
    <div class="card">
      <h2>Review decision · 审片意见</h2>
      <p class="muted">This MP4 only. Caption drafts require a new render and review. 仅审当前 MP4，字幕改稿需重导并重审。</p>
      <p id="verify-status" role="status">Checking video… 正在核对成片</p>
      <input type="file" id="verify-file" accept="video/mp4,.mp4" aria-label="Verify final.mp4 / 核对成片" hidden>
      <div class="btn-row">
        <button type="button" class="btn" id="btn-approve" disabled>Approve · 通过</button>
        <button type="button" class="btn" id="btn-changes" disabled>Request changes · 退回修改</button>
        <button type="button" class="btn btn-primary" id="btn-download-json" disabled>Download JSON · 导出意见</button>
        <span id="decision" role="status"></span>
      </div>
    </div>
    <div class="card">
      <h2>
        <span>Shot Timeline Jump List</span>
        <span class="muted">${normalizedShots.length} shot(s)${input.timing === "script" ? " · Estimated times" : ""}</span>
      </h2>
      <div class="shots-list" id="shots-list"></div>
    </div>

    <div class="card">
      <h2>
        <span>Click-to-Annotate Revision Control</span>
        <span class="muted" id="pin-coords">Tap frame or click + Pin Note</span>
      </h2>
      <div class="form-grid">
        <select id="ann-category">
          <option value="overlay_reposition">Move overlay · 移动贴片</option>
          <option value="safe_zone_fix">Safe area · 安全区</option>
          <option value="caption_fix">Caption · 字幕</option>
          <option value="shot_retake">Reshoot · 重做镜头</option>
          <option value="product_fidelity">Product detail · 商品细节</option>
          <option value="audio_pacing">Audio timing · 声音节奏</option>
          <option value="compliance">Compliance · 合规</option>
        </select>
        <select id="ann-severity">
          <option value="high">Severity: High</option>
          <option value="medium" selected>Severity: Medium</option>
          <option value="critical">Severity: Critical</option>
          <option value="low">Severity: Low</option>
        </select>
      </div>
      <textarea id="ann-note" maxlength="2000" disabled placeholder="Describe the exact fix (e.g., move price-drop card up 120px to clear Douyin cart bar)..."></textarea>
      <div class="btn-row" style="margin-top:8px">
        <button type="button" class="btn btn-primary" id="btn-add-ann" disabled>Save Revision Pin · 保存批注</button>
        <button type="button" class="btn" id="btn-clear-anns" disabled>Clear All</button>
      </div>
      <div class="ann-list" id="ann-list"></div>
    </div>

    <div class="card">
      <h2>
        <span>Copyable Patch for Claude Code / clipforge-mcp</span>
        <div class="btn-row">
          <button type="button" class="btn btn-primary" id="btn-copy-patch" disabled>Copy Active Tab</button>
        </div>
      </h2>
      <div class="tabs">
        <button type="button" class="tab active" data-tab="prompt">Claude Code / MCP Prompt</button>
        <button type="button" class="tab" data-tab="json">JSON Patch</button>
      </div>
      <pre class="patch-out" id="patch-out"></pre>
    </div>

    ${
      contactSheetSrc
        ? `<div class="card"><h2><span>Contact Sheet Snapshot</span><span class="muted">Scene-aware filmstrip</span></h2><img class="sheet-img" src="${escapeHtml(contactSheetSrc)}" alt="Composed contact sheet"/></div>`
        : ""
    }
  </section>
</main>
<div class="toast" id="toast">Copied to clipboard</div>

<script id="review-data" type="application/json">${safeJsonForScript(payload)}</script>
<script>
(function () {
  var dataEl = document.getElementById("review-data");
  var state = JSON.parse(dataEl ? dataEl.textContent || "{}" : "{}");
  var identity = state.identity;
  var storageKey = identity && ["clipforge-review-v1", identity.deliveryId, identity.mediaSha256, identity.projectRevision].join(":");
  var video = document.getElementById("review-video");
  var stage = document.getElementById("phone-stage");
  var szLayer = document.getElementById("sz-layer");
  var pinLayer = document.getElementById("pin-layer");
  var shotsList = document.getElementById("shots-list");
  var annList = document.getElementById("ann-list");
  var patchOut = document.getElementById("patch-out");
  var tcHud = document.getElementById("timecode-hud");
  var pinCoordsEl = document.getElementById("pin-coords");
  var toastEl = document.getElementById("toast");

  var activePlatform = state.defaultPlatform || "douyin";
  var activeTab = "prompt";
  var pendingPoint = { timeSec: 0, xPct: 50, yPct: 50 };
  var annotations = [];
  var verified = false;
  var decision = "pending";
  var verifyStatus = document.getElementById("verify-status");
  var picker = document.getElementById("verify-file");
  var verifiedURL = "";
  var attempt = 0;

  function lockReview(message) {
    verified = false;
    annotations = [];
    decision = "pending";
    document.getElementById("ann-note").value = "";
    pendingPoint = { timeSec: 0, xPct: 50, yPct: 50 };
    verifyStatus.textContent = message;
    renderAnnotationsAndPatch();
  }

  // file:// permits <video> playback but not programmatic reads of adjacent files.
  // Select the MP4 once to verify the bytes and review that exact in-memory snapshot.
  async function verifyMedia(source) {
    var ticket = ++attempt;
    lockReview("Checking video… 正在核对成片");
    try {
      var bytes = await source.arrayBuffer();
      var hash = await crypto.subtle.digest("SHA-256", bytes);
      if (ticket !== attempt) return;
      var hex = Array.from(new Uint8Array(hash), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
      if (hex !== identity.mediaSha256) {
        lockReview("Different video. Choose this delivery’s final.mp4. 文件与本版不符，请重新选择。");
        return;
      }
      if (verifiedURL) URL.revokeObjectURL(verifiedURL);
      var time = video.currentTime;
      verifiedURL = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
      video.addEventListener("loadeddata", function () {
        if (ticket !== attempt || video.currentSrc !== verifiedURL || video.error || !video.videoWidth) return;
        video.currentTime = Math.min(time, video.duration);
        verified = true;
        picker.hidden = true;
        verifyStatus.textContent = "Video verified · 成片核对通过 · " + identity.deliveryId.slice(0, 12);
        try {
          var saved = JSON.parse(localStorage.getItem(storageKey) || "null");
          if (saved && saved.deliveryId === identity.deliveryId && saved.mediaSha256 === identity.mediaSha256 &&
              saved.projectRevision === identity.projectRevision && Array.isArray(saved.annotations) &&
              saved.annotations.every(function (a) { return a && Number.isFinite(a.timeSec) && typeof a.note === "string" && typeof a.severity === "string"; })) {
            annotations = saved.annotations;
            decision = saved.decision === "approved" || saved.decision === "changes_requested" ? saved.decision : "pending";
          }
        } catch (e) {}
        renderAnnotationsAndPatch();
      }, { once: true });
      video.preload = "auto";
      video.src = verifiedURL;
    } catch (e) {
      if (ticket === attempt) lockReview("Unable to check video. 请重新选择同目录的 final.mp4。");
    }
  }

  function prepareReview() {
    if (!identity || !video) {
      lockReview("Preview only. Export a review package to leave feedback. 仅供预览，请导出审片包后批注。");
      return;
    }
    function unavailable() {
      ++attempt;
      picker.hidden = true;
      lockReview("Video missing or unplayable. 请解压整个审片包，确保 final.mp4 和审片页在同一目录。");
    }
    video.addEventListener("error", unavailable);
    video.addEventListener("emptied", function () {
      if (verified) unavailable();
    });
    if (video.error) return unavailable();
    if (location.protocol === "file:") {
      lockReview("To annotate or approve, select final.mp4 below. 批注或通过前，请选择同目录的 final.mp4，文件仅在本机读取。");
      picker.hidden = false;
      picker.addEventListener("change", function () {
        var file = picker.files[0];
        picker.value = "";
        if (file && !video.error) verifyMedia(file);
      });
    } else {
      fetch(video.src, { cache: "no-store", redirect: "error" }).then(function (res) {
        if (!res.ok) return unavailable();
        return verifyMedia(res);
      }).catch(unavailable);
    }
  }

  function fmtTime(sec) {
    var s = Math.max(0, Number(sec) || 0);
    var mins = Math.floor(s / 60);
    var rem = (s % 60).toFixed(2).padStart(5, "0");
    return String(mins).padStart(2, "0") + ":" + rem;
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    setTimeout(function () { toastEl.classList.remove("show"); }, 1600);
  }

  function shotAtTime(t) {
    var shots = state.shots || [];
    for (var i = 0; i < shots.length; i++) {
      if (t >= shots[i].startSec && (t < shots[i].endSec || (i === shots.length - 1 && t <= shots[i].endSec + 0.001))) return shots[i];
    }
    return null;
  }

  function renderSafeZone() {
    var btns = document.querySelectorAll(".sz-btn");
    btns.forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-platform") === activePlatform);
    });
    if (activePlatform === "off" || !state.safeZones || !state.safeZones[activePlatform]) {
      szLayer.classList.remove("visible");
      return;
    }
    var z = state.safeZones[activePlatform];
    szLayer.classList.add("visible");
    var topEl = document.getElementById("sz-top");
    var rightEl = document.getElementById("sz-right");
    var bottomEl = document.getElementById("sz-bottom");
    var leftEl = document.getElementById("sz-left");
    var safeEl = document.getElementById("sz-safe-box");
    var tagEl = document.getElementById("sz-tag");

    topEl.style.cssText = "top:0;left:0;right:0;height:" + z.topPct + "%;";
    bottomEl.style.cssText = "bottom:0;left:0;right:0;height:" + z.bottomPct + "%;";
    rightEl.style.cssText = "top:" + z.topPct + "%;bottom:" + z.bottomPct + "%;right:0;width:" + z.rightPct + "%;";
    leftEl.style.cssText = "top:" + z.topPct + "%;bottom:" + z.bottomPct + "%;left:0;width:" + z.leftPct + "%;";
    safeEl.style.cssText = "top:" + z.topPct + "%;bottom:" + z.bottomPct + "%;left:" + z.leftPct + "%;right:" + z.rightPct + "%;";
    tagEl.textContent = z.label + " SAFE";
  }

  function renderShots() {
    shotsList.innerHTML = "";
    var shots = state.shots || [];
    if (!shots.length) {
      shotsList.innerHTML = '<div class="muted">No script shots attached to this review build.</div>';
      return;
    }
    shots.forEach(function (shot) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shot-item";
      btn.setAttribute("data-shot-id", String(shot.shotId));
      btn.innerHTML =
        '<div class="shot-time">#' + shot.shotId + "<br>" + shot.startSec.toFixed(1) + "–" + shot.endSec.toFixed(1) + "s</div>" +
        '<div><div class="shot-desc"></div>' + (shot.voiceover ? '<div class="shot-vo"></div>' : "") + "</div>" +
        '<span class="shot-role"></span>';
      btn.querySelector(".shot-desc").textContent = shot.description;
      if (shot.voiceover) btn.querySelector(".shot-vo").textContent = shot.voiceover;
      btn.querySelector(".shot-role").textContent = shot.overlayPreset || shot.role || "shot";
      btn.addEventListener("click", function () {
        if (video) {
          video.currentTime = shot.startSec;
          video.play().catch(function () {});
        }
        highlightActiveShot(shot.startSec);
      });
      shotsList.appendChild(btn);
    });
  }

  function highlightActiveShot(t) {
    var active = shotAtTime(t);
    document.querySelectorAll(".shot-item").forEach(function (el) {
      el.classList.toggle("active", active && el.getAttribute("data-shot-id") === String(active.shotId));
    });
    renderPins(t);
  }

  function renderPins(currentTime) {
    pinLayer.innerHTML = "";
    annotations.forEach(function (ann, idx) {
      var pin = document.createElement("button");
      pin.type = "button";
      pin.className = "pin" + (Math.abs((currentTime || 0) - ann.timeSec) > 1.2 ? " dim" : "");
      pin.style.left = ann.xPct + "%";
      pin.style.top = ann.yPct + "%";
      pin.textContent = String(idx + 1);
      pin.title = "#" + (idx + 1) + " @" + ann.timeSec.toFixed(2) + "s [" + ann.category + "]: " + ann.note;
      pin.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (video) video.currentTime = ann.timeSec;
      });
      pinLayer.appendChild(pin);
    });
  }

  function buildJsonPatch() {
    return {
      schema: "clipforge.feedback.v1",
      scope: "composition",
      revisionId: null,
      deliveryId: identity.deliveryId,
      mediaSha256: identity.mediaSha256,
      projectRevision: identity.projectRevision,
      decision: decision,
      projectId: state.projectId,
      compositionId: state.compositionId,
      platform: activePlatform === "off" ? "douyin" : activePlatform,
      generatedAt: new Date().toISOString(),
      annotations: annotations,
      suggestedTools: annotations.some(function (a) { return a.category === "shot_retake" || a.category === "product_fidelity"; })
        ? ["clipforge_visual_critic_prompt", "clipforge_update_shots", "clipforge_compose"]
        : ["clipforge_compose"],
    };
  }

  function buildClaudePrompt() {
    var plat = activePlatform === "off" ? "douyin" : activePlatform;
    if (!annotations.length) {
      return [
        "ClipForge Review Ready — project=" + state.projectId + " (comp=" + state.compositionId + ", platform=" + plat + ")",
        "Click on the 9:16 phone frame to drop spatial + timestamp revision pins; this box will synthesize an exact Claude Code / clipforge-mcp patch prompt.",
      ].join("\\n");
    }
    var lines = [
      "Apply the following review revisions to ClipForge project '" + state.projectId + "' (composition '" + state.compositionId + "', target platform '" + plat + "'):",
      "",
    ];
    annotations.forEach(function (ann, idx) {
      lines.push(
        (idx + 1) + ". [" + ann.severity.toUpperCase() + " · " + ann.category + "] @" + ann.timeSec.toFixed(2) + "s" +
        (ann.shotId ? " (shot #" + ann.shotId + ")" : "") +
        " at frame (" + ann.xPct + "%, " + ann.yPct + "%): " + ann.note
      );
    });
    lines.push("");
    lines.push("Execution guidance for clipforge-mcp:");
    lines.push("- For overlay_reposition / safe_zone_fix / caption_fix: apply $0 layout offsets via clipforge_compose without re-generating paid video clips.");
    lines.push("- For product_fidelity / shot_retake: run bounded repair around the pinned timestamp and re-verify via clipforge_export_review_page.");
    return lines.join("\\n");
  }

  function renderAnnotationsAndPatch() {
    ["ann-note", "btn-pin-now", "btn-add-ann", "btn-clear-anns", "btn-copy-patch", "btn-download-json", "btn-approve", "btn-changes"].forEach(function (id) {
      document.getElementById(id).disabled = !verified;
    });
    document.getElementById("decision").textContent = !verified ? "" :
      decision === "approved" ? "MP4 approved · 此 MP4 已通过" : decision === "changes_requested" ? "Changes requested · 待修改" : "";
    if (verified) {
      try { localStorage.setItem(storageKey, JSON.stringify(buildJsonPatch())); } catch (e) {}
    }
    annList.innerHTML = "";
    annotations.forEach(function (ann, idx) {
      var row = document.createElement("div");
      row.className = "ann-row";
      var left = document.createElement("div");
      var meta = document.createElement("div");
      meta.className = "ann-meta";
      meta.textContent = "#" + (idx + 1) + " · @" + ann.timeSec.toFixed(2) + "s · (" + ann.xPct + "%, " + ann.yPct + "%) · " + ann.category + (ann.shotId ? " · shot #" + ann.shotId : "");
      var body = document.createElement("div");
      body.textContent = ann.note;
      left.appendChild(meta);
      left.appendChild(body);

      var del = document.createElement("button");
      del.type = "button";
      del.className = "btn";
      del.textContent = "×";
      del.addEventListener("click", function () {
        decision = "pending";
        annotations.splice(idx, 1);
        renderAnnotationsAndPatch();
      });
      row.appendChild(left);
      row.appendChild(del);
      annList.appendChild(row);
    });

    patchOut.textContent = !verified ? "" : activeTab === "prompt" ? buildClaudePrompt() : JSON.stringify(buildJsonPatch(), null, 2);
    renderPins(video ? video.currentTime : 0);
  }

  document.getElementById("sz-bar").addEventListener("click", function (ev) {
    var btn = ev.target.closest(".sz-btn");
    if (!btn) return;
    activePlatform = btn.getAttribute("data-platform") || "off";
    renderSafeZone();
    renderAnnotationsAndPatch();
  });

  stage.addEventListener("click", function (ev) {
    if (!verified) return;
    var rect = stage.getBoundingClientRect();
    var xPct = Math.max(0, Math.min(100, Math.round(((ev.clientX - rect.left) / rect.width) * 100)));
    var yPct = Math.max(0, Math.min(100, Math.round(((ev.clientY - rect.top) / rect.height) * 100)));
    var timeSec = video ? Number((video.currentTime || 0).toFixed(3)) : 0;
    if (video && !video.paused) video.pause();
    pendingPoint = { timeSec: timeSec, xPct: xPct, yPct: yPct };
    pinCoordsEl.textContent = "Pinned @" + timeSec.toFixed(2) + "s · (" + xPct + "%, " + yPct + "%)";
    document.getElementById("ann-note").focus();
  });

  document.getElementById("btn-pin-now").addEventListener("click", function () {
    if (!verified) return;
    var timeSec = video ? Number((video.currentTime || 0).toFixed(3)) : 0;
    if (video && !video.paused) video.pause();
    pendingPoint = { timeSec: timeSec, xPct: 50, yPct: 50 };
    pinCoordsEl.textContent = "Pinned @" + timeSec.toFixed(2) + "s · (50%, 50%)";
    document.getElementById("ann-note").focus();
  });

  document.getElementById("btn-add-ann").addEventListener("click", function () {
    if (!verified) return;
    if (annotations.length >= 500) return showToast("500 pins per delivery");
    var noteEl = document.getElementById("ann-note");
    var note = (noteEl.value || "").trim();
    if (!note) {
      noteEl.focus();
      return;
    }
    var shot = shotAtTime(pendingPoint.timeSec);
    decision = "pending";
    annotations.push({
      id: crypto.randomUUID(),
      timeSec: pendingPoint.timeSec,
      xPct: pendingPoint.xPct,
      yPct: pendingPoint.yPct,
      shotId: shot ? shot.shotId : null,
      category: document.getElementById("ann-category").value,
      severity: document.getElementById("ann-severity").value,
      note: note,
    });
    noteEl.value = "";
    renderAnnotationsAndPatch();
    showToast("Revision pin saved");
  });

  document.getElementById("btn-clear-anns").addEventListener("click", function () {
    annotations = [];
    decision = "pending";
    renderAnnotationsAndPatch();
  });

  document.querySelectorAll(".tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      activeTab = tab.getAttribute("data-tab") || "prompt";
      document.querySelectorAll(".tab").forEach(function (t) {
        t.classList.toggle("active", t === tab);
      });
      renderAnnotationsAndPatch();
    });
  });

  document.getElementById("btn-copy-patch").addEventListener("click", function () {
    var text = patchOut.textContent || "";
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { showToast("Copied patch to clipboard"); });
    } else {
      showToast("Select and copy patch text");
    }
  });

  document.getElementById("btn-approve").addEventListener("click", function () {
    if (!verified) return;
    decision = decision === "approved" ? "pending" : "approved";
    renderAnnotationsAndPatch();
  });
  document.getElementById("btn-changes").addEventListener("click", function () {
    if (!verified) return;
    decision = "changes_requested";
    renderAnnotationsAndPatch();
    downloadFeedback();
  });
  document.getElementById("btn-download-json").addEventListener("click", downloadFeedback);
  function downloadFeedback() {
    if (!verified || video.error || video.currentSrc !== verifiedURL) return;
    var blob = new Blob([JSON.stringify(buildJsonPatch(), null, 2)], { type: "application/json" });
    if (blob.size > 1048576) return showToast("File exceeds 1 MB. Shorten the notes. 请精简批注。");
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "review-patch-" + identity.deliveryId.slice(0, 12) + ".json";
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  var frameStep = 1 / (state.fps || 30);
  function seekBy(delta) {
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(video.duration || state.durationSec || 999, (video.currentTime || 0) + delta));
  }
  document.getElementById("btn-step-back").addEventListener("click", function () { seekBy(-1); });
  document.getElementById("btn-step-fwd").addEventListener("click", function () { seekBy(1); });
  document.getElementById("btn-frame-back").addEventListener("click", function () { seekBy(-frameStep); });
  document.getElementById("btn-frame-fwd").addEventListener("click", function () { seekBy(frameStep); });

  if (video) {
    video.addEventListener("timeupdate", function () {
      var dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : state.durationSec;
      tcHud.textContent = fmtTime(video.currentTime) + " / " + fmtTime(dur);
      highlightActiveShot(video.currentTime);
    });
  }

  document.addEventListener("keydown", function (ev) {
    var tag = (ev.target && ev.target.tagName) || "";
    if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return;
    if (ev.code === "Space" && video) {
      ev.preventDefault();
      if (video.paused) video.play().catch(function () {});
      else video.pause();
    } else if (ev.key === "ArrowLeft") {
      seekBy(-1);
    } else if (ev.key === "ArrowRight") {
      seekBy(1);
    }
  });

  renderSafeZone();
  renderShots();
  prepareReview();
})();
</script>
</body>
</html>`;
}
