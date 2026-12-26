import { useCallback, useMemo } from "react";
import { useReadContract, useReadContracts } from "wagmi";
import type { Address } from "../../types/domain";
import { COOKIE_JAR_MODULE_ABI } from "../../utils/blockchain/abis/cookie-jar";
import { ERC20_DECIMALS_ABI } from "../../utils/blockchain/abis/erc20";
import { getNetworkContracts } from "../../utils/blockchain/contracts";
import { ZERO_ADDRESS } from "../../utils/blockchain/vaults";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { decodeJars, jarCurrencies, jarStateReads } from "./cookieJarReads";
import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";

interface UseGardenCookieJarsOptions {
  enabled?: boolean;
  /**
   * Re-read each jar's balance, limit, cooldown and pause state on this interval while the
   * caller is on screen. Deposits and claims come from other apps and devices, which no
   * mutation here can announce, so a surface that stays open has to ask the chain again.
   */
  refetchInterval?: number | false;
}

export function useGardenCookieJars(
  gardenAddress?: string,
  options: UseGardenCookieJarsOptions = {}
) {
  const chainId = useCurrentChain();
  const enabled = options.enabled ?? true;
  const normalizedGarden = gardenAddress?.toLowerCase() as Address | undefined;

  const contracts = getNetworkContracts(chainId);
  const moduleAddress = contracts.cookieJarModule;
  const moduleConfigured = !!moduleAddress && moduleAddress.toLowerCase() !== ZERO_ADDRESS;

  // Step 1: Get jar addresses for this garden
  const {
    data: jarAddresses,
    isLoading: isLoadingAddresses,
    isPaused: isAddressesPaused,
    error: addressError,
    refetch: refetchAddresses,
  } = useReadContract({
    chainId,
    address: moduleAddress,
    abi: COOKIE_JAR_MODULE_ABI,
    functionName: "getGardenJars",
    args: normalizedGarden ? [normalizedGarden] : undefined,
    query: {
      enabled: enabled && moduleConfigured && !!normalizedGarden,
      staleTime: STALE_TIME_MEDIUM,
    },
  });

  const validJarAddresses = useMemo(
    () =>
      ((jarAddresses as Address[] | undefined) ?? []).filter(
        (addr) => addr.toLowerCase() !== ZERO_ADDRESS
      ),
    [jarAddresses]
  );

  // Step 2: Multicall to read each jar's state
  const jarContracts = useMemo(
    () =>
      validJarAddresses.flatMap((jarAddress) =>
        jarStateReads(jarAddress).map((contract) => ({ ...contract, chainId }))
      ),
    [validJarAddresses, chainId]
  );

  const {
    data: multicallResults,
    isLoading: isLoadingDetails,
    isPaused: isDetailsPaused,
    error: detailsError,
    refetch: refetchDetails,
  } = useReadContracts({
    contracts: jarContracts,
    allowFailure: true,
    query: {
      enabled: validJarAddresses.length > 0,
      staleTime: STALE_TIME_MEDIUM,
      refetchInterval: options.refetchInterval ?? false,
    },
  });

  const detailErrorCount = useMemo(
    () => (multicallResults ?? []).filter((result) => result?.status !== "success").length,
    [multicallResults]
  );

  // Step 3: Read decimals for each jar's currency (depends on step 2 results)
  const currencyAddresses = useMemo(
    () => jarCurrencies(multicallResults, validJarAddresses.length),
    [multicallResults, validJarAddresses]
  );

  const decimalsContracts = useMemo(
    () =>
      currencyAddresses
        .filter((addr): addr is Address => !!addr)
        .map((addr) => ({
          chainId,
          address: addr,
          abi: ERC20_DECIMALS_ABI,
          functionName: "decimals" as const,
        })),
    [currencyAddresses, chainId]
  );

  const {
    data: decimalsResults,
    isLoading: isLoadingDecimals,
    isPaused: isDecimalsPaused,
    refetch: refetchDecimals,
  } = useReadContracts({
    contracts: decimalsContracts,
    allowFailure: true,
    query: {
      enabled: decimalsContracts.length > 0,
      staleTime: STALE_TIME_MEDIUM,
    },
  });

  const decimalsErrorCount = useMemo(
    () => (decimalsResults ?? []).filter((result) => result?.status !== "success").length,
    [decimalsResults]
  );

  // Step 4: Transform multicall results into CookieJar[]
  const jars = useMemo(() => {
    if (!multicallResults || !normalizedGarden) return [];
    const gardenJars = validJarAddresses.map((jarAddress) => ({
      jarAddress,
      gardenAddress: normalizedGarden,
    }));
    return decodeJars(gardenJars, multicallResults, decimalsResults);
  }, [multicallResults, decimalsResults, validJarAddresses, normalizedGarden]);

  const refetch = useCallback(async () => {
    await Promise.all([refetchAddresses(), refetchDetails(), refetchDecimals()]);
  }, [refetchAddresses, refetchDetails, refetchDecimals]);

  return {
    refetch,
    jars,
    isLoading: isLoadingAddresses || isLoadingDetails || isLoadingDecimals,
    /**
     * True while a read waits for the network (the app marked the session offline). TanStack
     * Query reports such a read as pending but not loading, so an empty list proves nothing.
     */
    isPaused: isAddressesPaused || isDetailsPaused || isDecimalsPaused,
    error: addressError || detailsError,
    jarCount: validJarAddresses.length,
    /**
     * True only once the garden's jar list was read empty, or the chain has no
     * jar module: a pending, failed, or skipped read proves nothing.
     */
    hasNoJar: (!moduleConfigured || jarAddresses !== undefined) && validJarAddresses.length === 0,
    moduleConfigured,
    detailErrorCount,
    hasDetailReadFailure: detailErrorCount > 0,
    decimalsErrorCount,
    hasDecimalsReadFailure: decimalsErrorCount > 0,
    /**
     * True until every jar currency's decimals have been read once. Until then each jar's
     * amounts use an 18-decimal fallback, which misreads a six-decimal token.
     */
    hasUnreadDecimals: decimalsContracts.length > 0 && decimalsResults === undefined,
  };
}
