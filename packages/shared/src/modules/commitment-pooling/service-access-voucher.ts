import { maxUint256 } from "viem";
import type {
  ServiceAccessActionAvailability,
  ServiceAccessSnapshot,
} from "./service-access-types";
import type {
  ServiceVoucherSetup,
  VoucherSetupAction,
  VoucherSetupActionKind,
} from "./service-access-voucher-types";

const same = (a: string, b: string | null | undefined) => a.toLowerCase() === b?.toLowerCase();
const uint = (value: bigint, bits = 256) => value >= 0n && value < 1n << BigInt(bits);

/**
 * The source accepted exactly this setup: its claim, nonce, terms and setup module. Only then may
 * its activation be recorded, by the member or by whoever starts it for them.
 */
export function voucherSetupAcceptedExactly(row: ServiceVoucherSetup): boolean {
  const a = row.authorization;
  const accepted = row.source.acceptedEver;
  return (
    accepted !== null &&
    same(accepted.setupId, row.setupId) &&
    same(accepted.authorizationHash, row.authorizationHash) &&
    same(accepted.claimHash, a.claimHash) &&
    accepted.requestNonce === a.requestNonce &&
    accepted.termsRevision === a.termsRevision &&
    same(accepted.setupModule, a.sourceModule)
  );
}

/** Every recovery belongs to its frozen setup, including a previous claim's unpaid return. */
export function voucherSetupAvailableActions(
  s: ServiceAccessSnapshot,
  row: ServiceVoucherSetup
): VoucherSetupActionKind[] {
  if (
    !["local-rehearsal", "onchain"].includes(s.evidence) ||
    s.capabilities.mutation !== s.evidence ||
    s.capabilities.reasons.includes("offline") ||
    !row.complete
  )
    return [];
  const a = row.authorization;
  if (
    a.sourceChainId !== s.key.sourceChainId ||
    !same(a.coreModule, s.key.coreModule) ||
    a.commitmentId !== s.key.commitmentId ||
    !same(a.buyer, s.key.buyer)
  )
    return [];
  const actions: VoucherSetupActionKind[] = [];
  const source = s.capabilities.canSendSource;
  const holder = s.capabilities.canSignHolder && same(a.holder, s.capabilities.gnosisHolder);
  const buyer = s.capabilities.canSignSource && same(a.buyer, s.capabilities.sourceBuyer);
  if (source && row.source.decision === "none") {
    if (voucherSetupAcceptedExactly(row)) actions.push("finalizeVoucherActivation");
    else {
      const current =
        s.coreState === "OFFERED" &&
        s.consent?.state === "pending" &&
        same(s.consent.claimHash, a.claimHash) &&
        s.consent.requestNonce === a.requestNonce &&
        s.offer?.revision === a.termsRevision &&
        same(s.offer.termsHash, a.termsHash);
      if (
        buyer ||
        (row.source.timestamp !== null && row.source.timestamp > a.acceptanceDeadline) ||
        !current
      )
        actions.push("abortVoucherSetup");
    }
  }
  if (source && (s.pause.sourceVoucher === false || row.source.decision === "abort"))
    actions.push("dispatchVoucherSetupCommand");
  const d = row.destination;
  // PRD-1599: the escrow takes the deposit from a capped allowance when the authorization arrives, so
  // the holder may grant (or raise) it before the escrow has the booking, and while a deposit waits.
  const allowance = row.holderFunds?.allowance ?? d?.allowance ?? null;
  if (
    holder &&
    row.source.decision === "none" &&
    allowance !== null &&
    allowance < a.voucherUnits &&
    s.pause.destinationVoucher === false &&
    (!d || (d.result.decision === "none" && d.result.depositedUnits === 0n))
  )
    actions.push("approveVoucherAllowance");
  if (!d) return actions;
  if (s.capabilities.canSendDestination) {
    if (row.acknowledgments.setup.pending) actions.push("retryVoucherSetupAcknowledgment");
    if (row.acknowledgments.final.pending) actions.push("retryVoucherFinalAcknowledgment");
    if (d.pendingAction && s.pause.destinationVoucher === false)
      actions.push("retryVoucherSetupAction");
    const f = d.finalAllocation;
    if (
      f &&
      s.pause.destinationVoucher === false &&
      [f.release.state, f.refund.state].some((state) => state === "pending" || state === "failed")
    )
      actions.push("executeVoucherFinalLeg");
  }
  if (!holder) return actions;
  if (s.evidence === "onchain" && d.allowance !== null && d.allowance > 0n)
    actions.push("revokeVoucherAllowance");
  if (d.result.decision === "none") {
    actions.push("requestVoucherSetupAbort");
    if (
      d.result.depositedUnits === 0n &&
      d.result.issuerApproved &&
      !d.pendingAction &&
      s.pause.destinationVoucher === false
    ) {
      // A capped allowance at least the booking's units presents as it is; the escrow refuses only an
      // unlimited one and takes exactly the booking's units.
      if (d.allowance !== null && d.allowance < a.voucherUnits) {
        if (!actions.includes("approveVoucherAllowance")) actions.push("approveVoucherAllowance");
      } else if (
        d.allowance !== null &&
        d.holderBalance !== null &&
        d.holderBalance >= a.voucherUnits
      )
        actions.push("presentVoucherSetup");
    }
  }
  if (
    d.result.phase === "active" &&
    d.result.decision === "activate" &&
    d.result.depositedUnits === a.voucherUnits &&
    !d.finalAllocation &&
    s.pause.destinationVoucher === false
  )
    actions.push("finalizeVoucherAllocation");
  return actions;
}

/**
 * How many vouchers a booking may draw from the holder's allowance: everything they hold of the
 * token now, and at least one booking's worth. Never unlimited, which the escrow refuses (PRD-1599).
 */
export function voucherAllowanceCap(row: ServiceVoucherSetup): bigint {
  const balance = row.holderFunds?.balance ?? row.destination?.holderBalance ?? 0n;
  const cap = balance > row.authorization.voucherUnits ? balance : row.authorization.voucherUnits;
  return cap === maxUint256 ? maxUint256 - 1n : cap;
}

export function selectVoucherSetupAction(
  s: ServiceAccessSnapshot,
  action: VoucherSetupAction
): ServiceAccessActionAvailability {
  const reject = (reason: string) => ({ allowed: false, reason });
  if (action.action === "prepareVoucherSetup") {
    if (
      !s.consent ||
      !s.offer ||
      action.expectedRevision !== s.offer.revision ||
      !same(action.expectedTermsHash, s.offer.termsHash) ||
      !same(action.expectedClaimHash, s.consent.claimHash) ||
      action.expectedRequestNonce !== s.consent.requestNonce
    )
      return reject("consent-changed");
    if (
      !uint(action.acceptanceDeadline, 64) ||
      s.sourceTimestamp === null ||
      action.acceptanceDeadline < s.sourceTimestamp
    )
      return reject("source-deadline-invalid");
    return { allowed: true, reason: null };
  }
  const row = s.voucherSetups.find(
    (item) =>
      same(item.setupId, action.setupId) &&
      item.authorization.sourceChainId === action.sourceChainId &&
      same(item.authorization.sourceModule, action.sourceModule)
  );
  if (!row || !same(row.authorizationHash, action.expectedAuthorizationHash))
    return reject("setup-changed");
  if (!voucherSetupAvailableActions(s, row).includes(action.action))
    return reject("action-unavailable");
  const d = row.destination;
  switch (action.action) {
    case "dispatchVoucherSetupCommand": {
      if (action.kind !== "authorization" && action.kind !== "decision")
        return reject("command-invalid");
      if (
        action.kind === "authorization"
          ? action.expectedDecisionId !== null || s.pause.sourceVoucher !== false
          : row.source.decision === "none" ||
            !same(row.source.decisionId ?? "", action.expectedDecisionId)
      )
        return reject("decision-changed");
      if (!uint(action.reviewedNativeFee) || action.reviewedNativeFee !== row.fees[action.kind])
        return reject("fee-changed");
      break;
    }
    case "finalizeVoucherActivation":
      if (!same(row.source.acceptedReceiptHash ?? "", action.expectedAcceptedReceiptHash))
        return reject("acceptance-changed");
      break;
    case "requestVoucherSetupAbort":
    case "retryVoucherSetupAcknowledgment":
    case "retryVoucherFinalAcknowledgment": {
      const fee =
        action.action === "requestVoucherSetupAbort"
          ? row.fees.holderAbortRequest
          : action.action === "retryVoucherSetupAcknowledgment"
            ? row.fees.setupAcknowledgment
            : row.fees.finalAcknowledgment;
      if (!uint(action.reviewedNativeFee) || action.reviewedNativeFee !== fee)
        return reject("fee-changed");
      break;
    }
    case "finalizeVoucherAllocation": {
      if (!d || !same(d.result.appliedDecisionId ?? "", action.expectedActivationDecisionId))
        return reject("activation-changed");
      const {
        approvedDeliveredServiceUnits: units,
        releaseVoucherUnits: release,
        refundVoucherUnits: refund,
      } = action.allocation;
      if (
        ![units, release, refund].every((v) => uint(v)) ||
        units > row.authorization.serviceUnits ||
        release > maxUint256 - refund ||
        release + refund !== row.authorization.voucherUnits ||
        (release > 0n && units === 0n) ||
        (refund > 0n && (d.issuerReturnCeiling === null || refund > d.issuerReturnCeiling))
      )
        return reject("final-allocation-invalid");
      break;
    }
    case "executeVoucherFinalLeg": {
      const f = d?.finalAllocation;
      if (
        !f ||
        !same(f.decisionId, action.expectedDecisionId) ||
        (action.leg !== "release" && action.leg !== "refund")
      )
        return reject("final-decision-changed");
      if (!["pending", "failed"].includes(f[action.leg].state))
        return reject("leg-already-complete");
      break;
    }
  }
  return { allowed: true, reason: null };
}
