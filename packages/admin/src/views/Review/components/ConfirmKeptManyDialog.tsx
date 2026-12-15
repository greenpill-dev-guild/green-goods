import { AddressDisplay } from "@green-goods/shared/components/AddressDisplay";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { Address } from "@green-goods/shared/types/domain";
import { useIntl } from "react-intl";
import { AdminDialog } from "@/components/AdminDialog";
import { GardenPoolTarget } from "@/views/Garden/Pool/PoolTarget";

/** One promise the review lists, as its row in the queue shows it. */
export interface ConfirmKeptManyPromise {
  /** The promise's id, once per promise. */
  id: string;
  title: string;
  /** The garden whose pool the promise lives in. */
  poolGarden: Address;
  /** Who kept it: the provider this confirmation vouches for, when known. */
  keptBy: Address | null;
  /** Confirmations recorded so far, and how many close the promise. */
  confirmationCount: number;
  confirmationThreshold: number;
}

export interface ConfirmKeptManyDialogProps {
  open: boolean;
  onClose: () => void;
  /**
   * Starts the confirmations. The review closes as they start, so the queue behind it shows which
   * signature the wallet is on and each promise landing in its row.
   */
  onConfirm: () => void;
  chainId: number;
  promises: readonly ConfirmKeptManyPromise[];
  /** How many times the wallet will ask, said before the press. */
  signatures: number;
}

/**
 * The review before several promises are confirmed as kept from one press: which promises, in
 * which gardens' pools, kept by whom, whether each confirmation closes its promise, and how many
 * signatures it takes. Each confirmation is final, as a single one is (`ConfirmKeptDialog`), so it
 * never fires from the queue's own button.
 */
export function ConfirmKeptManyDialog({
  open,
  onClose,
  onConfirm,
  chainId,
  promises,
  signatures,
}: ConfirmKeptManyDialogProps) {
  const { formatMessage } = useIntl();
  const count = promises.length;
  const pools = [...new Map(promises.map((entry) => [entry.poolGarden.toLowerCase(), entry]))];

  const note =
    signatures >= count
      ? formatMessage(
          {
            id: "hub.garden.pool.seed.note.oneByOne",
            defaultMessage:
              "{count, plural, one {Your wallet will ask you once.} =2 {Your wallet will ask you twice, one after the other.} other {Your wallet will ask you # times, one after another.}}",
          },
          { count }
        )
      : signatures === 1
        ? formatMessage(
            {
              id: "hub.garden.pool.seed.note.bundle",
              defaultMessage:
                "{count, plural, one {Your wallet will ask you once.} other {Your wallet will ask you once, for all #.}}",
            },
            { count }
          )
        : formatMessage(
            {
              id: "hub.garden.pool.seed.note.bundles",
              defaultMessage: "Your wallet will ask you {requests} times, once for every 10.",
            },
            { requests: signatures }
          );

  return (
    <AdminDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      size="small"
      tone="review"
      title={formatMessage(
        {
          id: "hub.review.confirm.several.title",
          defaultMessage:
            "{count, plural, one {Confirm # Promise Kept} other {Confirm # Promises Kept}}",
        },
        { count }
      )}
      target={
        <div className="space-y-2">
          {pools.map(([key, entry]) => (
            <GardenPoolTarget key={key} chainId={chainId} garden={entry.poolGarden} />
          ))}
        </div>
      }
      description={formatMessage({
        id: "hub.review.confirm.several.description",
        defaultMessage:
          "Each confirmation is final and cannot be taken back. A promise closes as kept, for everyone, when its last confirmation lands.",
      })}
      actions={{
        note: <span data-testid="confirm-several-signatures">{note}</span>,
        primary: {
          label: formatMessage(
            {
              id: "hub.review.confirm.several.confirm",
              defaultMessage: "Confirm {count} Kept",
            },
            { count }
          ),
          onClick: () => {
            onClose();
            onConfirm();
          },
          disabled: count === 0,
        },
        secondary: {
          label: formatMessage({
            id: "hub.garden.pool.confirmKept.keep",
            defaultMessage: "Not Now",
          }),
          onClick: onClose,
        },
      }}
    >
      <FactList frame="inset" data-testid="confirm-several-promises">
        {promises.map((entry) => {
          const threshold = Math.max(entry.confirmationThreshold, 1);
          const next = entry.confirmationCount + 1;
          return (
            <FactRow
              key={entry.id}
              label={entry.title}
              description={
                entry.keptBy ? (
                  <span className="inline-flex flex-wrap items-baseline gap-x-1">
                    {formatMessage({
                      id: "hub.garden.pool.confirmKept.keptBy",
                      defaultMessage: "Kept by",
                    })}
                    <AddressDisplay address={entry.keptBy} interactive={false} />
                  </span>
                ) : undefined
              }
              value={
                next >= threshold
                  ? formatMessage({
                      id: "hub.review.confirm.several.closes",
                      defaultMessage: "Closes as kept",
                    })
                  : formatMessage(
                      {
                        id: "hub.review.confirm.several.counts",
                        defaultMessage: "Confirmation {next} of {threshold}",
                      },
                      { next, threshold }
                    )
              }
            />
          );
        })}
      </FactList>
    </AdminDialog>
  );
}
