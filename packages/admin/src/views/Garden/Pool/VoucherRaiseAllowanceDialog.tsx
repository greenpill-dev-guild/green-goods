import { Alert } from "@green-goods/shared/components/Alert";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import {
  allowanceRefusalOf,
  type IssuerSafeThreshold,
  parseVoucherAmount,
  type VoucherAllowanceRefusal,
  selectAllowanceRaise,
  type VoucherIssuerReserve,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { useState } from "react";
import { useIntl } from "react-intl";
import { formatUnits } from "viem";
import type { AdminDialogProps } from "@/components/AdminDialog";
import { AdminTextField } from "@/components/AdminTextField";
import { FactValue, VoucherActDialog, WithPerson } from "./VoucherActDialog";
import { voucherCount, voucherSafeNote } from "./voucherPresentation";

export interface VoucherRaiseAllowanceDialogProps {
  /** The reserve whose allowance to raise; the dialog is open while one is set. */
  reserve: VoucherIssuerReserve | null;
  /** The issuer Safe's signature rule, read from the Safe. */
  safe: IssuerSafeThreshold | undefined;
  /** Offline, or another act is with the wallet or the chain: the card's state, live while open. */
  disabled: boolean;
  tone?: AdminDialogProps["tone"];
  onClose: () => void;
  onRaise: (reserve: VoucherIssuerReserve, allowance: bigint) => Promise<void>;
}

/**
 * Raise an allowance (`SIssuer` · Raise allowance): lets the garden's promised
 * rewards draw more from the reserve, at least enough for the waiting reward,
 * or its retry fails again. It creates no vouchers; the waiting reward is then
 * retried and sent once. It writes to the reserve's allowance, so it carries a
 * plain description and the Safe's signature count.
 */
export function VoucherRaiseAllowanceDialog({
  reserve,
  safe,
  disabled,
  tone,
  onClose,
  onRaise,
}: VoucherRaiseAllowanceDialogProps) {
  const { formatMessage } = useIntl();
  // The field starts at the garden's allowance again plus what waits, as the copy's
  // example does, and keeps what the steward types.
  const [entry, setEntry] = useState<string | null>(null);
  const decimals = reserve?.issuer.decimals ?? 0;
  const count = (units: bigint) => voucherCount(units, decimals);
  const waiting = reserve?.waitingReward ?? null;
  // Without a readable last approval, what is left now stands in for it.
  const base = reserve ? (reserve.allowance.limit ?? reserve.allowance.left) : 0n;
  const ceiling = reserve?.allowance.ceiling ?? null;
  const proposed = base + (waiting?.units ?? 0n);
  // The suggestion never passes either bound: the allowance ceiling or what is in the reserve.
  const inReserve = reserve?.inReserve ?? 0n;
  const capped = ceiling !== null && proposed > ceiling ? ceiling : proposed;
  const suggested = capped > inReserve ? inReserve : capped;
  const text = entry ?? formatUnits(suggested, decimals);
  const allowance = parseVoucherAmount(text, decimals);
  const raise = reserve && allowance !== null ? selectAllowanceRaise(reserve, allowance) : null;
  const valid = raise?.valid === true;
  // The check selectAllowanceRaise refused, said plainly: the Safe file refuses the same one.
  const refusalText = (refusal: VoucherAllowanceRefusal) =>
    refusal === "unlimited"
      ? formatMessage({
          id: "hub.garden.pool.voucher.raise.unlimited",
          defaultMessage: "Enter a set amount; the reward adapter refuses an unlimited allowance",
        })
      : refusal === "above-reserve"
        ? formatMessage(
            {
              id: "hub.garden.pool.voucher.raise.aboveReserve",
              defaultMessage: "No more than the {count} in your reserve",
            },
            { count: count(reserve?.inReserve ?? 0n) }
          )
        : refusal === "policy-missing"
          ? formatMessage({
              id: "hub.garden.pool.voucher.raise.policyMissing",
              defaultMessage: "Raising waits on your published reserve policy's allowance ceiling",
            })
          : refusal === "above-ceiling" && ceiling !== null
            ? formatMessage(
                {
                  id: "hub.garden.pool.voucher.raise.aboveCeiling",
                  defaultMessage: "No more than your published allowance ceiling of {ceiling}",
                },
                { ceiling: count(ceiling) }
              )
            : refusal === "short-of-waiting" && waiting
              ? formatMessage(
                  {
                    id: "hub.garden.pool.voucher.raise.belowWaiting",
                    defaultMessage: "At least {count}, so the waiting reward can be sent",
                  },
                  { count: count(waiting.units) }
                )
              : formatMessage(
                  {
                    id: "hub.garden.pool.voucher.raise.tooLow",
                    defaultMessage: "More than the {left} left now",
                  },
                  { left: count(reserve?.allowance.left ?? 0n) }
                );

  return (
    <WithPerson address={waiting?.recipient}>
      {(name) => (
        <VoucherActDialog
          open={reserve !== null}
          onClose={() => {
            setEntry(null);
            onClose();
          }}
          tone={tone}
          title={
            reserve?.allowance.garden
              ? formatMessage(
                  {
                    id: "hub.garden.pool.voucher.raise.title",
                    defaultMessage: "Raise the Allowance for {garden}",
                  },
                  { garden: reserve.allowance.garden }
                )
              : formatMessage({
                  id: "hub.garden.pool.voucher.raise.titleRewards",
                  defaultMessage: "Raise the Allowance for Promised Rewards",
                })
          }
          description={
            waiting
              ? formatMessage(
                  {
                    id: "hub.garden.pool.voucher.reserve.shortTitle",
                    defaultMessage:
                      "{name}’s reward of {count, plural, one {# voucher} other {# vouchers}} is waiting.",
                  },
                  { name, count: count(waiting.units) }
                )
              : undefined
          }
          confirmLabel={formatMessage({
            id: "hub.garden.pool.voucher.raise.confirm",
            defaultMessage: "Raise Allowance",
          })}
          confirmDisabled={disabled || !valid}
          act={async () => {
            if (reserve && allowance !== null && valid) await onRaise(reserve, allowance);
          }}
          note={voucherSafeNote(safe, formatMessage)}
          // The Safe file reads the reserve again; a check it refuses there is said as here.
          describeFailure={(error) => {
            const refusal = allowanceRefusalOf(error);
            return refusal === null
              ? null
              : refusal === "reserve-changed"
                ? formatMessage({
                    id: "hub.garden.pool.voucher.raise.reserveChanged",
                    defaultMessage:
                      "Your reserve changed since this opened. Close it and open it again to see it now.",
                  })
                : refusalText(refusal);
          }}
        >
          {reserve ? (
            <FactList frame="card">
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.voucher.fact.allowance",
                  defaultMessage: "Allowance",
                })}
                value={
                  reserve.allowance.limit === null
                    ? formatMessage(
                        {
                          id: "hub.garden.pool.voucher.reserve.allowanceLeftOnly",
                          defaultMessage: "{left} left",
                        },
                        { left: count(reserve.allowance.left) }
                      )
                    : reserve.allowance.left === 0n
                      ? formatMessage(
                          {
                            id: "hub.garden.pool.voucher.fact.allowanceUsed",
                            defaultMessage: "{count}, all used",
                          },
                          { count: count(reserve.allowance.limit) }
                        )
                      : formatMessage(
                          {
                            id: "hub.garden.pool.voucher.reserve.allowanceLeft",
                            defaultMessage: "{left} left of {of}",
                          },
                          {
                            left: count(reserve.allowance.left),
                            of: count(reserve.allowance.limit),
                          }
                        )
                }
              />
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.voucher.fact.allowanceCeiling",
                  defaultMessage: "Allowance ceiling",
                })}
                value={
                  ceiling === null
                    ? formatMessage({
                        id: "hub.garden.pool.voucher.reserve.allowanceCeilingUnset",
                        defaultMessage: "Not set",
                      })
                    : count(ceiling)
                }
              />
              {waiting ? (
                <FactRow
                  label={formatMessage({
                    id: "hub.garden.pool.voucher.fact.waiting",
                    defaultMessage: "Waiting rewards",
                  })}
                  value={
                    <FactValue
                      value={formatMessage(
                        {
                          id: "hub.garden.pool.voucher.vouchers",
                          defaultMessage:
                            "{count, plural, one {# {issuer} voucher} other {# {issuer} vouchers}}",
                        },
                        { count: count(waiting.units), issuer: reserve.issuer.name }
                      )}
                      note={formatMessage(
                        {
                          id: "hub.garden.pool.voucher.fact.waitingNote",
                          defaultMessage: "{name}, {title}",
                        },
                        { name, title: waiting.title }
                      )}
                    />
                  }
                />
              ) : null}
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.voucher.reserve.inReserve",
                  defaultMessage: "In reserve",
                })}
                value={count(reserve.inReserve)}
              />
            </FactList>
          ) : null}
          <AdminTextField
            label={formatMessage({
              id: "hub.garden.pool.voucher.raise.field",
              defaultMessage: "New allowance",
            })}
            value={text}
            onChange={(event) => setEntry(event.target.value)}
            error={valid || !raise?.refusal ? undefined : refusalText(raise.refusal)}
            helperText={formatMessage({
              id: "hub.garden.pool.voucher.raise.hint",
              defaultMessage: "Vouchers still come from your reserve",
            })}
            inputProps={{ inputMode: "decimal", autoComplete: "off" }}
          />
          <Alert
            variant="info"
            title={formatMessage({
              id: "hub.garden.pool.voucher.raise.noteTitle",
              defaultMessage: "Lets promised rewards be sent",
            })}
          >
            {formatMessage({
              id: "hub.garden.pool.voucher.raise.noteBody",
              defaultMessage:
                "It doesn’t create vouchers. Then the waiting reward can be retried, and it’s sent only once.",
            })}
          </Alert>
        </VoucherActDialog>
      )}
    </WithPerson>
  );
}
