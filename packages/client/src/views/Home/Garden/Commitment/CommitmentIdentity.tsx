import { AddressDisplay } from "@green-goods/shared/components/AddressDisplay";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import {
  type CommitmentContributorRecord,
  type CommitmentMetadataV1,
  type CommitmentReadModel,
  type CommitmentSeat,
  commitmentNeedsSeat,
} from "@green-goods/shared/commitment-pooling";
import { useGoodDollarPrice } from "@green-goods/shared/hooks/blockchain/useGoodDollarPrice";
import type { Address } from "@green-goods/shared/types/domain";
import { RiGroupLine } from "@remixicon/react";
import { useId } from "react";
import { useIntl } from "react-intl";

import {
  presentState,
  promisePayoutOf,
  PromiseRewardParts,
  promiseRewardOf,
  rewardLinePayout,
  promiseRewardText,
  rewardsNeedPrice,
} from "@/components/Features/Commitments";
import { UsdcRequestReceipts } from "@/components/Features/Commitments/UsdcRequestReceipts";
import { CommitmentPeople, confirmerOf } from "./CommitmentPeople";
import { Provenance } from "./ConfirmOutcome";
import type { StatusBand } from "./statusBand";

const BAND_TONE_CLASS = {
  neutral: "border-stroke-soft-200 bg-bg-weak-50",
  waiting: "border-stroke-soft-200 bg-bg-weak-50",
  attention: "border-warning-light bg-warning-lighter",
  kept: "border-success-light bg-success-lighter",
} as const;

export interface CommitmentIdentityProps {
  commitment: CommitmentReadModel;
  contributors: CommitmentContributorRecord[];
  seat: CommitmentSeat | null;
  band: StatusBand | null;
  metadata: CommitmentMetadataV1 | null;
  /** The count and unit, already in words, or null when the record has none. */
  units: string | null;
  /** Whether the reader could join the team; the section only hints at it. */
  joinable: boolean;
  viewer: Address | null;
  /** The stewards of the promise's garden, when the page knows them. */
  stewards: readonly Address[];
  /**
   * A voucher booking or a request's rewards say where they stand themselves: one sentence
   * in place of the promise's own, its tone, whether it needs the reader, and a booking's one
   * pill in place of the promise's state, which reads "Offered" through the whole deposit.
   */
  serviceBand?: {
    sentence: string;
    tone: StatusBand["tone"];
    needsYou: boolean;
    pill?: {
      labelId: string;
      tone: "success" | "warning" | "error" | "info" | "neutral";
    } | null;
  } | null;
  /**
   * A member's booking says what was promised in its own card (what you get, your voucher, who
   * offers it), so the promise's section steps aside.
   */
  promisedInBooking?: boolean;
  /** What a booking of the reader's own voucher offer takes, among the facts they set. */
  serviceTakes?: string | null;
  /**
   * The request's rewards draw in their own section, each on its row with the vouchers first, so
   * the facts here don't repeat the G$ ahead of them.
   */
  rewardsBelow?: boolean;
}

/**
 * Status first, then what was promised.
 *
 * A status read after the people and the progress is a status nobody reads, so
 * the block leads: the state's pill, a marker when it needs the reader, and one
 * sentence, written from the reader's seat, about who acts next. The pill is
 * said once; the facts below carry no second copy of it, and they include the
 * reward its record carries, so it stays in sight after the promise is taken up.
 */
export function CommitmentIdentity({
  commitment,
  contributors,
  seat,
  band,
  metadata,
  units,
  joinable,
  viewer,
  stewards,
  serviceBand = null,
  serviceTakes = null,
  rewardsBelow = false,
  promisedInBooking = false,
}: CommitmentIdentityProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const headingId = useId();
  const promised = promiseRewardOf(commitment, metadata);
  const usdcRequest = metadata?.rewardVersion === 2 && promised !== null;
  const rewards =
    rewardsBelow && !usdcRequest ? [] : [promised].filter((reward) => reward !== null);
  // Today's G$ price is read only for a reward whose dollars can't be read from its record.
  const price = useGoodDollarPrice({ enabled: rewardsNeedPrice(rewards) });
  const payout = promisePayoutOf(commitment, { pastDue: band?.pastDue });
  const [onlyReward] = rewards;
  const reward = promiseRewardText({
    intl,
    rewards,
    price: price.state,
    payout: rewardLinePayout(onlyReward, payout),
  });
  // A reward paid in more than one token shows each part on its own row (PRD-1556). Where the
  // service section below carries the G$ and voucher rewards, only the Safe-paid parts show here.
  const partsReward = rewardsBelow
    ? promised?.others?.length
      ? { ...promised, wei: 0n, centsAsSet: null }
      : undefined
    : onlyReward;
  const rewardParts = usdcRequest ? (
    <UsdcRequestReceipts
      commitment={commitment}
      contributors={contributors}
      rewardVersion={metadata.rewardVersion}
    />
  ) : partsReward?.others?.length ? (
    <PromiseRewardParts
      reward={partsReward}
      chainId={commitment.chainId}
      commitmentId={commitment.commitmentId}
      viewer={viewer}
      payout={payout}
    />
  ) : null;
  // The band says when an untaken promise is past due, and the pill says it with it.
  const state = presentState(commitment.derivedState, { pastDue: band?.pastDue });
  // A booking's stage can wait on others while the promise itself waits on the reader (Confirm
  // It Was Kept while a transfer is on its way): either one needing the reader says so.
  const needsYou = Boolean(serviceBand?.needsYou) || commitmentNeedsSeat({ commitment, seat });
  const tone = serviceBand
    ? needsYou
      ? "attention"
      : serviceBand.tone
    : (band?.tone ?? "neutral");
  const kept = commitment.derivedState === "FULFILLED" || commitment.derivedState === "RECONCILED";
  // The sentence names who acts next when one person does: whoever confirms it,
  // or, once kept, whoever confirmed it. Otherwise it says the same thing unnamed.
  const person =
    band?.named?.who === "keptBy"
      ? (commitment.fulfilledBy ?? null)
      : band?.named?.who === "confirmer"
        ? confirmerOf(commitment, contributors)
        : null;
  const sentenceId = band?.named && person ? band.named.bodyId : band?.bodyId;
  // The sentence already says who confirmed it on the ordinary path; a fallback's
  // news is its path and reason, which the provenance line carries.
  const fallbackKept =
    kept && Boolean(commitment.confirmationPath) && commitment.confirmationPath !== "ORDINARY";
  return (
    <>
      <section
        className={`rounded-[var(--radius-lg)] border p-4 ${BAND_TONE_CLASS[tone]}`}
        data-component="CommitmentStatusBand"
        data-tone={tone}
        aria-label={formatMessage({ id: "app.commitment.status.label" })}
      >
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge size="sm" variant={serviceBand?.pill?.tone ?? state.tone} showIcon={false}>
            {formatMessage({ id: serviceBand?.pill?.labelId ?? state.labelId })}
          </StatusBadge>
          {needsYou ? (
            <span className="text-xs font-medium text-warning-dark">
              {formatMessage({ id: "app.commitments.row.needsYou" })}
            </span>
          ) : null}
        </div>
        {serviceBand ? (
          <p className="mt-2 text-sm leading-relaxed text-text-strong-950">
            {serviceBand.sentence}
          </p>
        ) : sentenceId ? (
          <p className="mt-2 text-sm leading-relaxed text-text-strong-950">
            {formatMessage(
              { id: sentenceId },
              {
                name: person ? (
                  <AddressDisplay
                    key="person"
                    address={person}
                    interactive={false}
                    className="inline"
                  />
                ) : null,
              }
            )}
          </p>
        ) : null}
        {fallbackKept ? (
          <div className="mt-2">
            <Provenance commitment={commitment} />
          </div>
        ) : null}
      </section>

      {promisedInBooking ? null : (
        <section
          className="rounded-[var(--radius-lg)] border border-stroke-soft-200 bg-bg-white-0 p-4"
          aria-labelledby={headingId}
        >
          <h2 id={headingId} className="text-sm font-semibold leading-5 text-text-strong-950">
            {formatMessage({ id: "app.commitment.promised.title" })}
          </h2>
          <CommitmentPeople
            commitment={commitment}
            contributors={contributors}
            seat={seat}
            units={units}
            takes={serviceTakes}
            reward={reward}
            rewardParts={rewardParts}
            viewer={viewer}
            stewards={stewards}
          />
          {metadata?.note ? (
            <p className="mt-2 text-sm leading-relaxed text-text-sub-600">{metadata.note}</p>
          ) : null}
          {metadata?.links && metadata.links.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm">
              {metadata.links.map((link) => (
                <li key={link.url} className="truncate">
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-primary-on-surface underline-offset-2 hover:underline"
                    title={link.url}
                  >
                    {link.label ?? link.url}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          {joinable ? (
            <p className="mt-3 flex items-center gap-2 text-xs text-text-sub-600">
              <RiGroupLine className="h-4 w-4 shrink-0" aria-hidden="true" />
              {formatMessage({ id: "app.commitment.team.openInvite" })}
            </p>
          ) : null}
        </section>
      )}
    </>
  );
}
