import { AdminSelect, AdminTextField } from "@/components/AdminTextField";
import { CampaignCookieJarAssetPicker } from "./CampaignCookieJarAssetPicker";
import type { CampaignCookieJarCreateFormProps } from "./CampaignCookieJarCreateForm.types";

export function CampaignPayoutSection(props: CampaignCookieJarCreateFormProps) {
  const {
    formatMessage,
    payoutAssets,
    selectedAssetId,
    setSelectedAssetId,
    claimAmount,
    setClaimAmount,
    claimSchedule,
    setClaimSchedule,
    tokenSymbol,
  } = props;
  return (
    <section>
      <div className="space-y-4">
        {claimSchedule !== "weekly" && (
          <CampaignCookieJarAssetPicker
            assets={payoutAssets}
            selectedAssetId={selectedAssetId}
            onSelect={setSelectedAssetId}
          />
        )}
        <AdminSelect
          id="campaign-cookie-jar-claim-schedule"
          label={formatMessage({
            id: "hub.community.cookies.claimSchedule",
            defaultMessage: "Claim schedule",
          })}
          value={claimSchedule}
          onChange={(event) =>
            setClaimSchedule(
              event.target.value === "weekly"
                ? "weekly"
                : event.target.value === "recurring"
                  ? "recurring"
                  : "one-time"
            )
          }
        >
          <option value="one-time">
            {formatMessage({
              id: "hub.community.cookies.oneTimeClaim",
              defaultMessage: "One-time claim",
            })}
          </option>
          <option value="recurring">
            {formatMessage({
              id: "hub.community.cookies.recurringClaim",
              defaultMessage: "Every 30 days",
            })}
          </option>
          {props.weeklyAvailable &&
            payoutAssets.some((asset) => asset.id === "usdc" && asset.supported) && (
              <option value="weekly">
                {formatMessage({ id: "hub.community.cookies.weekly" })}
              </option>
            )}
        </AdminSelect>
        {claimSchedule === "weekly" && (
          <p className="type-body-sm text-text-sub">
            {formatMessage({ id: "hub.community.cookies.weeklyHint" })}
          </p>
        )}
        <div className="flex items-center gap-2">
          <AdminTextField
            id="campaign-cookie-jar-claim-amount"
            className="min-w-0 flex-1"
            label={
              claimSchedule === "recurring"
                ? formatMessage({
                    id: "hub.community.cookies.maximumClaimPerSteward",
                    defaultMessage: "Maximum claim per steward",
                  })
                : formatMessage({
                    id: "hub.community.cookies.claimAmountPerSteward",
                    defaultMessage: "Claim amount per steward",
                  })
            }
            value={claimAmount}
            onChange={(event) => setClaimAmount(event.target.value)}
            placeholder="0.00"
            inputProps={{ inputMode: "decimal", readOnly: claimSchedule === "weekly" }}
          />
          {/* mb-3 centres the unit on the field's box, whose middle sits 6px above the
              field's: the label above it is 24px, the message line under it 36px. */}
          <span className="mb-3 inline-flex min-h-11 items-center rounded-[var(--m3-shape-full)] border border-stroke-soft px-3 type-label-sm text-text-sub">
            {tokenSymbol || "TOKEN"}
          </span>
        </div>
      </div>
    </section>
  );
}
