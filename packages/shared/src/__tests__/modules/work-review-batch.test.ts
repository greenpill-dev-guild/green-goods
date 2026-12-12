import "fake-indexeddb/auto";
import { readContract } from "@wagmi/core";
import { type Hex, toHex, zeroAddress } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkApprovalsForWork } from "../../modules/data/eas";
import { quoteUserOperation } from "../../modules/transactions/batch-budget";
import {
  type BatchBudget,
  BatchNotSubmittedError,
  type BatchExecution,
} from "../../modules/transactions/batch-types";
import { withGasHeadroom } from "../../modules/transactions/gas-headroom";
import type { ContractCall } from "../../modules/transactions/types";
import {
  prepareReviewBatch,
  type ReviewDecision,
  sendReviewBatch,
} from "../../modules/work/review-batch";
import { moveOnFromReviewHold, readReviewHold } from "../../modules/work/review-hold";
import {
  createReviewChain,
  type ReviewAttestation,
  type ReviewChain,
  reviewBudget,
  signaturesForReviews,
} from "../../modules/work/review-chain";
import {
  type Address,
  type WorkApprovalDraft,
  Confidence,
  VerificationMethod,
} from "../../types/domain";
import { simulateTransaction } from "../../utils/blockchain/simulation";
import { encodeWorkApprovalData } from "../../utils/eas/encoders";
import { parseAndFormatError } from "../../utils/errors/contract-errors";
import { createMockWorkApproval } from "../test-utils/mock-factories";
import {
  createFakeBatchingSender,
  fakePreparedUserOperation,
} from "../test-utils/transaction-fakes";

// What `createReviewChain` reads: the chain through wagmi, and EAS's index.
vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readContract: vi.fn(),
}));
vi.mock("../../config/wallet-config", () => ({ getWagmiConfig: () => ({}) }));
vi.mock("../../utils/blockchain/simulation", () => ({ simulateTransaction: vi.fn() }));
vi.mock("../../modules/data/eas", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getWorkApprovalsForWork: vi.fn(),
}));

// The EAS SDK is stubbed in this project, so this writes what the schema does.
vi.mock("../../utils/eas/encoders", async (importOriginal) => {
  const { encodeAbiParameters, parseAbiParameters } = await import("viem");
  return {
    ...(await importOriginal<object>()),
    encodeWorkApprovalData: (draft: WorkApprovalDraft) =>
      encodeAbiParameters(parseAbiParameters("uint256,bytes32,bool,string,uint8,uint8,string"), [
        BigInt(draft.actionUID),
        draft.workUID as Hex,
        draft.approved,
        draft.feedback ?? "",
        draft.confidence,
        draft.verificationMethod,
        draft.reviewNotesCID ?? "",
      ]),
  };
});

const chainId = 42161;
const hash = `0x${"ab".repeat(32)}` as const;
const CONFIRMED: Partial<BatchExecution> = {
  status: "confirmed",
  receipts: [{ transactionHash: hash, status: "success" }],
};

/** Every test gets its own account and garden: the journal outlives each one. */
const address = (): Address => toHex(crypto.getRandomValues(new Uint8Array(20)));
const uid = (): Hex => toHex(crypto.getRandomValues(new Uint8Array(32)));

function setup(execution: Partial<BatchExecution> = CONFIRMED) {
  const account = address();
  const gardenAddress = address();
  const sender = createFakeBatchingSender(account, execution);
  const decide = (approved = true, feedback = ""): ReviewDecision => ({
    gardenAddress,
    draft: {
      actionUID: 1,
      workUID: uid(),
      approved,
      feedback,
      confidence: approved ? Confidence.HIGH : Confidence.NONE,
      verificationMethod: approved ? VerificationMethod.HUMAN : 0,
      reviewNotesCID: approved ? "bafyreviewnotes" : "",
    },
  });
  const made: ReviewAttestation[] = [];
  const landed = (decision: ReviewDecision, overrides: Partial<ReviewAttestation> = {}) => {
    const attestation = {
      uid: uid(),
      attester: account,
      recipient: gardenAddress,
      data: encodeWorkApprovalData(decision.draft, chainId),
      ...overrides,
    };
    made.push(attestation);
    return attestation;
  };
  const chain = {
    refusal: vi.fn<ReviewChain["refusal"]>(async () => null),
    isDecided: vi.fn<ReviewChain["isDecided"]>(async () => false),
    attestationsIn: vi.fn<ReviewChain["attestationsIn"]>(async () => made),
  };
  const input = {
    batches: sender.batches!,
    chain,
    gardenAddress,
    scope: { account, chainId },
    retryMs: 0,
  };
  const send = (decisions: readonly ReviewDecision[]) =>
    sendReviewBatch({ ...input, rail: "passkey", decisions });
  return { account, gardenAddress, sender, decide, landed, made, chain, input, send };
}

describe("prepareReviewBatch", () => {
  it("carries approvals and rejections in one EAS call, each work its own item", () => {
    const { account, gardenAddress, decide } = setup();
    const decisions = [decide(true, "Lovely"), decide(false, "No photo")];

    const prepared = prepareReviewBatch({
      id: "attempt",
      account,
      chainId,
      gardenAddress,
      rail: "wallet",
      decisions,
    });

    expect(prepared.mode).toBe("single-call");
    expect(prepared.items.map((item) => item.id)).toEqual(
      decisions.map(({ draft }) => draft.workUID.toLowerCase())
    );
    const { functionName, args } = prepared.items[0].call;
    expect(functionName).toBe("multiAttest");
    const [[request]] = args as [[{ data: { data: Hex }[] }]];
    expect(request.data.map(({ data }) => data)).toEqual(
      decisions.map(({ draft }) => encodeWorkApprovalData(draft, chainId))
    );
  });

  it("has no ceilings on a chain nobody has measured", () => {
    expect(reviewBudget("passkey", 42161)).not.toBeNull();
    expect(reviewBudget("passkey", 42220)).toBeNull();
    const { account, gardenAddress, decide } = setup();
    expect(() =>
      prepareReviewBatch({
        id: "attempt",
        account,
        chainId: 42220,
        gardenAddress,
        rail: "passkey",
        decisions: [decide()],
      })
    ).toThrow("batch-budget-required");
  });
});

describe("sendReviewBatch", () => {
  it("takes one signature per five, and names each work's attestation whatever order they land", async () => {
    const { sender, decide, landed, send } = setup();
    const decisions = Array.from({ length: 7 }, () => decide());
    const attestations = decisions.map((decision) => landed(decision)).reverse();

    const outcome = await send(decisions);

    expect(signaturesForReviews(7)).toBe(2);
    expect(sender.sendContractCall).toHaveBeenCalledTimes(2);
    expect(outcome.sent.map((item) => item.attestationUID)).toEqual(
      [...attestations].reverse().map((attestation) => attestation.uid)
    );
    expect(outcome.sent.every((item) => item.transactionHash === hash)).toBe(true);
    expect(outcome.notSent).toEqual([]);
  });

  it.each([
    ["no attestation", () => undefined],
    ["one from another account", (a: Address) => ({ attester: a })],
    ["one for another garden", (a: Address) => ({ recipient: a })],
    ["one with other data", () => ({ data: "0x1234" as Hex })],
  ])("is not done with %s in the receipt, and holds the next send", async (_case, overrides) => {
    const { decide, landed, send } = setup();
    const decision = decide();
    const change = overrides(address());
    if (change) landed(decision, change);

    const outcome = await send([decision]);

    expect(outcome.sent).toEqual([]);
    expect(outcome.unknown).toEqual([decision.draft.workUID]);
    await expect(send([decision])).resolves.toMatchObject({
      notSent: [decision.draft.workUID],
      failure: expect.objectContaining({ message: "batch-items-held" }),
    });
  });

  it("reads a send's transaction once, however many decisions it proves", async () => {
    const { decide, landed, chain, send } = setup();
    const decisions = Array.from({ length: 5 }, () => decide());
    for (const decision of decisions) landed(decision);

    const outcome = await send(decisions);

    expect(outcome.sent).toHaveLength(5);
    expect(chain.attestationsIn).toHaveBeenCalledTimes(1);
  });

  it("reads again when a node answers from behind the attestation's block", async () => {
    const { decide, landed, chain, send } = setup();
    const decision = decide();
    const real = landed(decision);
    chain.attestationsIn.mockResolvedValueOnce([{ ...real, data: "0x" }]);

    const outcome = await send([decision]);

    expect(chain.attestationsIn).toHaveBeenCalledTimes(2);
    expect(outcome.sent.map((item) => item.attestationUID)).toEqual([real.uid]);
    expect(outcome.unknown).toEqual([]);
  });

  it("keeps a proof it already has when a later read answers from behind", async () => {
    const { decide, landed, chain, send } = setup();
    const [first, second] = [decide(), decide()];
    const [one, two] = [landed(first), landed(second)];
    const stale = (attestation: typeof one) => ({ ...attestation, data: "0x" as const });
    chain.attestationsIn
      .mockResolvedValueOnce([one, stale(two)])
      .mockResolvedValueOnce([stale(one), stale(two)])
      .mockResolvedValue([stale(one), two]);

    const outcome = await send([first, second]);

    expect(outcome.unknown).toEqual([]);
    expect(outcome.sent.map((item) => item.attestationUID)).toEqual([one.uid, two.uid]);
  });

  it("tries again when a read of the receipt fails", async () => {
    const { decide, landed, chain, send } = setup();
    const decision = decide();
    landed(decision);
    chain.attestationsIn.mockRejectedValueOnce(new Error("rpc behind"));

    await expect(send([decision])).resolves.toMatchObject({
      sent: [{ workUID: decision.draft.workUID }],
    });
  });

  it("sends back to review a work someone has decided, and signs nothing", async () => {
    const { sender, decide, chain, send } = setup();
    const [decided, fresh] = [decide(), decide()];
    chain.isDecided.mockImplementation(async (workUID) => workUID === decided.draft.workUID);

    const outcome = await send([decided, fresh]);

    expect(outcome.stale).toEqual([decided.draft.workUID]);
    expect(outcome.notSent).toEqual([fresh.draft.workUID]);
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("signs nothing when it can't read who has decided", async () => {
    const { sender, decide, chain, send } = setup();
    const decision = decide();
    chain.isDecided.mockRejectedValue(new Error("index down"));

    const outcome = await send([decision]);

    expect(outcome.notSent).toEqual([decision.draft.workUID]);
    expect(outcome.failure).toEqual(expect.objectContaining({ message: "index down" }));
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("names the one decision the resolver would refuse, and signs nothing", async () => {
    const { sender, decide, chain, send } = setup();
    const [bad, good] = [decide(), decide()];
    const encoded = encodeWorkApprovalData(bad.draft, chainId);
    chain.refusal.mockImplementation(async ({ args }) =>
      JSON.stringify(args, (_key, value) =>
        typeof value === "bigint" ? String(value) : value
      ).includes(encoded)
        ? "ActionExpired"
        : null
    );

    const outcome = await send([bad, good]);

    expect(outcome.refused).toEqual([{ workUID: bad.draft.workUID, reason: "ActionExpired" }]);
    expect(outcome.notSent).toEqual([good.draft.workUID]);
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("sends nothing blind when a group is refused but no decision alone is", async () => {
    const { sender, decide, chain, send } = setup();
    const decisions = [decide(), decide()];
    chain.refusal.mockResolvedValueOnce("OutOfGas");

    const outcome = await send(decisions);

    expect(outcome.notSent).toEqual(decisions.map(({ draft }) => draft.workUID));
    expect(outcome.failure).toEqual(expect.objectContaining({ message: "OutOfGas" }));
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("names a refused decision once when a later group is refused as a whole", async () => {
    const { sender, decide, chain, send } = setup();
    // Five share the first signature, and the last two take a second.
    const decisions = Array.from({ length: 7 }, () => decide());
    const [bad, , , , , sixth, seventh] = decisions.map(({ draft }) =>
      encodeWorkApprovalData(draft, chainId)
    );
    chain.refusal.mockImplementation(async ({ args }) => {
      const call = JSON.stringify(args, (_key, value) =>
        typeof value === "bigint" ? String(value) : value
      );
      if (call.includes(bad)) return "ActionExpired";
      // The last two together run out of gas, though each alone would go.
      return call.includes(sixth) && call.includes(seventh) ? "OutOfGas" : null;
    });

    const outcome = await send(decisions);

    const workUIDs = decisions.map(({ draft }) => draft.workUID);
    expect(outcome.refused).toEqual([{ workUID: workUIDs[0], reason: "ActionExpired" }]);
    expect(outcome.notSent).toEqual(workUIDs.slice(1));
    expect(outcome.failure).toEqual(expect.objectContaining({ message: "OutOfGas" }));
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("keeps a refusal it proved when another decision's own check cannot run", async () => {
    const { sender, decide, chain, send } = setup();
    const [bad, unread, good] = [decide(), decide(), decide()];
    const failure = new Error("Transaction failed with error code: 0xf17325e7");
    chain.refusal.mockImplementation(async ({ args }) => {
      const call = JSON.stringify(args, (_key, value) =>
        typeof value === "bigint" ? String(value) : value
      );
      if (call.includes(encodeWorkApprovalData(bad.draft, chainId))) return "ActionExpired";
      if (call.includes(encodeWorkApprovalData(unread.draft, chainId))) throw failure;
      return null;
    });

    const outcome = await send([bad, unread, good]);

    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(outcome.refused).toEqual([{ workUID: bad.draft.workUID, reason: "ActionExpired" }]);
    expect(outcome.notSent).toEqual([unread.draft.workUID, good.draft.workUID]);
    expect(outcome.failure).toBe(failure);
  });

  it("checks again right before signing, since a role or an action's end can pass", async () => {
    const { sender, decide, chain, send } = setup();
    const decision = decide();
    chain.refusal.mockResolvedValueOnce(null).mockResolvedValueOnce("NotGardenOperator");

    const outcome = await send([decision]);

    expect(outcome.notSent).toEqual([decision.draft.workUID]);
    expect(outcome.failure).toEqual(expect.objectContaining({ message: "NotGardenOperator" }));
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("reads who has decided again before each signature, and sends back what changed", async () => {
    const { sender, decide, landed, chain, send } = setup();
    const decisions = Array.from({ length: 7 }, () => decide());
    decisions.forEach((decision) => landed(decision));
    const late = decisions[5].draft.workUID;
    chain.isDecided.mockImplementation(
      async (workUID) =>
        workUID === late && vi.mocked(sender.sendContractCall).mock.calls.length > 0
    );

    const outcome = await send(decisions);

    expect(sender.sendContractCall).toHaveBeenCalledOnce();
    expect(outcome.sent).toHaveLength(5);
    expect(outcome.stale).toEqual([late]);
    expect(outcome.notSent).toEqual([decisions[6].draft.workUID]);
    expect(outcome.failure).toBeUndefined();
  });

  it("signs nothing more when it can't read who has decided right before a signature", async () => {
    const { sender, decide, landed, chain, send } = setup();
    const decisions = Array.from({ length: 6 }, () => decide());
    decisions.forEach((decision) => landed(decision));
    chain.isDecided.mockImplementation(async () => {
      if (vi.mocked(sender.sendContractCall).mock.calls.length > 0) throw new Error("index down");
      return false;
    });

    const outcome = await send(decisions);

    expect(sender.sendContractCall).toHaveBeenCalledOnce();
    expect(outcome.sent).toHaveLength(5);
    expect(outcome.stale).toEqual([]);
    expect(outcome.notSent).toEqual([decisions[5].draft.workUID]);
    expect(outcome.failure).toEqual(expect.objectContaining({ message: "index down" }));
  });

  it("refuses a decision from another garden before it reads or signs anything", async () => {
    const { sender, decide, chain, send } = setup();
    const foreign = { ...decide(), gardenAddress: address() };

    await expect(send([decide(), foreign])).rejects.toThrow("review-garden-mismatch");

    expect(chain.isDecided).not.toHaveBeenCalled();
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("keeps an earlier group sent when a later one is declined", async () => {
    const { sender, decide, landed, send } = setup();
    const decisions = Array.from({ length: 6 }, () => decide());
    decisions.forEach((decision) => landed(decision));
    vi.mocked(sender.sendContractCall)
      .mockImplementationOnce(vi.mocked(sender.sendContractCall).getMockImplementation()!)
      .mockRejectedValueOnce(new BatchNotSubmittedError(new Error("User rejected the request")));

    const outcome = await send(decisions);

    expect(outcome.sent).toHaveLength(5);
    expect(outcome.notSent).toEqual([decisions[5].draft.workUID]);
    expect(outcome.unknown).toEqual([]);
  });

  describe("on an Arbitrum passkey", () => {
    /**
     * The bundler's call gas for one and five decisions, measured on a fork of Arbitrum One on
     * 10 November 2026 with 55-character work descriptions. Open-source Alto quotes the least gas
     * the call runs on; Pimlico's hosted bundler quoted 1.131 times the gas used on 2 November.
     * On 18 November, the node's estimate for five works with no description, as on 2 November.
     */
    const OPEN_SOURCE_ALTO = { 5: 9_970_414n };
    const HOSTED = { 1: 2_367_214n, 5: 10_946_022n };
    const NO_DESCRIPTION = { 5: 9_306_052n };

    /** The passkey sender's preflight, against a bundler that quotes `callGas`. */
    const bundlerQuoting =
      (callGas: Partial<Record<number, bigint>>) =>
      async (calls: readonly ContractCall[], budget: BatchBudget) => {
        const [{ functionName, args, account }] = calls;
        const reviews =
          functionName === "attest" ? 1 : (args as [[{ data: unknown[] }]])[0][0].data.length;
        return quoteUserOperation(
          {
            ...fakePreparedUserOperation(account!),
            // What a Green Goods passkey UserOperation adds to its call.
            verificationGasLimit: 605_410n,
            preVerificationGas: 79_162n,
            paymasterVerificationGasLimit: 46_456n,
            paymasterPostOpGasLimit: 1n,
            callGasLimit: withGasHeadroom(callGas[reviews]!, calls),
          },
          budget
        );
      };

    it("turns away five reviews quoted past 16M before any prompt, then takes a signature each", async () => {
      const { sender, decide, landed, input, send } = setup();
      const decisions = Array.from({ length: 5 }, () => decide());
      decisions.forEach((decision) => landed(decision));
      // 17.15M together: past 16M, though under the 20M this ceiling allowed before.
      sender.preflightBatch = bundlerQuoting(HOSTED);

      const together = await send(decisions);

      expect(together.notBatchable).toEqual(decisions.map(({ draft }) => draft.workUID));
      expect(sender.sendContractCall).not.toHaveBeenCalled();

      const apart = await sendReviewBatch({
        ...input,
        rail: "passkey",
        decisions,
        perSignature: 1,
      });

      expect(sender.sendContractCall).toHaveBeenCalledTimes(5);
      expect(apart.sent).toHaveLength(5);
    });

    it("turns away five reviews that add up under 16M but that the bundler counts past it on send", async () => {
      const { sender, decide, landed, send } = setup();
      const decisions = Array.from({ length: 5 }, () => decide());
      decisions.forEach((decision) => landed(decision));
      // 15.69M added up, about 16.7M on the gas Alto counts when the operation is sent.
      sender.preflightBatch = bundlerQuoting(OPEN_SOURCE_ALTO);

      const outcome = await send(decisions);

      expect(outcome.notBatchable).toEqual(decisions.map(({ draft }) => draft.workUID));
      expect(sender.sendContractCall).not.toHaveBeenCalled();
    });

    it("keeps five reviews under one signature when the bundler takes them on send", async () => {
      const { sender, decide, landed, send } = setup();
      const decisions = Array.from({ length: 5 }, () => decide());
      decisions.forEach((decision) => landed(decision));
      // 14.69M added up, about 15.6M on the gas Alto counts when the operation is sent.
      sender.preflightBatch = bundlerQuoting(NO_DESCRIPTION);

      const outcome = await send(decisions);

      expect(sender.sendContractCall).toHaveBeenCalledOnce();
      expect(outcome.sent).toHaveLength(5);
    });

    it("leaves five reviews free to go one at a time when the signature takes them past 16M", async () => {
      const { sender, decide, landed, input, send } = setup();
      const decisions = Array.from({ length: 5 }, () => decide());
      decisions.forEach((decision) => landed(decision));
      sender.preflightBatch = bundlerQuoting(NO_DESCRIPTION);
      // What the passkey sender throws when the real signature, not the stub, goes past the limit.
      vi.mocked(sender.sendContractCall).mockRejectedValueOnce(
        new BatchNotSubmittedError(new Error("batch-budget-exceeded"))
      );

      const outcome = await send(decisions);

      expect(outcome.notBatchable).toEqual(decisions.map(({ draft }) => draft.workUID));
      expect(outcome.unknown).toEqual([]);
      await expect(readReviewHold(input)).resolves.toMatchObject({ hold: null });
    });
  });
});

describe("reading who has decided", () => {
  // Either side of 13 August 2026, when the Arbitrum resolver began counting decisions.
  const MADE_BEFORE_COUNTING = BigInt(Date.parse("2026-07-28T00:00:00Z") / 1000);
  const MADE_SINCE_COUNTING = BigInt(Date.parse("2026-11-01T00:00:00Z") / 1000);

  /** The resolver's counts and module, and when each work was made. Any other read fails. */
  function chainHolds({
    counted = [] as string[],
    made = MADE_SINCE_COUNTING,
    module = address(),
  } = {}) {
    vi.mocked(readContract).mockImplementation((async (
      _config: unknown,
      { functionName, args = [] }: { functionName: string; args?: readonly unknown[] }
    ) => {
      if (functionName === "latestDecisionSequence")
        return counted.includes(String(args[0])) ? 1n : 0n;
      if (functionName === "commitmentModule") return module;
      if (functionName === "getAttestation") return { time: made };
      throw new Error(`unexpected read: ${functionName}`);
    }) as unknown as typeof readContract);
  }

  beforeEach(() => {
    vi.mocked(readContract).mockReset();
    vi.mocked(getWorkApprovalsForWork).mockReset().mockResolvedValue([]);
    vi.mocked(simulateTransaction).mockReset();
  });

  it("keeps a whole-group refusal recognizable through simulation, batching and display", async () => {
    const { sender, decide, input } = setup();
    const decisions = [decide(), decide()];
    chainHolds();
    vi.mocked(simulateTransaction)
      .mockResolvedValueOnce({
        success: false,
        error: {
          name: "ActionExpired",
          message: "This action has ended.",
          raw: "ActionExpired",
          reverted: true,
        },
      })
      .mockResolvedValue({ success: true });

    const outcome = await sendReviewBatch({
      ...input,
      chain: createReviewChain(chainId),
      rail: "passkey",
      decisions,
    });

    expect(outcome.notSent).toEqual(decisions.map(({ draft }) => draft.workUID));
    expect(sender.sendContractCall).not.toHaveBeenCalled();
    const { parsed } = parseAndFormatError(outcome.failure);
    expect(parsed.isKnown).toBe(true);
    expect(parsed.name).toBe("ActionExpired");
  });

  it("refuses and signs nothing when a simulation fails without a revert", async () => {
    const { sender, decide, input } = setup();
    const decisions = [decide(), decide()];
    chainHolds();
    // What an RPC's 503 parses to: the code is multiAttest's own selector, read from the request.
    vi.mocked(simulateTransaction).mockResolvedValue({
      success: false,
      error: {
        name: "UnknownError",
        message: "Transaction failed with error code: 0x44adc90e",
        raw: "0x44adc90e",
        reverted: false,
      },
    });

    const outcome = await sendReviewBatch({
      ...input,
      chain: createReviewChain(chainId),
      rail: "passkey",
      decisions,
    });

    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(outcome.refused).toEqual([]);
    expect(outcome.notSent).toEqual(decisions.map(({ draft }) => draft.workUID));
    expect(outcome.failure).toEqual(
      expect.objectContaining({ message: "Transaction failed with error code: 0x44adc90e" })
    );
  });

  it("stops a send at a decision the resolver counted, without asking EAS", async () => {
    const { sender, decide, input } = setup();
    const [decided, fresh] = [decide(), decide()];
    chainHolds({ counted: [decided.draft.workUID] });

    const outcome = await sendReviewBatch({
      ...input,
      chain: createReviewChain(chainId),
      rail: "passkey",
      decisions: [decided, fresh],
    });

    expect(outcome.stale).toEqual([decided.draft.workUID]);
    expect(outcome.notSent).toEqual([fresh.draft.workUID]);
    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(getWorkApprovalsForWork).not.toHaveBeenCalled();
  });

  it.each([
    ["counted by the resolver", { counted: true }, true, false],
    ["made since counting began, with nothing counted", {}, false, false],
    ["made before counting began", { made: MADE_BEFORE_COUNTING }, true, true],
    ["read while the resolver counts nothing", { module: zeroAddress }, true, true],
  ])("answers for a work %s", async (_case, holds, decided, askedEAS) => {
    const workUID = uid();
    const { counted, ...rest } = holds as { counted?: boolean; made?: bigint; module?: Address };
    chainHolds({ ...rest, counted: counted ? [workUID] : [] });
    // EAS's index holds a decision for every work here, so only asking it can find one uncounted.
    vi.mocked(getWorkApprovalsForWork).mockResolvedValue([createMockWorkApproval({ workUID })]);

    await expect(createReviewChain(chainId).isDecided(workUID)).resolves.toBe(decided);

    expect(vi.mocked(getWorkApprovalsForWork).mock.calls.length > 0).toBe(askedEAS);
  });

  it("asks only EAS on a chain whose resolver count has no known start", async () => {
    const workUID = uid();
    vi.mocked(getWorkApprovalsForWork).mockResolvedValue([createMockWorkApproval({ workUID })]);

    await expect(createReviewChain(11155111).isDecided(workUID)).resolves.toBe(true);

    expect(readContract).not.toHaveBeenCalled();
    expect(getWorkApprovalsForWork).toHaveBeenCalledWith(workUID, 11155111);
  });

  it("won't call a work undecided when the chain can't be read", async () => {
    vi.mocked(readContract).mockRejectedValue(new Error("rpc down"));

    await expect(createReviewChain(chainId).isDecided(uid())).rejects.toThrow("rpc down");

    // EAS can miss a decision made minutes ago, so it doesn't stand in for the chain.
    expect(getWorkApprovalsForWork).not.toHaveBeenCalled();
  });
});

describe("holding reviews whose outcome is unknown", () => {
  const onChainAfterReload = async (setupResult: ReturnType<typeof setup>) => {
    const decision = setupResult.decide();
    await setupResult.send([decision]);
    return decision;
  };

  it("survives a reload, and shows what the index says for each work", async () => {
    const context = setup({});
    const decision = await onChainAfterReload(context);
    context.chain.isDecided.mockResolvedValue(true);

    const { hold, saved } = await readReviewHold(context.input);

    expect(saved).toEqual([]);
    expect(hold).toEqual({
      operationIds: [expect.any(String)],
      workUIDs: [decision.draft.workUID.toLowerCase()],
      onChain: [{ workUID: decision.draft.workUID.toLowerCase(), decided: true }],
    });
  });

  it("ends when a read proves it landed, names its attestation, and reports it once", async () => {
    const context = setup({});
    const decision = await onChainAfterReload(context);
    const { uid: attestationUID } = context.landed(decision);
    context.sender.reconcileBatch = vi.fn(async () => CONFIRMED as BatchExecution);

    await expect(readReviewHold(context.input)).resolves.toEqual({
      hold: null,
      saved: [
        {
          workUID: decision.draft.workUID.toLowerCase(),
          // Read back from the call the journal kept, so a reload still shows what was decided.
          approved: decision.draft.approved,
          attestationUID,
          transactionHash: hash,
        },
      ],
      notLanded: [],
    });
    await expect(readReviewHold(context.input)).resolves.toEqual({
      hold: null,
      saved: [],
      notLanded: [],
    });
  });

  it("keeps the hash when another tab ended it, so the decision stays on screen", async () => {
    const context = setup({});
    const decision = await onChainAfterReload(context);
    const { hold } = await readReviewHold(context.input);
    context.landed(decision);
    context.sender.reconcileBatch = vi.fn(async () => CONFIRMED as BatchExecution);
    await readReviewHold(context.input);

    const { saved } = await readReviewHold(context.input, hold);

    expect(saved).toEqual([
      expect.objectContaining({
        workUID: decision.draft.workUID.toLowerCase(),
        transactionHash: hash,
      }),
    ]);
  });

  it("names the works a settled send didn't prove, so nothing keeps showing them decided", async () => {
    const context = setup({});
    const decision = await onChainAfterReload(context);
    context.sender.reconcileBatch = vi.fn(
      async () =>
        ({
          status: "reverted",
          receipts: [{ transactionHash: hash, status: "reverted" }],
          sponsored: true,
        }) satisfies BatchExecution
    );

    await expect(readReviewHold(context.input)).resolves.toEqual({
      hold: null,
      saved: [],
      notLanded: [decision.draft.workUID.toLowerCase()],
    });
  });

  it("frees the work when the person moves on from what they saw", async () => {
    const context = setup({});
    const decision = await onChainAfterReload(context);
    const { hold } = await readReviewHold(context.input);

    await expect(moveOnFromReviewHold(context.input, hold!)).resolves.toEqual({
      hold: null,
      saved: [],
      notLanded: [decision.draft.workUID.toLowerCase()],
    });

    await expect(context.send([decision])).resolves.toMatchObject({
      unknown: [decision.draft.workUID],
    });
  });

  it("will not move on from a work the person could not see", async () => {
    const context = setup({});
    await onChainAfterReload(context);
    context.chain.isDecided.mockRejectedValueOnce(new Error("index down"));
    const { hold: unread } = await readReviewHold(context.input);
    expect(unread?.onChain).toEqual([]);
    const release = vi.spyOn(context.input.batches, "release");

    const { hold } = await moveOnFromReviewHold(context.input, unread!);

    expect(release).not.toHaveBeenCalled();
    expect(hold?.onChain).toHaveLength(1);
  });

  it("shows only that garden's held sends", async () => {
    const context = setup({});
    await onChainAfterReload(context);

    await expect(readReviewHold({ ...context.input, gardenAddress: address() })).resolves.toEqual({
      hold: null,
      saved: [],
      notLanded: [],
    });
    await expect(readReviewHold(context.input)).resolves.toMatchObject({
      hold: { workUIDs: [expect.any(String)] },
    });
  });
});
