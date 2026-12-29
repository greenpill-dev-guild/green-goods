import type { Address } from "@green-goods/shared/types/domain";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { SETTLEMENT_ENABLED } from "@green-goods/shared/config/app";
import type { SettlementOperationsController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { useSettlementOperationsController } from "@green-goods/shared/hooks/admin-ui/pool/useSettlementOperationsController";
import { useState } from "react";
import { type IntlShape, useIntl } from "react-intl";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import { AdminConfirmDialog } from "@/components/AdminDialog";

/** The protocol pool's mount point: reads through the shared controller, renders the card. */
export function SettlementOperationsPanel({ chainId }: { chainId: number }) {
  return SETTLEMENT_ENABLED ? <EnabledSettlementOperationsPanel chainId={chainId} /> : null;
}

function EnabledSettlementOperationsPanel({ chainId }: { chainId: number }) {
  const operations = useSettlementOperationsController({ chainId });
  return <SettlementOperationsCard operations={operations} />;
}

function shortAddress(address: Address): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** One bulk payment can send ten payouts, so a reserve that covers fewer is due a top-up. */
const PAYOUTS_LEFT_WARNING = 10;

/** How far the module's fee reserve goes, warning before it runs out rather than after. */
function feeReserveChip(
  left: number | null,
  { formatMessage }: Pick<IntlShape, "formatMessage">
): { label: string; variant: "success" | "warning" | "error" | "neutral" } {
  if (left === null) {
    return {
      label: formatMessage({
        id: "hub.community.settlementOps.feeReserve.unread",
        defaultMessage: "Not read",
      }),
      variant: "neutral",
    };
  }
  if (left === 0) {
    return {
      label: formatMessage({
        id: "hub.community.settlementOps.feeReserve.empty",
        defaultMessage: "Too low to send",
      }),
      variant: "error",
    };
  }
  return {
    label: formatMessage(
      {
        id: "hub.community.settlementOps.feeReserve.left",
        defaultMessage: "{count, plural, one {About # payout left} other {About # payouts left}}",
      },
      { count: left }
    ),
    variant: left < PAYOUTS_LEFT_WARNING ? "warning" : "success",
  };
}

/**
 * Operations-only switches of the settlement module, shown on the protocol
 * pool. The card shows what the chain says right now; the one write it offers,
 * gardener delivery, is owner-only on chain, asks for an explicit confirmation,
 * and never flips its display before the requested value is read back.
 */
export function SettlementOperationsCard({
  operations,
}: {
  operations: SettlementOperationsController;
}) {
  const { formatMessage } = useIntl();
  const [confirming, setConfirming] = useState<boolean | null>(null);
  if (!operations.showControl) return null;
  const enabled = operations.gardenerDeliveryEnabled;
  const feeReserve = feeReserveChip(operations.feeReservePayoutsLeft, { formatMessage });
  const deliveryLabel =
    enabled === null
      ? formatMessage({
          id: "hub.community.settlementOps.delivery.unread",
          defaultMessage: "Not read",
        })
      : enabled
        ? formatMessage({ id: "hub.community.settlementOps.delivery.on", defaultMessage: "On" })
        : formatMessage({
            id: "hub.community.settlementOps.delivery.off",
            defaultMessage: "Off",
          });

  const flip = async (next: boolean) => {
    await operations.setGardenerDelivery(next);
    // What happens next, not a hash fragment: the card reads the switch back.
    toastService.success({
      title: formatMessage({
        id: "hub.community.settlementOps.status.submittedTitle",
        defaultMessage: "Transaction submitted",
      }),
      message: formatMessage({
        id: "hub.community.settlementOps.status.submittedMessage",
        defaultMessage: "The switch shows its new setting once the transaction confirms.",
      }),
    });
  };

  return (
    <AdminCard
      variant="elevated"
      className="space-y-3"
      data-component="SettlementOperationsCard"
      data-delivery={enabled === null ? "unread" : enabled ? "on" : "off"}
    >
      <div>
        <AdminCardTitle>
          {formatMessage({
            id: "hub.community.settlementOps.title",
            defaultMessage: "Settlement Operations",
          })}
        </AdminCardTitle>
        <p className="mt-1 type-body text-text-soft">
          {formatMessage({
            id: "hub.community.settlementOps.description",
            defaultMessage:
              "Module-level switches for G$ settlement. Only the module owner can change them; the Green Goods team can see them.",
          })}
        </p>
      </div>

      {operations.isError ? (
        <Alert variant="error">
          {formatMessage({
            id: "hub.community.settlementOps.readError",
            defaultMessage: "Couldn't read the settlement module",
          })}
        </Alert>
      ) : null}

      <FactList frame="inset">
        <FactRow
          label={formatMessage({
            id: "hub.community.settlementOps.paused.label",
            defaultMessage: "Settlement source",
          })}
          value={
            <StatusBadge variant={operations.sourcePaused ? "warning" : "success"} size="sm">
              {operations.sourcePaused
                ? formatMessage({
                    id: "hub.community.settlementOps.paused.on",
                    defaultMessage: "Paused",
                  })
                : formatMessage({
                    id: "hub.community.settlementOps.paused.off",
                    defaultMessage: "Running",
                  })}
            </StatusBadge>
          }
        />
        <FactRow
          labelId="settlement-ops-delivery"
          label={formatMessage({
            id: "hub.community.settlementOps.delivery.label",
            defaultMessage: "Gardener delivery",
          })}
          value={
            <StatusBadge
              variant={enabled ? "success" : "neutral"}
              size="sm"
              data-testid="gardener-delivery-state"
            >
              {deliveryLabel}
            </StatusBadge>
          }
        />
        <FactRow
          label={formatMessage({
            id: "hub.community.settlementOps.feeReserve.label",
            defaultMessage: "Cross-chain fee reserve",
          })}
          value={
            <StatusBadge variant={feeReserve.variant} size="sm" data-testid="fee-reserve-state">
              {feeReserve.label}
            </StatusBadge>
          }
        />
      </FactList>
      {operations.feeReservePayoutsLeft !== null ? (
        <p className="break-words type-meta text-text-soft" data-testid="fee-reserve-top-up">
          {formatMessage(
            {
              id: "hub.community.settlementOps.feeReserve.topUp",
              defaultMessage:
                "The reserve pays to send every garden's payouts to Celo. To top it up, send ETH on Arbitrum to {address}.",
            },
            { address: operations.settlementModule }
          )}
        </p>
      ) : null}

      <details className="border-t border-stroke-soft pt-3">
        <summary className="admin-hit-target relative rounded-[var(--m3-shape-sm)] py-1 type-body font-medium text-text-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--tone-focus-ring,var(--m3-primary)))]">
          {formatMessage({
            id: "hub.community.settlementOps.delivery.settings",
            defaultMessage: "Delivery Settings",
          })}
        </summary>
        <div className="mt-3 space-y-3">
          <p className="type-meta text-text-soft">
            {formatMessage({
              id: "hub.community.settlementOps.delivery.description",
              defaultMessage:
                "When on, contributor payouts can be prepared and delivered to individual members on Celo. When off, only garden Safe payouts run.",
            })}
          </p>
          <div className="flex flex-col items-stretch">
            {operations.canConfigureDelivery && enabled !== null ? (
              <Button
                type="button"
                emphasis={enabled ? "secondary" : "primary"}
                size="compact"
                disabled={operations.isPending || operations.lastAct?.phase === "submitted"}
                loading={operations.isPending}
                onClick={() => setConfirming(!enabled)}
              >
                {enabled
                  ? formatMessage({
                      id: "hub.community.settlementOps.delivery.disable",
                      defaultMessage: "Disable Gardener Delivery…",
                    })
                  : formatMessage({
                      id: "hub.community.settlementOps.delivery.enable",
                      defaultMessage: "Enable Gardener Delivery…",
                    })}
              </Button>
            ) : null}
          </div>
          {!operations.canConfigureDelivery ? (
            <p className="type-meta text-text-soft" data-testid="gardener-delivery-owner-only">
              {formatMessage(
                {
                  id: "hub.community.settlementOps.delivery.ownerOnly",
                  defaultMessage: "Only the settlement module owner ({owner}) can change this.",
                },
                { owner: operations.owner ? shortAddress(operations.owner) : "—" }
              )}
            </p>
          ) : null}
        </div>
      </details>

      {operations.lastAct ? (
        <p
          className={
            operations.lastAct.phase === "failed"
              ? "type-meta text-error-dark"
              : "type-meta text-text-soft"
          }
          role="status"
          data-testid="gardener-delivery-status"
          data-phase={operations.lastAct.phase}
        >
          {operations.lastAct.phase === "signing"
            ? formatMessage({
                id: "hub.community.settlementOps.status.signing",
                defaultMessage: "Waiting for the wallet or Safe to accept the transaction…",
              })
            : operations.lastAct.phase === "submitted"
              ? formatMessage({
                  id: "hub.community.settlementOps.status.submitted",
                  defaultMessage: "Submitted. Awaiting Safe execution and on-chain confirmation.",
                })
              : operations.lastAct.phase === "confirmed"
                ? formatMessage(
                    {
                      id: "hub.community.settlementOps.status.confirmed",
                      defaultMessage: "Confirmed on chain: gardener delivery is {state}.",
                    },
                    { state: deliveryLabel.toLowerCase() }
                  )
                : formatMessage({
                    id: "hub.community.settlementOps.status.failed",
                    defaultMessage:
                      "The transaction failed or was rejected. The switch is unchanged.",
                  })}
        </p>
      ) : null}

      {operations.lastAct?.phase === "submitted" ? (
        <Button
          type="button"
          emphasis="secondary"
          size="compact"
          onClick={() => void operations.checkDeliveryStatus()}
        >
          {formatMessage({
            id: "hub.community.settlementOps.status.check",
            defaultMessage: "Check on Chain",
          })}
        </Button>
      ) : null}

      <AdminConfirmDialog
        isOpen={confirming !== null}
        onClose={() => setConfirming(null)}
        tone="community"
        variant="warning"
        title={
          confirming
            ? formatMessage({
                id: "hub.community.settlementOps.delivery.confirmTitle",
                defaultMessage: "Enable Gardener Delivery?",
              })
            : formatMessage({
                id: "hub.community.settlementOps.delivery.confirmDisableTitle",
                defaultMessage: "Disable Gardener Delivery?",
              })
        }
        description={
          confirming
            ? formatMessage({
                id: "hub.community.settlementOps.delivery.confirmBody",
                defaultMessage:
                  "Enabling lets stewards in every garden prepare and dispatch G$ payouts to individual members on Celo. It does not move funds by itself. The switch is read back from the chain after the transaction confirms.",
              })
            : formatMessage({
                id: "hub.community.settlementOps.delivery.confirmDisableBody",
                defaultMessage:
                  "Disabling blocks new contributor payout preparation and member delivery in every garden. Garden Safe payouts keep running.",
              })
        }
        confirmLabel={
          confirming
            ? formatMessage({
                id: "hub.community.settlementOps.delivery.confirmEnable",
                defaultMessage: "Enable Gardener Delivery",
              })
            : formatMessage({
                id: "hub.community.settlementOps.delivery.confirmDisable",
                defaultMessage: "Disable Gardener Delivery",
              })
        }
        cancelLabel={formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" })}
        isLoading={operations.isPending}
        onConfirm={async () => {
          if (confirming === null) return;
          await flip(confirming);
          setConfirming(null);
        }}
        onError={() => setConfirming(null)}
      />
    </AdminCard>
  );
}
