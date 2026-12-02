import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // M04-D31: vendored third-party bundle (pdf.js worker, kept identical to node_modules by a unit test).
    "public/vendor/**",
    // M05/pre: git worktrees of parallel agents (each worktree is linted and type-checked on its own).
    ".claude/**",
  ]),
]);

export default eslintConfig;
