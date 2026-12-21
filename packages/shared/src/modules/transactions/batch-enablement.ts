import type { Address } from "../../types/domain";
import {
  EMAIL_ACCOUNT_PROFILE,
  KERNEL_033_PASSKEY_PROFILE,
  LEGACY_PASSKEY_PROFILE,
  PILOT_PASSKEY_PROFILE,
  type SmartAccountProfileId,
} from "../auth/account-profile";
import type { AtomicBatchAction } from "./types";

export type { AtomicBatchAction };

/**
 * `passkey` is the sponsored smart-account rail: passkey and email sign-ins both send through a
 * Kernel account under its ceilings. `wallet` is a connected wallet paying its own gas.
 */
export type BatchRail = "passkey" | "wallet";

export type DepositAction = "vault-deposit" | "jar-deposit";

interface RailListing {
  rail: BatchRail;
  /**
   * A wallet lists as `eip-5792` when the action needs atomic calls: this list says it may batch,
   * its own capability says it can. It lists as `contract-call` when one call does the batching, so
   * every wallet can send it. It lists as `sequential` when it keeps one signature per step, which
   * still runs through the journal.
   */
  profile: SmartAccountProfileId | "eip-5792" | "contract-call" | "sequential";
  chainId: number;
}

/** A deposit moves money, so its listing names the one asset with recorded evidence. */
export type BatchEnablement = RailListing &
  (
    | {
        action:
          | "garden-settings"
          | "add-members"
          | "bulk-reviews"
          | "action-edit"
          | "campaign-jar-sync"
          | "karma-reconcile"
          | AtomicBatchAction;
        asset?: never;
      }
    | { action: DepositAction; asset: Address }
  );

type BatchListing = BatchEnablement & { hosts?: readonly string[] };

const ARBITRUM_ONE = 42161;
const ARBITRUM_DAI: Address = "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1";

/** The App and Hub on beta, which `develop` deploys to. */
const BETA_HOSTS = ["beta.greengoods.app", "beta.hub.greengoods.app", "beta.admin.greengoods.app"];

type SmartAccountAction = Exclude<BatchEnablement["action"], DepositAction>;

/**
 * The actions this list may name for a sponsored Kernel account on Arbitrum. It is not every action
 * such an account can send as one batch: `action-edit`, `campaign-jar-sync`, `karma-reconcile`,
 * `marketplace-approvals` and `confirmer-edits` stay off the list, so each still sends one call at
 * a time until it is added here.
 */
const SMART_ACCOUNT_ACTIONS = [
  "garden-settings",
  "pool-setup",
  "add-members",
  "bulk-reviews",
  "reward-edits",
  "commitment-creations",
  "commitment-confirmations",
  "commitment-cancellations",
  "proof-and-send",
  "settlement-payouts",
] as const satisfies readonly SmartAccountAction[];

type ListedSmartAccountAction = (typeof SMART_ACCOUNT_ACTIONS)[number];

/** The accounts newer than the legacy passkey: Kernel 0.3.3, the pilot's passkey and email's. */
const NEWER_ACCOUNTS = [
  KERNEL_033_PASSKEY_PROFILE,
  PILOT_PASSKEY_PROFILE,
  EMAIL_ACCOUNT_PROFILE,
] as const satisfies readonly SmartAccountProfileId[];

/** How one Kernel account's actions are listed. Every action named in neither set goes on beta. */
interface SmartAccountListing {
  /** Sent live on this account, so it batches on every host. */
  proven: readonly ListedSmartAccountAction[];
  /** Never listed on this account, on any host. */
  never: readonly ListedSmartAccountAction[];
}

function smartAccount(
  action: SmartAccountAction,
  profile: SmartAccountProfileId,
  hosts?: readonly string[]
): BatchListing {
  return { action, rail: "passkey", profile, chainId: ARBITRUM_ONE, ...(hosts ? { hosts } : {}) };
}

function deposit(
  action: DepositAction,
  profile: SmartAccountProfileId,
  hosts?: readonly string[]
): BatchListing {
  return {
    action,
    rail: "passkey",
    profile,
    chainId: ARBITRUM_ONE,
    asset: ARBITRUM_DAI,
    ...(hosts ? { hosts } : {}),
  };
}

/**
 * Each Kernel account's listings: what it has sent live, and what it must never batch. Add and Send
 * stays off the legacy passkey: it was taken off on purpose and its live proof is still
 * outstanding. A kept commitment's G$ payout is one `payCommitments` call that batches inside the
 * contract (PRD-1647). Confirming several kept promises has no live batch on any account yet, so
 * every account lists it on beta only.
 */
const SMART_ACCOUNTS: Record<
  typeof LEGACY_PASSKEY_PROFILE | (typeof NEWER_ACCOUNTS)[number],
  SmartAccountListing
> = {
  [LEGACY_PASSKEY_PROFILE]: {
    proven: [
      "garden-settings",
      "pool-setup",
      "add-members",
      "bulk-reviews",
      "reward-edits",
      "commitment-creations",
      "settlement-payouts",
    ],
    never: ["proof-and-send"],
  },
  [KERNEL_033_PASSKEY_PROFILE]: { proven: ["proof-and-send", "settlement-payouts"], never: [] },
  [PILOT_PASSKEY_PROFILE]: { proven: [], never: [] },
  [EMAIL_ACCOUNT_PROFILE]: { proven: [], never: [] },
};

/** One account's listings: its proven actions on every host, the rest but `never` on beta. */
function smartAccountListings(profile: keyof typeof SMART_ACCOUNTS): BatchListing[] {
  const { proven, never } = SMART_ACCOUNTS[profile];
  return SMART_ACCOUNT_ACTIONS.filter((action) => !never.includes(action)).map((action) =>
    proven.includes(action)
      ? smartAccount(action, profile)
      : smartAccount(action, profile, BETA_HOSTS)
  );
}

/**
 * What may send as one batch. `getBatchCapability` only checks an encoding; this list says which
 * actions may use it. A listing waits for a live batch on its rail, account profile and chain
 * before it reaches every host. Until then it names the beta hosts, where `develop` deploys, so
 * each account batches its unproven actions there first. Removing a listing stops new batches; a
 * save already sent still recovers, because recovery never reads this list.
 */
export const ENABLED_BATCHES: readonly BatchListing[] = [
  ...smartAccountListings(LEGACY_PASSKEY_PROFILE),
  ...NEWER_ACCOUNTS.flatMap(smartAccountListings),
  { action: "add-members", rail: "wallet", profile: "contract-call", chainId: ARBITRUM_ONE },
  { action: "bulk-reviews", rail: "wallet", profile: "contract-call", chainId: ARBITRUM_ONE },
  deposit("vault-deposit", LEGACY_PASSKEY_PROFILE),
  deposit("jar-deposit", LEGACY_PASSKEY_PROFILE),
  ...NEWER_ACCOUNTS.flatMap((profile) => [
    deposit("vault-deposit", profile, BETA_HOSTS),
    deposit("jar-deposit", profile, BETA_HOSTS),
  ]),
  {
    action: "vault-deposit",
    rail: "wallet",
    profile: "sequential",
    chainId: ARBITRUM_ONE,
    asset: ARBITRUM_DAI,
  },
  {
    action: "jar-deposit",
    rail: "wallet",
    profile: "sequential",
    chainId: ARBITRUM_ONE,
    asset: ARBITRUM_DAI,
  },
];

export function isBatchEnabled(
  query: BatchEnablement,
  list: readonly BatchListing[] = ENABLED_BATCHES
): boolean {
  return list.some(
    (entry) =>
      entry.action === query.action &&
      entry.rail === query.rail &&
      entry.profile === query.profile &&
      entry.chainId === query.chainId &&
      entry.asset?.toLowerCase() === query.asset?.toLowerCase() &&
      (!entry.hosts || entry.hosts.includes(globalThis.location?.hostname ?? ""))
  );
}
