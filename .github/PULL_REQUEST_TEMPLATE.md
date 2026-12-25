## Summary

<!-- Describe what this PR changes and why. Link related issues: Closes #123 -->

## Type of Change

- [ ] Bug fix (non-breaking)
- [ ] New feature / workflow / provider
- [ ] Security hardening / dependency update
- [ ] Documentation / website / plugin manifest update
- [ ] Refactor / tests / CI

## Verification

Run locally before requesting review:

- [ ] `pnpm lint` passed (0 errors)
- [ ] `npx tsc --noEmit` passed
- [ ] `pnpm test` passed
- [ ] `pnpm build` passed
- [ ] If `mcp/` changed: `cd mcp && npm pack --dry-run` verified
- [ ] If UI/layout changed: visually verified in browser

## Provider / Paid-API Safety (if applicable)

- [ ] No auto-retry on paid task creation; tasks persist in `ai_tasks`
- [ ] `dryRun` preview + `spendCapUsd` / duration overflow guard respected
- [ ] External URLs validated via `ssrf-guard` / `assertSafeAssetUrl` with `redirect: "error"`
- [ ] No API keys or secrets logged or returned in responses
- [ ] Checked 4-chain wiring (`storyboard-film`, `video-control-plan`, `assets/page.tsx`, `settings-store`)
