# Contributing to ClipForge

Thank you for helping improve ClipForge! Whether you are fixing a bug, adding a new AI provider/model, building a ComfyUI workflow, or improving docs, this guide keeps every PR fast to review and safe to ship.

## Local Development Setup

- **Node.js**: `>= 20.9.0` (Node 22 LTS recommended)
- **Package manager**: `pnpm@10.33.0` (`corepack enable` — **do not run `npm install`**)
- **FFmpeg**: installed with `drawtext` support (`ffmpeg -hide_banner -filters | grep ' drawtext '`)

```bash
git clone https://github.com/xixihhhh/clipforge.git
cd clipforge
corepack enable && pnpm install
pnpm dev
```

## Verification Checklist Before Opening a PR

All four checks must pass locally:

```bash
pnpm lint               # ESLint (zero errors)
npx tsc --noEmit        # TypeScript strict typecheck
pnpm test               # Vitest unit & integration suite
pnpm build              # Next.js production + standalone build
```

If you modified `mcp/`, also verify the package tarball is clean:

```bash
cd mcp && npm pack --dry-run
```

## Adding a New AI Provider or Model — 10-Point Self-Check

Before opening a PR that adds or updates an image/video/TTS/lip-sync provider, verify all 10 items (see full architecture walkthrough in [`docs/CONTRIBUTING-PROVIDERS.md`](docs/CONTRIBUTING-PROVIDERS.md)):

1. **Registry & Capabilities**: Registered in `src/lib/providers/index.ts` (`providerRegistry`) with accurate model capabilities in `src/lib/model-capabilities.ts` (supported resolutions, duration enum, audio support, reference limits).
2. **Never Auto-Retry Paid Submissions**: Task-creating requests (`submitVideoTask`, `generateImage`, paid `lipsync`/`foley`) must **never** auto-retry after network disconnect; record the task in `ai_tasks` immediately so recovery never double-bills.
3. **Pre-Spend Estimate & `spendCapUsd` Gate**: Expose honest per-second / per-unit estimates (default **720p**, never silently fallback to upscaled `1080p-sr`), and honor `spendCapUsd` + `dryRun: true` preview before spending.
4. **URL & SSRF Isolation**: Validate user-supplied `baseUrl` / result URLs via `src/lib/ssrf-guard.ts` or `assertSafeAssetUrl` (`src/lib/asset-persistence.ts`), always pass `redirect: "error"`, and never allow cloud metadata (`169.254.169.254`) or unintended private IPs.
5. **No Secret Leakage**: Never echo `apiKey` or `Authorization` headers in errors, logs, probe responses, `ai_tasks`, or exported manifests.
6. **4-Chain End-to-End Wiring**: Verify compatibility across all four production touchpoints:
   - `src/lib/storyboard-film.ts` & `src/app/api/project/[id]/storyboard-film/route.ts`
   - `src/lib/video-control-plan.ts`
   - `src/app/project/[id]/assets/page.tsx`
   - `src/lib/stores/settings-store.ts` (`isProviderReady`, defaults, model pickers)
7. **Deterministic Media Validation**: Persisted downloads pass through `validateOrDelete` (`src/lib/media-validate.ts`) so corrupt/HTML error bodies are deleted immediately.
8. **Bilingual Settings UI & Error Messages**: Provide both English and Chinese (`zh-CN`) labels and human-readable failure recovery hints.
9. **Mocked Offline Unit Tests**: Add Vitest tests in `src/lib/__tests__/` covering payload shape, error handling, SSRF rejection, and spend guards — **never call live paid APIs in tests**.
10. **Docs & Manifest Sync**: Update supported model tables (`docs/FEATURES.md`), `mcp/` tool schemas if exposed, and ensure `src/lib/__tests__/plugin-manifests.test.ts` stays green.

## License

By contributing to ClipForge, you agree that your contributions will be licensed under the repository's [AGPL-3.0-only](LICENSE) license.
