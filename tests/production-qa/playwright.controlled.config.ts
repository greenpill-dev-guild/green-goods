import { defineConfig } from "@playwright/test";

// Local release rehearsals. This config never opens an environment profile or a live QA run.
export default defineConfig({
  testDir: ".",
  testMatch: "*.controlled.ts",
  forbidOnly: true,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  outputDir: "../../tmp/qa-controlled/artifacts",
  reporter: [["list"]],
});
