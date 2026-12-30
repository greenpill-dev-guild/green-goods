import type { Enum } from "envio";

type Domain = Enum<"Domain">;
export type HypercertStatus = Enum<"HypercertStatus">;

/** The reads and writes a projection needs from one entity table. */
export type EntityStore<T extends { readonly id: string }> = {
  get(id: string): Promise<T | undefined>;
  set(entity: T): void;
};

export type GardenDomainsEntity = {
  readonly id: string;
  readonly chainId: number;
  readonly garden: string;
  readonly domainMask: number;
  readonly domains: Domain[];
  readonly updatedAt: number;
};

export type TransactionWithHash = { hash: string };

export interface FetchJsonContext {
  eventType: string;
  chainId: number;
  blockNumber: number;
  txHash: string;
  log: { warn: (message: string, context?: Record<string, unknown>) => void };
}
