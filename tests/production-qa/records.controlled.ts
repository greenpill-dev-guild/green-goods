import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const root = resolve(__dirname, "../..");
const vitest = join(root, "node_modules/vitest/vitest.mjs");
const results = new Map<string, { title: string; status: string }[]>();

function rehearsalEnv() {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", APP_ENV: "test", CI: "true" };
  for (const name of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

// Read individual assertions. A renamed test or an empty selection cannot satisfy a catalog ID.
// The linked publication and independent review read the same execution of the loopback driver.
function assertions(directory: string, file: string) {
  const key = directory + "/" + file;
  const cached = results.get(key);
  if (cached) return cached;
  const scratch = mkdtempSync(join(tmpdir(), "qa-controlled-"));
  const report = join(scratch, "results.json");
  const sqlite = file.endsWith(".sqlite.test.ts");
  const env = rehearsalEnv();
  if (sqlite) env.AGENT_SQLITE_INTEGRATION = "true";
  try {
    const args = [vitest, "run", file, "--reporter=json", "--outputFile", report];
    if (directory === ".") args.push("--environment", "node");
    execFileSync(sqlite ? "bun" : "node", sqlite ? ["--no-env-file", ...args] : args, {
      cwd: join(root, directory),
      env,
      timeout: 90_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const parsed = JSON.parse(readFileSync(report, "utf8")) as {
      testResults: { name: string; assertionResults: { title: string; status: string }[] }[];
    };
    const suite = parsed.testResults.find((entry) => resolve(entry.name) === resolve(root, key));
    if (!suite || !suite.assertionResults.length)
      throw new Error("No assertions discovered for " + key);
    results.set(key, suite.assertionResults);
    return suite.assertionResults;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function verify(directory: string, file: string, ...required: string[]) {
  const fileResults = assertions(directory, file);
  for (const title of required) {
    const found = fileResults.filter((row) => row.title.includes(title));
    expect(found.length, title).toBeGreaterThan(0);
    for (const row of found) expect(row.status, row.title).toBe("passed");
  }
}

const agent = "packages/agent";
const shared = "packages/shared";
const reporting = "src/__tests__/reporting/driver.sqlite.test.ts";
for (const [id, journey] of [
  ["AGT-001", "Consent and account pairing"],
  ["AGT-002", "Correct the report and retry the declined publication"],
  ["AGT-003", "Independently review the Work published by the reporter"],
  ["AGT-004", "Reject expired and wrong-account links and recover"],
  ["AGT-005", "Recover duplicate delivery and restart against a single Work"],
  ["AGT-006", "Expire and revoke the delegated reporting permission"],
]) {
  test(id + " " + journey + " (loopback Agent API)", () => {
    if (id === "AGT-006") {
      verify(agent, reporting, "grant that is expired", "grant that is revoked");
    } else if (id === "AGT-004") {
      verify(agent, reporting, id);
      verify(
        agent,
        "src/__tests__/reporting/publish-owner.sqlite.test.ts",
        "garden role was removed after confirmation"
      );
    } else {
      verify(agent, reporting, id);
    }
  });
}

test("ADM-204 Reconcile the two reviewers and the existing role (isolated service)", () => {
  verify(agent, "src/__tests__/garden-join-requests.api.test.ts", "ADM-204");
  verify(
    shared,
    "src/__tests__/modules/garden-members-batch.test.ts",
    "asks nobody to sign for a role already held"
  );
});

test("ROLL-001 Bind the issuer, member approval and activation to the revised terms (isolated service)", () => {
  verify(agent, "src/__tests__/service-issuer-desk.test.ts", "ROLL-001");
  verify(
    ".",
    "tests/fixtures/issuer-rollout-plan.test.ts",
    "rejects a revised price",
    "binds the proposed pool",
    "identifies the member",
    "declares activation without"
  );
});

test("ROLL-002 Use only the reviewed exchange pool and reconcile output delivery (fixture wallet)", () => {
  verify(
    shared,
    "src/__tests__/service-issuer-operations.test.ts",
    "explicitly selected second pool",
    "unreviewed pool selection",
    "retains the first pending checkpoint",
    "does not clear a swap whose mined receipt lacks the exact output delivery"
  );
});

test("ROLL-003 Reconcile one Safe award to the recipient (isolated service)", () => {
  verify(agent, "src/__tests__/voucher-awards.test.ts", "ROLL-003");
  verify(
    "packages/hub",
    "src/__tests__/views/VoucherAwards.test.tsx",
    "reviews the exact award before preparing"
  );
});

test("ROLL-004 Hold the original amount and recipient across concurrent award sessions (isolated service)", () => {
  verify(
    agent,
    "src/__tests__/voucher-awards.test.ts",
    "concurrent identical award claims",
    "rejects changing a claimed award",
    "revoked signer eligibility",
    "independent database connections"
  );
  verify(
    shared,
    "src/__tests__/voucher-award-send.test.ts",
    "pending journal entry without another signing",
    "changed nonces before signing",
    "refuses an underfunded reserve"
  );
});

test("ROLL-006 Reconcile a pending jar recovery after reloading the steward view", () => {
  verify(
    shared,
    "src/__tests__/hooks/cookie-jar/useHatsCookieJarAdmin.test.ts",
    "keeps a pending recovery locked across a reload until its receipt reconciles"
  );
});

// These are local checks of the code behind each journey. They never record a live verdict.
const app = "packages/app";
const hub = "packages/hub";

test("ADM-218 Campaign jar access, scope and missing factory (controlled roles)", () => {
  verify(
    hub,
    "src/__tests__/routing/runtime-navigation.test.tsx",
    "ADM-218 denies",
    "ADM-218 sends"
  );
  verify(
    hub,
    "src/views/Community/components/CommunityPayoutsTab.test.tsx",
    "ADM-218 shows",
    "ADM-218 hides",
    "ADM-218 opens"
  );
  verify(
    hub,
    "src/views/Cookies/components/CampaignCookieJar/CampaignCookieJarCreateWorkspace.test.tsx",
    "ADM-218 lets",
    "ADM-218 explains"
  );
});

test("ADM-220 USDC precision and paying Safe (configured and unconfigured gardens)", () => {
  verify(
    hub,
    "src/__tests__/views/SeedCommitment.test.tsx",
    "validates six decimals",
    "offers no USDC reward without a paying Safe"
  );
});

test("ADM-012 Evidence review, cancelled reason and one decision (fixture work)", () => {
  verify(
    hub,
    "src/__tests__/components/ReviewForm.test.tsx",
    "ADM-012",
    "asks why before rejecting",
    "signals a successful approval exactly once"
  );
  verify(
    hub,
    "src/__tests__/views/ReviewDetail.test.tsx",
    "closes the route-backed inspector exactly once"
  );
  verify(
    app,
    "src/__tests__/views/WorkViewSection.test.tsx",
    "shows the review's feedback on a decided work"
  );
});

test("PWA-103 Decline reason, the requester's answer and the open promise (fixture ask)", () => {
  verify(
    app,
    "src/__tests__/components/ClaimDecisionPanel.test.tsx",
    "requires and trims a decline reason"
  );
  verify(app, "src/__tests__/components/CommitmentClaimPanel.test.tsx", "PWA-103");
  verify(shared, "src/__tests__/hooks/app-ui/useGardenCommitmentController.test.tsx", "PWA-103");
});

test("PWA-077 Photo, audio note and the pending work (fixture media)", () => {
  verify(app, "src/__tests__/views/Media.test.tsx", "calls setImages when files are added");
  verify(
    app,
    "src/__tests__/views/Review.test.tsx",
    "generates media URLs for photo files",
    "renders audio note players"
  );
  verify(
    app,
    "src/__tests__/views/WorkDashboard.test.tsx",
    "opens on Pending and shows offline-included submitted work"
  );
});

test("PWA-163 Active garden scopes the drawer, badges and roles (controlled bookings)", () => {
  verify(app, "src/__tests__/views/CommitmentsSheet.test.tsx", "PWA-163");
});

test("PWA-026 Network change and reconnect preserve the draft (fixture wallet)", () => {
  verify(shared, "src/__tests__/modules/wallet-submission.test.ts", "PWA-026");
});

test("PWA-143 Stale terms and missing or insufficient balance (controlled voucher reads)", () => {
  verify(app, "src/__tests__/views/ServicePromise.test.tsx", "PWA-143");
  verify(shared, "src/__tests__/service-access-live.test.ts", "PWA-143");
});

test("PUB-012 Funding dismissal and chain guard (separate controlled checks)", () => {
  verify(app, "src/__tests__/components/PublicFundingCard.test.tsx", "PUB-012");
  verify(
    shared,
    "src/modules/transactions/__tests__/chain-guard.test.ts",
    "switches when the wallet is on another network",
    "refuses to continue when the wallet still reports the old network",
    "reads a switch declined through wagmi"
  );
});

test("PUB-042 Signup recovery and provider responses (no mailing list)", () => {
  verify(
    app,
    "src/__tests__/components/PublicGetInTouch.test.tsx",
    "PUB-042",
    "submits consent=true"
  );
  verify(
    agent,
    "src/__tests__/public-api.test.ts",
    "returns honest subscribed and already_subscribed states",
    "does not fake success when the subscription provider is unavailable"
  );
});

test("PUB-050 Install guidance and Android handoff (simulated browser capabilities)", () => {
  verify(
    app,
    "src/__tests__/components/PublicInstallAction.test.tsx",
    "intercepts the install tap on Brave/Android",
    "offers a direct Android app intent",
    "keeps Open App primary for remembered Android installs"
  );
});

test("QA-004 Private run metadata, rollout separation and retired history (synthetic runs)", () => {
  verify(".", "scripts/agents/qa-report.test.ts", "QA-004", "maps a retired baseline id");
});

test("DOCS-011 Onboarding prerequisites and launcher agreement (isolated setup tests)", () => {
  const tap = execFileSync(
    "node",
    [
      "scripts/dev/node-cli.js",
      "node",
      "--test",
      "--test-reporter=tap",
      "scripts/dev/setup-env.test.mjs",
      "scripts/dev/dev-modes.test.mjs",
      "scripts/lib/env-schema.test.mjs",
    ],
    { cwd: root, env: rehearsalEnv(), encoding: "utf8", timeout: 90_000 }
  );
  for (const title of [
    "fresh public baseline needs no secrets",
    "health and smoke select the same",
    "selects required schema keys",
  ]) {
    expect(
      tap
        .split("\n")
        .some(
          (line) => /^ok \d+ - /.test(line) && line.includes(title) && !line.includes("# SKIP")
        ),
      title
    ).toBe(true);
  }
});

for (const [id, subject] of [
  ["DOCS-034", "Authored page round trip"],
  ["DOCS-035", "Generated pages and editor permissions"],
]) {
  test(id + " " + subject + " (local Tina schema)", () => {
    // The Docs package uses Bun's native reporter, which prints passes on stderr.
    const run = spawnSync(
      "bun",
      ["--no-env-file", "run", "test", "--", "tina/collections.test.ts", "-t", id],
      {
        cwd: join(root, "docs"),
        env: { ...rehearsalEnv(), NO_COLOR: "1" },
        encoding: "utf8",
        timeout: 90_000,
      }
    );
    if (run.error) throw run.error;
    const output = run.stdout + run.stderr;
    expect(run.status, output).toBe(0);
    expect(output).toContain("(pass) Community editor > " + id + " ");
  });
}
