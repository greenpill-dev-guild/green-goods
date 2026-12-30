import type { Address } from "../../types/domain";
import type { HexString } from "./types-core";
import type { SettlementDeliveryState } from "./settlement";

export interface GardenerSettlementReceipt {
  id: string;
  sourceChainId: number;
  chainId: 42220;
  payoutPlanId: bigint;
  commitmentId: bigint;
  contributor: Address;
  recipient: Address;
  amount: bigint;
  createdAt: number;
  updatedAt: number;
  metadataCID: string | null;
  title: string | null;
  metadataUnavailable: boolean;
  delivery: SettlementDeliveryState;
}

export interface SettlementConfigurationRecord {
  id: string;
  chainId: number;
  role: string;
  gardenerDeliveryEnabled: boolean | null;
  protocolGarden: Address | null;
  gDollarToken: Address;
  hatsModule: Address | null;
  commitmentPoolingModule: Address | null;
  localContract: Address;
  localRouter: Address;
  localChainSelector: bigint;
  remoteChainSelector: bigint | null;
  remoteEvmChainId: number | null;
  destinationGasLimit: number | null;
  activePeer: Address | null;
  previousPeer: Address | null;
  previousPeerExpiresAt: bigint | null;
  protocolVersion: number;
  dispatcher: Address | null;
  batchSizeLimit: number;
  maxTransferAmount: bigint | null;
  maxBatchAmount: bigint | null;
  maxFeeBps: number | null;
  maxFeeAmount: bigint | null;
  periodDuration: number | null;
  maxPeriodAmount: bigint | null;
  feeReserveMinimum: bigint;
  nativeFeeBalance: bigint;
  feeReserveLow: boolean;
  peerConfigured: boolean;
  paused: boolean;
  updatedAt: number;
}

export interface SettlementSubjectRecord {
  id: string;
  chainId: number;
  isBatch: boolean;
  subjectId: bigint;
  executorGarden: Address;
  state: "UNKNOWN" | "QUEUED" | "DISPATCHED" | "CONFIRMED" | "FAILED" | "CANCELLED";
  attempt: number;
  executionKey: HexString | null;
  commandMessageId: HexString | null;
  acknowledgmentMessageId: HexString | null;
  dispatchedAt: number | null;
  confirmedAt: number | null;
  failureCode: number | null;
  reasonCID: string | null;
  cancelledFromState: "QUEUED" | "FAILED" | null;
  batchId: bigint | null;
  kind: string | null;
  fundingRoute: string | null;
  source: Address | null;
  recipient: Address | null;
  token: Address | null;
  amount: bigint | null;
  updatedAt: number;
}

export interface ContributorPayoutRecord {
  id: string;
  chainId: number;
  payoutPlanId: bigint;
  commitmentId: bigint;
  contributor: Address;
  recipient: Address;
  paymentSnapshotVersion: number;
  recognitionWeightBps: number;
  paymentWeightBps: number;
  amount: bigint;
  disbursementId: bigint | null;
  disbursementEntityId: string | null;
  latestEditReasonCID: string | null;
  editedBy: Address;
  createdAt: number;
  updatedAt: number;
}

export interface SettlementAccountRecord {
  id: string;
  chainId: number;
  garden: Address;
  gardenId: string;
  accountChainId: bigint;
  account: Address;
  active: boolean;
  recoveryOwners: Address[];
  rolesModifier: Address;
  roleKey: HexString;
  allowanceKey: HexString;
  permissionsConfigHash: HexString;
  recoveryConfigHash: HexString;
  recoveryThreshold: number;
  updatedAt: number;
}

export interface SettlementGardenRouteRecord {
  id: string;
  chainId: number;
  sourceChainId: number;
  garden: Address;
  gardenId: string;
  settlementAccountId: string;
  safe: Address;
  rolesModifier: Address;
  roleKey: HexString;
  allowanceKey: HexString;
  permissionsConfigHash: HexString;
  active: boolean;
  configuredAt: number;
  updatedAt: number;
}

export interface SettlementAccountDetail {
  account: SettlementAccountRecord | null;
  route: SettlementGardenRouteRecord | null;
}
