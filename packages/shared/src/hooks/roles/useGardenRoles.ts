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
  InternalRpcError,
} from "viem";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { logger } from "../../modules/app/logger";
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

interface GardenRolesRead {
  /** The roles whose check answered yes. */
  roles: GardenRole[];
  /** Some check got no answer, so the account may hold more. */
  unanswered: boolean;
}

const UNANSWERED = new Error("Some garden roles could not be read");

/** The garden's contract refused the check or has none, which is an answer: not that role. */
function isContractAnswer(error: unknown): boolean {
  if (!(error instanceof BaseError)) return false;
  if (error.walk((cause) => cause instanceof ContractFunctionZeroDataError)) return true;
  if (!error.walk((cause) => cause instanceof ContractFunctionRevertedError)) return false;
  // viem reports a provider's own failure as a revert too, unless the provider names one.
  const internal = error.walk((cause) => cause instanceof InternalRpcError);
  return !(internal instanceof InternalRpcError) || /revert/i.test(internal.details);
}

async function fetchGardenRoles(
  gardenAddress: Address,
  userAddress: Address,
  chainId: number
): Promise<GardenRolesRead> {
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
  if (unanswered) {
    // The error itself names the account that was checked, so only its name is kept.
    const { reason } = unanswered;
    logger.warn("Some garden role checks got no answer", {
      source: "useGardenRoles",
      gardenAddress,
      errorName: reason instanceof Error ? reason.name : typeof reason,
    });
  }
  return { roles: held, unanswered: Boolean(unanswered) };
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
    // The roles that were read stay in place while the next look asks for the rest again.
    staleTime: ({ state }) => (state.data?.unanswered ? 0 : STALE_TIME_MEDIUM),
    retry: false,
  });

  return {
    roles: query.data?.roles ?? [],
    isLoading: query.isLoading,
    error: query.error ?? (query.data?.unanswered ? UNANSWERED : null),
  };
}
