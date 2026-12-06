import { Alert } from "@green-goods/shared/components/Alert";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { TxActPhase } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { VoucherStartProgress } from "@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController";
import {
  type IssuerSafeThreshold,
  type StandingApprovalTerms,
  selectVoucherAcceptanceChecks,
  validStandingApprovalTerms,
  VOUCHER_START_FALLBACK_SECONDS,
  type VoucherAsk,
  type VoucherStandingApproval,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { useState } from "react";
import { useIntl } from "react-intl";
import type { AdminDialogProps } from "@/components/AdminDialog";
import { AdminTextField } from "@/components/AdminTextField";
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";
import { VoucherAcceptanceChecks } from "./VoucherAcceptanceChecks";
import { FactValue, VoucherActDialog, WithPerson } from "./VoucherActDialog";
import { VoucherStartList } from "./VoucherStartList";
import { dueDateText, exactTime } from "./poolTime";
import { voucherCount, voucherSafeNote } from "./voucherPresentation";

const DAY_SECONDS = 86_400;

export interface VoucherApproveDialogProps {
  /** A booking of the offer to approve; the dialog is open while one is set. */
  ask: VoucherAsk | null;
  /** The offer the booking is for. */
  title: string;
  /** The issuer Safe's signature rule, read from the Safe. */
  safe: IssuerSafeThreshold | undefined;
  /** The offer's standing approval as the escrow has it: undefined while it reads. */
  standing: VoucherStandingApproval | null | undefined;
  nowMs: number;
  /** Offline, or another act is with the wallet or the chain: the row's state, live while open. */
  disabled: boolean;
  tone?: AdminDialogProps["tone"];
  onClose: () => void;
  onApprove: (ask: VoucherAsk, terms: StandingApprovalTerms) => Promise<void>;
}

const DEFAULT_CAPACITY = 12;
const DEFAULT_PER_MEMBER = 1;
const DEFAULT_DAYS = 30;
const wholeNumber = (value: string) => (/^[0-9]{1,6}$/.test(value.trim()) ? Number(value) : NaN);

/**
 * Approve an offer's bookings (`SIssuer` · Approve offer, PRD-1598): the issuer's Safe approves
 * every booking of this offer once, up to a number of bookings, a number per member and an end
 * date, so members deposit without waiting for a signature round each time. It writes to the
 * voucher escrow, not the pool, so it carries a plain description rather than the pool's target
 * line, shows how much of any current approval is used, and says plainly that approving isn't
 * accepting. The Safe's signature count comes from the Safe.
 */
export function VoucherApproveDialog({
  ask,
  title,
  safe,
  standing,
  nowMs,
  disabled,
  tone,
  onClose,
  onApprove,
}: VoucherApproveDialogProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const setup = ask?.setup ?? null;
  const current = standing?.exists ? standing : null;
  const [capacity, setCapacity] = useState("");
  const [perMember, setPerMember] = useState("");
  const [days, setDays] = useState("");
  const [askKey, setAskKey] = useState<string | null>(null);
  // Each opened ask starts from the offer's current approval, or the defaults.
  const key = ask ? `${ask.commitmentId}-${ask.buyer}-${ask.claimHash}` : null;
  if (key !== askKey) {
    setAskKey(key);
    setCapacity(String(current?.capacity ?? DEFAULT_CAPACITY));
    setPerMember(String(current?.perBuyerLimit ?? DEFAULT_PER_MEMBER));
    setDays(String(DEFAULT_DAYS));
  }
  const nowSeconds = Math.floor(nowMs / 1000);
  const terms: StandingApprovalTerms = {
    capacity: wholeNumber(capacity),
    perBuyerLimit: wholeNumber(perMember),
    expiresAt: nowSeconds + wholeNumber(days) * DAY_SECONDS,
  };
  const valid = validStandingApprovalTerms(terms, nowSeconds);
  const capacityError =
    capacity !== "" && !(terms.capacity > 0)
      ? formatMessage({
          id: "hub.garden.pool.voucher.offer.capacityError",
          defaultMessage: "Enter a whole number of bookings",
        })
      : current && terms.capacity <= current.used
        ? formatMessage(
            {
              id: "hub.garden.pool.voucher.offer.belowUsed",
              defaultMessage:
                "{used, plural, one {# booking already uses} other {# bookings already use}} this approval, so none would be left",
            },
            { used: current.used }
          )
        : undefined;
  const perMemberError =
    perMember !== "" && !(terms.perBuyerLimit > 0 && terms.perBuyerLimit <= terms.capacity)
      ? formatMessage({
          id: "hub.garden.pool.voucher.offer.perMemberError",
          defaultMessage: "Between 1 and the bookings in all",
        })
      : undefined;
  const daysError =
    days !== "" && !(wholeNumber(days) > 0)
      ? formatMessage({
          id: "hub.garden.pool.voucher.offer.daysError",
          defaultMessage: "Enter a whole number of days",
        })
      : undefined;
  return (
    <VoucherActDialog
      open={ask !== null}
      onClose={onClose}
      tone={tone}
      title={formatMessage({
        id: "hub.garden.pool.voucher.offer.title",
        defaultMessage: "Approve Bookings for This Offer?",
      })}
      description={title}
      confirmLabel={
        ask?.issuer.execution === "safe-file"
          ? formatMessage({
              id: "hub.garden.pool.voucher.live.download",
              defaultMessage: "Download Safe File",
            })
          : formatMessage({
              id: "hub.garden.pool.voucher.offer.confirm",
              defaultMessage: "Approve Bookings",
            })
      }
      confirmDisabled={disabled || !valid}
      act={async () => {
        if (ask && valid) await onApprove(ask, terms);
      }}
      note={voucherSafeNote(safe, formatMessage, ask?.issuer.execution)}
    >
      {ask && setup ? (
        <FactList frame="card">
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.voucher.offer.current",
              defaultMessage: "Approved now",
            })}
            value={
              standing === undefined ? (
                formatMessage({
                  id: "hub.garden.pool.voucher.offer.reading",
                  defaultMessage: "Reading the escrow…",
                })
              ) : standing === null ? (
                formatMessage({
                  id: "hub.garden.pool.voucher.offer.unread",
                  defaultMessage: "Couldn’t read the current approval",
                })
              ) : !current ? (
                formatMessage({
                  id: "hub.garden.pool.voucher.offer.none",
                  defaultMessage: "Nothing yet: each booking waits for the Safe",
                })
              ) : (
                <FactValue
                  value={formatMessage(
                    {
                      id: "hub.garden.pool.voucher.offer.usage",
                      defaultMessage: "{used} of {capacity} used, {remaining} left",
                    },
                    {
                      used: current.used,
                      capacity: current.capacity,
                      remaining: current.remaining,
                    }
                  )}
                  note={
                    current.revoked
                      ? formatMessage({
                          id: "hub.garden.pool.voucher.offer.revoked",
                          defaultMessage: "Revoked: new bookings wait for the Safe",
                        })
                      : current.expiresAt * 1000 <= nowMs
                        ? formatMessage({
                            id: "hub.garden.pool.voucher.offer.expired",
                            defaultMessage: "Ended: new bookings wait for the Safe",
                          })
                        : formatMessage(
                            {
                              id: "hub.garden.pool.voucher.offer.until",
                              defaultMessage: "Until {date}",
                            },
                            { date: dueDateText(intl, current.expiresAt * 1000, nowMs) }
                          )
                  }
                />
              )
            }
          />
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.voucher.offer.perBooking",
              defaultMessage: "Each booking",
            })}
            value={formatMessage(
              {
                id: "hub.garden.pool.voucher.vouchers",
                defaultMessage:
                  "{count, plural, one {# {issuer} voucher} other {# {issuer} vouchers}}",
              },
              {
                count: voucherCount(setup.voucherUnits, ask.issuer.decimals),
                issuer: ask.issuer.name,
              }
            )}
          />
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.voucher.fact.terms",
              defaultMessage: "Terms",
            })}
            value={formatMessage(
              {
                id: "hub.garden.pool.voucher.version",
                defaultMessage: "Version {version}",
              },
              { version: ask.agreed.revision.toString() }
            )}
          />
        </FactList>
      ) : null}
      <AdminTextField
        label={formatMessage({
          id: "hub.garden.pool.voucher.offer.capacity",
          defaultMessage: "Bookings in all",
        })}
        value={capacity}
        onChange={(event) => setCapacity(event.target.value)}
        error={capacityError}
        helperText={formatMessage({
          id: "hub.garden.pool.voucher.offer.capacityHelp",
          defaultMessage: "A cancelled booking gives its place back.",
        })}
        inputProps={{ inputMode: "numeric", pattern: "[0-9]*" }}
        disabled={disabled}
        required
      />
      <AdminTextField
        label={formatMessage({
          id: "hub.garden.pool.voucher.offer.perMember",
          defaultMessage: "Bookings per member",
        })}
        value={perMember}
        onChange={(event) => setPerMember(event.target.value)}
        error={perMemberError}
        inputProps={{ inputMode: "numeric", pattern: "[0-9]*" }}
        disabled={disabled}
        required
      />
      <AdminTextField
        label={formatMessage({
          id: "hub.garden.pool.voucher.offer.days",
          defaultMessage: "Days it lasts",
        })}
        value={days}
        onChange={(event) => setDays(event.target.value)}
        error={daysError}
        helperText={
          valid
            ? formatMessage(
                { id: "hub.garden.pool.voucher.offer.daysHelp", defaultMessage: "Until {date}" },
                { date: exactTime(intl, terms.expiresAt * 1000) }
              )
            : undefined
        }
        inputProps={{ inputMode: "numeric", pattern: "[0-9]*" }}
        disabled={disabled}
        required
      />
      <Alert
        variant="info"
        title={formatMessage({
          id: "hub.garden.pool.voucher.offer.noteTitle",
          defaultMessage: "Members can book and deposit without waiting for you",
        })}
      >
        {formatMessage({
          id: "hub.garden.pool.voucher.offer.noteBody",
          defaultMessage:
            "It isn’t acceptance: you still accept each booking. Approving again replaces these numbers, and the Safe can revoke it at any time.",
        })}
      </Alert>
    </VoucherActDialog>
  );
}

export interface VoucherAcceptDialogProps {
  /** The booking to accept; the dialog is open while one is set. */
  ask: VoucherAsk | null;
  /** The offer the booking is for. */
  title: string;
  /** The pool the acceptance writes to. */
  target: PoolWriteTarget;
  /** The clock the checks read against, in seconds. */
  now: number;
  /** Where this ask's acceptance stands, from here or its row. */
  phase: TxActPhase;
  /** Where this ask's start stands once its acceptance lands; null while no ask is open. */
  start: VoucherStartProgress | null;
  /** The pool's chain, where all three sends land. */
  chainId: number;
  /** Offline, or another act is with the wallet or the chain. */
  disabled: boolean;
  tone?: AdminDialogProps["tone"];
  onClose: () => void;
  onAccept: (ask: VoucherAsk, now: number) => Promise<unknown>;
}

/**
 * Accept and Start a booking (`SIssuer` · Accept, DL-193): the pool's steward
 * accepts through `acceptServiceClaim`, which needs the member's current
 * consent, the issuer's approval, the confirmed deposit and an unexpired
 * deadline, then sends the booking's start from their own wallet. The dialog
 * lists those four checks, and Accept and Start stays off while any fails (V5).
 * It names the pool it writes to, says up front that the wallet asks three
 * times and what the start's network fee is, and fills in each send as it
 * lands. A member issuer's booking (`SIssuer` · Accept member booking) names
 * the member's own terms and approval, and says the steward couldn't have
 * given that approval.
 */
export function VoucherAcceptDialog({
  ask,
  title,
  target,
  now,
  phase,
  start,
  chainId,
  disabled,
  tone,
  onClose,
  onAccept,
}: VoucherAcceptDialogProps) {
  const { formatMessage } = useIntl();
  const checks = ask ? selectVoucherAcceptanceChecks(ask, now) : null;
  return (
    <WithPerson address={ask?.buyer}>
      {(name) => (
        <VoucherActDialog
          open={ask !== null}
          onClose={onClose}
          tone={tone}
          title={formatMessage(
            { id: "hub.garden.pool.voucher.accept.title", defaultMessage: "Accept {name}?" },
            { name }
          )}
          description={title}
          target={<PoolTarget target={target} />}
          confirmLabel={formatMessage({
            id: "hub.garden.pool.voucher.acceptStart.confirm",
            defaultMessage: "Accept and Start",
          })}
          confirmDisabled={disabled || !checks?.ready}
          act={async () => {
            if (ask) await onAccept(ask, now);
          }}
          note={formatMessage({
            id: "hub.garden.pool.voucher.acceptStart.wallet",
            defaultMessage: "Your wallet will ask you to approve up to three times.",
          })}
          progress={null}
        >
          {ask && checks ? (
            <VoucherAcceptanceChecks ask={ask} name={name} checks={checks} nowMs={now * 1000} />
          ) : null}
          {ask && start ? (
            <VoucherStartList
              accept={phase}
              start={start}
              estimatedFee={ask.setup?.startFee ?? null}
              name={name}
              chainId={chainId}
            />
          ) : null}
          <Alert
            variant="info"
            title={formatMessage({
              id: "hub.garden.pool.voucher.acceptStart.noteTitle",
              defaultMessage: "Starting doesn’t mean the service was delivered",
            })}
          >
            {ask?.issuer.kind === "individual"
              ? formatMessage(
                  {
                    id: "hub.garden.pool.voucher.accept.noteBodyMember",
                    defaultMessage:
                      "You accept as the pool’s steward. {issuer}’s approval was required first; you couldn’t give it for them.",
                  },
                  { issuer: ask.issuer.name }
                )
              : formatMessage(
                  {
                    id: "hub.garden.pool.voucher.acceptStart.noteBody",
                    defaultMessage:
                      "If the start doesn’t go, the booking stays accepted, and {name} can start it from the app {minutes} minutes after you accept.",
                  },
                  { name, minutes: VOUCHER_START_FALLBACK_SECONDS / 60 }
                )}
          </Alert>
        </VoucherActDialog>
      )}
    </WithPerson>
  );
}
