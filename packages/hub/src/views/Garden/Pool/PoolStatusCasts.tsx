import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import type {
  PoolConsoleController,
  VoucherConsoleView,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import {
  RiLockLine,
  RiRefreshLine,
  RiSeedlingLine,
  RiTimeLine,
  RiWifiOffLine,
} from "@remixicon/react";
import { useIntl } from "react-intl";
import { AdminCard } from "@/components/AdminCard";
import { GardenTabSkeleton } from "../components/GardenTabSkeleton";

/**
 * The pool console before it has a console to show: loading, a read error, a
 * chain that does not serve pooling yet, and a garden with no pool registered.
 * Returns null once the console itself should render. Split out of `index.tsx`,
 * which is at its source-structure cap.
 */
export function PoolStatusCasts({
  pool,
  canManage,
}: {
  pool: PoolConsoleController;
  canManage: boolean;
}) {
  const { formatMessage } = useIntl();

  // The console is the steward's surface (uiux-spec §6.2), and the Garden rail
  // only offers the tab to one. A direct link is the other way in, so the
  // permission is checked here too rather than on each card: pause, close,
  // cancel, accept and decline would otherwise invite a member to sign a call
  // the contract refuses.
  if (!canManage) {
    return (
      <AdminCard variant="elevated" data-component="GardenPoolTab">
        <EmptyState
          tone="warning"
          icon={<RiLockLine />}
          title={formatMessage({
            id: "hub.garden.pool.stewardOnly.title",
            defaultMessage: "The pool console is for this garden's stewards",
          })}
          description={formatMessage({
            id: "hub.garden.pool.stewardOnly.body",
            defaultMessage:
              "Members read this garden's pool in the Green Goods App. Ask a steward if something here needs changing.",
          })}
        />
      </AdminCard>
    );
  }

  if (pool.isLoading) {
    return (
      <div data-component="GardenPoolTab">
        <GardenTabSkeleton tab="promises" />
      </div>
    );
  }

  if (pool.isError) {
    return (
      <AdminCard variant="elevated" data-component="GardenPoolTab">
        <EmptyState
          tone="error"
          icon={<RiWifiOffLine />}
          title={formatMessage({
            id: "hub.garden.pool.readError.title",
            defaultMessage: "Couldn’t load this pool",
          })}
          description={formatMessage({
            id: "hub.garden.pool.readError.body",
            defaultMessage:
              "Something went wrong reaching the indexer. Nothing about the pool, its seasons, or its promises has changed.",
          })}
          action={
            <Button
              type="button"
              emphasis="primary"
              size="sm"
              leadingIcon={<RiRefreshLine className="h-[18px] w-[18px]" aria-hidden="true" />}
              onClick={() => void pool.refetch()}
            >
              {formatMessage({
                id: "hub.garden.pool.readError.retry",
                defaultMessage: "Try Again",
              })}
            </Button>
          }
        />
      </AdminCard>
    );
  }

  // A chain that does not serve pooling yet has nothing to show; data that is
  // already here (a cache, a fixture) renders regardless of the ledger.
  if (pool.availability.status !== "available" && pool.pool === null) {
    return (
      <AdminCard variant="elevated" data-component="GardenPoolTab">
        <EmptyState
          icon={<RiTimeLine />}
          title={formatMessage({
            id: "hub.garden.pool.unavailable.title",
            defaultMessage: "Commitment pooling isn't switched on in the Hub yet",
          })}
          description={formatMessage({
            id: "hub.garden.pool.unavailable.body",
            defaultMessage:
              "The pool console switches on with the release that serves pooling here.",
          })}
        />
      </AdminCard>
    );
  }

  if (pool.model.status === "unregistered") {
    return (
      <AdminCard variant="elevated" data-component="GardenPoolTab">
        <EmptyState
          icon={<RiSeedlingLine />}
          title={formatMessage({
            id: "hub.garden.pool.unregistered.title",
            defaultMessage: "This garden has no commitment pool",
          })}
          description={formatMessage({
            id: "hub.garden.pool.unregistered.body",
            defaultMessage:
              "A pool is registered for a garden by the Green Goods team. Once it is, setting it up happens here.",
          })}
        />
      </AdminCard>
    );
  }

  return null;
}

/** Live voucher-console status alert for the Promises tab on Arbitrum. */
export function PoolVoucherNotice({
  chainId,
  vouchers,
  hidden = false,
}: {
  chainId: number;
  vouchers: VoucherConsoleView;
  hidden?: boolean;
}) {
  const { formatMessage } = useIntl();
  if (hidden || chainId !== 42161 || vouchers.isLoading) return null;
  if (vouchers.snapshot.status === "unavailable") {
    return (
      <Alert variant="warning">
        {vouchers.snapshot.reason === "route-changed"
          ? formatMessage({
              id: "hub.garden.pool.voucher.live.routeChanged",
              defaultMessage:
                "Voucher bookings can’t be shown because the voucher contracts changed and need a team review. Don’t approve or accept a booking until the review is done.",
            })
          : vouchers.snapshot.reason === "chain-unreadable"
            ? formatMessage({
                id: "hub.garden.pool.voucher.live.chainUnavailable",
                defaultMessage:
                  "Voucher bookings couldn’t be read from the network. Try again in a few minutes before approving or accepting a booking.",
              })
            : formatMessage({
                id: "hub.garden.pool.voucher.live.indexerUnavailable",
                defaultMessage:
                  "Voucher bookings could not be loaded. The indexer may still be catching up. Refresh before approving or accepting a booking.",
              })}
      </Alert>
    );
  }
  if (vouchers.refreshFailed) {
    return (
      <Alert variant="warning">
        {formatMessage({
          id: "hub.garden.pool.voucher.live.indexerUnavailable",
          defaultMessage:
            "Voucher bookings could not be loaded. The indexer may still be catching up. Refresh before approving or accepting a booking.",
        })}
      </Alert>
    );
  }
  if (vouchers.snapshot.incomplete) {
    return (
      <Alert variant="warning">
        {formatMessage({
          id: "hub.garden.pool.voucher.live.partial",
          defaultMessage:
            "Voucher discovery is incomplete. Some bookings may be missing while cross-chain messages or the indexer catch up.",
        })}
      </Alert>
    );
  }
  return null;
}
