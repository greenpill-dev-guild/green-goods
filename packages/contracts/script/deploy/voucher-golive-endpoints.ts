import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { config as loadEnvironment } from "dotenv";
import { JsonRpcProvider } from "ethers";
import { execCastCaptured, parseCastTransactionHash } from "../utils/cast-env";
import { assertGardenLiveRpc } from "../utils/clc-garden-downstream";
import {
  gardenExecutionJournal,
  gardenRegistration,
  verifyGardenExecutionReceipts,
} from "../utils/clc-garden-execution";
import { buildCLCGardenPlan } from "../utils/clc-garden-release";
import { redactRpcUrlsInText } from "../utils/cli-parser";
import { withKeystorePassword } from "../utils/keystore-session";
import { NetworkManager } from "../utils/network";
import { CONTRACTS_ROOT, DEPLOYMENTS_ROOT, GENERATED_FOUNDRY_ROOT, GENERATED_ROOT } from "../utils/paths";
import { writeReleaseJsonAtomic } from "../utils/release-artifacts";
import { releaseGitEnvironment, releaseJsonPath, releaseRevision } from "../utils/release-inputs";
import { loadSourceUpgradeCompilerJobs } from "../utils/source-upgrade-compiler";
import {
  type EndpointCreate,
  type EndpointDeploymentRecord,
  ENDPOINT_TRANSACTION_HASH,
  GO_LIVE_ENDPOINT_SOURCES,
  assertEndpointDependencies,
  assertUnusedEndpointCreate,
  endpointDeploymentRecord,
  prepareEndpointCreates,
  readEndpointRehearsal,
  simulateEndpointCreates,
  submitEndpointCreate,
  verifyEndpointCreate,
  verifyEndpointDeploymentRecord,
} from "../utils/voucher-golive-endpoints";
import {
  VOUCHER_GOLIVE_MANIFEST,
  VOUCHER_GOLIVE_PLAN,
  buildVoucherGoLivePlan,
  inspectVoucherGoLiveManifest,
  type VoucherGoLiveManifest,
} from "../utils/voucher-golive-packet";
import { type VoucherManifest, loadVoucherArtifact, voucherDigest } from "../utils/voucher-release";

const TAS_RECORD = "deployments/100-garden-exchanges.json";
const ENDPOINT_RECORD = "deployments/100-voucher-endpoint-implementations.json";
const BUILD_MANIFEST = "config/voucher-pilot-release.json";
const MAX_FEE = 2_000_000_000n;
const PRIORITY_FEE = 1_000_000_000n;
const NATIVE_BUDGET = 100_000_000_000_000_000n;
const ACCOUNT = "green-goods-deployer";
type EndpointReceipt = Awaited<ReturnType<typeof verifyEndpointCreate>>;
interface ExecutionJournal {
  planHash: string;
  transactions: string[];
  pending: { nonce: number; hash: string | null } | null;
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(path.resolve(CONTRACTS_ROOT, relativePath), "utf8"));
}

function compile(
  plan: ReturnType<typeof buildVoucherGoLivePlan>,
  upgrade: VoucherGoLiveManifest["endpointUpgrade"],
  build: VoucherManifest["build"],
) {
  mkdirSync(GENERATED_FOUNDRY_ROOT, { recursive: true });
  const work = mkdtempSync(path.join(GENERATED_FOUNDRY_ROOT, "voucher-golive-"));
  const output = path.join(work, "out");
  try {
    execFileSync("bun", ["run", "check:foundry-version"], { cwd: CONTRACTS_ROOT, stdio: "inherit" });
    execFileSync("bun", ["run", "build", "--mode", "target", "--", ...GO_LIVE_ENDPOINT_SOURCES.map((c) => c.source)], {
      cwd: CONTRACTS_ROOT,
      env: {
        ...process.env,
        FOUNDRY_PROFILE: "production",
        FOUNDRY_OUT: output,
        FOUNDRY_CACHE_PATH: path.join(work, "cache"),
        FOUNDRY_BUILD_INFO: "true",
        FOUNDRY_AST: "true",
      },
      stdio: "inherit",
    });
    const artifacts = Object.fromEntries(
      GO_LIVE_ENDPOINT_SOURCES.map(({ name, source }) => [
        `${source}:${name}`,
        loadVoucherArtifact(output, name, build),
      ]),
    );
    return prepareEndpointCreates(plan, upgrade, artifacts, loadSourceUpgradeCompilerJobs(output, artifacts));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function verifyTASPrerequisite(provider: JsonRpcProvider, manifest: unknown) {
  const recorded = readJson<ReturnType<typeof gardenRegistration>>(TAS_RECORD);
  const tas = buildCLCGardenPlan(manifest, recorded.sourceCommit);
  const journal = gardenExecutionJournal(tas);
  journal.transactions = Object.fromEntries(
    recorded.contracts.map(({ component, receipt }) => [component, receipt.transactionHash]),
  );
  const receipts = await verifyGardenExecutionReceipts(provider, tas, journal);
  if (!isDeepStrictEqual(gardenRegistration(tas, journal, receipts), recorded))
    throw new Error("Canonical TAS prerequisite differs from the committed deployment record");
}

function readJournal(file: string, planHash: string, transactions: EndpointCreate[]): ExecutionJournal {
  if (!existsSync(file)) return { planHash, transactions: [], pending: null };
  const journal = readJson<ExecutionJournal>(file);
  if (
    journal?.planHash !== planHash ||
    !Array.isArray(journal.transactions) ||
    journal.transactions.length > transactions.length ||
    journal.transactions.some((hash) => typeof hash !== "string" || !ENDPOINT_TRANSACTION_HASH.test(hash)) ||
    (journal.pending !== null &&
      (journal.transactions.length === transactions.length ||
        journal.pending?.nonce !== transactions[journal.transactions.length]?.nonce ||
        (journal.pending?.hash !== null && !ENDPOINT_TRANSACTION_HASH.test(journal.pending?.hash ?? ""))))
  )
    throw new Error("Endpoint journal does not match this exact deployment plan");
  return journal;
}

function recordedEndpointSource(recorded: EndpointDeploymentRecord, currentCommit: string) {
  const sourceCommit = recorded?.sourceCommit;
  if (typeof sourceCommit !== "string" || !/^[a-f0-9]{40}$/.test(sourceCommit))
    throw new Error("Invalid source commit in the endpoint deployment record");
  execFileSync("git", ["merge-base", "--is-ancestor", sourceCommit, currentCommit], {
    cwd: CONTRACTS_ROOT,
    env: releaseGitEnvironment(),
  });
  return sourceCommit;
}

function hasCommittedEndpointRecord() {
  const options = { cwd: CONTRACTS_ROOT, env: releaseGitEnvironment(), encoding: "utf8" as const };
  const tracked = execFileSync("git", ["ls-tree", "--name-only", "HEAD", "--", ENDPOINT_RECORD], options);
  return tracked.trim() === ENDPOINT_RECORD;
}

function assertReceiptBudget(receipts: EndpointReceipt[]) {
  if (receipts.reduce((sum, receipt) => sum + BigInt(receipt.actualCostWei), 0n) > NATIVE_BUDGET)
    throw new Error("Endpoint deployment receipts exceed the native budget");
}

async function sendEndpointCreates(
  provider: JsonRpcProvider,
  rpc: string,
  transactions: EndpointCreate[],
  gasLimits: bigint[],
  journal: ExecutionJournal,
  receipts: EndpointReceipt[],
  save: () => void,
  assertRevision: () => void,
) {
  const start = receipts.length;
  const remaining = transactions.slice(start);
  const required = gasLimits.slice(start).reduce((sum, gas) => sum + gas * MAX_FEE, 0n);
  const paid = receipts.reduce((sum, receipt) => sum + BigInt(receipt.actualCostWei), 0n);
  if (required + paid > NATIVE_BUDGET || (await provider.getBalance(remaining[0].from)) < required)
    throw new Error("Insufficient Gnosis deployment budget");
  await assertUnusedEndpointCreate(provider, remaining[0]);
  await withKeystorePassword(async (env, signal) => {
    const cast = (args: string[], context: string) => execCastCaptured(args, { cwd: CONTRACTS_ROOT, env }, context);
    if (cast(["wallet", "address", "--account", ACCOUNT], "Endpoint deployer unlock").trim() !== remaining[0].from)
      throw new Error("Keystore address differs from the reviewed deployer");
    for (const [index, tx] of remaining.entries()) {
      signal.throwIfAborted();
      assertRevision();
      const limit = gasLimits[start + index];
      const hash = await submitEndpointCreate(provider, tx, limit, signal, () => {
        journal.pending = { nonce: tx.nonce, hash: null };
        save();
        const context = `Deploy ${tx.contract}`;
        const output = cast(
          [
            "send",
            "--rpc-url",
            rpc,
            "--account",
            ACCOUNT,
            "--from",
            tx.from,
            "--nonce",
            String(tx.nonce),
            "--chain",
            "100",
            "--gas-limit",
            String(limit),
            "--gas-price",
            String(MAX_FEE),
            "--priority-gas-price",
            String(PRIORITY_FEE),
            "--value",
            "0",
            "--async",
            "--json",
            "--create",
            tx.data,
          ],
          context,
        );
        journal.pending.hash = parseCastTransactionHash(output, context);
        save();
        return journal.pending.hash;
      });
      if (!(await provider.waitForTransaction(hash, 1, 180_000))) throw new Error("CREATE receipt is still pending");
      receipts.push(await verifyEndpointCreate(provider, tx, hash));
      journal.transactions.push(hash);
      journal.pending = null;
      save();
    }
  });
}

async function main() {
  const { values } = parseArgs({ options: { mode: { type: "string" }, receipt: { type: "string" } } });
  const mode = values.mode;
  if ((mode !== "simulate" && mode !== "broadcast" && mode !== "verify") || (values.receipt && mode !== "verify"))
    throw new Error("Select simulate, broadcast, or verify. A recovery receipt is only accepted in verify mode");
  const packet = readJson<{ clcManifest: string }>(VOUCHER_GOLIVE_MANIFEST);
  const clcManifest = readJson<unknown>("config/clc-garden-exchanges.json");
  const { manifest } = inspectVoucherGoLiveManifest(packet, clcManifest);
  const record = releaseJsonPath(DEPLOYMENTS_ROOT, ENDPOINT_RECORD);
  const verifyRecord = mode === "verify" && !values.receipt && hasCommittedEndpointRecord();
  const inputs = [VOUCHER_GOLIVE_MANIFEST, manifest.clcManifest, VOUCHER_GOLIVE_PLAN, TAS_RECORD, BUILD_MANIFEST];
  if (verifyRecord) inputs.push(ENDPOINT_RECORD);
  const revisions = () => inputs.map((file) => releaseRevision(CONTRACTS_ROOT, path.join(CONTRACTS_ROOT, file)));
  const [currentCommit] = revisions();
  const assertRevision = () => {
    if (revisions().some((revision) => revision !== currentCommit))
      throw new Error("Endpoint release revision changed");
  };
  const recorded = verifyRecord ? readJson<EndpointDeploymentRecord>(record) : undefined;
  if (verifyRecord && !recorded) throw new Error("Invalid committed endpoint deployment record");
  const sourceCommit = recorded ? recordedEndpointSource(recorded, currentCommit) : currentCommit;
  const plan = buildVoucherGoLivePlan(packet, clcManifest);
  if (!isDeepStrictEqual(readJson(VOUCHER_GOLIVE_PLAN), plan))
    throw new Error("Committed voucher plan differs from its manifests");
  const transactions = compile(
    plan,
    manifest.endpointUpgrade,
    readJson<{ build: VoucherManifest["build"] }>(BUILD_MANIFEST).build,
  );
  assertRevision();
  const planHash = voucherDigest({ sourceCommit, manifestHash: plan.manifestHash, transactions });
  const release = {
    releaseId: plan.releaseId,
    sourceCommit,
    planHash,
    manifestHash: plan.manifestHash,
    deployer: manifest.endpointUpgrade.deployer,
  };
  const directory = path.join(GENERATED_ROOT, "voucher-release");
  const output = (name: string) =>
    releaseJsonPath(directory, path.join(directory, `${plan.releaseId}.endpoints.${name}.json`));
  loadEnvironment({ path: path.resolve(CONTRACTS_ROOT, "../../.env"), quiet: true });
  const rpc = new NetworkManager().getRpcUrl("gnosis");
  const provider = new JsonRpcProvider(rpc, undefined, { cacheTimeout: -1, batchStallTime: 0 });
  let unlock: (() => void) | undefined;
  try {
    await assertGardenLiveRpc(provider, rpc);
    await verifyTASPrerequisite(provider, clcManifest);
    await assertEndpointDependencies(provider, manifest.endpointUpgrade);
    if (recorded) {
      const receipts = await verifyEndpointDeploymentRecord(provider, release, transactions, recorded);
      assertReceiptBudget(receipts);
      assertRevision();
      console.log(`Verified three committed endpoint CREATEs: ${ENDPOINT_RECORD}`);
      return;
    }
    if (mode === "simulate") {
      const rehearsal = output("simulation");
      await assertUnusedEndpointCreate(provider, transactions[0]);
      const evidence = await simulateEndpointCreates(rpc, manifest.endpointUpgrade, transactions);
      assertRevision();
      writeReleaseJsonAtomic(rehearsal, {
        sourceCommit,
        planHash,
        chainId: 100,
        evidence: "isolated-fork",
        ...evidence,
      });
      console.log(`Rehearsed three endpoint CREATEs: ${path.relative(CONTRACTS_ROOT, rehearsal)}`);
      return;
    }

    const journalPath = output("execution");
    const lockPath = `${journalPath}.lock`;
    const lock = openSync(lockPath, "wx", 0o600);
    unlock = () => {
      closeSync(lock);
      unlinkSync(lockPath);
    };
    const journal = readJournal(journalPath, planHash, transactions);
    const save = () => writeReleaseJsonAtomic(journalPath, journal);
    const receipts: EndpointReceipt[] = [];
    for (const [index, hash] of journal.transactions.entries())
      receipts.push(await verifyEndpointCreate(provider, transactions[index], hash));
    if (values.receipt && !journal.pending) throw new Error("There is no pending execution intent to recover");
    if (journal.pending) {
      if (mode !== "verify") throw new Error("Verify the pending CREATE receipt before another broadcast");
      const hash = values.receipt ?? journal.pending.hash;
      if (
        !hash ||
        !ENDPOINT_TRANSACTION_HASH.test(hash) ||
        (journal.pending.hash !== null && journal.pending.hash !== hash)
      )
        throw new Error("Supply the pending CREATE's exact canonical receipt hash");
      receipts.push(await verifyEndpointCreate(provider, transactions[receipts.length], hash));
      journal.transactions.push(hash);
      journal.pending = null;
      save();
    }
    if (mode === "broadcast" && receipts.length < transactions.length)
      await sendEndpointCreates(
        provider,
        rpc,
        transactions,
        await readEndpointRehearsal(provider, output("simulation"), planHash, transactions),
        journal,
        receipts,
        save,
        assertRevision,
      );
    if (receipts.length !== transactions.length)
      throw new Error(
        `Verified ${receipts.length} of three endpoint receipts. Broadcast can resume at the next planned nonce`,
      );
    assertReceiptBudget(receipts);
    assertRevision();
    const deployment = endpointDeploymentRecord(release, receipts);
    if (!existsSync(record)) writeReleaseJsonAtomic(record, deployment);
    else if (!isDeepStrictEqual(readJson(record), deployment))
      throw new Error("Existing endpoint deployment record differs");
    console.log(`Verified three live endpoint CREATEs: ${ENDPOINT_RECORD}`);
  } finally {
    provider.destroy();
    unlock?.();
  }
}

main().catch((error: unknown) => {
  console.error(redactRpcUrlsInText(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
