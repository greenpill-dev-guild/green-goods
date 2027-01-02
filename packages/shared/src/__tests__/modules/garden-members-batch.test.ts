import "fake-indexeddb/auto";
import { toHex } from "viem";
import { describe, expect, it, vi } from "vitest";
import {
  addGardenMembersBatch,
  createGardenMembersChain,
  type GardenMemberRow,
  type GardenMembersChain,
  gardenMembersBudget,
  moveOnFromAddMembersHold,
  prepareAddMembersBatch,
  readAddMembersHold,
  signaturesForMembers,
} from "../../modules/garden/members-batch";
import {
  type BatchExecution,
  BatchNotSubmittedError,
} from "../../modules/transactions/batch-types";
import { assertBatchQuote } from "../../modules/transactions/batch-budget";
import { withGasHeadroom } from "../../modules/transactions/gas-headroom";
import type { Address } from "../../types/domain";
import { simulateTransaction } from "../../utils/blockchain/simulation";
import { createFakeBatchingSender } from "../test-utils/transaction-fakes";

vi.mock("../../utils/blockchain/simulation", () => ({ simulateTransaction: vi.fn() }));

const chainId = 42161;
const hash = `0x${"ab".repeat(32)}` as const;
const MODULE: Address = "0x5b943088ecdDBF8E4ae387348A88A654aC5F7266";
const CONFIRMED: Partial<BatchExecution> = {
  status: "confirmed",
  receipts: [{ transactionHash: hash, status: "success" }],
};

/** Every test gets its own account and garden: the journal outlives each one. */
function address(): Address {
  return toHex(crypto.getRandomValues(new Uint8Array(20)));
}

const row = (role: GardenMemberRow["role"] = "gardener"): GardenMemberRow => ({
  address: address(),
  role,
});

/** A chain where `wearing` holds who wears what; a call is refused when `refuse` says why. */
function chainWith(refuse: (args: readonly unknown[], fn: string) => string | null = () => null) {
  const wearing = new Set<string>();
  const key = (member: GardenMemberRow) => `${member.address.toLowerCase()}:${member.role}`;
  const chain = {
    hatsModule: vi.fn(async () => MODULE as Address | undefined),
    wearsRole: vi.fn(async (member: GardenMemberRow) => wearing.has(key(member))),
    refusal: vi.fn(async (call: Parameters<GardenMembersChain["refusal"]>[0]) =>
      refuse(call.args, call.functionName)
    ),
  } satisfies GardenMembersChain;
  return {
    chain,
    wear: (...members: GardenMemberRow[]) => {
      for (const member of members) wearing.add(key(member));
    },
  };
}

function setup(
  execution: Partial<BatchExecution> = {},
  refuse?: (args: readonly unknown[], fn: string) => string | null
) {
  const account = address();
  const gardenAddress = address();
  const sender = createFakeBatchingSender(account, execution);
  const batches = sender.batches!;
  const { chain, wear } = chainWith(refuse);
  const input = { batches, chain, gardenAddress, scope: { account, chainId }, retryMs: 0 };
  return { input, sender, batches, chain, wear };
}

const add = (input: ReturnType<typeof setup>["input"], rows: GardenMemberRow[]) =>
  addGardenMembersBatch({ ...input, rail: "passkey", rows });

describe("prepareAddMembersBatch", () => {
  it("sends every row in one call that every item shares", () => {
    const gardenAddress = address();
    const steward = row("steward");
    // An explicit Steward row still calls the observer even if an Owner grant minted its hat.
    const rows = [row("gardener"), { ...steward, role: "owner" as const }, steward];

    const prepared = prepareAddMembersBatch({
      id: "attempt-1",
      account: address(),
      chainId,
      gardenAddress,
      moduleAddress: MODULE,
      rail: "wallet",
      rows,
    });

    expect(prepared.mode).toBe("single-call");
    expect(prepared.domain).toBe(`add-members:${gardenAddress.toLowerCase()}`);
    expect(prepared.items.map((item) => item.id)).toEqual(
      rows.map(({ address: member, role }) => `${member.toLowerCase()}:${role}`)
    );
    const [first, second] = prepared.items;
    expect(first.call.functionName).toBe("grantRoles");
    expect(first.call.gasHeadroomPercent).toBe(10);
    expect(first.call.abi).toHaveLength(1);
    expect(first.call.address).toBe(MODULE);
    expect(first.call.args).toEqual([gardenAddress, rows.map((r) => r.address), [0, 3, 2]]);
    expect(prepared.items.map(({ call }) => call.gasBuffer)).toEqual([
      2_000_000n,
      2_000_000n,
      2_000_000n,
    ]);
    expect(second.call.data).toBe(first.call.data);
    expect(prepared.budget?.sponsorship).toBe("wallet");
    expect(prepared.budget?.maxGas).toBe("7000000");
  });

  it("has no ceilings on a chain nobody has measured", () => {
    expect(gardenMembersBudget("passkey", chainId)?.sponsorship).toBe("required");
    expect(gardenMembersBudget("passkey", 42220)).toBeNull();
  });
});

describe("addGardenMembersBatch", () => {
  it("adds every row under one signature, and proves each by its hat", async () => {
    const { input, sender, chain, wear } = setup(CONFIRMED);
    const rows = [row(), row("evaluator")];
    chain.refusal.mockImplementation(async () => {
      wear(...rows);
      return null;
    });

    const outcome = await add(input, rows);

    expect(sender.sendContractCall).toHaveBeenCalledTimes(1);
    expect(outcome.added.map(({ address: member }) => member)).toEqual(rows.map((r) => r.address));
    expect(outcome.added[0].transactionHash).toBe(hash);
    expect(outcome.notSent).toEqual([]);
    await expect(readAddMembersHold(input)).resolves.toEqual({ hold: null, saved: [] });
  });

  it("takes eleven people in two signatures, and ten at most in each", async () => {
    const { input, sender, chain, wear } = setup(CONFIRMED);
    const rows = Array.from({ length: 11 }, () => row());
    chain.refusal.mockImplementation(async () => {
      wear(...rows);
      return null;
    });

    const onLanded = vi.fn();
    const outcome = await addGardenMembersBatch({ ...input, rail: "passkey", rows, onLanded });

    expect(sender.sendContractCall).toHaveBeenCalledTimes(2);
    expect(onLanded.mock.calls.map(([landed]) => landed.length)).toEqual([10, 1]);
    const sent = vi.mocked(sender.sendContractCall).mock.calls.map(([call]) => call.args[1]);
    expect((sent[0] as Address[]).length).toBe(10);
    expect((sent[1] as Address[]).length).toBe(1);
    expect(outcome.added).toHaveLength(11);
  });

  it.each([
    "wallet",
    "passkey",
  ] as const)("fits ten callback grants into the displayed count at the %s gas cap", async (rail) => {
    const { input, sender, chain, wear } = setup(CONFIRMED);
    const rows = Array.from({ length: 10 }, () => row("steward"));
    const quote = vi.fn<NonNullable<typeof sender.preflightBatch>>(async (calls, budget) => {
      const call = calls[0];
      const estimate = BigInt((call.args[1] as Address[]).length) * 1_263_000n;
      const gas = withGasHeadroom(estimate, calls) + (rail === "passkey" ? 730_000n : 0n);
      const result = {
        gas: gas.toString(),
        maxFeePerGas: "2000000",
        maxFee: (gas * 2_000_000n).toString(),
        sponsored: rail === "passkey",
        authority: rail === "passkey" ? ("user-operation" as const) : ("wallet" as const),
      };
      assertBatchQuote(budget, result);
      return result;
    });
    sender.preflightBatch = quote;
    if (rail === "wallet") {
      vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
        await options?.onBeforeBroadcast?.();
        await options?.onBroadcastReference?.({ kind: "transaction", hash });
        return { hash, sponsored: false };
      });
    }
    chain.refusal.mockImplementation(async () => {
      wear(...rows);
      return null;
    });

    const outcome = await addGardenMembersBatch({ ...input, rail, rows });

    expect(signaturesForMembers(rows.map(({ role }) => role))).toBe(4);
    expect(outcome.added.map(({ address }) => address)).toEqual(rows.map(({ address }) => address));
    expect(outcome.notBatchable).toEqual([]);
    const sends = vi.mocked(sender.sendContractCall).mock.calls.map(([call]) => call);
    expect(sends.map(({ gasBuffer }) => gasBuffer)).toEqual([
      3_000_000n,
      3_000_000n,
      3_000_000n,
      1_000_000n,
    ]);
    expect(quote.mock.calls.map(([calls]) => calls[0])).toEqual(sends);
    expect(
      quote.mock.calls.every(
        ([, budget]) => budget.maxGas === (rail === "wallet" ? "7000000" : "8000000")
      )
    ).toBe(true);
    expect(
      (await input.batches.list(input.scope)).map(
        (record) => record.prepared.items[0].call.gasBuffer
      )
    ).toEqual(expect.arrayContaining([3_000_000n, 3_000_000n, 3_000_000n, 1_000_000n]));
  });

  it("collapses a repeated row, and asks nobody to sign for a role already held", async () => {
    const { input, sender, wear } = setup(CONFIRMED);
    const holder = row();
    wear(holder);

    const outcome = await add(input, [holder, { ...holder }]);

    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(outcome.alreadyHeld).toEqual([holder]);
    expect(outcome.added).toEqual([]);
  });

  it("names the rows the chain refuses, and sends nothing until the list changes", async () => {
    const bad = row();
    const good = row();
    const { input, sender } = setup(CONFIRMED, (args, fn) => {
      if (fn === "grantRoles") return "The whole call reverts";
      return args[1] === bad.address ? "All hats worn" : null;
    });

    const outcome = await add(input, [good, bad]);

    expect(outcome.refused).toEqual([{ ...bad, reason: "All hats worn" }]);
    expect(outcome.notSent).toEqual([good]);
    expect(sender.sendContractCall).not.toHaveBeenCalled();
    await expect(readAddMembersHold(input)).resolves.toEqual({ hold: null, saved: [] });
  });

  it("sends nothing blind when the call is refused but no single row is", async () => {
    const rows = [row(), row()];
    const { input, sender } = setup(CONFIRMED, (_args, fn) =>
      fn === "grantRoles" ? "The whole call reverts" : null
    );

    const outcome = await add(input, rows);

    expect(outcome.refused).toEqual([]);
    expect(outcome.notSent).toEqual(rows);
    expect(outcome.failure).toEqual(new Error("The whole call reverts"));
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("names a refused row once when a later signature's call is refused as a whole", async () => {
    const bad = row();
    // Ten people share the first signature, and the eleventh takes a second.
    const rows = [bad, ...Array.from({ length: 10 }, () => row())];
    const { input, sender } = setup(CONFIRMED, (args, fn) => {
      if (fn === "grantRoles") return "The whole call reverts";
      return args[1] === bad.address ? "All hats worn" : null;
    });

    const outcome = await add(input, rows);

    expect(outcome.refused).toEqual([{ ...bad, reason: "All hats worn" }]);
    expect(outcome.notSent).toEqual(rows.slice(1));
    expect(outcome.failure).toEqual(new Error("The whole call reverts"));
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("keeps earlier signatures when a later one is declined", async () => {
    const { input, sender, chain, wear } = setup(CONFIRMED);
    const rows = Array.from({ length: 11 }, () => row());
    chain.refusal.mockImplementation(async () => {
      wear(...rows);
      return null;
    });
    const send = vi.mocked(sender.sendContractCall);
    send.mockImplementationOnce(async (_call, options) => {
      await options?.onBeforeBroadcast?.({ kind: "user-operation", hash });
      await options?.onBroadcastReference?.({ kind: "user-operation", hash });
      return { hash, sponsored: true, broadcastReference: { kind: "user-operation", hash } };
    });
    send.mockImplementationOnce(async () => {
      throw new BatchNotSubmittedError(new Error("User rejected the request"));
    });

    const outcome = await add(input, rows);

    expect(outcome.added.map(({ address: member }) => member)).toEqual(
      rows.slice(0, 10).map((r) => r.address)
    );
    expect(outcome.notSent).toEqual(rows.slice(10));
    expect(outcome.failure).toBeUndefined();
  });

  it("reports a group past its ceilings as untried, even when the last check finds it", async () => {
    const { input, sender } = setup(CONFIRMED);
    const rows = [row(), row()];
    vi.mocked(sender.sendContractCall).mockImplementationOnce(async () => {
      throw new BatchNotSubmittedError(new Error("batch-budget-exceeded"));
    });

    const outcome = await add(input, rows);

    expect(outcome.notBatchable).toEqual(rows);
    expect(outcome.notSent).toEqual([]);
  });

  it("sends nothing when it can't read who already holds a role", async () => {
    const { input, sender, chain } = setup(CONFIRMED);
    const rows = [row(), row()];
    const failure = new Error("rpc down");
    chain.wearsRole.mockRejectedValueOnce(failure);

    const outcome = await add(input, rows);

    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(outcome.notSent).toEqual(rows);
    expect(outcome.failure).toBe(failure);
  });

  it("refuses and signs nothing when a check cannot run, and keeps what it read", async () => {
    const { input, sender, chain, wear } = setup(CONFIRMED);
    const [holder, ...rows] = [row(), row(), row()];
    wear(holder);
    const failure = new Error("Transaction failed with error code: 0x91e7d380");
    chain.refusal.mockRejectedValue(failure);

    const outcome = await add(input, [holder, ...rows]);

    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(outcome.alreadyHeld).toEqual([holder]);
    expect(outcome.refused).toEqual([]);
    expect(outcome.notSent).toEqual(rows);
    expect(outcome.failure).toBe(failure);
  });

  it("keeps a refusal it proved when another row's own check cannot run", async () => {
    const [bad, unread, good] = [row(), row(), row()];
    const failure = new Error("Transaction failed with error code: 0x3868e7e5");
    const { input, sender } = setup(CONFIRMED, (args, fn) => {
      if (fn === "grantRoles") return "The whole call reverts";
      if (args[1] === unread.address) throw failure;
      return args[1] === bad.address ? "All hats worn" : null;
    });

    const outcome = await add(input, [bad, unread, good]);

    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(outcome.refused).toEqual([{ ...bad, reason: "All hats worn" }]);
    expect(outcome.notSent).toEqual([unread, good]);
    expect(outcome.failure).toBe(failure);
  });

  it("stops before signing when the sender has lost the role, with the reason", async () => {
    const rows = [row(), row()];
    let reads = 0;
    const { input, sender } = setup(CONFIRMED, () => {
      reads += 1;
      // The first check passes; the recheck just before signing does not.
      return reads > 1 ? "Not a garden admin" : null;
    });

    const outcome = await add(input, rows);

    expect(outcome.notSent).toEqual(rows);
    expect(outcome.failure).toEqual(new Error("Not a garden admin"));
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  // PRD-1619: the contract would take every one of these grants, so `refusal` answers null.
  describe("to an owner of the garden", () => {
    const withRows = () => {
      const fixture = setup(CONFIRMED);
      const signer = fixture.input.scope.account;
      const [person, other] = [row("steward"), row()];
      fixture.wear({ ...person, role: "owner" });
      const lands = () =>
        fixture.chain.refusal.mockImplementation(async () => {
          fixture.wear(person, other);
          return null;
        });
      return { ...fixture, signer, person, other, lands };
    };

    it("names the owner's row to a steward, on the team or not, and signs nothing", async () => {
      const { input, sender, chain, wear, signer, person, other } = withRows();
      wear({ address: signer, role: "steward" });

      const outcome = await add(input, [other, person]);

      expect(outcome.refused).toEqual([{ ...person, reason: "owner-only" }]);
      expect(outcome.notSent).toEqual([other]);
      expect(chain.refusal).not.toHaveBeenCalled();
      expect(sender.sendContractCall).not.toHaveBeenCalled();
      // Without the owner's row the rest still goes.
      chain.refusal.mockImplementation(async () => {
        wear(other);
        return null;
      });
      expect((await add(input, [other])).added).toHaveLength(1);
    });

    it("sends for an owner, and for the team once the chain says they are no steward here", async () => {
      const asOwner = withRows();
      asOwner.wear({ address: asOwner.signer, role: "owner" });
      asOwner.lands();
      expect((await add(asOwner.input, [asOwner.other, asOwner.person])).added).toHaveLength(2);

      const asTeam = withRows();
      asTeam.lands();
      expect((await add(asTeam.input, [asTeam.person])).added).toHaveLength(1);
      expect(asTeam.chain.wearsRole).toHaveBeenCalledWith({
        address: asTeam.signer,
        role: "steward",
      });
    });

    it.each([
      ["who owns the garden", "owner"],
      ["whether the signer is a steward here", "steward"],
    ] as const)("signs nothing when it can't read %s", async (_case, role) => {
      const { input, sender, chain, person, other, signer } = withRows();
      const failure = new Error("RPC unavailable");
      const answer = chain.wearsRole.getMockImplementation()!;
      chain.wearsRole.mockImplementation(async (member) => {
        const unread =
          role === "owner" ? member.address === person.address : member.address === signer;
        if (unread && member.role === role) throw failure;
        return answer(member);
      });

      const outcome = await add(input, [other, person]);

      expect(outcome.refused).toEqual([]);
      expect(outcome.notSent).toEqual([other, person]);
      expect(outcome.failure).toBe(failure);
      expect(sender.sendContractCall).not.toHaveBeenCalled();
    });

    it("reads again just before signing, so someone made an owner since is left alone", async () => {
      const { input, sender, chain, wear } = setup(CONFIRMED);
      wear({ address: input.scope.account, role: "steward" });
      const person = row();
      chain.refusal.mockImplementationOnce(async () => {
        wear({ ...person, role: "owner" });
        return null;
      });

      const outcome = await add(input, [person]);

      expect(outcome.notSent).toEqual([person]);
      expect(outcome.failure).toEqual(new Error("owner-only"));
      expect(sender.sendContractCall).not.toHaveBeenCalled();
    });
  });
});

describe("createGardenMembersChain", () => {
  it("names a refusal only when the simulation reverted", async () => {
    const gardenAddress = address();
    const chain = createGardenMembersChain(gardenAddress, chainId);
    const call = { address: MODULE, functionName: "grantRoles", args: [gardenAddress, [], []] };
    vi.mocked(simulateTransaction)
      .mockResolvedValueOnce({
        success: false,
        error: {
          name: "NotGardenAdmin",
          message: "Not a garden admin",
          raw: "NotGardenAdmin",
          reverted: true,
        },
      })
      // What an RPC's 503 parses to: the code is grantRoles' own selector, read from the request.
      .mockResolvedValueOnce({
        success: false,
        error: {
          name: "UnknownError",
          message: "Transaction failed with error code: 0x91e7d380",
          raw: "0x91e7d380",
          reverted: false,
        },
      });

    await expect(chain.refusal(call, address())).resolves.toBe("Not a garden admin");
    // A simulation that failed without a revert refuses nothing: the check fails instead.
    await expect(chain.refusal(call, address())).rejects.toThrow(
      "Transaction failed with error code: 0x91e7d380"
    );
  });
});

describe("holding an add whose outcome is unknown", () => {
  it("holds its rows, leaves the rest for later, and shows what the chain says", async () => {
    const { input, wear } = setup();
    const rows = [row(), row("steward")];

    const outcome = await add(input, rows);
    expect(outcome.unknown).toEqual(rows.map(lowercased));
    wear(rows[0]);

    await expect(readAddMembersHold(input)).resolves.toEqual({
      hold: {
        operationIds: [expect.any(String)],
        rows: rows.map(lowercased),
        onChain: [
          { ...lowercased(rows[0]), wearsRole: true },
          { ...lowercased(rows[1]), wearsRole: false },
        ],
      },
      saved: [],
    });
  });

  it("keeps its rows held while the wallet reconnects", async () => {
    const { input, sender } = setup();
    const rows = [row()];
    await add(input, rows);
    // A wallet that has not reconnected yet fails the signer check.
    Object.assign(sender, {
      assertOwnership: vi.fn(async () => {
        throw new Error("Connector not connected.");
      }),
    });

    await expect(readAddMembersHold(input)).resolves.toMatchObject({
      hold: { rows: rows.map(lowercased) },
    });
  });

  it("refuses one person another add still holds, so nothing goes twice", async () => {
    const { input, sender } = setup();
    const first = row();
    await add(input, [first, row()]);
    expect(sender.sendContractCall).toHaveBeenCalledTimes(1);

    const outcome = await add(input, [first]);

    expect(sender.sendContractCall).toHaveBeenCalledTimes(1);
    expect(outcome.notSent).toEqual([first]);
    expect((outcome.failure as Error).message).toBe("batch-items-held");
  });

  it("will not move on from a row the person could not see", async () => {
    const { input, chain, batches } = setup();
    await add(input, [row(), row()]);
    chain.wearsRole.mockRejectedValueOnce(new Error("rpc down"));
    const { hold: unread } = await readAddMembersHold(input);
    expect(unread?.onChain).toHaveLength(1);
    const release = vi.spyOn(batches, "release");

    const { hold } = await moveOnFromAddMembersHold(input, unread!);

    expect(release).not.toHaveBeenCalled();
    expect(hold?.onChain).toHaveLength(2);
  });

  it("frees its rows when the person moves on, and ends only what they saw", async () => {
    const { input } = setup();
    await add(input, [row(), row()]);
    const { hold: shown } = await readAddMembersHold(input);
    const later = [row(), row()];
    await add(input, later);

    const { hold } = await moveOnFromAddMembersHold(input, shown!);

    expect(hold?.rows).toEqual(later.map(lowercased));
  });

  it("ends when a read proves the add landed, and reports it once", async () => {
    const { input, sender, wear } = setup();
    const rows = [row(), row()];
    await add(input, rows);
    sender.reconcileBatch = vi.fn(async () => CONFIRMED as BatchExecution);
    wear(...rows);

    await expect(readAddMembersHold(input)).resolves.toEqual({
      hold: null,
      saved: rows.map((member) => ({ ...lowercased(member), transactionHash: hash })),
    });
    await expect(readAddMembersHold(input)).resolves.toEqual({ hold: null, saved: [] });
  });

  it("tells a tab about an add another tab ended, without the hash that would count it twice", async () => {
    const { input, sender, wear } = setup();
    const rows = [row(), row()];
    await add(input, rows);
    const { hold: shown } = await readAddMembersHold(input);
    sender.reconcileBatch = vi.fn(async () => CONFIRMED as BatchExecution);
    wear(...rows);

    const { saved: endedHere } = await readAddMembersHold(input);
    expect(endedHere[0].transactionHash).toBe(hash);

    const { saved: endedElsewhere } = await readAddMembersHold(input, shown);
    expect(endedElsewhere.map(({ address: member }) => member)).toEqual(
      rows.map((member) => member.address.toLowerCase())
    );
    expect(endedElsewhere[0].transactionHash).toBeUndefined();
  });
});

/** The journal's item IDs carry lowercase addresses, so a row read back from one does too. */
function lowercased(member: GardenMemberRow): GardenMemberRow {
  return { ...member, address: member.address.toLowerCase() as Address };
}
