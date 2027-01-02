import type { HypercertRecord } from "@green-goods/shared/types/hypercerts";
import { formatDate } from "@green-goods/shared/utils/time";
import { useIntl } from "react-intl";
import { EnsAddressText } from "@/components/EnsAddressText";
import { RetryAlert } from "@/components/RetryAlert";

/** Who claimed units of the hypercert. Claims left out could not be read, which is not none yet. */
export function HypercertClaims({
  claims,
  isRetrying,
  onRetry,
}: {
  claims: HypercertRecord["allowlistEntries"];
  isRetrying: boolean;
  onRetry: () => void;
}) {
  const { formatMessage, locale } = useIntl();

  if (!claims) {
    return (
      <RetryAlert variant="error" isRetrying={isRetrying} onRetry={onRetry}>
        {formatMessage({ id: "app.hypercerts.detail.claimsUnread" })}
      </RetryAlert>
    );
  }

  if (claims.length === 0) {
    return (
      <section className="surface-inset p-6 type-body text-text-sub">
        {formatMessage({ id: "app.hypercerts.detail.noClaims" })}
      </section>
    );
  }

  return (
    <section className="surface-inset p-6">
      <h3 className="type-body font-semibold text-text-strong">
        {formatMessage({ id: "app.hypercerts.detail.claims" })}
      </h3>
      <div className="mt-3 overflow-hidden rounded-md border border-stroke-soft">
        <div className="grid grid-cols-[2fr_1fr_1fr] gap-2 border-b border-stroke-soft bg-bg-weak px-4 py-2 type-meta-sm font-medium text-text-sub">
          <span>{formatMessage({ id: "app.hypercerts.detail.claims.claimer" })}</span>
          <span>{formatMessage({ id: "app.hypercerts.detail.claims.units" })}</span>
          <span>{formatMessage({ id: "app.hypercerts.detail.claims.date" })}</span>
        </div>
        <div className="divide-y divide-stroke-soft">
          {claims.map((claim) => (
            <div
              key={claim.id}
              className="grid grid-cols-[2fr_1fr_1fr] gap-2 px-4 py-3 type-meta text-text-sub"
            >
              <EnsAddressText address={claim.claimant} className="text-text-strong" />
              <span>{claim.units.toLocaleString()}</span>
              <span>
                {claim.claimedAt
                  ? formatDate(claim.claimedAt * 1000, { locale, dateStyle: "medium" })
                  : formatMessage({ id: "app.hypercerts.detail.dateUnknown" })}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
