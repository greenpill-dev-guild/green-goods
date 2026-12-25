/**
 * Gas headroom for calls whose contracts run best-effort work inside try/catch.
 *
 * @module modules/transactions/gas-headroom
 */

import { encodeFunctionData, type Hex } from "viem";
import type { Address } from "../../types/domain";
import type { ContractCall } from "./types";

/** The node's gas estimate for a transaction from `account`. */
export type EstimateTransactionGas = (request: {
  account: Address;
  chainId: number;
  to: Address;
  data: Hex;
  value: bigint;
}) => Promise<bigint>;

type GasHeadroom = Pick<ContractCall, "gasHeadroomPercent" | "gasBuffer">;

export function needsGasHeadroom({ gasHeadroomPercent, gasBuffer }: GasHeadroom): boolean {
  return Boolean(gasHeadroomPercent) || Boolean(gasBuffer);
}

/**
 * Apply the highest requested percentage to the estimate, with a floor that reserves the
 * full fixed callback budget of every call.
 */
export function withGasHeadroom(estimate: bigint, calls: readonly GasHeadroom[]): bigint {
  let percent = 0;
  let minimum = 0n;
  for (const { gasHeadroomPercent = 0, gasBuffer = 0n } of calls) {
    if (!Number.isSafeInteger(gasHeadroomPercent) || gasHeadroomPercent < 0)
      throw new Error("invalid-gas-headroom");
    if (gasBuffer < 0n) throw new Error("Invalid gas buffer");
    percent = Math.max(percent, gasHeadroomPercent);
    minimum += gasBuffer;
  }
  const proportional = (estimate * BigInt(percent)) / 100n;
  return estimate + (proportional > minimum ? proportional : minimum);
}

/**
 * The gas limit a wallet send sets: the estimate plus the call's headroom, or none for a call that
 * asks for no headroom, which leaves the limit to the wallet.
 */
export async function walletGasLimit(
  call: ContractCall,
  account: Address,
  chainId: number,
  estimate: EstimateTransactionGas
): Promise<bigint | undefined> {
  if (!needsGasHeadroom(call)) return undefined;
  const gas = await estimate({
    account,
    chainId,
    to: call.address,
    data: encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args }),
    value: call.value ?? 0n,
  });
  return withGasHeadroom(gas, [call]);
}
