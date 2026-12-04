import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type Approval,
  type ApprovedCase,
  approvedSignature,
  claimBroadcast,
  GuardRefusal,
  type Observed,
  preflight,
  reconcileBroadcast,
} from "./production-qa-guard";

// Synthetic fixtures only: these addresses belong to no garden or tester.
const GARDEN = "0x00000000000000000000000000000000000000a1";
const GARDENER = "0x00000000000000000000000000000000000000b2";

const approval: Approval = {
  id: "approval-test-1",
  approvedBy: "afo",
  approvedAt: "2026-11-27T12:00:00Z",
  expiresAt: "2026-11-30T12:00:00Z",
  cases: [
    {
      caseId: "PWA-077",
      machine: "jarvis",
      origin: "https://greengoods.app",
      chainId: 42161,
      gardenAddress: GARDEN,
      signerRole: "gardener",
      signerAddress: GARDENER,
      maxBroadcasts: 1,
      maxFeeWei: "200000000000000",
    },
  ],
};

const observed: Observed = {
  caseId: "PWA-077",
  machine: "jarvis",
  origin: "https://greengoods.app",
  chainId: 42161,
  gardenAddress: GARDEN.toUpperCase().replace("0X", "0x"),
  signerAddress: GARDENER,
  feeWei: "30000000000000",
};

const now = new Date("2026-11-28T09:00:00Z");
const HASH = `0x${"ab".repeat(32)}`;

function refusal(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof GuardRefusal) return error.code;
    throw error;
  }
  return "allowed";
}

describe("production QA preflight", () => {
  it("allows exactly the approved case, target, chain, garden and signer", () => {
    expect(preflight(approval, observed, now).caseId).toBe("PWA-077");
  });

  it("matches each identity's independent grant and refuses ambiguous grants", () => {
    const gardener = approval.cases[0];
    const evaluator = {
      ...gardener,
      signerRole: "evaluator" as const,
      signerAddress: "0x00000000000000000000000000000000000000ce",
      maxBroadcasts: 1,
    };
    const pair = { ...approval, cases: [gardener, evaluator] };
    const second = {
      ...observed,
      signerAddress: evaluator.signerAddress,
      signerRole: "evaluator" as const,
    };
    expect(preflight(pair, second, now)).toBe(evaluator);
    expect(preflight(pair, { ...observed, signerRole: "gardener" }, now)).toBe(gardener);
    expect(refusal(() => preflight(pair, { ...second, signerRole: "steward" }, now))).toBe(
      "wrong-signer"
    );
    expect(
      refusal(() => preflight({ ...pair, cases: [...pair.cases, evaluator] }, second, now))
    ).toBe("wrong-signer");
  });

  it("selects the distinct requester or reviewer grant for the joint introduction", () => {
    const requester = { ...approval.cases[0], caseId: "PWA-161" };
    const reviewer = { ...requester, signerRole: "steward" as const, signerAddress: GARDEN };
    const scoped = { ...approval, cases: [reviewer, requester] };
    const visit = { ...observed, caseId: "PWA-161" };
    expect(preflight(scoped, visit, now)).toBe(requester);
    expect(preflight(scoped, { ...visit, signerAddress: GARDEN }, now)).toBe(reviewer);
    expect(() => preflight({ ...scoped, cases: [requester, requester] }, visit, now)).toThrow(
      GuardRefusal
    );
  });

  it("refuses a case the approval does not name", () => {
    expect(refusal(() => preflight(approval, { ...observed, caseId: "PWA-137" }, now))).toBe(
      "not-approved"
    );
  });

  it("refuses after the approval expires", () => {
    expect(refusal(() => preflight(approval, observed, new Date("2026-12-01T00:00:00Z")))).toBe(
      "expired"
    );
  });

  it("refuses the wrong target: another origin or another machine", () => {
    expect(
      refusal(() =>
        preflight(approval, { ...observed, origin: "https://beta.greengoods.app" }, now)
      )
    ).toBe("wrong-target");
    expect(refusal(() => preflight(approval, { ...observed, machine: "cortana" }, now))).toBe(
      "wrong-target"
    );
  });

  it("refuses the wrong chain before anything is signed", () => {
    expect(refusal(() => preflight(approval, { ...observed, chainId: 100 }, now))).toBe(
      "wrong-chain"
    );
  });

  it("refuses another garden and another signer", () => {
    expect(
      refusal(() =>
        preflight(
          approval,
          { ...observed, gardenAddress: "0x00000000000000000000000000000000000000c3" },
          now
        )
      )
    ).toBe("wrong-garden");
    expect(
      refusal(() =>
        preflight(
          approval,
          { ...observed, signerAddress: "0x00000000000000000000000000000000000000d4" },
          now
        )
      )
    ).toBe("wrong-signer");
  });

  it("refuses a broadcast without a fee estimate", () => {
    const { feeWei: _omitted, ...withoutFee } = observed;
    expect(refusal(() => preflight(approval, withoutFee, now))).toBe("no-fee-estimate");
    expect(refusal(() => preflight(approval, { ...observed, feeWei: "about 3 gwei" }, now))).toBe(
      "no-fee-estimate"
    );
    expect(preflight(approval, { ...observed, feeWei: "0" }, now).caseId).toBe("PWA-077");
  });

  it("refuses a fee above the approved maximum", () => {
    expect(
      refusal(() => preflight(approval, { ...observed, feeWei: "200000000000001" }, now))
    ).toBe("over-limit");
  });
});

describe("broadcast claims", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("lets one job claim the approved broadcast and refuses a duplicate job", () => {
    dir = mkdtempSync(join(tmpdir(), "qa-claims-"));
    const approved = preflight(approval, observed, now);
    const claim = claimBroadcast(dir, approval, approved, "j-1");
    expect(claim).toMatch(/claim-1\.json$/);
    expect(refusal(() => claimBroadcast(dir, approval, approved, "j-2"))).toBe("duplicate");
  });

  it.each([
    "ADM-046",
    "ADM-217",
  ])("allows one %s creation per job even when the approval covers two broadcasts", (caseId) => {
    dir = mkdtempSync(join(tmpdir(), "qa-claims-"));
    const approved = { ...approval.cases[0], caseId, maxBroadcasts: 2 };
    const first = claimBroadcast(dir, approval, approved, "assessment-a");
    expect(refusal(() => claimBroadcast(dir, approval, approved, "assessment-a"))).toBe(
      "duplicate"
    );
    reconcileBroadcast(first, { nothingSent: true });
    const retry = claimBroadcast(dir, approval, approved, "assessment-a");
    reconcileBroadcast(retry, { hash: HASH });
    expect(refusal(() => claimBroadcast(dir, approval, approved, "assessment-a"))).toBe(
      "duplicate"
    );
    expect(claimBroadcast(dir, approval, approved, "assessment-b")).toMatch(/claim-3\.json$/);
  });

  it("stops at the approved number of broadcasts once earlier ones are reconciled", () => {
    dir = mkdtempSync(join(tmpdir(), "qa-claims-"));
    const approved = preflight(approval, observed, now);
    const claim = claimBroadcast(dir, approval, approved, "j-1");
    writeFileSync(
      claim,
      JSON.stringify({ jobId: "j-1", approvalId: approval.id, reconciled: { hash: HASH } })
    );
    expect(refusal(() => claimBroadcast(dir, approval, approved, "j-2"))).toBe("over-limit");
  });

  it("lets an attempt that sent nothing be retried within the allowance", () => {
    dir = mkdtempSync(join(tmpdir(), "qa-claims-"));
    const approved = preflight(approval, observed, now);
    const first = claimBroadcast(dir, approval, approved, "j-1");
    writeFileSync(
      first,
      JSON.stringify({ jobId: "j-1", approvalId: approval.id, reconciled: { nothingSent: true } })
    );
    const retry = claimBroadcast(dir, approval, approved, "j-2");
    expect(retry).toMatch(/claim-2\.json$/);
    writeFileSync(
      retry,
      JSON.stringify({ jobId: "j-2", approvalId: approval.id, reconciled: { hash: HASH } })
    );
    expect(refusal(() => claimBroadcast(dir, approval, approved, "j-3"))).toBe("over-limit");
  });

  it("keeps an unreconciled attempt blocking under a renewed approval", () => {
    dir = mkdtempSync(join(tmpdir(), "qa-claims-"));
    claimBroadcast(dir, approval, preflight(approval, observed, now), "j-1");
    const renewed: Approval = { ...approval, id: "approval-test-2" };
    expect(
      refusal(() => claimBroadcast(dir, renewed, preflight(renewed, observed, now), "j-2"))
    ).toBe("duplicate");
  });

  it("counts only this approval's broadcasts against its allowance", () => {
    dir = mkdtempSync(join(tmpdir(), "qa-claims-"));
    const first = claimBroadcast(dir, approval, preflight(approval, observed, now), "j-1");
    writeFileSync(
      first,
      JSON.stringify({ jobId: "j-1", approvalId: approval.id, reconciled: { hash: HASH } })
    );
    const renewed: Approval = { ...approval, id: "approval-test-2" };
    expect(claimBroadcast(dir, renewed, preflight(renewed, observed, now), "j-2")).toMatch(
      /claim-2\.json$/
    );
  });

  it("reconciles a claim once, with a hash or nothing sent", () => {
    dir = mkdtempSync(join(tmpdir(), "qa-claims-"));
    const approved = preflight(approval, observed, now);
    const claim = claimBroadcast(dir, approval, approved, "j-1");
    expect(() => reconcileBroadcast(claim, { hash: "0x1234" })).toThrow(/32-byte/);
    reconcileBroadcast(claim, { hash: HASH });
    expect(() => reconcileBroadcast(claim, { nothingSent: true })).toThrow(/already reconciled/);
    expect(refusal(() => claimBroadcast(dir, approval, approved, "j-2"))).toBe("over-limit");
  });

  it("treats a reconciliation it cannot read as unreconciled", () => {
    dir = mkdtempSync(join(tmpdir(), "qa-claims-"));
    const approved = preflight(approval, observed, now);
    const claim = claimBroadcast(dir, approval, approved, "j-1");
    writeFileSync(
      claim,
      JSON.stringify({ jobId: "j-1", approvalId: approval.id, reconciled: true })
    );
    expect(refusal(() => claimBroadcast(dir, approval, approved, "j-2"))).toBe("duplicate");
  });
});

describe("approved signatures", () => {
  const EAS = "0x00000000000000000000000000000000000000e5";
  const withSignatures: ApprovedCase = {
    ...approval.cases[0],
    signatures: [
      { kind: "typedData", verifyingContract: EAS, primaryType: "Attest" },
      { kind: "siwe", domain: "beta.hub.example.test" },
    ],
  };
  const typed = (
    overrides: Partial<{ chainId: number; verifyingContract: string; primaryType: string }> = {}
  ) => ({
    kind: "typedData" as const,
    chainId: 42161,
    verifyingContract: EAS.toUpperCase().replace("0X", "0x"),
    primaryType: "Attest",
    ...overrides,
  });

  it("allows exactly the named typed data and sign-in host", () => {
    expect(refusal(() => approvedSignature(withSignatures, typed()))).toBe("allowed");
    expect(
      refusal(() =>
        approvedSignature(withSignatures, { kind: "siwe", domain: "Beta.Hub.Example.Test" })
      )
    ).toBe("allowed");
  });

  it("refuses another contract, primary type, chain or host, and any signature a case does not name", () => {
    for (const request of [
      typed({ verifyingContract: GARDEN }),
      typed({ primaryType: "Permit" }),
      typed({ chainId: 1 }),
      { kind: "siwe" as const, domain: "evil.example" },
    ]) {
      expect(refusal(() => approvedSignature(withSignatures, request))).toBe(
        "signature-not-approved"
      );
    }
    expect(refusal(() => approvedSignature(approval.cases[0], typed()))).toBe(
      "signature-not-approved"
    );
  });
});
