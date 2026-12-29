/**
 * Marketplace Module — Barrel Export
 *
 * Re-exports the marketplace utilities:
 * - Signing: EIP-712 maker ask order building and signing
 * - Approvals: one-time approval checks and transaction building
 *
 * @module modules/marketplace
 */

export type { MarketplaceApprovalCall, MarketplaceApprovals } from "./approvals";
export { buildApprovalTransactions, checkMarketplaceApprovals } from "./approvals";
export type { MakerAskOrder, ValidationResult } from "./signing";
export { buildMakerAsk, signMakerAsk, validateOrder } from "./signing";
