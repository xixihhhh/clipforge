<p align="center"><img src="docs/banner.en.png" alt="ClipForge — open-source AI e-commerce short-video generator: turn one product photo into a TikTok Shop / Reels / Shorts / Douyin ad that sells" width="820"/></p>

<div align="center">

**[English](README.md) | [简体中文](README.zh-CN.md)**

</div>

# ClipForge — Open-source AI shopping-video maker ｜ One product photo, an auto-generated video that sells

> **Turn one product photo into a short video that actually converts.** Upload a product image → AI extracts selling points · writes the script · **locks your product so it never gets distorted** · adds voiceover + subtitles + code-rendered e-commerce overlay cards + BGM → in tens of seconds you get a video ready to post to **TikTok Shop / Reels / Shorts / Douyin / Kuaishou / Xiaohongshu**, an **N×M A/B variant matrix**, or an **editable Jianying / CapCut draft**. **One person, dozens of videos a day · 0-cost batch production · open-source, no watermark.**
>
> <sub>📌 Formerly 『**带货剪手** / daihuo-jianshou』— repo · stars · history all carried over; also does "one-sentence topic → video" for any non-commerce subject.</sub>

<p align="center"><strong>🌐 Website: <a href="https://xixihhhh.github.io/clipforge/en.html">xixihhhh.github.io/clipforge</a></strong> — see what ClipForge can sell for you in 30 seconds</p>

<p align="center"><strong>🧑‍🎓 First time here? Start with the 👉 <a href="TUTORIAL.en.md">beginner tutorial (every step spelled out)</a></strong> · <a href="TUTORIAL.md">中文教程</a><br/><sub>Install · add one key · your first free video in 3 minutes · troubleshooting table · where your data lives</sub></p>

<p align="center">
  <img src="https://github.com/xixihhhh/clipforge/actions/workflows/ci.yml/badge.svg" alt="CI" />
  <img src="https://img.shields.io/badge/License-AGPL%20v3-blue?style=flat-square" alt="License: AGPL v3" />
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/Tailwind-4-06B6D4?style=flat-square&logo=tailwindcss" alt="Tailwind CSS 4" />
  <img src="https://img.shields.io/badge/FFmpeg-compositing-007808?style=flat-square&logo=ffmpeg" alt="FFmpeg" />
  <img src="https://img.shields.io/badge/AI-multi--model-FF6F00?style=flat-square" alt="AI Multi-Model" />
  <img src="https://img.shields.io/badge/MCP-clipforge--mcp%20v0.2.0-7C3AED?style=flat-square" alt="clipforge-mcp v0.2.0" />
  <a href="https://skills.sh/xixihhhh/clipforge"><img src="https://skills.sh/b/xixihhhh/clipforge" alt="Agent Skill installs" /></a>
</p>

---

## 🔥 What's New in `v0.12.0`

- 🔌 **Custom Video Relay Passthrough & 1-Click Endpoint Probe (resolves `#59`) + Resilient Free TTS**: connect any custom video relay or OpenAI-compatible proxy gateway and run a **non-destructive 1-click probe** (`POST /api/settings/probe-video-relay` / MCP `clipforge_probe_video_relay`) to verify `/models` and payload shapes before spending a cent. Free voiceover now includes **Edge TTS 403 version-rotation retry** plus **ZH/EN local TTS fallback** (**KittenTTS 2 Mini** / local fallback) and **FR/DE dubbing** (`zh/en/ja/ko/es/fr/de`).
- 🧪 **1-Reference → N×M A/B Variant Matrix Compiler**: expand one validated video or reference cut into a labeled testing matrix across **`Hook × Voice × Language × CTA`** (`POST /api/project/:id/variant-matrix` / MCP `clipforge_compile_variant_matrix`), with **dry-run default (`dryRun: true`)** and hard **`budgetCapUsd` budget guards** so you preview counts and cost before rendering.
- 🏷️ **5 Deterministic Code-Rendered E-Commerce Overlay Cards**: eliminate AI-garbled prices and specs with 5 safe-zone-aware programmatic cards — **`price-drop`**, **`spec-bullets`**, **`before-after`**, **`countdown-bar`**, and **`cta-pill`** (inspectable locally via `clipforge_list_ecommerce_overlay_presets`).
- 🎬 **Omnimodal 15–30s Hero Shot + Local ComfyUI / LTX-2.5 + GPT Image 2.6 Flare**: single-call 15–30s native-audio Hero Shot mode (**Seedance 2.5 / Wan 3.0 / MiniMax H3**), **`GPT Image 2.6 Flare`** on fal.ai for high-craft product keyframes, and a **Local ComfyUI / LTX-2.5** adapter for $0-cloud-cost local video generation.
- ✂️ **Jianying / CapCut Editable Draft Export + Cross-Repo `shot-manifest.json` v1.0 Flywheel**: export editable **Jianying Pro / CapCut Desktop** drafts (`POST /api/project/:id/export-jianying` / MCP `clipforge_export_jianying_draft`) preserving timeline cuts, separate subtitle tracks, and audio stems. Unified **`shot-manifest.json` v1.0** connects [**HotClip**](https://github.com/xixihhhh/hotclip) ↔ [**Dramake** (`ai-short-drama-skill`)](https://github.com/xixihhhh/ai-short-drama-skill) ↔ **ClipForge** end to end.
- 🤖 **Zero-Clone `clipforge-mcp v0.2.0` + `.clawhub` + `.claude-plugin` + `.agents/plugins`**: connect Claude Code, Codex, Cursor, Claude Desktop, Antigravity, and OpenClaw with zero repo cloning via the GitHub Release tarball (`npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.12.0/clipforge-mcp-0.2.0.tgz clipforge-mcp`; short `npx -y clipforge-mcp` will work once published to npm) — 36 MCP tools, native [`.clawhub/manifest.json`](.clawhub/manifest.json), [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json), and [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json).

> **Reference cut editor (`v0.11.x`)** · Preserve source cuts, compare each reference frame to a product shot, lock shots, and fork an editable A/B version. [v0.11.0 guide](docs/releases/v0.11.0.md) · [v0.11.1 workstation](docs/releases/v0.11.1.md) · [v0.11.2 full-film pricing](docs/releases/v0.11.2.md)

![Reference edit workstation with source and program monitors, shot timeline and inspector](docs/releases/images/v0.11.1-reference-editor.png)

## ✨ Why ClipForge

| Exclusive | In one line |
|---|---|
| 🚀 **Two paths to a finished video** | Render at $0 with free stock, resilient Edge/local TTS, and local compose — or confirm the price before AI generation (or run local ComfyUI / LTX-2.5) |
| 🧭 **Easy / Director modes** | One-tap automation for beginners; storyboard, model, cost, version, and repair controls for pros |
| 🧬 **Cross-shot consistency & Hero Shot** | Character, product, and previous-tail references adapt per model; 15–30s omnimodal Hero Shot syncs dialogue & ambience in one call |
| 🏷️ **Code-rendered overlay cards** | 5 deterministic cards (`price-drop`, `spec-bullets`, `before-after`, `countdown-bar`, `cta-pill`) — crisp typography, zero AI text hallucination |
| 🔬 **Repair only the bad segment** | Keep every take; QC timestamps a precise retake, and spending needs confirmation |
| 🎬 **Generate, edit & hand off** | Real image-to-video, local word-level transcript editing, plus **Jianying / CapCut** draft & OTIO / EDL / CSV exports |
| 🛡️ **Protected spending** | Dry-run variant matrix with budget cap, relay endpoint probe (`#59`), task recovery, and pre-spend confirmation |
| 📦 **Built to scale** | 391 templates, N×M Variant Matrix (`Hook × Voice × Language × CTA`), trend picks, viral replication, and batch production |
| 🚦 **Compliance by default** | AIGC labels, banned-ad-term scanning, and publish checks ship enabled |
| 🤖 **Agent-native ecosystem** | Zero-clone `clipforge-mcp` (`v0.2.0` Release tarball), CLI, `.clawhub`, `.claude-plugin`, `.agents/plugins`, and `shot-manifest.json` v1.0 |

- **[Framing and platform export](docs/platform-framing.md)**: pin a finished version, preview blur / black padding / positioned crop, then export to selected destinations. Local processing with cancellation and per-platform retry, shared by Web / CLI / MCP.

<details>
<summary><b>📖 Optional: full feature and release details</b></summary>

- 📁 **[Local material library (v0.9.3)](docs/local-materials.md)**: batch-upload your images and videos, deduplicate identical content, edit names and tags, search and preview, then assign materials to shots. Fill empty shots using only the current project's library; earlier takes are retained, and uploads can be cancelled or retried.

- 🎞️ **One-tap full film (15–30s Hero Shot)**: before generation costs a cent, five narrow judges (pacing / spoken voice / freshness / structure / visual) tear the lines per shot and produce length-preserving rewrites, applied in one click (also a standalone [script-judges skill](skills/script-judges/SKILL.md)); the **storyboard grid** paints ≤9 shots into one 3x3 image — person, outfit, room and light physically consistent — auto-cropped into per-shot keyframes; all keyframes then ride one omnimodal reference-to-video call (**Seedance 2.5 / Wan 3.0 / MiniMax H3**) into a complete 15–30s Hero Shot — native cuts, lines spoken verbatim, continuous audio (real-product samples below).
- 🎬 **Real moving shots**: i2v + keyframe-chained seamless transitions; 18 named camera presets per shot with Mix two-preset overlays; 8 one-click visual looks; redo any shot keeping its keyframe.
- 🎭 **Mini-drama selling**: ten script styles across four forms with a free voice per character; six built-in ordinary-person presenters + a real-face constraint; UGC realism trio — spoken-not-written lines (hooks start mid-conversation, no punchline endings), named-light lived-in first frames, behavior beats rotating per talking shot.
- 🧭 **Two-mode workspace**: a persistent sidebar (home/projects/products/presenters — one logo, one language toggle) with an Easy ⇄ Director switch at the bottom. Easy mode runs hands-off from the workspace: script → free stock visuals → free voice-over & compose → straight to the finished video, with a single progress card in between; Director mode reveals the storyboard, the director desk (presenter/look/motion intensity), the 3x3 grid and per-shot camera tools.
- 🧠 **Intelligent production system (v0.8.93)**: ① Director mode gains one production console for the nine-stage workflow, execution location, billing status, real model-price ranges, time estimates, and goal-based model routing; applying a recommendation changes the real default video model, while unknown prices stay honest ranges. ② Project-level structured intent and a visual bible compile into actual image and image-to-video prompts, carrying character/product/outfit/environment/lighting anchors across shots and blocking explicit forbidden changes before a paid request. ③ The media-analysis workspace reads subjects, light, palette, composition, camera motion, and pacing from any image/video, derives a reusable prompt, and saves the finding into a project. ④ Scripts, assets, cloud tasks, compositions, and manual snapshots form one version tree; failures are classified into auth/parameter/moderation/input-limit/media/detached-task recovery paths. ⑤ Instant preview reuses the real local 720p / veryfast / CRF26 compose tier without regenerating AI assets; finished-video QC turns black/frozen frames, silence, loudness, and spec drift into a repair plan, with confirmed free recomposition and no silent paid reruns.
- 🔬 **Shot quality gate (v0.8.98)**: every generated take remains available. Per-shot review scores visible evidence across visual fidelity, temporal coherence, script alignment, subject identity, action binding, continuity, and text; only the candidate a human accepts becomes the real compose input. Project-local acceptance history improves model routing, while regeneration or model switching is suggested but never purchased automatically.
- 🧬 **Adaptive shot conditioning (v0.8.99)**: each shot compiles its keyframe, character sheet, product image, and previous real tail frame into the strongest reference pack the selected model can accept. Capable models generate exact dialogue, lip sync, ambience, and object sounds together; others fall back before spending to keyframes or post voice. Every take records its real anchor count, audio path, and capability fallback for inspection in the quality gate.
- 🩺 **Precision shot repair (v0.9.0)**: quality evidence becomes a bounded retake window with optional timed identity, product, composition, or continuity anchors. Preview the real window, billed model duration, price, and fallbacks before confirming; ClipForge generates only that segment, splices it into the untouched source while preserving source audio, keeps the original take, and can resume local finalization after a remote task completes.
- 🎚️ **Cut continuity & local mastering (v0.9.1)**: samples both sides of real splice points and reports time-specific, inspectable exposure, chroma, and saturation deltas, plus whole-film EBU R128 loudness. Analysis is the default and calls no model. When explicitly selected, two-pass loudness normalization or temporal deflicker creates a new master version without overwriting the source; deflicker is never enabled automatically.
- 🧾 **Reliable edit queue and caption corrections**: name and batch-preview clips, track progress, cancel individual renders, and retry immutable saved plans after interruption. Search long transcripts with bounded sections and playback location; versioned phrase corrections flow into captions. [Details](docs/transcript-reliability.md).
- 🧪 **Local ASR quality checks**: timestamp-capable Tiny / Base / Small weights with a repeatable local CER, timing and memory benchmark. Small is optional; the lightweight default remains. [Evaluation](docs/asr-quality.md).
- ✂️ **Clip workbench**: find sections in transcribed footage by spoken phrase and target duration, preview source excerpts, then keep a selected or manually entered range. Undo, retimed captions, and NLE exports share the same range across the web app, CLI and MCP. Runs locally with existing transcripts; no new model needed. [Guide](docs/transcript-clips.md).
- ✂️ **Long-form text editing (v0.8.97)**: bounded-memory local transcription now handles up to two hours with cancel/resume checkpoints. Remove words to remove video, review diffs and versions, then hand editable Jianying / CapCut / OTIO / EDL / CSV timelines to a professional NLE. Sources and earlier transcripts remain untouched.
- 🚦 **Free / AI dual path**: creation asks exactly two questions — how the visuals get made (🆓 free quick cut, $0 in ~2 min / ✨ AI-generated film, per-second cost printed right on the option) and the format (smart pick / talking presenter with your own presenter / mini drama / graphic montage). The free path runs fully hands-off; the AI path treats the free script as a text-level confirmation gate — read the voice-over, click "Generate with AI" once, and the grid-locked storyboard → one-call film (native cuts + spoken lines) runs automatically. Open-source BYOK: usage is billed by your chosen model platform; ClipForge itself stays free.
- ⚖️ **Easy mode, full quality**: hands-off removes the operating, not the quality features. All five one-tap chains (web free quick cut / AI film / batch / CLI create / MCP create_video) automatically run the judge panel before any footage or generation money — judges tear the lines apart and length-preserving rewrites are applied in place (the report stays visible in the editor; no LLM configured → silently skipped, never blocking the chain). On the AI path, a presenter picked without a reference sheet gets their four-view sheet generated on the spot and saved back to the library for reuse across videos; the one-tap film's timecoded prompt carries each shot's camera move.
- 🎭 **Realism kit (built to kill the "obviously AI" look)**: ① a "real" look family — phone raw / front-cam selfie (26mm edge distortion, arm in frame) / propped static — with the camera-identity opener injected at the FRONT of the video prompt where tokens weigh most; ② voice grounding on by default — TTS narration passes a phone-mic band + AGC-style compression + light exciter chain, with a room-tone bed under the whole timeline so gaps never drop to digital silence (measured: -91dB → -58dB between sentences; native model voices are never touched); ③ three native-feel layers: walking strength (micro-rotation), lens halation, and a platform-transcode look (720p generational loss + CRF27); ④ the one-tap film prompt adopts Seedance 2.5's official syntax — `{}` dialogue brackets, an up-front reference-mapping + keyframe-order declaration, the official no-captions/no-bgm negative channel, and a dialogue-density check against lip-sync drift.
- 🪝 **Attention upgrade (how commerce videos keep people watching)**: 16 hook patterns including six trust/social-proof types — confession, honest-flaw opener, elimination haul, cost math, comment reply, hype-confirm; retention-and-conversion hard rules (product visible in the first 3 seconds, mandatory mid-video re-hook at 40–60% for scripts over 20s, dual CTA placement at ~70% + final shot, tiered soft urgency); plus a comment-ops kit (pinned self-Q&A + objection reply templates, no fake seeded comments).
- 👤 **Presenter library · multi-view sheets**: build multiple presenter personas (name / persona / appearance / voice) in Settings and generate a front / side / back / close-up reference sheet in one shot — physically the same person; pick the presenter on the assets page and the storyboard grid + one-tap film anchor to the sheet (@Image1 identity reference), keeping the same face across shots and across videos.
- 🎁 **Ad templates**: 391 commerce recipes (Turntable Hero / Factory Story / Egg-Drop Proof / Sassy Granfluencer…) from 3C to travel deals, browsable across six groups; product-aware recommendations plus ✨AI-custom recipes; one click pre-fills script style + camera plan + look + caption/BGM, all still editable; recipes travel — save to "My templates", export/import JSON, pack sharing, fork via "Edit recipe".
- 🔥 **What to post today**: live Douyin hot search (Toutiao fallback; Google Trends on the English UI), filterable by category; tap to prefill a one-sentence video or jump into viral-clone; 📅 persona picker + cron recipe = hands-free daily machine. No key, no login.
- 🔁 **Viral replication**: ffmpeg detects the reference's real scene cuts into a rhythm skeleton, the script matches its shot count and durations; ≤15s references can one-shot replicate via Seedance reference-to-video.
- 🔁 **Server-side pipeline & breakpoint resume (v0.8.92)**: persistent server-side runs (`pipeline_runs` / `batch_jobs`) survive tab close or restart, offering "resume from breakpoint" without re-running completed stages.
- 🔔 **Global task center**: monitor pipelines, renders, cloud tasks and every active batch across projects. [Task recovery & model selection](docs/task-recovery.md).
- 🖼 **Works feed & posters (v0.8.92)**: local first-frame posters (never expiring URLs) + cross-project Works feed.
- 🧩 **Infinite Canvas**: [canvas plugin](integrations/infinite-canvas/) — product images in, finished video back as a canvas node for further remixing.
- 🎚️ **Editing handoff upgrade (v0.9.5)**: adjustable BGM level and voice ducking; transcript edit plans support JSON import, batch OTIO/EDL/CSV export, rhythm markers and an editable caption track; composition sidecars expose A1/A2/A3 audio mappings with optional dialogue/BGM WAV stems.
- 💸 **Resolution spend protection (v0.9.4)**: native 1080p vs `1080p-sr` pricing verified; default resolution set to **720p**; estimated spend shown by resolution multiplier with hard per-run budget cap and script-duration guard.

</details>

## 🧩 Cross-Repo Ecosystem (`shot-manifest.json` v1.0 Flywheel)

ClipForge shares the portable **`shot-manifest.json` v1.0** schema with two sister open-source projects by the same author — pick the entry point that matches your raw material:

| Project | Role | Handoff via `shot-manifest.json` v1.0 |
|---|---|---|
| ✂️ [**HotClip**](https://github.com/xixihhhh/hotclip) | AI long-video clipper (podcasts / livestreams → viral vertical clips, 100% local) | Exports highlight cuts + word timings → into ClipForge for e-commerce overlay cards, dubbing, N×M variants & Jianying drafts |
| 🎭 [**Dramake**](https://github.com/xixihhhh/ai-short-drama-skill) | Director-level AI short-drama Agent Skill (`npx skills add xixihhhh/ai-short-drama-skill --skill dramake`) | Exports character bibles + storyboards → into ClipForge for 15–30s Hero Shot generation, voice grounding & release gating |
| 🎬 **ClipForge** (this repo) | Product / topic / manifest → finished videos, N×M A/B variants & editable NLE drafts | Renders final MP4s, multi-platform framing, Jianying/CapCut drafts, OTIO/EDL/CSV & `shot-manifest.json` |

Want higher quality? Add one key: a single interface aggregates **7 cloud platforms + custom relays + local ComfyUI/LTX-2.5**, 35+ curated models (**GPT Image 2 / GPT Image 2.6 Flare / Seedance 2.5 / Wan 3.0 / MiniMax H3 / Kling O3 / Veo 3.1…**), plus **200+ video models dynamically discovered** from the whole Atlas catalog — new models show up without upgrading the app. Self-hosted, open-source (AGPL-3.0) — your data never leaves your machine.

## 🎬 Sample: one product photo in, a postable video out (Seedance 2.5 field test)

**The input is just the product photo below plus a one-sentence request.** Script, storyboard, visuals and voice are all generated by ClipForge: the judge panel tears up the "hi everyone" draft lines → one storyboard-grid generation locks the person/scene/product → one-tap full film:

<table>
  <tr>
    <th align="center">① Input: one product photo</th>
    <th align="center">② Auto storyboard grid (one generation)</th>
    <th align="center">③ Output: one-tap full film (4 cuts · own voice)</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="210" alt="Input: cold-brew coffee concentrate product photo"/></td>
    <td align="center"><img src="docs/videos/grid-coffee.jpg" width="210" alt="Auto-generated storyboard grid: 9 shots, same person/room/light"/></td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee-film.mp4"><img src="docs/videos/poster-coffee-film.jpg" width="210" alt="Click to play: 4-cut full film"/></a><br/><sub>▶️ Click to play (sound on)</sub></td>
  </tr>
</table>

The lines aren't templated either — the judge panel rewrote the draft's "hi everyone, today I'm recommending…" into the film's *"this thing saved my Starbucks budget"* (Chinese VO); the film's 4 shots (talking hook → pour → sip → box reveal) are cut natively in a single generation, with the lines spoken verbatim in the character's own voice.

Two more outputs from the same pipeline (input → output):

<table>
  <tr>
    <td align="center"><img src="docs/videos/input-coffee.jpg" width="110" alt="The same coffee product photo"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-coffee.mp4"><img src="docs/videos/poster-coffee.jpg" width="110" alt="Click to play: Chinese talking-head"/></a><br/><sub>🎙️ Chinese talking-head, 12s</sub></td>
    <td align="center" width="40"></td>
    <td align="center"><img src="docs/videos/input-blender.jpg" width="110" alt="Input: portable blender product photo"/></td>
    <td align="center">→</td>
    <td align="center"><a href="https://xixihhhh.github.io/clipforge/videos/demo-blender-en.mp4"><img src="docs/videos/poster-blender-en.jpg" width="110" alt="Click to play: English UGC talking-head"/></a><br/><sub>🌍 English UGC talking-head, 12s</sub></td>
  </tr>
</table>

Voices, dialogue and lip-sync are native model output, untouched; they autoplay on the <a href="https://xixihhhh.github.io/clipforge/en.html">website</a>.

## 🚀 Run it in 30 seconds

**Option A — Docker (fastest self-host):**

```bash
docker run -d -p 3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge
```

Open `http://localhost:3000` — **render your first video with no key at all** (free stock + resilient Edge/local voiceover).

**Option B — Desktop App (no Node / FFmpeg install needed):**

Download pre-built **macOS (`.dmg`)**, **Windows (`.exe`)**, or **Linux (`.AppImage`)** installers from [GitHub Releases](https://github.com/xixihhhh/clipforge/releases) — automatically built and published by CI on every release with FFmpeg and SQLite bundled.

**Option C — Zero-Clone Agent MCP (`clipforge-mcp v0.2.0`):**

```bash
# Connect Claude Code / Codex / Cursor / OpenClaw with zero repo cloning (GitHub Release tarball)
npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.12.0/clipforge-mcp-0.2.0.tgz clipforge-mcp
# (Shorter `npx -y clipforge-mcp` will work once published to npm)
```

See [Quick start](#quick-start) for local dev and [mcp/README.md](mcp/README.md) for Claude Code, Codex, Cursor, and OpenClaw configs.

> 🧑‍🎓 **Not a developer?** Don't start here — read the [**beginner tutorial**](TUTORIAL.en.md): from downloading the desktop app to your first video, every click spelled out.

## UI preview

| Studio · free-vs-AI fork | Script gate · one paid click | Advanced form (Director) |
|:---:|:---:|:---:|
| ![Studio](docs/screenshots/01-home.en.png) | ![Script ready](docs/screenshots/04-script.en.png) | ![Advanced form](docs/screenshots/03-new.en.png) |
| **Compose · voiceover/subtitles/BGM** | **Export · multi-platform** | **Batch production** |
| ![Compose](docs/screenshots/04b-video.en.png) | ![Export](docs/screenshots/05-export.en.png) | ![Batch](docs/screenshots/06-batch.en.png) |

> Top-left is the whole creation flow: photo / URL / topic → pick a path (🆓 free quick cut at $0 / ✨ AI film with the per-second price on the option) → pick a format → start. Step-by-step: [**beginner tutorial**](TUTORIAL.en.md); condensed web version: [User Guide](https://xixihhhh.github.io/clipforge/guide.en.html).

<p align="center"><img src="docs/showcase-platforms.en.png" alt="ClipForge produces faceless vertical shopping videos for TikTok Shop, Reels, Shorts, Douyin, Kuaishou and Xiaohongshu — never showing a real face" width="820"/></p>

---

> 📚 **Detailed docs below**: [Compliance](#-compliance-first-by-default-ship-to-china-without-getting-throttled) · [What it can do](#-two-ways-to-use-it-commerce-first-but-any-subject-works) · [Core features](#core-features) · [Quick start](#quick-start) · [FAQ](#-faq) · [Roadmap](#roadmap)

## ✅ Compliance-first by default (ship to China without getting throttled)

Chinese platforms (Douyin / Kuaishou / Xiaohongshu) **silently throttle unlabeled AI content** and **suppress ad-law banned terms**. ClipForge makes compliance **on by default, zero config** — it ships compliant, you don't patch it afterward:

- **AIGC labeling (explicit + implicit, aligned with China's GB 45438-2025)**: every render **burns a default-on "内容由 AI 生成" opening badge** (top-left, >=2s — Douyin's 2026-07 rules require it, and AI voice-over alone triggers the requirement; opt-out is flagged by the release gate) plus auto-written **implicit file metadata** (generation/synthesis tags, service provider, content ID), and the export page provides a copy-ready "AI-generated" declaration line — dodging the throttle platforms apply to unlabeled AI content.
- **Pre-publish self-check**: ad-law risk terms / opening hook / duration sweet-spot / subtitle readability / call-to-action / e-commerce 3-act structure / AIGC-label status, each flagged ✓⚠✗ with a **concrete fix** (no fake score) — spot throttling risk before you render.
- **Ad-law banned-term scan**: absolute-superlative wording (Ad Law art. 9, incl. price absolutes like "lowest price ever") / medical or false-efficacy claims / claims needing certification / **false urgency** ("last day", "price goes up tomorrow") are highlighted instantly with compliant rewrite hints — **never overstate**.
- **In-video QR off-site-diversion gate**: since 2026-07 Douyin treats any in-video QR as off-site diversion (1st offense: shop window closed 7 days; 2nd: commerce rights permanently revoked) — the scan-to-buy end-card **refuses `platform=douyin` by default** (`force` overrides, private-channel distribution only), warns on other Chinese platforms, and passes clean for TikTok / Reels / Shorts.
- **AI-commerce policy guardrail (warn-only, nothing removed)**: the publish gate raises three Douyin-2026-07 risk warnings — ① comparison/unboxing review styles are flagged where Douyin restricts "AI-generated review content" (styles stay fully available; prefer talking-head/drama for Douyin) ② digital-human banned categories (medical / finance / beauty-efficacy / health-efficacy / education-outcome) flagged from product text ③ AI-character "personally tested" claims edge into the fabricated-usage-results red line, with recommendation-style rewrites suggested. All warn-level for human review — no style or feature is restricted.
- **AI + real-footage mix metering**: Douyin's recommendation weighting **favors AI+real hybrid content** (≥50% real footage earns a traffic tilt) — the assets page shows a live **duration-weighted real/AI ratio bar** plus per-shot "real / AI" chips, and the publish gate reports threshold status with add-real-footage advice; product photos / uploads / free real-shot stock all count as real. Informative only — labeled pure-AI publishing is unaffected.
- **Product-fidelity**: image-to-image locks the product itself — you can swap background / lighting without altering the product, which is both the conversion linchpin and a guard against "not-as-advertised" compliance/returns risk.

> When going overseas to TikTok / Reels / Shorts, scripts also carry the platform compliance reminder to "label AI-generated content and avoid exaggerated / unproven efficacy claims."

## 🎬 Two ways to use it (commerce-first, but any subject works)

- **🛍️ Product commerce video (main use case)**: **upload a product photo, or just paste a product URL** (auto-extracts title/price/images) → AI extracts selling points and writes several sales scripts → your original product appears with fidelity + free stock or AI B-roll → free voiceover + subtitles + code-rendered e-commerce overlay cards + BGM → one-click export to TikTok Shop / Reels / Shorts / Douyin / Kuaishou / Xiaohongshu or Jianying/CapCut draft.
- **🗣️ One-sentence topic video**: works even when you're not selling — type a one-line topic, AI writes the narration → free stock auto-fills the visuals (incl. key-free real footage) → free voiceover → renders a vertical short.
- **🖊️ Bring your own script**: already wrote your narration? Import it directly, split into shots, pair with your local footage or free stock, voice and compose — no AI script generation required.
- **🌍 Multilingual dubbing (going global)**: translate a script into `en / ja / ko / es / zh / fr / de` and re-voice with matching free voices (or KittenTTS 2 Mini locally) — same visuals, localized voice and subtitles for each market.
- **🧪 N×M Variant Matrix**: spin one validated cut into `Hook × Voice × Language × CTA` test variants with dry-run cost preview and a hard budget cap.
- **✅ Compliance + conversion switches**: AIGC metadata labeling + pre-publish self-check + ad-law banned-term scan on by default, plus 5 deterministic e-commerce overlay cards (`price-drop`, `spec-bullets`, `before-after`, `countdown-bar`, `cta-pill`) and end-card CTA.
- **📋 Copy-and-post pack & conversion flywheel**: one-click titles, hashtags, and comment-ops Q&A templates; log real views/orders to feed winning styles and hooks back into future script generation.
- **📝 Subtitle & NLE handoff**: export **SRT / WebVTT**, **Jianying Pro / CapCut Desktop drafts**, and **OTIO / EDL / CSV** timelines with separated WAV audio stems.

<p align="center"><img src="docs/hero.en.png" alt="ClipForge workflow: product photo → AI selling points & script → product-fidelity visuals → free voiceover + subtitles → TikTok / Reels / Shorts / Douyin shopping video" width="820"/></p>

## 💡 In practice: one product photo → a video in 30 seconds

Using the sample "Soft Thick Facial Tissue":

1. **Upload & name** — upload the product photo, fill in the name, pick platforms (TikTok / Reels / Shorts / Douyin).
2. **AI writes the script (~30s)** — outputs 3 sales scripts (pain-point / scenario / comparison) with golden-3-seconds hooks, hashtags, cover copy, and engagement prompts.
3. **Fill the visuals** — your product appears **with fidelity** + the free stock library auto-fills lifestyle B-roll (no AI key burned).
4. **Auto-render** — auto voiceover + burned subtitles + code-rendered `price-drop` / `cta-pill` card + background music, composited for real by FFmpeg.
5. **One-click export** — toggle 9:16 / 3:4, compile an N×M A/B variant matrix, or export an editable Jianying / CapCut draft.

> The whole thing is **fully automated, watermark-free**; before a big sale you can pick 10 products to **batch-render**, apply viral templates, and A/B multiple cuts.

**Keywords**: AI shopping video · short-video ad maker · e-commerce short video · product-to-video · faceless UGC ads · TikTok Shop / Reels / Shorts / Douyin / Kuaishou / Xiaohongshu · variant matrix · Jianying / CapCut draft export · ComfyUI LTX-2.5 · GPT Image 2.6 Flare · Seedance 2.5 · Wan 3.0 · MiniMax H3 · MCP server · OpenClaw

---

## 🆚 Making a shopping video: traditional outsourcing vs ClipForge

| Pain point | Traditional way | ClipForge |
|------|---------|---------|
| **Scriptwriting** | Director writes for 1–2 hours | AI generates 3 scripts in 30s + 5-judge rewrite |
| **Asset creation** | Shoot + retouch, 1–3 days | Free stock ($0), local ComfyUI/LTX-2.5, or cloud AI in minutes |
| **Video editing** | Editor, 2–4 hours | Auto compositing + transitions + overlay cards + subtitles + voiceover |
| **Multi-platform & NLE** | Manually adjust ratio/subtitles | One-click TikTok/Reels/Shorts/Douyin + Jianying/CapCut draft export |
| **Batch & A/B variants** | 3–5 videos a day at most | 10-product batch + N×M `Hook × Voice × Language × CTA` matrix |
| **Cost** | Director + shoot + edit, thousands per video | $0 on free/local path; transparent capped API spend on AI path |

### And against similar tools?

| What you care about | **ClipForge** | Traditional OSS stitchers | Commercial AI video SaaS | Manual-first editors |
|---|:---:|:---:|:---:|:---:|
| **Product fidelity** (your real product, undistorted) | ✅ image-to-image lock | ❌ keyword-matched stock, product never appears | ⚠️ partial, model-dependent | ➖ paste it manually |
| **Moving-shot & Hero Shot quality** | ✅ i2v + chained transitions + 15–30s native-audio Hero Shot + local ComfyUI/LTX-2.5 | ❌ stills / stock clips stitched | ✅ mostly cloud i2v | ➖ depends on your footage |
| **Mini-drama + multi-voice cast** | ✅ ten styles, free voice per character (Edge + KittenTTS 2 Mini) | ❌ single narrator | ⚠️ mostly avatar talking-heads | ❌ all manual |
| **Code-rendered e-commerce cards & N×M matrix** | ✅ 5 deterministic cards + dry-run budget-capped matrix | ❌ | ⚠️ template-locked | ➖ manual keyframing |
| **China-platform compliance** (AIGC label / ad-law scan / publish gate) | ✅ on by default | ❌ | ❌ (mostly overseas-focused) | ⚠️ partial labeling |
| **Full video at $0** | ✅ key-free stock + resilient Edge/local TTS + local ComfyUI | ✅ free paths exist | ❌ per-video / subscription | ⚠️ free base, paid pro |
| **No watermark + local data + NLE handoff** | ✅ open-source, local + Jianying/CapCut/OTIO/EDL | ✅ | ❌ cloud upload, watermarked free tier | ❌ cloud processing |
| **Agents / automation** (MCP · CLI · Skill · ClawHub) | ✅ `clipforge-mcp` (zero-clone tarball) + CLI + `.clawhub` + `.claude-plugin` + `.agents/plugins` | ⚠️ some have APIs | ⚠️ some have APIs | ❌ |

> Based on public materials as of 2026-12; features evolve with each product's releases. ClipForge is unaffiliated with all of the above — comparison for evaluation only.

---

## ❓ FAQ

**What is ClipForge?**
ClipForge (formerly 带货剪手 / daihuo-jianshou) is an **open-source, free AI shopping-video & short-video studio**: upload one product photo (or paste a URL / topic / `shot-manifest.json`), and ClipForge writes sales scripts, **keeps your product undistorted**, adds visuals + voiceover + subtitles + code-rendered e-commerce cards, compiles N×M A/B variants, and exports finished MP4s or editable Jianying / CapCut drafts.

**Is it really free? Do I need an API key?**
The free path is **0-key**: commercial-use CC libraries (Openverse images + Wikimedia real footage), resilient free voiceover (Microsoft Edge TTS with 403 version-rotation retry + local KittenTTS 2 Mini / ZH/EN fallback), and local FFmpeg compositing. For AI video generation at $0 cloud cost, connect a **Local ComfyUI / LTX-2.5** instance; for cloud AI models, bring your own key or any custom video relay (verified with 1-click probe).

**Can I use my own third-party video relay / proxy API?**
Yes (`v0.12.0`, `#59`). Enter your relay Base URL in Settings and run **1-Click Relay Probe** (`POST /api/settings/probe-video-relay` or MCP `clipforge_probe_video_relay`) to non-destructively verify `/models` and endpoint payload shapes before spending.

**Is there a watermark? Can I use it commercially?**
No watermark. Self-hosted + open-source (AGPL-3.0); output is clean and commercially usable (third-party assets follow their own licenses; exports include attribution credits).

**Can I continue editing in Jianying Pro / CapCut / Premiere / DaVinci?**
Yes. Export an editable **Jianying Pro / CapCut Desktop draft** (`clipforge_export_jianying_draft`) or **OTIO / EDL / CSV** timeline with rhythm markers, editable subtitle tracks, and separated voice/BGM WAV stems.

**I've never used anything like this — is there a hand-holding guide?**
Yes: [**TUTORIAL.en.md**](TUTORIAL.en.md) ([中文](TUTORIAL.md)) — desktop installer downloads, key setup, your first free video in 3 minutes, AI pricing before you spend, Director mode page by page, troubleshooting table, and data backups.

**Which platforms and languages are supported?**
One-click fit for TikTok / Reels / Shorts (9:16) / Douyin / Kuaishou / Xiaohongshu (3:4) / WeChat Channels; free TTS & dubbing cover **`zh / en / ja / ko / es / fr / de`** (plus local **KittenTTS 2 Mini**); the UI and docs support **English / 简体中文**.

**Can an AI assistant (Claude Code / Codex / Cursor / OpenClaw) generate videos directly?**
Yes. Run zero-clone **`npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.12.0/clipforge-mcp-0.2.0.tgz clipforge-mcp`** (`v0.2.0`, 36 MCP tools — see [mcp/README.md](mcp/README.md); `npx -y clipforge-mcp` will also work once published to npm), install the agent skills via `npx skills add xixihhhh/clipforge` (OpenClaw / ClawHub ready via [`.clawhub/manifest.json`](.clawhub/manifest.json)), or install the plugin via `/plugin marketplace add xixihhhh/clipforge` ([`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json) & [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json)).

**Can I run it from the command line or automate daily posting?**
Yes. ClipForge ships a full CLI (`node bin/clipforge.mjs --help`):

```bash
node bin/clipforge.mjs trends                                            # Fetch trending topics (--geo US / JP / GB)
node bin/clipforge.mjs create --topic "Pour-over coffee in 3 steps" --quality hd --bgm --bgm-volume 24
node bin/clipforge.mjs product --url "https://..." --compose --bgm       # Product URL -> finished shopping video
node bin/clipforge.mjs import --project <id> --file my-script.txt        # Bring your own script
node bin/clipforge.mjs dub --project <id> --lang fr                      # Dub to en/ja/ko/es/zh/fr/de
node bin/clipforge.mjs qc --project <id>                                 # Automated video QC
node bin/clipforge.mjs gate --project <id> --strict                      # CI-ready release gate (exit code 2 on block)
node bin/clipforge.mjs timeline --project <id> --media <mediaId> --plan edit.json --format otio --out edit.otio
```

---

## Core features

### 1. AI sales-script generation

- **5 deep category templates**: beauty & skincare / food & snacks / home & daily / fashion & apparel / digital & 3C
- **10 script styles (four forms)**: drama (mini-drama / plot twist / street interview / storyline) · product (unboxing / product POV / comparison) · talking-head (persona pitch / pain-point) · scene (scenario); dialogue styles auto-cast characters with distinct free voices
- **Built-in ordinary-person presenters + real-face constraint**: six presenter presets (girl-next-door / commuter / tech bro / honest uncle…) whose looks bake in real-skin, subtly-asymmetric ordinary features; any shot with a cast character automatically appends an anti-influencer-face realism constraint
- **16-pattern hook library + 5-judge panel**: golden-3-seconds hooks (incl. confession, honest-flaw, cost-math, comment-reply) audited by 5 narrow judges (pacing / spoken voice / freshness / structure / visual) before generation spend
- **Platform SEO**: auto-generates titles, hashtags, cover copy, comment-ops Q&A, and engagement prompts tuned to TikTok / Reels / Shorts / Douyin / Kuaishou / Xiaohongshu

### 2. AI asset generation (multi-model aggregation + Custom Relay + Local ComfyUI)

> 🎬 **Image-to-video & Omnimodal 15–30s Hero Shot**: turn keyframes into real moving shots via i2v + chained first/last frames + 18 named camera presets (with Mix overlays) + 8 visual looks, OR generate a complete **15–30s native-audio Hero Shot** in a single call with **Seedance 2.5 / Wan 3.0 / MiniMax H3**.
>
> 🔌 **Custom Video Relay Passthrough (`#59`)**: plug in any OpenAI-compatible or aggregator video relay with 1-click non-destructive endpoint probing (`/models` + request shape diagnostic).
>
> 💰 **Paid-task safety**: every cloud video task is persisted the moment it is accepted; task-creating calls never auto-retry; resolution multipliers (default 720p) and budget caps gate every paid run.

One interface aggregates **7 cloud platforms + Custom Video Relays + Local ComfyUI / LTX-2.5**, 35+ curated models, plus **200+ dynamically discovered video models** on Atlas:

| Platform | Image models | Video models | Highlights |
|------|---------|---------|------|
| **[Atlas Cloud](https://www.atlascloud.ai?ref=JPM683)** ⭐ recommended | **GPT Image 2**, Seedream 5.0, Nano Banana 2 | **Seedance 2.5** (4–30s · native speech), **Wan 3.0 / 3.0 Prime** (2–30s · $0.04/s), **MiniMax H3 / H3 Max** (2K · native stereo), Kling O3, Veo 3.1, Wan 2.7, Hailuo 2.3, Vidu Q3 + 200+ discovered live | One key for LLM + image + video; widest catalog, best pricing |
| **fal.ai** | **GPT Image 2.6 Flare** 🆕, **GPT Image 2** (+edit), FLUX.2 Pro, Recraft V4 Pro, Seedream V5 Edit | Kling 3.0 Pro, Veo 3.1, Hailuo 2.3, Luma Ray 2, Vidu Q2 | Flagship image editing (`GPT Image 2.6 Flare`) & product-fidelity edits |
| **Local ComfyUI / LTX-2.5** 🆕 | Local workflow / Flux / SDXL | **LTX-2.5** (local T2V / I2V) | 100% local GPU generation, $0 cloud API fees, data stays on-prem |
| **Custom Video Relay** 🆕 (`#59`) | Relay-exposed image models | Any relay-exposed video model | Passthrough adapter + 1-click `/models` & endpoint-shape probe |
| **Replicate** | FLUX 1.1 Pro/Kontext, Imagen 4, Seedream 4 | Kling v2.1, Seedance 1 Pro, Hailuo 02, Veo 3 Fast | Broad predictions API model library |
| **Volcengine (Ark)** | Seedream 5.0/4.0 | Seedance 2.0/1.5 Pro (native audio) | ByteDance official protocol (≤9 ref images, real tail frame) |
| **Alibaba Bailian** | Tongyi Wanxiang | Wanxiang 2.6/2.5/2.2/2.1 | Strong product image-to-video |
| **SiliconFlow** | Kolors, Qwen-Image | - | Cost-effective domestic image models |
| **OpenAI** | **gpt-image-2** (any resolution + edit), gpt-image-1.5 | - | Official flagship image model, crisp text & 9:16 native |

> **LLM (script generation)** uses any OpenAI-compatible endpoint with built-in presets for Atlas Cloud / **OpenRouter** (400+ models) / DeepSeek / Kimi / Zhipu / Doubao / OpenAI, plus **Ollama** (offline, keyless) and **Pollinations** (`gen.pollinations.ai/v1`).

### 3. Multi-source free asset engine (not just AI generation)

One English search term pulls commercial-use video/image/music from multiple free libraries with attribution preserved:

| Source | Key-free | Media | Notes |
|--------|:---:|------|------|
| **Openverse** | ✅ | image / music / SFX | WordPress-maintained, CC-licensed, **zero-config** |
| **Wikimedia Commons** | ✅ | image / **video** / audio | CC/public-domain, **key-free real-footage video B-roll** + free BGM |
| **Pixabay** | free key | video / image | Real-footage B-roll supplement |
| **Pexels** | free key | video / image | High-quality commercial-use |
| **Coverr** | free key | video | Curated cinematic real footage (2000 req/h) |
| **Jamendo** | free key | music BGM | Hard-filtered to pure commercial-safe CC-BY |
| **Freesound** | free key | SFX | 500k+ sound effects, hard-filtered CC0/CC-BY |
| **Local pool** | ✅ | video / image | Upload your own B-roll; auto-fill prefers **your** footage first |

Plus opt-in public-domain archives **NASA imagery** and **Internet Archive** for documentary/science topics.

### 3b. One-sentence topic video (no product, zero barrier)

Type any one-line topic on the home page (5 narration styles: knowledge / emotional story / lifestyle / motivational / travel) → script → keyless stock fill → resilient free TTS + burned captions → vertical MP4.

### 4. Four video modes + Omnimodal Hero Shot

| Mode | Best for | Strategy | Realism |
|------|---------|------|--------|
| **Omnimodal 15–30s Hero Shot** 🆕 | Flagship UGC / presenter commercials | Single-call **Seedance 2.5 / Wan 3.0 / MiniMax H3** with synced speech, lip-sync & cuts | Flagship |
| **Product close-up** | High-ticket items | Product image + motion FX, no AI face anywhere | Highest |
| **Image montage** | FMCG / daily goods | Fast-paced product images + code-rendered overlay cards + transitions | High |
| **Scene demo** | Skincare / kitchen / fitness | AI-generated usage scenes (hands/back, avoiding fake faces) | Mid-high |
| **On-camera presenter** | IP accounts | Presenter 4-view reference sheet + user-uploaded real footage | Depends on footage |

### 5. Video compositing, Overlay Cards & Audio Engine

- **Professional FFmpeg pipeline**: H.264 High Profile, faststart, 256k AAC, shell-free `execFile` + `-filter_complex_script` execution (safe across Windows/macOS/Linux and special characters)
- **5 Deterministic Code-Rendered E-Commerce Overlay Cards 🆕**: **`price-drop`**, **`spec-bullets`**, **`before-after`**, **`countdown-bar`**, **`cta-pill`** — programmatic high-contrast layout inside platform safe zones with zero AI spelling bugs
- **Burned subtitles & 4 presets**: Standard boxed / Bold punch / Minimal / true word-boundary **Karaoke** (`libass`), with bundled CJK font coverage across `zh/ja/ko/en/es/fr/de`
- **Resilient Multilingual Voiceover 🆕**: **Edge TTS** (`zh/en/ja/ko/es/fr/de`) now features **403 version-rotation retry** + **ZH/EN local TTS fallback** (**KittenTTS 2 Mini** in [`integrations/kitten-tts/`](integrations/kitten-tts/) or OS fallback) + paid OpenAI/MiniMax TTS with per-shot emotional register and `[pause]` breath markers; default voice grounding eliminates digital dead air
- **Style packs & Contact sheet**: 4 built-in declarative JSON style packs + splice-aware filmstrip & waveform contact sheet for instant visual QA
- **NLE & Cross-Repo Export 🆕**: editable **Jianying Pro / CapCut Desktop drafts**, **OTIO / EDL / CSV** timelines with rhythm markers & editable subtitle tracks, A1/A2/A3 audio sidecars + WAV stems, and portable **`shot-manifest.json` v1.0**
- **Optional motion elements (opt-in)**: [`remotion/`](remotion/README.md) renders smooth kinetic elements (`npm run render:element`)

### 6. E-commerce efficiency tools

| Feature | Notes |
|------|------|
| **Product library** | Enter or URL-ingest product info once, generate unlimited campaigns |
| **1-Reference → N×M Variant Matrix** 🆕 | Compile `Hook × Voice × Language × CTA` matrices with dry-run preview & `budgetCapUsd` guard |
| **Batch rendering** | Pick 10+ products and batch-render end-to-end with anti-homogenization scheduling & breakpoint resume |
| **391 Ad templates & Viral remix** | Proven commerce recipes + real FFmpeg cut-skeleton replication |
| **Brand & Presenter library** | Persistent logo/colors/end-card + 4-view presenter sheets for cross-video face consistency |
| **Multi-platform framing & export** | Pin a composition, preview `blur` / `fit` / positioned `crop`, export under platform bitrate caps |

### 7. Platform SEO

Scripts auto-adapt to platform algorithms; every video outputs a full SEO & comment-ops pack:

```json
{
  "title": "Video title (with core keyword)",
  "hashtags": ["#hashtag1", "#hashtag2", "#hashtag3"],
  "coverText": "Bold cover text",
  "interactionGuide": "Tell me in the comments — worth it or not?",
  "description": "Video description (with keywords)"
}
```

- **TikTok / Douyin**: strong hook in the first 3s, mid-video re-hook at 40–60%, price anchor, dual CTA (70% + end)
- **Kuaishou**: down-to-earth scenes, value-for-money core, casual community tone
- **Xiaohongshu (RED)**: polished tutorial feel, "save first" prompt, keyword-optimized titles & 3:4 image-card carousels

---

## Quick start

### 🖥️ Desktop App (easiest — macOS / Windows / Linux)

Download the pre-built installer from [GitHub Releases](https://github.com/xixihhhh/clipforge/releases) — **`.dmg` (macOS Apple Silicon)**, **`.exe` (Windows x64)**, or **`.AppImage` (Linux x64)** — automatically built and published on every release with FFmpeg & SQLite bundled. No Node.js install required.

### 🐳 Self-host with Docker (fastest server install)

```bash
docker run -d -p 3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge
# Open http://localhost:3000 — make videos keyless (free stock + Edge/local TTS)
```

The image bundles FFmpeg and CJK subtitle fonts; projects, product images, and renders persist in `clipforge-data`. Auto-built and smoke-tested on every release at `ghcr.io/xixihhhh/clipforge`.

### 🤖 Zero-Clone MCP for AI Agents

```bash
# Claude Code / Codex / Cursor / Claude Desktop / OpenClaw (GitHub Release tarball — works immediately)
npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.12.0/clipforge-mcp-0.2.0.tgz clipforge-mcp
# Note: `npx -y clipforge-mcp` will also work once published to npm
```

Or install Skills + MCP together:
- **Agentskills / OpenClaw (`.clawhub/manifest.json`)**: `npx skills add xixihhhh/clipforge`
- **Universal / Claude Code Plugin (`.claude-plugin/marketplace.json` & `.agents/plugins/marketplace.json`)**: `/plugin marketplace add xixihhhh/clipforge` then `/plugin install clipforge@clipforge`

### 💻 Local development

> This project uses **pnpm** (declared in `packageManager`). Don't use `npm install` — pnpm's symlink layout makes npm error. No pnpm? Run `corepack enable` or `npm i -g pnpm`.

```bash
# Clone
git clone https://github.com/xixihhhh/clipforge.git
cd clipforge

# Install (pnpm required)
pnpm install

# Start the dev server
pnpm dev

# Open the browser
open http://localhost:3000
```

> Every push / PR runs `lint → test → build` via **GitHub Actions** (`.github/workflows/ci.yml`), and every `v*` tag builds and publishes macOS `.dmg`, Windows `.exe`, Linux `.AppImage`, Docker images, Skill zips, and `clipforge-mcp-*.tgz` (`.github/workflows/release.yml`).

### First-time setup

1. Click **Settings** (top-right) and configure at least one AI platform's API key (we recommend **[Atlas Cloud](https://www.atlascloud.ai?ref=JPM683)** — one key for LLM + image + video), a **Custom Video Relay** (click **Probe** to verify), or **Local ComfyUI / LTX-2.5**
2. Configure the LLM (needed for script generation; any OpenAI-compatible endpoint or local Ollama works)
3. In "Defaults," pick your default image / video models (e.g. GPT Image 2 / GPT Image 2.6 Flare, Seedance 2.5 / Wan 3.0)
4. (Optional) Add presenters under "On-camera" and brand visuals under "Brand"
5. Back on the home page, click **New project** to start

> Local dev compositing needs **FFmpeg** (`brew install ffmpeg` / `apt install ffmpeg`). Desktop & Docker builds bundle FFmpeg automatically.

---

## Tech architecture

```
┌──────────────────────────────────────────────────────────┐
│  Frontend (Next.js 16 + React 19 + Tailwind CSS 4)       │
│  Studio / Reference Editor / Products / Batch / Settings │
└──────────────────────────┬───────────────────────────────┘
                           │
┌──────────────────────────▼───────────────────────────────┐
│  API & Agent Layer (Route Handlers + clipforge-mcp v0.2) │
│  /api/llm/script · /api/ai/* · /api/project/*/variant-   │
│  matrix · /export-jianying · /settings/probe-video-relay │
└──────────────────────────┬───────────────────────────────┘
                           │
┌──────────────────────────▼───────────────────────────────┐
│  Business Logic                                          │
│  Script Engine (5-Judge Panel + 16 Hooks + SEO)          │
│  AI Provider Layer (7 Clouds + Custom Relay + ComfyUI)   │
│  Multi-Source Stock Engine (Openverse/Wikimedia/Pexels)  │
│  FFmpeg Composer + 5 Code Overlay Cards + Jianying Draft │
└──────────────────────────┬───────────────────────────────┘
                           │
┌──────────────────────────▼───────────────────────────────┐
│  Data Layer                                              │
│  SQLite + Drizzle ORM / Zustand / shot-manifest.json v1  │
└──────────────────────────────────────────────────────────┘
```

| Layer | Tech |
|------|------|
| **Framework** | Next.js 16 + React 19 |
| **Language** | TypeScript 5 (strict mode) |
| **Styling** | Tailwind CSS 4 + shadcn/ui |
| **State** | Zustand (localStorage persist) |
| **Database** | SQLite + Drizzle ORM (auto-migrates on start, runs out of the box) |
| **Compositing & NLE** | FFmpeg (fluent-ffmpeg) + programmatic overlay cards + Jianying/CapCut/OTIO/EDL/CSV exporters |
| **AI integration** | OpenAI SDK (LLM) + 7 cloud providers + Custom Video Relay passthrough + Local ComfyUI / LTX-2.5 |
| **Voiceover** | Resilient Edge TTS (403 version-rotation retry, `zh/en/ja/ko/es/fr/de`) + KittenTTS 2 Mini / ZH/EN local fallback + OpenAI/MiniMax TTS |
| **Asset engine** | Multi-source licensed assets (Openverse / Wikimedia / Pixabay / Pexels / Coverr / Jamendo / Freesound / NASA / Archive) |
| **Agent ecosystem** | `clipforge-mcp v0.2.0` (zero-clone Release tarball) + CLI + `.clawhub/manifest.json` + `.claude-plugin/marketplace.json` + `.agents/plugins/marketplace.json` |
| **Testing** | Vitest (**1,400+ passing tests**) + Playwright (E2E) |
| **CI/CD** | GitHub Actions (`ci.yml`: lint + test + build; `release.yml`: macOS `.dmg` + Windows `.exe` + Linux `.AppImage` + MCP tarball + Skill zips; `docker-publish.yml`: GHCR) |
| **Desktop packaging** | Electron + electron-builder — automated CI builds & publishes macOS `.dmg`, Windows `.exe`, and Linux `.AppImage` on every release |
| **Icons** | react-icons (Lucide) |

---

## Project structure

```
clipforge/
├── src/
│   ├── app/                          # Next.js App Router pages & API routes
│   │   ├── page.tsx                  # Home (Easy / Director workspace + quick entries)
│   │   ├── products/                 # Product library (manual & URL ingest)
│   │   ├── batch/                    # Batch rendering & variant matrix
│   │   ├── settings/                 # Settings (AI platforms / custom relay probe / LLM / presenters / brand)
│   │   ├── project/
│   │   │   ├── new/                  # New project (form + video mode + presenter + template)
│   │   │   ├── clone/                # Viral remix & reference cut editor
│   │   │   └── [id]/
│   │   │       ├── script/           # Script editor (5-judge panel + variants + templates)
│   │   │       ├── assets/           # Asset generation (Hero Shot / per-shot / storyboard grid / local library)
│   │   │       ├── video/            # Compositing (overlay cards + captions + TTS + BGM + transitions)
│   │   │       └── export/           # Export (multi-platform framing + N×M variants + Jianying/CapCut draft)
│   │   └── api/                      # Route handlers (incl. variant-matrix, export-jianying, probe-video-relay)
│   ├── lib/
│   │   ├── providers/                # 7 cloud providers + custom video relay + local ComfyUI/LTX-2.5 + stock engine
│   │   ├── script-engine/            # Script engine (5-judge panel + templates + FR/DE/multilingual dubbing + SEO)
│   │   ├── video-composer/           # FFmpeg compositing, overlay cards, QC, mastering & NLE draft exporters
│   │   ├── paths.ts ffmpeg-path.ts   # Injectable paths (for Electron & Docker packaging)
│   │   ├── stores/                   # Zustand state
│   │   └── db/                       # SQLite + Drizzle (auto-migrate on start)
│   └── components/ui/                # shadcn/ui component library
├── electron/                         # Electron main process + CI desktop packaging (.dmg / .exe / .AppImage)
├── mcp/                              # clipforge-mcp v0.2.0 zero-clone stdio MCP server (36 tools)
├── skills/                           # Agent skills (clipforge-video v0.12.0 + script-judges)
├── integrations/                     # KittenTTS 2 Mini local TTS adapter + Infinite Canvas plugin
├── .clawhub/manifest.json            # OpenClaw / ClawHub ecosystem manifest
├── .claude-plugin/marketplace.json   # Claude Code plugin marketplace manifest
└── .agents/plugins/marketplace.json  # Universal cross-agent plugin marketplace manifest
```

---

## Supported AI models (confirmed against official docs, 2026.12)

### Video generation

| Model | Platform | Audio | Mode | Notes |
|------|------|------|------|------|
| **Seedance 2.5** ⭐ | Atlas Cloud | Native | T2V / I2V / ref / first-last | ByteDance flagship, native audio & speech, 4–30s, default for **Omnimodal 15–30s Hero Shot** ($0.134/s) |
| **Wan 3.0** 🆕 | Atlas Cloud | Native | T2V / I2V / ref | Cost-saver for **Omnimodal 15–30s Hero Shot**: ~$0.04/s (~1/3 of Seedance 2.5), 2–30s, native 1080p, audio included |
| **Wan 3.0 Prime** 🆕 | Atlas Cloud | Native | T2V / I2V / ref | Higher-fidelity Wan 3.0 tier, ~$0.061/s, 2–30s |
| **MiniMax H3** ⭐ | Atlas Cloud | Native stereo | T2V / I2V / ref / first-last | Hailuo 3.0 omni-modal, 2K, 4–15s, mixed image/video/audio refs for **Hero Shot** (from ~$0.038/s) |
| **MiniMax H3 Max** | Atlas Cloud | - | T2V / I2V | Economical per-shot motion (~$0.048/s, 5–15s, up to 768p) |
| **Local ComfyUI / LTX-2.5** 🆕 | Local GPU (Self-hosted) | Optional | T2V / I2V | Zero cloud API fees; connect your local ComfyUI workflow for private, unlimited video generation |
| **Custom Video Relay** 🆕 | Any Relay (`#59`) | Model-dependent | Passthrough | OpenAI-compatible / aggregator relays verified via 1-click `/models` & endpoint probe |
| **Seedance 2.0** | Atlas Cloud | Native | T2V / I2V / ref / first-last | Native audio, 4–15s, up to 1440p |
| **Kling O3** | Atlas Cloud | Native | T2V / I2V / ref / first-last | Kuaishou omni-modal MVL, multi-shot narrative, 3–15s |
| **Veo 3.1** | Atlas Cloud / fal.ai | Native | T2V / I2V / first-last | Google flagship, 4/6/8s, up to 4K |
| **Wan 2.7** | Atlas Cloud | Native | T2V / I2V / ref / first-last | Multi-shot narrative + AV sync, voice-clone references |
| **Seedance 2.0 Mini** | Atlas Cloud | Native | T2V / I2V / ref / first-last | Lightweight & economical for high-volume output |
| **Kling 3.0 Pro** | fal.ai / Atlas Cloud | Native | T2V / I2V | Kling, multi-shot + face binding |
| **Vidu Q3 Pro** | Atlas Cloud | - | T2V / I2V / first-last | First/last-frame transitions (transition magic) |
| **Hailuo 2.3** | Atlas Cloud / fal.ai | - | T2V / I2V | MiniMax, lifelike motion physics, 6/10s |
| **Luma Ray 2** | fal.ai | - | T2V / I2V | Realistic motion & physics |
| **Seedance 1.5 Pro** | Volcengine / Atlas Cloud | - | T2V / I2V | ByteDance, cinematic quality |
| **Wanxiang 2.6** | Alibaba Bailian | - | I2V | Strong product image-to-video |

> **Cost-saving tip:** Resolution matters more than switching models — 1080p bills ~4.5× the 480p base rate and 720p bills ~2×, so ClipForge defaults to **720p**. For lower-cost 15–30s Hero Shots, switch to **Wan 3.0** (~$0.04/s); for $0 cloud API spend, connect **Local ComfyUI / LTX-2.5**.
>
> With Atlas Cloud enabled, Settings also **dynamically discovers 200+ video models** across the catalog with per-request pricing and live schema-driven parameter building — new models appear without upgrading ClipForge.

### Image generation

| Model | Platform | Notes |
|------|------|------|
| **GPT Image 2.6 Flare** 🆕 | fal.ai | Next-gen high-craft product & editorial keyframe rendering with crisp lighting and fast turnaround |
| **GPT Image 2** ⭐ | Atlas Cloud / fal.ai / OpenAI | OpenAI flagship, any resolution, natural-language product-fidelity editing (background/lighting/text) |
| **Nano Banana 2** | Atlas Cloud | Google, strong-consistency image editing |
| **FLUX.2 Pro** | fal.ai | Latest-gen high-quality generation |
| **Recraft V4 Pro** | fal.ai | Strong design styling |
| **Seedream 5.0 Lite** | Volcengine / Atlas Cloud | ByteDance, CJK-optimized, edit to relight while locking the subject |
| **Wanxiang** | Alibaba Bailian | Product-scene friendly |

### Voiceover & Dubbing

| Engine | Languages | Highlights |
|------|------|------|
| **Microsoft Edge TTS (Built-in, Keyless)** | `zh / en / ja / ko / es / fr / de` | Free keyless narration with word-boundary karaoke sync, `[pause]` SSML breaks, and **v0.12.0 403 version-rotation retry** |
| **KittenTTS 2 Mini & Local ZH/EN Fallback** 🆕 | `zh / en` | Lightweight local TTS adapter ([`integrations/kitten-tts/`](integrations/kitten-tts/)) + automatic local fallback when cloud Edge TTS is unavailable |
| **OpenAI / MiniMax / Custom TTS** | Multilingual | Optional paid voiceover with per-shot emotional register |

> T2V = text-to-video, I2V = image-to-video. Audio-capable models output narrated video directly; others output silent.
> For commerce, prefer **edit-class models** (`GPT Image 2`, `GPT Image 2.6 Flare`, `Seedream edit`) to relight the product background while locking the subject from being altered.

---

## Development

```bash
# Run tests (1,400+ passing Vitest tests)
pnpm test

# Lint
pnpm lint

# DB migration (after editing the schema)
pnpm drizzle-kit generate

# Production build (incl. .next/standalone, for Electron packaging)
pnpm build

# Package the desktop app locally (CI also builds .dmg / .exe / .AppImage on every release)
pnpm pack:dir   # unpacked app to release/ (fast layout check)
pnpm dist       # platform installer (.dmg / .exe / .AppImage)
```

---

## Use cases

- **E-commerce sellers**: TikTok Shop / Taobao / Pinduoduo / Douyin shops — batch-produce product promos and N×M A/B test matrices
- **Short-video operators**: MCN agencies, creator studios — boost output with Hero Shots, code overlay cards, and Jianying/CapCut handoff
- **Brands**: fast multi-platform launch assets across `zh/en/ja/ko/es/fr/de`
- **AI Agent builders & Indie developers**: wire `clipforge-mcp` (zero-clone GitHub Release tarball) and `shot-manifest.json` v1.0 into automated media pipelines

---

## Roadmap

> Per-version history lives in [GitHub Releases](https://github.com/xixihhhh/clipforge/releases); usage details for each capability are in [Core features](#core-features) above.

**Done**
- ✅ **Main pipeline & Hero Shot**: AI scripts (5 categories × ten styles in four forms + 5-judge panel + 16 hooks + platform SEO) → product-faithful assets (`GPT Image 2`, `GPT Image 2.6 Flare`, 7 clouds + Custom Relay + Local ComfyUI/LTX-2.5) → i2v moving shots & **Omnimodal 15–30s Hero Shot** (Seedance 2.5 / Wan 3.0 / MiniMax H3) → FFmpeg compositing (4 caption presets / 5 code-rendered overlay cards / resilient Edge TTS + KittenTTS 2 Mini + FR/DE dubbing / BGM / transitions) → multi-platform framing & export
- ✅ **Zero-cost loop**: key-free asset engine (Openverse / Wikimedia real footage / NASA / Archive / local pool) + resilient Edge TTS (403 version-rotation retry + ZH/EN local fallback) + local FFmpeg compositing + Local ComfyUI / LTX-2.5
- ✅ **Publish gatekeeping**: one-click publish gate (ad-law wordlist / video QC / asset license credits, `--strict` CI-ready) + AIGC labeling (explicit badge + implicit metadata per GB 45438-2025) + product-visible-in-3s precheck + off-site QR policy guard + native-feel post-processing + splice-aware contact sheet
- ✅ **Scale & growth (`v0.12.0`)**: 1-Reference → **N×M A/B Variant Matrix** (`Hook × Voice × Language × CTA`, dry-run + budget cap) / batch rendering with breakpoint resume / 391 ad templates & reference cut editor / data flywheel / trending topics / covers / Xiaohongshu card decks / preview GIFs / UTM shop QR
- ✅ **Professional editing & NLE handoff**: local word-level transcript editing (up to 2 hours, cancel/resume), clip workbench, **Jianying Pro / CapCut Desktop editable draft export**, OTIO / EDL / CSV timelines with rhythm markers & caption tracks, A1/A2/A3 audio sidecars + WAV stems, and unified cross-repo **`shot-manifest.json` v1.0**
- ✅ **Integrations & distribution**: zero-clone **`clipforge-mcp v0.2.0` (36 tools via GitHub Release tarball)** / CLI / agent Skills / **`.clawhub/manifest.json`** (OpenClaw) / **`.claude-plugin/marketplace.json`** & **`.agents/plugins/marketplace.json`** / GHCR Docker image / **automated Electron Desktop CI releases (macOS `.dmg`, Windows `.exe`, Linux `.AppImage`)** / bilingual UI / CI pipeline (`1,400+` passing Vitest tests)

**Next**
- [ ] Multi-track visual timeline editor in-app (dialogue / BGM / SFX / overlays / captions)
- [ ] Digital-human lip-sync (`fal.ai` Lipsync) and finer region-level repairs

---

## License

[AGPL-3.0](LICENSE) © 2026 xixihhhh

Modification / redistribution (incl. SaaS) must stay open-source and keep attribution.

---

<sub><b>Keywords</b>: AI short-video generator · AI shopping video · one-sentence to video · text to video · faceless video generator · AI short video maker · TikTok / Reels / Shorts / Douyin / Kuaishou / Xiaohongshu maker · AI UGC e-commerce ads · N×M variant matrix · Jianying / CapCut draft export · code-rendered overlay cards · shot-manifest.json · ComfyUI LTX-2.5 · GPT Image 2.6 Flare · Seedance 2.5 · Wan 3.0 · MiniMax H3 · KittenTTS 2 Mini · open-source self-hosted video tool · MCP server · OpenClaw · ClipForge (formerly 带货剪手 / daihuo-jianshou).</sub>

<sub>ClipForge is an independent open-source project, not officially affiliated with TikTok, Douyin, Kuaishou, Xiaohongshu, CapCut, Jianying, YouTube, Shopify, Amazon, Microsoft, OpenAI or any model provider; follow each third-party model's and asset's terms when using them.</sub>
