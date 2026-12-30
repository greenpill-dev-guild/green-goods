import type {
  RoleRemovalApi,
  RoleRemovalOutcome,
} from "@green-goods/shared/hooks/garden/useGardenOperations";
import type {
  ItemRowDetail,
  ItemRowProps,
} from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import { logger } from "@green-goods/shared/modules/app/logger";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type { Address } from "@green-goods/shared/types/domain";
import type { GardenRole } from "@green-goods/shared/utils/blockchain/garden-roles";
import {
  formatErrorForToast,
  parseContractError,
} from "@green-goods/shared/utils/errors/contract-errors";
import type { IntlShape } from "react-intl";
import {
  blockedRoles,
  type ManageRolesViewer,
  type MemberPerson,
} from "@/components/Garden/manageRoles";

export type MemberRemovalState =
  | { kind: "confirming"; address: Address; remainingRoles: readonly GardenRole[] }
  | { kind: "waiting-wallet"; address: Address; remainingRoles: readonly GardenRole[] }
  | { kind: "pending"; address: Address; remainingRoles: readonly GardenRole[] }
  | {
      kind: "error";
      address: Address;
      remainingRoles: readonly GardenRole[];
      message: string;
      retryable: boolean;
    }
  | { kind: "proposed"; address: Address }
  | { kind: "unknown"; address: Address };

interface MemberRemovalSettlement {
  nextState: MemberRemovalState | null;
  shouldRefetch: boolean;
  toastError: { title: string; message: string } | null;
}

const RANK_LOCK_KEYS: Record<string, string> = {
  "owner-only": "admin.manageRoles.lock.ownerOnly",
  "owner-steward": "admin.manageRoles.lock.ownerSteward",
};

/** Whether a removal transaction or wallet prompt is currently in flight. */
export function isRemovalInFlight(state: MemberRemovalState | null): boolean {
  return state?.kind === "waiting-wallet" || state?.kind === "pending";
}

/**
 * Whether this viewer may remove every role the member holds so they leave the garden.
 * Delegates to the same `blockedRoles` rule Manage Roles enforces (own access, owner rank,
 * steward rank, and last owner), so row removal and Manage Roles never disagree.
 */
export function canRemoveMemberFromGarden(
  person: MemberPerson,
  viewer: ManageRolesViewer,
  ownerCount: number
): boolean {
  if (!viewer.canManage || person.roles.length === 0) return false;
  return blockedRoles(person, viewer, ownerCount).size === 0;
}

/**
 * Formats any contract error, wallet error, or already-parsed contract message for both inline
 * display and toast notifications using the shared contract-error utilities.
 */
function resolveRemovalError(error: unknown): { title: string; message: string } {
  const parsed = parseContractError(error);
  const formatted = formatErrorForToast(parsed);
  if (!parsed.isKnown && typeof error === "string" && error.trim().length > 0) {
    return { title: formatted.title, message: error.trim() };
  }
  return formatted;
}

/**
 * Turns the per-role outcomes returned by `useRemoveMemberRoles().remove` into the next inline
 * row state, keeping only unsettled roles for retry so an already-removed role is never sent twice.
 */
function settleMemberRemovalOutcome(
  address: Address,
  sentRoles: readonly GardenRole[],
  outcomes: readonly RoleRemovalOutcome[],
  formatMessage: IntlShape["formatMessage"]
): MemberRemovalSettlement {
  const remainingRoles = sentRoles.filter((_, index) => {
    const status = outcomes[index]?.status;
    return status !== "removed" && status !== "alreadyRemoved";
  });
  const anyRemoved = remainingRoles.length < sentRoles.length;

  if (remainingRoles.length === 0) {
    return { nextState: null, shouldRefetch: true, toastError: null };
  }

  const stopping = outcomes.find(
    (outcome) => outcome.status !== "removed" && outcome.status !== "alreadyRemoved"
  );

  if (stopping?.status === "proposed") {
    return {
      nextState: { kind: "proposed", address },
      shouldRefetch: anyRemoved,
      toastError: null,
    };
  }

  if (stopping?.status === "unknown") {
    return {
      nextState: { kind: "unknown", address },
      shouldRefetch: anyRemoved,
      toastError: null,
    };
  }

  if (stopping?.status === "declined") {
    const formatted = resolveRemovalError("user rejected");
    return {
      nextState: {
        kind: "error",
        address,
        remainingRoles,
        message: formatted.message,
        retryable: true,
      },
      shouldRefetch: anyRemoved,
      toastError: null,
    };
  }

  if (stopping?.status === "refused") {
    const lockKey = RANK_LOCK_KEYS[stopping.reason];
    const formatted = lockKey
      ? {
          title: formatMessage({ id: "hub.community.members.removeAction" }),
          message: formatMessage({ id: lockKey }),
        }
      : resolveRemovalError(stopping.reason);
    return {
      nextState: {
        kind: "error",
        address,
        remainingRoles,
        message: formatted.message,
        retryable: false,
      },
      shouldRefetch: anyRemoved,
      toastError: formatted,
    };
  }

  if (stopping?.status === "failed") {
    const formatted = resolveRemovalError(stopping.reason ?? new Error("Removal failed"));
    return {
      nextState: {
        kind: "error",
        address,
        remainingRoles,
        message: formatted.message,
        retryable: true,
      },
      shouldRefetch: anyRemoved,
      toastError: formatted,
    };
  }

  const fallback = {
    title: formatMessage({ id: "hub.community.members.removeAction" }),
    message: formatMessage({ id: "hub.community.members.removeConfirm.notSent" }),
  };
  return {
    nextState: {
      kind: "error",
      address,
      remainingRoles,
      message: fallback.message,
      retryable: true,
    },
    shouldRefetch: anyRemoved,
    toastError: fallback,
  };
}

/** Builds the ordered detail items for a compact member directory row (DL-187, DL-206). */
export function buildMemberRowDetails(
  contribution: ItemRowDetail | undefined,
  count: string | undefined,
  joined: ItemRowDetail | undefined
): ItemRowProps["details"] {
  const ordered = contribution ? [contribution, count, joined] : [joined, count];
  const filtered = ordered.filter((item): item is ItemRowDetail => Boolean(item));
  const [first, second, third] = filtered;
  if (!first) return undefined;
  if (!second) return [first];
  if (!third) return [first, second];
  return [first, second, third];
}

interface RunMemberRemovalInput {
  gardenId: string;
  removal: RoleRemovalApi;
  state: Extract<MemberRemovalState, { kind: "confirming" | "error" }>;
  formatMessage: IntlShape["formatMessage"];
  isLive: () => boolean;
  setState: (next: MemberRemovalState | null) => void;
  onRefetch?: () => void;
}

/**
 * Runs the on-chain role removals for one member row through `useRemoveMemberRoles().remove`,
 * tracking wallet-prompt and pending-transaction transitions, surfacing errors through
 * `parseContractError` + `formatErrorForToast`, and triggering a refetch when any role leaves.
 */
export async function executeMemberRemoval({
  gardenId,
  removal,
  state,
  formatMessage,
  isLive,
  setState,
  onRefetch,
}: RunMemberRemovalInput): Promise<void> {
  const { address, remainingRoles } = state;
  const rows = remainingRoles.map((role) => ({ address, role }));
  if (rows.length === 0) {
    setState(null);
    return;
  }

  setState({ kind: "waiting-wallet", address, remainingRoles });

  try {
    const outcomes = await removal.remove(rows, {
      onSending: () => {
        if (isLive()) setState({ kind: "waiting-wallet", address, remainingRoles });
      },
      onPending: () => {
        if (isLive()) setState({ kind: "pending", address, remainingRoles });
      },
    });
    if (!isLive()) return;
    const settled = settleMemberRemovalOutcome(address, remainingRoles, outcomes, formatMessage);
    if (settled.shouldRefetch) onRefetch?.();
    if (settled.toastError) {
      toastService.error({
        id: `remove-member-${address.toLowerCase()}`,
        title: settled.toastError.title,
        message: settled.toastError.message,
        context: "remove member",
      });
    }
    setState(settled.nextState);
  } catch (error) {
    logger.error("Inline member removal failed", { error, gardenId });
    if (!isLive()) return;
    const formatted = resolveRemovalError(error);
    toastService.error({
      id: `remove-member-${address.toLowerCase()}`,
      title: formatted.title,
      message: formatted.message,
      context: "remove member",
    });
    setState({
      kind: "error",
      address,
      remainingRoles,
      message: formatted.message,
      retryable: true,
    });
  }
}
