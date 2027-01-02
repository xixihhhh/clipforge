<p align="center"><strong>Open AI Video Suite</strong>: <a href="https://xixihhhh.github.io/">Hub</a> · <a href="https://github.com/xixihhhh/hotclip">HotClip (Clipper)</a> · <a href="https://github.com/xixihhhh/ai-short-drama-skill">Dramake (Drama Director)</a> · <strong>ClipForge (Commerce Factory)</strong></p>
> For AI Agents: read [install.md](install.md)

<p align="center"><img src="docs/banner.en.webp" alt="ClipForge — open-source AI e-commerce short-video generator: turn one product photo into a TikTok Shop / Reels / Shorts / Douyin ad that sells" width="820"/></p>

<div align="center">

**[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Español](README.es.md)** · **[Website](https://xixihhhh.github.io/clipforge/en.html)** · **[Interactive Visual Gallery](https://xixihhhh.github.io/clipforge/gallery.html)** · **[Beginner Tutorial](TUTORIAL.en.md)**

<p>
  <img src="https://github.com/xixihhhh/clipforge/actions/workflows/ci.yml/badge.svg" alt="CI" />
  <img src="https://img.shields.io/badge/License-AGPL%20v3-blue?style=flat-square" alt="License: AGPL v3" />
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/FFmpeg-compositing-007808?style=flat-square&logo=ffmpeg" alt="FFmpeg" />
  <img src="https://img.shields.io/badge/AI-35%2B%20curated%20%2F%20200%2B%20live-FF6F00?style=flat-square" alt="AI Multi-Model" />
  <img src="https://img.shields.io/badge/MCP-clipforge--mcp%20v0.6.2%20(47%20tools)-7C3AED?style=flat-square" alt="clipforge-mcp v0.6.2" />
  <a href="https://skills.sh/xixihhhh/clipforge"><img src="https://skills.sh/b/xixihhhh/clipforge" alt="Agent Skill installs" /></a>
</p>

</div>

# ClipForge — Open-source short video editor

**1. Try local captions and drafts for free.** Start ClipForge and open [the local examples](http://localhost:3000/examples/showcase#saas). Clone the silent SaaS trailer, render it locally, then choose **Export → Revise captions and prices**. No API key, no model fees and no AI video rerun.

**2. Generate new shots with an optional model API.** Add your provider in Settings. The provider receives the inputs you submit and may charge for scripts, images, video or speech. Check the quote before sending.

> <sub>Formerly 『**带货剪手** / daihuo-jianshou』— repo, stars, and history all carried over.</sub>

### Zero-Upload Playgrounds & Unified Video Suite

Try the entire Open AI Video Suite in your browser — zero uploads, zero API keys:

| Tool / Lab | What You Can Try Instantly |
|---|---|
| **[CutStudio](https://xixihhhh.github.io/cutstudio/)** | Unified AI video production hub connecting Commerce, Clipping, Drama & NLE tools |
| **[BeatDeck](https://xixihhhh.github.io/beatdeck/)** | Zero-code beat-synced kinetic video engine right in the browser |
| **[CutBridge Inspector](https://xixihhhh.github.io/cutbridge/inspector.html)** | Zero-upload OTIO / FCPXML / Premiere / Jianying timeline diagnostics |
| **[MCPTape SkillGate](https://xixihhhh.github.io/mcptape/skill-audit.html)** | Browser-side Skill & MCP security + annotations audit gate |
| **[HotClip Review Challenge](https://xixihhhh.github.io/hotclip/review-challenge.html?lang=en)** | 15-second cut-locked caption review lab with real MP4 comparison |
| **[Dramake Animatic & Continuity Lab](https://xixihhhh.github.io/ai-short-drama-skill/animatic-lab.html)** | Browser-playable AI short-drama beatboards & [15s continuity lab](https://xixihhhh.github.io/ai-short-drama-skill/continuity-lab.html) |

---

## Run ClipForge

**Docker** bundles FFmpeg and CJK fonts. The GHCR image is about **308 MB** compressed, `linux/amd64` only. Apple Silicon needs emulation. First launch depends on download speed, cache and hardware.

```bash
docker run -d --platform linux/amd64 -p 127.0.0.1:3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge:0.20.2
# http://localhost:3000/examples/showcase
```

**2. Desktop App (Homebrew · Scoop · macOS `.dmg` · Windows `.exe` · Linux `.AppImage`)**

The macOS arm64 and Windows x64 installers are **unsigned** by a verified publisher. If Gatekeeper or SmartScreen blocks launch, stop and verify the download. Use Docker or build from source if unsure.

```bash
# macOS (Homebrew Cask)
brew install --cask xixihhhh/tap/clipforge

# Windows (Scoop)
scoop bucket add xixihhhh https://github.com/xixihhhh/scoop-bucket && scoop install clipforge
```

Or download pre-built installers with FFmpeg & SQLite bundled from [GitHub Releases](https://github.com/xixihhhh/clipforge/releases/latest) — no Node.js required. New to self-hosting? Follow the click-by-click [Beginner Tutorial](TUTORIAL.en.md).

**3. Zero-Clone AI Agent MCP (`clipforge-mcp v0.6.2` — 47 tools) & Skills:**

```bash
# Connect Claude Code / Codex / Cursor / OpenClaw without cloning (verified GitHub Release tarball)
npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.20.2/clipforge-mcp-0.6.2.tgz clipforge-mcp

# Install agent skills (`clipforge-video` + `script-judges`) across 70+ hosts
npx skills add xixihhhh/clipforge
```

> Full Claude Code, Codex, Cursor, OpenClaw configs & troubleshooting live in **[install.md](install.md)** and **[mcp/README.md](mcp/README.md)**.

**4. Local Source Checkout (`pnpm` required — never `npm install`):**

```bash
git clone https://github.com/xixihhhh/clipforge.git && cd clipforge
corepack enable && pnpm install && pnpm dev
```

---

## Paid model example · Coffee ad with Seedance 2.5

Compare the **[silent local SaaS sample](public/examples/saas/demo.mp4)** with the paid, voiced reference below. Local caption edits reuse the existing footage.

**Input: one product photo + one sentence.** The 5-judge panel rewrote *"hi everyone, today I'm recommending…"* into *"this thing saved my Starbucks budget"* → one 3×3 storyboard grid locked person/room/product → one-call full film with 4 native cuts and verbatim speech:

<table>
  <tr>
    <th align="center">① Input: one product photo</th>
    <th align="center">② Auto storyboard grid (1 gen)</th>
    <th align="center">③ Output: 4-cut full film (native voice)</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="210" alt="Input: cold-brew coffee concentrate product photo"/></td>
    <td align="center"><img src="docs/videos/grid-coffee.jpg" width="210" alt="Auto-generated 3x3 storyboard grid"/></td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee-film.mp4"><img src="docs/videos/demo-coffee-preview.gif" width="210" alt="Auto-playing preview: 4-cut full film — click to watch with sound"/></a><br/><sub>▶️ Auto-preview · Click for full MP4 (sound on)</sub></td>
  </tr>
</table>

More runs from the same pipeline (Chinese talking-head & English UGC portable blender):

<table>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="100" alt="Coffee photo"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee.mp4"><img src="docs/videos/poster-coffee.jpg" width="100" alt="Chinese talking-head"/></a><br/><sub>🎙️ ZH talking-head 12s</sub></td>
    <td align="center" width="32"></td>
    <td align="center"><img src="docs/videos/input-blender.jpg" width="100" alt="Portable blender photo"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-blender-en.mp4"><img src="docs/videos/poster-blender-en.jpg" width="100" alt="English UGC talking-head"/></a><br/><sub>🌍 EN UGC talking-head 12s</sub></td>
  </tr>
</table>

---

## ✨ What's New in `v0.20.2` & Core Highlights

- **One-Click CutStudio Production Bundle Export (`v0.20.2` / `clipforge-mcp v0.6.2` — 47 tools)**: Package ClipForge storyboard clips, `video-qc` findings, C2PA 2.1 `clipforge.provenance.v1` audit manifests, and optional `TimelinePatch` edits into portable, zero-host-path `cutstudio.project.v1.json` via `src/lib/cutstudio-export.ts`, `GET/POST /api/project/[id]/export-cutstudio`, direct Export-page CutStudio button & panel, and the 47th annotated MCP tool `clipforge_export_cutstudio_bundle` (alias `export_cutstudio_bundle`, `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`) for instant multi-track director editing & NLE export in [CutStudio](https://github.com/xixihhhh/cutstudio).
- **Official Directory Readiness: 100% MCP `annotations` & 512×512 PNG Brand Icon (`v0.20.1` / `clipforge-mcp v0.6.1`)**: Completed standard MCP `ToolAnnotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) across all **46** `clipforge-mcp` tools with automated live stdio assertions; added a minimalist geometric 512×512 PNG icon at `.claude-plugin/icon.png` declared across `plugin.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, and `.cursor-plugin/plugin.json` so `claude plugin validate --strict .` passes with **0 warnings** and **0 `ICON_MISSING`**; added zero-upload playground links connecting the unified video suite.
- **Lightricks LTX-2.5 (`asOf: "2027-01-02"`), Agentic Timeline Patch & Shot-Level C2PA Provenance Audit (`v0.20.0`)**: Added `fal-ai/ltx-2.5/text-to-video/fast` (`ltx-2.5-fast`: up to 20s / 1440p / native multi-shot / Audio-to-Video) & `fal-ai/ltx-2.5/text-to-video/pro` (`ltx-2.5-pro`: up to 10s / 720p·1080p / DFR fine detail & on-screen text), non-destructive CutBridge `v0.9.0`-interoperable **Timeline Patch & Undo Engine** (`clipforge_apply_timeline_patch`), **Shot-Level C2PA Commercial Provenance Audit** (`clipforge.provenance.v1` / `clipforge_export_provenance` with `verifyProvenanceBundle()` tamper & license verification), merged IPv6 SSRF canonicalization (`#85` by `@KartikSgh`), cleared 4 `minimatch`/`tar` Dependabot alerts, and shipped **`clipforge-mcp v0.6.0` (46 MCP tools)** with **0 errors / 0 warnings**.
- **Alibaba HappyWan (45s / 70-Ref Flagship) & Frontline Model Lineup**: Added **Alibaba HappyWan / HappyWan Prime** (up to **45s** continuous shots, `480p/720p/1080p` 24fps, 30+ languages native audio, up to **70 multimodal refs**: 50 img + 10 vid + 10 aud, `videoEdit` & `videoExtend`, 25,000-char prompt) across Alibaba Bailian, fal.ai, and OpenRouter, alongside **Sand.ai MAGI-2.5** (70 refs, 1080p 25fps), **MAGI-2** (20 refs), **Seedance 2.6** (30 img + 10 vid + 10 aud), **Meta Muse Video 2** (720p 24fps `$0.08/s`), **Wan 3.0**, **Veo 3.1**, **Vidu Q3**, **Kling 4.0**, and **LTX-2** with staleness-prevention lifecycle metadata (`asOf`, `lifecycle`, `replacementModelId`).
- **OpenAI Sora Shutdown Guard (`MODEL_DEPRECATED`, 410)**: Removed retired `sora-2` / `sora-2-pro` (shut down 2026-09-24) from default `listModels()` and blocked explicit legacy calls locally with 0 outbound requests and clear migration guidance.
- **Upgraded Zero-Spend Provider Sandbox (`Settings → Offline sandbox`)**: Displays `active` / `legacy` / `deprecated` lifecycle badges and validates `sora-2` retirement guards, `muse-video-2` 720p/30s bounds, `magi-2` 20-ref caps, and `magi-2.5` 70-ref multimodal caps with 0 network calls and $0.00 spend.
- **Deterministic Video QC Gate, Standard NLE Export & `clipforge-mcp v0.6.0`**: Pure local FFmpeg QC gate (`clipforge_run_video_qc`), frame-exact OTIO 0.18 / FCPXML 1.10 / Premiere xmeml v4 export (`clipforge_export_nle_package`), **0 errors / 0 warnings** (`pnpm lint --max-warnings 0`), and **46 MCP tools**.

> Full feature tables, all 35+ curated / 200+ live models, and CLI reference: **[docs/FEATURES.md](docs/FEATURES.md)**
> Full `v0.8.90–v0.20.2` release history: **[docs/CHANGELOG-SUMMARY.md](docs/CHANGELOG-SUMMARY.md)** · **[v0.20.2 Release Notes](docs/releases/v0.20.2.md)**

| Capability | Why It Matters |
|---|---|
| 🚀 **Free / AI Dual Path ($0 or BYOK)** | Revise local captions for free. External APIs may charge for scripts, images, speech and video. Check provider rates and use the **720p** default, `spendCapUsd` and `dryRun` where supported. |
| 🔒 **Product Fidelity & 15–30s Hero Shot** | Image-to-image locks your real SKU (`GPT Image 2`, `GPT Image 2.6 Flare`, `Seedream 5.0`); 3×3 grid + 4-view presenter sheets feed **Seedance 2.5 / Wan 3.0 / MiniMax H3** for native-cut Hero Shots. |
| 🎙️ **5 Next-Gen Local TTS + Lip-Sync + Foley** | Zero-API-cost **IndexTTS-2.5**, **Qwen3-TTS**, **Kokoro-FastAPI**, **CosyVoice 2/3**, **MOSS-TTS-Nano** + SKU pronunciation dict; unified cloud/local **digital-human lip-sync** (`30–90s+` & dub re-sync); opt-in **MMAudio / HunyuanVideo-Foley** SFX. |
| 🖥️ **WanGP (6–12 GB VRAM) + 4 ComfyUI Packs** | Run quantized `int8`/`fp8` workflows locally at $0 cloud cost — bundled [`workflows/comfyui/`](workflows/comfyui/) covers cutout-relight, virtual try-on, VACE product video & InfiniteTalk lip-sync; plus **Custom Relay Passthrough & 1-Click Probe (`#59`)**. |
| 🏷️ **10 Kinetic Overlay Cards + Depth Matte** | Deterministic SVG→PNG overlays (`price-drop-slam`, `live-comment-box`, `ticking-checklist`, `tactile-receipt`, `before-after-wipe` + 5 core cards) with 3-layer foreground depth matte & zero AI text hallucination — **[preview live](https://xixihhhh.github.io/clipforge/gallery.html)**. |
| 🔬 **Beat-Sync, Viral DNA, VLM Critic & `review.html`** | Pure-FFmpeg beat-sync snapping, forensic **`VIDEO.md`** + brand-safe Depth/Pose control plans, post-compose **VLM critic** ($0 auto-reposition vs bounded repair), and an offline ZIP containing **`review.html`** and the MP4. |
| 📦 **N×M Variant Matrix & NLE Handoff** | Compile `Hook × Voice × Language × CTA` test matrices under a hard budget cap; export **Jianying Pro / CapCut Desktop drafts**, **OTIO / EDL / CSV** timelines with WAV stems, and draft-by-default **Postiz / `social-auto-upload`** publishing. |
| 🚦 **Compliance & Security by Default** | GB 45438-2025 explicit + implicit AIGC labels, ad-law banned-term scan, off-site QR guard, real-vs-AI ratio meter, Next.js `16.4.6` + `sharp >= 0.35.6`, SSRF & SVG hardening ([SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md)). |

### UI Preview

| Studio · Free vs AI Fork | Script Gate · Check the quote | Director Mode · 391 Recipes |
|:---:|:---:|:---:|
| ![Studio](docs/screenshots/01-home.en.png) | ![Script gate](docs/screenshots/04-script.en.png) | ![Director form](docs/screenshots/03-new.en.png) |
| **Compose · TTS / Captions / Overlays** | **Export · Multi-Platform** | **Batch & Variant Matrix** |
| ![Compose](docs/screenshots/04b-video.en.png) | ![Export](docs/screenshots/05-export.en.png) | ![Batch](docs/screenshots/06-batch.en.png) |

---

## ✅ Compliance & Model Highlights

**Compliance on by default (zero config):**
- **Dual AIGC Labeling (GB 45438-2025)**: burns a default-on opening badge (≥2s) and writes implicit file metadata + copy-ready disclosure copy.
- **Pre-Publish Throttle & Ad-Law Gate (`clipforge gate --strict`)**: scans superlatives, medical/efficacy claims, and false urgency with concrete rewrite hints; blocks off-site QR on Douyin by default; meters duration-weighted real-vs-AI footage ratio.
- **Spend & Security Hardening**: default **720p** (avoids ~4.5× 1080p upscaling surprises), `spendCapUsd` / `dryRun` pre-checks, SSRF-guarded URL persistence (`redirect: "error"`), SVG upload blocking, and shell-free FFmpeg execution.

**Flagship models & local engines** (full 35+ curated / 200+ dynamic catalog in [docs/FEATURES.md](docs/FEATURES.md)):

| Category | Curated Highlights | Platforms / Local |
|---|---|---|
| **Video & Hero Shot** | **Seedance 2.5** (4–30s native speech), **Wan 3.0 / Prime** (~$0.04/s), **MiniMax H3** (2K stereo), Kling O3, Veo 3.1 | Atlas Cloud, fal.ai, ImagineArt, [lxmone.xyz](https://lxmone.xyz), Volcengine, Bailian, Replicate, Custom Relay (`#59`), **Local WanGP / ComfyUI / LTX-2.5** |
| **Product-Faithful Image** | **GPT Image 2.6 Flare**, **GPT Image 2** (+edit), **ImagineArt 2.0** (+edit), Seedream 5.0 Lite, Nano Banana 2, FLUX.2 Pro | Atlas Cloud, fal.ai, ImagineArt, [lxmone.xyz](https://lxmone.xyz), OpenAI, Volcengine, SiliconFlow |
| **TTS, Lip-Sync & Foley** | **Edge TTS** (`zh/en/ja/ko/es/fr/de`, 403 retry), **IndexTTS-2.5**, **Qwen3-TTS**, **Kokoro**, **CosyVoice 2/3**, **MOSS-TTS-Nano**, **InfiniteTalk**, **MMAudio** | Built-in keyless, local $0 GPU/CPU, fal.ai & Atlas Cloud |

**lxmone.xyz** is an optional third-party image and video provider, disabled by default. Bring your own key (BYOK) to enable it. Keys go only to `https://lxmone.xyz/v1`. Generation may incur charges. Check model access, rates and data terms with the provider. ClipForge has not independently verified paid generation or service availability.

> **Stack**: Next.js 16 · React 19 · TypeScript 6 (strict) · Tailwind CSS 4 · SQLite + Drizzle ORM · FFmpeg · `sharp >= 0.35.6` · Vitest (1,500+ tests) · Electron + Docker CI.

---

## 🆚 Comparison: Outsourcing & Similar Tools vs ClipForge

| Dimension | **ClipForge** | Traditional OSS Stitchers | Commercial AI Video SaaS | Manual Editors / Outsourcing |
|---|:---:|:---:|:---:|:---:|
| **Photo-faithful product** | ✅ Image-to-image SKU lock | ❌ Stock only, SKU absent | ⚠️ Partial, model-dependent | ➖ Manual compositing |
| **Moving shots & Hero Shot** | ✅ i2v + 15–30s native-audio Hero Shot + local WanGP/ComfyUI | ❌ Slideshow / stock cuts | ✅ Cloud-only i2v | ➖ Shoot + edit (1–3 days) |
| **Voice, Lip-Sync & Scripts** | ✅ 5-judge panel, 10 styles, Edge + 5 local TTS, cloud/local lip-sync | ❌ Single narrator | ⚠️ Avatar templates | ❌ Manual recording |
| **Kinetic Cards & N×M Matrix** | ✅ 10 code cards + depth matte + budget-capped N×M matrix | ❌ | ⚠️ Locked templates | ➖ Manual keyframing |
| **Compliance & Spend Guard** | ✅ GB 45438 AIGC + Ad-Law scan + 720p default + `spendCapUsd` | ❌ | ❌ Overseas-only | ⚠️ Human memory |
| **Cost, Privacy & NLE Handoff** | ✅ **Free local caption edits**, AGPL-3.0 local, Jianying/CapCut/OTIO/EDL | ✅ Local | ❌ Per-video fees / watermark / cloud | ❌ High per-video cost |
| **Agent Ecosystem** | ✅ `clipforge-mcp` (47 tools) + CLI + Claude/Codex/Cursor/OpenClaw plugins | ⚠️ Limited API | ⚠️ Limited API | ❌ |

---

## 🧩 Open AI Video Suite Flywheel (`shot-manifest.json` v1.0)

ClipForge is part of the **Open AI Video Suite** — three open-source tools sharing one portable, absolute-path-free **`shot-manifest.json` v1.0** contract (`tracks[].kind ∈ {"video","audio","subtitle","overlay"}`, visual shots only in `shots[]`):

```mermaid
flowchart LR
  HC["✂️ HotClip<br/>Long Video → Viral Clips<br/>(Podcasts / Livestreams)"]
  DM["🎭 Dramake<br/>Idea / Novel → Storyboard<br/>(Character Bible + Dialogue)"]
  CF["🎬 ClipForge<br/>Commerce Factory<br/>(Hero Shot · Overlays · TTS · Lip-Sync)"]
  OUT["📦 Deliverables<br/>MP4 · N×M Matrix · review.html<br/>Jianying / CapCut · OTIO / EDL"]

  HC -- "shot-manifest.json v1.0<br/>(highlight cuts + word timings)" --> CF
  DM -- "shot-manifest.json v1.0<br/>(scenes + prompts + dialogue)" --> CF
  CF -- "shot-manifest.json v1.0<br/>(re-cut / remix round-trip)" --> HC
  CF --> OUT
```

| Project | Role | Entry Point |
|---|---|---|
| 🌐 [**Open AI Video Suite Hub**](https://xixihhhh.github.io/) | Unified overview, workflows & schema docs | [xixihhhh.github.io](https://xixihhhh.github.io/) |
| ✂️ [**HotClip**](https://github.com/xixihhhh/hotclip) | 100% local AI long-video viral clipper | Podcasts / livestreams → vertical clips + `shot-manifest.json` |
| 🎭 [**Dramake**](https://github.com/xixihhhh/ai-short-drama-skill) | Director-level AI short-drama Agent Skill | Ideas / scripts → character sheets + storyboards + `shot-manifest.json` |
| 🎬 **ClipForge** (this repo) | E-commerce & short-video production factory | Product / URL / topic / manifest → MP4s, variants, `review.html` & NLE drafts |

**Companion Open-Source DevTools (`shot-manifest.json` v1.0 native):**
- 🛡️ [**MuxGate**](https://github.com/xixihhhh/muxgate) ([Website](https://xixihhhh.github.io/muxgate/)) — Single static Go media gateway with **zero double-billing SHA-256 dedup cache**, **auto-mirror asset vault**, `shot-manifest.json` batch engine & **hard USD budget circuit breaker** for Seedance / Kling / Wan / Veo (`brew install xixihhhh/tap/muxgate`).
- 🎞️ [**CutBridge**](https://github.com/xixihhhh/cutbridge) ([Website](https://xixihhhh.github.io/cutbridge/)) — Bidirectional converter for **`shot-manifest.json` ↔ DaVinci Resolve (FCPXML v1.10) / Premiere Pro / CapCut & Jianying / OTIO** + visual timeline `git diff` & 8-rule pre-delivery linter ([CLI](https://github.com/xixihhhh/cutbridge#readme)).

---

## ❓ Quick FAQ

- **What works without an API key?** The bundled examples and local caption revisions. New cloud-generated shots, scripts and voices can incur separate fees.
- **Where is my data?** Files go to the ClipForge instance you use. A server receives your uploads. Optional online services receive the inputs needed for each request. See [PRIVACY.md](PRIVACY.md).
- **Can I keep editing in Jianying Pro / CapCut / Premiere / DaVinci?** Yes — export editable Jianying/CapCut drafts (`clipforge_export_jianying_draft`) or OTIO/EDL/CSV timelines with rhythm markers, captions, and separated WAV stems.
- **How do I connect Claude Code, Codex, Cursor, or OpenClaw?** Follow **[install.md](install.md)** or run `npx skills add xixihhhh/clipforge` + the verified GitHub Release tarball in [mcp/README.md](mcp/README.md).
- **Which platforms and languages are supported?** TikTok Shop / Reels / Shorts (9:16), Xiaohongshu (3:4), Douyin, Kuaishou, WeChat Channels; free TTS & dubbing across **`zh / en / ja / ko / es / fr / de`**; bilingual EN / 中文 UI.

---

## 🗺️ Roadmap & Contributing

**Shipped (`v0.20.2`)**: 5-judge script panel · 10 clouds (incl. OpenRouter and **ImagineArt 2.0 & Seedance 2.5**, `#67`) + custom relay probe + WanGP/4 ComfyUI packs · 15–30s Hero Shot · 5 local TTS + SKU dict · cloud/local lip-sync · Foley SFX · 10 kinetic overlay cards + 3-layer depth matte · beat-sync · forensic `VIDEO.md` · VLM critic · offline `review.html` · N×M variant matrix · Jianying/CapCut/OTIO/EDL + **CutStudio `cutstudio.project.v1.json`** · canonical `shot-manifest.json` v1.0 · `clipforge-mcp v0.6.2` (47 annotated tools) · universal agent plugins + 512×512 icon + `install.md` · 0 Critical / 0 High security advisories + weekly audit · 5-language READMEs + Homebrew/Scoop · Desktop + Docker + Node 24 / Windows CI.

**Up Next**:
- [ ] In-app multi-track visual timeline editor (dialogue / BGM / SFX / overlays / captions)
- [ ] In-app visual region mask editor for localized shot repairs

Contributions are welcome! Read **[CONTRIBUTING.md](CONTRIBUTING.md)** (includes the 10-point provider checklist), **[docs/CONTRIBUTING-PROVIDERS.md](docs/CONTRIBUTING-PROVIDERS.md)**, **[SECURITY.md](SECURITY.md)**, and **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)**.

---

## ⭐ Star History

<a href="https://www.star-history.com/#xixihhhh/clipforge&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=xixihhhh/clipforge&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=xixihhhh/clipforge&type=Date" />
    <img alt="ClipForge Star History Chart" src="https://api.star-history.com/svg?repos=xixihhhh/clipforge&type=Date" width="760" />
  </picture>
</a>

---

## License

[AGPL-3.0-only](LICENSE) © 2026 xixihhhh — modifications and SaaS redistributions must remain open source with attribution.

<sub>ClipForge is an independent open-source project unaffiliated with TikTok, Douyin, Kuaishou, Xiaohongshu, CapCut, Jianying, YouTube, OpenAI, Microsoft, or any listed model provider.</sub>
