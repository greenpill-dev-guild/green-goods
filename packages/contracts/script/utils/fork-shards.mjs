#!/usr/bin/env bun

import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

const NO_MATCH_TEST = ".*[cC]elo.*|.*[uU]nlock.*";
const DEFAULT_THREADS = "1";
const DEFAULT_VERBOSITY = "-vvv";
const DEFAULT_FORK_RETRIES = "5";
const HATS_MODULE_REHEARSAL_INPUTS = [
  "HATS_MODULE_UPGRADE_FORK_BLOCK_NUMBER",
  "HATS_MODULE_UPGRADE_GARDEN_COUNT",
];
const HATS_MODULE_REHEARSAL_ADDRESS_INPUTS = [
  "HATS_MODULE_UPGRADE_EXPECTED_IMPLEMENTATION",
];
// Arbitrum state the CookieJarModule upgrade was rehearsed against: 17 DAI jars, all capped at 0.01.
const COOKIE_JAR_MODULE_REHEARSAL_BLOCK = "506680000";
// Arbitrum state the YieldResolver upgrade was rehearsed against: 34 jars, no split yet.
const YIELD_RESOLVER_REHEARSAL_BLOCK = "519945000";
const DEFAULTS = {
  ARBITRUM_RPC_URL: "https://arbitrum-one.public.blastapi.io",
  ARBITRUM_FORK_BLOCK_NUMBER: "466388412",
  SEPOLIA_RPC_URL: "https://sepolia.drpc.org",
  SEPOLIA_FORK_BLOCK_NUMBER: "10917257",
  ETHEREUM_RPC_URL: "https://ethereum.drpc.org",
  ETHEREUM_FORK_BLOCK_NUMBER: "25170563",
  // Celo's public node. The settlement-lane shard and the Celo release proofs fork it read-only.
  CELO_RPC_URL: "https://forno.celo.org",
  CELO_FORK_BLOCK_NUMBER: "74700818",
  // Gnosis' public node serves the voucher suites' pinned historical state.
  GNOSIS_RPC_URL: "https://rpc.gnosischain.com",
};
// Forge's default test gas limit, 1 << 30 in v1.7.1.
const VOUCHER_GAS_LIMIT = String(2 ** 30);
// Production-profile artifacts the Gnosis voucher journeys deploy through ERC1967 proxies.
const VOUCHER_PRODUCTION_TARGETS = [
  "lib/tokenbound/lib/openzeppelin-contracts/contracts/governance/TimelockController.sol",
  "lib/tokenbound/lib/openzeppelin-contracts/contracts/proxy/ERC1967/ERC1967Proxy.sol",
  "src/modules/CommitmentPooling.sol",
  "src/modules/GnosisVoucherAdapter.sol",
  "src/modules/GnosisVoucherEscrow.sol",
  "src/modules/Hats.sol",
  "src/modules/VoucherEntitlementModule.sol",
  "src/modules/VoucherRedemptionModule.sol",
  "src/registries/Action.sol",
  "src/registries/Commitment.sol",
];

export const SHARDS = {
  arbitrum: {
    chain: "ARBITRUM",
    description:
      "Arbitrum core, ENS, Gardens module, EAS, Hypercerts, Karma GAP, passkey recovery, and full-protocol fork coverage",
    glob:
      "test/fork/{ArbitrumActionRegistry,ArbitrumAssessmentReleaseSequence,ArbitrumCommitmentPooling,ArbitrumConvictionVoting,ArbitrumENS,ArbitrumGardenAccount,ArbitrumGardenAccountConfig,ArbitrumGardenAccountMembership,ArbitrumGardenAccountMetadata,ArbitrumGardenToken,ArbitrumGardensModule,ArbitrumGardensNegativePaths,ArbitrumGoodsToken,ArbitrumHats,ArbitrumHatsModuleUpgrade,ArbitrumHypercerts,ArbitrumKarmaGAP,ArbitrumLiveGardenSignalPoolRepair,ArbitrumMultiGardenIsolation,ArbitrumNegativePaths,ArbitrumPasskeyRecovery,ArbitrumRewardPayer,ArbitrumRewardSafe,ArbitrumRewardSafeBulkPay,ArbitrumRoleRevocation,e2e/ArbitrumFullProtocolE2E,eas/ArbitrumEASAttestationLifecycle}.t.sol",
    testEnv: {
      HATS_MODULE_UPGRADE_FORK_BLOCK_NUMBER: "488774048",
      HATS_MODULE_UPGRADE_GARDEN_COUNT: "18",
      HATS_MODULE_UPGRADE_EXPECTED_IMPLEMENTATION:
        "0xE5E5cbEDa7DC1139AF2e04Bd4a6784B42B4BeCD2",
    },
  },
  "pooling-arbitrum": {
    chain: "ARBITRUM",
    description:
      "Commitment Pooling and ordered Assessment release rehearsals against live Arbitrum Hats, EAS, and WorkApprovalResolver",
    glob: "test/fork/{ArbitrumCommitmentPooling,ArbitrumAssessmentReleaseSequence}.t.sol",
  },
  "settlement-lane": {
    chain: "ARBITRUM",
    description:
      "Arbitrum <-> Celo settlement lane, Garden Safe ownership spike, and a fork-local Cookie Jar credit round trip",
    glob:
      "test/fork/{CrossChainSettlementLane,TASContributorSettlement,CrossChainGardenSafeOwner,CreditTreasuryRoundTrip}.t.sol",
  },
  "hats-module-upgrade-arbitrum": {
    chain: "ARBITRUM",
    description: "Reviewed current-state Arbitrum rehearsal of the live HatsModule UUPS upgrade",
    glob: "test/fork/ArbitrumHatsModuleUpgrade.t.sol",
    requiredPositiveIntegerEnv: HATS_MODULE_REHEARSAL_INPUTS,
    requiredAddressEnv: HATS_MODULE_REHEARSAL_ADDRESS_INPUTS,
  },
  "conviction-sync-activation-arbitrum": {
    chain: "ARBITRUM",
    description:
      "PRD-1377 conviction sync proof against the live upgraded HatsModule; authorizes any still-unauthorized pool on the fork",
    glob: "test/fork/ArbitrumConvictionSyncActivation.t.sol",
    requiredPositiveIntegerEnv: HATS_MODULE_REHEARSAL_INPUTS,
    requiredAddressEnv: HATS_MODULE_REHEARSAL_ADDRESS_INPUTS,
  },
  "cookie-jar-module-upgrade-arbitrum": {
    chain: "ARBITRUM",
    description:
      "Current-state Arbitrum rehearsal of the live CookieJarModule UUPS upgrade and its per-asset claim limits",
    glob: "test/fork/ArbitrumCookieJarModuleUpgrade.t.sol",
    testEnv: { COOKIE_JAR_MODULE_UPGRADE_FORK_BLOCK_NUMBER: COOKIE_JAR_MODULE_REHEARSAL_BLOCK },
  },
  "yield-resolver-upgrade-arbitrum": {
    chain: "ARBITRUM",
    description:
      "Current-state Arbitrum rehearsal of the live YieldResolver UUPS upgrade and its Cookie Jar deposits",
    glob: "test/fork/ArbitrumYieldResolverUpgrade.t.sol",
    testEnv: { YIELD_RESOLVER_UPGRADE_FORK_BLOCK_NUMBER: YIELD_RESOLVER_REHEARSAL_BLOCK },
  },
  "hats-module-upgrade-sepolia": {
    chain: "SEPOLIA",
    description: "Reviewed current-state Sepolia rehearsal of the live HatsModule UUPS upgrade",
    glob: "test/fork/SepoliaHatsModuleUpgrade.t.sol",
    requiredPositiveIntegerEnv: HATS_MODULE_REHEARSAL_INPUTS,
    requiredAddressEnv: HATS_MODULE_REHEARSAL_ADDRESS_INPUTS,
  },
  sepolia: {
    chain: "SEPOLIA",
    description: "Sepolia protocol, EAS, ENS, Karma GAP, CookieJar, and full-protocol fork coverage",
    glob:
      "test/fork/{SepoliaActionRegistry,SepoliaConvictionVoting,SepoliaCookieJar,SepoliaENS,SepoliaGardenAccount,SepoliaGardenAccountConfig,SepoliaGardenAccountMembership,SepoliaGardenAccountMetadata,SepoliaGardenToken,SepoliaGardensModule,SepoliaGoodsToken,SepoliaHats,SepoliaHatsModuleUpgrade,SepoliaKarmaGAP,SepoliaNegativePaths,e2e/FullProtocolE2E,e2e/SepoliaExtendedE2E,eas/EASAttestationLifecycle}.t.sol",
    testEnv: {
      HATS_MODULE_UPGRADE_FORK_BLOCK_NUMBER: "11370209",
      HATS_MODULE_UPGRADE_GARDEN_COUNT: "4",
      HATS_MODULE_UPGRADE_EXPECTED_IMPLEMENTATION:
        "0xC69FDc14f8b7B1C9133f398D33590c40D5A9cdA7",
    },
  },
  ethereum: {
    chain: "ETHEREUM",
    description: "Ethereum mainnet ENS receiver, NameWrapper, and cross-chain ENS fork coverage",
    glob: "test/fork/{CrossChainENS,EthereumENSNameWrapper,EthereumENSReceiver}.t.sol",
  },
  gardens: {
    chain: "ARBITRUM",
    description: "Mixed-chain Gardens V2 community governance and deployment registry fork coverage",
    glob: "test/fork/{DeploymentRegistryFork,gardens/GardensCommunityGovernance,gardens/GardensV2Community}.t.sol",
  },
  octant: {
    chain: "ARBITRUM",
    description: "Arbitrum Octant, Aave strategy, vault, yield splitter, CookieJar, and GreenWill readiness coverage",
    glob:
      "test/fork/{ArbitrumAaveStrategy,ArbitrumCookieJar,ArbitrumCookieJarModuleUpgrade,ArbitrumGreenWillSupport,ArbitrumOctantVault,ArbitrumVaultYieldE2E,ArbitrumYieldResolverUpgrade,ArbitrumYieldSplitterCore,e2e/ArbitrumExtendedE2E}.t.sol",
    testEnv: {
      COOKIE_JAR_MODULE_UPGRADE_FORK_BLOCK_NUMBER: COOKIE_JAR_MODULE_REHEARSAL_BLOCK,
      YIELD_RESOLVER_UPGRADE_FORK_BLOCK_NUMBER: YIELD_RESOLVER_REHEARSAL_BLOCK,
    },
    extraRuns: [
      {
        profile: "e2e",
        glob: "test/fork/e2e/ArbitrumExtendedE2E.t.sol",
        matchTest:
          "testForkArbitrum_e2e_(octantVaultCreatedOnGardenMint|fullYieldPipelineWithRealAaveAndSplit|hypercertPoolReadiness_requiresYieldReadablePool)",
        description: "Octant readiness smoke under the e2e profile",
      },
    ],
  },
  "garden-account-release": {
    description: "Pinned Celo garden-account release proof with regenerated reviewed planner fixture",
    glob: "test/fork/CeloGardenAccountRelease.t.sol",
    runner: "run-garden-account-release.ts",
  },
  "garden-roles": {
    description:
      "Pinned Celo Roles permission and personal service deposit proofs with reviewed Safe bindings and isolated transactions",
    glob: "test/fork/{CeloGardenRolesPermission,CeloPersonalServiceDeposit}.t.sol",
    runner: "run-garden-roles-proof.ts",
  },
  "gnosis-vouchers": {
    description:
      "Gnosis voucher journeys and dual-chain steward Safes against published CLC, Hats, HSG and Safe bytecode",
    // Each suite selects its own fork; no older process-wide block overrides the current source hook proof.
    glob: "test/fork/{ArbitrumStewardSafe,GnosisStewardSafe,GnosisVoucherEscrowUpgrade,GnosisVoucherGoLivePacket,GnosisVoucherPilot,GnosisVoucherPurchase,GnosisVoucherRedemption,GnosisVoucherReserve}.t.sol",
    productionTargets: VOUCHER_PRODUCTION_TARGETS,
    extraRuns: [{
      profile: "production",
      glob: "test/fork/ArbitrumStewardSafe.t.sol",
      matchTest: "testArbitrumStewardSafe_",
      isolate: true,
      description: "Production native Safe role hooks and CCIP dispatch under the cold callback gas limit",
    }],
    // The journey and member-project setUps load about twenty production artifacts through
    // cheatcodes in one call frame. Memory expansion takes them past the fork profile's 120M
    // harness ceiling (MemoryOOG), so this shard runs at Forge's default ceiling, the one these
    // suites were proven under. The ceiling bounds the test harness, not production gas.
    testEnv: { FOUNDRY_GAS_LIMIT: VOUCHER_GAS_LIMIT },
  },
};

export const SHARD_ORDER = ["arbitrum", "settlement-lane", "sepolia", "ethereum", "gardens", "octant", "garden-account-release", "garden-roles", "gnosis-vouchers"];

// Fork files deliberately outside every CI shard. Each needs a reason; anything else must join one.
export const MANUAL_FORK_FILES = {
  "test/fork/CrossChainENSRegistrar.t.sol": "Current-state cutover rehearsal of the ENS registrar against the live Arbitrum sender and the live Ethereum receiver. It rebuilds the name manifest from the sender's whole event history, which needs archive RPCs on both chains that answer one wide log query, and its own recent block pins (ENS_REGISTRAR_ARBITRUM_FORK_BLOCK_NUMBER, ENS_REGISTRAR_ETHEREUM_FORK_BLOCK_NUMBER); run explicitly before any cutover packet is approved. It skips without both RPCs.",
  "test/fork/ArbitrumAuditHardening.t.sol": "Audit-hardening release proof requires the pinned Arbitrum block and private exact predecessor, candidate Safe packet and garden inventory files; run explicitly before packet approval, including the cold six-proposal role-revocation case.",
  "test/fork/CeloHats.t.sol": "Legacy unpinned probe of Celo Hats tree 31; it reads the latest block and skips without CELO_RPC_URL.",
  "test/fork/ArbitrumConvictionSyncActivation.t.sol": "PRD-1377 conviction sync proof against current Arbitrum state; it needs a fresh reviewed block, the live garden count and the live upgraded Hats implementation, so run the conviction-sync-activation-arbitrum shard by hand before signing a garden's pool authorizations and after the Hats upgrade.",
  "test/fork/ArbitrumHatsProtocolDelegation.t.sol": "PRD-615 release proof requires a reviewed current-state block and private exact Safe packet/prerequisite files; run explicitly before packet approval, with the seven-call rehearsal recorded in private release evidence.",
};

function loadEnv() {
  loadDotenv({ path: path.resolve(process.cwd(), "../../.env"), override: false, quiet: true });
}

function forgeEnv(profile = "fork", overrides = {}) {
  const env = { ...process.env, FOUNDRY_PROFILE: profile };
  const alchemyKey = env.ALCHEMY_API_KEY || env.ALCHEMY_KEY || env.VITE_ALCHEMY_API_KEY;

  if (alchemyKey) {
    env.ARBITRUM_RPC_URL ||= `https://arb-mainnet.g.alchemy.com/v2/${alchemyKey}`;
  }

  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (!env[key]) env[key] = value;
  }

  env.ARBITRUM_FORK_RPC_URL ||= env.ARBITRUM_RPC_URL;
  env.SEPOLIA_FORK_RPC_URL ||= env.SEPOLIA_RPC_URL;
  env.ETHEREUM_FORK_RPC_URL ||= env.ETHEREUM_RPC_URL;
  env.MAINNET_RPC_URL ||= env.ETHEREUM_RPC_URL;

  return { ...env, ...overrides };
}

function runForge(args, { profile = "fork", capture = false, envOverrides = {} } = {}) {
  const result = spawnSync("forge", args, {
    env: forgeEnv(profile, envOverrides),
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  });

  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  return result.stdout ?? "";
}

function commonArgs() {
  const verbosity = process.env.FORK_TEST_VERBOSITY || DEFAULT_VERBOSITY;
  const args = [
    "--no-match-test",
    NO_MATCH_TEST,
    "--threads",
    process.env.FORK_TEST_THREADS || DEFAULT_THREADS,
    "--suppress-successful-traces",
  ];
  if (verbosity) args.push(verbosity);
  return args;
}

function forkArgsForChain(chain, profile = "fork") {
  if (!chain) return [];

  const env = forgeEnv(profile);
  const rpc = env[`${chain}_FORK_RPC_URL`] || env[`${chain}_RPC_URL`];
  if (!rpc) return [];

  const blockNumber = env[`${chain}_FORK_BLOCK_NUMBER`] || env[`${chain}_BLOCK_NUMBER`];
  const args = ["--fork-url", rpc];
  if (blockNumber) args.push("--fork-block-number", blockNumber);
  // Forge accepts the retry flags only beside --fork-url, so they belong to the process fork. A
  // shard without one (gnosis-vouchers) opens its pinned forks in Solidity, and those forks keep
  // Forge's default retry policy (8 retries from an 800 ms backoff in v1.7.1).
  const forkRetries = process.env.FORK_TEST_RETRIES || DEFAULT_FORK_RETRIES;
  if (forkRetries !== "0") {
    args.push("--fork-retries", forkRetries);
    const forkRetryBackoff = process.env.FORK_TEST_RETRY_BACKOFF;
    if (forkRetryBackoff) args.push("--fork-retry-backoff", forkRetryBackoff);
  }
  return args;
}

function runShard(name) {
  const shard = SHARDS[name];
  if (!shard) {
    console.error(`Unknown fork shard: ${name}`);
    usage(1);
  }

  const missingOrInvalidInputs = (shard.requiredPositiveIntegerEnv || []).filter((key) => {
    const value = process.env[key]?.trim();
    return !value || !/^\d+$/.test(value) || BigInt(value) === 0n;
  });
  if (missingOrInvalidInputs.length > 0) {
    console.error(
      `[fork-shard] ${name}: set fresh reviewed positive integers for ${missingOrInvalidInputs.join(", ")}`,
    );
    process.exit(1);
  }
  const missingOrInvalidAddresses = (shard.requiredAddressEnv || []).filter((key) => {
    const value = process.env[key]?.trim();
    return !value || !/^0x[0-9a-fA-F]{40}$/.test(value);
  });
  if (missingOrInvalidAddresses.length > 0) {
    console.error(
      `[fork-shard] ${name}: set fresh reviewed addresses for ${missingOrInvalidAddresses.join(", ")}`,
    );
    process.exit(1);
  }

  console.log(`[fork-shard] ${name}: ${shard.description}`);
  console.log(`[fork-shard] match-path: ${shard.glob}`);
  if (shard.runner) {
    // These suites require planner artifacts and execution isolation. Running their glob through
    // generic Forge arguments would bypass those prerequisites.
    const result = spawnSync("bun", [`script/utils/${shard.runner}`], { env: forgeEnv(), stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
    return;
  }
  if (shard.productionTargets) {
    console.log(`[fork-shard] ${name}: building production-profile artifacts the suites deploy`);
    const build = spawnSync("bun", ["script/utils/build-target.ts", ...shard.productionTargets], {
      env: { ...forgeEnv(), FOUNDRY_PROFILE: "production" },
      stdio: "inherit",
    });
    if (build.error) throw build.error;
    if (build.status !== 0) process.exit(build.status ?? 1);
  }
  const [mainRun, ...extraRuns] = shardForgeRuns(name);
  if (mainRun.args.includes("--fork-url")) {
    console.log(`[fork-shard] ${name}: using pinned ${shard.chain.toLowerCase()} process fork`);
  }
  runForge(mainRun.args, mainRun.options);

  for (const extraRun of extraRuns) {
    console.log(`[fork-shard] ${name}: ${extraRun.description}`);
    runForge(extraRun.args, extraRun.options);
  }
}

/** The `forge test` runs a generic shard makes. Runner shards assemble their own commands. */
export function shardForgeRuns(name) {
  const shard = SHARDS[name];
  if (shard.runner) return [];
  const mainRun = {
    args: ["test", "--match-path", shard.glob, ...forkArgsForChain(shard.chain), ...commonArgs()],
    options: { envOverrides: shard.testEnv },
  };
  const extraRuns = (shard.extraRuns || []).map((extraRun) => ({
    description: extraRun.description,
    args: [
      "test",
      "--match-path",
      extraRun.glob,
      "--match-test",
      extraRun.matchTest,
      ...(extraRun.isolate ? ["--isolate"] : []),
      ...forkArgsForChain(extraRun.chain || shard.chain, extraRun.profile || "fork"),
      ...commonArgs(),
    ],
    options: { profile: extraRun.profile },
  }));
  return [mainRun, ...extraRuns];
}

function listShard(name) {
  const shard = SHARDS[name];
  if (!shard) {
    console.error(`Unknown fork shard: ${name}`);
    usage(1);
  }
  console.log(`[fork-shards] listing ${name}`);
  return listTests(shard.glob);
}

function listTests(glob) {
  const stdout = runForge(
    ["test", "--list", "--json", "--match-path", glob, "--no-match-test", NO_MATCH_TEST],
    { capture: true },
  );
  return JSON.parse(stdout.trim() || "{}");
}

function flattenTests(listing) {
  const ids = [];
  for (const [file, contracts] of Object.entries(listing)) {
    for (const [contractName, tests] of Object.entries(contracts)) {
      for (const testName of tests) {
        ids.push(`${file}::${contractName}::${testName}`);
      }
    }
  }
  return ids.sort();
}

function checkCoverage() {
  console.log("[fork-shards] listing baseline");
  const baseline = flattenTests(listTests("test/fork/**"));
  const baselineSet = new Set(baseline);
  const seen = new Map();
  const counts = [];

  for (const shardName of SHARD_ORDER) {
    const shardTests = flattenTests(listShard(shardName));
    counts.push(`${shardName}=${shardTests.length}`);
    for (const id of shardTests) {
      const owners = seen.get(id) || [];
      owners.push(shardName);
      seen.set(id, owners);
    }
  }

  const union = new Set(seen.keys());
  const missing = baseline.filter((id) => !union.has(id));
  const extra = [...union].filter((id) => !baselineSet.has(id)).sort();
  const duplicates = [...seen.entries()].filter(([, owners]) => owners.length > 1);

  console.log(`[fork-shards] baseline=${baseline.length} ${counts.join(" ")} union=${union.size}`);

  if (missing.length || extra.length || duplicates.length) {
    if (missing.length) {
      console.error(`[fork-shards] missing tests (${missing.length}):`);
      for (const id of missing) console.error(`  - ${id}`);
    }
    if (extra.length) {
      console.error(`[fork-shards] extra tests (${extra.length}):`);
      for (const id of extra) console.error(`  - ${id}`);
    }
    if (duplicates.length) {
      console.error(`[fork-shards] duplicate tests (${duplicates.length}):`);
      for (const [id, owners] of duplicates) console.error(`  - ${id} (${owners.join(", ")})`);
    }
    process.exit(1);
  }

  console.log("[fork-shards] shard coverage matches the former fork protocol suite");
}

function printManifest() {
  for (const name of SHARD_ORDER) {
    console.log(`${name}: ${SHARDS[name].glob}`);
  }
}

function usage(exitCode = 0) {
  console.log("Usage: bun script/utils/fork-shards.mjs <run|check|manifest> [shard|all]");
  console.log(`Shards: ${Object.keys(SHARDS).join(", ")}`);
  process.exit(exitCode);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
const command = process.argv[2];
const target = process.argv[3] || "all";
if (process.argv.length > 4 || (command !== "run" && process.argv[3])) usage(1);
if (command === "run" && target !== "all" && !SHARDS[target]) usage(1);
if (command === "run" || command === "check") loadEnv();
if (command === "run") {
  const shardNames = target === "all" ? SHARD_ORDER : [target];
  for (const name of shardNames) runShard(name);
} else if (command === "check") {
  checkCoverage();
} else if (command === "manifest") {
  printManifest();
} else {
  usage(!command || command === "--help" ? 0 : 1);
}
}
