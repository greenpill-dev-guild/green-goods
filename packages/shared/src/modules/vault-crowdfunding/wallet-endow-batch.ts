import { createDepositChain, depositDomain, sendDepositBatch } from "../garden/deposit-batch";
import { depositRoute, walletRouteListed } from "../garden/deposit-route";
import { UNKNOWN_BATCH_STATES } from "../transactions/batch-types";
import { TransactionConfirmationPendingError, type TransactionSender } from "../transactions/types";
import type { OctantVaultWalletEndowPreparedTransaction } from "./wallet-endow";

/** A previous atomic checkout still owns this vault even if its rollout entry was removed. */
export async function assertOctantDepositUnheld(
  sender: TransactionSender,
  transaction: OctantVaultWalletEndowPreparedTransaction
) {
  if (!sender.batches) return;
  const records = await sender.batches.list({
    account: transaction.receiver.receiverAddress,
    chainId: transaction.chainId,
  });
  const domain = depositDomain({ kind: "vault", address: transaction.vaultAddress });
  if (
    records.some(
      (record) => record.prepared.domain === domain && UNKNOWN_BATCH_STATES.has(record.status)
    )
  ) {
    throw new TransactionConfirmationPendingError();
  }
}

/** An explicitly reviewed atomic checkout never silently becomes several wallet prompts. */
export async function sendOctantWalletBatch(input: {
  sender: TransactionSender;
  transaction: OctantVaultWalletEndowPreparedTransaction;
  checkBeforeDeposit: () => Promise<void>;
}) {
  const { sender, transaction, checkBeforeDeposit } = input;
  const { chainId, assetAddress: asset, vaultAddress, receiver, amount, wrapAmount } = transaction;
  if (
    !sender.batches ||
    sender.authMode !== "wallet" ||
    !walletRouteListed({ action: "vault-deposit", chainId, asset })
  ) {
    throw new Error("batch-capability-unsupported");
  }
  const capability = await sender.getBatchCapability?.({
    account: receiver.receiverAddress,
    chainId,
  });
  const route = depositRoute({
    action: "vault-deposit",
    rail: "wallet",
    passkeyProfile: null,
    walletAtomic: capability?.atomic === "supported",
    chainId,
    asset,
  });
  if (!route?.atomic) throw new Error("batch-capability-unsupported");
  const outcome = await sendDepositBatch({
    batches: sender.batches,
    scope: { account: receiver.receiverAddress, chainId },
    chain: createDepositChain(chainId),
    target: { kind: "vault", address: vaultAddress, asset, receiver: receiver.receiverAddress },
    rail: "wallet",
    atomic: true,
    amount,
    wrapAmount,
    checkBeforeDeposit,
  });
  if (outcome.status === "deposited") return outcome.transactionHash;
  if (outcome.status === "unknown") throw new TransactionConfirmationPendingError();
  throw new Error(outcome.status === "declined" ? "Transaction cancelled" : "Transaction reverted");
}
