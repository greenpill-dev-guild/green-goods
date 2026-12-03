import {
  type Address,
  type Hex,
  type TransactionReceipt,
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  erc4626Abi,
  zeroAddress,
} from "viem";
import { describe, expect, it } from "vitest";
import { WITHDRAWAL_AMOUNT, verifyWithdrawalReceipt, withdrawalAsset } from "./qa-withdrawal";

const owner = `0x${"11".repeat(20)}` as Address;
const vault = `0x${"22".repeat(20)}` as Address;
const shares = 1_234_567n;
const word = (value: bigint) => encodeAbiParameters([{ type: "uint256" }], [value]);
function log(
  address: Address,
  topics: readonly unknown[],
  data: Hex
): TransactionReceipt["logs"][number] {
  return { address, topics, data } as TransactionReceipt["logs"][number];
}
const withdrawal = log(
  vault,
  encodeEventTopics({
    abi: erc4626Abi,
    eventName: "Withdraw",
    args: { sender: owner, receiver: owner, owner },
  }),
  encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [WITHDRAWAL_AMOUNT, shares])
);
function transfer(token: Address, from: Address, to: Address, amount: bigint) {
  return log(
    token,
    encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
    word(amount)
  );
}
const burn = transfer(vault, owner, zeroAddress, shares);
const paid = transfer(withdrawalAsset, vault, owner, WITHDRAWAL_AMOUNT);
const receipt = {
  from: owner,
  to: vault,
  status: "success",
  gasUsed: 500_000n,
  effectiveGasPrice: 40_000_000n,
  logs: [withdrawal, burn, paid],
} as TransactionReceipt;

describe("the ADM-067 receipt", () => {
  it("accepts the approved payout, the exact emitted share burn and the inclusive fee ceiling", () => {
    expect(() => verifyWithdrawalReceipt(receipt, vault, owner)).not.toThrow();
  });
  it("refuses reverts, another caller or target, and fees above the cap", () => {
    for (const change of [
      { status: "reverted" as const },
      { from: vault },
      { to: owner },
      { effectiveGasPrice: 40_000_001n },
    ])
      expect(() => verifyWithdrawalReceipt({ ...receipt, ...change }, vault, owner)).toThrow();
  });
  it("requires exactly one matching withdrawal from the pinned vault", () => {
    for (const logs of [
      [burn, paid],
      [withdrawal, withdrawal, burn, paid],
      [{ ...withdrawal, address: owner }, burn, paid],
    ])
      expect(() => verifyWithdrawalReceipt({ ...receipt, logs }, vault, owner)).toThrow();
  });
  it("refuses a short WETH payment, a different receiver and a mismatched burn", () => {
    for (const logs of [
      [withdrawal, burn, { ...paid, data: word(WITHDRAWAL_AMOUNT - 1n) }],
      [withdrawal, burn, transfer(withdrawalAsset, vault, zeroAddress, WITHDRAWAL_AMOUNT)],
      [withdrawal, { ...burn, data: word(shares + 1n) }, paid],
    ])
      expect(() => verifyWithdrawalReceipt({ ...receipt, logs }, vault, owner)).toThrow();
  });
});
