import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    watch: false,
    globals: true,
    include: ["test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/references/**", "**/scraper/**", "test/all.test.ts"],
    testTimeout: 60000,
    hookTimeout: 30000,
    reporters: ["verbose"],
    passWithNoTests: false,
    // Run tests sequentially to avoid state conflicts between test files
    fileParallelism: false,
  },
});
