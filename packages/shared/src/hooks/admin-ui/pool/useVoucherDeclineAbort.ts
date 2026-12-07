/**
 * useVoucherDeclineAbort Hook
 *
 * After the steward declines a voucher booking (PRD-1599), its vouchers go back through the source:
 * record the booking's abort, then send that decision to the escrow, which refunds the deposit.
 * Each send is the steward's own approval and reads the booking from the chain again first. A
 * decline whose abort doesn't go stays declined; the member, or anyone once the deadline passes,
 * can still send it.
 *
 * @module hooks/admin-ui/pool/useVoucherDeclineAbort
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import { recordSendAct } from "../../../modules/app/sendActAnalytics";
import type { VoucherConsoleSnapshot } from "../../../modules/commitment-pooling/voucher-console";
import { prepareVoucherDeclineSend } from "../../../modules/commitment-pooling/voucher-decline";
import type { Address } from "../../../types/domain";
import { usePrimaryAddress } from "../../auth/usePrimaryAddress";
import { useTransactionSender } from "../../blockchain/useTransactionSender";

/** `sent`: the abort is recorded and on its way; `none`: no voucher booking to return. */
export type VoucherDeclineOutcome = "sent" | "none" | "stillPending";

/** The abort and its send: never more than two writes. */
const MAX_SENDS = 2;

export function useVoucherDeclineAbort(input: { chainId: number; garden: Address }) {
  const { chainId, garden } = input;
  const sender = useTransactionSender();
  const steward = usePrimaryAddress();
  const queryClient = useQueryClient();

  return useCallback(
    async (commitmentId: bigint, buyer: Address): Promise<VoucherDeclineOutcome> => {
      // The console read beside the queue names the declined ask's setup, if it is a voucher booking.
      const consoleRead = queryClient.getQueryData<VoucherConsoleSnapshot>(
        commitmentPoolingKeys.voucherConsole(chainId, garden)
      );
      const setupId = consoleRead?.asks.find(
        (ask) =>
          ask.commitmentId === commitmentId && ask.buyer.toLowerCase() === buyer.toLowerCase()
      )?.setup?.setupId;
      if (!setupId || !sender || !steward) return "none";
      const target = { commitmentId, buyer, setupId };
      let outcome: VoucherDeclineOutcome = "none";
      try {
        for (let sends = 0; sends < MAX_SENDS; sends++) {
          const { state, call } = await prepareVoucherDeclineSend(
            { chainId, garden },
            target,
            steward
          );
          if (state.kind === "stillPending") return "stillPending";
          if (state.kind !== "send" || !call) break;
          await recordSendAct(
            {
              act: "pool_service_access",
              operation:
                state.step === "abort" ? "abortVoucherSetup" : "dispatchVoucherSetupCommand",
              authMode: sender.authMode,
              chainId,
            },
            () => sender.sendContractCall(call)
          );
          outcome = "sent";
        }
      } finally {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: commitmentPoolingKeys.voucherConsole(chainId, garden),
          }),
          queryClient.invalidateQueries({ queryKey: commitmentPoolingKeys.all(chainId) }),
        ]);
      }
      return outcome;
    },
    [chainId, garden, queryClient, sender, steward]
  );
}
