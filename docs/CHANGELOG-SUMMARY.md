# ClipForge Changelog Summary (`v0.8.90 – v0.20.2`)

## [v0.20.2](releases/v0.20.2.md) — One-Click CutStudio Production Bundle Export & `clipforge-mcp v0.6.2` (47 Tools)

- Add deterministic **CutStudio Production Project Exporter** (`src/lib/cutstudio-export.ts`, `GET/POST /api/project/[id]/export-cutstudio`) packaging ClipForge storyboard clips, `video-qc` findings, C2PA 2.1 `clipforge.provenance.v1` provenance manifests, and optional CutBridge-compatible `TimelinePatch` edits into portable, zero-host-path `cutstudio.project.v1.json` bundles ready for CutStudio multi-track director editing and NLE delivery.
- Add direct **Export to CutStudio** quick button and dedicated `CutStudioExportPanel` on `/project/[id]/export` with FPS selection, Timeline Patch toggle, optional live Video QC, one-click `.cutstudio.project.v1.json` download, and copyable `cutstudio run` command.
- Ship **`clipforge-mcp v0.6.2`** (**47 annotated MCP tools**) adding `clipforge_export_cutstudio_bundle` (alias `export_cutstudio_bundle`, `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`) while preserving ESLint `0/0`, Electron 42 / SQLite ABI 146, and 0-warning `claude plugin validate --strict --profile directory .`.

## [v0.20.1](releases/v0.20.1.md) — Official Directory Readiness: 100% MCP `annotations`, 512×512 Brand Icon & Zero-Upload Suite Navigation

- Complete standard MCP `ToolAnnotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) across all **46** `clipforge-mcp` tools in `mcp/clipforge-mcp.mjs`, guarded by live stdio JSON-RPC assertions in `src/lib/__tests__/craft-mcp-cli-gallery.test.ts`, and ship **`clipforge-mcp v0.6.1`**.
- Add a minimalist geometric 512×512 PNG brand icon at `.claude-plugin/icon.png` declared across `plugin.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, and `.cursor-plugin/plugin.json`, add `.claude-plugin/marketplace.json` description metadata, and remove tracked root `CLAUDE.md` stub so `claude plugin validate --strict .` passes with **0 warnings** and **0 `ICON_MISSING`**.
- Add a concise **Zero-Upload Playgrounds & Unified Video Suite** showcase right below the hero in `README.md` / `README.zh-CN.md` linking CutStudio, BeatDeck, CutBridge Inspector, MCPTape SkillGate, HotClip Review Challenge, and Dramake Animatic & Continuity Labs while preserving 0 ESLint errors / 0 warnings.

## [v0.20.0](releases/v0.20.0.md) — LTX-2.5, Agentic Timeline Patch, Shot-Level C2PA Provenance Audit & IPv6 SSRF Hardening

- Merge community security PR `#85` (`@KartikSgh`) canonicalizing IPv6 and embedded IPv4 literals in `ssrf-guard.ts` and `asset-persistence.ts`, and upgrade `minimatch@11.0.33` + `tar@8.2.4` via targeted `pnpm.overrides` to clear all 4 `minimatch`/`tar` Dependabot alerts while preserving Electron 42 / `better-sqlite3` ABI 146.
- Add Lightricks **LTX-2.5** (`fal-ai/ltx-2.5/text-to-video/fast` — up to 20s / 1440p / native multi-shot / Audio-to-Video; `fal-ai/ltx-2.5/text-to-video/pro` — up to 10s / 720p·1080p / DFR fine detail & on-screen text) with `asOf: "2027-01-02"` across `fal-ai.ts`, `model-capabilities.ts`, and `provider-sandbox.ts`.
- Add non-destructive **Agentic Timeline Patch & Undo Engine** (`src/lib/timeline-patch.ts`, `GET/POST /api/project/[id]/timeline-patch`, Export-page card, `clipforge_apply_timeline_patch`) interoperable with CutBridge `v0.9.0`, supporting `ripple_delete`, `split_at`, `replace_shot`, `attach_dub_track`, and `apply_qc_fix` with lossless `inversePatch` undo.
- Add **Shot-Level C2PA / Commercial Provenance Compliance Audit Bundle** (`src/lib/provenance-audit.ts`, `GET/POST /api/project/[id]/provenance`, Export-page card, `clipforge_export_provenance`) emitting `clipforge.provenance.v1` with 5 commercial license tiers, source/output SHA-256 digests, Douyin/TikTok/YouTube disclosure guidance, `green`/`amber`/`red` risk grades, and deterministic `verifyProvenanceBundle()` tamper & license interception.
- Ship **`clipforge-mcp v0.6.0`** (**46 MCP tools**) with 0 ESLint warnings across the repository.

## [v0.19.1](releases/v0.19.1.md) — Alibaba HappyWan (45s / 70-Reference Flagship) Support

- Add **Alibaba HappyWan** (Wan 4.0-tier flagship: up to **45s** continuous shots, `480p/720p/1080p` at `24fps`, 30+ language native audio, up to **70 multimodal refs**: 50 images + 10 videos + 10 audios, `videoEdit` & `videoExtend`, 25,000-char prompt limit) across **Alibaba Bailian DashScope** (`happywan` / `happywan-prime` with workspace Base URL `{WorkspaceId}.{region}.maas.aliyuncs.com` guidance), **fal.ai** (`alibaba/happy-wan/text-to-video`, `alibaba/happy-wan/image-to-video`), and **OpenRouter** (`alibaba/happywan`, `alibaba/happywan-prime`).
- Wire full HappyWan capability detection (`model-capabilities.ts`) and 45s / 70-reference zero-spend offline preflight checks (`provider-sandbox.ts`), and ship **`clipforge-mcp v0.5.2`** (44 MCP tools).

## [v0.19.0](releases/v0.19.0.md) — 2026-12 Frontline Model Refresh, Sora Retirement Guard & Model Lifecycle Metadata

- Add staleness-prevention lifecycle metadata (`asOf`, `lifecycle: "active" | "legacy" | "deprecated"`, `replacementModelId`, `deprecationNote`) across `Model`, `model-capabilities.ts`, and `provider-sandbox.ts`, with full capability recognition for **Sand.ai MAGI-2.5** (1080p 25fps, up to 70 multimodal refs: 50 img + 10 vid + 10 aud, `videoEdit` & `videoExtend`), **MAGI-2** (20 mixed refs), **Seedance 2.6** (30 img + 10 vid + 10 aud), **Meta Muse Video 2** (720p 24fps, 4–30s, up to 20 refs), **Wan 3.0**, **Veo 3.1**, **Vidu Q3**, and **LTX-2**.
- Remove retired OpenAI Sora (`sora-2` / `sora-2-pro`, shut down 2026-09-24) from default `listModels()` and intercept explicit calls locally with `ProviderError("MODEL_DEPRECATED", 410)` and zero outbound network traffic.
- Refresh 6 provider catalogs (`volcengine.ts`, `alibaba.ts`, `openrouter.ts`, `fal-ai.ts`, `replicate.ts`, `atlas-onekey.ts`) to 2026-12-31 frontline rosters while preserving legacy route compatibility, upgrade the Settings Offline Sandbox with lifecycle badges and preflight checks, and ship **`clipforge-mcp v0.5.1`** (44 MCP tools).

## [v0.18.0](releases/v0.18.0.md) — Deterministic Video QC Gate, Standard NLE Export & Zero-Spend Provider Sandbox

- Add a zero-spend FFmpeg **Deterministic Video QC Gate** (`src/lib/video-qc.ts`, `POST /api/project/[id]/video-qc`, `clipforge_run_video_qc`) catching black frames, AI tail freezes (including EOF static tails), dead silence, audio clipping, stream/FPS defects, and Douyin/Xiaohongshu/Shorts/Reels safe-zone subtitle collisions, with $0 one-click `trim_tail_freeze` and `normalize_loudness` fixes.
- Add frame-exact **Standard NLE Export** (`src/lib/nle-export.ts`, `POST /api/project/[id]/export-nle`, `clipforge_export_nle_package`) for OpenTimelineIO 0.18 (`.otio`), Final Cut Pro XML 1.10 (`.fcpxml`), and Premiere/FCP7 xmeml v4 (`.xml`) with portable relative-path relink bundles verified offline by `relink-verify.mjs`.
- Add the **Zero-Spend Provider Offline Sandbox** (`src/lib/provider-sandbox.ts`, `Settings → Offline sandbox`) exposing fixed-host domain locks, redirect auth-stripping, idempotency protection, and offline `MediaInputs` parameter validation with 0 network calls.
- Clear all 46 existing ESLint warnings (`pnpm lint` reaches 0 errors / 0 warnings) and ship **`clipforge-mcp v0.5.0`** (44 MCP tools).

## [v0.17.0](releases/v0.17.0.md) — Optional media provider and safer task recovery

- Enable lxmone.xyz with your own key in Settings. Check the provider's rates before generating.
- Preview the billed parameters locally and resume a video job by its original ID after a connection loss.
- Use the [declarative adapter guide](adding-a-provider.md) for fixed-host OpenAI-compatible media APIs.
- ClipForge MCP 0.4.1 updates the release package and installation links. All 42 tools keep their existing interfaces.

## [v0.16.0](releases/v0.16.0.md) — Check spoken audio and verify portable revisions

- Review the exact shot and time range when the source or rendered mix contains sound. Old speech and burned-in text require manual correction.
- Export a portable revision and verify media, relative paths and unresolved audio offline with the CLI or MCP 0.4.0.
- Import and export HotClip `brand-style.v1` titles with four presets and a rendered preview.

> Full per-version release notes: [v0.15.1](releases/v0.15.1.md) · [v0.15.0](releases/v0.15.0.md) · [v0.14.0](releases/v0.14.0.md) · [v0.13.3](releases/v0.13.3.md) · [v0.13.2](releases/v0.13.2.md) · [v0.13.1](releases/v0.13.1.md) · [v0.13.0](releases/v0.13.0.md) · [v0.11.2](releases/v0.11.2.md) · [v0.11.1](releases/v0.11.1.md) · [v0.11.0](releases/v0.11.0.md) · [v0.10.0](releases/v0.10.0.md) · [v0.9.12](releases/v0.9.12.md) · [GitHub Releases](https://github.com/xixihhhh/clipforge/releases)

## `v0.15.1` — Portable caption drafts and review scope

- Export a relative-path draft and a SHA-256 relink manifest with each caption revision. The six-file ZIP does not include media.
- Fix conflicting price lines before export. Check the original speech and burned-in text by hand, then render and review a new MP4. Approval for the source cut stays with that MP4.
- MCP 0.3.6 returns the manifest link. The local sample workflow needs no key. Generating new shots with an API may incur provider fees.

## `v0.15.0` — Local sample packs, caption revisions and opt-in OpenRouter

- Clone a widescreen SaaS launch or a portrait podcast quote card alongside the coffee demo. Replace images and copy offline.
- Revise captions and prices without another generation. Export SRT, VTT, a Jianying draft and a per-shot receipt using the UI or `clipforge_revise_subtitles` in MCP 0.3.5.
- Add disabled-by-default OpenRouter media and speech, authenticated key checks, persistent video recovery and credential-free signed downloads.
- Support both the bundled FFmpeg and FFmpeg 9 filter-script syntax.

## `v0.14.0` — Portable reviews and recoverable gateway orders

- Download the review ZIP with the MP4, compare SHA-256 and project revisions, and import timestamped feedback without editing the project.
- Edit the four-shot coffee sample with your own image. Local captions and rendering require no provider.
- MuxGate submissions are recorded before dispatch. Read-only relay discovery reports model availability separately from video generation.
- Preserve cross-cut dialogue IDs, scope OpenRouter attribution to its own host, and install `clipforge-mcp 0.3.4` from GitHub Releases.

## `v0.13.3` — Open manifest interchange

- Import any compliant v1.0 producer. Preserve original IDs, speeds, overlaps, cue times, metadata and extensions when exporting again.
- Review unlinked media and unsupported fields in the API and `clipforge-mcp v0.3.3` warnings.

## `v0.13.2` — ImagineArt 2.0 & Seedance 2.5 Provider (`#67`), Zero High/Critical Security Advisories, Node 24 CI & 5-Language Docs
- **ImagineArt Provider (Community PR `#67` by `@sx4im`)**: opt-in BYOK card (off by default, settings store v6 migration) adding **`ImagineArt 2.0` / `2.0 Edit`** (product-locked multi-image editing, 1–3 refs) and **`Seedance 2.5` / `Seedance 2.5 Flash`** (4–30s video with native audio), wired into two-phase spend protection, one-shot **`storyboard-film`** resolution, mutually-exclusive **`video-control-plan`** frames/references routing (with explicit audio-off guard outside reference mode), multi-image edit allowlist, and strict `api.imagine.art` URL/key/redirect isolation.
- **Zero Critical / Zero High Security Advisories**: added `tar@^8.2.1` override in `package.json`, clearing all 18 remaining `tar@7` advisories (Dependabot alerts reduced to 5 dev/medium/low only — **0 Critical / 0 High** repository-wide).
- **Node 24 CI & Weekly Security Audit**: upgraded all GitHub Actions workflows (`ci.yml`, `release.yml`, `docker-publish.yml`) to Node 24 runtimes (`actions/checkout@v7`, `actions/setup-node@v7`, `pnpm/action-setup@v6`, `softprops/action-gh-release@v3`, latest Docker Buildx/Login/Metadata/Build-Push actions) and added the scheduled weekly **`Security Audit`** workflow (`security.yml`).
- **Hero Conversion, 13 Website Pages Sync & 5-Language Docs**: added looping hero preview GIF (`docs/videos/demo-coffee-preview.gif`, 1.09 MiB), 1280×640 `docs/social-preview.png` Open Graph card, synchronized all 13 website HTML pages to `v0.13.2` + Open AI Video Suite navigation bar, added Japanese (`README.ja.md`), Korean (`README.ko.md`), and Spanish (`README.es.md`) READMEs, added Homebrew Cask & Scoop one-line installs, and shipped **`clipforge-mcp v0.3.2`**.

## `v0.13.1` — Supply-Chain Security Governance, Asset SSRF Hardening, Canonical `shot-manifest.json` v1.0, Universal Agent Plugins & Community Health
- **Dependency Security Governance**: removed `shadcn` runtime dependency (inlined `src/app/shadcn-tailwind.css`), upgraded `drizzle-orm` (`^0.45.4`), `@modelcontextprotocol/sdk` (`^1.32.3`), `electron` (`^42.11.18`), `vitest` (`^4.1.12`), `vite` (`^8.4.6`), and added targeted `pnpm.overrides` — cutting Dependabot alerts from **214 → 23** (**0 Critical**; **0 Critical / 0 High** in production runtime dependencies).
- **Asset Persistence SSRF & Redirect Hardening**: added `assertSafeAssetUrl()` in `src/lib/asset-persistence.ts` (scheme checks, DNS private/loopback/metadata IP blocking, production HTTPS enforcement, `redirect: "error"`, timeout) with deterministic offline unit tests (`asset-persistence.test.ts`).
- **Canonical Cross-Repo `shot-manifest.json` v1.0**: normalized `tracks[].kind` to `video | audio | subtitle | overlay` (moving audio sub-kinds to `role`) and filtered non-video entries out of `shots[]` on import across ClipForge, HotClip, and Dramake.
- **Universal Agent Plugin Ecosystem & `install.md`**: standardized plugin/marketplace manifests for Claude Code, OpenAI Codex, Cursor, `agent-plugins.org` 1.0 (`plugin.json`), `skills.sh`, and OpenClaw / ClawHub, added `install.md`, shipped **`clipforge-mcp v0.3.1`**, and verified everything with `plugin-manifests.test.ts`.
- **100% Community Health & Windows CI**: added `SECURITY.md`, `PRIVACY.md`, `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md` (with the 10-point provider self-check & `docs/CONTRIBUTING-PROVIDERS.md`), `AGENTS.md`, YAML Issue Forms, Dependabot config, and a Windows CI test job (including SQLite handle cleanup on Windows).
- **Streamlined Docs, WebP Banners & Suite Website**: slimmed READMEs (`71 KB → 17 KB`), moved catalogs to `docs/FEATURES.md` & `docs/CHANGELOG-SUMMARY.md`, added compressed WebP banners, Open AI Video Suite navigation across READMEs and `docs/index.html` / `docs/en.html`, and `docs/llms.txt`.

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
