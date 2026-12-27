import { useQuery } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { getWagmiConfig } from "../../config/wallet-config";
import { STALE_TIME_SLOW } from "../../config/query-keys/constants";
import { communityKeys } from "../../config/query-keys/identity";
import { getGardenPoolsFromSubgraph } from "../../modules/data/gardens";
import type { Address } from "../../types/domain";
import type { GardenSignalPool } from "../../types/gardens-community";
import { GARDENS_MODULE_ABI } from "../../utils/blockchain/abis/conviction";
import { normalizeAddress } from "../../utils/blockchain/address";
import { readGardensModule } from "../../utils/blockchain/garden-modules";
import { annotateGardenSignalPools } from "../../utils/blockchain/garden-yield-wiring";
import { useCurrentChain } from "../blockchain/useChainConfig";

interface UseGardenPoolsOptions {
  /** RegistryCommunity address -- when provided, uses subgraph instead of RPC */
  communityAddress?: Address;
  enabled?: boolean;
}

async function readTypedHypercertPool(
  gardensModule: Address | undefined,
  gardenAddress: Address,
  chainId: number
): Promise<Address | undefined> {
  if (!gardensModule) return undefined;

  // A failed read fails the query: without this address every pool, the
  // hypercert pool included, would be labeled an action pool.
  return await readContract(getWagmiConfig(), {
    address: gardensModule,
    abi: GARDENS_MODULE_ABI,
    functionName: "gardenHypercertSignalPools",
    args: [gardenAddress],
    chainId,
  });
}

/**
 * Query a garden's signal pools (ActionSignalPool + HypercertSignalPool).
 * Returns pool addresses with their type annotation.
 *
 * When `communityAddress` is provided, fetches from the Gardens V2 subgraph
 * instead of making RPC calls to the GardensModule contract.
 */
export function useGardenPools(gardenAddress?: Address, options: UseGardenPoolsOptions = {}) {
  const chainId = useCurrentChain();
  const enabled = options.enabled ?? true;
  const normalizedGarden = gardenAddress ? normalizeAddress(gardenAddress) : undefined;
  const communityAddress = options.communityAddress;

  const query = useQuery({
    queryKey: communityKeys.pools(normalizedGarden ?? "", chainId),
    queryFn: async (): Promise<GardenSignalPool[]> => {
      if (!normalizedGarden) return [];
      const garden = normalizedGarden;
      const lookup = await readGardensModule(garden, chainId);
      const gardensModule = lookup.status === "found" ? lookup.address : undefined;
      const typedHypercertPool = await readTypedHypercertPool(gardensModule, garden, chainId);

      // Fast path: the subgraph lists the pools without the module, so an unreadable module
      // still leaves the list readable here.
      if (communityAddress) {
        return getGardenPoolsFromSubgraph(communityAddress, garden, chainId, typedHypercertPool);
      }

      // Fallback: RPC resolution. Without the module the pools are unknown, not absent.
      if (lookup.status === "unreadable") throw lookup.error;
      if (!gardensModule) return [];

      const [poolAddresses, resolvedCommunity] = await Promise.all([
        readContract(getWagmiConfig(), {
          address: gardensModule,
          abi: GARDENS_MODULE_ABI,
          functionName: "getGardenSignalPools",
          args: [garden],
          chainId,
        }),
        readContract(getWagmiConfig(), {
          address: gardensModule,
          abi: GARDENS_MODULE_ABI,
          functionName: "getGardenCommunity",
          args: [garden],
          chainId,
        }),
      ]);

      const addresses = (poolAddresses as Address[]) ?? [];

      return annotateGardenSignalPools({
        poolAddresses: addresses,
        typedHypercertPoolAddress: typedHypercertPool,
        gardenAddress: garden,
        communityAddress: resolvedCommunity,
      });
    },
    enabled: enabled && Boolean(normalizedGarden),
    staleTime: STALE_TIME_SLOW,
  });

  return {
    ...query,
    pools: query.data ?? [],
    /** The list has been read. Until it has, no pool may be shown as missing or offered for creation. */
    poolsRead: query.data !== undefined,
    /** The first read failed: the list is unknown, not empty. */
    poolsUnread: query.isError && query.data === undefined,
  };
}
