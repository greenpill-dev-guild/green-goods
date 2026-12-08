import { Alert } from "@green-goods/shared/components/Alert";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatTile } from "@green-goods/shared/components/Cards/StatTile";
import type { SheetActionsProps } from "@green-goods/shared/components/Dialog/SheetActions";
import type {
  IssuerSafeThreshold,
  VoucherIssuerReserve,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { RefObject } from "react";
import { useIntl } from "react-intl";
import { AdminDialog, type AdminDialogProps } from "@/components/AdminDialog";
import { FactValue, WithPerson } from "./VoucherActDialog";
import { voucherCount } from "./voucherPresentation";
import { buildReserveFacts, reserveWaitingBody } from "./voucherReserveFacts";

export interface VoucherReserveDetailsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reserve: VoucherIssuerReserve;
  safe: IssuerSafeThreshold | undefined;
  awardAvailable: boolean;
  disabled: boolean;
  tone?: AdminDialogProps["tone"];
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  onRaiseAllowance: () => void;
  onAward: () => void;
}

/**
 * Medium (672px) Reserve Details dialog (Dialog-Details.dc.html, kind="reserve"):
 * holds the live reserve card's three stats, waiting-reward alert, and full fact
 * list (allowance, ceiling, service terms, approvals, issuer cap).
 */
export function VoucherReserveDetailsDialog({
  open,
  onOpenChange,
  reserve,
  safe,
  awardAvailable,
  disabled,
  tone = "garden",
  returnFocusRef,
  onRaiseAllowance,
  onAward,
}: VoucherReserveDetailsDialogProps) {
  const { formatMessage } = useIntl();
  const { issuer, allowance, waitingReward } = reserve;
  const count = (units: bigint) => voucherCount(units, issuer.decimals);
  const short = waitingReward !== null && allowance.left < waitingReward.units;
  const ceilingPublished = allowance.ceiling !== null;
  const unread = formatMessage({
    id: "hub.garden.pool.voucher.reserve.unread",
    defaultMessage: "Not read",
  });
  const facts = buildReserveFacts(reserve, safe, formatMessage);

  const actions: SheetActionsProps | undefined =
    ceilingPublished || awardAvailable
      ? {
          ...(ceilingPublished
            ? {
                primary: {
                  label: formatMessage({
                    id: "hub.garden.pool.voucher.act.raise",
                    defaultMessage: "Raise Allowance…",
                  }),
                  onClick: () => {
                    onOpenChange(false);
                    onRaiseAllowance();
                  },
                  disabled,
                },
              }
            : {}),
          ...(awardAvailable
            ? {
                secondary: {
                  label: formatMessage({ id: "hub.voucherAward.title" }),
                  onClick: () => {
                    onOpenChange(false);
                    onAward();
                  },
                  disabled,
                },
              }
            : {}),
        }
      : undefined;

  return (
    <AdminDialog
      open={open}
      onOpenChange={onOpenChange}
      title={formatMessage({
        id: "hub.garden.pool.voucher.reserve.detailsTitle",
        defaultMessage: "Reserve Details",
      })}
      description={
        awardAvailable
          ? formatMessage({
              id: "hub.garden.pool.voucher.reserve.descriptionAwards",
              defaultMessage:
                "Vouchers you can send as rewards or award for past work, kept apart from bookings",
            })
          : formatMessage({
              id: "hub.garden.pool.voucher.reserve.description",
              defaultMessage: "Vouchers you can send as rewards, kept apart from bookings",
            })
      }
      size="medium"
      tone={tone}
      bodyClassName="space-y-6"
      finalFocusRef={returnFocusRef}
      actions={actions}
    >
      <div className="grid grid-cols-3 divide-x divide-stroke-soft border-y border-stroke-soft">
        <div className="py-3 pr-3">
          <StatTile
            label={formatMessage({
              id: "hub.garden.pool.voucher.reserve.inReserve",
              defaultMessage: "In reserve",
            })}
            value={count(reserve.inReserve)}
          />
        </div>
        <div className="px-3 py-3">
          <StatTile
            label={formatMessage({
              id: "hub.garden.pool.voucher.reserve.promisedShort",
              defaultMessage: "Promised",
            })}
            value={reserve.promised === null ? unread : count(reserve.promised)}
          />
        </div>
        <div className="py-3 pl-3">
          <StatTile
            label={formatMessage({
              id: "hub.garden.pool.voucher.reserve.booked",
              defaultMessage: "Booked",
            })}
            value={reserve.openBookings}
          />
        </div>
      </div>

      {short && waitingReward ? (
        <WithPerson address={waitingReward.recipient}>
          {(name) => (
            <Alert
              variant="warning"
              title={formatMessage(
                {
                  id: "hub.garden.pool.voucher.reserve.shortTitle",
                  defaultMessage:
                    "{name}’s reward of {count, plural, one {# voucher} other {# vouchers}} is waiting.",
                },
                { name, count: count(waitingReward.units) }
              )}
            >
              {reserveWaitingBody(reserve, formatMessage)}
            </Alert>
          )}
        </WithPerson>
      ) : null}

      <FactList frame="inset">
        {facts.map((fact) => (
          <FactRow
            key={fact.id}
            label={fact.label}
            value={<FactValue value={fact.value} note={fact.note} />}
          />
        ))}
      </FactList>
    </AdminDialog>
  );
}
