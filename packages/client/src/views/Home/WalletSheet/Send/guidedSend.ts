import type { useSendToken } from "@green-goods/shared/hooks/blockchain/useSendToken";
import type { useSendFlowController } from "@green-goods/shared/hooks/client-ui/wallet/useSendFlowController";
import { logger } from "@green-goods/shared/modules/app/logger";
import type { Address } from "@green-goods/shared/types/domain";
import { mayStillLand } from "@green-goods/shared/utils/errors/tx-error-classifier";
import { getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";

/**
 * The steps draw their own 16px inset. A phone sheet already insets its body, so the steps run to
 * the sheet's edges there and line up with its title.
 */
export const GUIDED_SEND_BODY_CLASSNAME = "-mx-4 p-0 sm:mx-0 sm:p-0";

export type GuidedSendOutcome = { status: "pending" } | { status: "confirmed"; hash: string };

/** A valid address that is not the sender's own account, or null. */
export function outsideAddress(input: string, account: Address): Address | null {
  const address = input.trim();
  if (!isAddress(address) || address === zeroAddress || isAddressEqual(address, account)) {
    return null;
  }
  return getAddress(address);
}

/** Saved per account, so one account never sees another's address on a shared device. */
function savedAddressKey(purpose: string, account: Address) {
  return `green-goods:${purpose}:v1:${account.toLowerCase()}`;
}

export function readSavedAddress(purpose: string, account: Address): string {
  try {
    return localStorage.getItem(savedAddressKey(purpose, account)) ?? "";
  } catch (error) {
    logger.warn("Saved send address could not be read", { error, purpose });
    return "";
  }
}

/** Says whether it was saved: a send can succeed on a device where site storage is blocked. */
export function saveAddress(purpose: string, account: Address, address: Address): boolean {
  try {
    localStorage.setItem(savedAddressKey(purpose, account), address);
    return true;
  } catch (error) {
    logger.warn("Send address could not be saved", { error, purpose });
    return false;
  }
}

/** Why a send failed, as its screen says it. Trying again helps only when the fee was covered. */
export function sendFailure(notice: ReturnType<typeof useSendToken>["notice"]) {
  return {
    id: notice === "fee-not-covered" ? "app.send.feeNotCovered" : "app.celoWallet.sendFailed",
  };
}

type SendMutation = Parameters<typeof useSendFlowController>[0]["sendMutation"];

/** Follows one guided send to its end. A send that may still land is pending, never failed. */
export function trackGuidedSend(
  sendMutation: ReturnType<typeof useSendToken>,
  on: {
    start: () => void;
    settle: (outcome: GuidedSendOutcome, to: Address) => void;
    fail: () => void;
  }
): SendMutation {
  return {
    isPending: sendMutation.isPending,
    mutate: (params, callbacks) => {
      on.start();
      sendMutation.mutate(params, {
        onSuccess: (result) => {
          callbacks.onSuccess();
          on.settle(
            result.confirmation === "pending" || result.awaiting
              ? { status: "pending" }
              : { status: "confirmed", hash: result.hash },
            params.to
          );
        },
        onError: (error) => {
          callbacks.onError?.(error);
          if (mayStillLand(error)) on.settle({ status: "pending" }, params.to);
          else on.fail();
        },
      });
    },
  };
}
