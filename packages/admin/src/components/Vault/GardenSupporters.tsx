import { useFunderLeaderboard } from "@green-goods/shared/hooks/vault/useFunderLeaderboard";
import type { Address } from "@green-goods/shared/types/domain";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardTitle } from "@/components/AdminCard";
import { AdminCardSkeleton } from "@/components/AdminCardSkeleton";
import { FunderRow } from "./FunderRow";

interface GardenSupportersProps {
  gardenAddress: Address;
}

export function GardenSupporters({ gardenAddress }: GardenSupportersProps) {
  const { formatMessage } = useIntl();
  const { funders, totalProtocolYield, isLoading } = useFunderLeaderboard({ gardenAddress });

  if (isLoading) {
    return (
      <AdminCardSkeleton
        title={formatMessage({ id: "app.funders.gardenSupportersTitle" })}
        rows={4}
        rowLead="avatar"
      />
    );
  }

  if (funders.length === 0) {
    return null;
  }

  return (
    <AdminCard variant="elevated" density="none" scrollable>
      <div className="shrink-0 space-y-1 p-4 pb-3 sm:px-5 sm:pt-5 sm:pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AdminCardTitle as="h2">
            {formatMessage({ id: "app.funders.gardenSupportersTitle" })}
          </AdminCardTitle>
          <span className="type-meta text-text-sub">
            {formatMessage({ id: "app.treasury.depositorTotal" }, { count: funders.length })}
          </span>
        </div>
        {totalProtocolYield > 0n ? (
          <div className="pt-1">
            <span className="inline-flex rounded-full bg-success-lighter px-2.5 py-0.5 type-meta font-semibold text-success-dark">
              {formatMessage(
                { id: "app.funders.yieldGenerated" },
                { amount: formatTokenAmount(totalProtocolYield) }
              )}
            </span>
          </div>
        ) : null}
      </div>

      {/* Rail card scrolls inside at about four 88px rows with no "Show All" (DL-217). */}
      <AdminCardBody
        scrollable
        className="max-h-[calc(4*var(--gg-item-row-height)+3*var(--gg-list-gap))] px-4 pt-0 pb-4 sm:px-5 sm:pb-5"
      >
        <ul className="flex flex-col gap-(--gg-list-gap)">
          {funders.map((funder) => (
            <li key={funder.address}>
              <FunderRow funder={funder} />
            </li>
          ))}
        </ul>
      </AdminCardBody>
    </AdminCard>
  );
}
