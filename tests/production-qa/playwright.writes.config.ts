// Lane B's write cases (*.writes.ts): the production QA suite's browser, wallet and guard, with the
// QA signer for each case's identity (tests/fixtures/qa-signer.ts). Nothing is signed or uploaded
// without Afo's private approval file (GREEN_GOODS_QA_APPROVAL), the claim ledger
// (GREEN_GOODS_QA_LEDGER) and the job id (GREEN_GOODS_QA_JOB); without them every case is Blocked.
// The read-only config never picks these files up, so a read run cannot write.
//
//   GREEN_GOODS_QA_CONFIG=~/.config/green-goods-qa/profile-beta.json GREEN_GOODS_QA_APPROVAL=... \
//     bun --no-env-file run playwright test --config tests/production-qa/playwright.writes.config.ts
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import { loadQaProfile } from "../fixtures/qa-cdp";
import readOnly from "./playwright.config";

const profile = loadQaProfile(process.env, { needsCdp: false });
const out = join(profile.evidenceDir, "production-qa-writes");

export default defineConfig({
  ...readOnly,
  testMatch: "*.writes.ts",
  // A write waits for its upload, its broadcast and its receipt.
  timeout: 300_000,
  outputDir: join(out, "artifacts"),
  reporter: [["list"], ["json", { outputFile: join(out, "results.json") }]],
});
