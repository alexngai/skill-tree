import { defineConfig } from 'tsup';
import pkg from './package.json';

export default defineConfig({
  entry: ['src/index.ts', 'src/cli/index.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  // Inject the package version so `export const VERSION` (src/index.ts) and the
  // CLI `--version` stay in sync with package.json without manual edits.
  define: { __SKILLTREE_VERSION__: JSON.stringify(pkg.version) },
  // The optional @aws-sdk Bedrock/SageMaker clients are loaded lazily via
  // dynamic import() and declared in optionalDependencies. tsup bundles
  // optionalDependencies by default, which inlined ~1.5 MB of AWS SDK into the
  // published dist/. Keep them external so the npm bundle stays small and the
  // Bedrock/SageMaker embedding/rerank features remain strictly opt-in
  // (resolved at runtime only when the caller has installed them).
  external: [/^@aws-sdk\//],
});
