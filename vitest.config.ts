import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts"],
    restoreMocks: true,
    coverage: {
      provider: "v8",
      include: ["packages/{pharos,service}/src/**/*.ts"],
      reporter: ["text", "json-summary", "lcov"],
      thresholds: { lines: 80, statements: 80 },
    },
  },
});
