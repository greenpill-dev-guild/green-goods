/**
 * Settlement workflow selectors
 *
 * The steward's payout read as what the settlement module accepts next. Once
 * the module takes a whole payout as one call (`payCommitments`), that is one
 * step: pay, then Celo's delivery. Before then it is the module's own
 * sequence: create the plan (with the default contributor split), finalize,
 * prepare the child disbursement, dispatch it, wait for the Celo
 * acknowledgement. Every step says whether it is done, current, pending on
 * something already in flight, or still ahead, and names the chain gate behind
 * each real blocker, so the admin never offers a call the module would refuse
 * and never recreates a plan the chain already holds —
 * `payoutPlanOfCommitment` is the parent pointer and it is never cleared
 * (settlement-spec §3.1.3).
 *
 * Pure: everything here derives from chain reads and the reader's authority.
 *
 * @module modules/commitment-pooling/settlement-workflow
 */

import { disbursementView, fundingBlocker } from "./settlement-delivery";
import type {
  SettlementActionBlocker,
  SettlementChainDisbursement,
  SettlementChainPlan,
  SettlementChainRow,
  SettlementDisbursementView,
  SettlementNextAction,
  SettlementStep,
  SettlementStepId,
  SettlementWorkflow,
  SettlementWorkflowInput,
} from "./settlement-workflow-types";

export type * from "./settlement-workflow-types";
export * from "./settlement-eligibility";
export {
  ccipExplorerUrl,
  DEFAULT_DELAY_AFTER_SECONDS,
  DEFAULT_RESEND_AFTER_SECONDS,
  selectDeliveryDisplay,
  selectResendReason,
} from "./settlement-delivery";

function unique(blockers: readonly SettlementActionBlocker[]): SettlementActionBlocker[] {
  return [...new Set(blockers)];
}

/** What stops any step from here: the reader's connection, wallet and the module read. */
function connectionBlockers(input: SettlementWorkflowInput): SettlementActionBlocker[] {
  const blockers: SettlementActionBlocker[] = [];
  if (input.chainRead === "failed") blockers.push("chain-read-failed");
  if (!input.authority.viewer) blockers.push("wallet-disconnected");
  if (!input.isOnline) blockers.push("offline");
  return blockers;
}

/**
 * Something already in flight decides the current step: a send the wallet is signing or the
 * chain is confirming, a Safe proposal, or the first module read. That is pending, not blocked.
 */
function isInFlight(input: SettlementWorkflowInput): boolean {
  return input.isActing || input.proposalPending || input.chainRead === "pending";
}

/**
 * What a step sent from here would change on chain, to tell when a Safe proposal
 * has run. The read's own time and the module-wide switches are left out.
 */
export function settlementProgressKey(chain: {
  payoutPlanId: bigint | null;
  plan: SettlementChainPlan | null;
  rows: readonly SettlementChainRow[];
  disbursements: readonly SettlementChainDisbursement[];
}): string {
  return JSON.stringify(
    [chain.payoutPlanId, chain.plan, chain.rows, chain.disbursements],
    (_key, value) => (typeof value === "bigint" ? value.toString() : value)
  );
}

function stewardBlockers(input: SettlementWorkflowInput): SettlementActionBlocker[] {
  return input.authority.isPayerSteward ? [] : ["missing-payer-steward"];
}

function accountBlockers(input: SettlementWorkflowInput): SettlementActionBlocker[] {
  const blockers: SettlementActionBlocker[] = [];
  if (input.payerAccountActive === false) blockers.push("payer-account-inactive");
  if (input.kind === "GARDEN_BENEFICIARY" && input.beneficiaryAccountActive === false) {
    blockers.push("beneficiary-account-inactive");
  }
  return blockers;
}

function pausedBlockers(input: SettlementWorkflowInput): SettlementActionBlocker[] {
  return input.sourcePaused === true ? ["source-paused"] : [];
}

function deliveryBlockers(input: SettlementWorkflowInput): SettlementActionBlocker[] {
  return input.kind === "CONTRIBUTOR_CONSIDERATION" && input.gardenerDeliveryEnabled !== true
    ? ["gardener-delivery-disabled"]
    : [];
}

/** A step's status and blockers: pending while something in flight decides it. */
function stepOf(
  id: SettlementStepId,
  input: SettlementWorkflowInput,
  state: "done" | "current" | "upcoming",
  blockers: readonly SettlementActionBlocker[]
): SettlementStep {
  if (state !== "current") return { id, status: state, blockers: [] };
  if (isInFlight(input)) return { id, status: "pending", blockers: [] };
  return { id, status: "current", blockers: unique(blockers) };
}

interface PlanProgress {
  nothingPayable: boolean;
  prepared: boolean;
  unpreparedRow: SettlementChainRow | undefined;
}

function planProgress(input: SettlementWorkflowInput): PlanProgress {
  const { plan, kind } = input;
  // A finalized contributor plan with nothing payable completed locally at
  // finalization (settlement-spec §3.1.3); there is nothing to prepare.
  const nothingPayable =
    kind === "CONTRIBUTOR_CONSIDERATION" &&
    Boolean(plan?.finalized) &&
    plan?.payablePayoutCount === 0;
  const prepared =
    nothingPayable ||
    (kind === "GARDEN_BENEFICIARY"
      ? plan?.beneficiaryDisbursementId !== null &&
        plan?.beneficiaryDisbursementId !== undefined &&
        plan.beneficiaryDisbursementId !== 0n
      : Boolean(
          plan && plan.payablePayoutCount > 0 && plan.preparedPayoutCount >= plan.payablePayoutCount
        ));
  const unpreparedRow = input.rows.find(
    (row) => row.amount > 0n && (row.disbursementId === null || row.disbursementId === 0n)
  );
  return { nothingPayable, prepared, unpreparedRow };
}

function acknowledgementStep(
  views: readonly SettlementDisbursementView[],
  nothingPayable: boolean
): SettlementStep {
  const states = views.map((view) => view.disbursement.state);
  const allConfirmed = states.length > 0 && states.every((state) => state === "CONFIRMED");
  const anyDispatched = states.some((state) => state === "DISPATCHED");
  // Waiting on Celo is in flight by nature; it never blocks and never reads as blocked.
  const status = nothingPayable || allConfirmed ? "done" : anyDispatched ? "pending" : "upcoming";
  return { id: "acknowledgement", status, blockers: [] };
}

function workflowOf(
  input: SettlementWorkflowInput,
  steps: SettlementStep[],
  views: SettlementDisbursementView[],
  nextAction: SettlementNextAction | null,
  nothingPayable: boolean
): SettlementWorkflow {
  const currentStep = steps.find((step) => step.status === "current" || step.status === "pending");
  return {
    inFlight: isInFlight(input),
    steps,
    currentStep: currentStep?.id ?? null,
    nextAction:
      currentStep?.status === "current" && !currentStep.blockers.length ? nextAction : null,
    blockers: currentStep?.status === "current" ? currentStep.blockers : [],
    disbursements: views,
    complete: input.plan?.status === "COMPLETE" || nothingPayable,
  };
}

/**
 * One call pays the rest of the payout: it creates and finalizes the plan as needed, prepares every
 * payable payout and dispatches what is queued. Its gates are the union of the steps it runs.
 */
function selectOneCallWorkflow(input: SettlementWorkflowInput): SettlementWorkflow {
  const { plan } = input;
  const { nothingPayable, prepared } = planProgress(input);
  const views = input.disbursements.map((disbursement) => disbursementView(disbursement, input));
  const anyQueued = views.some(
    (view) =>
      view.disbursement.state === "QUEUED" &&
      (view.disbursement.batchId === null || view.disbursement.batchId === 0n)
  );
  const toPay = !nothingPayable && (!plan || !plan.finalized || !prepared || anyQueued);
  const payBlockers = toPay
    ? [
        ...connectionBlockers(input),
        ...stewardBlockers(input),
        ...accountBlockers(input),
        ...pausedBlockers(input),
        ...deliveryBlockers(input),
        ...(!plan && input.kind === "CONTRIBUTOR_CONSIDERATION" && input.recognitionReady !== true
          ? (["recognition-unready"] as const)
          : []),
        ...(input.paymentBlock ? [fundingBlocker(input.paymentBlock)] : []),
      ]
    : [];
  const steps = [
    stepOf(
      "pay",
      input,
      toPay ? "current" : views.length || nothingPayable ? "done" : "upcoming",
      payBlockers
    ),
    acknowledgementStep(views, nothingPayable),
  ];
  return workflowOf(input, steps, views, { kind: "pay" }, nothingPayable);
}

/**
 * The whole sequence for one commitment. Each gate mirrors PlanLib and
 * LifecycleLib: creation needs the payer's steward and an active payer (and,
 * for a beneficiary plan, an active beneficiary) account; finalization needs
 * the same steward and accounts; preparation adds the unpaused source and,
 * for contributor rows only, `gardenerDeliveryEnabled`; dispatch is the
 * settlement operator's act and stops while the source is paused.
 */
export function selectSettlementWorkflow(input: SettlementWorkflowInput): SettlementWorkflow {
  if (input.payInOneCall) return selectOneCallWorkflow(input);
  const base = connectionBlockers(input);
  const { plan, kind } = input;
  const { nothingPayable, prepared, unpreparedRow } = planProgress(input);
  const steps: SettlementStep[] = [];

  steps.push(
    stepOf("create-plan", input, plan ? "done" : "current", [
      ...base,
      ...stewardBlockers(input),
      ...accountBlockers(input),
      ...(kind === "CONTRIBUTOR_CONSIDERATION" && input.recognitionReady !== true
        ? (["recognition-unready"] as const)
        : []),
    ])
  );
  if (kind === "CONTRIBUTOR_CONSIDERATION") {
    // The module writes the recognition-weighted default vector at creation,
    // so the split is settled the moment the plan exists.
    steps.push({ id: "contributor-split", status: plan ? "done" : "upcoming", blockers: [] });
  }
  steps.push(
    stepOf("finalize-plan", input, !plan ? "upcoming" : plan.finalized ? "done" : "current", [
      ...base,
      ...stewardBlockers(input),
      ...accountBlockers(input),
    ])
  );
  steps.push(
    stepOf("prepare-payout", input, !plan?.finalized ? "upcoming" : prepared ? "done" : "current", [
      ...base,
      ...stewardBlockers(input),
      ...pausedBlockers(input),
      ...accountBlockers(input),
      ...deliveryBlockers(input),
    ])
  );

  const views = input.disbursements.map((disbursement) => disbursementView(disbursement, input));
  const states = views.map((view) => view.disbursement.state);
  const anyToDispatch = states.some((state) => state === "QUEUED" || state === "FAILED");
  const fundingBlockers = views.flatMap((view): SettlementActionBlocker[] => {
    if (view.disbursement.state !== "QUEUED") return [];
    const block = input.transferBlock(view.disbursement);
    return block === null ? [] : [fundingBlocker(block)];
  });
  steps.push(
    stepOf(
      "dispatch",
      input,
      nothingPayable
        ? "done"
        : !prepared
          ? "upcoming"
          : anyToDispatch
            ? "current"
            : states.length > 0
              ? "done"
              : "upcoming",
      [
        ...base,
        ...(input.authority.canDispatchOrRetry ? [] : (["missing-operator"] as const)),
        ...pausedBlockers(input),
        ...fundingBlockers,
      ]
    )
  );
  steps.push(acknowledgementStep(views, nothingPayable));

  const queued = views.find(
    (view) => view.disbursement.state === "QUEUED" && view.actions.dispatch
  );
  const current = steps.find((step) => step.status === "current");
  let nextAction: SettlementNextAction | null = null;
  switch (current?.id) {
    case "create-plan":
      nextAction = { kind: "create-plan" };
      break;
    case "finalize-plan":
      if (plan) nextAction = { kind: "finalize-plan", payoutPlanId: plan.payoutPlanId };
      break;
    case "prepare-payout":
      if (plan && kind === "GARDEN_BENEFICIARY") {
        nextAction = { kind: "prepare-beneficiary", payoutPlanId: plan.payoutPlanId };
      } else if (plan && unpreparedRow) {
        nextAction = {
          kind: "prepare-contributor",
          payoutPlanId: plan.payoutPlanId,
          contributor: unpreparedRow.contributor,
        };
      }
      break;
    case "dispatch":
      if (queued) {
        nextAction = { kind: "dispatch", disbursementId: queued.disbursement.disbursementId };
      }
      break;
    default:
      break;
  }
  return workflowOf(input, steps, views, nextAction, nothingPayable);
}
