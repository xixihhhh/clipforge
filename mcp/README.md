# ClipForge MCP Server (`clipforge-mcp v0.6.2`)

Drive ClipForge's keyless AI short-video & e-commerce pipeline from **Claude Code, Codex, Cursor, Claude Desktop, OpenClaw**, or any MCP client — one sentence or a product URL in, finished vertical videos, 10 kinetic overlay cards, offline phone-frame `review.html`, N×M A/B variants, or Jianying/CapCut editable drafts out.

让 **Claude Code / Codex / Cursor / Claude Desktop / OpenClaw** 等任意 MCP 客户端直接调用 ClipForge 的短视频与带货流水线——一句主题或商品链接，自动产出成片、10 款动效贴片卡、离线手机框审片页、N×M 变体矩阵或剪映/CapCut 可编辑草稿。

> 🌐 **Interactive Visual Gallery**: [https://xixihhhh.github.io/clipforge/gallery.html](https://xixihhhh.github.io/clipforge/gallery.html) — inspect all 10 inline-SVG overlay presets, 3-layer depth matte, 5-platform safe zones, and copyable MCP/CLI snippets.

> This server is a thin stdio wrapper over ClipForge's HTTP API — start a ClipForge instance first (`docker run -d -p 3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge`, the desktop app, or `pnpm dev` / `pnpm start`). Stock footage and Edge TTS are **keyless**; only script generation needs an OpenAI-compatible LLM key.
>
> 本服务是 ClipForge HTTP API 的薄封装：复用其全部编排（脚本引擎 / 免费素材 / 免费 Edge TTS + KittenTTS 2 Mini 本地兜底 / FFmpeg 合成 / 剪映草稿导出）。运行前需先启动 ClipForge 实例。

---

## Zero-Clone Quick Connect (GitHub Release Tarball)

Requires **Node.js ≥ 18**. Except for offline relink verification, tools need a running ClipForge instance (`CLIPFORGE_BASE_URL`, default `http://localhost:3000`).

> Use the versioned GitHub Release tarball below to run `clipforge-mcp` without cloning the repository.

### 1. Claude Code

```bash
# Direct zero-clone MCP install (GitHub Release tarball)
claude mcp add clipforge \
  -e CLIPFORGE_BASE_URL=http://localhost:3000 \
  -e CLIPFORGE_LLM_BASE_URL=https://api.atlascloud.ai/v1 \
  -e CLIPFORGE_LLM_API_KEY=sk-... \
  -e CLIPFORGE_LLM_MODEL=deepseek-ai/deepseek-v4-pro \
  -- npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.20.2/clipforge-mcp-0.6.2.tgz clipforge-mcp
```

Or install the **Universal / Claude Code Plugin** (`.claude-plugin/marketplace.json` & `.agents/plugins/marketplace.json` — bundles `clipforge-video` + `script-judges` skills and `clipforge-mcp v0.6.2` together):

```text
/plugin marketplace add xixihhhh/clipforge
/plugin install clipforge@clipforge
```

### 2. OpenAI Codex CLI

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.clipforge]
command = "npx"
args = [
  "-y",
  "--package",
  "https://github.com/xixihhhh/clipforge/releases/download/v0.20.2/clipforge-mcp-0.6.2.tgz",
  "clipforge-mcp",
]

[mcp_servers.clipforge.env]
CLIPFORGE_BASE_URL = "http://localhost:3000"
CLIPFORGE_LLM_BASE_URL = "https://api.atlascloud.ai/v1"
CLIPFORGE_LLM_API_KEY = "sk-..."
CLIPFORGE_LLM_MODEL = "deepseek-ai/deepseek-v4-pro"
```

### 3. Cursor & Claude Desktop

Add to `~/.cursor/mcp.json` (Cursor) or `claude_desktop_config.json` (Claude Desktop):

```json
{
  "mcpServers": {
    "clipforge": {
      "command": "npx",
      "args": [
        "-y",
        "--package",
        "https://github.com/xixihhhh/clipforge/releases/download/v0.20.2/clipforge-mcp-0.6.2.tgz",
        "clipforge-mcp"
      ],
      "env": {
        "CLIPFORGE_BASE_URL": "http://localhost:3000",
        "CLIPFORGE_LLM_BASE_URL": "https://api.atlascloud.ai/v1",
        "CLIPFORGE_LLM_API_KEY": "sk-...",
        "CLIPFORGE_LLM_MODEL": "deepseek-ai/deepseek-v4-pro"
      }
    }
  }
}
```

### 4. OpenClaw / ClawHub & Universal Agent Plugins

ClipForge ships [`.clawhub/manifest.json`](../.clawhub/manifest.json), [`.claude-plugin/marketplace.json`](../.claude-plugin/marketplace.json), and [`.agents/plugins/marketplace.json`](../.agents/plugins/marketplace.json) declaring `clipforge-video`, `script-judges`, and `clipforge-mcp`:

```bash
# Install skills across 70+ agent hosts (OpenClaw, Claude Code, Codex, Cursor, Windsurf, Antigravity, ...)
npx skills add xixihhhh/clipforge
```

### Local Clone / Dev Mode

```bash
pnpm mcp            # = node mcp/clipforge-mcp.mjs (stdio)
```

---

## Tools (`v0.6.2` — 46 MCP Tools)

### Added in `v0.6.2` (`ClipForge v0.20.2`)

| Tool | Description | Needs LLM Key |
|------|-------------|:---:|
| `clipforge_apply_timeline_patch` | Non-destructive Agentic Timeline Patch & Undo engine (`POST /api/project/:id/timeline-patch`, interoperable with **CutBridge v0.9.0**): applies `ripple_delete`, `split_at`, `replace_shot`, `attach_dub_track`, and `apply_qc_fix` with lossless `inversePatch` undo, `dryRun` preview, and zero host-path leakage | — |
| `clipforge_export_provenance` | Shot-level **C2PA / Commercial Provenance Compliance Audit Bundle** (`GET/POST /api/project/:id/provenance`): emits `clipforge.provenance.v1` with per-shot model/version, provider, 5 commercial license tiers (`commercial-api` / `open-weights-apache2` / `open-weights-community` / `local-original` / `unknown`), source/output SHA-256 digests, Douyin/TikTok/YouTube AI disclosure advice, `green`/`amber`/`red` risk grades, and deterministic `verifyProvenanceBundle()` tamper & license verification | — |
| `clipforge_export_cutstudio_bundle` | One-click **CutStudio Production Project Bundle** (`GET/POST /api/project/:id/export-cutstudio`, alias `export_cutstudio_bundle`, `readOnlyHint: true`): packages storyboard clips, `video-qc` findings, C2PA 2.1 `clipforge.provenance.v1` provenance, and optional CutBridge-compatible `TimelinePatch` edits into portable, zero-host-path `cutstudio.project.v1.json` ready for CutStudio director editing & NLE export | — |

> Unprefixed aliases `apply_timeline_patch` and `export_provenance` are also accepted at call time.

### Added in `v0.5.0–v0.5.2` (`ClipForge v0.18.0–v0.19.1`)

| Tool | Description | Needs LLM Key |
|------|-------------|:---:|
| `clipforge_run_video_qc` | Deterministic zero-spend Video QC Gate (`POST /api/project/:id/video-qc`): pure local FFmpeg/ffprobe detection of black frames, AI tail freezes, dead silence, audio clipping (`astats`/`ebur128`), stream/FPS integrity, and Douyin/Xiaohongshu/Shorts/Reels safe-zone subtitle occlusion, with optional $0 fixes (`trim_tail_freeze`, `normalize_loudness`) | — |
| `clipforge_export_nle_package` | Frame-exact NLE export (`POST /api/project/:id/export-nle`) to **OpenTimelineIO 0.18** (`.otio`), **Final Cut Pro XML 1.10** (`.fcpxml`), and **Premiere/FCP7 xmeml v4** (`.xml`) with portable relative-path relink bundles verified offline by `relink-verify` | — |

> Unprefixed aliases `run_video_qc` and `export_nle_package` are also accepted at call time.

### Packaging update in 0.4.1

The install links now point to the ClipForge v0.17.0 release. The 42 tool interfaces are unchanged.

### New in 0.4.0

`clipforge_relink_verify` runs **offline** on the MCP host. Pass `{"packageDir":"./changes","mediaDir":"./originals"}` after unzipping a revision. Omit `mediaDir` when media is bundled. This tool needs no running ClipForge instance. The package also installs the standalone command `relink-verify --package ./changes`. Inspect `errors` and `exitCode`. Missing, changed or unsafe files and unresolved audio return a nonzero code and `isError`. Verification never grants delivery approval.

`clipforge_revise_subtitles` now probes source clips and rendered audio locally. Read `revisionDiff.spokenAudioRisk` from the dry run. Music can trigger a warning. Only after a human confirms the words match every flagged edit may you send `audioReview: "confirmed"` with `audioReviewKey` set to this preview's `reviewKey`. When speech needs correction use `"needs_redub"` and keep the draft out of delivery. Use `portable: true` for the standalone verifier. Add `includeMedia: true` only with explicit sharing permission for the full source files, up to 128 MiB total.

`clipforge_compose` accepts a HotClip `brandStyle` object. See the [CLI, review and style guide](https://github.com/xixihhhh/clipforge/blob/v0.16.0/docs/releases/v0.16.0.md).

Use `clipforge_revise_subtitles` to correct a caption or a price on an existing cut. The tool runs locally, sends no model requests and preserves the original video, speech and script. Start with a read-only preview.

```json
{"projectId":"PROJECT-ID","compositionId":"CUT-ID","dryRun":true,"edits":[{"shotId":2,"text":"This week only","price":"$19.90"}]}
```

Use `edits: []` to inspect the available shots. Use the original shot ID, independent of the caption index. Omitted fields stay unchanged and an empty string clears the corresponding field. To export, send the same arguments with the returned `sourceKey` and `dryRun: false`. Download the ZIP or one of the six files from the returned URLs. To continue from an exported revision, pass its `revisionId` as `baseRevisionId`.

Source media is excluded by default. Verify the original files against `relink-manifest.json` by filename, size and SHA-256, then relink them at the relative paths in the draft. If a price is already present in the caption, update it along with the price field. Check `compositionFallbackShotIds` and `manualVerificationRequired` in `revision-diff.json`. Listen for the old price and inspect burned-in text. Correct any conflicts, then render and review a new MP4. An approval covers only the reviewed MP4. The review tool rejects caption revision targets.

### Added in `v0.3.0` (`ClipForge v0.13.0`)

| Tool | Description | Needs LLM Key |
|------|-------------|:---:|
| `clipforge_export_review_page` | Download `packageUrl` or keep the entire directory around `filePath`. Open `review.html` and select the adjacent `final.mp4` to verify it before annotating. Import feedback from Export. | — |
| `clipforge_render_viral_dna` | Local zero-cost tool: compile structured viral breakdown (6 shot modalities, hook psychology, cuts/10s & BPM, camera/lighting) into forensic `VIDEO.md`, `shot-manifest.json` v1.0, and brand-safe Depth / OpenPose / Canny control plans for Seedance 2.5 / MiniMax H3 / Wan VACE | — |
| `clipforge_beat_sync_plan` | Local zero-cost tool: snap shot cuts, overlay entrances, or shot durations to musical beats / BPM grid (`±0.25s` tolerance) with strict minimum-duration and monotonic timestamp guarantees | — |
| `clipforge_visual_critic_prompt` | Local zero-cost tool: build a VLM frame-audit prompt comparing `[originalProductPhoto, renderedContactSheet]` against 5-platform safe zones, and route VLM defect JSON into **$0 auto-reposition patches** vs bounded generative repair plans | — |

### Added in `v0.2.0` (`ClipForge v0.12.0`)

| Tool | Description | Needs LLM Key |
|------|-------------|:---:|
| `clipforge_compile_variant_matrix` | 1-Reference → N×M A/B Variant Matrix (`Hook × Voice × Language × CTA × CaptionPreset`) with budget cap (`budgetCapUsd`). Defaults to `dryRun: true`; `dryRun: false` enqueues budget-approved renders on persisted projects | Optional |
| `clipforge_export_jianying_draft` | Export an editable **Jianying Pro / CapCut Desktop** draft package with timeline, separate subtitle track, audio stems, and overlay metadata (`POST /api/project/:id/export-jianying`) | — |
| `clipforge_probe_video_relay` | Read model and route declarations. A public catalog or OPTIONS response cannot confirm key validity, video generation, polling or download. | — |
| `clipforge_list_ecommerce_overlay_presets` | Local metadata tool (zero network calls) returning all **10 deterministic code-rendered overlay card presets** (core 5 + kinetic 5: `price-drop-slam`, `live-comment-box`, `ticking-checklist`, `tactile-receipt`, `before-after-wipe` with entrance motion & 3-layer depth matte) + unified `shot-manifest.json` v1.0 spec | — |
| `clipforge_export_shot_manifest` | Export a project's selected script and linked shot assets as cross-repo `shot-manifest.json` v1.0 (`GET /api/project/:id/shot-manifest`) | — |
| `clipforge_import_shot_manifest` | Validate and import a `shot-manifest.json` v1.0 (from any compliant v1.0 producer) into a project as a new selected script with portable asset linking (`POST /api/project/:id/shot-manifest`) | — |

> Unprefixed aliases (`export_review_page`, `render_viral_dna`, `beat_sync_plan`, `visual_critic_prompt`, `compile_variant_matrix`, `export_jianying_draft`, `probe_video_relay`, `list_ecommerce_overlay_presets`, `export_shot_manifest`, `import_shot_manifest`) are also accepted at call time.

### Core Production, Editing & Delivery Tools

| Tool | 说明 / Description | Needs LLM Key |
|------|------|:---:|
| `clipforge_create_video` | One-sentence topic → script → judge panel → free stock → free TTS + captions → FFmpeg vertical MP4 | ✅ |
| `clipforge_ingest_product` | Product URL → extract title/price/images (JSON-LD > OG > Twitter > meta) → create commerce project | — |
| `clipforge_product_script` | One-shot URL → commerce project + multi-variant sales scripts (auto-casts dialogue voices, applies conversion flywheel) | ✅ |
| `clipforge_generate_script` | Generate de-commercialized topic narration script + English stock keywords | ✅ |
| `clipforge_import_script` | Import your own written narration and split into shots (no AI generation) | — |
| `clipforge_update_shots` | Surgical per-shot voiceover / visual / camera patch (keeps judge rewrites intact) | — |
| `clipforge_search_stock` | Search commercial-use free stock (keyless Openverse / Wikimedia + optional Pexels / Pixabay) | — |
| `clipforge_list_projects` | List projects (`id`, `name`, `contentType`, `status`, `topic`) | — |
| `clipforge_compose` | Render project with free TTS (Edge TTS with 403 version-rotation retry + local fallback), captions, BGM, product card, AIGC badge, CTA, and optional WAV audio stems | — |
| `clipforge_list_voices` | List available free multilingual voices (`zh/en/ja/ko/es/fr/de`) | — |
| `clipforge_get_video` | Poll an async `compositionId` or retrieve latest rendered MP4 & timeline sidecar | — |
| `clipforge_dub` | Translate script into target language (`en/ja/ko/es/zh/fr/de`) for global distribution | ✅ |
| `clipforge_trends` | Fetch daily trending topics (`geo`: US/JP/GB/...) as ready-to-use video ideas | — |
| `clipforge_master` | Read-only-first cut continuity & EBU R128 loudness audit; explicit `apply: true` creates a new non-destructive master version | — |
| `clipforge_gate` | Pre-publish release gate (script readiness + QC + license credits); `--strict` blocks on `warn` | — |
| `clipforge_qc` | Automated video QC (streams, black frames, silence, EBU R128 loudness, freeze frames) | — |
| `clipforge_contact_sheet` | Splice-aware filmstrip + audio waveform PNG for agent eyeball check (optional 720p timecode proxy) | — |
| `clipforge_credits` | Per-shot asset provenance, commercial-risk classification, and copy-ready CC BY attributions | — |
| `clipforge_export_platform` | Multi-platform export (`douyin/kuaishou/xiaohongshu/shipinhao/tiktok/reels/shorts`) with `blur`/`fit`/`crop` preview & bitrate budget report | — |
| `clipforge_native_feel` | Hand-shot realism post-process (deterministic micro-shake, grain, optional vignette) | — |
| `clipforge_cover` / `clipforge_carousel` / `clipforge_preview_gif` | Thumbnail cover PNG, Xiaohongshu 3:4 image-card carousel, looping preview GIF | — |
| `clipforge_revise_subtitles` | Revise timed captions or price lines. Returns SRT, WebVTT, an editable draft, `revision-diff.json` and `relink-manifest.json` | — |
| `clipforge_relink_verify` | Verify an extracted revision and local files offline. Refuse mismatched files and unresolved audio | — |
| `clipforge_shop_qr` / `clipforge_end_card` / `clipforge_export_subtitle` | UTM-tagged shop QR PNG, policy-guarded scan-to-buy end-card, SRT/WebVTT subtitle export | — |
| `clipforge_transcript_inspect` / `clipforge_find_clips` / `clipforge_transcript_edit` / `clipforge_timeline_export` | Local word-level transcript inspection, clip finder, review-first text editing (`apply: false` default), and OTIO / EDL / CSV export | — |

> Full delivery checklist and hard rules live in [`skills/clipforge-video/SKILL.md`](../skills/clipforge-video/SKILL.md).
> For platform framing & preview details, see [`docs/platform-framing.md`](../docs/platform-framing.md); for long-footage clip editing, see [`docs/transcript-clips.md`](../docs/transcript-clips.md).

---

## Environment Variables

| Variable | Required | Description |
|----------|:---:|-------------|
| `CLIPFORGE_BASE_URL` | — | Running ClipForge URL (default `http://localhost:3000`) |
| `CLIPFORGE_LLM_BASE_URL` | For scripts | OpenAI-compatible LLM endpoint (e.g. `https://api.atlascloud.ai/v1`) |
| `CLIPFORGE_LLM_API_KEY` | For scripts | LLM API key |
| `CLIPFORGE_LLM_MODEL` | For scripts | Model ID (e.g. `deepseek-ai/deepseek-v4-pro`) |
| `CLIPFORGE_PEXELS_KEY` | — | Optional free Pexels API key for extra real-footage video B-roll |
| `CLIPFORGE_PIXABAY_KEY` | — | Optional free Pixabay API key for extra real-footage video B-roll |

---

## Publishing to npm & Official MCP Registry (Maintainers)

`mcp/package.json` includes ownership verification (`"mcpName": "io.github.xixihhhh/clipforge"`) and `mcp/server.json` targets `clipforge-mcp@0.6.2`:

```bash
# 1) Publish npm package
cd mcp && npm publish --access public

# 2) Publish to the official MCP Registry (brew install mcp-publisher)
cd mcp && mcp-publisher login github && mcp-publisher publish
```

## Try It

Start ClipForge (`docker run -d -p 3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge` or `pnpm dev`), then ask your agent:

> Use ClipForge to build a 9:16 product video from `https://example.com/product`, preview a 2×2 variant matrix (`dryRun: true`) with the `price-drop` overlay card, and export a Jianying draft.
