// The read-only production QA suite. It launches Playwright's own Chromium with a fresh profile,
// installs and opens the App, and signs in with the QA wallet, which answers as the private
// settings' signer and refuses every signature and send (tests/fixtures/qa-browser.ts and
// qa-wallet.ts). It needs no QA browser profile, wallet extension or desktop session. Every test
// title starts with its catalog Test ID or a QA- check name, so a job selects cases with --grep. The
// QA wallet holds no key, so these cases only read. A case that writes runs only with Afo's private
// approval file (GREEN_GOODS_QA_APPROVAL) and passes tests/fixtures/production-qa-guard.ts before
// its first upload, queue admission or signature.
//
//   GREEN_GOODS_QA_CONFIG=~/.config/green-goods-qa/profile.json \
//     bun --no-env-file run playwright test --config tests/production-qa/playwright.config.ts
//
// The installed window in the supervised QA profile has its own smoke (tests/installed-pwa).
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import { loadQaProfile } from "../fixtures/qa-cdp";

// Route the App's service worker requests through the read-only guard too: without this, Chromium's
// context routing misses requests the worker handles itself, such as its background-sync writes.
// The workers inherit the setting from this process.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1";

const profile = loadQaProfile(process.env, { needsCdp: false });
const out = join(profile.evidenceDir, "production-qa");

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  forbidOnly: true,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  outputDir: join(out, "artifacts"),
  reporter: [["list"], ["json", { outputFile: join(out, "results.json") }]],
  use: {
    trace: "off",
    screenshot: "off",
    video: "off",
    navigationTimeout: 45_000,
    actionTimeout: 15_000,
  },
});
