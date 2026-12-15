import type { Address, MemberEmailRole } from "@green-goods/shared/public-contracts";
import { GARDEN_ACCOUNT_ROLE_ABI } from "@green-goods/shared/utils/blockchain/abis/garden";
import { GardenAccountABI } from "@green-goods/shared/utils/blockchain/contracts";
import { GARDEN_ROLE_FUNCTIONS } from "@green-goods/shared/utils/blockchain/garden-roles";
import type { Chain } from "viem";
import { createGardenReadClient } from "./garden-join-requests-chain";
import { logger } from "./logger";

/** Longest garden name a notice quotes; a name longer than this is cut. */
const GARDEN_NAME_MAX_LENGTH = 120;

/**
 * The views that together answer "holds any role here". `isGardener` follows the inclusive
 * hierarchy (owner, steward, evaluator, gardener), so a steward reads as a gardener; funders and
 * community members stand outside it and need their own views.
 */
const ANY_ROLE_FUNCTIONS = [
  GARDEN_ROLE_FUNCTIONS.gardener,
  GARDEN_ROLE_FUNCTIONS.funder,
  GARDEN_ROLE_FUNCTIONS.community,
] as const;

export interface GardenRoleChainReader {
  /** Whether the account may act as `role` in the garden, read from its permission view. */
  holdsRole(garden: Address, account: Address, role: MemberEmailRole): Promise<boolean>;
  /**
   * For each account, whether it holds any role in the garden. `null` when no view said yes and
   * at least one read failed: an unknown answer is not "no".
   */
  holdingAnyRole(garden: Address, accounts: readonly Address[]): Promise<Array<boolean | null>>;
  /** The garden's name from its account contract, or null when it has none or the read fails. */
  gardenName(garden: Address): Promise<string | null>;
}

export function createGardenRoleChainReader(options: {
  chain: Chain;
  rpcUrl: string;
}): GardenRoleChainReader {
  const client = createGardenReadClient(options);
  return {
    async holdsRole(garden, account, role) {
      return client.readContract({
        address: garden,
        abi: GARDEN_ACCOUNT_ROLE_ABI,
        functionName: GARDEN_ROLE_FUNCTIONS[role],
        args: [account],
      });
    },
    async holdingAnyRole(garden, accounts) {
      if (accounts.length === 0) return [];
      const results = await client.multicall({
        allowFailure: true,
        contracts: accounts.flatMap((account) =>
          ANY_ROLE_FUNCTIONS.map((functionName) => ({
            address: garden,
            abi: GARDEN_ACCOUNT_ROLE_ABI,
            functionName,
            args: [account] as const,
          }))
        ),
      });
      return accounts.map((_, index) => {
        const reads = results.slice(
          index * ANY_ROLE_FUNCTIONS.length,
          (index + 1) * ANY_ROLE_FUNCTIONS.length
        );
        if (reads.some((read) => read.status === "success" && read.result === true)) return true;
        return reads.some((read) => read.status === "failure") ? null : false;
      });
    },
    async gardenName(garden) {
      try {
        const name = await client.readContract({
          address: garden,
          abi: GardenAccountABI,
          functionName: "name",
        });
        if (typeof name !== "string") return null;
        const trimmed = name.replace(/\s+/g, " ").trim();
        return trimmed ? trimmed.slice(0, GARDEN_NAME_MAX_LENGTH) : null;
      } catch (error) {
        // The notice says "a garden" instead; a missing name never holds the notice back.
        logger.warn(
          { errorName: error instanceof Error ? error.name : typeof error },
          "Garden name read failed"
        );
        return null;
      }
    },
  };
}
