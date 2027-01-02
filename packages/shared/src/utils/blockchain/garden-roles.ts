/**
 * Garden role definitions shared across hooks and utilities.
 *
 * Role keys are the in-repo name, and the Solidity enum member is `Steward`
 * too. The deployed access functions keep the older operator name, which is
 * why `steward` maps to `isOperator` and `isOperatorOf` below. Garden accounts
 * already deployed cannot be upgraded, so `isOperator` stays the name to call
 * on them.
 *
 * Centralized configuration for all 6 garden roles:
 * - Role IDs (for contract calls)
 * - Role functions (for contract view calls)
 * - Display order (for consistent UI ordering)
 * - Color schemes (for visual distinction)
 * - i18n keys (for localization)
 */

export const GARDEN_ROLE_IDS = {
  gardener: 0,
  evaluator: 1,
  steward: 2,
  owner: 3,
  funder: 4,
  community: 5,
} as const;

export type GardenRole = keyof typeof GARDEN_ROLE_IDS;

/**
 * GardenAccount permission views. They apply the inclusive hierarchy
 * (owner → steward → evaluator → gardener), so a steward reads as a gardener
 * even without the gardener hat. Use them for "may this account act as X".
 */
export const GARDEN_ROLE_FUNCTIONS = {
  gardener: "isGardener",
  evaluator: "isEvaluator",
  // Deployed contract function name — never rename this value.
  steward: "isOperator",
  owner: "isOwner",
  funder: "isFunder",
  community: "isCommunity",
} as const;

/**
 * HatsModule exact-membership views, `(garden, account) → wears this role's
 * hat`. This is the test `grantRole` uses to decide whether to mint, so use
 * these for "would granting X change anything".
 */
export const GARDEN_ROLE_HAT_FUNCTIONS = {
  gardener: "isGardenerOf",
  evaluator: "isEvaluatorOf",
  // Every deployed HatsModule has isOperatorOf; isStewardOf arrived with the relabel upgrade.
  steward: "isOperatorOf",
  owner: "isOwnerOf",
  funder: "isFunderOf",
  community: "isCommunityOf",
} as const;

/**
 * Canonical order for displaying roles in UI.
 * Owner first (highest privilege) → Community last (lowest privilege)
 */
export const GARDEN_ROLE_ORDER: readonly GardenRole[] = [
  "owner",
  "steward",
  "evaluator",
  "gardener",
  "funder",
  "community",
] as const;

/**
 * The sub-roles a repair may grant for a person. An Owner grant gives Steward and Gardener but never
 * Evaluator (the PRD-1554 ruling), and a Steward grant mints Evaluator too, so an owner may be given
 * back only Gardener. Anyone whose Steward came from an Owner grant, a former owner included, is
 * never offered Evaluator (PRD-979 ruling): a Steward granted directly before Owner already minted
 * Evaluator, so any Owner grant on record settles it. Otherwise a steward's own grant gives
 * Evaluator and Gardener; granting either has no cascade.
 */
function repairableSubRoles(
  roles: readonly GardenRole[],
  recordedRoles: readonly GardenRole[]
): readonly GardenRole[] {
  if (roles.includes("owner") || (roles.includes("steward") && recordedRoles.includes("owner"))) {
    return ["gardener"];
  }
  if (roles.includes("steward")) return ["evaluator", "gardener"];
  return [];
}

/**
 * The missing sub-roles a repair may restore: only ones with no recorded event at all, so never
 * minted. A sub-role with a recorded grant or revocation was taken away on purpose, or moments ago
 * before its revocation was indexed, so it is never offered back.
 */
export function restorableSubRoles(
  roles: readonly GardenRole[],
  recordedRoles: readonly GardenRole[]
): GardenRole[] {
  const repairable = repairableSubRoles(roles, recordedRoles);
  return GARDEN_ROLE_ORDER.filter(
    (role) => repairable.includes(role) && !roles.includes(role) && !recordedRoles.includes(role)
  );
}

/**
 * Color scheme names for role-based styling.
 * Maps to design system color tokens (e.g., bg-warning-lighter, text-warning-dark)
 */
export type RoleColorScheme = "warning" | "info" | "feature" | "success" | "primary" | "neutral";

/**
 * Color scheme mapping for each role.
 * Used for badges, icons, and role cards.
 */
export const GARDEN_ROLE_COLORS: Record<GardenRole, RoleColorScheme> = {
  owner: "warning",
  steward: "info",
  evaluator: "feature",
  gardener: "success",
  funder: "primary",
  community: "neutral",
} as const;

/**
 * CSS classes for role color schemes.
 * Provides consistent styling across admin and client packages. The text is
 * each tone's dark step so a 12px role name reads at 4.5:1 or better on its
 * pale fill in both themes; the base steps measured 2.1 to 3.4:1. Primary has
 * no `lighter` step, so its fill is the 10% tint of its base, and no text step
 * that reads on that tint in both themes (its dark step stays deep in the dark
 * theme, 2.0:1), so it borrows the success family's dark green, the same hue.
 */
export const ROLE_COLOR_CLASSES: Record<RoleColorScheme, { iconBg: string; iconText: string }> = {
  warning: {
    iconBg: "bg-warning-lighter",
    iconText: "text-warning-dark",
  },
  info: {
    iconBg: "bg-information-lighter",
    iconText: "text-information-dark",
  },
  feature: {
    iconBg: "bg-feature-lighter",
    iconText: "text-feature-dark",
  },
  success: {
    iconBg: "bg-success-lighter",
    iconText: "text-success-dark",
  },
  primary: {
    iconBg: "bg-primary-alpha-10",
    iconText: "text-success-dark",
  },
  neutral: {
    iconBg: "bg-bg-weak",
    iconText: "text-text-soft",
  },
} as const;

/**
 * i18n key mappings for role labels.
 * Singular and plural forms for each role.
 */
export const GARDEN_ROLE_I18N_KEYS: Record<GardenRole, { singular: string; plural: string }> = {
  gardener: {
    singular: "app.roles.gardener",
    plural: "app.roles.gardener.plural",
  },
  steward: {
    singular: "app.roles.steward",
    plural: "app.roles.steward.plural",
  },
  evaluator: {
    singular: "app.roles.evaluator",
    plural: "app.roles.evaluator.plural",
  },
  owner: {
    singular: "app.roles.owner",
    plural: "app.roles.owner.plural",
  },
  funder: {
    singular: "app.roles.funder",
    plural: "app.roles.funder.plural",
  },
  community: {
    singular: "app.roles.community",
    plural: "app.roles.community.plural",
  },
} as const;

/**
 * Why the Hub will not offer to remove one role from one person, or null when it will.
 *
 * - `no-access`: the viewer is neither an owner nor a steward of the garden.
 * - `own-access`: the viewer's own Owner or Steward role; giving up your own access is not a
 *   removal you make for someone else.
 * - `owner-only`: a steward looking at someone who holds Owner. Only an owner changes an
 *   owner's roles.
 * - `owner-steward`: a steward looking at another person's Steward role. Only an owner
 *   removes a steward.
 * - `last-owner`: the garden's only Owner role. A garden keeps at least one owner.
 *
 * The protocol team removes Steward from anyone, but a viewer who is also this garden's steward
 * answers to the garden's own rank on an owner: `owner-only` (PRD-1619). So does one whose rank
 * here is unread, because the roster that leaves them out may be late.
 *
 * `owner-only` and `owner-steward` follow the garden's role ranks; `own-access` and
 * `last-owner` are the Hub's own guards against locking a garden out of its management.
 */
export type GardenRoleRemovalBlock =
  | "no-access"
  | "own-access"
  | "owner-only"
  | "owner-steward"
  | "last-owner";

export interface GardenRoleRemovalInput {
  /** Who is looking: the account the Hub signs with. */
  viewer?: string | null;
  viewerIsOwner: boolean;
  /** The viewer's rank in this garden, owner or steward; never a seat on the protocol team. */
  viewerCanManage: boolean;
  /** The garden's owners and the protocol team. */
  viewerCanManageStewards?: boolean;
  /** The chain has answered that the viewer is neither owner nor steward here. */
  viewerOutsideGarden?: boolean;
  person: string;
  /** Every role the person holds in the garden. */
  personRoles: readonly GardenRole[];
  role: GardenRole;
  /** How many people hold Owner in the garden. */
  ownerCount: number;
}

export function gardenRoleRemovalBlock({
  viewer,
  viewerIsOwner,
  viewerCanManage,
  viewerCanManageStewards = false,
  viewerOutsideGarden = false,
  person,
  personRoles,
  role,
  ownerCount,
}: GardenRoleRemovalInput): GardenRoleRemovalBlock | null {
  if (!viewerCanManage && !viewerIsOwner && !(role === "steward" && viewerCanManageStewards))
    return "no-access";
  const isSelf = Boolean(viewer) && viewer?.toLowerCase() === person.toLowerCase();
  if (isSelf && (role === "owner" || role === "steward")) return "own-access";
  const actsByTeamSeatAlone = !viewerCanManage && viewerOutsideGarden;
  if (!viewerIsOwner && !actsByTeamSeatAlone && personRoles.includes("owner")) return "owner-only";
  if (role === "steward" && viewerCanManageStewards) return null;
  if (!viewerIsOwner && role === "steward") return "owner-steward";
  if (role === "owner" && ownerCount <= 1) return "last-owner";
  return null;
}

/**
 * Helper to get color classes for a role.
 */
export function getRoleColorClasses(role: GardenRole) {
  return ROLE_COLOR_CLASSES[GARDEN_ROLE_COLORS[role]];
}

/**
 * Helper to get localized role labels (singular and plural).
 */
export function getRoleLabel(
  role: GardenRole,
  formatMessage: (descriptor: { id: string }) => string
) {
  return {
    singular: formatMessage({ id: GARDEN_ROLE_I18N_KEYS[role].singular }),
    plural: formatMessage({ id: GARDEN_ROLE_I18N_KEYS[role].plural }),
  };
}

/**
 * The roles someone holds as one localized phrase, highest first: "Steward and Gardener". Every
 * place that names a member's roles in text reads them this way.
 */
export function formatRoleList(
  roles: readonly GardenRole[],
  intl: {
    formatMessage: (descriptor: { id: string }) => string;
    formatList: (list: string[], options: { type: "conjunction" }) => string;
  }
) {
  return intl.formatList(
    GARDEN_ROLE_ORDER.filter((role) => roles.includes(role)).map(
      (role) => getRoleLabel(role, intl.formatMessage).singular
    ),
    { type: "conjunction" }
  );
}
