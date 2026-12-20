/**
 * Command fee reserve
 *
 * The ETH the Arbitrum settlement module holds to pay CCIP for every payout it
 * sends to Celo. A send draws on this reserve, never on the steward's wallet, and
 * the module refuses one that would leave less than its floor
 * (`FeeReserveFloorViolated`). The floor is never spent, so a balance at the floor
 * pays for nothing. The module's own `isFeeReserveLow` only turns true below the
 * floor, which no send can reach, so it stays quiet when the reserve runs out and
 * nothing here reads it.
 *
 * @module modules/commitment-pooling/command-fee-reserve
 */

import { logger } from "../app/logger";

export interface CommandFeeReserve {
  /** ETH above the module's floor, in wei: all a send may use. */
  spendable: bigint;
  /** What one payout's command costs now, in wei; null when the module couldn't quote one. */
  fee: bigint | null;
}

export const COMMAND_FEE_RESERVE_ABI = [
  {
    type: "function",
    name: "nativeFeeBalance",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "feeReserveMinimum",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "quoteCommandFee",
    stateMutability: "view",
    inputs: [
      { name: "isBatch", type: "bool" },
      { name: "subjectId", type: "uint256" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

type ReserveFunction = (typeof COMMAND_FEE_RESERVE_ABI)[number]["name"];

/**
 * The reserve as the module holds it now; null when its balance or floor couldn't be read. The
 * module quotes only a transfer it knows, so `quoteFor` names one: every single payout's command is
 * the same size, so one sent on today's route prices the next. The module's first transfer stands in
 * for a caller that only wants an estimate; null reads the reserve with no quote.
 */
export async function readCommandFeeReserve(
  read: (
    functionName: ReserveFunction,
    args: readonly [] | readonly [boolean, bigint]
  ) => Promise<unknown>,
  quoteFor: bigint | null = 1n
): Promise<CommandFeeReserve | null> {
  const settled = (...[functionName, args]: Parameters<typeof read>) =>
    read(functionName, args).catch((error: unknown) => {
      logger.warn("Couldn't read the settlement module's fee reserve", {
        functionName,
        quoteFor: quoteFor?.toString(),
        error,
      });
      return null;
    });
  const [balance, floor, fee] = await Promise.all([
    settled("nativeFeeBalance", []),
    settled("feeReserveMinimum", []),
    quoteFor === null ? null : settled("quoteCommandFee", [false, quoteFor]),
  ]);
  if (typeof balance !== "bigint" || typeof floor !== "bigint") return null;
  return {
    spendable: balance > floor ? balance - floor : 0n,
    fee: typeof fee === "bigint" && fee > 0n ? fee : null,
  };
}

/** How many more payouts the reserve can send; null when nothing could be quoted. */
export function payoutsCovered(reserve: CommandFeeReserve): number | null {
  if (reserve.spendable === 0n) return 0;
  return reserve.fee === null ? null : Number(reserve.spendable / reserve.fee);
}
