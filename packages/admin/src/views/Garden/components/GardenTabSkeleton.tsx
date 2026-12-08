import { cn } from "@green-goods/shared/utils/styles/cn";
import { useIntl } from "react-intl";
import { AdminCard } from "@/components/AdminCard";
import {
  AdminCardSkeleton,
  AdminSkeletonItemRow,
  AdminSkeletonLine,
} from "@/components/AdminCardSkeleton";

export type GardenSkeletonTab = "health" | "promises" | "activity" | "impact";

const STATUS_LABEL_IDS: Record<GardenSkeletonTab, { id: string; defaultMessage: string }> = {
  health: { id: "hub.garden.loading.health", defaultMessage: "Loading Health" },
  promises: { id: "hub.garden.loading.promises", defaultMessage: "Loading Promises" },
  activity: { id: "hub.garden.loading.activity", defaultMessage: "Loading Activity" },
  impact: { id: "hub.garden.loading.impact", defaultMessage: "Loading Impact" },
};

const CHART_BAR_HEIGHTS = ["40%", "64%", "52%", "80%", "70%", "92%"] as const;

function StatStripSkeleton({ count }: { count: 4 | 5 }) {
  return (
    <AdminCard
      variant="elevated"
      density="none"
      aria-hidden="true"
      data-skeleton="stat-strip"
      className="overflow-hidden"
    >
      <div
        className={cn(
          "grid divide-stroke-soft",
          count === 5
            ? "grid-cols-2 divide-y sm:grid-cols-5 sm:divide-x sm:divide-y-0"
            : "grid-cols-2 divide-y sm:grid-cols-4 sm:divide-x sm:divide-y-0"
        )}
      >
        {Array.from({ length: count }, (_, index) => (
          <div key={`stat-${index}`} className="flex flex-col gap-0.5 px-4 py-4 sm:px-6 sm:py-5">
            <AdminSkeletonLine size="12/16" barClassName="w-20" />
            <AdminSkeletonLine size="22/28" barClassName="w-12" />
            <AdminSkeletonLine size="12/16" barClassName="w-24" />
          </div>
        ))}
      </div>
    </AdminCard>
  );
}

function FactRowsSkeleton({ count }: { count: number }) {
  return (
    <div className="divide-y divide-stroke-soft" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={`fact-${index}`} className="flex items-center justify-between gap-4 py-2.5">
          <AdminSkeletonLine size="14/20" className="max-w-36" />
          <AdminSkeletonLine size="14/20" className="max-w-20" />
        </div>
      ))}
    </div>
  );
}

function DecisionBlocksSkeleton({ count }: { count: number }) {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div
          key={`decision-${index}`}
          className="flex flex-col gap-2.5 rounded-(--gg-row-radius) bg-bg-weak p-3"
        >
          <div className="flex items-center gap-3">
            <span className="admin-skeleton-bar h-10 w-10 shrink-0 rounded-full" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <AdminSkeletonLine size="14/20" barClassName="w-2/3" />
              <AdminSkeletonLine size="12/16" barClassName="w-1/2" />
            </div>
          </div>
          <div className="flex gap-2">
            <span className="admin-skeleton-bar h-8 flex-1 rounded-full" />
            <span className="admin-skeleton-bar h-8 flex-1 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function BarChartSkeleton() {
  return (
    <div aria-hidden="true" className="flex h-40 items-end gap-3 border-b border-stroke-soft pt-2">
      {CHART_BAR_HEIGHTS.map((height, index) => (
        <span
          key={`bar-${index}`}
          className="admin-skeleton-bar flex-1 rounded-t-sm"
          style={{ height }}
        />
      ))}
    </div>
  );
}

function SeasonSplitSkeleton() {
  return (
    <div aria-hidden="true" className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="flex flex-col gap-2.5">
        <AdminSkeletonLine size="14/20" barClassName="w-36" />
        <AdminSkeletonLine size="12/16" barClassName="w-56" />
        <span className="admin-skeleton-bar h-2 w-full rounded-full" />
        <span className="admin-skeleton-bar h-8 w-28 rounded-full" />
      </div>
      <div className="flex flex-col gap-3 border-t border-stroke-soft pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
        <AdminSkeletonLine size="14/20" />
        <AdminSkeletonLine size="14/20" />
        <AdminSkeletonLine size="12/16" barClassName="w-3/5" />
      </div>
    </div>
  );
}

function CalendarGridSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="grid flex-1 grid-cols-7 gap-1.5"
      style={{ gridAutoRows: "minmax(56px, 1fr)" }}
    >
      {Array.from({ length: 35 }, (_, index) => (
        <span
          key={`cell-${index}`}
          className={cn(
            "admin-skeleton-bar rounded-md",
            index < 1 || index > 31 ? "opacity-35" : "opacity-100"
          )}
        />
      ))}
    </div>
  );
}

/**
 * Tab-specific loading skeleton for Garden workspace tabs (DL-218, Skeletons.dc.html):
 * draws the real layout with each card as an `AdminCardSkeleton` at its loaded size,
 * announcing a single polite screen-reader status and showing no spinners.
 */
export function GardenTabSkeleton({ tab }: { tab: GardenSkeletonTab }) {
  const { formatMessage } = useIntl();
  const statusLabel = formatMessage(STATUS_LABEL_IDS[tab]);

  return (
    <div
      className="garden-tab-shell"
      aria-busy="true"
      data-component="GardenTabSkeleton"
      data-tab={tab}
    >
      <span role="status" className="sr-only">
        {statusLabel}
      </span>

      {tab === "activity" ? (
        <div aria-hidden="true" className="flex flex-wrap gap-2">
          <span className="admin-skeleton-bar h-8 w-14 rounded-full" />
          <span className="admin-skeleton-bar h-8 w-20 rounded-full" />
          <span className="admin-skeleton-bar h-8 w-24 rounded-full" />
          <span className="admin-skeleton-bar h-8 w-20 rounded-full" />
        </div>
      ) : null}

      {tab === "health" || tab === "impact" ? <StatStripSkeleton count={4} /> : null}
      {tab === "promises" ? <StatStripSkeleton count={5} /> : null}

      <div
        className={cn(
          "garden-tab-layout",
          (tab === "promises" || tab === "activity") && "garden-tab-layout--wide-rail"
        )}
      >
        <div className="garden-tab-main">
          {tab === "health" ? (
            <>
              <AdminCardSkeleton>
                <FactRowsSkeleton count={4} />
              </AdminCardSkeleton>
              <AdminCardSkeleton rows={5} className="flex-1" />
            </>
          ) : null}

          {tab === "promises" ? (
            <>
              <AdminCardSkeleton>
                <SeasonSplitSkeleton />
              </AdminCardSkeleton>
              <AdminCardSkeleton className="flex-1 lg:min-h-[416px]">
                <div aria-hidden="true" className="flex flex-wrap items-center gap-2 pb-1">
                  <span className="admin-skeleton-bar h-8 w-18 rounded-full" />
                  <span className="admin-skeleton-bar h-8 w-24 rounded-full" />
                  <span className="admin-skeleton-bar h-8 w-24 rounded-full" />
                  <span className="admin-skeleton-bar ml-auto h-10 w-52 rounded-sm" />
                </div>
                <div className="space-y-3" aria-hidden="true">
                  {Array.from({ length: 5 }, (_, index) => (
                    <AdminSkeletonItemRow key={`promise-row-${index}`} lead="icon" showAmount />
                  ))}
                </div>
              </AdminCardSkeleton>
            </>
          ) : null}

          {tab === "activity" ? (
            <AdminCardSkeleton
              className="flex flex-1 flex-col lg:min-h-[520px]"
              bodyClassName="flex flex-1 flex-col"
            >
              <CalendarGridSkeleton />
            </AdminCardSkeleton>
          ) : null}

          {tab === "impact" ? (
            <>
              <AdminCardSkeleton className="min-h-[280px]">
                <BarChartSkeleton />
              </AdminCardSkeleton>
              <AdminCardSkeleton className="min-h-[280px]">
                <BarChartSkeleton />
              </AdminCardSkeleton>
              <AdminCardSkeleton>
                <FactRowsSkeleton count={8} />
              </AdminCardSkeleton>
            </>
          ) : null}
        </div>

        <aside className="garden-tab-rail">
          <div className="garden-tab-rail-sticky">
            {tab === "health" ? (
              <>
                <AdminCardSkeleton>
                  <FactRowsSkeleton count={4} />
                </AdminCardSkeleton>
                <AdminCardSkeleton>
                  <FactRowsSkeleton count={4} />
                </AdminCardSkeleton>
              </>
            ) : null}

            {tab === "promises" ? (
              <>
                <AdminCardSkeleton className="lg:min-h-[452px]">
                  <DecisionBlocksSkeleton count={3} />
                </AdminCardSkeleton>
                <AdminCardSkeleton>
                  <FactRowsSkeleton count={2} />
                </AdminCardSkeleton>
              </>
            ) : null}

            {tab === "activity" ? (
              <AdminCardSkeleton rows={5} className="flex-1 lg:min-h-[520px]" />
            ) : null}

            {tab === "impact" ? (
              <>
                <AdminCardSkeleton>
                  <FactRowsSkeleton count={2} />
                </AdminCardSkeleton>
                <AdminCardSkeleton>
                  <FactRowsSkeleton count={3} />
                </AdminCardSkeleton>
                <AdminCardSkeleton>
                  <FactRowsSkeleton count={4} />
                </AdminCardSkeleton>
              </>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}

GardenTabSkeleton.displayName = "GardenTabSkeleton";
