import { concat, decodeFunctionData, getAddress, type Hex, pad } from "viem";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import type { useRewardSafeSweep } from "../../../hooks/commitment-pooling/useRewardSafeSweep";
import { ERC20_TRANSFER_ABI } from "../../../utils/blockchain/abis/erc20";
import type { RewardPayChain } from "../../../modules/commitment-pooling/reward-safe-chain";
import { sendRewardSafeSweep } from "../../../modules/commitment-pooling/reward-safe-sweep";
import type { TransactionSender } from "../../../modules/transactions/types";
import type { Address } from "../../../types/domain";

const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" as Address;
const OLD_SAFE = "0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe" as Address;
const OLD_GATE = "0x6a7e6a7e6a7e6a7e6a7e6a7e6a7e6a7e6a7e6a7e" as Address;
const CURRENT_SAFE = "0x7afe7afe7afe7afe7afe7afe7afe7afe7afe7afe" as Address;
const STEWARD = "0x5555555555555555555555555555555555555555" as Address;
const CO_STEWARD = "0x0666666666666666666666666666666666666666" as Address;
const HASH = `0x${"cd".repeat(32)}` as Hex;
const HELD = 200_000_000n;

/** A pre-approved Safe signature: the owner as r, no s, v of 1. */
const approvedBy = (owner: Address) =>
  concat([pad(owner as Hex, { size: 32 }), pad("0x", { size: 32 }), "0x01"]);

function setup(
  state: {
    balance?: bigint;
    owners?: Address[];
    threshold?: bigint;
    approvedBy?: Address[];
    notWearing?: Address[];
    stale?: Address[];
    gateSafe?: Address;
    /** The claim's receipt hasn't come back. */
    claimPending?: boolean;
  } = {}
) {
  let owners = state.owners ?? [STEWARD];
  let threshold = state.threshold ?? 1n;
  const stale = new Set(state.stale ?? []);
  const chain = {
    balance: vi.fn(async () => state.balance ?? HELD),
    paidBy: vi.fn(),
    safeState: vi.fn(async () => ({
      owners,
      threshold,
      nonce: 0n,
    })),
    safeTransactionHash: vi.fn(async () => HASH),
    approvedHash: vi.fn(async (_safe: Address, owner: Address) =>
      (state.approvedBy ?? []).includes(owner)
    ),
    gateState: vi.fn(async (_gate: Address, accounts: readonly Address[]) => ({
      safe: state.gateSafe ?? OLD_SAFE,
      valid: accounts.map((account) => account !== OLD_GATE && !stale.has(account)),
    })),
    wearsHat: vi.fn(
      async (_gate: Address, account: Address) => !(state.notWearing ?? []).includes(account)
    ),
  } satisfies RewardPayChain;
  const sendContractCall = vi.fn(
    async (call: { functionName: string; args: readonly unknown[] }) => {
      // The gate gives the steward the seat it held itself.
      if (call.functionName === "claimSigner") {
        owners = [...owners.filter((owner) => owner !== OLD_GATE), STEWARD];
        if (state.claimPending) return { hash: "0xc1a1" as Hex, confirmation: "pending" };
      }
      if (call.functionName === "removeSigner") {
        const removed = call.args[0] as Address;
        owners = owners.filter((owner) => owner !== removed);
        stale.delete(removed);
        if (threshold > BigInt(owners.length)) threshold = BigInt(owners.length);
      }
      return { hash: "0xabc" as Hex };
    }
  );
  const sender = { sendContractCall, supportsSponsorship: false } as unknown as TransactionSender;
  const input = {
    sender,
    chain,
    chainId: 42161,
    retired: { safe: OLD_SAFE, gate: OLD_GATE, signerHat: 7n },
    destination: CURRENT_SAFE,
    token: USDC,
    account: STEWARD,
    expectedAmount: HELD,
    expectedTransactionHash: HASH,
  };
  const move = (intent: "approve" | "move", expectedAmount = HELD) =>
    sendRewardSafeSweep({ ...input, intent, expectedAmount });
  return { sendContractCall, input, move };
}

describe("moving a retired reward Safe's USDC to the garden's current Safe", () => {
  it("requires a choice before updating signers or moving funds", async () => {
    type Move = ReturnType<typeof useRewardSafeSweep>["move"];
    expectTypeOf<Parameters<Move>>().toEqualTypeOf<["approve" | "move"]>();
    const { input, sendContractCall } = setup({ owners: [OLD_GATE] });
    // @ts-expect-error A caller without an explicit step must also be rejected at runtime.
    const result = await sendRewardSafeSweep(input);
    expect(result).toEqual({ status: "refused-before-asking", refusal: "invalid-intent" });
    expect(sendContractCall).not.toHaveBeenCalled();
  });

  it.each([
    false,
    true,
  ])("refuses a changed Safe transaction with the same balance (after sync: %s)", async (afterSync) => {
    const { input, move, sendContractCall } = setup({ owners: [afterSync ? OLD_GATE : STEWARD] });
    input.chain.safeTransactionHash.mockImplementation(async () =>
      afterSync && sendContractCall.mock.calls.length === 0 ? HASH : pad("0x02", { size: 32 })
    );
    await expect(move("move")).resolves.toEqual({
      status: "refused-before-asking",
      refusal: "approvals-changed",
    });
    expect(sendContractCall.mock.calls.map(([call]) => call.functionName)).toEqual(
      afterSync ? ["claimSigner"] : []
    );
  });

  it("stops if the fresh read revokes the steward role after a seat claim", async () => {
    const { input, move, sendContractCall } = setup({ owners: [OLD_GATE] });
    input.chain.wearsHat.mockImplementation(async () => sendContractCall.mock.calls.length === 0);

    await expect(move("move")).resolves.toEqual({
      status: "refused-before-asking",
      refusal: "not-a-steward",
    });
    expect(sendContractCall.mock.calls.map(([call]) => call.functionName)).toEqual(["claimSigner"]);
  });

  it("never treats a payment action as approval to move funds", async () => {
    const { input, sendContractCall } = setup({ owners: [STEWARD, CO_STEWARD], threshold: 2n });
    // @ts-expect-error Pay belongs to the share payment API.
    const result = await sendRewardSafeSweep({ ...input, intent: "pay" });
    expect(result).toEqual({ status: "refused-before-asking", refusal: "invalid-intent" });
    expect(sendContractCall).not.toHaveBeenCalled();
  });

  it("a seated steward moves the whole balance in one Safe call of transfer, signing alone", async () => {
    const { sendContractCall, move } = setup();
    await expect(move("move")).resolves.toEqual({
      status: "moved",
      transactionHash: "0xabc",
      amount: HELD,
    });
    expect(sendContractCall).toHaveBeenCalledOnce();
    const [call] = sendContractCall.mock.calls[0]!;
    expect(call).toMatchObject({ address: OLD_SAFE, functionName: "execTransaction" });
    const [to, value, data, operation, , , , , , signatures] = call.args as [
      Address,
      bigint,
      Hex,
      number,
      ...unknown[],
    ];
    expect([to, value, operation, signatures]).toEqual([USDC, 0n, 0, approvedBy(STEWARD)]);
    expect(decodeFunctionData({ abi: ERC20_TRANSFER_ABI, data }).args).toEqual([
      getAddress(CURRENT_SAFE),
      HELD,
    ]);
  });

  it("seats a steward on the old Safe first, then moves; stops if the seat hasn't landed", async () => {
    const unseated = setup({ owners: [OLD_GATE] });
    await expect(unseated.move("move")).resolves.toMatchObject({ status: "moved" });
    expect(unseated.sendContractCall.mock.calls.map(([call]) => call.functionName)).toEqual([
      "claimSigner",
      "execTransaction",
    ]);

    const pending = setup({ owners: [OLD_GATE], claimPending: true });
    await expect(pending.move("move")).resolves.toEqual({ status: "signers-pending" });
    expect(pending.sendContractCall).toHaveBeenCalledOnce();
  });

  it("on the earlier two-seat rule, one steward approves and the other runs it with both approvals", async () => {
    const first = setup({ owners: [STEWARD, CO_STEWARD], threshold: 2n });
    await expect(first.move("approve")).resolves.toEqual({
      status: "approved",
      approvals: 1,
      threshold: 2,
      confirmed: true,
    });
    expect(first.sendContractCall.mock.calls[0]![0]).toMatchObject({
      functionName: "approveHash",
      args: [HASH],
    });

    const second = setup({
      owners: [STEWARD, CO_STEWARD],
      threshold: 2n,
      approvedBy: [CO_STEWARD],
    });
    await expect(second.move("move")).resolves.toMatchObject({ status: "moved" });
    const args = second.sendContractCall.mock.calls[0]![0].args as readonly unknown[];
    // Ascending owner order: the co-steward's address sorts first.
    expect(args[9]).toBe(concat([approvedBy(CO_STEWARD), approvedBy(STEWARD)]));
  });

  it("asks for nothing when there is nothing to move, the balance changed, the account isn't a steward or another steward is seated", async () => {
    for (const [run, refusal] of [
      [setup({ balance: 0n }).move("move"), "nothing-to-move"],
      [setup().move("move", HELD - 1n), "balance-changed"],
      [setup({ notWearing: [STEWARD] }).move("move"), "not-a-steward"],
      [setup({ gateSafe: CURRENT_SAFE }).move("move"), "unreadable"],
      // A seat for this steward could make the earlier two-seat rule need both of them.
      [setup({ owners: [CO_STEWARD] }).move("move"), "another-steward-seated"],
    ] as const) {
      await expect(run).resolves.toEqual({ status: "refused-before-asking", refusal });
    }
  });

  it("does not repeat the steward's approval while waiting for another owner", async () => {
    const waiting = setup({
      owners: [STEWARD, CO_STEWARD],
      threshold: 2n,
      approvedBy: [STEWARD],
    });
    await expect(waiting.move("approve")).resolves.toEqual({
      status: "awaiting-owners",
      approvals: 1,
      threshold: 2,
    });
    expect(waiting.sendContractCall).not.toHaveBeenCalled();
  });

  it("distinguishes a reverted move from one still awaiting a receipt", async () => {
    const reverted = setup();
    reverted.sendContractCall.mockRejectedValueOnce(new Error("execution reverted: GS013"));
    await expect(reverted.move("move")).resolves.toEqual({ status: "not-moved", miss: "refused" });

    const pending = setup();
    pending.sendContractCall.mockResolvedValueOnce({ hash: HASH, confirmation: "pending" });
    await expect(pending.move("move")).resolves.toEqual({
      status: "unconfirmed",
      transactionHash: HASH,
      amount: HELD,
    });
    expect(pending.sendContractCall).toHaveBeenCalledOnce();
  });

  it("stops at a declined signature without moving anything", async () => {
    const declined = setup();
    declined.sendContractCall.mockRejectedValueOnce(
      Object.assign(new Error("User rejected the request."), { code: 4001 })
    );
    await expect(declined.move("move")).resolves.toEqual({ status: "not-moved", miss: "declined" });
  });

  it("refuses when the chosen step no longer matches the other steward's approval", async () => {
    const twoSeats = { owners: [STEWARD, CO_STEWARD], threshold: 2n };
    const ready = setup({ ...twoSeats, approvedBy: [CO_STEWARD] });
    const waiting = setup(twoSeats);
    const changed = { status: "refused-before-asking", refusal: "approvals-changed" };
    await expect(ready.move("approve")).resolves.toEqual(changed);
    await expect(waiting.move("move")).resolves.toEqual(changed);
    expect(ready.sendContractCall).not.toHaveBeenCalled();
    expect(waiting.sendContractCall).not.toHaveBeenCalled();
  });

  it("refuses with approvals-changed instead of executing when removing a stale signer drops the threshold to 1", async () => {
    const staleDrop = setup({
      owners: [STEWARD, CO_STEWARD],
      threshold: 2n,
      stale: [CO_STEWARD],
    });
    await expect(staleDrop.move("approve")).resolves.toEqual({
      status: "refused-before-asking",
      refusal: "approvals-changed",
    });
    expect(staleDrop.sendContractCall.mock.calls.map(([call]) => call.functionName)).toEqual([
      "removeSigner",
    ]);
  });
});
