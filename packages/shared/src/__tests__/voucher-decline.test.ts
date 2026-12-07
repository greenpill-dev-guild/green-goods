import { describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { serviceLiveCall } from "../modules/commitment-pooling/service-access-live-commands";
import type { ServiceAccessSnapshot } from "../modules/commitment-pooling/service-access-types";
import type { ServiceVoucherSetup } from "../modules/commitment-pooling/service-access-voucher-types";
import { selectVoucherDecline } from "../modules/commitment-pooling/voucher-decline";
import { liveVoucherFixture } from "./fixtures/live-voucher";

const hash = (digit: string) => `0x${digit.repeat(64)}` as Hex;
const STEWARD = "0x00000000000000000000000000000000000057e3" as const;

function booking() {
  const f = liveVoucherFixture();
  const row = {
    setupId: hash("a"),
    authorizationHash: hash("b"),
    authorization: {
      sourceChainId: 42161,
      sourceModule: f.route.source.address,
      claimHash: hash("2"),
      requestNonce: 1n,
      acceptanceDeadline: 1_000n,
    },
    source: {
      decision: "none",
      decisionId: null,
      decisionDispatched: false,
      acceptedEver: null,
      timestamp: 500n,
    },
    fees: { decision: null },
  } as unknown as ServiceVoucherSetup;
  const s = {
    key: { sourceChainId: 42161, buyer: f.wallet.account },
    consent: { state: "pending", claimHash: hash("2"), requestNonce: 1n },
  } as unknown as ServiceAccessSnapshot;
  return { f, row, s };
}

describe("a declined voucher booking's abort (PRD-1599)", () => {
  it("waits while the member's consent is still pending and the deadline hasn't passed", () => {
    const { s, row } = booking();
    expect(selectVoucherDecline(s, row)).toEqual({ kind: "stillPending" });
  });

  it("records the abort once the decline cleared the consent, then sends its decision", () => {
    const { s, row } = booking();
    s.consent = null;
    const abort = selectVoucherDecline(s, row);
    expect(abort).toMatchObject({
      kind: "send",
      step: "abort",
      act: { action: "abortVoucherSetup" },
    });
    row.source.decision = "abort";
    row.source.decisionId = hash("d");
    row.fees.decision = 7n;
    expect(selectVoucherDecline(s, row)).toMatchObject({
      kind: "send",
      step: "dispatch",
      act: { action: "dispatchVoucherSetupCommand", kind: "decision", reviewedNativeFee: 7n },
    });
    row.source.decisionDispatched = true;
    expect(selectVoucherDecline(s, row)).toEqual({ kind: "done" });
  });

  it("aborts after the source deadline even with consent still pending, and never once accepted", () => {
    const { s, row } = booking();
    row.source.timestamp = 1_001n;
    expect(selectVoucherDecline(s, row)).toMatchObject({ kind: "send", step: "abort" });
    row.source.acceptedEver = { receiptHash: hash("e") } as never;
    expect(selectVoucherDecline(s, row)).toEqual({ kind: "done" });
  });

  it("lets the steward send only the abort and its decision for the member, never a deposit", () => {
    const { f, s, row } = booking();
    const bound = {
      sourceChainId: 42161,
      sourceModule: row.authorization.sourceModule,
      setupId: row.setupId,
      expectedAuthorizationHash: row.authorizationHash,
    };
    const abort = serviceLiveCall(s, { ...bound, action: "abortVoucherSetup" }, f.route, STEWARD);
    expect(abort).toMatchObject({ account: STEWARD, functionName: "abortSetup", value: 0n });
    expect(() =>
      serviceLiveCall(s, { ...bound, action: "presentVoucherSetup" }, f.route, STEWARD)
    ).toThrow("Only a booking's start or a declined booking's abort");
  });
});
