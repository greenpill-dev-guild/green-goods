import { concat, decodeFunctionData, getAddress, type Hex, pad } from "viem";
import { describe, expect, it, vi } from "vitest";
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
  const move = (account: Address = STEWARD, expectedAmount = HELD, intent?: "approve" | "move") =>
    sendRewardSafeSweep({
      sender,
      chain,
      chainId: 42161,
      retired: { safe: OLD_SAFE, gate: OLD_GATE, signerHat: 7n },
      destination: CURRENT_SAFE,
      token: USDC,
      account,
      expectedAmount,
      ...(intent ? { intent } : {}),
    });
  return { sendContractCall, move };
}

describe("moving a retired reward Safe's USDC to the garden's current Safe", () => {
  it("a seated steward moves the whole balance in one Safe call of transfer, signing alone", async () => {
    const { sendContractCall, move } = setup();
    await expect(move()).resolves.toEqual({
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
    await expect(unseated.move()).resolves.toMatchObject({ status: "moved" });
    expect(unseated.sendContractCall.mock.calls.map(([call]) => call.functionName)).toEqual([
      "claimSigner",
      "execTransaction",
    ]);

    const pending = setup({ owners: [OLD_GATE], claimPending: true });
    await expect(pending.move()).resolves.toEqual({ status: "signers-pending" });
    expect(pending.sendContractCall).toHaveBeenCalledOnce();
  });

  it("on the earlier two-seat rule, one steward approves and the other runs it with both approvals", async () => {
    const first = setup({ owners: [STEWARD, CO_STEWARD], threshold: 2n });
    await expect(first.move()).resolves.toEqual({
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
    await expect(second.move()).resolves.toMatchObject({ status: "moved" });
    const args = second.sendContractCall.mock.calls[0]![0].args as readonly unknown[];
    // Ascending owner order: the co-steward's address sorts first.
    expect(args[9]).toBe(concat([approvedBy(CO_STEWARD), approvedBy(STEWARD)]));
  });

  it("asks for nothing when there is nothing to move, the balance changed, the account isn't a steward or another steward is seated", async () => {
    for (const [run, refusal] of [
      [setup({ balance: 0n }).move(), "nothing-to-move"],
      [setup().move(STEWARD, HELD - 1n), "balance-changed"],
      [setup({ notWearing: [STEWARD] }).move(), "not-a-steward"],
      [setup({ gateSafe: CURRENT_SAFE }).move(), "unreadable"],
      // A seat for this steward could make the earlier two-seat rule need both of them.
      [setup({ owners: [CO_STEWARD] }).move(), "another-steward-seated"],
    ] as const) {
      await expect(run).resolves.toEqual({ status: "refused-before-asking", refusal });
    }
  });

  it("stops at a declined signature without moving anything", async () => {
    const declined = setup();
    declined.sendContractCall.mockRejectedValueOnce(
      Object.assign(new Error("User rejected the request."), { code: 4001 })
    );
    await expect(declined.move()).resolves.toEqual({ status: "not-moved", miss: "declined" });
  });

  it("refuses with approvals-changed instead of executing when removing a stale signer drops the threshold to 1", async () => {
    const staleDrop = setup({
      owners: [STEWARD, CO_STEWARD],
      threshold: 2n,
      stale: [CO_STEWARD],
    });
    await expect(staleDrop.move(STEWARD, HELD, "approve")).resolves.toEqual({
      status: "refused-before-asking",
      refusal: "approvals-changed",
    });
    expect(staleDrop.sendContractCall.mock.calls.map(([call]) => call.functionName)).toEqual([
      "removeSigner",
    ]);
  });
});
