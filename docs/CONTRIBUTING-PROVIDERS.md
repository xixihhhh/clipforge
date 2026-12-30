# Adding an AI Provider to ClipForge

For fixed-host OpenAI-compatible image and video APIs, start with [the declarative adapter guide](adding-a-provider.md).

This guide details how to integrate a new image, video, TTS, lip-sync, or Foley provider into ClipForge without risking double-billing, SSRF vulnerabilities, or broken UI wiring.

## 1. Architecture Overview

| Concern | File(s) |
|---|---|
| Provider interface & shared errors | `src/lib/providers/types.ts`, `src/lib/providers/base.ts` |
| Provider registry | `src/lib/providers/index.ts` |
| Model capability metadata (resolutions, duration bounds, reference caps, audio) | `src/lib/model-capabilities.ts`, `src/lib/providers/atlas-video-params.ts` |
| Safe video / media downloads | `src/lib/providers/video-download.ts`, `src/lib/asset-persistence.ts`, `src/lib/ssrf-guard.ts` |
| One-tap film & Hero Shot routing | `src/lib/storyboard-film.ts`, `src/app/api/project/[id]/storyboard-film/route.ts` |
| Adaptive per-shot conditioning | `src/lib/video-control-plan.ts` |
| Assets workspace UI | `src/app/project/[id]/assets/page.tsx` |
| Settings store & readiness checks | `src/lib/stores/settings-store.ts` |

## 2. Hard Engineering Invariants

### A. Billing Idempotency & No Duplicate Charges
- **Never auto-retry paid task creation.** If a provider socket drops after `POST`, record the pending task state in `ai_tasks` and let the recovery flow poll or attach the existing remote task ID.
- **Explicit duration & resolution guards.** Default resolution is `720p`. If a script's duration exceeds `modelMaxSeconds(modelId)`, refuse before calling the provider instead of letting the provider silently truncate the video.
- **Honest `dryRun` preview.** Return the exact billed model, duration, estimated USD cost, and any capability fallbacks before spending.

### B. SSRF & Credential Isolation
- All remote provider downloads must use `redirect: "error"` and an explicit `AbortSignal.timeout(...)`.
- User-configurable base URLs (custom relays, local ComfyUI/WanGP) must validate host classes before calling `fetch`:
  - Public relays: `assertPublicUrl()` in `src/lib/ssrf-guard.ts`
  - Local/LAN GPU servers: `assertLocalVideoHostAllowed()` in `src/lib/providers/local-video.ts`
  - External media persistence: `assertSafeAssetUrl()` in `src/lib/asset-persistence.ts`
- Strip or redact `apiKey` / bearer tokens from all thrown `ProviderError` messages and API JSON responses.

### C. Four-Chain Wiring Verification
When adding a provider or video model family, verify all four chains together:
1. **`storyboard-film`**: `resolveFilmModel` / `filmDurationFit` / `POST /api/project/[id]/storyboard-film` handles reference caps and custom passthrough cleanly.
2. **`video-control-plan`**: `buildVideoControlPlan` degrades unsupported reference roles or audio flags *before* submitting a paid request and records warnings.
3. **`assets/page.tsx`**: Model selector, reference-sheet anchoring, per-shot re-run, and task polling display accurate status and cost.
4. **`settings-store.ts`**: `isProviderReady()` reflects whether the provider requires an `apiKey` or only a `baseUrl` (e.g. `local-video`), and defaults/migrations preserve existing user settings.

## 3. Testing Requirements

Write deterministic, fully offline Vitest suites under `src/lib/__tests__/`:
- Stub `globalThis.fetch` with `vi.stubGlobal("fetch", ...)` — never make real network calls.
- Assert request headers, body fields, `redirect: "error"`, timeout signal, and error normalization.
- Verify spend-cap blocking, duration-overflow blocking, and SSRF rejection for `127.0.0.1`, `169.254.169.254`, `10.0.0.1`, and `file://`.
- Run `pnpm lint && npx tsc --noEmit && pnpm test && pnpm build` before opening your PR.
