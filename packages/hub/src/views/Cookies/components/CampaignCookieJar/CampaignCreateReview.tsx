import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { ReactNode } from "react";
import { AdminCard } from "@/components/AdminCard";
import type { FlowSendStatus } from "@/components/Layout/FlowSendFooter";
import { FlowStatusRow } from "@/components/Layout/FlowStatusRow";
import type { CampaignCookieJarCreateFormProps } from "./CampaignCookieJarCreateForm.types";

export interface CampaignCreateReviewProps extends CampaignCookieJarCreateFormProps {
  /** Where the send stands, in the one row that changes while it works. */
  status: FlowSendStatus;
  /** What the send made, once it landed: the jar, or the transaction awaiting its address. */
  outcome?: ReactNode;
}

/**
 * The Review step: what the jar pays, who can claim, and where its page lives,
 * under one status row that keeps its height through ready, sending, sent and
 * failed (DL-072, DL-080). The flow's footer carries Create Cookie Jar, then
 * Done once the jar exists.
 */
export function CampaignCreateReview({ status, outcome, ...props }: CampaignCreateReviewProps) {
  const {
    formatMessage,
    claimSchedule,
    payoutLabel,
    tokenSymbol,
    aggregation,
    publicCampaignUrl,
    normalizedJarOwner,
  } = props;
  const payout =
    payoutLabel && claimSchedule === "weekly"
      ? formatMessage({ id: "hub.community.cookies.weeklyPayout" }, { amount: payoutLabel })
      : payoutLabel && claimSchedule === "recurring"
        ? formatMessage(
            {
              id: "hub.community.cookies.recurringPayout",
              defaultMessage: "Up to {amount} every 30 days",
            },
            { amount: payoutLabel }
          )
        : (payoutLabel ?? (tokenSymbol || "--"));
  return (
    <div className="space-y-4">
      <FlowStatusRow
        tone={status.tone}
        busy={status.busy}
        title={status.title}
        description={status.description}
      />
      {outcome}
      <AdminCard variant="outlined">
        <FactList frame="inset">
          <FactRow
            label={formatMessage({
              id: "hub.community.cookies.reviewPayout",
              defaultMessage: "Payout",
            })}
            value={payout}
          />
          {normalizedJarOwner ? (
            <FactRow
              label={formatMessage({
                id: "hub.community.cookies.owner",
                defaultMessage: "Jar owner",
              })}
              value={normalizedJarOwner}
            />
          ) : null}
          <FactRow
            label={formatMessage({
              id: "hub.community.cookies.selectedGardens",
              defaultMessage: "Selected gardens",
            })}
            value={aggregation.sources.length}
          />
          <FactRow
            label={formatMessage({
              id: "hub.community.cookies.generatedStewards",
              defaultMessage: "Stewards who can claim",
            })}
            value={aggregation.allowlist.length}
          />
          <FactRow
            label={formatMessage({
              id: "hub.community.cookies.missingStewards",
              defaultMessage: "Gardens without a steward",
            })}
            value={aggregation.missingStewardGardens.length}
          />
          <FactRow
            label={formatMessage({
              id: "hub.community.cookies.generatedCampaignLink",
              defaultMessage: "Campaign page",
            })}
            value={publicCampaignUrl}
          />
        </FactList>
        {claimSchedule === "weekly" && (
          <ul className="mt-3 space-y-1 break-all type-body-sm text-text-sub">
            {aggregation.allowlist.map((address) => (
              <li key={address}>{address}</li>
            ))}
          </ul>
        )}
      </AdminCard>
    </div>
  );
}
