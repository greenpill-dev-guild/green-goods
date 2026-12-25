import type { ItemRowTone } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import type {
  RequestRewardAct,
  RequestRewardBlock,
  RequestVoucherReward,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { IntlShape } from "react-intl";
import { shortAddress } from "../poolPresentation";

/** A request's TSV reward in the steward's words (PRD-1678): each step's label, state and why. */
type FormatMessage = IntlShape["formatMessage"];
type Badge = { label: string; tone: ItemRowTone };

export const ACT_LABEL: Record<RequestRewardAct, { id: string; defaultMessage: string }> = {
  attach: { id: "hub.garden.pool.requestReward.act.attach", defaultMessage: "Attach Reward" },
  approve: { id: "hub.garden.pool.requestReward.act.approve", defaultMessage: "Approve Terms" },
  freeze: { id: "hub.garden.pool.requestReward.act.freeze", defaultMessage: "Freeze Terms" },
  prepare: {
    id: "hub.garden.pool.requestReward.act.prepare",
    defaultMessage: "Prepare Distribution",
  },
  dispatch: {
    id: "hub.garden.pool.requestReward.act.dispatch",
    defaultMessage: "Dispatch to Gnosis",
  },
};

export const STEP_LABEL: Record<RequestRewardAct, { id: string; defaultMessage: string }> = {
  attach: { id: "hub.garden.pool.requestReward.step.attach", defaultMessage: "Reward attached" },
  approve: { id: "hub.garden.pool.requestReward.step.approve", defaultMessage: "Approved by TSV" },
  freeze: { id: "hub.garden.pool.requestReward.step.freeze", defaultMessage: "Frozen by creator" },
  prepare: {
    id: "hub.garden.pool.requestReward.step.prepare",
    defaultMessage: "Distribution prepared",
  },
  dispatch: { id: "hub.garden.pool.requestReward.step.dispatch", defaultMessage: "Sent to Gnosis" },
};

/** Why an act can't be taken, in the steward's words. */
export function blockMessage(
  reason: RequestRewardBlock,
  reward: RequestVoucherReward,
  formatMessage: FormatMessage
): string {
  const approver = shortAddress(reward.route.voucher.approver);
  const creator = shortAddress(reward.request.creator);
  switch (reason) {
    case "paused":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.paused",
        defaultMessage: "The reward module is paused.",
      });
    case "not-steward":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.notSteward",
        defaultMessage: "A steward of this pool takes this step.",
      });
    case "not-approver":
      return formatMessage(
        {
          id: "hub.garden.pool.requestReward.why.notApprover",
          defaultMessage: "The TSV approver ({account}) takes this step.",
        },
        { account: approver }
      );
    case "not-creator":
      return formatMessage(
        {
          id: "hub.garden.pool.requestReward.why.notCreator",
          defaultMessage: "The request’s creator ({account}) takes this step.",
        },
        { account: creator }
      );
    case "taken-up":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.takenUp",
        defaultMessage: "The request is already taken up, so its reward can’t change.",
      });
    case "frozen":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.frozen",
        defaultMessage: "The terms are frozen.",
      });
    case "no-terms":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.noTerms",
        defaultMessage: "Waits for a steward to attach the reward.",
      });
    case "not-reviewed":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.notReviewed",
        defaultMessage: "The attached terms don’t pay Tech and Sun’s TSV. Attach the reward again.",
      });
    case "approved":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.approved",
        defaultMessage: "Already approved.",
      });
    case "needs-approval":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.needsApproval",
        defaultMessage: "Waits for the TSV approver.",
      });
    case "not-fulfilled":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.notFulfilled",
        defaultMessage: "Waits until the request is completed.",
      });
    case "not-frozen":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.notFrozen",
        defaultMessage: "The terms weren’t frozen before take-up, so this request pays no TSV.",
      });
    case "prepared":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.prepared",
        defaultMessage: "Already prepared.",
      });
    case "not-prepared":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.notPrepared",
        defaultMessage: "Waits for the distribution to be prepared.",
      });
    case "on-the-way":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.onTheWay",
        defaultMessage: "Sent. Waiting for Gnosis to answer.",
      });
    case "delivered":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.delivered",
        defaultMessage: "Already delivered.",
      });
    case "no-fee-floor":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.noFeeFloor",
        defaultMessage: "The reward module has no fee reserve yet. Green Goods sets it.",
      });
    case "no-recognition":
      return formatMessage({
        id: "hub.garden.pool.requestReward.why.noRecognition",
        defaultMessage: "No contributor has recognized work to split the reward by.",
      });
  }
}

export function stepBadge(
  act: RequestRewardAct,
  reward: RequestVoucherReward,
  fm: FormatMessage
): Badge {
  const done = (
    label = fm({ id: "hub.garden.pool.requestReward.badge.done", defaultMessage: "Done" })
  ) => ({
    label,
    tone: "success" as const,
  });
  const notYet = {
    label: fm({ id: "hub.garden.pool.requestReward.badge.notYet", defaultMessage: "Not yet" }),
    tone: "neutral" as const,
  };
  const { terms, distribution } = reward;
  switch (act) {
    case "attach":
      return terms ? done() : notYet;
    case "approve":
      return terms?.approved ? done() : notYet;
    case "freeze":
      return terms?.frozen ? done() : notYet;
    case "prepare":
      return distribution ? done() : notYet;
    case "dispatch":
      if (!distribution || distribution.state === "prepared") return notYet;
      if (distribution.state === "failed")
        return {
          label: fm({ id: "hub.garden.pool.requestReward.badge.failed", defaultMessage: "Failed" }),
          tone: "warning",
        };
      return done(fm({ id: "hub.garden.pool.requestReward.badge.sent", defaultMessage: "Sent" }));
  }
}

/** Whether the dispatched reward arrived on Gnosis. */
export function arrival(
  reward: RequestVoucherReward,
  intl: IntlShape
): { badge: Badge; note?: string } {
  const { formatMessage: fm } = intl;
  const delivery = reward.delivery;
  const status = delivery?.status;
  if (!delivery || status === "preparing" || status === "after-work")
    return {
      badge: {
        label: fm({ id: "hub.garden.pool.requestReward.badge.notYet", defaultMessage: "Not yet" }),
        tone: "neutral",
      },
    };
  if (status === "received")
    return {
      badge: {
        label: fm({ id: "app.voucher.rw.s.received", defaultMessage: "Received" }),
        tone: "success",
      },
      note: delivery.receivedAt
        ? fm(
            { id: "hub.garden.pool.requestReward.arrivedOn", defaultMessage: "Arrived {date}" },
            { date: intl.formatDate(delivery.receivedAt * 1000, { dateStyle: "medium" }) }
          )
        : undefined,
    };
  if (status === "on-the-way")
    return {
      badge: {
        label: fm({ id: "app.voucher.rw.s.pending", defaultMessage: "On the way" }),
        tone: "info",
      },
    };
  if (status === "waiting")
    return {
      badge: {
        label: fm({ id: "app.voucher.rw.s.waiting", defaultMessage: "Waiting" }),
        tone: "warning",
      },
      note:
        delivery.shortOf === "allowance"
          ? fm({
              id: "hub.garden.pool.requestReward.shortAllowance",
              defaultMessage:
                "Tech and Sun’s reward allowance is too low. Raise it in Your Reserve.",
            })
          : fm({
              id: "hub.garden.pool.requestReward.shortReserve",
              defaultMessage: "Tech and Sun’s reserve holds too little TSV to pay it.",
            }),
    };
  if (status === "delayed")
    return {
      badge: {
        label: fm({ id: "app.voucher.rw.s.delayed", defaultMessage: "Delayed" }),
        tone: "warning",
      },
      note: fm({
        id: "hub.garden.pool.requestReward.delayed",
        defaultMessage: "Gnosis couldn’t pay it. A steward can dispatch it again.",
      }),
    };
  return {
    badge: {
      label: fm({ id: "app.voucher.wait.rewardUnavailable", defaultMessage: "Status unavailable" }),
      tone: "warning",
    },
  };
}
