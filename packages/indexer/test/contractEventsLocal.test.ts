import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { describe, it } from "mocha";
import { resolvePackageCommand } from "../../../scripts/dev/package-commands.mjs";

import {
  buildLocalContractEventConfig,
  LOCAL_ARBITRUM_RPC_URL,
  LOCAL_CONTRACT_EVENT_CLEANUP_BUDGET_MS,
  LOCAL_CONTRACT_EVENT_MOCHA_TIMEOUT_MS,
  LOCAL_CONTRACT_EVENT_OPERATION_TIMEOUT_MS,
  resolvePoolingContracts,
  runAbortableOperationWithCleanup,
  runLocalContractEventIntegration,
  waitFor,
} from "./helpers/local-contract-events";

const TEST_CONTRACTS = {
  commitmentPoolingModule: "0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a",
  commitmentRegistry: "0x66300dA4d3749bFc9F7326DB94e0DEb47A7a3959",
  creditRegistry: "0xcfF1fdC12Bf130897dB0C9c74fB094C956196A34",
} as const;

describe("local contract event indexer config", () => {
  it("uses the local RPC as the sole sync source across the mined transaction range", () => {
    const config = buildLocalContractEventConfig({
      baseConfig: `name: Green Goods\ncontracts:\n  - name: CommitmentPoolingModule\n    events: []\nchains:\n  - id: 42161\n    start_block: 1\n  - id: 11155111\n    start_block: 1\n`,
      contracts: TEST_CONTRACTS,
      startBlock: 100n,
      endBlock: 112n,
      runId: "unit",
    });

    assert.match(config, /name: Green Goods Contract Event Integration unit/);
    assert.match(config, /start_block: 100/);
    assert.match(config, /end_block: 112/);
    assert.match(config, /url: "http:\/\/127\.0\.0\.1:3009"/);
    assert.match(config, /for: sync/);
    assert.match(config, /max_reorg_depth: 0/);
    assert.match(config, /block_lag: 0/);
    assert.match(config, /contracts:\n  - name: CommitmentPoolingModule\n    events: \[\]/);
    assert.match(config, new RegExp(`address: "${TEST_CONTRACTS.commitmentPoolingModule}"`));
    assert.match(config, new RegExp(`address: "${TEST_CONTRACTS.commitmentRegistry}"`));
    assert.match(config, new RegExp(`address: "${TEST_CONTRACTS.creditRegistry}"`));
    assert.doesNotMatch(config, /id: 11155111/);
  });

  it("rejects an empty or inverted mined transaction range", () => {
    const input = {
      baseConfig: "name: Green Goods\nchains:\n",
      contracts: TEST_CONTRACTS,
      startBlock: 100n,
      endBlock: 99n,
      runId: "unit",
    };

    assert.throws(
      () => buildLocalContractEventConfig(input),
      /end block 99 is before start block 100/
    );
  });

  it("pins the live config to the canonical Arbitrum deployment artifact", async () => {
    const [config, deployment] = await Promise.all([
      readFile(new URL("../config.yaml", import.meta.url), "utf8"),
      readFile(new URL("../../contracts/deployments/42161-latest.json", import.meta.url), "utf8"),
    ]);
    const contracts = resolvePoolingContracts(config, deployment);
    const generated = buildLocalContractEventConfig({
      baseConfig: config,
      contracts,
      startBlock: 100n,
      endBlock: 112n,
      runId: "canonical",
    });

    assert.ok(generated.indexOf("contracts:") < generated.indexOf("chains:"));
    assert.match(generated, /event: CommitmentCreated\(/);
    assert.match(generated, new RegExp(`address: "${contracts.commitmentPoolingModule}"`));
    assert.match(generated, new RegExp(`address: "${contracts.commitmentRegistry}"`));
    assert.match(generated, new RegExp(`address: "${contracts.creditRegistry}"`));
  });

  it("fails closed when indexer config and deployment addresses drift", async () => {
    const [config, deploymentSource] = await Promise.all([
      readFile(new URL("../config.yaml", import.meta.url), "utf8"),
      readFile(new URL("../../contracts/deployments/42161-latest.json", import.meta.url), "utf8"),
    ]);
    const deployment = JSON.parse(deploymentSource) as Record<string, unknown>;
    deployment.commitmentRegistry = "0x0000000000000000000000000000000000000001";

    assert.throws(
      () => resolvePoolingContracts(config, JSON.stringify(deployment)),
      /pooling addresses drifted/
    );
  });

  it("fails closed after the deployed CreditRegistry pin allowance expires", async () => {
    const config = `chains:
  - id: 42161
    contracts:
      - name: CommitmentPoolingModule
        address: '${TEST_CONTRACTS.commitmentPoolingModule}'
      - name: CommitmentRegistry
        address: '${TEST_CONTRACTS.commitmentRegistry}'
      - name: CreditRegistry
`;

    assert.throws(
      () =>
        resolvePoolingContracts(config, JSON.stringify(TEST_CONTRACTS), {
          now: new Date("2026-09-01T00:00:00Z"),
        }),
      /CreditRegistry static pin allowance expired on 2026-08-31/
    );
  });

  it("fails closed when a configured CreditRegistry drifts from deployment", () => {
    const config = `chains:
  - id: 42161
    contracts:
      - name: CommitmentPoolingModule
        address: '${TEST_CONTRACTS.commitmentPoolingModule}'
      - name: CommitmentRegistry
        address: '${TEST_CONTRACTS.commitmentRegistry}'
      - name: CreditRegistry
        address: '0x0000000000000000000000000000000000000001'
`;

    assert.throws(
      () => resolvePoolingContracts(config, JSON.stringify(TEST_CONTRACTS)),
      /CreditRegistry address drifted/
    );
  });

  it("resolves canonical contracts across legal YAML indentation and quoting changes", () => {
    const config = `chains:
    - id: 42161
      contracts:
          - name: CommitmentPoolingModule
            address: '${TEST_CONTRACTS.commitmentPoolingModule}'
          - name: CommitmentRegistry
            address: '${TEST_CONTRACTS.commitmentRegistry}'
          - name: CreditRegistry
            address: '${TEST_CONTRACTS.creditRegistry}'
`;
    const deployment = JSON.stringify(TEST_CONTRACTS);

    assert.deepEqual(resolvePoolingContracts(config, deployment), TEST_CONTRACTS);
  });

  it("pins the integration RPC to loopback", () => {
    assert.equal(LOCAL_ARBITRUM_RPC_URL, "http://127.0.0.1:3009");
  });

  it("reserves enough Mocha time for the operation deadline and teardown", () => {
    const plan = resolvePackageCommand("indexer", "test", ["--scope", "contract-events"]);
    const testStep = plan.steps.find((step) => step.args.includes("mocha"));
    const timeoutIndex = testStep?.args.indexOf("--timeout") ?? -1;
    const configuredTimeout = Number(testStep?.args[timeoutIndex + 1]);

    assert.equal(configuredTimeout, LOCAL_CONTRACT_EVENT_MOCHA_TIMEOUT_MS);
    assert.equal(testStep?.env.GG_RUN_LOCAL_CONTRACT_EVENT_INTEGRATION, "1");
    assert.ok(
      LOCAL_CONTRACT_EVENT_OPERATION_TIMEOUT_MS + LOCAL_CONTRACT_EVENT_CLEANUP_BUDGET_MS <
        LOCAL_CONTRACT_EVENT_MOCHA_TIMEOUT_MS,
      "the integration must enter cleanup before Mocha can terminate the test"
    );
  });

  it("runs teardown when the internal operation deadline expires", async () => {
    let cleanupCalls = 0;

    await assert.rejects(
      runAbortableOperationWithCleanup({
        timeoutMs: 5,
        run: async (signal) => {
          await new Promise<void>((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
        },
        cleanup: async () => {
          cleanupCalls += 1;
        },
      }),
      /operation exceeded its 5ms deadline/
    );
    assert.equal(cleanupCalls, 1);
  });

  it("accepts a process that logged the awaited line and exited before the next check", async () => {
    // Envio on a fast runner prints "Hasura configuration completed", indexes the short range and
    // exits with success inside one pause; the earlier exit-first order called that a failure.
    const exited = { exitCode: 0 };
    assert.equal(
      await waitFor(
        async () => true,
        1_000,
        () => "did not finish",
        exited
      ),
      true
    );
    await assert.rejects(
      waitFor(
        async () => undefined,
        1_000,
        () => "Envio did not finish",
        exited
      ),
      /Envio did not finish/
    );
  });

  it("lets the test use an isolated Docker network without changing normal dev defaults", async () => {
    const compose = await readFile(
      new URL("../docker-compose.indexer.yaml", import.meta.url),
      "utf8"
    );
    assert.match(compose, /name: \$\{INDEXER_NETWORK_NAME:-green_goods_indexer_network\}/);
  });
});

// TEST-QUALITY: allow-ci-skip - needs a local Envio stack, so only the contract-events scope turns it on
const describeIntegration =
  process.env.GG_RUN_LOCAL_CONTRACT_EVENT_INTEGRATION === "1" ? describe : describe.skip;

describeIntegration("real Commitment Pooling and CreditRegistry logs through local Envio", () => {
  it("indexes the mined pooling and Credit pause projections", async function () {
    this.timeout(LOCAL_CONTRACT_EVENT_MOCHA_TIMEOUT_MS);
    await runLocalContractEventIntegration();
  });
});
