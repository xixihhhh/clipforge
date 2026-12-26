# AI Agent Issue & Bug Report Contract

When an AI coding agent (Claude Code, Codex, Cursor, OpenClaw, Antigravity) files an issue or escalation against ClipForge, include this structured block so maintainers and downstream agents can reproduce deterministically:

```yaml
agent:
  client: "claude-code | codex | cursor | openclaw | other"
  clipforge_version: "0.13.2"
  clipforge_mcp_version: "0.3.2"
  install_mode: "docker | desktop | source-pnpm | mcp-tarball"
  os: "macOS | Windows | Linux"
  node_version: "v22.x"
  ffmpeg_drawtext: true

repro:
  surface: "web-ui | api | cli | mcp | shot-manifest | compose"
  command_or_endpoint: ""
  minimal_payload: {}
  expected: ""
  actual: ""

safety_check:
  paid_api_called: false
  secrets_redacted: true
```

## Rules for Automated Reports
1. **Redact all secrets**: never paste API keys, auth headers, or private cookies.
2. **Include exact tool/command output** and HTTP status codes.
3. **Never open public issues for security vulnerabilities** — use GitHub Security Advisories instead (see `SECURITY.md`).
