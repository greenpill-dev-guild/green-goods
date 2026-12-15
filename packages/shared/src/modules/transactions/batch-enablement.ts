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

/** Every action a sponsored Kernel account can send as one batch on Arbitrum. */
const SMART_ACCOUNT_ACTIONS = [
  "garden-settings",
  "pool-setup",
  "add-members",
  "bulk-reviews",
  "reward-edits",
  "commitment-creations",
  "proof-and-send",
  "settlement-payouts",
] as const satisfies readonly SmartAccountAction[];

/** The accounts newer than the legacy passkey: Kernel 0.3.3, the pilot's passkey and email's. */
const NEWER_ACCOUNTS = [
  KERNEL_033_PASSKEY_PROFILE,
  PILOT_PASSKEY_PROFILE,
  EMAIL_ACCOUNT_PROFILE,
] as const satisfies readonly SmartAccountProfileId[];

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
 * What has sent live on each newer account, so it batches on every host. A kept commitment's G$
 * payout is one `payCommitments` call that batches inside the contract (PRD-1647).
 */
const PROVEN_ON: Record<(typeof NEWER_ACCOUNTS)[number], readonly SmartAccountAction[]> = {
  [KERNEL_033_PASSKEY_PROFILE]: ["proof-and-send", "settlement-payouts"],
  [PILOT_PASSKEY_PROFILE]: [],
  [EMAIL_ACCOUNT_PROFILE]: [],
};

/**
 * What may send as one batch. `getBatchCapability` only checks an encoding; this list says which
 * actions may use it. A listing waits for a live batch on its rail, account profile and chain
 * before it reaches every host. Until then it names the beta hosts, where `develop` deploys, so
 * the newer accounts batch every smart-account action there first. Add and Send stays off the
 * legacy passkey: it was taken off on purpose and its live proof is still outstanding. Removing a
 * listing stops new batches; a save already sent still recovers, because recovery never reads
 * this list.
 */
export const ENABLED_BATCHES: readonly BatchListing[] = [
  ...SMART_ACCOUNT_ACTIONS.filter((action) => action !== "proof-and-send").map((action) =>
    smartAccount(action, LEGACY_PASSKEY_PROFILE)
  ),
  ...NEWER_ACCOUNTS.flatMap((profile) =>
    SMART_ACCOUNT_ACTIONS.map((action) =>
      PROVEN_ON[profile].includes(action)
        ? smartAccount(action, profile)
        : smartAccount(action, profile, BETA_HOSTS)
    )
  ),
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
