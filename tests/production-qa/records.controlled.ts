import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const root = resolve(__dirname, "../..");
const vitest = join(root, "node_modules/vitest/vitest.mjs");
const results = new Map<string, { title: string; status: string }[]>();

// Read individual assertions. A renamed test or an empty selection cannot satisfy a catalog ID.
// The linked publication and independent review read the same execution of the loopback driver.
function assertions(directory: string, file: string) {
  const key = directory + "/" + file;
  const cached = results.get(key);
  if (cached) return cached;
  const scratch = mkdtempSync(join(tmpdir(), "qa-controlled-"));
  const report = join(scratch, "results.json");
  const sqlite = file.endsWith(".sqlite.test.ts");
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", APP_ENV: "test", CI: "true" };
  for (const name of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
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
    "packages/admin",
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
