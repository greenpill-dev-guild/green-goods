// Explicit entry point for Scout's one-shot ADM-067. No wallet prompt is required at runtime.
// Use the provisioned production signer, scoped private grant and stable production ledger.
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import { loadQaProfile } from "../fixtures/qa-cdp";
import readOnly from "./playwright.config";
const profile = loadQaProfile(process.env, { needsCdp: false });
const out = join(profile.evidenceDir, "withdrawal");
export default defineConfig({
  ...readOnly,
  testMatch: "vault.withdrawal.ts",
  timeout: 300_000,
  outputDir: join(out, "artifacts"),
  reporter: [["list"], ["json", { outputFile: join(out, "results.json") }]],
});
