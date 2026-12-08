import { Button } from "@green-goods/shared/components/Button";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { getNetworkConfig } from "@green-goods/shared/config/blockchain";
import { useLocalizedEventTime } from "@green-goods/shared/hooks/app/useLocalizedRelativeTime";
import { useCurrentChain } from "@green-goods/shared/hooks/blockchain/useChainConfig";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import { useVaultEvents } from "@green-goods/shared/hooks/vault/useVaultEvents";
import type { Address } from "@green-goods/shared/types/domain";
import { formatAddress } from "@green-goods/shared/utils/app/text";
import { getVaultAssetSymbol } from "@green-goods/shared/utils/blockchain/vaults";
import { RiHistoryLine } from "@remixicon/react";
import { useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardTitle } from "@/components/AdminCard";
import { AdminCardSkeleton } from "@/components/AdminCardSkeleton";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { PersonName } from "@/components/PersonName";
import {
  formatVaultEventSignedAmount,
  formatVaultEventWhen,
  vaultEventKindLabel,
  vaultEventPhoneHeadline,
} from "./vaultEventHistoryPresentation";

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

export function VaultEventHistory({
  gardenAddress,
  initialVisibleCount = PHONE_PAGE_SIZE,
}: VaultEventHistoryProps) {
  const { formatMessage, locale } = useIntl();
  const chainId = useCurrentChain();
  const isPhone = useMediaQuery("(max-width: 639px)");
  const formatEventTime = useLocalizedEventTime();
  const { events, isLoading } = useVaultEvents(gardenAddress, { limit: 200, enabled: true });
  const [kindFilter, setKindFilter] = useState<EventKindFilter>("ALL");
  const pageStep = Math.max(1, initialVisibleCount);
  const filterKey = `${gardenAddress}:${kindFilter}:${pageStep}`;
  const [phonePagination, setPhonePagination] = useState({ key: filterKey, count: pageStep });
  const phoneVisibleCount = phonePagination.key === filterKey ? phonePagination.count : pageStep;

  const blockExplorer = useMemo(() => getNetworkConfig(chainId).blockExplorer, [chainId]);
  const timezoneLabel = useMemo(() => {
    const zone =
      new Intl.DateTimeFormat(locale, { timeZoneName: "short" })
        .formatToParts()
        .find((part) => part.type === "timeZoneName")?.value ?? "";
    return zone ? formatMessage({ id: "app.garden.detail.activity.timezone" }, { zone }) : "";
  }, [formatMessage, locale]);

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

  const historyTitle = formatMessage({ id: "app.treasury.history", defaultMessage: "History" });
  const noneLabel = formatMessage({ id: "app.treasury.none" });
  const viewReceiptLabel = formatMessage({
    id: "app.treasury.history.viewReceipt",
    defaultMessage: "View",
  });

  if (isLoading) {
    return (
      <AdminCardSkeleton
        title={historyTitle}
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
          <AdminCardTitle as="h2">{historyTitle}</AdminCardTitle>
          {events.length > 0 ? (
            <span className="type-meta text-text-sub">
              {formatMessage({ id: "app.treasury.eventsCount" }, { count: filteredEvents.length })}
              {timezoneLabel ? ` · ${timezoneLabel}` : null}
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
                <tr className="type-label-sm text-text-sub">
                  <th scope="col" className="bg-bg-white py-2 pr-3 text-left font-medium">
                    {formatMessage({ id: "app.treasury.history.event", defaultMessage: "Event" })}
                  </th>
                  <th scope="col" className="bg-bg-white px-3 py-2 text-left font-medium">
                    {formatMessage({ id: "app.treasury.history.by", defaultMessage: "By" })}
                  </th>
                  <th scope="col" className="bg-bg-white px-3 py-2 text-left font-medium">
                    {formatMessage({ id: "app.treasury.history.when", defaultMessage: "When" })}
                  </th>
                  <th scope="col" className="bg-bg-white px-3 py-2 text-right font-medium">
                    {formatMessage({ id: "app.treasury.amount" })}
                  </th>
                  <th scope="col" className="bg-bg-white py-2 pl-3 text-right font-medium">
                    {formatMessage({
                      id: "app.treasury.history.receipt",
                      defaultMessage: "Receipt",
                    })}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stroke-soft">
                {visibleEvents.map((event) => {
                  const kindLabel = vaultEventKindLabel(event.eventType, formatMessage);
                  const assetSymbol = getVaultAssetSymbol(event.asset, event.chainId);
                  const signedAmount = formatVaultEventSignedAmount(event, locale);
                  const when = formatVaultEventWhen(event.timestamp, locale, formatEventTime);
                  const receiptUrl = blockExplorer ? `${blockExplorer}/tx/${event.txHash}` : null;

                  return (
                    <tr key={event.id}>
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 type-label-sm ${
                              EVENT_BADGE_CLASS[event.eventType] ?? "bg-bg-weak text-text-sub"
                            }`}
                          >
                            {kindLabel}
                          </span>
                          <span className="type-meta text-text-sub">{assetSymbol}</span>
                        </div>
                      </td>
                      <td className="max-w-44 px-3 py-3">
                        <PersonName address={event.actor} className="block font-medium" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-text-sub">
                        <time dateTime={when.dateTime} title={when.title}>
                          {when.label}
                        </time>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                        {signedAmount !== null ? (
                          <span className="font-semibold text-text-strong">{signedAmount}</span>
                        ) : (
                          <span className="text-text-sub">{noneLabel}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-3 pl-3 text-right">
                        {receiptUrl ? (
                          <a
                            href={receiptUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium text-primary-dark hover:text-primary-darker hover:underline"
                          >
                            {viewReceiptLabel}
                          </a>
                        ) : (
                          <span className="type-meta text-text-sub">
                            {formatAddress(event.txHash, { variant: "card" })}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Phone row layout — compact divided rows matching Phone-Endowment.dc.html */}
            <div
              className="divide-y divide-stroke-soft sm:hidden"
              data-testid="vault-history-phone"
            >
              {visibleEvents.map((event) => {
                const kindLabel = vaultEventKindLabel(event.eventType, formatMessage);
                const assetSymbol = getVaultAssetSymbol(event.asset, event.chainId);
                const signedAmount = formatVaultEventSignedAmount(event, locale);
                const when = formatVaultEventWhen(event.timestamp, locale, formatEventTime);
                const receiptUrl = blockExplorer ? `${blockExplorer}/tx/${event.txHash}` : null;
                const headlinePrefix = vaultEventPhoneHeadline(
                  kindLabel,
                  assetSymbol,
                  signedAmount !== null
                );

                const rowContent = (
                  <>
                    <span className="min-w-0 flex-1">
                      <PersonName address={event.actor}>
                        {(actorName) => {
                          const titleText = `${headlinePrefix} · ${actorName}`;
                          return (
                            <span
                              className="block truncate type-body font-semibold text-text-strong"
                              title={titleText}
                            >
                              {titleText}
                            </span>
                          );
                        }}
                      </PersonName>
                      <time
                        dateTime={when.dateTime}
                        title={when.title}
                        className="block type-meta text-text-sub"
                      >
                        {when.label}
                      </time>
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap text-right type-body tabular-nums ${
                        signedAmount !== null ? "font-semibold text-text-strong" : "text-text-sub"
                      }`}
                    >
                      {signedAmount ?? noneLabel}
                    </span>
                  </>
                );

                return receiptUrl ? (
                  <a
                    key={event.id}
                    href={receiptUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="m3-state-layer flex min-h-15 items-center gap-3 py-2 text-inherit no-underline"
                  >
                    {rowContent}
                  </a>
                ) : (
                  <div key={event.id} className="flex min-h-15 items-center gap-3 py-2">
                    {rowContent}
                  </div>
                );
              })}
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
