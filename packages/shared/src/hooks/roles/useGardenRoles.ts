/**
 * Garden Roles Hook
 *
 * Fetches all Hats roles for a specific user + garden.
 * Works for both v1 and v2 gardens via GardenAccount role views.
 */

import { useQuery } from "@tanstack/react-query";
import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
} from "viem";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { isZeroAddress } from "../../utils/blockchain/address";
import { readGardenRole } from "../../utils/blockchain/garden-role-reads";
import { GARDEN_ROLE_FUNCTIONS, type GardenRole } from "../../utils/blockchain/garden-roles";
import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { roleKeys } from "../../config/query-keys/identity";

export interface UseGardenRolesResult {
  roles: GardenRole[];
  isLoading: boolean;
  error?: Error | null;
}

/** Some role checks got no answer. `roles` holds the ones that did. */
class GardenRolesReadError extends Error {
  constructor(
    readonly roles: GardenRole[],
    cause: unknown
  ) {
    super("Some garden roles could not be read", { cause });
    this.name = "GardenRolesReadError";
  }
}

/** The garden's contract refused the check or has none, which is an answer: not that role. */
function isContractAnswer(error: unknown): boolean {
  return (
    error instanceof BaseError &&
    error.walk(
      (cause) =>
        cause instanceof ContractFunctionRevertedError ||
        cause instanceof ContractFunctionZeroDataError
    ) !== null
  );
}

async function fetchGardenRoles(
  gardenAddress: Address,
  userAddress: Address,
  chainId: number
): Promise<GardenRole[]> {
  const roles = Object.keys(GARDEN_ROLE_FUNCTIONS) as GardenRole[];
  const results = await Promise.allSettled(
    roles.map((role) => readGardenRole(gardenAddress, userAddress, role, chainId))
  );

  const held = roles.filter((_, index) => {
    const result = results[index];
    return result.status === "fulfilled" && result.value;
  });
  const unanswered = results.find(
    (result): result is PromiseRejectedResult =>
      result.status === "rejected" && !isContractAnswer(result.reason)
  );
  if (unanswered) throw new GardenRolesReadError(held, unanswered.reason);
  return held;
}

/**
 * Hook for checking all roles a user has in a specific garden. When a check gets no answer,
 * `error` is set and `roles` still lists the ones that were read.
 */
export function useGardenRoles(
  gardenAddress?: Address | null,
  userAddress?: Address | null,
  chainId: number = DEFAULT_CHAIN_ID
): UseGardenRolesResult {
  const enabled = Boolean(gardenAddress && userAddress && !isZeroAddress(gardenAddress));

  const query = useQuery({
    queryKey: roleKeys.gardenRoles(gardenAddress ?? undefined, userAddress ?? undefined),
    queryFn: () => fetchGardenRoles(gardenAddress as Address, userAddress as Address, chainId),
    enabled,
    staleTime: STALE_TIME_MEDIUM,
    retry: false,
  });

  return {
    roles: query.error instanceof GardenRolesReadError ? query.error.roles : (query.data ?? []),
    isLoading: query.isLoading,
    error: query.error,
  };
}
