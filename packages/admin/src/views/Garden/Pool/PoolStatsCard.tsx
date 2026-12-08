import { StatTile } from "@green-goods/shared/components/Cards/StatTile";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { AdminCard } from "@/components/AdminCard";

export interface PoolStat {
  id: string;
  count: number;
  label: string;
  /** Supporting line under the number (e.g. "Waiting on you", "of 30 · 2 more in campaigns"). */
  note?: string;
  /** Where the tile lands: the list or card that holds what it counts. */
  onOpen?: () => void;
}

/**
 * Full-width stat strip above the Promises tab's two-column workspace (Garden-Promises.dc.html):
 * five tiles on desktop in one divided card, and a horizontal card strip on phones.
 * Each tile with an `onOpen` handler is a real button that jumps to its list; a tile
 * without one (or in the not-set-up zero state) renders calm text.
 */
export function PoolStatsCard({ stats, label }: { stats: readonly PoolStat[]; label: string }) {
  const isFive = stats.length === 5;
  return (
    <div data-component="PoolStatsCard" className="min-w-0">
      <AdminCard
        variant="elevated"
        density="none"
        className="overflow-visible border-0 bg-transparent shadow-none sm:overflow-hidden sm:border sm:border-stroke-soft sm:bg-bg-white sm:shadow-(--gg-card-shadow)"
      >
        <ul
          className={cn(
            "flex gap-2 overflow-x-auto admin-scroll-hidden sm:grid sm:gap-0 sm:divide-x sm:divide-stroke-soft sm:overflow-visible",
            isFive ? "sm:grid-cols-5" : "sm:grid-cols-3"
          )}
          aria-label={label}
        >
          {stats.map((stat) => {
            const body = (
              <StatTile
                label={stat.label}
                value={stat.count}
                delta={stat.note}
                className="[&>span:first-child]:whitespace-nowrap [&>span:last-child]:truncate"
              />
            );
            const tileClass =
              "flex min-w-[132px] shrink-0 flex-col rounded-(--gg-row-radius) border border-stroke-soft bg-bg-white sm:min-w-0 sm:shrink sm:rounded-none sm:border-0 sm:bg-transparent";
            return (
              <li key={stat.id} className={tileClass} data-stat={stat.id}>
                {stat.onOpen && stat.count > 0 ? (
                  <button
                    type="button"
                    onClick={stat.onOpen}
                    className="m3-state-layer block h-full w-full px-4 py-3 text-left [--state-layer-color:var(--text-strong-950)] sm:px-6 sm:py-4"
                  >
                    {body}
                  </button>
                ) : (
                  <div className="px-4 py-3 sm:px-6 sm:py-4">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </AdminCard>
    </div>
  );
}
