import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { concat, getCreateAddress, Interface, JsonRpcProvider, keccak256, toQuantity } from "ethers";
import { assertIsolatedRpc, minedIsolatedReceipt, startIsolatedFork } from "./isolated-fork";
import { linkBytecode } from "./release-manifest";
import { type SourceUpgradeCompilerJobs, materializeCreateRuntime, RECEIVER_ROUTER } from "./source-upgrade-runtime";
import type { GoLiveDeployment, VoucherGoLiveManifest, VoucherGoLivePlan } from "./voucher-golive-packet";
import { type VoucherArtifact, VOUCHER_CONTRACTS } from "./voucher-release";

const ENDPOINT_CONTRACTS = ["VoucherEscrowLib", "GnosisVoucherEscrow", "GnosisVoucherAdapter"] as const;
export const ENDPOINT_TRANSACTION_HASH = /^0x[0-9a-f]{64}$/;
export const GO_LIVE_ENDPOINT_SOURCES = ENDPOINT_CONTRACTS.map(
  (name) => VOUCHER_CONTRACTS.find((contract) => contract.name === name)!,
);
const UUPS_SELF =
  "node_modules/@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol:UUPSUpgradeable.__self";
const ENDPOINT_STORAGE = "src/modules/VoucherEndpoint.sol:VoucherEndpoint.";

export function reviewedEndpointDeployments(plan: VoucherGoLivePlan) {
  const boundary = plan.boundaries[1];
  if (plan.chainId !== 100 || boundary?.id !== "endpoint-implementations" || boundary.deployments.length !== 3)
    throw new Error("Expected the three Gnosis endpoint deployments");
  for (const [index, deployment] of boundary.deployments.entries()) {
    if (deployment.contract !== ENDPOINT_CONTRACTS[index] || deployment.nonce !== 37 + index)
      throw new Error("Endpoint CREATE order or nonce changed");
    assertEndpointAddress(boundary.from, deployment);
  }
  return boundary;
}

function assertEndpointAddress(from: string, deployment: GoLiveDeployment) {
  const address = getCreateAddress({ from, nonce: deployment.nonce });
  if (address !== deployment.address) throw new Error(`Predicted address differs for ${deployment.contract}`);
}

export function prepareEndpointCreates(
  plan: VoucherGoLivePlan,
  upgrade: VoucherGoLiveManifest["endpointUpgrade"],
  artifacts: Record<string, VoucherArtifact>,
  jobs: SourceUpgradeCompilerJobs,
) {
  const { from, deployments } = reviewedEndpointDeployments(plan);
  return deployments.map((deployment) => {
    const { contract, address, constructorArgs, libraries } = deployment;
    const source = GO_LIVE_ENDPOINT_SOURCES.find(({ name }) => name === contract)!.source;
    const key = `${source}:${contract}`;
    const artifact = artifacts[key];
    const isLibrary = contract === "VoucherEscrowLib";
    // The escrow library itself also calls the packet's existing transfers library.
    const plannedLinks = isLibrary
      ? { ...libraries, VoucherRedemptionTransfers: upgrade.libraries.VoucherRedemptionTransfers.address }
      : libraries;
    const linkedAddresses = Object.fromEntries(
      Object.entries(plannedLinks).map(([name, address]) => [
        `${VOUCHER_CONTRACTS.find((item) => item.name === name)!.source}:${name}`,
        address,
      ]),
    );
    const links = new Set(
      [artifact.bytecode, artifact.deployedBytecode].flatMap(({ linkReferences }) =>
        Object.entries(linkReferences ?? {}).flatMap(([source, names]) =>
          Object.keys(names).map((name) => `${source}:${name}`),
        ),
      ),
    );
    if (links.size !== Object.keys(linkedAddresses).length || Array.from(links).some((link) => !linkedAddresses[link]))
      throw new Error(`Production library references differ for ${contract}`);
    const data = concat([
      linkBytecode(artifact.bytecode.object, artifact.bytecode.linkReferences, linkedAddresses),
      new Interface(isLibrary ? [] : artifact.abi).encodeDeploy(constructorArgs),
    ]);
    const runtimeTemplate = linkBytecode(
      artifact.deployedBytecode.object,
      artifact.deployedBytecode.linkReferences,
      linkedAddresses,
    );
    const immutables: Record<string, string> = isLibrary
      ? Object.keys(artifact.deployedBytecode.immutableReferences ?? {}).length
        ? { library_deploy_address: address }
        : {}
      : {
          [UUPS_SELF]: address,
          [RECEIVER_ROUTER]: constructorArgs[0],
          [`${ENDPOINT_STORAGE}CCIP_ROUTER`]: constructorArgs[0],
          [`${ENDPOINT_STORAGE}LOCAL_CHAIN_ID`]: String(plan.chainId),
        };
    const runtime = materializeCreateRuntime(key, runtimeTemplate, artifact, jobs[key], immutables);
    return { ...deployment, from, data, creationCodeHash: keccak256(data), runtimeHash: keccak256(runtime) };
  });
}

export type EndpointCreate = ReturnType<typeof prepareEndpointCreates>[number];

export async function assertEndpointDependencies(
  provider: JsonRpcProvider,
  { router, libraries }: VoucherGoLiveManifest["endpointUpgrade"],
) {
  const transfers = libraries.VoucherRedemptionTransfers;
  if (keccak256(await provider.getCode(transfers.address)) !== transfers.runtimeCodeHash)
    throw new Error("Live VoucherRedemptionTransfers runtime differs from the go-live packet");
  if ((await provider.getCode(router)) === "0x") throw new Error("Gnosis CCIP router has no code");
}

type EndpointPreflightClient = Pick<JsonRpcProvider, "send" | "getCode" | "estimateGas">;

export async function assertUnusedEndpointCreate(
  provider: Pick<EndpointPreflightClient, "send" | "getCode">,
  tx: EndpointCreate,
) {
  assertEndpointAddress(tx.from, tx);
  for (const tag of ["latest", "pending"]) {
    const nonce = Number(await provider.send("eth_getTransactionCount", [tx.from, tag]));
    if (nonce !== tx.nonce) throw new Error(`Gnosis ${tag} nonce is ${nonce}, expected ${tx.nonce}`);
  }
  if ((await provider.getCode(tx.address)) !== "0x") throw new Error(`CREATE address already used: ${tx.address}`);
}

export async function submitEndpointCreate(
  provider: EndpointPreflightClient,
  tx: EndpointCreate,
  limit: bigint,
  signal: AbortSignal,
  submit: () => string,
) {
  await assertUnusedEndpointCreate(provider, tx);
  signal.throwIfAborted();
  const gas = await provider.estimateGas({ from: tx.from, data: tx.data, value: 0n, nonce: tx.nonce });
  // Keep the final cancellation check and submission in the same event loop turn.
  signal.throwIfAborted();
  if (gas > limit) throw new Error(`Live gas exceeds rehearsal for ${tx.contract}`);
  return submit();
}

type EndpointReceiptClient = Pick<JsonRpcProvider, "getTransactionReceipt" | "getTransaction" | "getBlock" | "getCode">;

export async function verifyEndpointCreate(provider: EndpointReceiptClient, tx: EndpointCreate, hash: string) {
  const receipt = await provider.getTransactionReceipt(hash);
  const sent = await provider.getTransaction(hash);
  if (
    !receipt ||
    !sent ||
    receipt.status !== 1 ||
    receipt.contractAddress !== tx.address ||
    sent.to !== null ||
    sent.from !== tx.from ||
    sent.nonce !== tx.nonce ||
    sent.chainId !== 100n ||
    sent.value !== 0n ||
    sent.data !== tx.data ||
    sent.blockHash !== receipt.blockHash
  )
    throw new Error(`Receipt does not prove the exact CREATE for ${tx.contract}`);
  const block = await provider.getBlock(receipt.blockNumber);
  if (block?.hash !== receipt.blockHash || !block.transactions.includes(hash))
    throw new Error(`Noncanonical receipt for ${tx.contract}`);
  const runtimeHash = keccak256(await provider.getCode(tx.address));
  if (runtimeHash !== tx.runtimeHash) throw new Error(`Production runtime mismatch for ${tx.contract}`);
  return {
    contract: tx.contract,
    nonce: tx.nonce,
    address: tx.address,
    creationCodeHash: tx.creationCodeHash,
    transactionHash: hash,
    blockNumber: receipt.blockNumber,
    blockHash: receipt.blockHash,
    runtimeHash,
    gasUsed: String(receipt.gasUsed),
    actualCostWei: String(receipt.fee),
  };
}

type EndpointReceipt = Awaited<ReturnType<typeof verifyEndpointCreate>>;
type EndpointRelease = {
  releaseId: string;
  sourceCommit: string;
  planHash: string;
  manifestHash: string;
  deployer: string;
};

export function endpointDeploymentRecord(release: EndpointRelease, contracts: EndpointReceipt[]) {
  return {
    schemaVersion: 1,
    evidence: "canonical-live",
    chainId: 100,
    ...release,
    buildProfile: "production",
    contracts,
  };
}

export type EndpointDeploymentRecord = ReturnType<typeof endpointDeploymentRecord>;

export async function verifyEndpointDeploymentRecord(
  provider: EndpointReceiptClient,
  release: EndpointRelease,
  transactions: EndpointCreate[],
  recorded: EndpointDeploymentRecord,
) {
  if (!Array.isArray(recorded.contracts) || recorded.contracts.length !== transactions.length)
    throw new Error("Endpoint deployment record must contain all planned CREATEs");
  const receipts = [];
  for (const [index, tx] of transactions.entries()) {
    const hash = recorded.contracts[index]?.transactionHash;
    if (typeof hash !== "string" || !ENDPOINT_TRANSACTION_HASH.test(hash))
      throw new Error(`Invalid recorded transaction hash for ${tx.contract}`);
    receipts.push(await verifyEndpointCreate(provider, tx, hash));
  }
  if (!isDeepStrictEqual(endpointDeploymentRecord(release, receipts), recorded))
    throw new Error("Canonical CREATEs differ from the committed endpoint deployment record");
  return receipts;
}

export async function simulateEndpointCreates(
  rpc: string,
  upgrade: VoucherGoLiveManifest["endpointUpgrade"],
  transactions: EndpointCreate[],
) {
  const fork = await startIsolatedFork(rpc, 100);
  let provider: JsonRpcProvider | undefined;
  try {
    assertIsolatedRpc(fork.rpc);
    provider = new JsonRpcProvider(fork.rpc, undefined, { cacheTimeout: -1, batchStallTime: 0 });
    await assertEndpointDependencies(provider, upgrade);
    await provider.send("anvil_impersonateAccount", [upgrade.deployer]);
    await provider.send("anvil_setBalance", [upgrade.deployer, toQuantity(100n * 10n ** 18n)]);
    const receipts = [];
    for (const tx of transactions) {
      await assertUnusedEndpointCreate(provider, tx);
      const gas = await provider.estimateGas({ from: tx.from, data: tx.data, value: 0n });
      const gasLimit = (gas * 130n + 99n) / 100n;
      const hash = await provider.send("eth_sendTransaction", [
        { from: tx.from, data: tx.data, value: "0x0", nonce: toQuantity(tx.nonce), gas: toQuantity(gasLimit) },
      ]);
      await minedIsolatedReceipt(provider, hash);
      receipts.push({ ...(await verifyEndpointCreate(provider, tx, hash)), gasLimit: String(gasLimit) });
    }
    return { forkBlock: fork.forkBlock, forkBlockHash: fork.forkBlockHash, receipts };
  } finally {
    provider?.destroy();
    await fork.stop();
  }
}

export async function readEndpointRehearsal(
  provider: JsonRpcProvider,
  file: string,
  planHash: string,
  transactions: EndpointCreate[],
) {
  const proof: Awaited<ReturnType<typeof simulateEndpointCreates>> & { planHash: string; evidence: string } =
    JSON.parse(readFileSync(file, "utf8"));
  if (
    proof.planHash !== planHash ||
    proof.evidence !== "isolated-fork" ||
    proof.receipts?.length !== transactions.length ||
    (await provider.getBlock(proof.forkBlock))?.hash !== proof.forkBlockHash
  )
    throw new Error("Run simulation at this exact committed revision before broadcasting");
  return transactions.map((tx, index) => {
    const row = proof.receipts[index];
    if (
      row.nonce !== tx.nonce ||
      row.address !== tx.address ||
      row.creationCodeHash !== tx.creationCodeHash ||
      row.runtimeHash !== tx.runtimeHash ||
      !/^[1-9][0-9]*$/.test(row.gasLimit)
    )
      throw new Error(`Rehearsal differs for ${tx.contract}`);
    return BigInt(row.gasLimit);
  });
}
