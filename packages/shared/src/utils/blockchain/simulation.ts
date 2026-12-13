/**
 * Contract Transaction Simulation Utilities
 *
 * Provides utilities for simulating contract transactions before execution.
 * Helps catch errors early and provide better user feedback.
 *
 * @module utils/contract/simulation
 */

import { simulateContract } from "@wagmi/core";
import { BaseError, ContractFunctionRevertedError, type Abi, type Address } from "viem";
import { getWagmiConfig } from "../../config/wallet-config";
import { parseContractError } from "../errors/contract-errors";

/**
 * Simulation result with parsed error if applicable
 */
export interface SimulationResult {
  /** Whether the simulation succeeded */
  success: boolean;
  /** Parsed error if simulation failed */
  error?: {
    name: string;
    message: string;
    action?: string;
    raw: string;
    /**
     * Whether viem's error chain holds a `ContractFunctionRevertedError`, its sign that the
     * contract ran the call and reverted it. False for any other failure, such as an RPC that
     * could not be reached or answered with an error page; the parsed name and message cannot
     * tell these apart.
     */
    reverted?: boolean;
  };
  /** Original simulation result from wagmi */
  result?: unknown;
}

/**
 * Simulate a contract write transaction
 *
 * @param address - Contract address
 * @param abi - Contract ABI
 * @param functionName - Function to call
 * @param args - Function arguments
 * @param account - User address
 * @returns Simulation result with success/error
 *
 * @example
 * ```typescript
 * const result = await simulateTransaction(
 *   gardenAddress,
 *   GardenAccountABI,
 *   'joinGarden',
 *   [],
 *   userAddress
 * );
 *
 * if (!result.success) {
 *   toast.error({
 *     title: result.error.name,
 *     message: result.error.message
 *   });
 *   return;
 * }
 *
 * // Proceed with actual transaction
 * await writeContract(...);
 * ```
 */
export async function simulateTransaction(
  address: Address,
  abi: Abi,
  functionName: string,
  args: unknown[] = [],
  account: Address,
  chainId?: number,
  value?: bigint
): Promise<SimulationResult> {
  try {
    const result = await simulateContract(getWagmiConfig(), {
      address,
      abi,
      functionName,
      args,
      account,
      chainId,
      ...(value !== undefined ? { value } : {}),
    });

    return {
      success: true,
      result,
    };
  } catch (error) {
    // Parse the contract error
    const parsed = parseContractError(error);

    return {
      success: false,
      error: {
        name: parsed.name,
        message: parsed.message,
        action: parsed.action,
        raw: parsed.raw,
        reverted:
          error instanceof BaseError &&
          error.walk((cause) => cause instanceof ContractFunctionRevertedError) !== null,
      },
    };
  }
}

/**
 * Simulate joining a garden (root or otherwise)
 *
 * @param gardenAddress - Garden contract address
 * @param userAddress - User attempting to join
 * @param abi - Garden ABI (defaults to GardenAccountABI)
 * @returns Simulation result
 */
export async function simulateJoinGarden(
  gardenAddress: Address,
  userAddress: Address,
  abi?: Abi,
  chainId?: number
): Promise<SimulationResult> {
  // Import GardenAccountABI dynamically to avoid circular deps
  const { GardenAccountABI } = await import("./contracts");

  return simulateTransaction(
    gardenAddress,
    abi || (GardenAccountABI as Abi),
    "joinGarden",
    [],
    userAddress,
    chainId
  );
}
