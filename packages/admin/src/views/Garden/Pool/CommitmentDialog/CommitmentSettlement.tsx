import type { Address } from "@green-goods/shared/types/domain";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { SETTLEMENT_ENABLED } from "@green-goods/shared/config/app";
import type {
  CommitmentDialogController,
  CommitmentSettlementController,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { useCommitmentSettlementController } from "@green-goods/shared/hooks/admin-ui/pool/useCommitmentSettlementController";
import type { SettlementNextAction } from "@green-goods/shared/modules/commitment-pooling/settlement-workflow";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import { RiRefreshLine } from "@remixicon/react";
import { formatEther } from "viem";
import { type ReactNode, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCardTitle } from "@/components/AdminCard";
import { AdminConfirmDialog } from "@/components/AdminDialog";
import { getBlockExplorer } from "@green-goods/shared/utils/blockchain/chain-registry";
import { formatGdollar, shortAddress } from "../poolFundingPresentation";
import { CommitmentSettlementDisbursements } from "./CommitmentSettlementDisbursements";
import { CommitmentSettlementFacts } from "./CommitmentSettlementFacts";
import { CommitmentUsdcSharesSection } from "./CommitmentUsdcShares";
import {
  actionLabel,
  actionStep,
  blockerMessage,
  eligibilityMessage,
  stepChip,
  stepLabel,
} from "./commitmentSettlementPresentation";

type Tone = "garden" | "review" | "community";

export interface CommitmentSettlementProps {
  settlement: CommitmentSettlementController;
  tone: Tone;
  target?: ReactNode;
}

/** Whether the inspector shows the payout section for this record at all. */
export function showsSettlement(
  commitment: Pick<CommitmentReadModel, "onchainState" | "considerationRail" | "payoutPlanId">
): boolean {
  return (
    SETTLEMENT_ENABLED &&
    ((commitment.onchainState === "FULFILLED" &&
      commitment.considerationRail === "CELO_SETTLEMENT") ||
      Boolean(commitment.payoutPlanId))
  );
}

/** The inspector's mount point: reads through the shared controller, renders the section. */
export function CommitmentSettlementSection({
  chainId,
  commitment,
  detail,
  tone,
  target,
}: {
  chainId: number;
  commitment: CommitmentReadModel;
  detail: CommitmentDialogController["detail"];
  tone: Tone;
  target?: ReactNode;
}) {
  return SETTLEMENT_ENABLED ? (
    <EnabledCommitmentSettlementSection
      chainId={chainId}
      commitment={commitment}
      detail={detail}
      tone={tone}
      target={target}
    />
  ) : null;
}

function EnabledCommitmentSettlementSection({
  chainId,
  commitment,
  detail,
  tone,
  target,
}: {
  chainId: number;
  commitment: CommitmentReadModel;
  detail: CommitmentDialogController["detail"];
  tone: Tone;
  target?: ReactNode;
}) {
  const settlement = useCommitmentSettlementController({ chainId, commitment, detail });
  return (
    <>
      <CommitmentSettlement settlement={settlement} tone={tone} target={target} />
      <CommitmentUsdcSharesSection commitment={commitment} settlement={settlement} />
    </>
  );
}

/**
 * The G$ payout for one fulfilled, priced commitment (settlement-spec §3.1.3):
 * who pays whom how much, whether the destination and route are ready, the
 * module's own sequence with its current step, and the one act the module
 * accepts next behind an explicit review. Every fact and every step comes from
 * the chain read the controller performs before and after each transaction.
 */
export function CommitmentSettlement({ settlement, tone, target }: CommitmentSettlementProps) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const [review, setReview] = useState<SettlementNextAction | null>(null);
  const { workflow, eligibility } = settlement;
  const who = (address: Address) => shortAddress(address);

  const runAction = async (action: SettlementNextAction) => {
    const hash = await (action.kind === "pay"
      ? settlement.acts.pay()
      : action.kind === "create-plan"
        ? settlement.acts.createPlan()
        : action.kind === "finalize-plan"
          ? settlement.acts.finalizePlan()
          : action.kind === "prepare-beneficiary"
            ? settlement.acts.prepareBeneficiary()
            : action.kind === "prepare-contributor"
              ? settlement.acts.prepareContributor(action.contributor)
              : settlement.acts.dispatch(action.disbursementId));
    // The panel's status line says whether it landed or is waiting on a Safe.
    toastService.success({
      title: formatMessage({
        id: "hub.garden.pool.settlement.toast.sent",
        defaultMessage: "Settlement step sent",
      }),
      message: `${actionStep(action, intl)} · ${hash.slice(0, 10)}…`,
    });
  };

  const reviewRecipient = (action: SettlementNextAction) => {
    if (action.kind === "prepare-contributor") return who(action.contributor);
    if (settlement.kind === "GARDEN_BENEFICIARY" && settlement.beneficiaryAccount) {
      return who(settlement.beneficiaryAccount.account);
    }
    return formatMessage(
      {
        id: "hub.garden.pool.settlement.fact.recipientMembers",
        defaultMessage: "{count, plural, one {# contributor} other {# contributors}}",
      },
      { count: settlement.rows.length }
    );
  };

  // When the disbursement card below already owns its Dispatch control, omit the duplicate
  // standalone nextAction button so the dispatch step shows one control for one act.
  const candidateAction = workflow.nextAction;
  const nextAction =
    candidateAction?.kind === "dispatch" &&
    workflow.disbursements.some(
      (row) =>
        row.disbursement.disbursementId === candidateAction.disbursementId && row.actions.dispatch
    )
      ? null
      : candidateAction;
  const currentStep = workflow.steps.find((step) => step.status === "current");

  return (
    <section
      className="space-y-3 border-t border-stroke-soft pt-4"
      aria-labelledby="commitment-settlement-title"
      data-component="CommitmentSettlement"
      data-state={workflow.complete ? "complete" : (workflow.currentStep ?? "idle")}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <AdminCardTitle as="h4" id="commitment-settlement-title">
            {formatMessage({
              id: "hub.garden.pool.settlement.title",
              defaultMessage: "G$ Payout",
            })}
          </AdminCardTitle>
          <p className="mt-1 type-body text-text-soft">
            {settlement.payInOneCall
              ? formatMessage({
                  id: "hub.garden.pool.settlement.descriptionOneCall",
                  defaultMessage:
                    "Paid from the paying garden's Celo Safe in one transaction. Celo usually confirms it within about 40 minutes.",
                })
              : formatMessage({
                  id: "hub.garden.pool.settlement.description",
                  defaultMessage:
                    "Paid from the paying garden's Celo Safe in the order the settlement module accepts: plan, finalize, prepare, dispatch, acknowledgment.",
                })}
          </p>
        </div>
        {workflow.complete ? (
          <StatusBadge variant="success" size="sm">
            {formatMessage({
              id: "hub.garden.pool.settlement.complete",
              defaultMessage: "Payout complete",
            })}
          </StatusBadge>
        ) : null}
      </div>

      {!eligibility.eligible ? (
        <Alert variant="info">
          {eligibility.blockers.map((blocker) => eligibilityMessage(blocker, intl)).join(" ")}
        </Alert>
      ) : (
        <>
          <CommitmentSettlementFacts settlement={settlement} />

          {settlement.chainRead === "failed" ? (
            <Alert
              variant="error"
              action={
                <Button
                  type="button"
                  emphasis="tertiary"
                  size="compact"
                  leadingIcon={<RiRefreshLine className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => void settlement.refetch()}
                >
                  {formatMessage({
                    id: "hub.garden.pool.settlement.retry",
                    defaultMessage: "Read Again",
                  })}
                </Button>
              }
            >
              {formatMessage({
                id: "hub.garden.pool.settlement.readError",
                defaultMessage: "Couldn't read the settlement module",
              })}
            </Alert>
          ) : null}

          <ol
            className="space-y-1"
            aria-label={formatMessage({
              id: "hub.garden.pool.settlement.steps",
              defaultMessage: "Sequence",
            })}
            data-testid="settlement-steps"
          >
            {workflow.steps.map((step) => {
              const chip = stepChip(step, intl);
              return (
                <li
                  key={step.id}
                  className="flex items-center justify-between gap-3 type-body"
                  data-step={step.id}
                  data-status={step.status}
                >
                  <span
                    className={step.status === "upcoming" ? "text-text-soft" : "text-text-strong"}
                  >
                    {stepLabel(step.id, intl)}
                  </span>
                  <StatusBadge variant={chip.variant} size="sm">
                    {chip.label}
                  </StatusBadge>
                </li>
              );
            })}
          </ol>

          {currentStep && workflow.blockers.length > 0 ? (
            <Alert
              variant="warning"
              title={formatMessage({
                id: "hub.garden.pool.settlement.blocked.title",
                defaultMessage: "Why this cannot run yet",
              })}
            >
              <ul className="list-disc space-y-1 pl-4" data-testid="settlement-blockers">
                {workflow.blockers.map((blocker) => (
                  <li key={blocker}>{blockerMessage(blocker, intl)}</li>
                ))}
              </ul>
            </Alert>
          ) : null}

          {settlement.lastAct ? (
            <p
              className={
                settlement.lastAct.phase === "failed"
                  ? "type-meta text-error-dark"
                  : "type-meta text-text-soft"
              }
              role="status"
              data-testid="settlement-act-status"
              data-phase={settlement.lastAct.phase}
            >
              {settlement.lastAct.phase === "signing"
                ? formatMessage({
                    id: "hub.garden.pool.settlement.status.signing",
                    defaultMessage:
                      "Waiting for the wallet to sign and the transaction to confirm…",
                  })
                : settlement.lastAct.phase === "confirmed"
                  ? formatMessage({
                      id: "hub.garden.pool.settlement.status.confirmed",
                      defaultMessage: "Confirmed on chain. Settlement state was read back.",
                    })
                  : settlement.lastAct.phase === "proposed"
                    ? formatMessage({
                        id: "hub.garden.pool.settlement.status.proposed",
                        defaultMessage:
                          "Sent to your Safe. This step reopens once the chain shows it ran.",
                      })
                    : settlement.lastAct.phase === "still-confirming"
                      ? formatMessage(SEND_STAGE_WORDS["still-confirming"].detail!)
                      : formatMessage({
                          id: "hub.garden.pool.settlement.status.failed",
                          defaultMessage:
                            "The transaction failed or was rejected. Nothing changed on chain.",
                        })}
              {settlement.lastAct.hash ? (
                <>
                  {" "}
                  <a
                    href={`${getBlockExplorer(settlement.chainId)}/tx/${settlement.lastAct.hash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2"
                    data-testid="settlement-act-tx"
                  >
                    {formatMessage({
                      id: "hub.garden.pool.settlement.link.source",
                      defaultMessage: "Arbitrum transaction",
                    })}
                  </a>
                </>
              ) : null}
            </p>
          ) : null}

          {settlement.lastAct?.phase === "proposed" ||
          settlement.lastAct?.phase === "still-confirming" ? (
            <div className="flex justify-end">
              <Button
                type="button"
                emphasis="tertiary"
                size="compact"
                leadingIcon={<RiRefreshLine className="h-4 w-4" aria-hidden="true" />}
                onClick={() => void settlement.refetch()}
              >
                {formatMessage({
                  id: "hub.garden.pool.settlement.retry",
                  defaultMessage: "Read Again",
                })}
              </Button>
            </div>
          ) : null}

          {nextAction ? (
            <div className="flex justify-end">
              <Button
                type="button"
                emphasis="primary"
                size="compact"
                onClick={() => setReview(nextAction)}
                disabled={settlement.isActing}
                loading={settlement.isActing}
              >
                {actionLabel(nextAction, intl, who)}
              </Button>
            </div>
          ) : null}

          <CommitmentSettlementDisbursements settlement={settlement} tone={tone} target={target} />
        </>
      )}

      <AdminConfirmDialog
        isOpen={review !== null}
        onClose={() => setReview(null)}
        tone={tone}
        variant="warning"
        title={formatMessage({
          id: "hub.garden.pool.settlement.review.title",
          defaultMessage: "Review Before Sending",
        })}
        target={target}
        description={
          review?.kind === "pay"
            ? formatMessage(
                {
                  id: "hub.garden.pool.settlement.review.payBody",
                  defaultMessage:
                    "Pay {amount} from {payer} in one transaction. Celo usually confirms it within about 40 minutes.",
                },
                {
                  amount: formatGdollar(
                    settlement.paymentLines.reduce((sum, line) => sum + line.amount, 0n),
                    locale
                  ),
                  payer: settlement.payerAccount ? who(settlement.payerAccount.account) : "—",
                }
              )
            : review
              ? formatMessage(
                  {
                    id: "hub.garden.pool.settlement.review.body",
                    defaultMessage:
                      "{step} for {amount} from {payer} to {recipient}. One transaction; the chain is read back after it confirms.",
                  },
                  {
                    step: actionStep(review, intl),
                    amount: formatGdollar(settlement.declaredAmount, locale),
                    payer: settlement.payerAccount ? who(settlement.payerAccount.account) : "—",
                    recipient: reviewRecipient(review),
                  }
                )
              : undefined
        }
        confirmLabel={formatMessage({
          id: "hub.garden.pool.settlement.review.confirm",
          defaultMessage: "Send Transaction",
        })}
        cancelLabel={formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" })}
        isLoading={settlement.isActing}
        onConfirm={async () => {
          if (!review) return;
          await runAction(review);
          setReview(null);
        }}
        onError={() => setReview(null)}
      >
        {review?.kind === "pay" ? <PaymentReviewFacts settlement={settlement} /> : null}
      </AdminConfirmDialog>
    </section>
  );
}

/**
 * What a Pay sends and costs, before the steward confirms it: each recipient and amount, the gas
 * their own wallet pays on Arbitrum (sponsored for a passkey), and the cross-chain fee, which the
 * settlement module pays from its reserve.
 */
function PaymentReviewFacts({ settlement }: { settlement: CommitmentSettlementController }) {
  const { formatMessage, locale } = useIntl();
  const fee = settlement.paymentFee;
  const networkFee = fee.sponsored
    ? formatMessage({
        id: "hub.garden.pool.settlement.review.feeSponsored",
        defaultMessage: "Sponsored by Green Goods",
      })
    : fee.wei !== null
      ? formatMessage(
          {
            id: "hub.garden.pool.settlement.review.feeEstimate",
            defaultMessage: "About {amount} ETH",
          },
          { amount: Number(formatEther(fee.wei)).toPrecision(2) }
        )
      : formatMessage({
          id: "hub.garden.pool.settlement.review.feeInWallet",
          defaultMessage: "Shown in your wallet",
        });
  return (
    <FactList frame="inset" data-testid="settlement-pay-review">
      {settlement.paymentLines.map((line, index) => (
        <FactRow
          key={`${line.recipient ?? "unknown"}-${index}`}
          label={
            line.recipient
              ? shortAddress(line.recipient)
              : formatMessage({
                  id: "hub.garden.pool.settlement.review.recipientPending",
                  defaultMessage: "Recipient set by the plan",
                })
          }
          valueTitle={line.recipient ?? undefined}
          value={formatGdollar(line.amount, locale)}
        />
      ))}
      <FactRow
        label={formatMessage({
          id: "hub.garden.pool.settlement.review.networkFee",
          defaultMessage: "Your network fee on Arbitrum",
        })}
        value={networkFee}
      />
      <FactRow
        label={formatMessage({
          id: "hub.garden.pool.settlement.review.crossChainFee",
          defaultMessage: "Cross-chain fee to Celo",
        })}
        value={formatMessage({
          id: "hub.garden.pool.settlement.review.crossChainFeePaid",
          defaultMessage: "Paid by Green Goods",
        })}
      />
    </FactList>
  );
}
