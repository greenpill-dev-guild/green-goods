/**
 * What the settlement module's fee-reserve refusals mean to the steward sending a payout
 *
 * The module pays each payout's cross-chain fee from its own ETH. Both refusals say that reserve
 * can't pay for this send, never that the steward's wallet is short.
 *
 * @module utils/errors/settlement-errors
 */

import type { ErrorInfo } from "./contract-errors";

const COMMAND_RESERVE_LOW = {
  message:
    "Green Goods' reserve for cross-chain fees is too low to send a payout. Ask the Green Goods team to top it up.",
  // The words the Hub holds the send with, so a refusal and a hold read the same.
  messageKey: "hub.garden.pool.funding.reason.commandReserveLow",
  recoverable: false,
  suggestedAction: "contact-support",
} as const;

export const SETTLEMENT_ERRORS: Record<string, ErrorInfo> = {
  "0xe8c5c97e": { name: "FeeReserveFloorViolated", ...COMMAND_RESERVE_LOW },
  "0x9c92bdfb": { name: "InsufficientNativeFee", ...COMMAND_RESERVE_LOW },
};
