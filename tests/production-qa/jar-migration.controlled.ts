import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const ownerRevision = "8a74c542432d7d582aeb8ff1c86699fb5a7f9f8d";
const unit = "test/GardenCookieJar.t.sol";
const fleet = "test/fork/GardenFleetSafeDryRun.t.sol";
const contracts = resolve(__dirname, "../../packages/contracts");

function unavailable(reason: string): never {
  test.info().annotations.push({ type: "blocked", description: reason });
  test.skip(true, reason);
  throw new Error(reason);
}

// Export Git objects to a private scratch directory. Foundry may update its lockfile
// during a test, so never run it in the operator's checkout.
function archive(cwd: string, revision: string, paths: string[], dest: string) {
  const tar = execFileSync("git", ["archive", "--format=tar", revision, "--", ...paths], {
    cwd,
    maxBuffer: 32_000_000,
  });
  mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xf", "-", "-C", dest], { input: tar });
}

function ownerTest(
  path: typeof unit | typeof fleet,
  fork?: { packet: string; actors: string; rpc: string }
) {
  const repo = process.env.GREEN_GOODS_QA_COOKIE_JAR_CHECKOUT;
  if (!repo)
    unavailable(
      "Needs the pinned cookie-jar checkout and its forge-std and OpenZeppelin submodules."
    );
  const scratch = mkdtempSync(join(tmpdir(), "qa-jar-contracts-"));
  try {
    const files = [
      "package.json",
      "contracts/foundry.toml",
      "contracts/remappings.txt",
      "contracts/src/GardenCookieJar.sol",
      "contracts/" + path,
    ];
    if (fork)
      files.push(
        "contracts/src/GardenCookieJarFactory.sol",
        "contracts/test/fork/TasProductionRegistration.t.sol"
      );
    archive(repo, ownerRevision, files, scratch);
    for (const [lib, source] of [
      ["lib/forge-std", "src"],
      ["lib/openzeppelin-contracts", "contracts"],
    ]) {
      const revision = execFileSync("git", ["rev-parse", ownerRevision + ":" + lib], {
        cwd: repo,
        encoding: "utf8",
      }).trim();
      archive(join(repo, lib), revision, [source], join(scratch, lib));
    }
    const env: NodeJS.ProcessEnv = {};
    if (fork) {
      env.RUN_GARDEN_FLEET_SAFE_DRY_RUN = "true";
      env.TAS_HATS_RPC_URL = fork.rpc;
      env.GARDEN_FLEET_PACKET = join(scratch, "contracts", "fleet-packet.abi");
      env.GARDEN_HATS_ACTORS = join(scratch, "contracts", "role-candidates.abi");
      copyFileSync(fork.packet, env.GARDEN_FLEET_PACKET);
      copyFileSync(fork.actors, env.GARDEN_HATS_ACTORS);
    }
    if (!fork) return run(scratch, ["test:contracts", "--match-path", path], env);
    try {
      return run(scratch, ["test:contracts", "--match-path", path], env);
    } catch {
      throw new Error(
        "The private migration fork rehearsal failed. Inspect the reviewed packet, role candidates and archive endpoint in the private environment."
      );
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function run(cwd: string, args: string[], extra: NodeJS.ProcessEnv = {}) {
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    NO_COLOR: "1",
    CI: "true",
    ...extra,
  };
  return execFileSync("bun", ["--no-env-file", "run", ...args], {
    cwd,
    env,
    timeout: 270_000,
    maxBuffer: 8_000_000,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function passed(output: string, ...names: string[]) {
  for (const name of names) expect(output.includes("[PASS] " + name + "("), name).toBe(true);
}
let policyOutput: string | undefined;
function policy() {
  return (policyOutput ??= ownerTest(unit));
}
test.describe.configure({ timeout: 300_000 });

test("ROLL-005 Check Hat revocation, legacy permissions, claim limits and daily budget on an isolated jar", () => {
  passed(
    policy(),
    "test_Operations_RevokedStewardAndLegacyGardenCannotAdminister",
    "test_Operations_StewardCanAdjustWithinBoundsAndPauseButNotResumeOrRecover",
    "test_Claims_RejectNonGardenerOverLimitAndOversizePurpose",
    "test_DailyBudget_AggregatesAllClaimantsAndResetsAtUtcDayBoundary"
  );
});

test("ROLL-006 Check policy delay, replacement, pause and fixed recovery recipient on an isolated jar", () => {
  passed(
    policy(),
    "test_Policy_NoticePeriodAndOwnerOnlyExecution",
    "test_Policy_ExecutionBindsReviewedPayloadAfterReplacement",
    "test_Policy_RevokedProposerCannotLeaveExecutableProposal",
    "test_Operations_StewardCanAdjustWithinBoundsAndPauseButNotResumeOrRecover",
    "test_Recovery_CreditAndSurplusAreSeparateAndRecipientIsFixed",
    "test_Recovery_RejectsInvalidRecipientAndRequiresPause"
  );
});

test("ROLL-007 Roll back a failed pair, then reconcile the reviewed fleet on its pinned fork", () => {
  passed(
    run(contracts, [
      "test",
      "--suite",
      "solidity",
      "--profile",
      "match",
      "--",
      "test/unit/HatsCookieJarModule.t.sol",
    ]),
    "testHatsCookieJarModule_retriesRolledBackPairAndKeepsLegacyHistory"
  );
  const packet = process.env.GARDEN_FLEET_PACKET;
  const rpc = process.env.TAS_HATS_RPC_URL;
  const actors = process.env.GARDEN_HATS_ACTORS;
  if (!packet || !rpc || !actors)
    unavailable(
      "Pair rollback and retry passed. Fleet reconciliation needs the reviewed unsigned fleet packet, Hat role candidates and matching Arbitrum archive RPC."
    );
  const output = ownerTest(fleet, { packet, actors, rpc });
  passed(output, "testIntegration_FleetExecutesExactUnsignedPacketAndDashboardReads");
});
