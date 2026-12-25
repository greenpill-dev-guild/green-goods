import { indexer } from "envio";
import {
  cosmoId,
  identity,
  integer,
  position,
  text,
  times,
  tuple,
  type CosmoContext,
  type CosmoEvent,
} from "./cosmo-local-projections";

/** Issuer standing approvals on the Gnosis escrow and each booking's hold on one. */
export async function projectStandingApproval(
  event: CosmoEvent,
  context: CosmoContext
): Promise<void> {
  const p = event.params,
    templateId = text(p, "templateId"),
    base = identity(event, templateId),
    existing = await context.VoucherStandingApproval.get(base.id);
  const record = existing ?? {
    ...base,
    templateId,
    issuer: undefined,
    token: undefined,
    sourceChainId: undefined,
    sourceModule: undefined,
    coreModule: undefined,
    providerGarden: undefined,
    voucherUnits: undefined,
    serviceUnits: undefined,
    unitLabelHash: undefined,
    serviceTermsRef: undefined,
    remedyTermsRef: undefined,
    capacity: 0n,
    perBuyerLimit: 0n,
    expiresAt: 0n,
    revoked: false,
    used: 0n,
    setSeen: false,
    createdAt: event.block.timestamp,
    updatedAt: event.block.timestamp,
  };
  let next = { ...record, ...times(event, record) };
  if (event.eventName === "StandingApprovalSet") {
    const t = tuple(p, "template");
    next = {
      ...next,
      issuer: text(p, "issuer"),
      token: text(p, "token"),
      sourceChainId: integer(t, "sourceChainId"),
      sourceModule: text(t, "sourceModule"),
      coreModule: text(t, "coreModule"),
      providerGarden: text(t, "providerGarden"),
      voucherUnits: integer(t, "voucherUnits"),
      serviceUnits: integer(t, "serviceUnits"),
      unitLabelHash: text(t, "unitLabelHash"),
      serviceTermsRef: text(t, "serviceTermsRef"),
      remedyTermsRef: text(t, "remedyTermsRef"),
      capacity: integer(p, "capacity"),
      perBuyerLimit: integer(p, "perBuyerLimit"),
      expiresAt: integer(p, "expiresAt"),
      revoked: false,
      setSeen: true,
    };
  } else if (event.eventName === "StandingApprovalRevoked") {
    next = { ...next, issuer: next.issuer ?? text(p, "issuer"), revoked: true };
  } else if (
    event.eventName === "StandingApprovalUsed" ||
    event.eventName === "StandingApprovalReturned"
  ) {
    const setupId = text(p, "setupId"),
      useId = cosmoId(event.chainId, event.srcAddress, setupId),
      at = position(event),
      prior = await context.VoucherStandingApprovalUse.get(useId);
    next = { ...next, used: integer(p, "used") };
    const returned = event.eventName === "StandingApprovalReturned";
    await context.VoucherStandingApprovalUse.set({
      id: useId,
      chainId: event.chainId,
      moduleAddress: base.moduleAddress,
      templateId,
      setupId,
      buyer: text(p, "buyer"),
      buyerUsed: integer(p, "buyerUsed"),
      returned,
      usedBlockNumber: returned ? (prior?.usedBlockNumber ?? at.blockNumber) : at.blockNumber,
      usedTxHash: returned ? (prior?.usedTxHash ?? at.txHash) : at.txHash,
      usedAt: returned ? (prior?.usedAt ?? at.timestamp) : at.timestamp,
      returnedBlockNumber: returned ? at.blockNumber : undefined,
      returnedTxHash: returned ? at.txHash : undefined,
      returnedAt: returned ? at.timestamp : undefined,
    });
  } else throw new Error("Unrouted standing approval event");
  await context.VoucherStandingApproval.set(next);
}

for (const event of [
  "StandingApprovalSet",
  "StandingApprovalRevoked",
  "StandingApprovalUsed",
  "StandingApprovalReturned",
] as const) {
  indexer.onEvent({ contract: "GnosisVoucherEscrow", event }, async ({ event, context }) => {
    await projectStandingApproval(event, context);
  });
}
