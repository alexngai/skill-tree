/**
 * Run all tests
 */

import { spawn } from "child_process";
import * as path from "path";

const testFiles = [
  "semver.test.ts",
  "adapters.test.ts",
  "extraction.test.ts",
  "storage.test.ts",
  "lineage.test.ts",
  "skill-bank.test.ts",
  "matching.test.ts",
  "batch.test.ts",
  "composer.test.ts",
  "merge.test.ts",
  "hooks.test.ts",
  "sqlite.test.ts",
  "metrics.test.ts",
  "agents.test.ts",
  "validation.test.ts",
  "learning.test.ts",
  "import.test.ts",
  "sqlite-indexer.test.ts",
  // New integration tests
  "config.test.ts",
  "services-indexer.test.ts",
  "services-sync.test.ts",
  "skillbank-events.test.ts",
  "integration.test.ts",
  // Serving layer
  "serving.test.ts",
];

async function runTest(
  file: string,
): Promise<{ file: string; passed: boolean; output: string }> {
  return new Promise((resolve) => {
    const testPath = path.join(process.cwd(), "test", file);
    const proc = spawn("npx", ["tsx", testPath], {
      stdio: ["inherit", "pipe", "pipe"],
      shell: true,
    });

    let output = "";

    proc.stdout?.on("data", (data) => {
      output += data.toString();
      process.stdout.write(data);
    });

    proc.stderr?.on("data", (data) => {
      output += data.toString();
      process.stderr.write(data);
    });

    proc.on("close", (code) => {
      resolve({
        file,
        passed: code === 0,
        output,
      });
    });
  });
}

async function main() {
  console.log("=".repeat(60));
  console.log("Running all tests");
  console.log("=".repeat(60));

  const results: { file: string; passed: boolean }[] = [];

  for (const file of testFiles) {
    console.log(`\n${"─".repeat(60)}`);
    console.log(`Running: ${file}`);
    console.log("─".repeat(60));

    const result = await runTest(file);
    results.push({ file: result.file, passed: result.passed });
  }

  // Summary
  console.log("\n" + "=".repeat(60));
  console.log("TEST SUMMARY");
  console.log("=".repeat(60));

  const passed = results.filter((r) => r.passed);
  const failed = results.filter((r) => !r.passed);

  for (const result of results) {
    const status = result.passed ? "✓" : "✗";
    console.log(`  ${status} ${result.file}`);
  }

  console.log("─".repeat(60));
  console.log(`Total: ${results.length} test files`);
  console.log(`Passed: ${passed.length}`);
  console.log(`Failed: ${failed.length}`);
  console.log("=".repeat(60));

  process.exit(failed.length > 0 ? 1 : 0);
}

main();
