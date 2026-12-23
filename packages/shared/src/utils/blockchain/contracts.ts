/**
 * Contracts Utilities
 *
 * Provides contract addresses, ABIs, and client creation utilities.
 * Re-exports from config and imports ABIs from @green-goods/contracts.
 */

import { type Abi, type Address, createPublicClient, getAddress, http } from "viem";
import { getChain as getChainFromConfig } from "../../config/chains";
import type {
  MarketplaceContractAddresses,
  MarketplaceReadinessAvailable,
  MarketplaceReadinessField,
  MarketplaceReadinessState,
  NetworkContracts,
} from "../../types/contracts";
import { getNetworkName, getRpcUrl } from "./chain-registry";

// Re-export chain utilities from config
export { getChain } from "../../config/chains";
// Whether an address is a Green Goods garden; its role and name views are trusted only after.
export { isGreenGoodsGardenAccount } from "./garden-account-proof";

import ActionRegistryABIJson from "@green-goods/contracts/abis/ActionRegistry.json";
import GardenAccountABIJson from "@green-goods/contracts/abis/GardenAccount.json";
import GardenTokenABIJson from "@green-goods/contracts/abis/GardenToken.json";
import GreenGoodsENSABIJson from "@green-goods/contracts/abis/GreenGoodsENS.json";
import ICommitmentPoolingModuleABIJson from "@green-goods/contracts/abis/ICommitmentPoolingModule.json";
import ICommitmentRegistryABIJson from "@green-goods/contracts/abis/ICommitmentRegistry.json";
import EASABIJson from "@green-goods/contracts/abis/MockEAS.json";
// Import deployment configurations
import deployment42161 from "@green-goods/contracts/deployments/42161-latest.json";
import rewardSafes42161 from "@green-goods/contracts/deployments/42161-reward-safes.json";
import deployment42220 from "@green-goods/contracts/deployments/42220-latest.json";
import deployment11155111 from "@green-goods/contracts/deployments/11155111-latest.json";
import networksConfig from "@green-goods/contracts/deployments/networks.json";

// Export the ABIs for viem compatibility. Every ABI declared here rides with the contract
// addresses in the chunk the installed app starts with, so an ABI only some screens use is a
// module of its own in `./contract-abis`, imported from there: GreenWill, Hats, the core module's
// service offers and the settlement module.
export const GardenTokenABI = GardenTokenABIJson as Abi;
export const GardenAccountABI = GardenAccountABIJson as Abi;
export const ActionRegistryABI = ActionRegistryABIJson as Abi;
export const EASABI = EASABIJson as Abi;
export const GreenGoodsENSABI = GreenGoodsENSABIJson as Abi;
export const CommitmentPoolingModuleABI = ICommitmentPoolingModuleABIJson as Abi;
export const CommitmentRegistryABI = ICommitmentRegistryABIJson as Abi;

// Re-export ERC20_ALLOWANCE_ABI from abis barrel for backward compatibility
export { ERC20_ALLOWANCE_ABI } from "./abis/erc20";

type DeploymentJsonValue =
  | string
  | number
  | boolean
  | null
  | DeploymentJsonValue[]
  | { [key: string]: DeploymentJsonValue };

/** Shape of deployment JSON files ({chainId}-latest.json) */
interface DeploymentConfig {
  [key: string]: DeploymentJsonValue | undefined;
}

/** Shape of networks.json — each network has contracts, rpc config, etc. */
interface NetworksConfig {
  networks: Record<string, { contracts?: Record<string, string>; [k: string]: unknown }>;
}

function getNetworkConfigFromNetworksJson(chainId: number) {
  const networksData = networksConfig as NetworksConfig;
  const networkName = getNetworkName(chainId);
  return networksData.networks[networkName] || networksData.networks.sepolia;
}

const DEPLOYMENT_CONFIGS: Record<string, DeploymentConfig> = {
  "42161": deployment42161 as DeploymentConfig,
  "42220": deployment42220 as DeploymentConfig,
  "11155111": deployment11155111 as DeploymentConfig,
};

import { isValidAddressFormat, isZeroAddress, ZERO_ADDRESS } from "./address";

export const MARKETPLACE_READINESS_REQUIRED_FIELDS = [
  "marketplaceAdapter",
  "hypercertsModule",
  "hypercertExchange",
  "hypercertMinter",
  "transferManager",
  "strategyHypercertFractionOffer",
] as const satisfies readonly MarketplaceReadinessField[];

function asAddress(value: unknown): Address {
  return typeof value === "string" ? (value as Address) : ZERO_ADDRESS;
}

function getDeploymentConfig(chainId: number | string): DeploymentConfig {
  const chain = String(chainId);
  return DEPLOYMENT_CONFIGS[chain] ?? {};
}

export function getNetworkContracts(chainId: number): NetworkContracts {
  const deployment = getDeploymentConfig(chainId);
  const networkConfig = getNetworkConfigFromNetworksJson(chainId);

  return {
    gardenToken: asAddress(deployment.gardenToken),
    actionRegistry: asAddress(deployment.actionRegistry),
    workResolver: asAddress(deployment.workResolver),
    workApprovalResolver: asAddress(deployment.workApprovalResolver),
    deploymentRegistry: asAddress(deployment.deploymentRegistry),
    octantModule: asAddress(deployment.octantModule),
    hatsModule: asAddress(deployment.hatsModule),
    karmaGAPModule: asAddress(deployment.karmaGAPModule),
    eas: asAddress(networkConfig.contracts?.eas),
    easSchemaRegistry: asAddress(networkConfig.contracts?.easSchemaRegistry),
    communityToken: asAddress(networkConfig.contracts?.communityToken),
    erc4337EntryPoint: asAddress(networkConfig.contracts?.erc4337EntryPoint),
    multicallForwarder: asAddress(networkConfig.contracts?.multicallForwarder),
    cookieJarFactory: asAddress(deployment.cookieJarFactory),
    cookieJarModule: asAddress(deployment.cookieJarModule),
    yieldSplitter: asAddress(deployment.yieldSplitter),
    gardensModule: asAddress(deployment.gardensModule),
    greenGoodsENS: asAddress(deployment.greenGoodsENS),
    // Hypercert marketplace integration
    hypercertExchange: asAddress(deployment.hypercertExchange),
    hypercertMinter: asAddress(deployment.hypercertMinter),
    transferManager: asAddress(deployment.transferManager),
    marketplaceAdapter: asAddress(deployment.marketplaceAdapter),
    hypercertsModule: asAddress(deployment.hypercertsModule),
    strategyHypercertFractionOffer: asAddress(deployment.strategyHypercertFractionOffer),
    // GreenWill
    greenWill: asAddress(deployment.greenWill),
    commitmentPoolingModule: asAddress(deployment.commitmentPoolingModule),
    commitmentRegistry: asAddress(deployment.commitmentRegistry),
    settlementModule: asAddress(deployment.settlementModule),
    celoSettlementExecutor: asAddress(deployment.celoSettlementExecutor),
    rewardPayer: asAddress(deployment.rewardPayer),
  };
}

/**
 * The reward payer on a chain and the block it was deployed at, from which its
 * receipts are read (PRD-1556); null until it is deployed and verified there.
 */
export function getRewardPayerDeployment(
  chainId: number
): { address: Address; deployBlock: bigint } | null {
  const deployment = getDeploymentConfig(chainId);
  const address = asAddress(deployment.rewardPayer);
  const block = deployment.rewardPayerDeployBlock;
  if (isZeroAddress(address) || typeof block !== "number" || !Number.isSafeInteger(block)) {
    return null;
  }
  return { address, deployBlock: BigInt(block) };
}

/**
 * A garden's reward Safe on a chain: the Safe that holds its USDC, the Hats Signer Gate that keeps
 * the Safe's signers to the garden's stewards, and the steward hat the gate counts.
 */
export interface GardenRewardSafe {
  safe: Address;
  gate: Address;
  signerHat: bigint;
}

/** Each chain's garden reward Safes, as `deployments/<chainId>-reward-safes.json` records them. */
const REWARD_SAFE_RECORDS: Readonly<Record<number, unknown>> = { 42161: rewardSafes42161 };

/** A chain's record read once: each garden's current Safe, and the Safes gardens no longer use. */
interface RewardSafeRecordRead {
  current: ReadonlyMap<string, GardenRewardSafe>;
  retired: ReadonlyMap<string, readonly GardenRewardSafe[]>;
}
const rewardSafesByChain = new Map<number, RewardSafeRecordRead>();

/**
 * The gardens a chain's record names, each with its current Safe and gate (`safes`), and the Safes
 * gardens used before (`retired`, in the same shape). An entry is left out when any address is
 * malformed, zero or not EIP-55 checksummed, when its signer hat isn't a positive whole number,
 * when two of its addresses are the same, or when any of its addresses appears in another entry
 * too: a record the app can't read exactly pays from nowhere. A retired entry names the same
 * garden as its current one, so only its Safe and gate count towards a repeat, and it counts only
 * beside that current entry, under the same steward hat.
 */
function rewardSafesOf(chainId: number): RewardSafeRecordRead {
  const cached = rewardSafesByChain.get(chainId);
  if (cached) return cached;
  const record = REWARD_SAFE_RECORDS[chainId] as
    | { schemaVersion?: unknown; chainId?: unknown; safes?: unknown; retired?: unknown }
    | undefined;
  const readable = record?.schemaVersion === 2 && record.chainId === chainId;
  const listOf = (value: unknown) => (readable && Array.isArray(value) ? (value as unknown[]) : []);
  // Every well-formed address counts towards a repeat, checksummed or not, so a mistyped copy of
  // a garden, Safe or gate still takes both entries out rather than leaving one to be picked.
  const wellFormed = (value: unknown) =>
    typeof value === "string" && isConfiguredAddress(value as Address)
      ? (value.toLowerCase() as Address)
      : null;
  const checksummed = (value: unknown) => {
    try {
      return typeof value === "string" && getAddress(value) === value;
    } catch {
      return false;
    }
  };
  const hatOf = (value: unknown) =>
    typeof value === "string" && /^[1-9][0-9]*$/.test(value) ? BigInt(value) : null;
  // A row that isn't an object names nothing: it is skipped, and the other gardens still read.
  const rowsOf = (value: unknown) =>
    listOf(value).map((row) => {
      const entry =
        row !== null && typeof row === "object"
          ? (row as { garden?: unknown; safe?: unknown; gate?: unknown; signerHat?: unknown })
          : {};
      return {
        garden: wellFormed(entry.garden),
        safe: wellFormed(entry.safe),
        gate: wellFormed(entry.gate),
        signerHat: hatOf(entry.signerHat),
        exact: checksummed(entry.garden) && checksummed(entry.safe) && checksummed(entry.gate),
      };
    });
  const currentRows = rowsOf(record?.safes);
  const retiredRows = rowsOf(record?.retired);
  const count = new Map<string, number>();
  const tally = (address: Address | null) => {
    if (address) count.set(address, (count.get(address) ?? 0) + 1);
  };
  for (const { garden, safe, gate } of currentRows) [garden, safe, gate].forEach(tally);
  for (const { safe, gate } of retiredRows) [safe, gate].forEach(tally);
  const readOf = ({ safe, gate, signerHat }: (typeof currentRows)[number]): GardenRewardSafe => ({
    safe: getAddress(safe as Address),
    gate: getAddress(gate as Address),
    signerHat: signerHat as bigint,
  });
  const current = new Map<string, GardenRewardSafe>();
  for (const row of currentRows) {
    const { garden, safe, gate, signerHat, exact } = row;
    if (!garden || !safe || !gate || signerHat === null || !exact) continue;
    if ([garden, safe, gate].some((address) => count.get(address) !== 1)) continue;
    current.set(garden, readOf(row));
  }
  const retired = new Map<string, GardenRewardSafe[]>();
  for (const row of retiredRows) {
    const { garden, safe, gate, signerHat, exact } = row;
    if (!garden || !safe || !gate || signerHat === null || !exact) continue;
    // Its garden is the same garden's, never another entry's Safe or gate.
    if (count.get(safe) !== 1 || count.get(gate) !== 1 || garden === safe || garden === gate) {
      continue;
    }
    if (
      [...currentRows, ...retiredRows].some(
        (other) => other.safe === garden || other.gate === garden
      )
    ) {
      continue;
    }
    // The same garden's stewards: a row filed under another garden would carry another hat.
    if (current.get(garden)?.signerHat !== signerHat) continue;
    retired.set(garden, [...(retired.get(garden) ?? []), readOf(row)]);
  }
  const read = { current, retired };
  rewardSafesByChain.set(chainId, read);
  return read;
}

/**
 * The Safe a garden holds its reward USDC in and pays promise rewards from on a chain, with the
 * gate that keeps its signers to the garden's stewards (PRD-1556); null when the chain's record
 * names none. A garden's own account never holds USDC, so a garden without a recorded Safe has no
 * USDC part to offer or pay.
 */
export function getGardenRewardSafe(
  chainId: number,
  garden: Address | null | undefined
): GardenRewardSafe | null {
  if (!garden) return null;
  return rewardSafesOf(chainId).current.get(garden.toLowerCase()) ?? null;
}

/**
 * The Safes a garden used for its reward USDC on a chain before its current one, oldest first:
 * a locked gate can't change its signing rule, so a garden whose rule changed got a new Safe.
 * Nothing pays from or tops up a retired Safe; its stewards only move what it still holds to the
 * current Safe. Empty when the record retires none for the garden.
 */
export function getGardenRetiredRewardSafes(
  chainId: number,
  garden: Address | null | undefined
): readonly GardenRewardSafe[] {
  if (!garden) return [];
  return rewardSafesOf(chainId).retired.get(garden.toLowerCase()) ?? [];
}

function getMarketplaceContractAddresses(
  contracts: NetworkContracts
): MarketplaceContractAddresses {
  return {
    marketplaceAdapter: contracts.marketplaceAdapter,
    hypercertsModule: contracts.hypercertsModule,
    hypercertExchange: contracts.hypercertExchange,
    hypercertMinter: contracts.hypercertMinter,
    transferManager: contracts.transferManager,
    strategyHypercertFractionOffer: contracts.strategyHypercertFractionOffer,
  };
}

function isConfiguredAddress(address: Address | undefined): boolean {
  return isValidAddressFormat(address) && !isZeroAddress(address);
}

export function deriveMarketplaceReadiness(
  chainId: number,
  contracts: NetworkContracts
): MarketplaceReadinessState {
  const addresses = getMarketplaceContractAddresses(contracts);
  const missingFields = MARKETPLACE_READINESS_REQUIRED_FIELDS.filter(
    (field) => !isConfiguredAddress(addresses[field])
  );

  if (missingFields.length > 0) {
    return {
      status: "unavailable",
      available: false,
      chainId,
      addresses,
      missingFields,
      reason: `missing_required_marketplace_addresses:${missingFields.join(",")}`,
    };
  }

  return {
    status: "available",
    available: true,
    chainId,
    addresses,
    missingFields: [],
    reason: "all_required_addresses_configured",
  };
}

export function getMarketplaceReadiness(chainId: number): MarketplaceReadinessState {
  return deriveMarketplaceReadiness(chainId, getNetworkContracts(chainId));
}

export function formatMarketplaceReadinessError(readiness: MarketplaceReadinessState): string {
  if (readiness.available) {
    return "";
  }
  return `Marketplace configuration incomplete on chain ${readiness.chainId}: missing ${readiness.missingFields.join(", ")}`;
}

export function assertMarketplaceReady(chainId: number): MarketplaceReadinessAvailable {
  const readiness = getMarketplaceReadiness(chainId);
  if (!readiness.available) {
    throw new Error(formatMarketplaceReadinessError(readiness));
  }
  return readiness;
}

export function createClients(chainId: number) {
  const chain = getChainFromConfig(chainId);
  const alchemyKey = import.meta.env.VITE_ALCHEMY_API_KEY || "demo";
  const rpcUrl = getRpcUrl(chainId, alchemyKey);

  const publicClient = createPublicClient({
    chain,
    transport: http(rpcUrl),
  });

  return { publicClient };
}
