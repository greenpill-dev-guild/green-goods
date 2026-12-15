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

/**
 * Every sponsored Kernel account batches the same way, so each smart-account action is listed for
 * all of them at once: both passkey generations, the pilot's passkey, and email sign-in. A new
 * profile joins here, never one action at a time.
 */
const SMART_ACCOUNT_PROFILES = [
  LEGACY_PASSKEY_PROFILE,
  KERNEL_033_PASSKEY_PROFILE,
  PILOT_PASSKEY_PROFILE,
  EMAIL_ACCOUNT_PROFILE,
] as const satisfies readonly SmartAccountProfileId[];

type SmartAccountAction = Exclude<BatchEnablement["action"], DepositAction>;

function onEverySmartAccount(action: SmartAccountAction): BatchListing[] {
  return SMART_ACCOUNT_PROFILES.map((profile) => ({
    action,
    rail: "passkey",
    profile,
    chainId: ARBITRUM_ONE,
  }));
}

function depositOnEverySmartAccount(action: DepositAction): BatchListing[] {
  return SMART_ACCOUNT_PROFILES.map((profile) => ({
    action,
    rail: "passkey",
    profile,
    chainId: ARBITRUM_ONE,
    asset: ARBITRUM_DAI,
  }));
}

/**
 * What may send as one batch. `getBatchCapability` only checks an encoding; this list says which
 * actions may use it. A passkey or email account signs only on a deployed host, so a new listing
 * reaches beta through `develop` and is exercised there before a release carries it. Removing one
 * stops new batches; a save already sent still recovers, because recovery never reads this list.
 */
export const ENABLED_BATCHES: readonly BatchListing[] = [
  ...onEverySmartAccount("garden-settings"),
  ...onEverySmartAccount("pool-setup"),
  ...onEverySmartAccount("add-members"),
  { action: "add-members", rail: "wallet", profile: "contract-call", chainId: ARBITRUM_ONE },
  ...onEverySmartAccount("bulk-reviews"),
  { action: "bulk-reviews", rail: "wallet", profile: "contract-call", chainId: ARBITRUM_ONE },
  ...onEverySmartAccount("reward-edits"),
  ...onEverySmartAccount("commitment-creations"),
  ...onEverySmartAccount("proof-and-send"),
  // A kept commitment's G$ payout is one `payCommitments` call that batches inside the contract
  // (PRD-1647): a smart account sends it sponsored under its ceilings; a wallet sends the call
  // directly.
  ...onEverySmartAccount("settlement-payouts"),
  ...depositOnEverySmartAccount("vault-deposit"),
  ...depositOnEverySmartAccount("jar-deposit"),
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
