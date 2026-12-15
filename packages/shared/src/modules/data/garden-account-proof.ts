/**
 * Whether an address is a Green Goods garden: an account of the deployment's GardenToken. A
 * contract anyone deploys can answer a garden's role and name views however it likes, so every
 * reader that trusts those views proves the account here first.
 */

import { getPublicGardenImpactChainConfig } from "../../config/blockchain";
import type { Address } from "../../public-contracts/core";
import { isUnansweredContractRead } from "../../utils/blockchain/contract-reads";
import { getAddress } from "viem";

/** The one read the proof needs; a viem public client is one. */
export interface GardenAccountChainReader {
  readContract(input: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown>;
}

const GARDEN_ACCOUNT_TOKEN_ABI = [
  {
    type: "function",
    name: "token",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "chainId", type: "uint256" },
      { name: "tokenContract", type: "address" },
      { name: "tokenId", type: "uint256" },
    ],
  },
] as const;

const GARDEN_TOKEN_MEMBERSHIP_ABI = [
  {
    type: "function",
    name: "isGardenAccount",
    stateMutability: "view",
    inputs: [{ name: "gardenAccount", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

const TOKENBOUND_REGISTRY_ABI = [
  {
    type: "function",
    name: "account",
    stateMutability: "view",
    inputs: [
      { name: "implementation", type: "address" },
      { name: "salt", type: "bytes32" },
      { name: "chainId", type: "uint256" },
      { name: "tokenContract", type: "address" },
      { name: "tokenId", type: "uint256" },
    ],
    outputs: [{ name: "account", type: "address" }],
  },
] as const;

const GARDEN_ACCOUNT_SALT =
  "0x6551655165516551655165516551655165516551655165516551655165516551" as const;

/**
 * True when `gardenAddress` is an account of this chain's GardenToken: its `token()` names that
 * token on this chain, and the token counts the account as one of its gardens. False for any
 * other address, including one with no code and a chain with no deployment. A read that fails for
 * another reason throws: an unknown answer is not "no".
 */
export async function isGreenGoodsGardenAccount(
  chainReader: GardenAccountChainReader,
  chainId: number,
  gardenAddress: Address
): Promise<boolean> {
  const config = getPublicGardenImpactChainConfig(chainId);
  if (!config) return false;
  let token: unknown;
  try {
    token = await chainReader.readContract({
      address: gardenAddress,
      abi: GARDEN_ACCOUNT_TOKEN_ABI,
      functionName: "token",
    });
  } catch (error) {
    if (isUnansweredContractRead(error)) return false;
    throw error;
  }
  if (!Array.isArray(token) || token.length !== 3) throw new Error("Invalid Garden token tuple");
  const tokenChainId = BigInt(token[0] as bigint | number | string);
  const tokenContract = getAddress(String(token[1]));
  const tokenId = BigInt(token[2] as bigint | number | string);
  if (
    tokenChainId !== BigInt(chainId) ||
    tokenContract.toLowerCase() !== config.gardenToken.toLowerCase()
  ) {
    return false;
  }
  try {
    return (await chainReader.readContract({
      address: tokenContract as Address,
      abi: GARDEN_TOKEN_MEMBERSHIP_ABI,
      functionName: "isGardenAccount",
      args: [gardenAddress],
    })) as boolean;
  } catch (error) {
    if (!isUnansweredContractRead(error)) throw error;
    // A token from before upgradeable accounts has no such read, and all its gardens derive
    // from the one implementation.
    const expectedAccount = await chainReader.readContract({
      address: getAddress(config.tokenboundRegistry) as Address,
      abi: TOKENBOUND_REGISTRY_ABI,
      functionName: "account",
      args: [
        getAddress(config.gardenAccountImpl),
        GARDEN_ACCOUNT_SALT,
        tokenChainId,
        tokenContract,
        tokenId,
      ],
    });
    return getAddress(String(expectedAccount)).toLowerCase() === gardenAddress.toLowerCase();
  }
}
