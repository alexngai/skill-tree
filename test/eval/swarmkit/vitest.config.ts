import { defineConfig } from "vitest/config";

/**
 * On-demand config for the swarmkit-eval integration tests. The main `vitest.config.ts` excludes
 * `test/eval/swarmkit/**` from `npm test` (these need the linked `swarmkit-eval` package), so run the
 * integration's offline plumbing test explicitly:
 *
 *   npx vitest run -c test/eval/swarmkit/vitest.config.ts
 */
export default defineConfig({
  test: {
    include: ["test/eval/swarmkit/**/*.test.ts"],
    globals: true,
    testTimeout: 60000,
  },
});
