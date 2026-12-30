import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // eslint-config-next 16.4+ upgraded eslint-plugin-react-hooks to v7 (React Compiler rules).
  // Surface these new rules as warnings while migrating existing non-React-Compiler client pages incrementally.
  {
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    // Runtime uploads and generated bundles include copies of the offline verifier.
    "data/**",
    "integrations/**/dist/**",
    "next-env.d.ts",
    // Electron main process and build scripts are Node CommonJS/ESM entry points, not subject to Next app lint rules
    "electron/**",
    "scripts/**",
    "release/**",
  ]),
]);

export default eslintConfig;
