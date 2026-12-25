# ClipForge Changelog Summary (`v0.8.90 – v0.13.0`)

> Full per-version release notes: [v0.13.0](releases/v0.13.0.md) · [v0.11.2](releases/v0.11.2.md) · [v0.11.1](releases/v0.11.1.md) · [v0.11.0](releases/v0.11.0.md) · [v0.10.0](releases/v0.10.0.md) · [v0.9.12](releases/v0.9.12.md) · [GitHub Releases](https://github.com/xixihhhh/clipforge/releases)

## `v0.13.0` — Security Hardening, Next-Gen Local Audio/Lip-Sync, 10 Kinetic Overlays & Craft Flywheel
- **P0 Security Hardening (`#64`)**: Next.js `16.4.6`, `sharp >= 0.35.6` (`GHSA-2464-fhr4-w9xw` / `CVE-2026-96889`, thanks `@eddbrown`), `/_next/image` disabled, `.svg` uploads blocked, `206` seeking protected (`Cache-Control: no-transform`).
- **v0.12.0 End-to-End Wiring**: real `dryRun: false` budget-gated **N×M Variant Matrix** compose, **Local Video** Settings UI & SSRF-safe probe, **Omnimodal Hero Shot** (`storyboard-film`), **`sharp` SVG→PNG overlays**, and **`shot-manifest.json` v1.0** API/CLI/MCP.
- **5 Next-Gen Local $0 TTS Engines + SKU Pronunciation Dict**: **IndexTTS-2.5**, **Qwen3-TTS**, **Kokoro-FastAPI**, **CosyVoice 2/3**, **MOSS-TTS-Nano** + commerce brand/ingredient/SKU pronunciation dictionary.
- **Unified Cloud & Local Digital-Human Lip-Sync**: `POST /api/project/[id]/lipsync` (`photo_to_talking` 30–90s+ & `video_redub_lipsync`) across fal.ai / Atlas and local **$0 ComfyUI / WanGP** (InfiniteTalk, LongCat-Video-Avatar-1.5, MuseTalk, LatentSync, EchoMimicV3).
- **`WanGP` GPU-Poor Mode (6–12 GB VRAM) + 4 Bundled ComfyUI Workflows (`workflows/comfyui/`) + Tactile Foley SFX** (`MMAudio` / `HunyuanVideo-Foley`).
- **10 Kinetic Overlay Cards + 3-Layer Depth Matte + [Interactive Visual Gallery](https://xixihhhh.github.io/clipforge/gallery.html)**: added `price-drop-slam`, `live-comment-box`, `ticking-checklist`, `tactile-receipt`, `before-after-wipe` with entrance motion and foreground depth matte.
- **Craft & Review**: pure FFmpeg **Beat-Sync Cutting**, forensic **`VIDEO.md` Viral DNA** + brand-safe Depth/Pose control plans, post-compose **VLM Visual Critic** ($0 layout auto-reposition vs bounded repair), offline 9:16 phone-frame **`review.html`**, and draft-by-default **Postiz / `social-auto-upload`** publish bridge.
- **`clipforge-mcp v0.3.0` (40 tools)** + unified agent plugin manifests.

## `v0.12.0` — Custom Relay Probe, Variant Matrix, Hero Shot, Jianying Drafts & `shot-manifest.json` v1.0
- Custom third-party video relay passthrough & 1-click non-destructive probe (`#59`).
- Edge TTS 403 version-rotation retry + French/German (`fr`/`de`) dubbing + KittenTTS 2 Mini local fallback.
- 1-Reference → **N×M Variant Matrix** (`Hook × Voice × Language × CTA`) with dry-run cost preview & `budgetCapUsd`.
- Omnimodal **15–30s Hero Shot** (`Seedance 2.5` / `Wan 3.0` / `MiniMax H3`) & local ComfyUI / LTX-2.5 support.
- Deterministic code-rendered e-commerce overlay cards, editable **Jianying Pro / CapCut Desktop drafts**, and cross-repo **`shot-manifest.json` v1.0**.

## `v0.11.0 – v0.11.2` — Reference Cut Editor & Pricing Verification
- [v0.11.0](releases/v0.11.0.md): Shot-by-shot reference replication cut editor.
- [v0.11.1](releases/v0.11.1.md): Dual-monitor Reference Edit Workstation (source & program monitors, shot timeline, inspector).
- [v0.11.2](releases/v0.11.2.md): Exact per-route & per-resolution whole-film cost confirmation (`#61`) + Wan Prime relay guide (`#60`).

## `v0.10.0` & `v0.9.x` — Framing, Local Materials, Spend Protection & Mastering
- [v0.10.0](releases/v0.10.0.md): Controllable multi-platform framing (`blur` / `fit` / positioned `crop`) with real frame preview, batch export, cancellation & retry ([details](platform-framing.md)).
- `v0.9.5`: Adjustable BGM level + voice ducking; transcript edit plan JSON import, batch OTIO/EDL/CSV export, rhythm markers, editable subtitle track, A1/A2/A3 audio sidecars & optional WAV stems.
- `v0.9.4`: Resolution spend protection — fixed missing native 1080p tier (`#28`), changed default resolution to **720p**, added resolution-multiplier estimates, `spendCapUsd`, and duration-overflow pre-spend refusal.
- `v0.9.3`: [Local material library](local-materials.md) with deduplication, search/tags, and project-only empty-shot fill.
- `v0.9.1`: Cut continuity & local mastering — read-only splice-point exposure/chroma/saturation deltas + EBU R128 loudness; opt-in two-pass loudness / temporal deflicker creating non-destructive new masters.
- `v0.9.0`: Precision shot repair — bounded retake window with timed anchors, preserving source audio & original takes, resumable local finalization.

## `v0.8.90 – v0.8.99` — Production Console, Quality Gate, Judges & Long-Form Text Editing
- `v0.8.99`: Adaptive shot conditioning — compiles keyframes, 4-view presenter sheets, product images, and previous tail frames into the strongest per-model reference pack with pre-spend capability fallbacks.
- `v0.8.98`: Shot quality gate — multi-dimension evidence scoring, human-accepted candidate promotion, project-local acceptance routing feedback.
- `v0.8.97`: Long-form local Whisper text editing (up to 2 hours, cancel/resume checkpoints, diff/undo, [clip workbench](transcript-clips.md), [ASR benchmark](asr-quality.md), [queue reliability](transcript-reliability.md)).
- `v0.8.94`: Fixed Atlas Cloud one-key setup LLM base URL (`/api/v1` → `/v1`, `#24`).
- `v0.8.93`: Director production console (9-stage workflow, real catalog price ranges, visual bible, media deconstruction, version tree, instant 720p preview & QC repair plans).
- `v0.8.92`: Server-side persistent pipelines (`pipeline_runs` / `batch_jobs`) with breakpoint resume, global task center ([docs](task-recovery.md)), local first-frame posters & Works feed, SSRF-guarded product URL ingestion.
- `v0.8.91`: 5th Visual Judge + evidence-quoted rewrites + adoption tiers; script & prompt discipline pack; expressive TTS emotion & `[pause]` SSML breaks; Ark reference protocol; dryRun film preview & 6-symptom single-variable repair.
- `v0.8.90`: True word-boundary Edge TTS karaoke captions, duration-matched stock search & 2× supersampled Ken Burns motion, decode-level media validation, TTS retry/fallback, and `<think>` tag stripping across all LLM parsers.
