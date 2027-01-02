# ClipForge Full Features, Models & Architecture Reference (`v0.20.1`)

> Quick overview & 30-second setup live in [README.md](../README.md) ([简体中文](../README.zh-CN.md)).
> Beginner step-by-step walkthrough: [TUTORIAL.en.md](../TUTORIAL.en.md) ([中文](../TUTORIAL.md)).

---

## 1. End-to-End Capabilities

### Local examples and caption revisions
- `/examples/showcase` includes the four-shot coffee spot, a 12-second widescreen SaaS launch and a 12-second portrait podcast quote card. Clone the bundled footage or supply a screenshot or cover and edit the captions. Local export uses FFmpeg and no model.
- Revise captions or prices in Export. SRT, WebVTT, a two-file Jianying draft, `revision-diff.json` and `relink-manifest.json` cost $0.00 in additional model fees. Media is optional. Listen to flagged shots. After extraction, run relink-verify to check file hashes against relink-manifest.json and confirm the audio review status before relinking. Speech and burned-in text stay unchanged. Listen and check the visuals, correct any mismatch, then render and review a new MP4.
- Export revisions via `revise-subtitles --portable`. Only include media with explicit permission. Run `relink-verify --package DIR` or MCP `clipforge_relink_verify` with packageDir and optional mediaDir. Unconfirmed audio and missing or mismatched media fail verification.
- Compose supports four brand title presets and lossless HotClip `brand-style.v1` import and export.
- Enable the optional lxmone.xyz adapter in Settings for images and asynchronous video. It is disabled by default and requires your own key. Check rates with the provider. See [usage and limits](releases/v0.17.0.md) and the [provider guide](adding-a-provider.md).
- Opt in to OpenRouter in Settings for image generation, edits and asynchronous video. Voiceover is separately enabled. Credentials are checked against `GET /api/v1/key`. See [usage and recovery](releases/v0.15.0.md).

### Script, Attention & Compliance
- **5 deep e-commerce category templates**: beauty & skincare, food & snacks, home & daily, fashion & apparel, digital & 3C.
- **10 script styles across 4 forms**: drama (mini-drama / plot twist / street interview / storyline), product (unboxing / product POV / comparison), talking-head (persona pitch / pain-point), and scene (scenario). Dialogue styles cast each character with a distinct free voice.
- **5-judge adversarial panel**: pacing, spoken-not-written voice, freshness, structure, and visual judges tear draft scripts apart with length-preserving, evidence-quoted rewrites before spending a cent (also available standalone as [`skills/script-judges`](../skills/script-judges/SKILL.md)).
- **16 hook patterns + retention rules**: confession, honest-flaw opener, elimination haul, cost math, comment reply, hype-confirm; product visible in first 3s, mid-video re-hook at 40–60% for >20s scripts, dual CTA placement (~70% + final shot), comment-ops Q&A kit.
- **Compliance by default**:
  - Explicit opening badge ("内容由 AI 生成", ≥2s) + implicit file metadata aligned with **GB 45438-2025**.
  - Pre-publish throttle self-check (✓/⚠/✗ with concrete fixes) + Ad Law banned-term & false-urgency scanner.
  - Off-site QR diversion guard (refuses `platform=douyin` by default), Douyin AI-review / banned-category / fabricated-test warnings, and live real-vs-AI duration-weighted ratio metering.

### Visuals, Motion & Consistency
- **Two-mode workspace**: Easy mode (one progress card, zero jargon) ⇄ Director mode (9-stage production console, visual bible, per-shot controls, version tree).
- **3×3 Storyboard Grid → 15–30s Omnimodal Hero Shot**: lock presenter, outfit, product, and lighting in one grid, then feed keyframes into **Seedance 2.5 / Wan 3.0 / MiniMax H3** for native multi-shot cuts with synchronized verbatim speech.
- **Adaptive shot conditioning & precision repair**: compiles keyframe, 4-view presenter reference sheet, product photo, and previous tail frame per model capability; fix a single bad second in-place without re-rolling the whole shot.
- **18 named camera presets** (with Mix overlays), **8 visual looks** (including phone-raw / front-cam selfie / propped-static realism family), and native-feel post-processing (micro-shake, halation, platform-transcode CRF27).
- **391 commerce templates**, live trending topics (Douyin / Toutiao / Google Trends), forensic **`VIDEO.md` Viral DNA** + brand-safe Depth/Pose control plans, and real-cut **Reference Edit Workstation**.

### Audio, Lip-Sync & Foley
- **Free keyless Edge TTS** (`zh / en / ja / ko / es / fr / de`) with word-boundary karaoke timestamps, `[pause]` SSML breaks, and 403 version-rotation retry.
- **5 next-gen local $0 TTS engines + KittenTTS 2 Mini**:
  - **IndexTTS-2.5** (voice cloning + inline Pinyin/CMU/Kana + timing lock)
  - **Qwen3-TTS** (natural-language `voiceDesign` + cloning)
  - **Kokoro-FastAPI** (82M ultra-fast + word timestamps)
  - **CosyVoice 2 / 3** (dialect & emotion instructions)
  - **MOSS-TTS-Nano** (100M CPU-only real-time multilingual cloning)
- **Brand / SKU / Ingredient Pronunciation Dictionary** (`src/lib/pronunciation-dict.ts`).
- **Voice grounding**: phone-mic EQ + AGC compression + continuous room-tone bed for TTS narration (native model voices stay untouched).
- **Unified Cloud & Local Digital-Human Lip-Sync** (`POST /api/project/[id]/lipsync` + dubbing re-sync): `photo_to_talking` (30–90s+) and `video_redub_lipsync` via fal.ai / Atlas or local $0 ComfyUI / WanGP (InfiniteTalk, LongCat-Video-Avatar-1.5, MuseTalk, LatentSync, EchoMimicV3).
- **Opt-in Tactile Product Foley SFX**: `MMAudio` & `HunyuanVideo-Foley` (cloud or local $0).

### Composition, Overlays, QC, Review & Delivery
- **Shell-free FFmpeg pipeline** (`execFile` + `-filter_complex_script`), H.264 High Profile, faststart, 256k AAC.
- **10 deterministic kinetic e-commerce overlay cards + 3-layer foreground depth matte**: `price-drop`, `spec-bullets`, `before-after`, `countdown-bar`, `cta-pill`, `price-drop-slam`, `live-comment-box`, `ticking-checklist`, `tactile-receipt`, `before-after-wipe` ([Interactive Visual Gallery](https://xixihhhh.github.io/clipforge/gallery.html)).
- **Deterministic Video QC Gate (`v0.18.0`)**: Pure local FFmpeg/ffprobe gate catching black frames, AI tail freeze frames (incl. EOF), dead silence, clipping (`astats`/`ebur128`), stream/FPS issues, and Douyin/Xiaohongshu/Shorts/Reels safe-zone subtitle collisions with $0 one-click fixes (`POST /api/project/[id]/video-qc`, `clipforge_run_video_qc`).
- **Standard NLE Export (`v0.18.0`)**: Frame-exact OpenTimelineIO 0.18 (`.otio`), Final Cut Pro XML 1.10 (`.fcpxml`), and Premiere/FCP7 xmeml v4 (`.xml`) with portable relative-path relink packages verified offline by `relink-verify.mjs` (`POST /api/project/[id]/export-nle`, `clipforge_export_nle_package`).
- **Agentic Timeline Patch & Undo Engine (`v0.20.1`)**: CutBridge `v0.9.0`-interoperable non-destructive patch engine (`src/lib/timeline-patch.ts`, `GET/POST /api/project/[id]/timeline-patch`, `clipforge_apply_timeline_patch`) supporting `ripple_delete`, `split_at`, `replace_shot`, `attach_dub_track`, and `apply_qc_fix` with lossless `inversePatch` undo and zero host-path leakage.
- **Shot-Level C2PA / Commercial Provenance Audit (`v0.20.1`)**: Outputs `clipforge.provenance.v1` (`src/lib/provenance-audit.ts`, `GET/POST /api/project/[id]/provenance`, `clipforge_export_provenance`) with per-shot model/version, provider, 5 commercial license tiers, source/output SHA-256 digests, Douyin/TikTok/YouTube disclosure guidance, `green`/`amber`/`red` risk grades, and deterministic `verifyProvenanceBundle()` tamper & license verification.
- **Zero-Spend Provider Sandbox & Model Lifecycle Metadata (`v0.20.1`, `asOf: "2027-01-02"`)**: Offline security & capability matrix in Settings verifying fixed-host domain locks, redirect auth-stripping, idempotency guards, `active` / `legacy` / `deprecated` lifecycle badges (incl. local `MODEL_DEPRECATED` interception for retired OpenAI Sora), and 2027-01 frontline bounds (**Lightricks LTX-2.5 Fast/Pro**, **HappyWan** 45s / 70 refs, `MAGI-2.5` 70 refs, `MAGI-2` 20 refs, `Muse Video 2` 720p/30s, `Seedance 2.6`, `Wan 3.0`, `Veo 3.1`, `LTX-2`) with 0 network calls.
- **Zero-cost BGM Beat-Synced Auto-Cutting** (`clipforge_beat_sync_plan`), **Cut Continuity & Local Mastering** (EBU R128 loudness + opt-in deflicker), **Post-Compose VLM Visual Critic** ($0 layout auto-reposition vs bounded repair), and **Offline 9:16 Phone-Frame `review.html`**.
- **N×M Variant Matrix** (`Hook × Voice × Language × CTA × CaptionPreset`) with dry-run preview & hard `budgetCapUsd` cap.
- **Long-form local Whisper text editing** (up to 2 hours, cancel/resume), [clip workbench](transcript-clips.md), [ASR benchmark](asr-quality.md), [platform framing](platform-framing.md), **Jianying Pro / CapCut Desktop editable drafts**, **OTIO / EDL / CSV** timelines with rhythm markers & WAV audio stems, draft-by-default **Postiz / `social-auto-upload`** bridge, and **`shot-manifest.json` v1.0**.

---

## 2. Supported AI Models (Verified Against Official Docs)

### Video Generation

| Model | Platform | Audio | Modes | Notes |
|---|---|---|---|---|
| **HappyWan / HappyWan Prime** ⭐ | Alibaba Bailian / fal.ai / OpenRouter | Native (30+ langs) | T2V / I2V / ref / video-edit | Wan 4.0-tier flagship: up to **45s** continuous shots (`480p/720p/1080p` 24fps), up to **70 refs** (50 img + 10 vid + 10 aud), 25,000-char prompt; DashScope uses workspace Base URL `{WorkspaceId}.{region}.maas.aliyuncs.com` |
| **Lightricks LTX-2.5 Fast / Pro** ⭐ | fal.ai | Native + Audio-to-Video (Fast) | T2V / I2V | `ltx-2.5-fast`: up to **20s** / **1440p** / native multi-shot & Audio-to-Video; `ltx-2.5-pro`: up to **10s** / 720p·1080p / DFR fine detail & legible on-screen text (`asOf: 2027-01-02`) |
| **MAGI-2.5 / MAGI-2** ⭐ | fal.ai | Native | T2V / I2V / ref / video-edit | Sand.ai flagship: 4–30s, 1080p 25fps, synced dialogue/Foley/score; MAGI-2.5 up to 70 refs (50 img + 10 vid + 10 aud), MAGI-2 up to 20 mixed refs |
| **Seedance 2.6 / 2.6 Flash** ⭐ | Volcengine Ark / OpenRouter / lxmone | Native | T2V / I2V / ref / first-last | 4–30s, 720p/1080p/4K, up to 30 img + 10 vid + 10 aud refs |
| **Meta Muse Video 2** ⭐ | OpenRouter / fal.ai | Native | T2V / I2V / ref / continue | 4–30s, 720p 24fps (`$0.08/s` on OpenRouter), up to 20 ref images & first/last frame |
| **Seedance 2.5 / Flash** ⭐ | Atlas Cloud / ImagineArt | Native | T2V / I2V / ref / first-last | Default for **15–30s Hero Shot** (4–30s, ~$0.134/s on Atlas; opt-in BYOK on ImagineArt `#67`) |
| **Wan 3.0 / Wan 3.0 Prime** | Alibaba Bailian / Atlas / OpenRouter / fal.ai | Native | T2V / I2V / ref | Up to 30s 1080p native audio (~$0.04–$0.061/s on Atlas) |
| **MiniMax H3** ⭐ | Atlas Cloud | Native stereo | T2V / I2V / ref / first-last | Omni-modal 2K, 4–15s, mixed image/video/audio refs (~$0.038/s) |
| **MiniMax H3 Max** | Atlas Cloud | — | T2V / I2V | Economical per-shot motion (~$0.048/s, 5–15s, up to 768p) |
| **Local ComfyUI / WanGP / LTX-2.5** | Local GPU | Optional | T2V / I2V / VACE / Lip-Sync | $0 cloud API fees; WanGP GPU-poor mode (6–12 GB VRAM) + 4 workflows in `workflows/comfyui/` |
| **Custom Video Relay** (`#59`) | Any Relay | Model-dependent | Passthrough | Verified with 1-click `/models` & endpoint-shape probe |
| **Seedance 2.0 / 2.0 Mini** | Atlas Cloud | Native | T2V / I2V / ref / first-last | Native audio, 4–15s, up to 1440p |
| **Kling O3 / 3.0 Pro** | Atlas Cloud / fal.ai | Native | T2V / I2V / ref / first-last | Multi-shot narrative + face binding |
| **Veo 3.1** | Atlas Cloud / fal.ai | Native | T2V / I2V / first-last | Google flagship, 4/6/8s, up to 4K |
| **Wan 2.7 / Wanxiang 2.6** | Atlas Cloud / Bailian | Native (2.7) | T2V / I2V / ref | Voice-clone refs & product I2V |
| **Vidu Q3 Pro / Hailuo 2.3 / Luma Ray 2 / Seedance 1.5 Pro** | Atlas / fal.ai / Volcengine / Replicate | — | T2V / I2V / first-last | Transitions & physics motion |

> Default resolution is **720p** (1080p bills ~4.5× the 480p base rate). With Atlas Cloud enabled, ClipForge also **dynamically discovers 200+ video models** live from the catalog.

### Image Generation

| Model | Platform | Notes |
|---|---|---|
| **GPT Image 2.6 Flare** | fal.ai | High-craft editorial & product-fidelity keyframes |
| **GPT Image 2** ⭐ | Atlas Cloud / fal.ai / OpenAI | Natural-language product-fidelity editing (relight/re-background locking the SKU) |
| **ImagineArt 2.0 / 2.0 Edit** | ImagineArt | Opt-in BYOK text-to-image and multi-image (1–3) product-locked editing (`#67`) |
| **Nano Banana 2** | Atlas Cloud | High-consistency image editing |
| **FLUX.2 Pro / Recraft V4 Pro** | fal.ai | High-aesthetic generation & design layouts |
| **Seedream 5.0 Lite** | Volcengine / Atlas Cloud | CJK-optimized subject-locked editing |
| **Wanxiang / Kolors / Qwen-Image** | Alibaba Bailian / SiliconFlow | Domestic commerce scenes |

### Free Stock & Audio Libraries

| Source | Key-Free | Media | Notes |
|---|:---:|---|---|
| **Openverse** | ✅ | Image / Music / SFX | CC-licensed, zero-config |
| **Wikimedia Commons** | ✅ | Image / **Video** / Audio | Key-free real video B-roll & BGM |
| **NASA / Internet Archive** | ✅ | Image / Video / Audio | Opt-in public-domain documentary archives |
| **Local Material Pool** | ✅ | Image / Video | Prioritized first for same-source shot consistency |
| **Pixabay / Pexels / Coverr** | Free Key | Video / Image | Commercial-use real B-roll |
| **Jamendo / Freesound** | Free Key | BGM / SFX | Filtered to commercial CC0 / CC-BY only |

---

## 3. CLI Quick Reference

```bash
node bin/clipforge.mjs trends                                            # Trending topics (--geo US / JP / GB)
node bin/clipforge.mjs create --topic "Pour-over coffee" --quality hd --bgm --bgm-volume 24
node bin/clipforge.mjs product --url "https://..." --compose --bgm       # Product URL -> finished video
node bin/clipforge.mjs import --project <id> --file my-script.txt        # Bring your own script
node bin/clipforge.mjs dub --project <id> --lang fr                      # Dub to en/ja/ko/es/zh/fr/de
node bin/clipforge.mjs shot-manifest --project <id> --out shot-manifest.json
node bin/clipforge.mjs shot-manifest --project <id> --import shot-manifest.json
node bin/clipforge.mjs review --project <id> --platform douyin --out review.zip  # Extract all three files together
node bin/clipforge.mjs qc --project <id>                                 # Automated video QC
node bin/clipforge.mjs gate --project <id> --strict                      # CI-ready release gate (exit 2 on block)
node bin/clipforge.mjs timeline --project <id> --media <mediaId> --plan edit.json --format otio --out edit.otio
```

---

## 4. Tech Stack & Repository Layout

- **Frontend**: Next.js 16 + React 19 + TypeScript 6 (strict) + Tailwind CSS 4 + Zustand
- **Backend & Storage**: Next.js Route Handlers + SQLite + Drizzle ORM (auto-migrates on start)
- **Media & NLE**: FFmpeg (`execFile` + `-filter_complex_script`), `sharp >= 0.35.6`, Jianying/CapCut/OTIO/EDL/CSV exporters, optional [`remotion/`](../remotion/README.md)
- **Distribution**: Electron Desktop (`.dmg` / `.exe` / `.AppImage`, Homebrew Cask & Scoop), GHCR Docker (`ghcr.io/xixihhhh/clipforge`), `clipforge-mcp v0.6.1` (46 tools), Agent Skills (`skills/`), and universal plugin manifests (`plugin.json`, `.claude-plugin/`, `.codex-plugin/`, `.agents/plugins/`, `.cursor-plugin/`, `.clawhub/`, `skills.sh.json`).

```text
clipforge/
├── src/app/                 # Pages (Studio / Products / Batch / Settings / Project) & API routes
├── src/lib/providers/       # 9 cloud providers (incl. OpenRouter and ImagineArt) + custom relay probe + local WanGP/ComfyUI + stock engine
├── src/lib/script-engine/   # 5-judge panel + 16 hooks + multilingual dubbing + platform SEO
├── src/lib/video-composer/  # FFmpeg pipeline, 10 kinetic overlays, beat-sync, QC, mastering, NLE exporters
├── src/lib/shot-manifest.ts # Unified cross-repo shot-manifest.json v1.0 contract
├── workflows/comfyui/       # 4 turnkey $0 e-commerce ComfyUI workflows
├── mcp/                     # clipforge-mcp v0.6.1 zero-clone stdio MCP server (46 tools)
├── skills/                  # clipforge-video + script-judges agent skills
├── electron/                # Desktop packaging (.dmg / .exe / .AppImage)
└── docs/                    # Website, Interactive Visual Gallery, guides, release notes & llms.txt
```
