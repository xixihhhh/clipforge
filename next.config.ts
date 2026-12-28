import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // standalone output: next build additionally emits .next/standalone (minimal server.js + nft-traced dependency subset),
  // used by the Electron main process to fork-start the server without requiring npm install on the user's machine. Does not affect next dev.
  output: "standalone",
  outputFileTracingIncludes: { "/api/project/*/subtitle": ["./mcp/relink-verify.mjs"] },
  // Disable /_next/image optimization endpoint completely (mitigates Image Optimizer / sharp attack surface)
  images: {
    unoptimized: true,
  },
  // better-sqlite3 and sharp are native modules; mark them external (loaded via require, so the bundler won't try to bundle .node files)
  serverExternalPackages: ["better-sqlite3", "sharp"],
  // Keep the file trace honest: nft's conservative directory collection was dragging the local
  // data/ (user uploads/outputs — 96MB of it), the docs site and other repo-only folders into
  // .next/standalone, which then shipped inside every desktop installer (issue: 330MB dmg).
  // data/ is a runtime-created directory (Electron uses userData anyway), never a build input.
  outputFileTracingExcludes: {
    "/**": ["./.git/**", "./.github/**", "./data/**", "./docs/**", "./tasks/**", "./release/**", "./integrations/**", "./e2e/**", "./remotion/**"],
  },
};

export default nextConfig;
