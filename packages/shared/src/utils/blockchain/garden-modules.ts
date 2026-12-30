import { readContract } from "@wagmi/core";
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
} from "viem";
import { getWagmiConfig } from "../../config/wallet-config";
import { logger } from "../../modules/app/logger";
import type { Address } from "../../types/domain";
import { GARDEN_ACCOUNT_TOKEN_ABI, GARDEN_TOKEN_MODULES_ABI } from "./abis/garden";
import { isZeroAddress } from "./address";

/**
 * A garden's GardensModule, as its token reports it. `none` is a garden whose token has no module;
 * `unreadable` is a read that never got an answer, so the garden may well have one.
 */
export type GardensModuleLookup =
  | { status: "found"; address: Address }
  | { status: "none" }
  | { status: "unreadable"; error: unknown };

/** What a node answers for a call that reverted, as distinct from a request it failed to serve. */
const EXECUTION_REVERTED_CODE = 3;

/**
 * The contract has no such read: it answered empty, or the node reported a revert. viem also wraps
 * an RPC's internal error (-32603) as a revert, so a revert counts only with the node's revert code.
 */
function hasNoSuchRead(error: unknown): boolean {
  if (!(error instanceof ContractFunctionExecutionError)) return false;
  if (error.cause instanceof ContractFunctionZeroDataError) return true;
  if (!(error.cause instanceof ContractFunctionRevertedError)) return false;
  const answer = error.cause.walk(
    (cause) => typeof (cause as { code?: unknown }).code === "number"
  );
  return (answer as { code?: number } | null)?.code === EXECUTION_REVERTED_CODE;
}

export async function readGardensModule(
  gardenAddress: Address,
  chainId?: number
): Promise<GardensModuleLookup> {
  try {
    const tokenResult = await readContract(getWagmiConfig(), {
      address: gardenAddress,
      abi: GARDEN_ACCOUNT_TOKEN_ABI,
      functionName: "token",
      chainId,
    });

    if (!Array.isArray(tokenResult) || tokenResult.length < 3) {
      logger.error("Unexpected token() return format", { tokenResult });
      return {
        status: "unreadable",
        error: new Error("Unexpected token() return format"),
      };
    }
    const [, tokenContract] = tokenResult as [bigint, Address, bigint];
    if (!tokenContract || isZeroAddress(tokenContract)) return { status: "none" };

    const moduleAddress = await readContract(getWagmiConfig(), {
      address: tokenContract,
      abi: GARDEN_TOKEN_MODULES_ABI,
      functionName: "gardensModule",
      chainId,
    });

    return isZeroAddress(moduleAddress)
      ? { status: "none" }
      : { status: "found", address: moduleAddress };
  } catch (error) {
    // A contract without the read answers nothing: there is no module to find. Any other failure
    // means the read never reached the chain.
    if (hasNoSuchRead(error)) return { status: "none" };
    logger.error("Failed to fetch GardensModule address", { error, gardenAddress });
    return { status: "unreadable", error };
  }
}
