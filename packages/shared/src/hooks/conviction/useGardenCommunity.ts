import { useQuery } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { getWagmiConfig } from "../../config/wallet-config";
import { logger } from "../../modules/app/logger";
import { getGardenCommunityFromSubgraph } from "../../modules/data/gardens";
import type { Address } from "../../types/domain";
import { type GardenCommunity, WeightScheme } from "../../types/gardens-community";
import { GARDENS_MODULE_ABI } from "../../utils/blockchain/abis/conviction";
import { normalizeAddress } from "../../utils/blockchain/address";
import { fetchGardensModuleAddress } from "../../utils/blockchain/garden-modules";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { STALE_TIME_SLOW } from "../../config/query-keys/constants";
import { communityKeys } from "../../config/query-keys/identity";

interface UseGardenCommunityOptions {
  /** RegistryCommunity address -- when provided, uses subgraph instead of RPC */
  communityAddress?: Address;
  enabled?: boolean;
}

export function useGardenCommunity(
  gardenAddress?: Address,
  options: UseGardenCommunityOptions = {}
) {
  const chainId = useCurrentChain();
  const enabled = options.enabled ?? true;
  const normalizedGarden = gardenAddress ? normalizeAddress(gardenAddress) : undefined;
  const communityAddress = options.communityAddress;

  const query = useQuery({
    // Safe fallback: query is disabled when normalizedGarden is undefined (see enabled below),
    // so the "" key is never used for an actual fetch.
    queryKey: communityKeys.garden(normalizedGarden ?? "", chainId),
    queryFn: async (): Promise<GardenCommunity | null> => {
      if (!normalizedGarden) return null;

      // Fast path: use subgraph when community address is known
      if (communityAddress) {
        const subgraphResult = await getGardenCommunityFromSubgraph(
          communityAddress,
          normalizedGarden as Address,
          chainId
        );
        if (subgraphResult) {
          // Enrich with on-chain data not available in subgraph
          // (weightScheme requires an RPC call)
          try {
            const gardensModule = await fetchGardensModuleAddress(
              normalizedGarden as Address,
              chainId
            );
            if (gardensModule) {
              const weightSchemeRaw = await readContract(getWagmiConfig(), {
                address: gardensModule,
                abi: GARDENS_MODULE_ABI,
                functionName: "getGardenWeightScheme",
                args: [normalizedGarden],
                chainId,
              });
              subgraphResult.weightScheme = Number(weightSchemeRaw) as WeightScheme;
            } else {
              logger.warn("GardensModule not found — weight scheme defaulting to subgraph value", {
                source: "useGardenCommunity",
                gardenAddress: normalizedGarden,
                chainId,
                defaultScheme: subgraphResult.weightScheme,
              });
            }
          } catch (enrichError) {
            logger.warn("Failed to enrich weight scheme from RPC — using subgraph default", {
              source: "useGardenCommunity",
              gardenAddress: normalizedGarden,
              chainId,
              defaultScheme: subgraphResult.weightScheme,
              error: enrichError,
            });
          }
          return subgraphResult;
        }
      }

      // Fallback: full RPC resolution when community address is not known
      const gardensModule = await fetchGardensModuleAddress(normalizedGarden as Address, chainId);
      if (!gardensModule) return null;

      const [resolvedCommunity, weightSchemeRaw, goodsTokenAddress, stakeAmount] =
        await Promise.all([
          readContract(getWagmiConfig(), {
            address: gardensModule,
            abi: GARDENS_MODULE_ABI,
            functionName: "getGardenCommunity",
            args: [normalizedGarden],
            chainId,
          }),
          readContract(getWagmiConfig(), {
            address: gardensModule,
            abi: GARDENS_MODULE_ABI,
            functionName: "getGardenWeightScheme",
            args: [normalizedGarden],
            chainId,
          }),
          readContract(getWagmiConfig(), {
            address: gardensModule,
            abi: GARDENS_MODULE_ABI,
            functionName: "goodsToken",
            chainId,
          }),
          readContract(getWagmiConfig(), {
            address: gardensModule,
            abi: GARDENS_MODULE_ABI,
            functionName: "stakeAmountPerMember",
            chainId,
          }),
        ]);

      return {
        gardenAddress: normalizedGarden as Address,
        communityAddress: resolvedCommunity as Address,
        goodsTokenAddress: goodsTokenAddress as Address,
        weightScheme: Number(weightSchemeRaw) as WeightScheme,
        stakeAmount: stakeAmount as bigint,
      };
    },
    enabled: enabled && Boolean(normalizedGarden),
    staleTime: STALE_TIME_SLOW,
  });

  return {
    ...query,
    community: query.data ?? null,
  };
}
