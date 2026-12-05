/**
 * Settlement delivery selectors
 *
 * Where one payout stands after the steward sends it, and what may be done
 * about it. A dispatched payout travels from Arbitrum to Celo over CCIP, Celo
 * pays or refuses it, and the answer travels back. The Arbitrum module only
 * learns the outcome when that answer lands, so its own `DISPATCHED` covers
 * the whole round trip; Celo's index says which part of it a payout is in.
 * An index that hasn't caught up, or an answer that hasn't arrived yet, never
 * reads as a failure, and nothing here invites a second send while the first
 * one's outcome is open.
 *
 * Pure: everything derives from the chain read, Celo's index and the clock.
 *
 * @module modules/commitment-pooling/settlement-delivery
 */

import type { PoolFundingTransferBlock } from "./pool-funding";
import { selectSettlementActions } from "./settlement";
import type {
  SettlementActionBlocker,
  SettlementCeloExecution,
  SettlementChainDisbursement,
  SettlementDisbursementView,
  SettlementDisplayState,
  SettlementResendReason,
  SettlementWorkflowInput,
} from "./settlement-workflow-types";

/**
 * The 2 December 2026 round trips from Arbitrum to Celo and back took 37 to 41
 * minutes. A payout Celo still has no record of after an hour and a half is
 * late, not lost.
 */
export const DEFAULT_DELAY_AFTER_SECONDS = 90 * 60;

/**
 * Resend waits well past a late delivery. CCIP may still execute the first
 * message, and the same command sent again only costs another fee.
 */
export const DEFAULT_RESEND_AFTER_SECONDS = 3 * 60 * 60;

function nowOf(input: Pick<SettlementWorkflowInput, "now">): number {
  return input.now ?? Math.floor(Date.now() / 1000);
}

/** Celo's record of the payout's current command; undefined while it has none to look up. */
function celoRecordOf(
  disbursement: SettlementChainDisbursement,
  input: Pick<SettlementWorkflowInput, "celoExecution">
): SettlementCeloExecution | null | undefined {
  if (disbursement.state !== "DISPATCHED" || !disbursement.executionKey) return undefined;
  return input.celoExecution(disbursement.executionKey);
}

export function selectDeliveryDisplay(
  disbursement: SettlementChainDisbursement,
  celo: SettlementCeloExecution | null | undefined,
  input: Pick<SettlementWorkflowInput, "now" | "delayAfterSeconds">
): SettlementDisplayState {
  switch (disbursement.state) {
    case "CONFIRMED":
      return "confirmed";
    case "CANCELLED":
      return "cancelled";
    case "FAILED":
      return "failed";
    case "QUEUED":
      return "queued";
    case "DISPATCHED": {
      if (celo === undefined) return "status-unknown";
      if (celo) return celo.status === "SUCCESS" ? "executed-confirming" : "refused-confirming";
      const late =
        disbursement.dispatchedAt !== null &&
        nowOf(input) - disbursement.dispatchedAt >
          (input.delayAfterSeconds ?? DEFAULT_DELAY_AFTER_SECONDS);
      return late ? "delivery-delayed" : "in-transit";
    }
    default:
      return "unknown";
  }
}

/**
 * Resend sends the same command again. Celo ignores a command it already ran,
 * so it cannot pay twice, but it spends another CCIP fee, and offering it while
 * the first one may still land asks the steward to pay for a guess. It is
 * offered only when Celo's index has answered and holds nothing for the command
 * long after delivery normally takes.
 */
export function selectResendReason(
  disbursement: SettlementChainDisbursement,
  celo: SettlementCeloExecution | null | undefined,
  input: Pick<SettlementWorkflowInput, "now" | "resendAfterSeconds">
): SettlementResendReason | null {
  if (disbursement.state !== "DISPATCHED") return null;
  if (celo === undefined) return "celo-unread";
  if (celo) return "celo-ran";
  const age = disbursement.dispatchedAt === null ? 0 : nowOf(input) - disbursement.dispatchedAt;
  return age > (input.resendAfterSeconds ?? DEFAULT_RESEND_AFTER_SECONDS)
    ? "no-celo-record"
    : "in-flight";
}

/** How a step names a transfer block: limits unread, a limit it is over, or what Celo refuses. */
export function fundingBlocker(block: PoolFundingTransferBlock): SettlementActionBlocker {
  switch (block) {
    case "limits_unread":
      return "funding-unread";
    case "transfer_cap":
    case "period_allowance":
    case "roles_allowance":
    case "balance":
      return "funding-over-limit";
    default:
      return block;
  }
}

function kindOf(
  kind: string
):
  | "CONTRIBUTOR_CONSIDERATION"
  | "FUNDING"
  | "LOAN_PRINCIPAL"
  | "GARDEN_BENEFICIARY"
  | "REFUND"
  | undefined {
  switch (kind) {
    case "CONTRIBUTOR_CONSIDERATION":
    case "FUNDING":
    case "LOAN_PRINCIPAL":
    case "GARDEN_BENEFICIARY":
    case "REFUND":
      return kind;
    default:
      return undefined;
  }
}

export function disbursementView(
  disbursement: SettlementChainDisbursement,
  input: SettlementWorkflowInput
): SettlementDisbursementView {
  const canAct =
    Boolean(input.authority.viewer) &&
    input.isOnline &&
    !input.isActing &&
    !input.proposalPending &&
    input.chainRead === "ready";
  // A dispatch or resend spends the CCIP fee before Celo can refuse, so it needs a
  // read that says the Safe can send this and Celo would take it. A requeue or a
  // cancel moves nothing.
  const block = input.transferBlock(disbursement);
  const sendable = block === null;
  const actions = selectSettlementActions({
    state: disbursement.state,
    isBatch: false,
    isBatchMember: disbursement.batchId !== null && disbursement.batchId !== 0n,
    kind: kindOf(disbursement.kind),
    sourcePaused: input.sourcePaused === true,
    canDispatchOrRetry: input.authority.canDispatchOrRetry && canAct,
    canRequeueOrCancel: input.authority.canRequeueOrCancel && canAct,
  });
  const celo = celoRecordOf(disbursement, input);
  const resendReason = selectResendReason(disbursement, celo, input);
  const resendSafe = resendReason === "no-celo-record";
  return {
    disbursement,
    display: selectDeliveryDisplay(disbursement, celo, input),
    celo,
    resendReason,
    retryable: disbursement.state === "FAILED",
    actions: {
      // LifecycleLib.dispatchDisbursement refuses a batched child; the batch
      // is dispatched as a whole through its own surface. A one-call payout
      // dispatches what it queues, so its rows never need a dispatch of their own.
      dispatch:
        !input.payInOneCall &&
        actions.dispatch &&
        sendable &&
        !(disbursement.batchId !== null && disbursement.batchId !== 0n),
      retry: actions.retrySameCommand && resendSafe && sendable,
      requeue: actions.startNewAttempt,
      cancel: actions.cancelIndividual,
    },
    retryBlocker:
      actions.retrySameCommand && resendSafe && block !== null ? fundingBlocker(block) : null,
  };
}

/** Where a steward checks a payout's CCIP message, by its id. */
export function ccipExplorerUrl(messageId: `0x${string}`): string {
  return `https://ccip.chain.link/msg/${messageId}`;
}
