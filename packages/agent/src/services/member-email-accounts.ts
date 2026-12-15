/**
 * The Green Goods account an email signs in to, worked out before the person first signs in.
 *
 * Email sign-in gives a person an Openfort embedded wallet: an externally owned account whose
 * address owns a Kernel smart account, and the Kernel account is the address a garden adds. For an
 * email Openfort already knows, this reads the wallet it has; for a new one it pregenerates the
 * wallet with its recovery share registered in Shield, which is what sign-in later finds. Either
 * way the Kernel address comes from the recipe sign-in uses, so both agree.
 *
 * Nothing here logs or returns the email, the project secret, the Shield secret or the encryption
 * share. Logs carry error codes, class names and HTTP statuses only.
 */

import { createOpenfortKernelAccount } from "@green-goods/shared/modules/auth/passkey-kernel-account";
import type { Address } from "@green-goods/shared/public-contracts";
import Openfort, { ShieldAuthProvider, type ShieldConfiguration } from "@openfort/openfort-node";
import { type Chain, createPublicClient, getAddress, http, isAddress, zeroAddress } from "viem";
import { toAccount } from "viem/accounts";

const DEFAULT_TIMEOUT_MS = 10_000;
const EXTERNALLY_OWNED_ACCOUNT = "Externally Owned Account";

export interface MemberEmailAccountsConfig {
  /** The project secret key (`sk_...`): it creates users and reads their wallets. */
  secretKey: string;
  shieldPublishableKey: string;
  shieldSecretKey: string;
  shieldEncryptionShare: string;
}

type Env = Record<string, string | undefined>;

/**
 * Adding by email is on only when all four values are set. A partial set is a configuration
 * mistake, reported by name (never by value) so the deploy can be fixed.
 */
export function readMemberEmailAccountsConfig(env: Env = process.env): {
  config?: MemberEmailAccountsConfig;
  missing: string[];
} {
  const names = {
    secretKey: "OPENFORT_SECRET_KEY",
    shieldPublishableKey: "VITE_OPENFORT_SHIELD_PUBLISHABLE_KEY",
    shieldSecretKey: "OPENFORT_SHIELD_SECRET_KEY",
    shieldEncryptionShare: "OPENFORT_SHIELD_ENCRYPTION_SHARE",
  } as const;
  const fields = Object.keys(names) as (keyof typeof names)[];
  const values = Object.fromEntries(fields.map((field) => [field, env[names[field]]?.trim()]));
  const missing = fields.filter((field) => !values[field]).map((field) => names[field]);
  if (missing.length > 0) return { missing };
  return { config: values as unknown as MemberEmailAccountsConfig, missing };
}

/** The part of the Openfort SDK this service uses; the real client satisfies it. */
export interface OpenfortEmailWallets {
  iam: {
    users: {
      list(params: { email: string; limit?: number }): Promise<{
        data: Array<{ id: string; email: string | null }>;
      }>;
    };
  };
  accounts: {
    evm: {
      embedded: {
        list(params: { user: string; limit?: number }): Promise<{
          data: Array<{ address: string; accountType: string }>;
        }>;
        pregenerate(
          request: { email: string },
          shield: ShieldConfiguration
        ): Promise<{ address: string }>;
      };
    };
  };
}

export type MemberEmailAccountErrorCode = "account_not_ready" | "unavailable";

export class MemberEmailAccountError extends Error {
  constructor(
    readonly code: MemberEmailAccountErrorCode,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "MemberEmailAccountError";
  }
}

export interface MemberEmailAccount {
  /** The Kernel account the email's wallet owns: the address a garden adds. */
  address: Address;
  /** The embedded wallet's own address, which owns the Kernel account. */
  ownerAddress: Address;
  /** True when this call set the wallet up; false when the email already had one. */
  created: boolean;
}

export interface MemberEmailAccounts {
  /** The account a normalized email signs in to, set up first when the email has none. */
  resolve(email: string): Promise<MemberEmailAccount>;
}

/** The Kernel account an owner address controls, by the recipe email sign-in uses. */
export function createOpenfortKernelAddressDeriver(chain: Chain, rpcUrl: string) {
  const client = createPublicClient({
    chain,
    transport: http(rpcUrl, { retryCount: 0, timeout: 5_000 }),
  });
  const refuse = async (): Promise<never> => {
    throw new Error("The agent works out addresses and never signs");
  };
  return async (ownerAddress: Address): Promise<Address> => {
    const owner = toAccount({
      address: ownerAddress,
      signMessage: refuse,
      signTypedData: refuse,
      signTransaction: refuse,
    });
    const account = await createOpenfortKernelAccount({ client, owner });
    if (account.address === zeroAddress) throw new Error("Kernel account address unavailable");
    return getAddress(account.address) as Address;
  };
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === "number" ? status : undefined;
}

function isConflict(error: unknown): boolean {
  return (
    statusOf(error) === 409 || (error as { errorType?: unknown } | null)?.errorType === "conflict"
  );
}

export function createMemberEmailAccounts(options: {
  config: MemberEmailAccountsConfig;
  deriveKernelAddress: (ownerAddress: Address) => Promise<Address>;
  openfort?: OpenfortEmailWallets;
  timeoutMs?: number;
}): MemberEmailAccounts {
  const openfort: OpenfortEmailWallets = options.openfort ?? new Openfort(options.config.secretKey);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const shield: ShieldConfiguration = {
    shieldAuthProvider: ShieldAuthProvider.OPENFORT,
    shieldApiKey: options.config.shieldPublishableKey,
    shieldApiSecret: options.config.shieldSecretKey,
    encryptionShare: options.config.shieldEncryptionShare,
  };

  /** One Openfort call, refused as unavailable when it fails or takes too long. */
  const call = async <T>(step: string, work: () => Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new MemberEmailAccountError("unavailable", `Openfort ${step} timed out`)),
        timeoutMs
      );
    });
    try {
      return await Promise.race([work(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  };

  /** The wallet owner of a known email; null when Openfort has no user with this email. */
  const findOwner = async (email: string): Promise<Address | null> => {
    const users = await call("user lookup", () => openfort.iam.users.list({ email, limit: 10 }));
    const user = users.data.find((candidate) => candidate.email?.trim().toLowerCase() === email);
    if (!user) return null;
    const accounts = await call("wallet lookup", () =>
      openfort.accounts.evm.embedded.list({ user: user.id, limit: 100 })
    );
    // Sign-in configures one EVM EOA with automatic recovery; that EOA owns the Kernel account.
    const owners = [
      ...new Set(
        accounts.data
          .filter(
            (account) =>
              account.accountType === EXTERNALLY_OWNED_ACCOUNT && isAddress(account.address)
          )
          .map((account) => getAddress(account.address) as Address)
      ),
    ];
    if (owners.length === 0) {
      throw new MemberEmailAccountError("account_not_ready", "The account has no wallet yet");
    }
    // Two owners would mean two possible accounts; adding either could add the wrong one.
    if (owners.length > 1) {
      throw new MemberEmailAccountError("unavailable", "The account has more than one wallet");
    }
    return owners[0];
  };

  const withKernel = async (ownerAddress: Address, created: boolean) => {
    try {
      return { address: await options.deriveKernelAddress(ownerAddress), ownerAddress, created };
    } catch {
      throw new MemberEmailAccountError("unavailable", "The account address could not be read");
    }
  };

  const unavailable = (error: unknown, step: string) =>
    error instanceof MemberEmailAccountError
      ? error
      : new MemberEmailAccountError("unavailable", `Openfort ${step} failed`, statusOf(error));

  return {
    async resolve(email) {
      let known: Address | null;
      try {
        known = await findOwner(email);
      } catch (error) {
        throw unavailable(error, "lookup");
      }
      if (known) return withKernel(known, false);

      let pregenerated: { address: string };
      try {
        // The probe that matched a later sign-in passed the email alone: the `evm` namespace sets
        // the chain type, and the account type defaults to an externally owned account.
        pregenerated = await call("pregenerate", () =>
          openfort.accounts.evm.embedded.pregenerate({ email }, shield)
        );
      } catch (error) {
        if (!isConflict(error)) throw unavailable(error, "pregenerate");
        // Someone set the account up in the meantime: read it once.
        let raced: Address | null;
        try {
          raced = await findOwner(email);
        } catch (lookupError) {
          throw unavailable(lookupError, "lookup");
        }
        if (!raced)
          throw new MemberEmailAccountError("unavailable", "Openfort conflict unresolved");
        return withKernel(raced, false);
      }
      if (!isAddress(pregenerated.address)) {
        throw new MemberEmailAccountError("unavailable", "Openfort returned no wallet address");
      }
      return withKernel(getAddress(pregenerated.address) as Address, true);
    },
  };
}
