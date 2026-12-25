# Security Policy

## Supported Versions

Security fixes are backported to the latest minor release line on `main`:

| Version | Supported |
|---|---|
| `0.13.x` | Yes |
| `< 0.13.0` | No — please upgrade to the latest release |

## Reporting a Vulnerability

**Please do not report security vulnerabilities in public GitHub issues.**

1. Use GitHub's private **Security Advisories** feature: [Report a vulnerability](https://github.com/xixihhhh/clipforge/security/advisories/new).
2. Include the affected component/route, reproduction steps or PoC, impact assessment, and (optional) suggested fix.
3. We aim to acknowledge reports within **72 hours** and publish a coordinated fix + advisory once validated.

## Security Architecture & Boundaries

ClipForge is designed as a **local-first / self-hosted** application:

- **SSRF Protection**: All server-side fetches of user- or provider-supplied URLs pass through `src/lib/ssrf-guard.ts` (`assertPublicUrl` / `safeFetch`) or `src/lib/asset-persistence.ts` (`assertSafeAssetUrl`) with private/loopback/link-local/metadata IP blocking and `redirect: "error"`.
- **Upload & Path Traversal Protection**: File references under `/api/files/*` and `/api/output/*` are normalized and confined inside `APP_DATA_DIR` (`resolveUploadFilePath`); `.svg` / `image/svg+xml` uploads are rejected, and `/_next/image` is disabled (`images.unoptimized: true`).
- **Shell-Free Media Execution**: FFmpeg / ffprobe invocations use `execFile` + `-filter_complex_script` (no shell interpolation).
- **Secrets Isolation**: Provider API keys are stored locally (never logged, never echoed by `/api/settings/probe-video-relay`, and never persisted in `ai_tasks` or `shot-manifest.json`).
- **Spend Safety**: Paid video/image/lipsync/Foley calls never auto-retry on task creation and enforce pre-spend estimates + `spendCapUsd` ceilings.

## Acknowledgments

We gratefully credit security researchers who disclose issues responsibly (e.g. `@eddbrown` for `#64` / `GHSA-2464-fhr4-w9xw`).
