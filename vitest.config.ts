import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    // M08-D23: mongoose-fake-clock keeps frozen test clocks from making the in-memory connection look stale.
    setupFiles: ["tests/setup/vitest.setup.ts", "tests/setup/mongoose-fake-clock.setup.ts"],
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 120000,
    coverage: {
      provider: "v8",
      include: ["lib/**", "db/**", "utils/**", "validators/**"],
      // M07 §11: the billing maths and the two state machines must keep 100 % branch coverage (checked whenever a
      // coverage run includes them: npm run test:unit -- --coverage).
      thresholds: {
        "lib/construction/project-finance.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
        "lib/construction/amendment-state.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
        "lib/construction/completion-state.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
        // M08 §11: the dashboard KPI maths (B1).
        "lib/construction/dashboard-calc.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
        "lib/construction/dashboard-widgets.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
        // M09 T1: the entitlement resolver (B2, lead contract) and the template plan/merge (B6).
        "lib/modules/resolve-entitlements.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
        "lib/modules/subscription-state.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
        "lib/templates/apply-template.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
        "lib/terminology.ts": { branches: 100, functions: 100, lines: 100, statements: 100 },
      },
    },
  },
});
