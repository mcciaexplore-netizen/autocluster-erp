import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname), "server-only": path.resolve(__dirname, "tests/server-only-stub.ts") } },
  test: {
    // next.config's experimental.authInterrupts, so forbidden() works in tests as in the app.
    env: { __NEXT_EXPERIMENTAL_AUTH_INTERRUPTS: "true" },
    // Database test files share one test database, so test files run one at a time.
    fileParallelism: false,
    projects: [
      // tests/unit holds the plain tests (no database) that belong to tests/ because they use its helpers: nothing outside tests/ may import from tests/ (Issue #55).
      { extends: true, test: { name: "unit", setupFiles: ["tests/guard-connections.ts"], include: ["lib/**/*.test.ts", "tests/unit/**/*.test.ts"] } },
      {
        extends: true,
        test: {
          name: "db",
          include: ["tests/**/*.db.test.ts"],
          globalSetup: ["tests/db-setup.ts"],
          setupFiles: ["tests/guard-connections.ts", "tests/use-test-database.ts", "tests/payadv-reset.ts"],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
