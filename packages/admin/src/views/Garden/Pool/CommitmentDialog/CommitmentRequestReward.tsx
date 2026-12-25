import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type {
  CommitmentDialogController,
  RequestRewardAct,
  RequestRewardAvailability,
  RequestVoucherReward,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { useRequestVoucherReward } from "@green-goods/shared/hooks/admin-ui/pool/useCommitmentDialogController";
import type { Address } from "@green-goods/shared/types/domain";
import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import { AdminCardTitle } from "@/components/AdminCard";
import { FactValue } from "../VoucherActDialog";
import { voucherCount } from "../voucherPresentation";
import {
  ACT_LABEL,
  arrival,
  blockMessage,
  STEP_LABEL,
  stepBadge,
} from "./requestRewardPresentation";

/** A step's state, with its button under it: a 375px row has no room beside the state. */
function StepRow({
  step,
  label,
  value,
  action,
}: {
  step: RequestRewardAct | "arrival";
  label: ReactNode;
  value: ReactNode;
  action?: ReactNode;
}) {
  return (
    <FactRow
      data-step={step}
      label={label}
      value={
        <div className="flex flex-col items-start gap-2">
          <div>{value}</div>
          {action}
        </div>
      }
    />
  );
}

export interface CommitmentRequestRewardProps {
  reward: RequestVoucherReward | null;
  isReading: boolean;
  readFailed: boolean;
  availability: Record<RequestRewardAct, RequestRewardAvailability>;
  running: RequestRewardAct | null;
  isOnline: boolean;
  onRun: (act: RequestRewardAct) => void;
  onRecheck: () => void;
}

/**
 * A request's TSV reward (PRD-1678): attached, approved and frozen before take-up; prepared,
 * dispatched and arrived on Gnosis after completion. Each step shows its own state; its button
 * shows only to the account that takes it, and a step that can't go says why.
 */
export function CommitmentRequestReward({
  reward,
  isReading,
  readFailed,
  availability,
  running,
  isOnline,
  onRun,
  onRecheck,
}: CommitmentRequestRewardProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const title = (
    <AdminCardTitle as="h4" id="commitment-request-reward-title">
      {formatMessage({ id: "hub.garden.pool.requestReward.title", defaultMessage: "TSV Reward" })}
    </AdminCardTitle>
  );
  if (!reward) {
    if (isReading) return null;
    return (
      <section
        className="space-y-3 border-t border-stroke-soft pt-4"
        aria-labelledby="commitment-request-reward-title"
      >
        {title}
        <Alert variant="warning">
          {formatMessage({
            id: "hub.garden.pool.requestReward.unread",
            defaultMessage: "The reward can’t be read right now.",
          })}
        </Alert>
        <Button
          type="button"
          emphasis="secondary"
          size="compact"
          disabled={!isOnline}
          onClick={onRecheck}
        >
          {formatMessage({
            id: "hub.garden.pool.safeShares.checkAgain",
            defaultMessage: "Check Again",
          })}
        </Button>
      </section>
    );
  }
  const { voucher } = reward.route;
  const amount = reward.terms?.totalUnits ?? 20n * 10n ** BigInt(voucher.decimals);
  const row = (act: RequestRewardAct) => {
    const badge = stepBadge(act, reward, formatMessage);
    const allowed = availability[act];
    // A finished step needs no explanation; the badge says it.
    const note =
      !allowed.ok && badge.tone !== "success"
        ? blockMessage(allowed.reason, reward, formatMessage)
        : undefined;
    const retry = act === "dispatch" && reward.distribution?.state === "failed";
    return (
      <StepRow
        key={act}
        step={act}
        label={formatMessage(STEP_LABEL[act])}
        value={
          <FactValue
            value={
              <StatusBadge
                variant={badge.tone}
                size="sm"
                showIcon={false}
                className="whitespace-nowrap"
              >
                {badge.label}
              </StatusBadge>
            }
            note={note}
          />
        }
        action={
          allowed.ok ? (
            <Button
              type="button"
              emphasis="secondary"
              size="compact"
              disabled={!isOnline || (running !== null && running !== act)}
              loading={running === act}
              onClick={() => onRun(act)}
            >
              {retry
                ? formatMessage({
                    id: "hub.garden.pool.requestReward.act.dispatchAgain",
                    defaultMessage: "Dispatch Again",
                  })
                : formatMessage(ACT_LABEL[act])}
            </Button>
          ) : undefined
        }
      />
    );
  };
  const arrived = arrival(reward, intl);
  return (
    <section
      className="space-y-3 border-t border-stroke-soft pt-4"
      aria-labelledby="commitment-request-reward-title"
      aria-busy={running !== null}
    >
      {title}
      <p className="type-body text-text-sub">
        {formatMessage(
          {
            id: "hub.garden.pool.requestReward.summary",
            defaultMessage:
              "{count} {symbol} for this request’s contributors, paid on Gnosis from Tech and Sun’s reserve.",
          },
          { count: voucherCount(amount, voucher.decimals), symbol: voucher.symbol }
        )}
      </p>
      {readFailed ? (
        <Alert variant="warning">
          {formatMessage({
            id: "hub.garden.pool.requestReward.stale",
            defaultMessage: "The latest read failed; this may be out of date.",
          })}
        </Alert>
      ) : null}
      <h5 className="type-label-sm text-text-soft">
        {formatMessage({
          id: "hub.garden.pool.requestReward.before",
          defaultMessage: "Before take-up",
        })}
      </h5>
      <FactList frame="inset">{(["attach", "approve", "freeze"] as const).map(row)}</FactList>
      <h5 className="type-label-sm text-text-soft">
        {formatMessage({
          id: "hub.garden.pool.requestReward.after",
          defaultMessage: "After completion",
        })}
      </h5>
      <FactList frame="inset">
        {(["prepare", "dispatch"] as const).map(row)}
        <StepRow
          step="arrival"
          label={formatMessage({
            id: "hub.garden.pool.requestReward.step.arrival",
            defaultMessage: "Arrived on Gnosis",
          })}
          value={
            <FactValue
              value={
                <StatusBadge
                  variant={arrived.badge.tone}
                  size="sm"
                  showIcon={false}
                  className="whitespace-nowrap"
                >
                  {arrived.badge.label}
                </StatusBadge>
              }
              note={arrived.note}
            />
          }
          action={
            reward.distribution ? (
              <Button
                type="button"
                emphasis="tertiary"
                size="compact"
                disabled={!isOnline}
                onClick={onRecheck}
              >
                {formatMessage({
                  id: "hub.garden.pool.safeShares.checkAgain",
                  defaultMessage: "Check Again",
                })}
              </Button>
            ) : undefined
          }
        />
      </FactList>
    </section>
  );
}

/** The connected section: reads the reward and sends each act from the viewer's wallet. */
export function CommitmentRequestRewardSection({
  garden,
  dialog,
}: {
  garden: Address;
  dialog: CommitmentDialogController;
}) {
  const { formatMessage } = useIntl();
  const view = useRequestVoucherReward({
    chainId: dialog.chainId,
    garden,
    commitment: dialog.commitment,
    contributors: dialog.detail?.contributors,
    isSteward: dialog.isLocalSteward,
  });
  if (!view) return null;
  return (
    <CommitmentRequestReward
      reward={view.reward}
      isReading={view.isReading}
      readFailed={view.readFailed}
      availability={view.availability}
      running={view.running}
      isOnline={dialog.isOnline}
      onRecheck={view.refetch}
      onRun={(act) => {
        view.run(act).then(
          () =>
            toastService.success({
              message: formatMessage({
                id: "hub.garden.pool.requestReward.sent",
                defaultMessage: "Sent. The reward’s steps will update shortly.",
              }),
            }),
          // The hook's error handler already logged it and showed the failure toast.
          () => undefined
        );
      }}
    />
  );
}
