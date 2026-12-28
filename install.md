# ClipForge — AI Agent Installation & MCP Wiring Guide

> **Audience**: Autonomous coding agents (Claude Code, OpenAI Codex, Cursor, Windsurf, OpenClaw, Antigravity) setting up ClipForge for a user.
> **Rule**: Do not switch the MCP tarball URL to an unpublished bare npm spec. Always use the verified GitHub Release tarball below until `clipforge-mcp` is published on npmjs.org.

---

## 1. Prerequisites Check

Run these checks before installing:

```bash
node -v        # Required: >= 20.9.0 (Node 22 recommended)
pnpm -v        # Required for local source checkout: >= 10 (or `corepack enable`)
ffmpeg -version && ffmpeg -hide_banner -filters 2>/dev/null | grep " drawtext "
```

- **Docker users** do NOT need local Node or FFmpeg — the container bundles both (with `drawtext` + CJK fonts).
- **Desktop app users** (Homebrew / Scoop, or macOS `.dmg` / Windows `.exe` / Linux `.AppImage` from [GitHub Releases](https://github.com/xixihhhh/clipforge/releases)) do NOT need local Node or FFmpeg.
- **Linux source builds**: if `ffmpeg-static` lacks `drawtext` (missing `harfbuzz`), install distro FFmpeg (`sudo apt-get install -y ffmpeg`).

---

## 2. Start a ClipForge Backend Instance

The MCP server (`clipforge-mcp v0.4.0`, 42 tools) is a thin stdio bridge over a running ClipForge HTTP server (`CLIPFORGE_BASE_URL`, default `http://localhost:3000`). The offline `clipforge_relink_verify` tool works independently. For other tools start **one** of:

### Option A — Docker

The GHCR image is about 308 MB compressed and ships for `linux/amd64` only. Apple Silicon requires emulation. First launch depends on network speed and hardware.

```bash
docker run -d --name clipforge --platform linux/amd64 -p 127.0.0.1:3000:3000 -v clipforge-data:/data ghcr.io/xixihhhh/clipforge:0.16.0
```

### Option B — Desktop App via Package Manager (Homebrew / Scoop, FFmpeg & SQLite bundled)

The macOS arm64 and Windows x64 installers are unsigned. If the OS blocks launch, stop and verify the source or choose Docker or a source build.

```bash
# macOS (Homebrew Cask)
brew install --cask xixihhhh/tap/clipforge

# Windows (Scoop)
scoop bucket add xixihhhh https://github.com/xixihhhh/scoop-bucket && scoop install clipforge
```

### Option C — Local Source Checkout (pnpm required — never `npm install`)

```bash
git clone https://github.com/xixihhhh/clipforge.git
cd clipforge
corepack enable && pnpm install
pnpm dev
```

### Verify Backend Health

```bash
curl -sf http://localhost:3000/start >/dev/null && echo "ClipForge backend OK"
```

---

## 3. Connect `clipforge-mcp v0.4.0` (Zero-Clone GitHub Release Tarball)

> **Verified Release Tarball (works immediately, zero repo clone):**
> `https://github.com/xixihhhh/clipforge/releases/download/v0.16.0/clipforge-mcp-0.4.0.tgz`

### Claude Code

```bash
claude mcp add clipforge \
  -e CLIPFORGE_BASE_URL=http://localhost:3000 \
  -- npx -y --package https://github.com/xixihhhh/clipforge/releases/download/v0.16.0/clipforge-mcp-0.4.0.tgz clipforge-mcp
```

Or install Skills + MCP together via plugin marketplace:

```text
/plugin marketplace add xixihhhh/clipforge
/plugin install clipforge@clipforge
```

### OpenAI Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.clipforge]
command = "npx"
args = [
  "-y",
  "--package",
  "https://github.com/xixihhhh/clipforge/releases/download/v0.16.0/clipforge-mcp-0.4.0.tgz",
  "clipforge-mcp",
]

[mcp_servers.clipforge.env]
CLIPFORGE_BASE_URL = "http://localhost:3000"
# Optional — only required for AI script generation (footage & Edge TTS are keyless):
# CLIPFORGE_LLM_BASE_URL = "https://api.atlascloud.ai/v1"
# CLIPFORGE_LLM_API_KEY = "sk-..."
# CLIPFORGE_LLM_MODEL = "deepseek-ai/deepseek-v4-pro"
```

### Cursor (`~/.cursor/mcp.json`) / Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "clipforge": {
      "command": "npx",
      "args": [
        "-y",
        "--package",
        "https://github.com/xixihhhh/clipforge/releases/download/v0.16.0/clipforge-mcp-0.4.0.tgz",
        "clipforge-mcp"
      ],
      "env": {
        "CLIPFORGE_BASE_URL": "http://localhost:3000"
      }
    }
  }
}
```

### Install Agent Skills (`clipforge-video` + `script-judges`)

```bash
# Works across 70+ agent hosts (Claude Code, Codex, Cursor, Windsurf, OpenClaw / ClawHub, Antigravity)
npx skills add xixihhhh/clipforge
```

---

## 4. Environment Variables (Optional LLM / Stock Keys)

Footage (Openverse / Wikimedia Commons), voiceover (Edge TTS / local TTS), FFmpeg compositing, overlay cards, QC, and Jianying/CapCut draft export are **100% keyless**.

Only AI script generation requires an OpenAI-compatible LLM (or keyless local Ollama):

| Variable | Required | Default / Example |
|---|---|---|
| `CLIPFORGE_BASE_URL` | No | `http://localhost:3000` |
| `CLIPFORGE_LLM_BASE_URL` | Script gen only | `https://api.atlascloud.ai/v1` (or `http://localhost:11434/v1` for Ollama) |
| `CLIPFORGE_LLM_API_KEY` | Script gen only | `sk-...` (not required for Ollama) |
| `CLIPFORGE_LLM_MODEL` | Script gen only | `deepseek-ai/deepseek-v4-pro` |

---

## 5. Smoke Verification (Zero Cost)

1. **Zero-network MCP check**: call `clipforge_list_ecommerce_overlay_presets` — must return all 10 overlay presets + `shot-manifest.json` v1.0 schema.
2. **Backend connectivity check**: call `clipforge_list_projects` or `node bin/clipforge.mjs list` — must return JSON without connection error.
3. **Keyless render check**: import a short script via `clipforge_import_script`, stock-fill, compose with `freeTts`, then run `clipforge_gate`.

---

## 6. Troubleshooting

| Symptom | Root Cause | Fix |
|---|---|---|
| `ECONNREFUSED 127.0.0.1:3000` | ClipForge server is not running | Start Docker (`docker start clipforge`), Desktop app, or `pnpm dev` |
| `No such filter: 'drawtext'` | Linux static FFmpeg missing `harfbuzz` | Install system `ffmpeg` (`apt-get install -y ffmpeg`) or use Docker image |
| `npm install` fails on symlinks | Repo uses `pnpm` (`packageManager: pnpm@10.33.0`) | Use `corepack enable && pnpm install`, never `npm install` |
| npm reports `404` for `clipforge-mcp` | The client tried to install by package name | Use the GitHub Release tarball URL in Section 3 |
| Script JSON parse error | Legacy reasoning model leaking `<think>` | Set `CLIPFORGE_LLM_MODEL=deepseek-ai/deepseek-v4-pro` |
| Paid model call blocked | Spend cap or duration overflow guard triggered | Preview with `dryRun: true` first; adjust `spendCapUsd` or pick 720p / Wan 3.0 |

---

## 7. Open AI Video Suite Cross-Repo Handoff

ClipForge natively imports and exports [`shot-manifest.json` v1.0](src/lib/shot-manifest.ts) (`tracks[].kind ∈ {"video","audio","subtitle","overlay"}`, main visual shots only in `shots[]`) with its sister tools:

- **HotClip** (`https://github.com/xixihhhh/hotclip`) → export highlight clips → `clipforge_import_shot_manifest`
- **Dramake** (`https://github.com/xixihhhh/ai-short-drama-skill`) → export drama storyboards → `clipforge_import_shot_manifest`
- **Suite Hub**: [https://xixihhhh.github.io/](https://xixihhhh.github.io/)
