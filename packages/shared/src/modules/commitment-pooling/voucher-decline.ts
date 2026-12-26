import type { Hex } from "viem";
import type { Address } from "../../types/domain";
import type { ContractCall } from "../transactions/types";
import { serviceLiveCall } from "./service-access-live-commands";
import type { ServiceAccessSnapshot } from "./service-access-types";
import type { ServiceVoucherSetup, VoucherSetupAction } from "./service-access-voucher-types";
import { context, type Dependencies } from "./voucher-console-live-context";

/**
 * After a steward declines a voucher booking, the vouchers go back through the source's own abort
 * (PRD-1599): the source records the abort, which it allows anyone once the member's consent is no
 * longer pending, and its decision is sent to the escrow, which refunds the deposit. No refund ever
 * comes from a Gnosis timer.
 */
export type VoucherDeclineState =
  /** The source still holds the member's pending consent: the decline hasn't landed yet. */
  | { kind: "stillPending" }
  | { kind: "send"; step: "abort" | "dispatch"; act: VoucherSetupAction }
  /** The abort is recorded and sent, or the booking was decided otherwise. */
  | { kind: "done" };

const bound = (row: ServiceVoucherSetup) => ({
  sourceChainId: row.authorization.sourceChainId,
  sourceModule: row.authorization.sourceModule,
  setupId: row.setupId,
  expectedAuthorizationHash: row.authorizationHash,
});

export function selectVoucherDecline(
  s: ServiceAccessSnapshot,
  row: ServiceVoucherSetup
): VoucherDeclineState {
  const a = row.authorization;
  if (row.source.decision === "none") {
    if (row.source.acceptedEver !== null) return { kind: "done" };
    const pending =
      s.consent?.state === "pending" &&
      s.consent.claimHash.toLowerCase() === a.claimHash.toLowerCase() &&
      s.consent.requestNonce === a.requestNonce;
    const pastDeadline =
      row.source.timestamp !== null && row.source.timestamp > a.acceptanceDeadline;
    return pending && !pastDeadline
      ? { kind: "stillPending" }
      : { kind: "send", step: "abort", act: { ...bound(row), action: "abortVoucherSetup" } };
  }
  if (
    row.source.decision === "abort" &&
    !row.source.decisionDispatched &&
    row.source.decisionId !== null &&
    row.fees.decision !== null
  )
    return {
      kind: "send",
      step: "dispatch",
      act: {
        ...bound(row),
        action: "dispatchVoucherSetupCommand",
        kind: "decision",
        expectedDecisionId: row.source.decisionId,
        reviewedNativeFee: row.fees.decision,
      },
    };
  return { kind: "done" };
}

/**
 * The next send of a declined booking's abort, from the steward. Each call reads the booking from
 * the chain again and proves the reviewed route before building anything.
 */
export async function prepareVoucherDeclineSend(
  input: { chainId: number; garden: Address },
  target: { commitmentId: bigint; buyer: Address; setupId: Hex },
  sender: Address,
  deps: Dependencies = {}
): Promise<{ state: VoucherDeclineState; call: ContractCall | null }> {
  const ctx = await context(input, deps);
  if (!ctx) throw new Error("Voucher route unavailable");
  const { snapshot, setup } = await ctx.booking(target.commitmentId, target.buyer, target.setupId);
  const state = selectVoucherDecline(snapshot, setup);
  return {
    state,
    call: state.kind === "send" ? serviceLiveCall(snapshot, state.act, ctx.route, sender) : null,
  };
}
