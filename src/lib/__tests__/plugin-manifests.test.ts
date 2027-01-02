// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function readJson(relPath: string): Record<string, unknown> {
  const fullPath = resolve(ROOT, relPath);
  expect(existsSync(fullPath), `Missing manifest file: ${relPath}`).toBe(true);
  const raw = readFileSync(fullPath, "utf-8");
  return JSON.parse(raw) as Record<string, unknown>;
}

function assertLocalPathsExist(paths: string[], baseDir = ROOT): void {
  for (const p of paths) {
    const resolved = resolve(baseDir, p);
    expect(existsSync(resolved), `Referenced path does not exist: ${p} (resolved: ${resolved})`).toBe(true);
  }
}

describe("Agent plugin, skill, and MCP manifest consistency", () => {
  const rootPkg = readJson("package.json");
  const mcpPkg = readJson("mcp/package.json");
  const appVersion = String(rootPkg.version);
  const mcpVersion = String(mcpPkg.version);
  const expectedTarball = `https://github.com/xixihhhh/clipforge/releases/download/v${appVersion}/clipforge-mcp-${mcpVersion}.tgz`;

  it("pins copyable MCP installation instructions to the release tarball", () => {
    const surfaces = ["install.md", "mcp/README.md", "skills/clipforge-video/SKILL.md",
      ...readdirSync(ROOT).filter((name) => /^README.*\.md$/.test(name))];
    for (const file of surfaces) {
      const text = readFileSync(resolve(ROOT, file), "utf8");
      expect(text, file).toContain(expectedTarball);
      expect(text, file).not.toMatch(/(?:\bnpx\s+(?:(?:-y|--yes)\s+)?(?:--package[= ])?|["']-y["']\s*,\s*["'])clipforge-mcp\b/i);
    }
  });

  it("keeps root package.json and mcp/package.json metadata and SDK versions aligned", () => {
    expect(appVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(mcpVersion).toMatch(/^\d+\.\d+\.\d+/);

    const rootDeps = (rootPkg.dependencies ?? {}) as Record<string, string>;
    const mcpDeps = (mcpPkg.dependencies ?? {}) as Record<string, string>;
    expect(rootDeps["@modelcontextprotocol/sdk"]).toBe(mcpDeps["@modelcontextprotocol/sdk"]);

    expect(mcpPkg.repository).toBeTruthy();
    expect(mcpPkg.homepage).toBeTruthy();
    expect(mcpPkg.license).toBe("AGPL-3.0-only");
    expect(Array.isArray(mcpPkg.files)).toBe(true);
    assertLocalPathsExist(mcpPkg.files as string[], resolve(ROOT, "mcp"));
  });

  it("validates root plugin.json (agent-plugins.org 1.0.0 + com.openai extension)", () => {
    const manifest = readJson("plugin.json");
    expect(manifest.$schema).toBe("https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
    expect(manifest.name).toBe("clipforge");
    expect(manifest.version).toBe(appVersion);
    expect(manifest.icon).toBe("./.claude-plugin/icon.png");
    assertLocalPathsExist([String(manifest.icon)]);
    expect(manifest.license).toBe("AGPL-3.0-only");
    expect(Array.isArray(manifest.skills)).toBe(true);
    assertLocalPathsExist(manifest.skills as string[]);

    const ext = manifest.extensions as Record<string, unknown>;
    expect(ext).toBeDefined();
    expect(ext["com.openai"]).toBeDefined();

    const mcp = (manifest.mcpServers as Record<string, { args: string[] }>).clipforge;
    expect(mcp.args).toContain(expectedTarball);
  });

  it("validates .claude-plugin/plugin.json and .claude-plugin/marketplace.json", () => {
    const plugin = readJson(".claude-plugin/plugin.json");
    expect(plugin.$schema).toBe("https://json.schemastore.org/claude-code-plugin-manifest.json");
    expect(plugin.name).toBe("clipforge");
    expect(plugin.version).toBe(appVersion);
    expect(plugin.icon).toBe("./.claude-plugin/icon.png");
    assertLocalPathsExist([String(plugin.icon)]);
    assertLocalPathsExist(plugin.skills as string[]);
    const pluginMcp = (plugin.mcpServers as Record<string, { args: string[] }>).clipforge;
    expect(pluginMcp.args).toContain(expectedTarball);

    const marketplace = readJson(".claude-plugin/marketplace.json");
    expect(marketplace.name).toBe("clipforge");
    const entries = marketplace.plugins as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(1);
    expect(entries[0].version).toBe(appVersion);
    const sourceBase = resolve(ROOT, String(entries[0].source));
    expect(existsSync(sourceBase)).toBe(true);
    assertLocalPathsExist(entries[0].skills as string[], sourceBase);
    const marketMcp = (entries[0].mcpServers as Record<string, { args: string[] }>).clipforge;
    expect(marketMcp.args).toContain(expectedTarball);
  });

  it("validates .agents/plugins/marketplace.json (Codex format) and .codex-plugin/plugin.json", () => {
    const marketplace = readJson(".agents/plugins/marketplace.json");
    expect(marketplace.name).toBe("clipforge");
    const entries = marketplace.plugins as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry.version).toBe(appVersion);
    expect(entry.source).toEqual({ source: "local", path: "./" });
    expect(entry.policy).toEqual({ installation: "AVAILABLE", authentication: "ON_INSTALL" });
    assertLocalPathsExist(entry.skills as string[]);
    const marketMcp = (entry.mcpServers as Record<string, { args: string[] }>).clipforge;
    expect(marketMcp.args).toContain(expectedTarball);

    const codexPlugin = readJson(".codex-plugin/plugin.json");
    expect(codexPlugin.name).toBe("clipforge");
    expect(codexPlugin.version).toBe(appVersion);
    expect(codexPlugin.icon).toBe("./.claude-plugin/icon.png");
    assertLocalPathsExist([String(codexPlugin.icon)]);
    expect(codexPlugin.interface).toBeDefined();
    assertLocalPathsExist([String(codexPlugin.skills)]);
    const codexMcp = (codexPlugin.mcpServers as Record<string, { args: string[] }>).clipforge;
    expect(codexMcp.args).toContain(expectedTarball);
  });

  it("validates .cursor-plugin/plugin.json and .cursor-plugin/marketplace.json", () => {
    const cursorPlugin = readJson(".cursor-plugin/plugin.json");
    expect(cursorPlugin.name).toBe("clipforge");
    expect(cursorPlugin.version).toBe(appVersion);
    expect(cursorPlugin.icon).toBe("./.claude-plugin/icon.png");
    assertLocalPathsExist([String(cursorPlugin.icon)]);
    assertLocalPathsExist(cursorPlugin.skills as string[]);
    const cursorMcp = (cursorPlugin.mcpServers as Record<string, { args: string[] }>).clipforge;
    expect(cursorMcp.args).toContain(expectedTarball);

    const cursorMarket = readJson(".cursor-plugin/marketplace.json");
    const entries = cursorMarket.plugins as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(1);
    expect(entries[0].version).toBe(appVersion);
    assertLocalPathsExist([String(entries[0].source), ...(entries[0].skills as string[])]);
  });

  it("validates skills.sh.json, .clawhub/manifest.json, mcp/server.json, and install.md", () => {
    const skillsSh = readJson("skills.sh.json");
    const groupings = skillsSh.groupings as Array<{ skills: string[] }>;
    const declaredSkills = groupings.flatMap((g) => g.skills);
    expect(declaredSkills).toContain("clipforge-video");
    expect(declaredSkills).toContain("script-judges");
    assertLocalPathsExist(declaredSkills.map((s) => `skills/${s}/SKILL.md`));

    const clawhub = readJson(".clawhub/manifest.json");
    expect(clawhub.schema_version).toBe("1.0");
    expect(clawhub.id).toBe("clipforge");
    expect(clawhub.version).toBe(appVersion);
    const clawSkills = clawhub.skills as Array<{ path: string }>;
    assertLocalPathsExist(clawSkills.map((s) => s.path));

    const mcpServer = readJson("mcp/server.json");
    expect(mcpServer.version).toBe(mcpVersion);
    expect(mcpServer.name).toBe(mcpPkg.mcpName);
    expect(mcpServer.description).toMatch(/^.{1,100}$/u);
    expect(mcpServer.packages).toMatchObject([{ version: mcpVersion, identifier: mcpPkg.name }]);
    const serverText = JSON.stringify(mcpServer);
    expect(serverText).not.toContain("deepseek-v3.2");
    expect(serverText).toContain("deepseek-v4-pro");

    const installMdPath = resolve(ROOT, "install.md");
    expect(existsSync(installMdPath)).toBe(true);
    const installMd = readFileSync(installMdPath, "utf-8");
    expect(installMd).toContain(expectedTarball);
  });
});
