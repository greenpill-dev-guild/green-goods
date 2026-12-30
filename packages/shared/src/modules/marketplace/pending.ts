import { createPublicClientForChain } from "../../config/pimlico";
import {
  useMarketplacePendingStore,
  type MarketplacePendingSubmission,
} from "../../stores/useMarketplacePendingStore";
import type { Address } from "../../types/domain";
import type { BroadcastConfirmation, TransactionSender } from "../transactions/types";

/** Opaque wallet proposals are never passed to an execution-receipt reader. */
export async function readMarketplaceSubmissionOutcome(
  pending: MarketplacePendingSubmission,
  sender: TransactionSender | null,
  chainId: number
): Promise<BroadcastConfirmation> {
  const reference = pending.reference;
  if (!reference) return { status: "unresolved" };
  try {
    // Both approvals under one wallet signature: only the wallet can say what its ID became.
    if (reference.kind === "wallet-calls") {
      const execution = await sender?.reconcileBatch?.(reference);
      if (execution?.status === "reverted") return { status: "reverted" };
      const [receipt] = execution?.receipts ?? [];
      return execution?.status === "confirmed" && receipt
        ? { status: "confirmed", transactionHash: receipt.transactionHash }
        : { status: "unresolved" };
    }
    if (reference.kind === "user-operation")
      return (await sender?.reconcileBroadcast?.(reference)) ?? { status: "unresolved" };
    if (!/^0x[\da-f]{64}$/i.test(reference.hash)) return { status: "unresolved" };
    const receipt = await createPublicClientForChain(chainId).getTransactionReceipt({
      hash: reference.hash,
    });
    return receipt.status === "reverted"
      ? { status: "reverted" }
      : { status: "confirmed", transactionHash: receipt.transactionHash };
  } catch {
    return { status: "unresolved" };
  }
}

/**
 * The wallet owner verifies cancellation in their wallet before explicitly
 * releasing the local block. This does not cancel a proposal or infer its
 * status from an opaque ID; a later send still needs separate authorization.
 */
export async function clearMarketplacePendingAfterWalletReview(
  scope: string,
  pending: MarketplacePendingSubmission,
  sender: TransactionSender,
  account: Address,
  chainId: number,
  confirmedInWallet: boolean
): Promise<void> {
  if (!confirmedInWallet) throw new Error("wallet-cancellation-confirmation-required");
  const current = () => useMarketplacePendingStore.getState();
  if (current().active[scope] || current().pending[scope] !== pending)
    throw new Error("pending-submission-changed");
  await sender.assertOwnership?.(account, chainId);
  if (current().active[scope] || current().pending[scope] !== pending)
    throw new Error("pending-submission-changed");
  current().clear(scope, pending);
}
