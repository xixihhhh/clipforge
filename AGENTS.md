<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# ClipForge Agent Engineering Rules

## 1. Local Verification Commands (Run Before Finishing Any Change)

- Package manager: **pnpm** (`packageManager: pnpm@10.33.0`). Never run `npm install` at repo root.
- Mandatory checks:
  ```bash
  pnpm lint
  npx tsc --noEmit
  pnpm test
  pnpm build
  ```
- When touching `mcp/`: also verify `cd mcp && npm pack --dry-run`.
- Never call live paid model APIs in tests — mock `fetch` and DNS resolvers deterministically.

## 2. Provider Billing Idempotency & Spend Protection

- **Never auto-retry paid task creation** (`submitVideoTask`, `generateImage`, paid `lipsync`, paid `foley`). Persist task ownership in `ai_tasks` so retries/restarts recover instead of double-billing.
- **Default resolution is `720p`** (never silently fall back to upscaled `1080p-sr`).
- **Pre-spend confirmation**: support `dryRun: true` preview, verify `filmDurationFit` overflow limits, and enforce `spendCapUsd` / `budgetCapUsd` before dispatching paid requests.
- See [`docs/CONTRIBUTING-PROVIDERS.md`](docs/CONTRIBUTING-PROVIDERS.md) for the 10-point provider checklist.

## 3. URL Isolation, SSRF Defense & Media Safety

- **External URLs**: validate via `src/lib/ssrf-guard.ts` (`assertPublicUrl` / `safeFetch`) or `src/lib/asset-persistence.ts` (`assertSafeAssetUrl`) before server-side `fetch`.
  - Production downloads require `https://`, block loopback / private / link-local / cloud metadata IPs (`127.0.0.0/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `::1`, `fc00::/7`, `fe80::/10`), and set `redirect: "error"`.
  - Local GPU backends (`local-video`, ComfyUI, WanGP) must go through `assertLocalVideoHostAllowed` with `redirect: "error"`.
- **Local files**: always resolve `/api/files/*` via `resolveUploadFilePath()` (`src/lib/remote-image.ts`) to prevent path traversal.
- **Uploads & streaming**: keep `images.unoptimized: true`, block `.svg` / `image/svg+xml` uploads, and preserve `Cache-Control: no-transform` + `Content-Encoding: identity` on `/api/files` & `/api/output` for `206` seeking.
- **No shell interpolation**: invoke FFmpeg/ffprobe via `execFile` + `-filter_complex_script`.

## 4. Four-Chain Wiring Discipline

Whenever changing video models, provider auth, reference packs, or spend guards, verify all four linked surfaces stay consistent:

1. **`storyboard-film`**: `src/lib/storyboard-film.ts` + `src/app/api/project/[id]/storyboard-film/route.ts`
2. **`video-control-plan`**: `src/lib/video-control-plan.ts` (graceful pre-spend capability fallback + warnings)
3. **`assets/page.tsx`**: `src/app/project/[id]/assets/page.tsx` (model selector, anchor sheets, take selection, task recovery)
4. **`settings-store`**: `src/lib/stores/settings-store.ts` (`isProviderReady`, defaults, spend cap, custom models)

## 5. Cross-Repo `shot-manifest.json` v1.0 Contract

- Canonical file: `src/lib/shot-manifest.ts` (shared with `hotclip` and `dramake`).
- **Export**: strictly emit `tracks: [{ id, kind: "video" | "audio" | "subtitle" | "overlay", ... }]` and put only main visual shots in `shots[]`.
- **Import**: accept legacy `track.kind ?? track.type ?? track.track_type` and `track.id ?? track.track_id`, and filter out non-video entries (`media_kind === "audio"` or `track.kind !== "video"`) so audio/subtitle items never become video shots.

## 6. Agent Plugin & MCP Manifest Sync

- Root `package.json` version and `mcp/package.json` version must stay synchronized across `plugin.json`, `.claude-plugin/{plugin,marketplace}.json`, `.codex-plugin/plugin.json`, `.agents/plugins/marketplace.json`, `.cursor-plugin/{plugin,marketplace}.json`, `.clawhub/manifest.json`, `skills.sh.json`, `mcp/server.json`, and `install.md`.
- Enforced automatically by `src/lib/__tests__/plugin-manifests.test.ts`.
