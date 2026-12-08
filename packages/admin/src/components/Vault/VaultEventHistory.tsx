import { Button } from "@green-goods/shared/components/Button";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { getNetworkConfig } from "@green-goods/shared/config/blockchain";
import { useCurrentChain } from "@green-goods/shared/hooks/blockchain/useChainConfig";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import { useVaultEvents } from "@green-goods/shared/hooks/vault/useVaultEvents";
import type { Address } from "@green-goods/shared/types/domain";
import { formatAddress } from "@green-goods/shared/utils/app/text";
import {
  formatTokenAmount,
  getVaultAssetDecimals,
  getVaultAssetSymbol,
} from "@green-goods/shared/utils/blockchain/vaults";
import { formatDateTime } from "@green-goods/shared/utils/time";
import { RiHistoryLine } from "@remixicon/react";
import { useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardTitle } from "@/components/AdminCard";
import { AdminCardSkeleton } from "@/components/AdminCardSkeleton";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { EnsAddressText } from "@/components/EnsAddressText";

const PHONE_PAGE_SIZE = 10;

type EventKindFilter = "ALL" | "DEPOSIT" | "WITHDRAW" | "HARVEST";

const KIND_FILTERS: ReadonlyArray<{ id: EventKindFilter; labelId: string }> = [
  { id: "ALL", labelId: "app.treasury.filterAll" },
  { id: "DEPOSIT", labelId: "app.treasury.filterDeposits" },
  { id: "WITHDRAW", labelId: "app.treasury.filterWithdrawals" },
  { id: "HARVEST", labelId: "app.treasury.filterHarvests" },
];

interface VaultEventHistoryProps {
  gardenAddress: Address;
  /**
   * How many rows to show on a phone before "Show More". Defaults to 10; desktop
   * scrolls all matching rows inside the card with filters pinned (DL-217).
   */
  initialVisibleCount?: number;
}

const EVENT_BADGE_CLASS: Record<string, string> = {
  DEPOSIT: "bg-success-lighter text-success-dark",
  WITHDRAW: "bg-info-lighter text-info-dark",
  HARVEST: "bg-feature-lighter text-feature-dark",
  EMERGENCY_PAUSED: "bg-error-lighter text-error-dark",
};

const EVENT_TYPE_I18N: Record<string, string> = {
  DEPOSIT: "app.treasury.eventType.DEPOSIT",
  WITHDRAW: "app.treasury.eventType.WITHDRAW",
  HARVEST: "app.treasury.eventType.HARVEST",
  EMERGENCY_PAUSED: "app.treasury.eventType.EMERGENCY_PAUSED",
};

export function VaultEventHistory({
  gardenAddress,
  initialVisibleCount = PHONE_PAGE_SIZE,
}: VaultEventHistoryProps) {
  const { formatMessage } = useIntl();
  const chainId = useCurrentChain();
  const isPhone = useMediaQuery("(max-width: 639px)");
  const { events, isLoading } = useVaultEvents(gardenAddress, { limit: 200, enabled: true });
  const [kindFilter, setKindFilter] = useState<EventKindFilter>("ALL");
  const pageStep = Math.max(1, initialVisibleCount);
  const filterKey = `${gardenAddress}:${kindFilter}:${pageStep}`;
  const [phonePagination, setPhonePagination] = useState({ key: filterKey, count: pageStep });
  const phoneVisibleCount = phonePagination.key === filterKey ? phonePagination.count : pageStep;

  const blockExplorer = useMemo(() => getNetworkConfig(chainId).blockExplorer, [chainId]);
  const filteredEvents = useMemo(
    () =>
      kindFilter === "ALL" ? events : events.filter((event) => event.eventType === kindFilter),
    [events, kindFilter]
  );
  const visibleEvents = useMemo(
    () => (isPhone ? filteredEvents.slice(0, phoneVisibleCount) : filteredEvents),
    [filteredEvents, isPhone, phoneVisibleCount]
  );
  const hasMoreOnPhone = isPhone && filteredEvents.length > visibleEvents.length;

  if (isLoading) {
    return (
      <AdminCardSkeleton
        title={formatMessage({ id: "app.treasury.events" })}
        lines={["14/20", "14/20", "14/20", "14/20", "14/20", "14/20"]}
        statusLabel={formatMessage({ id: "app.treasury.eventsLoading" })}
      />
    );
  }

  return (
    // Scroll-inside list card (DL-217): header and kind filters stay pinned while rows scroll.
    <AdminCard variant="elevated" density="none" scrollable>
      <div className="shrink-0 space-y-3 p-4 pb-3 sm:px-6 sm:pt-6 sm:pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AdminCardTitle as="h2">{formatMessage({ id: "app.treasury.events" })}</AdminCardTitle>
          {events.length > 0 ? (
            <span className="type-meta text-text-sub">
              {formatMessage({ id: "app.treasury.eventsCount" }, { count: filteredEvents.length })}
            </span>
          ) : null}
        </div>

        {events.length > 0 ? (
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={formatMessage({ id: "app.treasury.filterAria" })}
          >
            {KIND_FILTERS.map((filter) => (
              <AdminFilterChip
                key={filter.id}
                label={formatMessage({ id: filter.labelId })}
                selected={kindFilter === filter.id}
                onToggle={() => setKindFilter(filter.id)}
              />
            ))}
          </div>
        ) : null}
      </div>

      <AdminCardBody
        scrollable
        className="px-4 pt-0 pb-4 sm:max-h-96 sm:overflow-x-auto sm:px-6 sm:pb-6"
      >
        {events.length === 0 ? (
          <EmptyState
            icon={<RiHistoryLine />}
            title={formatMessage({ id: "app.treasury.eventsEmpty" })}
          />
        ) : filteredEvents.length === 0 ? (
          <EmptyState
            icon={<RiHistoryLine />}
            title={formatMessage({ id: "app.treasury.eventsEmptyFiltered" })}
          />
        ) : (
          <>
            {/* Desktop table — AdminCardBody is the single scroll container so the header stays pinned */}
            <table className="hidden min-w-full divide-y divide-stroke-soft type-body sm:table">
              <thead className="sticky top-0 z-10 bg-bg-white">
                <tr className="text-left type-label-sm text-text-soft">
                  <th className="bg-bg-white py-2 pr-4">
                    {formatMessage({ id: "app.treasury.type" })}
                  </th>
                  <th className="bg-bg-white py-2 pr-4">
                    {formatMessage({ id: "app.treasury.asset" })}
                  </th>
                  <th className="bg-bg-white py-2 pr-4">
                    {formatMessage({ id: "app.treasury.amount" })}
                  </th>
                  <th className="bg-bg-white py-2 pr-4">
                    {formatMessage({ id: "app.treasury.actor" })}
                  </th>
                  <th className="bg-bg-white py-2 pr-4">
                    {formatMessage({ id: "app.treasury.tx" })}
                  </th>
                  <th className="bg-bg-white py-2">
                    {formatMessage({ id: "app.treasury.timestamp" })}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stroke-soft">
                {visibleEvents.map((event) => (
                  <tr key={event.id}>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 type-label-sm ${
                          EVENT_BADGE_CLASS[event.eventType] ?? "bg-bg-weak text-text-sub"
                        }`}
                      >
                        {EVENT_TYPE_I18N[event.eventType]
                          ? formatMessage({ id: EVENT_TYPE_I18N[event.eventType] })
                          : event.eventType}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4">
                      {getVaultAssetSymbol(event.asset, event.chainId)}
                    </td>
                    <td className="py-2.5 pr-4 font-medium">
                      {event.amount !== null
                        ? formatTokenAmount(
                            event.amount,
                            getVaultAssetDecimals(event.asset, event.chainId)
                          )
                        : formatMessage({ id: "app.treasury.none" })}
                    </td>
                    <td className="py-2.5 pr-4">
                      <EnsAddressText address={event.actor} variant="default" />
                    </td>
                    <td className="py-2.5 pr-4">
                      {blockExplorer ? (
                        <a
                          href={`${blockExplorer}/tx/${event.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary-base hover:text-primary-darker"
                        >
                          {formatMessage({ id: "app.treasury.viewTx" })}
                        </a>
                      ) : (
                        formatAddress(event.txHash, { variant: "card" })
                      )}
                    </td>
                    <td className="py-2.5 text-text-sub">{formatDateTime(event.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Mobile list — shows pageStep rows then Show More */}
            <div className="space-y-3 sm:hidden">
              {visibleEvents.map((event) => (
                <div key={event.id} className="rounded-lg border border-stroke-soft bg-bg-soft p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 type-label-sm ${
                        EVENT_BADGE_CLASS[event.eventType] ?? "bg-bg-weak text-text-sub"
                      }`}
                    >
                      {EVENT_TYPE_I18N[event.eventType]
                        ? formatMessage({ id: EVENT_TYPE_I18N[event.eventType] })
                        : event.eventType}
                    </span>
                    <span className="type-meta text-text-sub">
                      {formatDateTime(event.timestamp)}
                    </span>
                  </div>
                  <div className="space-y-1 type-body">
                    <div className="flex justify-between">
                      <span className="text-text-sub">
                        {formatMessage({ id: "app.treasury.asset" })}
                      </span>
                      <span className="font-medium text-text-strong">
                        {getVaultAssetSymbol(event.asset, event.chainId)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-sub">
                        {formatMessage({ id: "app.treasury.amount" })}
                      </span>
                      <span className="font-medium text-text-strong">
                        {event.amount !== null
                          ? formatTokenAmount(
                              event.amount,
                              getVaultAssetDecimals(event.asset, event.chainId)
                            )
                          : formatMessage({ id: "app.treasury.none" })}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-sub">
                        {formatMessage({ id: "app.treasury.actor" })}
                      </span>
                      <span className="text-text-strong">
                        <EnsAddressText address={event.actor} />
                      </span>
                    </div>
                    {blockExplorer ? (
                      <div className="pt-1">
                        <a
                          href={`${blockExplorer}/tx/${event.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="type-meta text-primary-base hover:text-primary-darker"
                        >
                          {formatMessage({ id: "app.treasury.viewTx" })}
                        </a>
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            {hasMoreOnPhone ? (
              <div className="mt-4 flex justify-center">
                <Button
                  type="button"
                  emphasis="secondary"
                  size="sm"
                  onClick={() =>
                    setPhonePagination({
                      key: filterKey,
                      count: phoneVisibleCount + pageStep,
                    })
                  }
                >
                  {formatMessage({ id: "app.common.showMore", defaultMessage: "Show More" })}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </AdminCardBody>
    </AdminCard>
  );
}
