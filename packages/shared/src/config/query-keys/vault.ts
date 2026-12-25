import type { Address } from "../../types/domain";

export const vaultsKeys = {
  all: ["greengoods", "vaults"] as const,
  byChain: (chainId: number) => ["greengoods", "vaults", "chain", chainId] as const,
  byGarden: (gardenAddress: string, chainId: number) =>
    ["greengoods", "vaults", "garden", gardenAddress, chainId] as const,
  deposits: (gardenAddress: string, chainId: number) =>
    ["greengoods", "vaults", "deposits", gardenAddress, chainId] as const,
  myDeposits: (gardenAddress: string, userAddress: string, chainId: number) =>
    ["greengoods", "vaults", "myDeposits", gardenAddress, userAddress, chainId] as const,
  myDepositsByUser: (userAddress: string, chainId: number) =>
    ["greengoods", "vaults", "myDepositsByUser", userAddress, chainId] as const,
  eventsBase: (gardenAddress: string, chainId: number) =>
    ["greengoods", "vaults", "events", gardenAddress, chainId] as const,
  events: (gardenAddress: string, chainId: number, limit?: number) =>
    ["greengoods", "vaults", "events", gardenAddress, chainId, limit] as const,
  preview: (
    vaultAddress: Address,
    amount?: bigint,
    shares?: bigint,
    userAddress?: Address,
    chainId?: number
  ) =>
    [
      "greengoods",
      "vaults",
      "preview",
      vaultAddress,
      amount?.toString(),
      shares?.toString(),
      userAddress,
      chainId,
    ] as const,
  allDeposits: (chainId: number) => ["greengoods", "vaults", "allDeposits", chainId] as const,
  campaignStats: (vaultAddress: Address, chainId: number) =>
    ["greengoods", "vaults", "campaignStats", vaultAddress, chainId] as const,
  projectSupportMetric: (vaultAddress: Address, chainId: number) =>
    ["greengoods", "vaults", "projectSupportMetric", vaultAddress, chainId] as const,
  /** Live gross/donation-funding APY of a campaign vault's external yield source. */
  vaultStrategyApy: (vaultAddress: Address, chainId: number) =>
    ["greengoods", "vaults", "vaultStrategyApy", vaultAddress, chainId] as const,
  /** Harvestable generated yield for an Octant campaign vault with a verified strategy. */
  octantHarvestableYield: (vaultAddress: Address, chainId: number, strategyAddress?: Address) =>
    [
      "greengoods",
      "vaults",
      "octantHarvestableYield",
      vaultAddress,
      chainId,
      strategyAddress ?? "missing",
    ] as const,
  /**
   * Active Octant V2 campaign-vault positions for one owner address on one chain.
   * Owner is lowercased by the caller so connected-wallet and card-wallet reads
   * share a stable key. Used by `useOctantVaultPositions` on the `/vaults`
   * management surface (read through a public client, no indexer).
   */
  octantPositions: (ownerAddress: Address, chainId: number) =>
    ["greengoods", "vaults", "octantPositions", ownerAddress, chainId] as const,
  octantWalletBalances: (ownerAddress: string, chainId: number, assetAddress: string) =>
    ["greengoods", "vaults", "octantWalletBalances", ownerAddress, chainId, assetAddress] as const,
} as const;

export const cookieJarKeys = {
  all: ["greengoods", "cookieJar"] as const,
  byGarden: (gardenAddress: string, chainId: number) =>
    ["greengoods", "cookieJar", "garden", gardenAddress, chainId] as const,
  jarDetail: (jarAddress: string, chainId: number) =>
    ["greengoods", "cookieJar", "detail", jarAddress, chainId] as const,
  campaign: (jarAddress: string, userAddress: string | undefined, chainId: number) =>
    ["greengoods", "cookieJar", "campaign", jarAddress, userAddress, chainId] as const,
  campaigns: (chainId: number) => ["greengoods", "cookieJar", "campaigns", chainId] as const,
  userHistory: (jarAddress: string, userAddress: string, chainId: number) =>
    ["greengoods", "cookieJar", "history", jarAddress, userAddress, chainId] as const,
} as const;

export const yieldKeys = {
  all: ["greengoods", "yield"] as const,
  publicVaultCatalog: (
    chainId: number,
    vaults: readonly { vaultAddress: Address; asset: string }[]
  ) =>
    [
      "greengoods",
      "yield",
      "publicVaultCatalog",
      chainId,
      vaults
        .map((vault) => `${vault.vaultAddress.toLowerCase()}:${vault.asset.toLowerCase()}`)
        .sort(),
    ] as const,
  /** Base key for garden allocations - use for prefix-based invalidation */
  allocationsBase: (gardenAddress: string, chainId: number) =>
    ["greengoods", "yield", "allocations", gardenAddress, chainId] as const,
  /** Full key with limit - use for specific queries */
  allocations: (gardenAddress: string, chainId: number, limit?: number) =>
    ["greengoods", "yield", "allocations", gardenAddress, chainId, limit] as const,
  byAsset: (assetAddress: string, chainId: number) =>
    ["greengoods", "yield", "byAsset", assetAddress, chainId] as const,
  splitConfig: (gardenAddress: Address, chainId: number) =>
    ["greengoods", "yield", "splitConfig", gardenAddress, chainId] as const,
  wiring: (gardenAddress: string, chainId: number) =>
    ["greengoods", "yield", "wiring", gardenAddress, chainId] as const,
  pendingYield: (gardenAddress: string, assetAddress: string, chainId: number) =>
    ["greengoods", "yield", "pending", gardenAddress, assetAddress, chainId] as const,
  /** Per-garden yield summary (all allocations, aggregated client-side) */
  gardenSummary: (gardenAddress: string, chainId: number) =>
    ["greengoods", "yield", "gardenSummary", gardenAddress, chainId] as const,
  /** Protocol-wide yield summary (all gardens, all assets) */
  protocolSummary: (chainId: number) =>
    ["greengoods", "yield", "protocolSummary", chainId] as const,
} as const;
