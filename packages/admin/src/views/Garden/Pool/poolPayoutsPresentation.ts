import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { parseAndFormatError } from "@green-goods/shared/utils/errors/contract-errors";
import type { IntlShape } from "react-intl";
import { blockerMessage } from "./CommitmentDialog/commitmentSettlementPresentation";

type PoolPayouts = PoolConsoleController["payouts"];
export type PayoutPlan = Awaited<ReturnType<PoolPayouts["prepare"]>>;
type PayoutRun = NonNullable<PoolPayouts["run"]>;
type PayoutCall = PayoutRun["calls"][number];

/** Why a ticked promise is left out of the payment, and where it is paid instead. */
export function skipMessage(
  skip: PayoutPlan["skipped"][number],
  { formatMessage }: IntlShape
): string {
  switch (skip.reason) {
    case "too-many-payouts":
      return formatMessage(
        {
          id: "hub.garden.pool.payouts.skip.tooMany",
          defaultMessage:
            "Has {count} payouts, more than one signature carries. Pay it step by step from its own page.",
        },
        { count: skip.payouts }
      );
    case "nothing-to-pay":
      return formatMessage({
        id: "hub.garden.pool.payouts.skip.nothing",
        defaultMessage: "Nothing is left to send. Its page shows where it stands.",
      });
    case "unread":
      return formatMessage({
        id: "hub.garden.pool.payouts.skip.unread",
        defaultMessage: "Couldn't be read just now. Try again, or pay it from its own page.",
      });
  }
}

/** Why a call didn't go out: what the paying Safe can't send, or what the wallet or chain said. */
function failureReason(call: PayoutCall, intl: IntlShape): string {
  if (call.blocker) return blockerMessage(call.blocker, intl);
  const { message, parsed } = parseAndFormatError(call.error);
  return parsed.messageKey
    ? intl.formatMessage({ id: parsed.messageKey, defaultMessage: message }, parsed.messageValues)
    : message;
}

const promisesIn = (calls: readonly PayoutCall[], status: PayoutCall["status"]) =>
  calls
    .filter((call) => call.status === status)
    .reduce((sum, call) => sum + call.commitmentIds.length, 0);

/**
 * Where a run stands: what went out, what waits on the Safe's other signers, and why the
 * remaining calls stopped.
 */
export function runStatusText(run: PayoutRun, intl: IntlShape): string | null {
  const { formatMessage } = intl;
  const sent = promisesIn(run.calls, "sent");
  const proposed = promisesIn(run.calls, "proposed");
  const failed = run.calls.find((call) => call.status === "failed");
  const progress = run.calls.some((call) => call.status === "still-confirming")
    ? formatMessage(
        {
          id: "hub.garden.pool.payouts.stillConfirming",
          defaultMessage:
            "{sent, plural, =0 {} one {# promise was sent. } other {# promises were sent. }} The next payment may still go through. Check the original payment before starting another batch.",
        },
        { sent }
      )
    : failed
      ? formatMessage(
          {
            id: "hub.garden.pool.payouts.failed",
            defaultMessage:
              "{sent, plural, =0 {Nothing was sent.} one {# promise was sent.} other {# promises were sent.}} The next payment didn't go out: {reason} It and the rest still wait here, and nothing already sent goes out twice.",
          },
          { sent, reason: failureReason(failed, intl) }
        )
      : run.done
        ? sent > 0
          ? formatMessage(
              {
                id: "hub.garden.pool.payouts.sent",
                defaultMessage:
                  "{sent, plural, one {# payout is} other {# payouts are}} on the way to Celo. Each promise's page shows its delivery.",
              },
              { sent }
            )
          : null
        : formatMessage(
            {
              id: "hub.garden.pool.payouts.sending",
              defaultMessage:
                "Sending: signature {current} of {total}. Keep this page open until they are all sent.",
            },
            {
              current: Math.min(
                run.calls.filter((call) => call.status !== "waiting").length,
                run.calls.length
              ),
              total: run.calls.length,
            }
          );
  const waiting =
    proposed > 0
      ? formatMessage(
          {
            id: "hub.garden.pool.payouts.proposed",
            defaultMessage:
              "{count, plural, one {# promise waits} other {# promises wait}} for your Safe's other signers; each goes to Celo once they approve it.",
          },
          { count: proposed }
        )
      : null;
  return [progress, waiting].filter(Boolean).join(" ") || null;
}
