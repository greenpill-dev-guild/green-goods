/** @vitest-environment happy-dom */

import {
  createFakeSmartAccountClient,
  createFakeWagmiDeps,
  createMockContractCall,
  fakePreparedUserOperation,
} from "../../../__tests__/test-utils/transaction-fakes";
import {
  describeConformance,
  type ConformanceLaw,
} from "../../../__tests__/test-utils/conformance";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { type Hex, WaitForTransactionReceiptTimeoutError } from "viem";
import { WaitForUserOperationReceiptTimeoutError } from "viem/account-abstraction";
import { DEFAULT_CHAIN_ID } from "../../../config/default-chain";
import { EmbeddedSender } from "../embedded-sender";
import { PasskeySender } from "../passkey-sender";
import {
  ReceiptWaitLimitError,
  TransactionConfirmationPendingError,
  type TransactionSender,
  WalletAnswerAbandonedError,
  WalletRequestCancelledError,
} from "../types";
import { WalletSender } from "../wallet-sender";

const SECOND_TX_HASH = `0x${"b".repeat(64)}` as Hex;
/** Who holds the connection when a scenario does not say. */
const CONNECTED = "0x9999999999999999999999999999999999999999";
const NON_CANONICAL_HASH = `0x${"c".repeat(130)}` as Hex;

type SenderScenario = {
  hashes?: Hex[];
  estimateFailure?: Error;
  receiptStatus?: string;
  transportFailure?: Error;
  /** The account the wallet holds now, for senders that read it from wagmi. Named `undefined`, nobody is connected. */
  connectedAccount?: `0x${string}`;
  /** What happens while the guard reads the wallet, before it asks who signs. */
  whileGuardReads?: () => void;
  /** The network never answers with a receipt: a wait with a limit times out, as viem's does. */
  receiptNeverComes?: boolean;
  /** What the account's reads say the wallet answered with; `unreadable` when they fail. */
  walletAnswer?: "transaction" | "safe-proposal" | "unreadable";
  /** The wallet answers only once this settles, as a person who has not opened it yet. */
  walletAnswerGate?: Promise<void>;
};

/** viem's wait for a receipt that never comes: it ends only at the limit it was given. */
function receiptThatNeverComes(receipt: { hash: Hex; timeout?: number }): never {
  if (receipt.timeout) throw new WaitForTransactionReceiptTimeoutError({ hash: receipt.hash });
  throw new Error("waited for a receipt with no limit");
}

type ForwardedCall = {
  account?: string;
  chainId?: number;
  clientChainId?: number;
  value?: bigint;
  gas?: bigint;
};

type SenderHarness = {
  sender: TransactionSender;
  trace: string[];
  forwarded: ForwardedCall[];
  guardedChains: number[];
  receiptHashes: Hex[];
};

type SenderExpectations = {
  authMode: TransactionSender["authMode"];
  sponsored: boolean;
  supportsBatching: boolean;
  chainSource: "resolver" | "call";
  receipt: "none" | "always" | "canonical-only";
  revertedReceipt: true | string;
  /**
   * Whose limit ends a receipt wait: the caller's option, else 120 seconds (`default`), or
   * always the sender's own (`own`).
   */
  receiptWaitLimit: "caller-or-default" | "own";
  /** Stops waiting on a Safe's proposal hash, which no receipt ever follows. */
  safeProposal: true | string;
  /** Lets the person stop waiting for the wallet's answer (`signal`). */
  abandonsWalletAnswer: true | string;
  nonCanonicalHash: true | string;
  guardOrder: string[];
  omittedValue: bigint | undefined;
};

type SenderCase = {
  name: string;
  expectations: SenderExpectations;
  make: (scenario?: SenderScenario) => SenderHarness;
};

function sequence<T>(values: T[], fallback: T): () => T {
  return () => values.shift() ?? fallback;
}

const cases: SenderCase[] = [
  {
    name: "WalletSender",
    expectations: {
      authMode: "wallet",
      sponsored: false,
      supportsBatching: false,
      chainSource: "call",
      receipt: "canonical-only",
      revertedReceipt: true,
      receiptWaitLimit: "caller-or-default",
      safeProposal: true,
      abandonsWalletAnswer: true,
      nonCanonicalHash: true,
      guardOrder: ["chain", "safety", "send", "receipt"],
      omittedValue: undefined,
    },
    make: (scenario = {}) => {
      const trace: string[] = [];
      const forwarded: ForwardedCall[] = [];
      const guardedChains: number[] = [];
      const receiptHashes: Hex[] = [];
      const hashes = sequence(scenario.hashes ?? [], SECOND_TX_HASH);
      const deps = createFakeWagmiDeps({ receiptStatus: scenario.receiptStatus });
      deps.getAccount = () => ({
        address: "connectedAccount" in scenario ? scenario.connectedAccount : CONNECTED,
      });
      deps.ensureWalletChain.mockImplementation(async (chainId, _reason, beforeSwitch) => {
        // As the guard does for a wallet on another network.
        scenario.whileGuardReads?.();
        await beforeSwitch?.();
        trace.push("chain");
        guardedChains.push(chainId);
      });
      deps.assertWriteSafety.mockImplementation(async () => {
        trace.push("safety");
      });
      deps.writeContractAsync.mockImplementation(async (call) => {
        trace.push("send");
        forwarded.push({
          account: call.account,
          chainId: call.chainId,
          value: call.value,
          gas: call.gas,
        });
        if (scenario.transportFailure) throw scenario.transportFailure;
        await scenario.walletAnswerGate;
        return hashes() as `0x${string}`;
      });
      deps.readWalletAnswer.mockImplementation(async () => {
        if (scenario.walletAnswer === "unreadable") throw new Error("eth_getCode unavailable");
        return scenario.walletAnswer ?? "transaction";
      });
      deps.waitForTransactionReceipt.mockImplementation(async (_config, receipt) => {
        trace.push("receipt");
        receiptHashes.push(receipt.hash);
        if (scenario.receiptNeverComes) receiptThatNeverComes(receipt);
        return { status: scenario.receiptStatus ?? "success" };
      });
      return {
        sender: new WalletSender(deps.config, deps.writeContractAsync, undefined, {
          ...deps,
          estimateGas: async () => {
            trace.push("estimate");
            if (scenario.estimateFailure) throw scenario.estimateFailure;
            return 270_000n;
          },
        }),
        trace,
        forwarded,
        guardedChains,
        receiptHashes,
      };
    },
  },
  {
    name: "PasskeySender",
    expectations: {
      authMode: "passkey",
      sponsored: true,
      supportsBatching: false,
      chainSource: "resolver",
      receipt: "always",
      revertedReceipt: true,
      receiptWaitLimit: "own",
      safeProposal: "a passkey signs as its own smart account, never a Safe",
      abandonsWalletAnswer: "a passkey prompt is the browser's, closed there",
      nonCanonicalHash: "passkey mode confirms a UserOperation receipt",
      guardOrder: ["safety", "send", "receipt"],
      omittedValue: 0n,
    },
    make: (scenario = {}) => {
      const trace: string[] = [];
      const forwarded: ForwardedCall[] = [];
      const hashes = sequence(scenario.hashes ?? [], SECOND_TX_HASH);
      const client = createFakeSmartAccountClient();
      Object.assign(client, {
        prepareUserOperation: vi.fn(async () => {
          trace.push("estimate");
          if (scenario.estimateFailure) throw scenario.estimateFailure;
          return { ...fakePreparedUserOperation(client.account!.address), callGasLimit: 270_000n };
        }),
      });
      client.sendUserOperation.mockImplementation(async (call) => {
        // viem asks the account to sign before it broadcasts.
        const signer = (call as { account: NonNullable<typeof client.account> }).account;
        await signer.signUserOperation(fakePreparedUserOperation(signer.address));
        trace.push("send");
        const transaction = (call as { calls: Array<{ value?: bigint }> }).calls[0];
        forwarded.push({
          gas: (call as { callGasLimit?: bigint }).callGasLimit,
          clientChainId: client.chain?.id,
          value: transaction.value,
        });
        if (scenario.transportFailure) throw scenario.transportFailure;
        return hashes();
      });
      const receiptHashes: Hex[] = [];
      vi.mocked(client.waitForUserOperationReceipt).mockImplementation(async ({ hash }) => {
        trace.push("receipt");
        receiptHashes.push(hash);
        if (scenario.receiptNeverComes) throw new WaitForUserOperationReceiptTimeoutError({ hash });
        return {
          actualGasCost: 1n,
          actualGasUsed: 1n,
          entryPoint: client.account!.entryPoint.address,
          nonce: 0n,
          userOpHash: hash,
          sender: client.account!.address,
          success: scenario.receiptStatus !== "reverted",
          logs: [],
          receipt: {
            blockHash: SECOND_TX_HASH,
            blockNumber: 1n,
            contractAddress: null,
            cumulativeGasUsed: 1n,
            effectiveGasPrice: 1n,
            from: CONNECTED,
            gasUsed: 1n,
            logs: [],
            logsBloom: `0x${"0".repeat(512)}`,
            status: "success",
            to: client.account!.entryPoint.address,
            transactionHash: hash,
            transactionIndex: 0,
            type: "eip1559",
          },
        } satisfies Awaited<ReturnType<typeof client.waitForUserOperationReceipt>>;
      });
      const assertWriteSafety = vi.fn(async () => {
        trace.push("safety");
      });
      return {
        sender: new PasskeySender(client, {
          assertWriteSafety,
          resolveSmartAccountClient: async (chainId) => {
            client.chain = { ...client.chain!, id: chainId };
            return client;
          },
        }),
        trace,
        forwarded,
        guardedChains: [],
        receiptHashes,
      };
    },
  },
  {
    name: "EmbeddedSender",
    expectations: {
      authMode: "embedded",
      sponsored: false,
      supportsBatching: false,
      chainSource: "call",
      receipt: "always",
      revertedReceipt: true,
      receiptWaitLimit: "caller-or-default",
      safeProposal: "an embedded wallet is the app's own account, never a Safe",
      abandonsWalletAnswer: "an embedded wallet signs without a prompt to wait on",
      nonCanonicalHash: "embedded mode always waits for its wagmi receipt",
      guardOrder: ["chain", "safety", "send", "receipt"],
      omittedValue: undefined,
    },
    make: (scenario = {}) => {
      const trace: string[] = [];
      const forwarded: ForwardedCall[] = [];
      const guardedChains: number[] = [];
      const receiptHashes: Hex[] = [];
      const hashes = sequence(scenario.hashes ?? [], SECOND_TX_HASH);
      const deps = createFakeWagmiDeps({ receiptStatus: scenario.receiptStatus });
      deps.getAccount = () => ({
        address: "connectedAccount" in scenario ? scenario.connectedAccount : CONNECTED,
      });
      deps.ensureWalletChain.mockImplementation(async (chainId, _reason, beforeSwitch) => {
        // As the guard does for a wallet on another network.
        scenario.whileGuardReads?.();
        await beforeSwitch?.();
        trace.push("chain");
        guardedChains.push(chainId);
      });
      deps.assertWriteSafety.mockImplementation(async () => {
        trace.push("safety");
      });
      deps.writeContract.mockImplementation(async (_config, call) => {
        trace.push("send");
        forwarded.push({
          account: call.account as string | undefined,
          chainId: call.chainId as number,
          value: call.value as bigint | undefined,
          gas: call.gas as bigint | undefined,
        });
        if (scenario.transportFailure) throw scenario.transportFailure;
        return hashes();
      });
      deps.waitForTransactionReceipt.mockImplementation(async (_config, receipt) => {
        trace.push("receipt");
        receiptHashes.push(receipt.hash);
        if (scenario.receiptNeverComes) receiptThatNeverComes(receipt);
        return { status: scenario.receiptStatus ?? "success" };
      });
      return {
        sender: new EmbeddedSender(deps.config, undefined, {
          ...deps,
          estimateGas: async () => {
            trace.push("estimate");
            if (scenario.estimateFailure) throw scenario.estimateFailure;
            return 270_000n;
          },
        }),
        trace,
        forwarded,
        guardedChains,
        receiptHashes,
      };
    },
  },
];

const laws: ConformanceLaw<SenderCase>[] = [
  {
    name: "reserves callback gas above the transport estimate before asking for a signature",
    verify: async ({ make }) => {
      const { sender, forwarded, trace } = make();
      await sender.sendContractCall(
        createMockContractCall({ gasBuffer: 1_000_000n, gasHeadroomPercent: 10 })
      );
      expect(forwarded[0]?.gas).toBe(1_270_000n);
      expect(trace.indexOf("estimate")).toBeLessThan(trace.indexOf("send"));
    },
  },
  {
    name: "does not send or persist a broadcast intent when buffered estimation fails",
    verify: async ({ make }) => {
      const { sender, forwarded } = make({ estimateFailure: new Error("estimate unavailable") });
      const before = vi.fn();
      await expect(
        sender.sendContractCall(
          { ...createMockContractCall(), gasBuffer: 1_000_000n },
          { onBeforeBroadcast: before }
        )
      ).rejects.toThrow("estimate unavailable");
      expect(forwarded).toEqual([]);
      expect(before).not.toHaveBeenCalled();
    },
  },
  {
    name: "rejects a negative callback buffer before sending",
    verify: async ({ make }) => {
      const { sender, forwarded } = make();
      await expect(
        sender.sendContractCall({ ...createMockContractCall(), gasBuffer: -1n })
      ).rejects.toThrow("Invalid gas buffer");
      expect(forwarded).toEqual([]);
    },
  },

  {
    name: "reports its auth mode and capability flags",
    verify: ({ make, expectations }) => {
      const { sender } = make();
      expect(sender.authMode).toBe(expectations.authMode);
      expect(sender.supportsSponsorship).toBe(expectations.sponsored);
      expect(sender.supportsBatching).toBe(expectations.supportsBatching);
    },
  },
  {
    name: "returns a result with the sender sponsorship policy",
    verify: async ({ make, expectations }) => {
      const { sender } = make();
      await expect(sender.sendContractCall(createMockContractCall())).resolves.toEqual({
        hash: SECOND_TX_HASH,
        sponsored: expectations.sponsored,
      });
    },
  },
  {
    name: "sources chain identity from the intentional boundary",
    verify: async ({ make, expectations }) => {
      const explicit = make();
      await explicit.sender.sendContractCall(createMockContractCall({ chainId: 42161 }));
      const fallback = make();
      await fallback.sender.sendContractCall(createMockContractCall({ chainId: undefined }));

      if (expectations.chainSource === "resolver") {
        expect(explicit.forwarded[0]?.clientChainId).toBe(42161);
        expect(fallback.forwarded[0]?.clientChainId).toBe(11155111);
        expect(explicit.guardedChains).toEqual([]);
      } else {
        expect(explicit.guardedChains).toEqual([42161]);
        expect(fallback.guardedChains).toEqual([DEFAULT_CHAIN_ID]);
        expect(explicit.forwarded[0]?.chainId).toBe(42161);
        expect(fallback.forwarded[0]?.chainId).toBe(DEFAULT_CHAIN_ID);
      }
    },
  },
  {
    name: "runs safety guards before transport",
    verify: async ({ make, expectations }) => {
      const harness = make();
      await harness.sender.sendContractCall(createMockContractCall());
      expect(harness.trace).toEqual(expectations.guardOrder);
    },
  },
  {
    // An act can be prepared for minutes (uploads) before it is sent. A wallet
    // that took the connection over meanwhile must be refused before it is
    // asked to change network, not after. The guard asks at that moment.
    name: "has the guard ask who signs before the wallet changes network, and asks again after",
    applicable: ({ expectations }) =>
      expectations.chainSource === "call" || "a passkey send has no wallet network to guard",
    verify: async ({ make }) => {
      const owner = "0x1111111111111111111111111111111111111111";
      const harness = make();
      const assertOwnership = vi.fn(async () => {
        harness.trace.push("owner");
      });
      await harness.sender.sendContractCall(createMockContractCall(), { assertOwnership });
      expect(harness.trace.slice(0, 4)).toEqual(["owner", "chain", "safety", "owner"]);

      // The account is read last: one that changes while ownership is being
      // checked is still caught before the switch.
      const connection = { connectedAccount: owner } as SenderScenario;
      const takenOver = make(connection);
      await expect(
        takenOver.sender.sendContractCall(createMockContractCall({ account: owner }), {
          assertOwnership: async () => {
            connection.connectedAccount = "0x2222222222222222222222222222222222222222";
          },
        })
      ).rejects.toMatchObject({ code: "account_mismatch" });
      const disowned = make();
      await expect(
        disowned.sender.sendContractCall(createMockContractCall(), {
          assertOwnership: () => Promise.reject(new Error("submission-ownership-changed")),
        })
      ).rejects.toThrow("submission-ownership-changed");
      expect([takenOver.trace, disowned.trace]).toEqual([[], []]);
    },
  },
  {
    // A send belongs to one address: the one its call names, or else the one
    // connected when it starts. A wallet that takes the connection over after
    // that is asked neither to change network nor to sign.
    name: "pins a send that names no account to the address connected when it starts",
    applicable: ({ expectations }) =>
      expectations.chainSource === "call" || "a passkey send signs as its own smart account",
    verify: async ({ make }) => {
      const owner = "0x1111111111111111111111111111111111111111";
      const steady = make({ connectedAccount: owner });
      await steady.sender.sendContractCall(createMockContractCall());
      expect(steady.forwarded[0]?.account).toBe(owner);

      const connection: SenderScenario = {
        connectedAccount: owner,
        whileGuardReads: () => {
          connection.connectedAccount = "0x2222222222222222222222222222222222222222";
        },
      };
      const takenOver = make(connection);
      await expect(
        takenOver.sender.sendContractCall(createMockContractCall())
      ).rejects.toMatchObject({ code: "account_mismatch" });
      expect(takenOver.trace).toEqual([]);

      // Started with no wallet connected, a send is for nobody. It is refused
      // there, so a wallet that connects a moment later cannot sign it.
      const nobody = make({ connectedAccount: undefined });
      await expect(nobody.sender.sendContractCall(createMockContractCall())).rejects.toThrow(
        "Connector not connected"
      );
      expect(nobody.trace).toEqual([]);
    },
  },
  {
    name: "reports the send intent once, after its guards and before the transport sends",
    verify: async ({ make }) => {
      const harness = make();
      const onBeforeBroadcast = vi.fn(async () => {
        harness.trace.push("intent");
      });
      await harness.sender.sendContractCall(createMockContractCall(), { onBeforeBroadcast });
      expect(onBeforeBroadcast).toHaveBeenCalledOnce();
      const intent = harness.trace.indexOf("intent");
      expect(intent).toBe(harness.trace.indexOf("send") - 1);
    },
  },
  {
    name: "preserves omitted and explicit values",
    verify: async ({ make, expectations }) => {
      const omitted = make();
      await omitted.sender.sendContractCall(createMockContractCall({ value: undefined }));
      const payable = make();
      await payable.sender.sendContractCall(createMockContractCall({ value: 123n }));
      expect(omitted.forwarded[0]?.value).toBe(expectations.omittedValue);
      expect(payable.forwarded[0]?.value).toBe(123n);
    },
  },
  {
    name: "uses the declared receipt policy",
    verify: async ({ make, expectations }) => {
      const harness = make();
      await harness.sender.sendContractCall(createMockContractCall());
      expect(harness.receiptHashes).toHaveLength(expectations.receipt === "none" ? 0 : 1);
    },
  },
  {
    name: "rejects reverted receipts",
    applicable: ({ expectations }) => expectations.revertedReceipt,
    verify: async ({ make }) => {
      const { sender } = make({ receiptStatus: "reverted" });
      await expect(sender.sendContractCall(createMockContractCall())).rejects.toThrow(/reverted/i);
    },
  },
  {
    // The send went out, so a receipt that outlasts the limit never reads as a failure: the
    // caller's record of the broadcast confirms it later (PRD-1550).
    name: "ends a receipt wait at its limit, after the broadcast is reported",
    verify: async ({ make, expectations }) => {
      const own = expectations.receiptWaitLimit === "own";
      const harness = make({ receiptNeverComes: true });
      const onBroadcastReference = vi.fn(async () => {
        harness.trace.push("broadcast");
      });
      const sent = harness.sender.sendContractCall(createMockContractCall(), {
        onBroadcastReference,
        receiptWaitLimitMs: 30_000,
      });
      await expect(sent).rejects.toBeInstanceOf(ReceiptWaitLimitError);
      // A transaction's wait names the transaction still confirming; a UserOperation's names none.
      await expect(sent).rejects.toMatchObject(
        own ? { limitMs: 120_000 } : { limitMs: 30_000, hash: SECOND_TX_HASH }
      );
      expect(harness.trace.slice(-2)).toEqual(["broadcast", "receipt"]);

      const unstated = make({ receiptNeverComes: true });
      if (own) {
        // A caller that asked for no limit keeps the sender's own timeout, which error copy
        // reads as a timeout rather than an unknown failure.
        await expect(unstated.sender.sendContractCall(createMockContractCall())).rejects.toThrow(
          WaitForUserOperationReceiptTimeoutError
        );
        return;
      }

      // A caller that names no limit gets the sender's own: no receipt wait is open-ended (PRD-1551).
      const unstatedSend = unstated.sender.sendContractCall(createMockContractCall());
      await expect(unstatedSend).rejects.toBeInstanceOf(ReceiptWaitLimitError);
      await expect(unstatedSend).rejects.toMatchObject({ limitMs: 120_000, hash: SECOND_TX_HASH });
    },
  },
  {
    // Safe{Wallet} answers with its proposal's 32-byte hash. It looks like a transaction's, but
    // no receipt ever follows: the proposal waits for the Safe's owners (PRD-1551, PRD-1262 walk).
    name: "stops at a Safe proposal and says it waits for the Safe's signers",
    applicable: ({ expectations }) => expectations.safeProposal,
    verify: async ({ make }) => {
      const proposal = make({ walletAnswer: "safe-proposal" });
      const onBroadcastReference = vi.fn(async () => undefined);
      const onAwaiting = vi.fn();
      await expect(
        proposal.sender.sendContractCall(createMockContractCall(), {
          onBroadcastReference,
          onAwaiting,
        })
      ).resolves.toEqual({
        hash: SECOND_TX_HASH,
        sponsored: false,
        confirmation: "pending",
        awaiting: "safe-signers",
      });
      expect(proposal.receiptHashes).toEqual([]);
      // A caller that keeps only the hash still learns the act waits on the Safe.
      expect(onAwaiting).toHaveBeenCalledWith("safe-signers");
      // Kept on record as any answer is, so a later read can find what the Safe ran.
      expect(onBroadcastReference).toHaveBeenCalledWith({
        kind: "transaction",
        hash: SECOND_TX_HASH,
      });

      // Reads that cannot tell leave it a transaction, waited on within its limit.
      const unreadable = make({ walletAnswer: "unreadable" });
      await expect(unreadable.sender.sendContractCall(createMockContractCall())).resolves.toEqual({
        hash: SECOND_TX_HASH,
        sponsored: false,
      });
      expect(unreadable.receiptHashes).toEqual([SECOND_TX_HASH]);
    },
  },
  {
    // After 20 seconds the act offers Cancel (PRD-1551). The wallet may still hold the request,
    // so stopping never pretends nothing was sent: a late answer is still reported.
    name: "lets the person stop waiting for the wallet's answer, and reports a late one",
    applicable: ({ expectations }) => expectations.abandonsWalletAnswer,
    verify: async ({ make }) => {
      let answer!: () => void;
      const harness = make({
        walletAnswerGate: new Promise<void>((resolve) => {
          answer = resolve;
        }),
      });
      const cancel = new AbortController();
      const onBroadcastReference = vi.fn(async () => undefined);
      const onBroadcast = vi.fn(async () => undefined);
      const sent = harness.sender.sendContractCall(createMockContractCall(), {
        signal: cancel.signal,
        onBroadcastReference,
        onBroadcast,
      });
      await vi.waitFor(() => expect(harness.trace).toContain("send"));
      cancel.abort();
      await expect(sent).rejects.toBeInstanceOf(WalletAnswerAbandonedError);
      expect(onBroadcast).not.toHaveBeenCalled();

      answer();
      await vi.waitFor(() => expect(onBroadcast).toHaveBeenCalledWith(SECOND_TX_HASH));
      expect(onBroadcastReference).toHaveBeenCalledWith({
        kind: "transaction",
        hash: SECOND_TX_HASH,
      });
      expect(harness.receiptHashes).toEqual([]);

      // Stopped before the wallet is asked: it is never asked, and no intent is recorded.
      const early = make();
      const stopped = new AbortController();
      stopped.abort();
      const onBeforeBroadcast = vi.fn(async () => undefined);
      await expect(
        early.sender.sendContractCall(createMockContractCall(), {
          signal: stopped.signal,
          onBeforeBroadcast,
        })
      ).rejects.toBeInstanceOf(WalletRequestCancelledError);
      expect(early.trace).toEqual([]);
      expect(onBeforeBroadcast).not.toHaveBeenCalled();

      const preparing = make();
      const during = new AbortController();
      const request = preparing.sender.sendContractCall(createMockContractCall(), {
        signal: during.signal,
        onBeforeBroadcast: async () => {
          await Promise.resolve();
          during.abort();
        },
      });
      await expect(request).rejects.toBeInstanceOf(WalletRequestCancelledError);
      expect(preparing.trace).not.toContain("send");
    },
  },
  {
    name: "passes through a non-canonical wallet hash without waiting",
    applicable: ({ expectations }) => expectations.nonCanonicalHash,
    verify: async ({ make }) => {
      const harness = make({ hashes: [NON_CANONICAL_HASH] });
      await expect(harness.sender.sendContractCall(createMockContractCall())).resolves.toEqual({
        hash: NON_CANONICAL_HASH,
        sponsored: false,
        confirmation: "pending",
      });
      expect(harness.receiptHashes).toEqual([]);
    },
  },
  {
    // A passkey's operation is signed before the transport has it, so a failure there leaves it
    // unconfirmed, with the failure as its cause.
    name: "propagates transport failures",
    verify: async ({ make, expectations }) => {
      const failure = new Error("sender transport failed");
      const { sender } = make({ transportFailure: failure, receiptNeverComes: true });
      const sent = sender.sendContractCall(createMockContractCall());
      if (expectations.authMode === "passkey") {
        await expect(sent).rejects.toBeInstanceOf(TransactionConfirmationPendingError);
        await expect(sent).rejects.toMatchObject({ cause: failure });
      } else await expect(sent).rejects.toThrow("sender transport failed");
    },
  },
];

describeConformance("TransactionSender conformance", cases, laws);

/** Every class in Shared's source that implements `TransactionSender`. */
function sendersInSource(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory())
      return entry.name === "__tests__" || entry.name === "node_modules"
        ? []
        : sendersInSource(path);
    if (!/\.tsx?$/.test(entry.name) || /\.(test|stories)\.tsx?$/.test(entry.name)) return [];
    return [
      ...readFileSync(path, "utf8").matchAll(
        /class (\w+)[^{]*\bimplements\b[^{]*\bTransactionSender\b/g
      ),
    ].map((match) => match[1]);
  });
}

describe("TransactionSender roster", () => {
  // A new sender has to meet these laws too, its receipt limit among them (PRD-1551).
  it("holds every sender in Shared to the conformance laws", () => {
    const senders = sendersInSource(resolve(__dirname, "../../.."));
    expect(senders.sort()).toEqual(cases.map(({ name }) => name).sort());
  });
});
