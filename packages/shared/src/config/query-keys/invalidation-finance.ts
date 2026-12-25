import type { Address } from "../../types/domain";
import { queryKeys } from "./registry";

export const financeInvalidation = {
  /**
   * Wagmi-owned root query keys for direct on-chain reads. Invalidating these
   * forces every `useReadContract(s)` and balance query to refetch after a
   * state-changing transaction. Keep the key shapes here, not in hooks.
   */
  onchainReads: () => [["readContract"], ["readContracts"], ["balance"]],

  invalidateCommunity: (gardenAddress: Address, chainId: number) => [
    queryKeys.community.garden(gardenAddress, chainId),
    queryKeys.community.pools(gardenAddress, chainId),
  ],

  invalidateYield: (gardenAddress: Address, chainId: number) => [
    queryKeys.yield.allocationsBase(gardenAddress, chainId),
    queryKeys.yield.splitConfig(gardenAddress, chainId),
  ],

  onCommunityCreated: (gardenAddress: Address, chainId: number) => [
    queryKeys.community.garden(gardenAddress, chainId),
    queryKeys.community.pools(gardenAddress, chainId),
    queryKeys.community.all,
  ],

  onYieldAllocated: (gardenAddress: string, assetAddress: string, chainId: number) => [
    queryKeys.yield.allocationsBase(gardenAddress, chainId),
    queryKeys.yield.byAsset(assetAddress, chainId),
    queryKeys.yield.pendingYield(gardenAddress, assetAddress, chainId),
    queryKeys.yield.all,
  ],

  onSplitRatioUpdated: (gardenAddress: Address, chainId: number) => [
    queryKeys.yield.splitConfig(gardenAddress, chainId),
  ],

  onConvictionStrategiesUpdated: (gardenAddress: string, chainId: number) => [
    queryKeys.conviction.strategies(gardenAddress, chainId),
  ],

  onSupportAllocated: (poolAddress: string, voterAddress: string, chainId: number) => [
    queryKeys.conviction.convictionWeights(poolAddress, chainId),
    queryKeys.conviction.memberPower(poolAddress, voterAddress, chainId),
  ],

  onPoolConfigChanged: (poolAddress: string, chainId: number) => [
    queryKeys.conviction.convictionWeights(poolAddress, chainId),
    queryKeys.conviction.registeredHypercerts(poolAddress, chainId),
    queryKeys.conviction.all,
  ],

  onHypercertRegistrationChanged: (poolAddress: string, chainId: number) => [
    queryKeys.conviction.registeredHypercerts(poolAddress, chainId),
    queryKeys.conviction.convictionWeights(poolAddress, chainId),
  ],

  // A wallet's balance and a vault's limits and shares are read straight from the chain, so a vault
  // send also refreshes the wagmi-owned read roots, even when it can't confirm it landed.
  onVaultDeposit: (gardenAddress: string, userAddress: string | undefined, chainId: number) => {
    const keys: Array<
      | ReturnType<typeof queryKeys.vaults.byGarden>
      | ReturnType<typeof queryKeys.vaults.deposits>
      | ReturnType<typeof queryKeys.vaults.eventsBase>
      | ReturnType<typeof queryKeys.vaults.myDeposits>
      | ReturnType<typeof queryKeys.vaults.myDepositsByUser>
    > = [
      queryKeys.vaults.byGarden(gardenAddress, chainId),
      queryKeys.vaults.deposits(gardenAddress, chainId),
      queryKeys.vaults.eventsBase(gardenAddress, chainId),
    ];

    if (userAddress) {
      keys.push(queryKeys.vaults.myDeposits(gardenAddress, userAddress, chainId));
      keys.push(queryKeys.vaults.myDepositsByUser(userAddress, chainId));
    }

    return [...keys, ...financeInvalidation.onchainReads()];
  },

  onVaultWithdraw: (gardenAddress: string, userAddress: string | undefined, chainId: number) =>
    financeInvalidation.onVaultDeposit(gardenAddress, userAddress, chainId),

  onVaultHarvest: (gardenAddress: string, chainId: number) => [
    queryKeys.vaults.byGarden(gardenAddress, chainId),
    queryKeys.vaults.eventsBase(gardenAddress, chainId),
  ],

  onHarvestDistribution: (gardenAddress: string, assetAddress: string, chainId: number) => [
    ...financeInvalidation.onVaultHarvest(gardenAddress, chainId),
    ...financeInvalidation.onYieldAllocated(gardenAddress, assetAddress, chainId),
    queryKeys.cookieJar.byGarden(gardenAddress, chainId),
    queryKeys.cookieJar.campaigns(chainId),
  ],

  // A garden jar's balance, per-claim limit, cooldown and pause state are read straight from
  // the jar contract, so every garden-jar helper also refreshes the wagmi-owned read roots.
  onCookieJarWithdraw: (
    gardenAddress: string,
    jarAddress: string,
    userAddress: string | undefined,
    chainId: number
  ) => {
    const keys: Array<
      | ReturnType<typeof queryKeys.cookieJar.byGarden>
      | ReturnType<typeof queryKeys.cookieJar.jarDetail>
      | ReturnType<typeof queryKeys.cookieJar.campaign>
      | ReturnType<typeof queryKeys.cookieJar.campaigns>
      | ReturnType<typeof queryKeys.cookieJar.userHistory>
    > = [
      queryKeys.cookieJar.byGarden(gardenAddress, chainId),
      queryKeys.cookieJar.jarDetail(jarAddress, chainId),
      queryKeys.cookieJar.campaign(jarAddress, userAddress, chainId),
      queryKeys.cookieJar.campaigns(chainId),
    ];

    if (userAddress) {
      keys.push(queryKeys.cookieJar.userHistory(jarAddress, userAddress, chainId));
    }

    return [...keys, ...financeInvalidation.onchainReads()];
  },

  onCookieJarDeposit: (gardenAddress: Address, jarAddress: string, chainId: number) => [
    queryKeys.cookieJar.byGarden(gardenAddress, chainId),
    queryKeys.cookieJar.jarDetail(jarAddress, chainId),
    queryKeys.cookieJar.campaign(jarAddress, undefined, chainId),
    queryKeys.cookieJar.campaigns(chainId),
    ...financeInvalidation.onchainReads(),
  ],

  onCookieJarAdminAction: (gardenAddress: Address, jarAddress: Address, chainId: number) =>
    financeInvalidation.onCookieJarDeposit(gardenAddress, jarAddress, chainId),

  // A campaign jar is read the same way, plus its title and description from the factory, so a
  // deposit, claim, allowlist sync or metadata update refreshes the same read roots.
  onCampaignCookieJarChanged: (
    jarAddress: string,
    userAddress: Address | undefined,
    chainId: number
  ) => [
    queryKeys.cookieJar.jarDetail(jarAddress, chainId),
    queryKeys.cookieJar.campaign(jarAddress, userAddress, chainId),
    queryKeys.cookieJar.campaign(jarAddress, undefined, chainId),
    queryKeys.cookieJar.campaigns(chainId),
    ...financeInvalidation.onchainReads(),
  ],
};
