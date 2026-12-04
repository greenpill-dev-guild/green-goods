import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { SeedTrayRow } from "@green-goods/shared/hooks/admin-ui/pool/useSeedTray";
import type { CommitmentComposerValues } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentComposerForm";
import { formatCommitmentUnits } from "@green-goods/shared/i18n/commitmentUnits";
import type { GoodDollarPriceState } from "@green-goods/shared/modules/wallet/good-dollar-price";
import type { Action, Address } from "@green-goods/shared/types/domain";
import { Fragment, type ReactNode } from "react";
import { useIntl } from "react-intl";
import { AdminCardTitle } from "@/components/AdminCard";
import { FlowStatusRow } from "@/components/Layout/FlowStatusRow";
import { PersonName } from "@/components/PersonName";
import { SeedTrayList } from "./SeedTrayList";
import { dueDateAfter, formatDueDate, rewardFacts } from "./seedReward";
import type { SeedStatusView } from "./seedStatus";
import { actionUIDOf, seedClaimant, type SeedCycleOption, type StepId } from "./seedStepModel";

/** The pool's per-person room, as the review warns about it. */
export interface SeedReviewCapacity {
  cap: number | null;
  room: number | null;
  full: boolean;
  over: boolean;
}

export interface SeedStepReviewProps {
  values: CommitmentComposerValues;
  status: SeedStatusView;
  /** The answers may still change: nothing of them exists and nothing is sending. */
  editable: boolean;
  onEditStep: (step: StepId) => void;
  /** The other answers in this sitting, beside the one under review. */
  others: readonly SeedTrayRow[];
  isLocked: (clientCommitmentId: string) => boolean;
  onEditRow: (clientCommitmentId: string) => void;
  onRemoveRow: (clientCommitmentId: string) => void;
  /** The garden's registered actions, for naming garden-work requirements. */
  actions: Action[];
  chainId: number;
  cycleOptions: SeedCycleOption[];
  /** Without a registered protocol pool the Green Goods team fallback reads off. */
  protocolRegistered: boolean;
  canChooseClaimant?: boolean;
  price: GoodDollarPriceState;
  /** Whether a USDC match can be declared here; one that can't is not shown as promised. */
  usdcMatchAvailable: boolean;
  usdcSafe?: Address;
  capacity: SeedReviewCapacity;
  submitError: string | null;
  /** The device queue could not be read; creating will still try. */
  queueUnavailable: boolean;
  now: number;
}

/**
 * Step four of Seed Promises: every answer grouped by the step that asked it,
 * each section with an Edit, under one status row that keeps its height
 * through ready, approving, declined, created, sending and partial, so the
 * sections never move (PRD-1022 D16, screens 05–12). How many times the
 * wallet asks sits in the footer, beside the button that asks.
 */
export function SeedStepReview({
  values,
  status,
  editable,
  onEditStep,
  others,
  isLocked,
  onEditRow,
  onRemoveRow,
  actions,
  chainId,
  cycleOptions,
  protocolRegistered,
  canChooseClaimant = false,
  price,
  usdcMatchAvailable,
  usdcSafe,
  capacity,
  submitError,
  queueUnavailable,
  now,
}: SeedStepReviewProps) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const count = values.count ?? 1;
  const cycleLabel = cycleOptions.find((option) => option.value === values.cycleId)?.label ?? "—";

  const section = (
    step: StepId,
    heading: string,
    rows: Array<[string, ReactNode]>,
    wide = false
  ) => (
    <section className={`min-w-0 space-y-1.5 ${wide ? "sm:col-span-2" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <AdminCardTitle as="h4">{heading}</AdminCardTitle>
        <Button
          type="button"
          emphasis="tertiary"
          size="compact"
          disabled={!editable}
          aria-label={formatMessage(
            { id: "hub.garden.pool.seed.review.editSection", defaultMessage: "Edit {section}" },
            { section: heading }
          )}
          onClick={() => onEditStep(step)}
        >
          {formatMessage({ id: "app.common.edit", defaultMessage: "Edit" })}
        </Button>
      </div>
      <FactList frame="inset">
        {rows.map(([label, value]) => (
          <FactRow key={label} label={label} value={value} />
        ))}
      </FactList>
    </section>
  );

  const kindLabel =
    values.kind === "GARDEN_WORK"
      ? formatMessage({
          id: "hub.garden.pool.seed.work.gardenWork",
          defaultMessage: "Garden work",
        })
      : values.kind === "SERVICE"
        ? formatMessage({
            id: "hub.garden.pool.seed.work.support",
            defaultMessage: "Support",
          })
        : formatMessage({
            id: "hub.garden.pool.seed.kind.seasonCampaign",
            defaultMessage: "Season / campaign promise",
          });
  const directionLabel =
    values.direction === "REQUEST"
      ? formatMessage({
          id: "hub.garden.pool.seed.direction.request",
          defaultMessage: "The pool asks",
        })
      : formatMessage({
          id: "hub.garden.pool.seed.direction.offer",
          defaultMessage: "The pool offers",
        });
  const each = formatCommitmentUnits(intl, values.targetUnits, values.unitLabel);
  const confirmers =
    values.confirmers.length === 0 ? (
      formatMessage({
        id: "hub.garden.pool.seed.review.ordinary",
        defaultMessage: "Ordinary rule",
      })
    ) : (
      <>
        {values.confirmers.map((address, index) => (
          <Fragment key={address}>
            {index > 0 ? ", " : null}
            <PersonName address={address as Address} className="font-normal" />
          </Fragment>
        ))}
        {formatMessage(
          {
            id: "hub.garden.pool.seed.review.mustConfirm",
            defaultMessage: " · {threshold} must confirm",
          },
          { threshold: values.confirmationThreshold }
        )}
      </>
    );
  const reward = rewardFacts({
    values,
    count,
    price,
    locale,
    formatMessage,
    usdcMatchAvailable,
    usdcSafe,
    chainId,
  });

  return (
    <div className="space-y-4" data-testid="seed-review">
      <FlowStatusRow
        tone={status.tone}
        busy={status.busy}
        title={status.title}
        description={[status.errorMessage, status.description].filter(Boolean).join(" ")}
        progress={status.progress}
      />
      <SeedTrayList
        rows={others}
        busy={status.busy}
        isLocked={isLocked}
        onEdit={onEditRow}
        onRemove={onRemoveRow}
      />
      <div className="grid grid-cols-1 gap-x-7 gap-y-4 sm:grid-cols-2">
        {section(
          "what",
          formatMessage({ id: "hub.garden.pool.seed.step.what", defaultMessage: "What" }),
          [
            [
              formatMessage({ id: "hub.garden.pool.seed.cycle", defaultMessage: "Cycle" }),
              cycleLabel,
            ],
            [
              formatMessage({ id: "hub.garden.pool.seed.kind", defaultMessage: "Type" }),
              `${kindLabel} · ${directionLabel}`,
            ],
            [
              formatMessage({ id: "hub.garden.pool.seed.titleField", defaultMessage: "Title" }),
              values.title,
            ],
          ]
        )}
        {section(
          "howMuch",
          formatMessage({
            id: "hub.garden.pool.seed.step.howMuch",
            defaultMessage: "How Much",
          }),
          [
            [
              formatMessage({
                id: "hub.garden.pool.seed.review.promises",
                defaultMessage: "Promises",
              }),
              formatMessage(
                {
                  id: "hub.garden.pool.seed.review.promisesValue",
                  defaultMessage: "{count, plural, one {1} other {# separate}}",
                },
                { count }
              ),
            ],
            [
              formatMessage({
                id: "hub.garden.pool.seed.review.eachAsks",
                defaultMessage: "Each asks for",
              }),
              each,
            ],
            [
              formatMessage({ id: "hub.garden.pool.seed.review.due", defaultMessage: "Due" }),
              formatMessage(
                {
                  id: "hub.garden.pool.seed.review.dueValue",
                  defaultMessage: "{date}{count, plural, one {} other {, for every promise}}",
                },
                { date: formatDueDate(dueDateAfter(now, values.dueInDays), locale), count }
              ),
            ],
            [
              formatMessage({ id: "hub.garden.pool.seed.review.team", defaultMessage: "Team" }),
              values.openTeam
                ? formatMessage({
                    id: "hub.garden.pool.seed.team.open",
                    defaultMessage: "Open team",
                  })
                : formatMessage({
                    id: "hub.garden.pool.seed.team.lead",
                    defaultMessage: "Lead-managed team",
                  }),
            ],
            ...(values.kind === "GARDEN_WORK"
              ? [
                  [
                    formatMessage({
                      id: "hub.garden.pool.seed.requirements",
                      defaultMessage: "Actions this needs",
                    }),
                    values.requirements
                      .map((row) => {
                        const action = actions.find(
                          (entry) => actionUIDOf(entry.id, chainId) === row.actionUID
                        );
                        return `${action?.title ?? `#${row.actionUID}`} × ${row.requiredCount}`;
                      })
                      .join(" · "),
                  ] as [string, string],
                ]
              : []),
          ]
        )}
        {section(
          "proof",
          formatMessage({
            id: "hub.garden.pool.seed.step.proof",
            defaultMessage: "Proof & Confirmation",
          }),
          [
            [
              formatMessage({
                id: "hub.garden.pool.seed.confirmers",
                defaultMessage: "Confirmers",
              }),
              confirmers,
            ],
            [
              formatMessage({
                id: "hub.garden.pool.seed.review.fallback",
                defaultMessage: "Green Goods team fallback",
              }),
              protocolRegistered && values.protocolFallbackEnabled
                ? formatMessage({
                    id: "hub.garden.pool.seed.review.fallbackOn",
                    defaultMessage: "On · reason required if used",
                  })
                : formatMessage({
                    id: "hub.garden.pool.seed.review.fallbackOff",
                    defaultMessage: "Off",
                  }),
            ],
            ...(canChooseClaimant
              ? [
                  [
                    formatMessage(seedClaimant.label),
                    formatMessage(seedClaimant[values.claimType ?? "INDIVIDUAL"]),
                  ] as [string, string],
                ]
              : []),
            [
              formatMessage({
                id: "hub.garden.pool.seed.claimMode",
                defaultMessage: "Claim mode",
              }),
              values.claimMode === "APPROVAL_GATED"
                ? formatMessage({
                    id: "hub.garden.pool.seed.review.claimGated",
                    defaultMessage:
                      "Steward-reviewed: whoever asks to take one up waits for your approval",
                  })
                : canChooseClaimant
                  ? formatMessage({
                      id: "hub.garden.pool.seed.claimMode.open",
                      defaultMessage: "Open",
                    })
                  : formatMessage({
                      id: "hub.garden.pool.seed.review.claimOpen",
                      defaultMessage: "Open: anyone in the garden may take one",
                    }),
            ],
          ]
        )}
        {section(
          "proof",
          formatMessage({ id: "hub.garden.pool.seed.rewardRow", defaultMessage: "Reward" }),
          reward,
          count <= 1
        )}
        {count > 1
          ? section(
              "howMuch",
              formatMessage({
                id: "hub.garden.pool.seed.review.grouping",
                defaultMessage: "Grouping",
              }),
              [
                [
                  formatMessage({
                    id: "hub.garden.pool.seed.review.shownAs",
                    defaultMessage: "Shown as",
                  }),
                  formatMessage(
                    {
                      id: "hub.garden.pool.seed.review.shownAsValue",
                      defaultMessage: "One group: {title} · {count} promises · {each} each",
                    },
                    { title: values.title, count, each }
                  ),
                ],
                [
                  formatMessage({
                    id: "hub.garden.pool.seed.review.eachPromise",
                    defaultMessage: "Each promise",
                  }),
                  formatMessage({
                    id: "hub.garden.pool.seed.review.eachPromiseValue",
                    defaultMessage: "Its own take-up, proof, confirmation and history",
                  }),
                ],
              ],
              true
            )
          : null}
      </div>
      {capacity.over ? (
        <Alert variant="error">
          {formatMessage(
            {
              id: "hub.garden.pool.seed.tray.roomOver",
              defaultMessage:
                "These offers are more than you can hold at once. You have room for {room, plural, =0 {no more} other {# more}} under the pool's promise limit of {cap} per person. Remove an offer, change it to a request, or raise the limit in the pool settings.",
            },
            { room: capacity.room ?? 0, cap: capacity.cap ?? 0 }
          )}
        </Alert>
      ) : capacity.full && values.direction === "OFFER" ? (
        <Alert variant="info">
          {formatMessage(
            {
              id: "hub.garden.pool.seed.tray.roomFull",
              defaultMessage:
                "That is as many offers as you can hold at once: the pool's promise limit is {cap} per person. A request takes none of that room.",
            },
            { cap: capacity.cap ?? 0 }
          )}
        </Alert>
      ) : null}
      {submitError ? <Alert variant="error">{submitError}</Alert> : null}
      {queueUnavailable ? (
        <Alert variant="warning">
          {formatMessage({
            id: "hub.garden.pool.seed.queueUnavailable",
            defaultMessage: "The queue on this device could not be read; seeding will still try.",
          })}
        </Alert>
      ) : null}
    </div>
  );
}
