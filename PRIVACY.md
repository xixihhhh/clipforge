# Privacy & Network Boundary (`What runs where`)

ClipForge is **local-first and BYOK (Bring Your Own Key)**. We operate **no ClipForge telemetry server, no cloud user accounts, and no analytics beacons**.

## What Runs Where

| Capability | Runs Locally? | External Network Calls | Data Sent Outbound |
|---|:---:|---|---|
| Web UI, SQLite DB (`drizzle`), project & script state | **100% Local** | None | None |
| FFmpeg video composition, subtitles, 10 kinetic SVG→PNG overlay cards, depth matte, beat-sync, QC, mastering | **100% Local** | None | None |
| Offline `review.html`, Jianying/CapCut drafts, OTIO/EDL/CSV, `shot-manifest.json` v1.0 | **100% Local** | None | None |
| Local Whisper ASR (`@huggingface/transformers`), local material pool | **100% Local** | Initial model weights download from Hugging Face Hub (cached locally) | None after cache |
| Local TTS (`IndexTTS-2.5`, `Qwen3-TTS`, `Kokoro-FastAPI`, `CosyVoice`, `MOSS-TTS-Nano`, `KittenTTS 2 Mini`) & local GPU video (`ComfyUI`, `WanGP`) | **100% Local / LAN** | Only to the local/LAN URL you configure | Text / media sent only to your own server |
| Keyless stock media (`Openverse`, `Wikimedia Commons`, `NASA`, `Internet Archive`) | Remote Read | Public API search + media download | Search keywords only |
| Free Microsoft Edge TTS | Remote API | Microsoft Edge TTS endpoint | Narration text only |
| Optional BYOK LLM / Image / Video / Lip-Sync / Foley providers (`Atlas Cloud`, `fal.ai`, `OpenAI`, `Replicate`, `Volcengine`, `Alibaba Bailian`, `SiliconFlow`, Custom Relay) | Remote API (BYOK) | Directly from your machine to the provider you configured | Prompts, script text, and reference images/videos you choose to generate with |
| Optional Draft-First Publish Bridge (`Postiz`, `social-auto-upload`) | Opt-in only | Only when explicitly triggered by you (`draft: true` default) | Exported video & metadata to your configured endpoint |
| MCP Server (`clipforge-mcp`) & CLI | **100% Local** (stdio → `CLIPFORGE_BASE_URL`) | None beyond your configured ClipForge instance | None |

## Where Your Data Lives

- **Source / Dev checkout**: `./data/` (`clipforge.db`, `uploads/`, `output/`)
- **Docker**: `/data` volume (e.g. `-v clipforge-data:/data`)
- **Desktop App**:
  - macOS: `~/Library/Application Support/ClipForge`
  - Windows: `%APPDATA%\ClipForge`
  - Linux: `~/.config/ClipForge`

Deleting that directory completely removes all projects, assets, outputs, and local settings.

## API Keys & Credentials

- API keys entered in Settings are stored in your local browser/app storage and sent **only** to the corresponding provider endpoint when you initiate a request.
- Read-only diagnostics (such as `POST /api/settings/probe-video-relay`) never echo API keys in responses or logs.
- Exported `shot-manifest.json`, `review.html`, and NLE drafts never include API keys or host-private credentials.

## Third-Party Terms

When you enable optional cloud models or stock libraries, your requests are subject to those third-party providers' privacy policies and terms of service. Review each provider's data retention policy before uploading proprietary product photography.
