import { SERVICE_ISSUER_ROUTES } from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { StatTile } from "@green-goods/shared/components/Cards/StatTile";
import type {
  IssuerSafeThreshold,
  VoucherIssuerReserve,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { useRef, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import type { AdminDialogProps } from "@/components/AdminDialog";
import { WithPerson } from "./VoucherActDialog";
import { VoucherAwardDesk } from "./VoucherAwardDesk";
import { VoucherRaiseAllowanceDialog } from "./VoucherRaiseAllowanceDialog";
import { VoucherReserveDetailsDialog } from "./VoucherReserveDetailsDialog";
import { voucherCount } from "./voucherPresentation";
import { reserveWaitingBody } from "./voucherReserveFacts";

export interface VoucherReserveCardProps {
  reserve: VoucherIssuerReserve;
  /** The issuer Safe's signature rule, read from the Safe. */
  safe: IssuerSafeThreshold | undefined;
  /** Offline, or another act is with the wallet or the chain. */
  disabled: boolean;
  tone?: AdminDialogProps["tone"];
  onRaiseAllowance: (reserve: VoucherIssuerReserve, allowance: bigint) => Promise<void>;
}

/**
 * Compact Your Reserve summary card on the Promises tab's right rail (Garden-Promises.dc.html):
 * shows In reserve / Promised / Booked stats, any waiting-reward alert with Raise Allowance…,
 * Award Vouchers when available, and "Reserve Details" opening the Medium Reserve Details dialog.
 */
export function VoucherReserveCard({
  reserve,
  safe,
  disabled,
  tone,
  onRaiseAllowance,
}: VoucherReserveCardProps) {
  const { formatMessage } = useIntl();
  const [awarding, setAwarding] = useState(false);
  const [raising, setRaising] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const awardButtonRef = useRef<HTMLButtonElement>(null);
  const raiseButtonRef = useRef<HTMLButtonElement>(null);
  const detailsButtonRef = useRef<HTMLButtonElement>(null);
  const awardAvailable =
    reserve.issuer.chainId === 100 &&
    SERVICE_ISSUER_ROUTES.some((route) =>
      route.assets.some(
        (asset) => asset.ownerReserve.toLowerCase() === reserve.issuer.safe.toLowerCase()
      )
    );
  const { issuer, allowance, waitingReward } = reserve;
  const count = (units: bigint) => voucherCount(units, issuer.decimals);
  const short = waitingReward !== null && allowance.left < waitingReward.units;
  const ceilingPublished = allowance.ceiling !== null;
  const unread = formatMessage({
    id: "hub.garden.pool.voucher.reserve.unread",
    defaultMessage: "Not read",
  });

  return (
    <AdminCard
      variant="elevated"
      data-component="VoucherReserveCard"
      data-testid="voucher-reserve"
      className="flex flex-col gap-3 p-4 sm:px-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <AdminCardTitle as="h2">
            {formatMessage({
              id: "hub.garden.pool.voucher.reserve.title",
              defaultMessage: "Your Reserve",
            })}
          </AdminCardTitle>
          <p className="mt-0.5 type-meta text-text-soft">
            {awardAvailable
              ? formatMessage({
                  id: "hub.garden.pool.voucher.reserve.descriptionAwards",
                  defaultMessage:
                    "Vouchers you can send as rewards or award for past work, kept apart from bookings",
                })
              : formatMessage({
                  id: "hub.garden.pool.voucher.reserve.description",
                  defaultMessage: "Vouchers you can send as rewards, kept apart from bookings",
                })}
          </p>
        </div>
        {awardAvailable ? (
          <Button
            ref={awardButtonRef}
            type="button"
            emphasis="secondary"
            size="sm"
            className="shrink-0"
            disabled={disabled}
            onClick={() => setAwarding(true)}
          >
            {formatMessage({ id: "hub.voucherAward.title" })}
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-3 divide-x divide-stroke-soft border-y border-stroke-soft">
        {(
          [
            [
              formatMessage({
                id: "hub.garden.pool.voucher.reserve.inReserve",
                defaultMessage: "In reserve",
              }),
              count(reserve.inReserve),
            ],
            [
              formatMessage({
                id: "hub.garden.pool.voucher.reserve.promisedShort",
                defaultMessage: "Promised",
              }),
              reserve.promised === null ? unread : count(reserve.promised),
            ],
            [
              formatMessage({
                id: "hub.garden.pool.voucher.reserve.booked",
                defaultMessage: "Booked",
              }),
              reserve.openBookings,
            ],
          ] as const
        ).map(([label, value], index) => (
          <div key={label} className={index === 0 ? "py-2 pr-3" : "py-2 pl-3"}>
            <StatTile label={label} value={value} data-testid="voucher-reserve-stat" />
          </div>
        ))}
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
              action={
                ceilingPublished ? (
                  <Button
                    ref={raiseButtonRef}
                    type="button"
                    emphasis="primary"
                    size="compact"
                    onClick={() => setRaising(true)}
                    disabled={disabled}
                  >
                    {formatMessage({
                      id: "hub.garden.pool.voucher.act.raise",
                      defaultMessage: "Raise Allowance…",
                    })}
                  </Button>
                ) : undefined
              }
            >
              {reserveWaitingBody(reserve, formatMessage)}
            </Alert>
          )}
        </WithPerson>
      ) : null}

      {ceilingPublished ? null : (
        <p className="type-meta text-text-soft" data-testid="voucher-reserve-policy-wait">
          {formatMessage({
            id: "hub.garden.pool.voucher.reserve.raiseWaits",
            defaultMessage:
              "Raise Allowance waits on your published reserve policy, which sets its allowance ceiling.",
          })}
        </p>
      )}

      <Button
        ref={detailsButtonRef}
        type="button"
        emphasis="tertiary"
        size="compact"
        className="self-start"
        onClick={() => setDetailsOpen(true)}
      >
        {formatMessage({
          id: "hub.garden.pool.voucher.reserve.openDetails",
          defaultMessage: "Reserve Details",
        })}
      </Button>

      <VoucherReserveDetailsDialog
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        reserve={reserve}
        safe={safe}
        awardAvailable={awardAvailable}
        disabled={disabled}
        tone={tone}
        returnFocusRef={detailsButtonRef}
        onRaiseAllowance={() => setRaising(true)}
        onAward={() => setAwarding(true)}
      />

      {awarding ? (
        <VoucherAwardDesk
          reserve={reserve}
          disabled={disabled}
          onClose={() => {
            setAwarding(false);
            awardButtonRef.current?.focus();
          }}
        />
      ) : null}

      <VoucherRaiseAllowanceDialog
        reserve={raising ? reserve : null}
        safe={safe}
        disabled={disabled}
        tone={tone}
        onClose={() => {
          setRaising(false);
          raiseButtonRef.current?.focus();
        }}
        onRaise={onRaiseAllowance}
      />
    </AdminCard>
  );
}
