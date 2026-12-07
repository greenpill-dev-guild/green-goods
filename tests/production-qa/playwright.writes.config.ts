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
import { GATE_PREVIEWS } from "../fixtures/qa-write-safety";
import readOnly from "./playwright.config";

const profile = loadQaProfile(process.env, { needsCdp: false });
const out = join(profile.evidenceDir, "production-qa-writes");

/**
 * A fixture step's title starts with its QA-FIXTURE- id. Playwright matches a project's grep against
 * the project name, file name, describe titles and test title joined by spaces, so the id is matched
 * as a word of its own.
 */
const FIXTURE_STEP = /(?:^| )QA-FIXTURE-[A-Z0-9-]+ /;

/** A read-only preview another file's write step waits on (GATE_PREVIEWS), matched the same way. */
const GATE_PREVIEW = new RegExp(`(?:^| )(?:${GATE_PREVIEWS.join("|")}) `);

export default defineConfig({
  ...readOnly,
  testMatch: "*.writes.ts",
  // A write waits for its upload, its broadcast and its receipt.
  timeout: 300_000,
  outputDir: join(out, "artifacts"),
  reporter: [["list"], ["json", { outputFile: join(out, "results.json") }]],
  // A case finds its fixture through this run's job in the claim ledger, so every fixture step the
  // run selects goes before any case it selects, whatever the files' names. With one worker the
  // projects run in this order, and each runs its tests in file order. They are not linked as
  // dependencies: Playwright runs a dependency project's tests whatever --grep says, which would
  // spend approvals for fixture steps the run never asked for. A case whose fixture failed finds it
  // missing or unready and is Blocked by its own checks.
  // The gate previews go first of all, so a write step (a role restore included) never finds its
  // preview unrun only because that preview's file sorts later.
  projects: [
    { name: "previews", grep: GATE_PREVIEW },
    { name: "fixtures", grep: FIXTURE_STEP, grepInvert: GATE_PREVIEW },
    { name: "cases", grepInvert: [FIXTURE_STEP, GATE_PREVIEW] },
  ],
});
