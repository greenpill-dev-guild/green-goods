import type {
  IssuerSafeThreshold,
  VoucherIssuerReserve,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { voucherCount } from "./voucherPresentation";

type FormatMessage = (
  descriptor: { id: string; defaultMessage?: string },
  values?: Record<string, string | number>
) => string;

export interface ReserveFactEntry {
  id: string;
  label: string;
  value: string;
  note: string;
}

/** Waiting-reward explanation sentence shared by the reserve summary card and details dialog. */
export function reserveWaitingBody(
  reserve: VoucherIssuerReserve,
  formatMessage: FormatMessage
): string {
  const { issuer, allowance } = reserve;
  const count = (units: bigint) => voucherCount(units, issuer.decimals);
  const ceilingPublished = allowance.ceiling !== null;
  return [
    allowance.left === 0n
      ? allowance.garden
        ? formatMessage(
            {
              id: "hub.garden.pool.voucher.reserve.gardenUsedUp",
              defaultMessage: "The allowance for {garden} is used up.",
            },
            { garden: allowance.garden }
          )
        : formatMessage({
            id: "hub.garden.pool.voucher.reserve.rewardsUsedUp",
            defaultMessage: "The allowance for promised rewards is used up.",
          })
      : allowance.garden
        ? formatMessage(
            {
              id: "hub.garden.pool.voucher.reserve.gardenLeft",
              defaultMessage:
                "The allowance for {garden} has {left} left, less than the reward needs.",
            },
            { garden: allowance.garden, left: count(allowance.left) }
          )
        : formatMessage(
            {
              id: "hub.garden.pool.voucher.reserve.rewardsLeft",
              defaultMessage:
                "The allowance for promised rewards has {left} left, less than the reward needs.",
            },
            { left: count(allowance.left) }
          ),
    ceilingPublished
      ? formatMessage({
          id: "hub.garden.pool.voucher.reserve.raiseToSend",
          defaultMessage: "Raise it so the reward can be sent.",
        })
      : formatMessage({
          id: "hub.garden.pool.voucher.reserve.raiseAfterPolicy",
          defaultMessage:
            "It can be raised once your published reserve policy sets an allowance ceiling.",
        }),
    formatMessage({
      id: "hub.garden.pool.voucher.reserve.noSetAside",
      defaultMessage: "Promised rewards don’t set vouchers aside.",
    }),
  ].join(" ");
}

/** Structured reserve facts for the Reserve Details dialog. */
export function buildReserveFacts(
  reserve: VoucherIssuerReserve,
  safe: IssuerSafeThreshold | undefined,
  formatMessage: FormatMessage
): ReserveFactEntry[] {
  const { issuer, allowance, terms, cap } = reserve;
  const count = (units: bigint) => voucherCount(units, issuer.decimals);

  return [
    {
      id: "allowance",
      label: allowance.garden
        ? formatMessage(
            {
              id: "hub.garden.pool.voucher.reserve.allowance",
              defaultMessage: "Allowance for {garden}",
            },
            { garden: allowance.garden }
          )
        : formatMessage({
            id: "hub.garden.pool.voucher.reserve.allowanceRewards",
            defaultMessage: "Allowance for promised rewards",
          }),
      value:
        allowance.limit === null
          ? formatMessage(
              {
                id: "hub.garden.pool.voucher.reserve.allowanceLeftOnly",
                defaultMessage: "{left} left",
              },
              { left: count(allowance.left) }
            )
          : formatMessage(
              {
                id: "hub.garden.pool.voucher.reserve.allowanceLeft",
                defaultMessage: "{left} left of {of}",
              },
              { left: count(allowance.left), of: count(allowance.limit) }
            ),
      note: allowance.garden
        ? formatMessage({
            id: "hub.garden.pool.voucher.reserve.allowanceNote",
            defaultMessage: "What their promised rewards can draw",
          })
        : formatMessage({
            id: "hub.garden.pool.voucher.reserve.allowanceNoteRewards",
            defaultMessage: "What they can still draw from your reserve",
          }),
    },
    {
      id: "ceiling",
      label: formatMessage({
        id: "hub.garden.pool.voucher.reserve.allowanceCeiling",
        defaultMessage: "Allowance ceiling",
      }),
      value:
        allowance.ceiling === null
          ? formatMessage({
              id: "hub.garden.pool.voucher.reserve.allowanceCeilingUnset",
              defaultMessage: "Not set",
            })
          : String(count(allowance.ceiling)),
      note: formatMessage({
        id: "hub.garden.pool.voucher.reserve.allowanceCeilingNote",
        defaultMessage: "Set by your published reserve policy",
      }),
    },
    {
      id: "terms",
      label: formatMessage({
        id: "hub.garden.pool.voucher.reserve.terms",
        defaultMessage: "Service terms",
      }),
      value:
        terms === null || terms === "varies"
          ? terms === "varies"
            ? formatMessage({
                id: "hub.garden.pool.voucher.reserve.termsVary",
                defaultMessage: "Varies by offer",
              })
            : formatMessage({
                id: "hub.garden.pool.voucher.reserve.termsUnread",
                defaultMessage: "No live offer read",
              })
          : formatMessage(
              { id: "hub.garden.pool.voucher.version", defaultMessage: "Version {version}" },
              { version: terms.version.toString() }
            ),
      note:
        terms === null || terms === "varies"
          ? formatMessage({
              id: "hub.garden.pool.voucher.reserve.termsFromOffers",
              defaultMessage: "From your live offers",
            })
          : terms.returns.kind === "usable-hours"
            ? formatMessage(
                {
                  id: "hub.garden.pool.voucher.reserve.returnsByHours",
                  defaultMessage: "Returns by usable time, out of {hours} hours",
                },
                { hours: terms.returns.of }
              )
            : formatMessage(
                {
                  id: "hub.garden.pool.voucher.reserve.returnsByDays",
                  defaultMessage: "Returns by days of access, out of {days}",
                },
                { days: terms.returns.of }
              ),
    },
    {
      id: "approvals",
      label: formatMessage({
        id: "hub.garden.pool.voucher.reserve.approvals",
        defaultMessage: "Approvals",
      }),
      value: formatMessage({
        id: "hub.garden.pool.voucher.reserve.eachBooking",
        defaultMessage: "Each booking",
      }),
      note:
        safe?.status === "observed" && safe.threshold !== null && safe.owners !== null
          ? formatMessage(
              {
                id: "hub.garden.pool.voucher.reserve.safeSigns",
                defaultMessage:
                  "{threshold, plural, one {Your Safe signs each one, # signature} other {Your Safe signs each one, # of {owners} signatures}}",
              },
              { threshold: safe.threshold, owners: safe.owners }
            )
          : formatMessage({
              id: "hub.garden.pool.voucher.reserve.safeSignsUnread",
              defaultMessage: "Your Safe signs each one",
            }),
    },
    {
      id: "cap",
      label: formatMessage({
        id: "hub.garden.pool.voucher.reserve.cap",
        defaultMessage: "Issuer cap",
      }),
      value:
        cap.ceiling === null
          ? formatMessage(
              {
                id: "hub.garden.pool.voucher.reserve.capIssued",
                defaultMessage: "{issued} issued",
              },
              { issued: count(cap.issued) }
            )
          : formatMessage(
              {
                id: "hub.garden.pool.voucher.reserve.capValue",
                defaultMessage: "{issued} of {ceiling}",
              },
              { issued: count(cap.issued), ceiling: count(cap.ceiling) }
            ),
      note:
        cap.ceiling === null
          ? reserve.policy?.state === "unreadable"
            ? formatMessage({
                id: "hub.garden.pool.voucher.reserve.capUnreadable",
                defaultMessage: "Your published policy can’t be read right now.",
              })
            : formatMessage({
                id: "hub.garden.pool.voucher.reserve.capMissing",
                defaultMessage: "No published ceiling yet.",
              })
          : formatMessage({
              id: "hub.garden.pool.voucher.reserve.capNote",
              defaultMessage: "Published policy, monitored. Not enforced yet.",
            }),
    },
  ];
}
