import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import {
  type GardenSetup,
  type GardenSetupStep,
  type GardenSetupStepId,
  useGardenSetup,
} from "@green-goods/shared/hooks/garden/useGardenOperations";
import type { Address } from "@green-goods/shared/types/domain";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";

const STEP_LABELS: Record<GardenSetupStepId, string> = {
  name: "hub.garden.setup.step.name",
  community: "hub.garden.setup.step.community",
  pools: "hub.garden.setup.step.pools",
  vaults: "hub.garden.setup.step.vaults",
  jars: "hub.garden.setup.step.jars",
  commitmentPool: "hub.garden.setup.step.commitmentPool",
  stewardSafe: "hub.garden.setup.step.stewardSafe",
  settlement: "hub.garden.setup.step.settlement",
};

const STEP_ACTIONS: Partial<Record<GardenSetupStepId, string>> = {
  name: "hub.garden.setup.action.name",
  pools: "hub.garden.setup.action.pools",
  vaults: "hub.garden.setup.action.vaults",
  jars: "hub.garden.setup.action.jars",
  commitmentPool: "hub.garden.setup.action.commitmentPool",
};

const STATUS_BADGES = {
  done: { variant: "success", label: "hub.garden.setup.status.done" },
  missing: { variant: "warning", label: "hub.garden.setup.status.missing" },
  pending: { variant: "info", label: "hub.garden.setup.status.pending" },
} as const;

const PENDING_HINTS = {
  update: "hub.garden.setup.hint.update",
  delivery: "hub.garden.setup.hint.delivery",
} as const;

/** Mounts on a garden's Health tab: reads the chain for those who could act on what it finds. */
export function GardenSetupPanel({
  gardenId,
  canManage,
  isOwner,
}: {
  gardenId: string;
  canManage: boolean;
  isOwner: boolean;
}) {
  const setup = useGardenSetup(gardenId as Address, canManage, isOwner);
  return <GardenSetupCard setup={setup} />;
}

/**
 * What creating this garden should have set up, shown only while a part is missing or still on
 * its way. A complete garden, which is nearly all of them, never sees it.
 */
export function GardenSetupCard({ setup }: { setup: GardenSetup }) {
  const { formatMessage } = useIntl();
  if (!setup.needsAttention && !setup.hasPending) return null;

  return (
    <AdminCard density="none" data-component="GardenSetup" data-region="garden-setup">
      <AdminCardHeader>
        <AdminCardTitle>{formatMessage({ id: "hub.garden.setup.title" })}</AdminCardTitle>
      </AdminCardHeader>
      <AdminCardBody className="space-y-3">
        <p className="type-meta text-text-soft">
          {formatMessage({
            id: setup.needsAttention
              ? "hub.garden.setup.description"
              : "hub.garden.setup.descriptionPending",
          })}
        </p>
        <FactList frame="inset">
          {setup.steps
            .filter((step) => step.status !== "unknown")
            .map((step) => (
              <GardenSetupRow key={step.id} step={step} setup={setup} />
            ))}
        </FactList>
      </AdminCardBody>
    </AdminCard>
  );
}

function GardenSetupRow({ step, setup }: { step: GardenSetupStep; setup: GardenSetup }) {
  const { formatMessage } = useIntl();
  if (step.status === "unknown") return null;
  const missing = step.status === "missing";
  const actionLabel = missing && step.fix === "self" ? STEP_ACTIONS[step.id] : undefined;
  const badge = STATUS_BADGES[step.status];

  let description: string | undefined;
  if (step.status === "pending") {
    description = formatMessage({ id: PENDING_HINTS[step.pendingOn ?? "update"] });
  } else if (missing && step.fix === "team") {
    description = formatMessage({ id: "hub.garden.setup.hint.team" });
  } else if (missing && step.fix === "owner") {
    description = formatMessage({ id: "hub.garden.setup.hint.owner" });
  } else if (missing && step.fix === "waiting") {
    description = formatMessage({ id: "hub.garden.setup.hint.waiting" });
  } else if (missing && step.id === "name" && setup.slug) {
    description = `${setup.slug}.greengoods.eth`;
  }

  return (
    <FactRow
      label={formatMessage({ id: STEP_LABELS[step.id] })}
      description={description}
      value={
        <StatusBadge variant={badge.variant} size="sm">
          {formatMessage({ id: badge.label })}
        </StatusBadge>
      }
      action={
        actionLabel ? (
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            loading={setup.finishing === step.id}
            disabled={setup.finishing !== null}
            onClick={() => void setup.finish(step.id)}
          >
            {formatMessage({ id: actionLabel })}
          </Button>
        ) : undefined
      }
    />
  );
}
