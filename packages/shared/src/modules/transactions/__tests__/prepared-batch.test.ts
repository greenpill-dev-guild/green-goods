import { keccak256, stringToHex } from "viem";
import { describe, expect, it, vi } from "vitest";
import {
  createMockContractCall,
  createMockBatchBudget,
} from "../../../__tests__/test-utils/transaction-fakes";
import { actionEditBudget } from "../../action/action-edit-batch";
import { cancelBudget } from "../../commitment-pooling/copy-edit-send";
import { confirmationBudget } from "../../commitment-pooling/confirm-send";
import { creationBudget } from "../../commitment-pooling/creation-send";
import { poolSetupBudget } from "../../commitment-pooling/pool-setup";
import { proofAndSendBudget } from "../../commitment-pooling/proof-and-send";
import { settlementPaymentsBudget } from "../../commitment-pooling/settlement-payments";
import { rewardEditBudget } from "../../commitment-pooling/reward-edit";
import { campaignJarSyncBudget } from "../../garden/campaign-jar-sync-route";
import { depositBudget } from "../../garden/deposit-route";
import { karmaReconcileBudget } from "../../garden/karma-batch";
import { gardenMembersBudget } from "../../garden/members-batch";
import { gardenSettingsBudget } from "../../garden/settings-batch";
import { marketplaceApprovalBudget } from "../../marketplace/approvals";
import { reviewBudget } from "../../work/review-chain";
import { type BatchEnablement, ENABLED_BATCHES, isBatchEnabled } from "../batch-enablement";
import { batchRailOf, senderAccountProfile } from "../batch-account";
import type { Address } from "../../../types/domain";
import { prepareBatch, assertPreparedBatch } from "../prepared-batch";
import type { TransactionSender } from "../types";

const account = "0x1111111111111111111111111111111111111111" as const;
const input = () => ({
  id: "reviewed",
  account,
  chainId: 42161,
  domain: "settings",
  mode: "atomic" as const,
  items: [{ id: "garden:name", call: createMockContractCall({ account }) }],
});
describe("prepared batch intent", () => {
  it("snapshots the reviewed arguments and detects later calldata corruption", () => {
    const args = [account, 1000n];
    const request = input();
    request.items[0].call.args = args;
    const prepared = prepareBatch(request);
    args[1] = 9999n;
    expect(prepared.items[0].call.args[1]).toBe(1000n);
    expect(() => assertPreparedBatch(prepared)).not.toThrow();
    prepared.items[0].call.data = "0x1234";
    expect(() => assertPreparedBatch(prepared)).toThrow("batch-intent-changed");
  });
  it("keeps the legacy unbuffered hash and binds a buffered intent", () => {
    const request = input();
    const legacy = prepareBatch(request);
    const [{ id, call }] = legacy.items;
    const legacyHash = keccak256(
      stringToHex(
        JSON.stringify([
          legacy.account.toLowerCase(),
          legacy.chainId,
          legacy.domain,
          legacy.mode,
          [[id, call.address.toLowerCase(), call.data.toLowerCase(), call.value]],
        ])
      )
    );
    expect(legacy.fingerprint).toBe(legacyHash);
    expect(() => assertPreparedBatch(legacy)).not.toThrow();

    request.items[0].call.gasBuffer = 2_000_000n;
    const buffered = prepareBatch(request);
    expect(buffered.fingerprint).not.toBe(legacyHash);
    expect(() => assertPreparedBatch(structuredClone(buffered))).not.toThrow();
    delete buffered.items[0].call.gasBuffer;
    expect(() => assertPreparedBatch(buffered)).toThrow("batch-intent-changed");
  });
  it("rejects a single-call group whose rows disagree on the callback gas reserve", () => {
    const request = input();
    request.items.push({
      id: "another",
      call: { ...request.items[0].call, gasBuffer: 2_000_000n },
    });
    expect(() => prepareBatch({ ...request, mode: "single-call" })).toThrow(
      "batch-single-call-mismatch"
    );
  });
  it.each(["account", "chain"])("rejects a mixed %s before submission", (kind) => {
    const request = input();
    if (kind === "account")
      request.items[0].call.account = "0x2222222222222222222222222222222222222222";
    else request.items[0].call.chainId = 42220;
    expect(() => prepareBatch(request)).toThrow("batch-scope-mismatch");
  });
  it("enforces the reviewed call and calldata budget without silently splitting", () => {
    const request = input();
    request.items.push({ id: "garden:description", call: createMockContractCall({ account }) });
    expect(() =>
      prepareBatch({
        ...request,
        budget: createMockBatchBudget({ maxCalls: 2, maxCalldataBytes: 136 }),
      })
    ).not.toThrow();
    expect(() =>
      prepareBatch({
        ...request,
        budget: createMockBatchBudget({ maxCalls: 2, maxCalldataBytes: 135 }),
      })
    ).toThrow("batch-budget-exceeded");
    expect(() =>
      prepareBatch({
        ...request,
        budget: createMockBatchBudget({ maxCalls: 1, maxCalldataBytes: 136 }),
      })
    ).toThrow("batch-budget-exceeded");
  });
  it("rejects empty and duplicate selections and fingerprints the transport choice", () => {
    const request = input();
    expect(() => prepareBatch({ ...request, items: [] })).toThrow("batch-invalid-intent");
    expect(() => prepareBatch({ ...request, items: [...request.items, ...request.items] })).toThrow(
      "batch-duplicate-item"
    );
    expect(prepareBatch(request).fingerprint).not.toBe(
      prepareBatch({ ...request, mode: "sequential" }).fingerprint
    );
  });
});

it("freezes reviewed fee ceilings into the intent fingerprint", () => {
  const limits = createMockBatchBudget();
  const input: Parameters<typeof prepareBatch>[0] = {
    id: "budgeted",
    domain: "settings",
    account: "0x1111111111111111111111111111111111111111",
    chainId: 42161,
    mode: "atomic" as const,
    budget: limits,
    items: [{ id: "item", call: createMockContractCall() }],
  };
  const prepared = prepareBatch(input);
  expect(prepared.budget).toEqual(limits);
  limits.maxGas = "1";
  expect(prepared.budget?.maxGas).toBe("5000000");
  expect(prepareBatch(input).fingerprint).not.toBe(prepared.fingerprint);
  prepared.budget!.maxFee = "1";
  expect(() => assertPreparedBatch(prepared)).toThrow("batch-intent-changed");
});

it("applies a budget to each sequential group, not to the whole selection", () => {
  const request = input();
  request.items.push({ id: "garden:description", call: createMockContractCall({ account }) });
  const oneCall = createMockBatchBudget({ maxCalls: 1, maxCalldataBytes: 68 });
  expect(() => prepareBatch({ ...request, mode: "sequential", budget: oneCall })).not.toThrow();
  expect(() => prepareBatch({ ...request, mode: "atomic", budget: oneCall })).toThrow(
    "batch-budget-exceeded"
  );
  expect(() =>
    prepareBatch({
      ...request,
      mode: "sequential",
      budget: createMockBatchBudget({ maxCalls: 1, maxCalldataBytes: 67 }),
    })
  ).toThrow("batch-budget-exceeded");
});

describe("isBatchEnabled", () => {
  const listed: BatchEnablement = {
    action: "garden-settings",
    rail: "passkey",
    profile: "kernel-0.3.1-legacy",
    chainId: 42161,
  };

  it("lists only combinations that carry ceilings on their chain", async () => {
    // A passkey that can batch, so the proof-and-send ceilings answer from their own table.
    const passkey = {
      authMode: "passkey",
      sendAtomicBatch: async () => ({}),
      canSendAtomicBatch: async () => true,
    } as unknown as TransactionSender;
    const ceilings = async (entry: BatchEnablement) => {
      switch (entry.action) {
        case "garden-settings":
          return gardenSettingsBudget(entry.rail, entry.chainId);
        case "add-members":
          return gardenMembersBudget(entry.rail, entry.chainId);
        case "bulk-reviews":
          return reviewBudget(entry.rail, entry.chainId);
        case "pool-setup":
          return entry.rail === "passkey" ? poolSetupBudget(entry.chainId) : null;
        case "commitment-creations":
          return entry.rail === "passkey" ? creationBudget(entry.chainId) : null;
        case "commitment-confirmations":
          return entry.rail === "passkey" ? confirmationBudget(entry.chainId) : null;
        case "commitment-cancellations":
          return entry.rail === "passkey" ? cancelBudget(entry.chainId) : null;
        case "reward-edits":
          return entry.rail === "passkey" ? rewardEditBudget(entry.chainId) : null;
        case "proof-and-send":
          return entry.rail === "passkey" ? proofAndSendBudget(passkey, entry.chainId) : null;
        case "marketplace-approvals":
          return marketplaceApprovalBudget(entry.rail, entry.chainId);
        case "settlement-payouts":
          return settlementPaymentsBudget(entry.rail, entry.chainId);
        case "karma-reconcile":
          return karmaReconcileBudget(entry.rail, entry.chainId);
        case "campaign-jar-sync":
          return campaignJarSyncBudget(entry.rail, entry.chainId);
        case "action-edit":
          return actionEditBudget(entry.rail, entry.chainId);
        case "vault-deposit":
        case "jar-deposit":
          return depositBudget(entry.rail, entry.chainId);
        default:
          // An action this test doesn't know yet has no ceilings to show, so it fails here.
          return null;
      }
    };

    for (const entry of ENABLED_BATCHES) {
      const name = `${entry.action} on ${entry.rail} ${entry.profile}`;
      expect(await ceilings(entry), name).not.toBeNull();
      expect(entry.profile.startsWith("kernel-"), name).toBe(entry.rail === "passkey");
    }
  });

  it("needs the rail, the account profile, and the chain that were proven", () => {
    const list = [listed];
    expect(isBatchEnabled(listed, list)).toBe(true);
    expect(isBatchEnabled({ ...listed, rail: "wallet", profile: "eip-5792" }, list)).toBe(false);
    expect(isBatchEnabled({ ...listed, profile: "kernel-0.3.3-pilot" }, list)).toBe(false);
    expect(isBatchEnabled({ ...listed, chainId: 42220 }, list)).toBe(false);
  });

  const smartAccountActions = [
    "garden-settings",
    "pool-setup",
    "add-members",
    "bulk-reviews",
    "reward-edits",
    "commitment-creations",
    "commitment-confirmations",
    "commitment-cancellations",
    "proof-and-send",
    "settlement-payouts",
  ] as const;
  const newerAccounts = ["kernel-0.3.3", "kernel-0.3.3-pilot", "kernel-0.3.3-email"] as const;
  const listedOn = (
    hostname: string,
    action: (typeof smartAccountActions)[number],
    profile: BatchEnablement["profile"]
  ) => {
    vi.stubGlobal("location", { hostname });
    try {
      return isBatchEnabled({ action, rail: "passkey", profile, chainId: 42161 });
    } finally {
      vi.unstubAllGlobals();
    }
  };

  it.each([
    "beta.greengoods.app",
    "beta.hub.greengoods.app",
    "beta.admin.greengoods.app",
  ])("batches every smart-account action on the newer accounts on %s", (hostname) => {
    for (const action of smartAccountActions) {
      for (const profile of newerAccounts) {
        expect(listedOn(hostname, action, profile), `${action} on ${profile}`).toBe(true);
      }
    }
  });

  it("keeps the newer accounts to what they proved live off beta, and Add and Send off legacy", () => {
    for (const hostname of ["greengoods.app", "hub.greengoods.app"]) {
      expect(listedOn(hostname, "proof-and-send", "kernel-0.3.3")).toBe(true);
      expect(listedOn(hostname, "settlement-payouts", "kernel-0.3.3")).toBe(true);
      expect(listedOn(hostname, "bulk-reviews", "kernel-0.3.3")).toBe(false);
      expect(listedOn(hostname, "bulk-reviews", "kernel-0.3.3-email")).toBe(false);
      expect(listedOn(hostname, "proof-and-send", "kernel-0.3.3-pilot")).toBe(false);
      expect(listedOn(hostname, "bulk-reviews", "kernel-0.3.1-legacy")).toBe(true);
    }
    for (const hostname of ["beta.hub.greengoods.app", "hub.greengoods.app"]) {
      expect(listedOn(hostname, "proof-and-send", "kernel-0.3.1-legacy")).toBe(false);
    }
    expect(
      isBatchEnabled({
        action: "bulk-reviews",
        rail: "passkey",
        profile: "kernel-0.3.3-email",
        chainId: 42220,
      })
    ).toBe(false);
  });

  it("batches several confirmations on beta for every account, legacy included, and nowhere else", () => {
    for (const profile of ["kernel-0.3.1-legacy", ...newerAccounts] as const) {
      expect(listedOn("beta.hub.greengoods.app", "commitment-confirmations", profile)).toBe(true);
      expect(listedOn("hub.greengoods.app", "commitment-confirmations", profile)).toBe(false);
    }
  });

  it("lists on every host only what has sent live", () => {
    // A change here reaches production: each line needs a live batch on its rail and account.
    expect(
      ENABLED_BATCHES.filter((entry) => !entry.hosts)
        .map((entry) => `${entry.action} ${entry.rail} ${entry.profile}`)
        .sort()
    ).toEqual(
      [
        "garden-settings passkey kernel-0.3.1-legacy",
        "pool-setup passkey kernel-0.3.1-legacy",
        "add-members passkey kernel-0.3.1-legacy",
        "bulk-reviews passkey kernel-0.3.1-legacy",
        "reward-edits passkey kernel-0.3.1-legacy",
        "commitment-creations passkey kernel-0.3.1-legacy",
        "settlement-payouts passkey kernel-0.3.1-legacy",
        "proof-and-send passkey kernel-0.3.3",
        "settlement-payouts passkey kernel-0.3.3",
        "add-members wallet contract-call",
        "bulk-reviews wallet contract-call",
        "vault-deposit passkey kernel-0.3.1-legacy",
        "jar-deposit passkey kernel-0.3.1-legacy",
        "vault-deposit wallet sequential",
        "jar-deposit wallet sequential",
      ].sort()
    );
  });

  it("batches an email sign-in as its own Kernel account, read from its sender", () => {
    // An email sign-in's sender reports "passkey" and its session has no passkey profile.
    const email = { authMode: "passkey", accountProfile: "kernel-0.3.3-email" } as const;
    expect(batchRailOf(email.authMode)).toBe("passkey");
    expect(senderAccountProfile(email, null)).toBe("kernel-0.3.3-email");
    // Only a sender with no account field falls back to the session's passkey profile.
    expect(senderAccountProfile({ authMode: "passkey" }, "kernel-0.3.3-pilot")).toBe(
      "kernel-0.3.3-pilot"
    );
    // One that says it doesn't know refuses to batch, so the session never promises one for it.
    expect(
      senderAccountProfile({ authMode: "passkey", accountProfile: null }, "kernel-0.3.3")
    ).toBe(null);
    expect(
      senderAccountProfile({ authMode: "passkey", accountProfile: undefined }, "kernel-0.3.3")
    ).toBeNull();
    expect(senderAccountProfile({ authMode: "wallet" }, "kernel-0.3.3")).toBeNull();
    expect(senderAccountProfile(null, "kernel-0.3.3")).toBeNull();
    expect(batchRailOf("wallet")).toBe("wallet");
    expect(batchRailOf("embedded")).toBeNull();
  });

  it("lists a deposit for one asset only, and a listing that names none allows none", () => {
    const dai = "0xdA10009cBd5D07dd0CeCc66161FC93D7c9000da1";
    const deposit: BatchEnablement = { ...listed, action: "vault-deposit", asset: dai };

    expect(isBatchEnabled({ ...deposit, asset: dai.toLowerCase() as Address }, [deposit])).toBe(
      true
    );
    expect(isBatchEnabled({ ...deposit, asset: account }, [deposit])).toBe(false);

    const namesNone = { ...deposit, asset: undefined } as unknown as BatchEnablement;
    expect(isBatchEnabled(deposit, [namesNone])).toBe(false);
  });
});
