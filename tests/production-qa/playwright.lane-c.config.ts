// Run directly with the private production or beta profile and a per-run evidence directory.
// These cases use a read-only browser. The rejection walk answers wallet prompts locally.
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import { loadQaProfile } from "../fixtures/qa-cdp";
import readOnly from "./playwright.config";

const profile = loadQaProfile(process.env, { needsCdp: false });
const out = join(profile.evidenceDir, "lane-c");
export default defineConfig({
  ...readOnly,
  testMatch: "*.lane-c.ts",
  outputDir: join(out, "artifacts"),
  reporter: [["list"], ["json", { outputFile: join(out, "results.json") }]],
});
