import { concat, getCreateAddress, Interface, JsonRpcProvider, keccak256, toQuantity } from "ethers";
import { assertIsolatedRpc, minedIsolatedReceipt, startIsolatedFork } from "./isolated-fork";
import { linkBytecode } from "./release-manifest";
import { type SourceUpgradeCompilerJobs, materializeCreateRuntime, RECEIVER_ROUTER } from "./source-upgrade-runtime";
import type { GoLiveDeployment, VoucherGoLiveManifest, VoucherGoLivePlan } from "./voucher-golive-packet";
import { type VoucherArtifact, VOUCHER_CONTRACTS } from "./voucher-release";

const ENDPOINT_CONTRACTS = ["VoucherEscrowLib", "GnosisVoucherEscrow", "GnosisVoucherAdapter"] as const;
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

export async function assertUnusedEndpointCreate(provider: JsonRpcProvider, tx: EndpointCreate) {
  assertEndpointAddress(tx.from, tx);
  for (const tag of ["latest", "pending"]) {
    const nonce = Number(await provider.send("eth_getTransactionCount", [tx.from, tag]));
    if (nonce !== tx.nonce) throw new Error(`Gnosis ${tag} nonce is ${nonce}, expected ${tx.nonce}`);
  }
  if ((await provider.getCode(tx.address)) !== "0x") throw new Error(`CREATE address already used: ${tx.address}`);
}

export async function verifyEndpointCreate(provider: JsonRpcProvider, tx: EndpointCreate, hash: string) {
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
