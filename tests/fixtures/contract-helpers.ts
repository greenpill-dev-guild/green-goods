/**
 * Type-safe Contract Interaction Helpers
 *
 * Provides typed wrappers around Green Goods smart contract interactions
 * for use in integration tests with Anvil fork.
 *
 * Note: These helpers are designed for integration testing with Anvil.
 * Some type assertions are used to work around strict viem typing.
 */

import { readFileSync } from "node:fs";
import { type Abi, parseEventLogs } from "viem";
import type { AnvilForkContext, TestAccountWithSigner } from "./anvil-fork";

function loadAbi(relativePath: string): Abi {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8")) as Abi;
}

const GardenAccountABI = loadAbi("../../packages/contracts/abis/GardenAccount.json");
const GardenTokenABI = loadAbi("../../packages/contracts/abis/GardenToken.json");

/**
 * Parameters for creating a garden
 */
export interface CreateGardenParams {
  name: string;
  slug?: string;
  description: string;
  location?: string;
  bannerImage: string;
  metadata?: string;
  openJoining?: boolean;
  weightScheme?: 0 | 1 | 2;
  domainMask?: number;
  gardeners?: `0x${string}`[];
  stewards?: `0x${string}`[];
}

/**
 * Result of creating a garden
 */
export interface GardenResult {
  address: `0x${string}`;
  tokenId: bigint;
  name: string;
  txHash: `0x${string}`;
}

/**
 * Create a new garden
 *
 * @param context - Anvil fork context
 * @param params - Garden creation parameters
 * @param signerAccount - Account to sign the transaction (defaults to deployer)
 * @returns Garden creation result
 */
export async function createGarden(
  context: AnvilForkContext,
  params: CreateGardenParams,
  signerAccount?: TestAccountWithSigner
): Promise<GardenResult> {
  const account = signerAccount ?? context.accounts.deployer;

  // Anvil sends from an address it holds no key for only while impersonating it.
  await context.testClient.impersonateAccount({ address: account.address });

  try {
    const config = {
      name: params.name,
      slug: params.slug ?? "",
      description: params.description,
      location: params.location ?? "",
      bannerImage: params.bannerImage,
      metadata: params.metadata ?? "",
      openJoining: params.openJoining ?? true,
      weightScheme: params.weightScheme ?? 0,
      domainMask: params.domainMask ?? 15,
      gardeners: params.gardeners ?? [],
      stewards: params.stewards ?? [account.address],
    };

    const txHash = await context.walletClient.writeContract({
      chain: context.chain,
      address: context.deployment.gardenToken,
      abi: GardenTokenABI,
      functionName: "mintGarden",
      args: [config],
      account: account.account,
    });

    const receipt = await context.publicClient.waitForTransactionReceipt({ hash: txHash });
    const [gardenMinted] = parseEventLogs({
      abi: GardenTokenABI,
      eventName: "GardenMinted",
      logs: receipt.logs,
      strict: true,
    });

    if (!gardenMinted) {
      throw new Error(`GardenMinted event missing from transaction ${txHash}`);
    }

    const gardenAddress = gardenMinted.args.account;
    console.log(`  🌱 Garden created: ${params.name} at ${gardenAddress}`);

    return {
      address: gardenAddress,
      tokenId: gardenMinted.args.tokenId,
      name: params.name,
      txHash,
    };
  } finally {
    await context.testClient.stopImpersonatingAccount({ address: account.address });
  }
}

/**
 * Join an open garden as a gardener
 *
 * @param context - Anvil fork context
 * @param gardenAddress - Garden account address
 * @param gardenerAccount - Gardener account that signs its own join transaction
 */
export async function joinGarden(
  context: AnvilForkContext,
  gardenAddress: `0x${string}`,
  gardenerAccount?: TestAccountWithSigner
): Promise<`0x${string}`> {
  const account = gardenerAccount ?? context.accounts.gardener1;

  await context.testClient.impersonateAccount({ address: account.address });

  try {
    const txHash = await context.walletClient.writeContract({
      chain: context.chain,
      address: gardenAddress,
      abi: GardenAccountABI,
      functionName: "joinGarden",
      args: [],
      account: account.account,
    });

    await context.publicClient.waitForTransactionReceipt({ hash: txHash });
    console.log(`  👤 Gardener ${account.address} joined garden ${gardenAddress}`);

    return txHash;
  } finally {
    await context.testClient.stopImpersonatingAccount({ address: account.address });
  }
}

/**
 * Check if an address is a gardener
 */
export async function isGardener(
  context: AnvilForkContext,
  gardenAddress: `0x${string}`,
  address: `0x${string}`
): Promise<boolean> {
  const result = await context.publicClient.readContract({
    address: gardenAddress,
    abi: GardenAccountABI,
    functionName: "isGardener",
    args: [address],
  });
  return result as boolean;
}
