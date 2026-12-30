/**
 * Passkey Transaction Sender
 *
 * Persists the UserOperation identity before waiting for execution. Only an
 * explicitly successful operation establishes the returned transaction hash.
 *
 * @module modules/transactions/passkey-sender
 */

import type { SmartAccountClient } from "permissionless";
import { decodeFunctionData, encodeFunctionData, parseAbi, type Hex } from "viem";
import type { SmartAccountClientResolver } from "../../types/auth";
import {
  assertSmartAccountClient,
  assertSmartAccountClientResolverActive,
  SmartAccountClientError,
} from "../auth/smartAccountClientResolver";
import { getUserOperationHash } from "viem/account-abstraction";
import { logger } from "../app/logger";
import {
  isReceiptOf,
  operationSucceeded,
  refusedByBundler,
  UNANSWERED_SEND_WAIT_MS,
  unansweredSend,
} from "./confirmation";
import { needsGasHeadroom, withGasHeadroom } from "./gas-headroom";
import { assertLocalArbitrumForkSmartAccountsDisabled } from "./local-fork-safety";
import { pendingReceiptError } from "./receipt-wait";
import {
  assertTypedDataChain,
  TransactionRevertedError,
  type AtomicBatchOptions,
  type BroadcastConfirmation,
  type BroadcastReference,
  type AccountTypedDataRequest,
  type ContractCall,
  type TransactionSender,
  type TransactionSendOptions,
  type TxResult,
} from "./types";
import { TX_RECEIPT_TIMEOUT_MS } from "../../utils/blockchain/polling";
import {
  assertBatchCapabilityKnown,
  atomicBatchTxResult,
  BatchNotSubmittedError,
  type BatchBudget,
  type BatchCapability,
  type BatchExecution,
  type BatchReference,
  type BatchScope,
  type BatchSendOptions,
} from "./batch-types";
import { prepareBatch } from "./prepared-batch";
import { assertBatchCalls, quoteUserOperation } from "./batch-budget";
import { type AtomicBatchAction, isBatchEnabled } from "./batch-enablement";
import type { SmartAccountProfileId } from "../auth/account-profile";

interface PasskeySenderDeps {
  resolveSmartAccountClient?: SmartAccountClientResolver | null;
  assertWriteSafety?: () => Promise<void>;
  /** What the enablement list is keyed by. Without it, this sender groups nothing for a caller. */
  accountProfile?: SmartAccountProfileId | null;
}

export class PasskeySender implements TransactionSender {
  readonly supportsSponsorship = true;
  readonly supportsBatching = false;
  readonly authMode = "passkey" as const;
  readonly accountProfile: SmartAccountProfileId | null;

  assertOwnership?: TransactionSender["assertOwnership"];

  private client: SmartAccountClient;
  private deps: PasskeySenderDeps;

  constructor(smartAccountClient: SmartAccountClient, deps?: PasskeySenderDeps) {
    this.client = smartAccountClient;
    this.deps = deps ?? {
      assertWriteSafety: async () => assertLocalArbitrumForkSmartAccountsDisabled(),
    };
    this.deps.assertWriteSafety ??= async () => assertLocalArbitrumForkSmartAccountsDisabled();
    this.accountProfile = this.deps.accountProfile ?? null;
  }

  async signTypedData(
    request: AccountTypedDataRequest,
    options: TransactionSendOptions = {}
  ): Promise<Hex> {
    assertTypedDataChain(request);
    if (!this.deps.resolveSmartAccountClient)
      throw new SmartAccountClientError("resolver_unavailable");
    const client = await this.deps.resolveSmartAccountClient(request.chainId);
    assertSmartAccountClient(client, request.chainId, this.client.account!.address);
    assertSmartAccountClient(client, request.chainId, request.account);
    const assertSigner = async () => {
      assertSmartAccountClientResolverActive(this.deps.resolveSmartAccountClient);
      await options.assertOwnership?.();
    };
    await assertSigner();
    // The account owns Kernel's ERC-1271 signature wrapping; an EOA cannot sign for it.
    const signature = await client.account!.signTypedData(request.data);
    await assertSigner();
    return signature;
  }

  async sendContractCall(
    call: ContractCall,
    options: TransactionSendOptions = {}
  ): Promise<TxResult> {
    return this.executeCalls([call], options);
  }

  private async executeCalls(
    calls: readonly ContractCall[],
    options: TransactionSendOptions,
    atomic = false
  ): Promise<TxResult> {
    const call = calls[0];
    await this.deps.assertWriteSafety?.();

    const chainId = call.chainId ?? this.client.chain?.id;
    if (chainId === undefined) throw new SmartAccountClientError("chain_mismatch");
    if (call.chainId !== undefined && !this.deps.resolveSmartAccountClient) {
      throw new SmartAccountClientError("resolver_unavailable");
    }
    const client = this.deps.resolveSmartAccountClient
      ? await this.deps.resolveSmartAccountClient(chainId)
      : this.client;
    if (!this.client.account) throw new SmartAccountClientError("address_mismatch");
    assertSmartAccountClient(client, chainId, this.client.account.address);
    if (call.account) assertSmartAccountClient(client, chainId, call.account);

    for (const current of calls) {
      if (
        (current.chainId !== undefined && current.chainId !== chainId) ||
        (current.account && current.account.toLowerCase() !== client.account!.address.toLowerCase())
      )
        throw new Error("batch-scope-mismatch");
    }
    const encoded = calls.map((current) => ({
      to: current.address as Hex,
      value: current.value ?? 0n,
      data: encodeFunctionData({
        abi: current.abi,
        functionName: current.functionName,
        args: current.args,
      }),
    }));

    if (atomic) {
      const data = await client.account!.encodeCalls(encoded);
      const decoded = decodeFunctionData({
        abi: parseAbi(["function execute(bytes32 mode, bytes executionCalldata) payable"]),
        data,
      });
      const expected = calls.length > 1 ? `0x0100${"00".repeat(30)}` : `0x${"00".repeat(32)}`;
      if (decoded.args[0].toLowerCase() !== expected) throw new Error("batch-atomic-unavailable");
    }
    // A call that asks for headroom gets it on the bundler's call gas; the bundler sizes any other.
    const callGasLimit = calls.some(needsGasHeadroom)
      ? withGasHeadroom(
          (await client.prepareUserOperation({ account: client.account!, calls: encoded }))
            .callGasLimit,
          calls
        )
      : undefined;
    assertSmartAccountClientResolverActive(this.deps.resolveSmartAccountClient);
    await options.assertOwnership?.();
    // Set once the operation is signed and its intent recorded: from here it may reach the network.
    let signed: BroadcastReference | undefined;
    let operationHash: Hex;
    // The bundler never answered the send, so only a receipt can say whether it took the operation.
    let unanswered: ReturnType<typeof unansweredSend> | undefined;
    try {
      operationHash = await client.sendUserOperation({
        account: this.reportingAccount(client, options, (reference) => (signed = reference)),
        calls: encoded,
        ...(callGasLimit !== undefined ? { callGasLimit } : {}),
      });
    } catch (error) {
      if (!signed || refusedByBundler(error)) throw error;
      operationHash = signed.hash;
      unanswered = unansweredSend(signed, error);
    }
    const reference = { kind: "user-operation", hash: operationHash, chainId } as const;
    const accepted = async () => options.onBroadcastReference?.(reference);
    if (!unanswered) await accepted();
    // The operation went out. A lost receipt leaves it pending with no transaction hash yet.
    // Keep the timeout type for callers that distinguish the receipt wait limit.
    const ownLimitMs = options.receiptWaitLimitMs ? TX_RECEIPT_TIMEOUT_MS : undefined;
    const receipt = await client
      .waitForUserOperationReceipt({
        hash: operationHash,
        timeout: unanswered ? UNANSWERED_SEND_WAIT_MS : TX_RECEIPT_TIMEOUT_MS,
      })
      .catch((error: unknown) => {
        throw unanswered ?? pendingReceiptError(error, ownLimitMs);
      });
    if (!isReceiptOf(receipt, operationHash, client.account!.address))
      throw unanswered ?? new Error("UserOperation receipt does not match the submitted operation");
    // The receipt proves the bundler took it, so a record that fails here never reads as unsent.
    if (unanswered)
      await accepted().catch((cause) => Promise.reject(unansweredSend(reference, cause)));
    if (!operationSucceeded(receipt, client.account!.address))
      throw new TransactionRevertedError(operationHash, "UserOperation execution reverted");
    const hash = receipt.receipt.transactionHash;
    await options.onBroadcast?.(hash);

    logger.debug("Passkey transaction sent", {
      source: "PasskeySender",
      functionName: call.functionName,
      address: call.address,
      hash,
    });

    return { hash, sponsored: true };
  }

  /**
   * viem prepares the operation (estimation and sponsorship), asks the account
   * to sign it, and then broadcasts. Wrapping the signature is the one seam
   * between an approved prompt and the network: a declined prompt or a refused
   * sponsorship throws before `onBeforeBroadcast` runs.
   */
  private reportingAccount(
    client: SmartAccountClient,
    options: TransactionSendOptions,
    onSigned: (reference: BroadcastReference | undefined) => void
  ) {
    const account = client.account!;
    const clientChainId = client.chain?.id;
    const signUserOperation: typeof account.signUserOperation = async (userOperation) => {
      const operation = { ...userOperation, sender: userOperation.sender ?? account.address };
      // Both quotes run before viem can send, so a refusal proves the operation was not sent.
      const quote = (quoted: typeof operation) => {
        if (!options.batchBudget) return;
        try {
          quoteUserOperation(quoted, options.batchBudget);
        } catch (error) {
          throw new BatchNotSubmittedError(error);
        }
      };
      quote(operation);
      const signature = await account.signUserOperation(userOperation);
      // Quoted again with the signature the bundler will carry in place of the stub.
      quote({ ...operation, signature });
      // A WebAuthn prompt can outlive the session that opened it. Check again
      // at the last point before viem can submit the signed operation.
      assertSmartAccountClientResolverActive(this.deps.resolveSmartAccountClient);
      await options.assertOwnership?.();
      const chainId = userOperation.chainId ?? clientChainId;
      const reference: BroadcastReference | undefined =
        chainId === undefined
          ? undefined
          : {
              kind: "user-operation",
              chainId,
              // Hashed the way the account signs it, so it matches the bundler's return.
              hash: getUserOperationHash({
                chainId,
                entryPointAddress: account.entryPoint.address,
                entryPointVersion: account.entryPoint.version,
                userOperation: {
                  ...userOperation,
                  sender: userOperation.sender ?? account.address,
                  signature,
                } as Parameters<typeof getUserOperationHash>[0]["userOperation"],
              }),
            };
      await options.onBeforeBroadcast?.(reference);
      onSigned(reference);
      return signature;
    };
    // The account's own methods read shared state through `this`, so every
    // other lookup falls through to the real account.
    return Object.create(account, {
      signUserOperation: { value: signUserOperation, enumerable: true },
    }) as typeof account;
  }

  async reconcileBroadcast(reference: BroadcastReference): Promise<BroadcastConfirmation> {
    if (reference.kind !== "user-operation") return { status: "unresolved" };
    try {
      const chainId = reference.chainId ?? this.client.chain?.id;
      if (chainId === undefined) return { status: "unresolved" };
      const client = this.deps.resolveSmartAccountClient
        ? await this.deps.resolveSmartAccountClient(chainId)
        : this.client;
      assertSmartAccountClient(client, chainId, this.client.account!.address);
      const receipt = await client.getUserOperationReceipt({ hash: reference.hash });
      if (!receipt) return { status: "unresolved" };
      if (!isReceiptOf(receipt, reference.hash, client.account!.address))
        return { status: "unresolved" };
      return operationSucceeded(receipt, client.account!.address)
        ? { status: "confirmed", transactionHash: receipt.receipt.transactionHash }
        : { status: "reverted" };
    } catch {
      return { status: "unresolved" };
    }
  }

  async preflightBatch(calls: readonly ContractCall[], budget: BatchBudget) {
    assertBatchCalls(calls, budget);
    const account = calls[0].account ?? this.client.account!.address;
    const chainId = calls[0].chainId ?? this.client.chain!.id;
    await this.assertOwnership?.(account, chainId);
    const client = this.deps.resolveSmartAccountClient
      ? await this.deps.resolveSmartAccountClient(chainId)
      : this.client;
    assertSmartAccountClient(client, chainId, account);
    const request = await client.prepareUserOperation({
      account: client.account!,
      calls: calls.map((call) => ({
        to: call.address as Hex,
        value: call.value ?? 0n,
        data: encodeFunctionData({
          abi: call.abi,
          functionName: call.functionName,
          args: call.args,
        }),
      })),
    });
    await this.assertOwnership?.(account, chainId);
    // Quoted at the call gas the send will ask for.
    return quoteUserOperation(
      { ...request, callGasLimit: withGasHeadroom(request.callGasLimit, calls) },
      budget
    );
  }

  async getBatchCapability(scope: BatchScope): Promise<BatchCapability> {
    try {
      await this.assertOwnership?.(scope.account, scope.chainId);
      const client = this.deps.resolveSmartAccountClient
        ? await this.deps.resolveSmartAccountClient(scope.chainId)
        : this.client;
      assertSmartAccountClient(client, scope.chainId, scope.account);
      assertSmartAccountClientResolverActive(this.deps.resolveSmartAccountClient);
      const encoded = await client.account!.encodeCalls([
        { to: scope.account as Hex, data: "0x" as Hex, value: 0n },
        { to: scope.account as Hex, data: "0x" as Hex, value: 0n },
      ]);
      const decoded = decodeFunctionData({
        abi: parseAbi(["function execute(bytes32 mode, bytes executionCalldata) payable"]),
        data: encoded,
      });
      // ERC-7579: batch call type 01, default (revert-on-failure) execution type 00.
      return {
        ...scope,
        atomic:
          decoded.args[0].toLowerCase() === `0x0100${"00".repeat(30)}`
            ? "supported"
            : "unsupported",
      };
    } catch {
      return { ...scope, atomic: "unknown" };
    }
  }

  /** These run before a batch can reach the bundler, so a refusal here proves it was not sent. */
  private async assertBatchSendable(calls: readonly ContractCall[], budget: BatchBudget) {
    try {
      assertBatchCalls(calls, budget);
      const account = calls[0]?.account ?? this.client.account?.address;
      const chainId = calls[0]?.chainId ?? this.client.chain?.id;
      if (!account || chainId === undefined || calls.length === 0)
        throw new Error("batch-invalid-intent");
      prepareBatch({
        id: "passkey-check",
        domain: "transport",
        account,
        chainId,
        mode: "atomic",
        items: calls.map((call, index) => ({ id: String(index), call })),
      });
      const capability = await this.getBatchCapability({ account, chainId });
      assertBatchCapabilityKnown(capability);
      if (capability.atomic !== "supported") throw new Error("batch-atomic-unavailable");
      return { account, chainId };
    } catch (error) {
      throw new BatchNotSubmittedError(error);
    }
  }

  async submitAtomicBatch(
    calls: readonly ContractCall[],
    options: BatchSendOptions = {}
  ): Promise<BatchExecution> {
    if (!options.batchBudget) throw new BatchNotSubmittedError(new Error("batch-budget-required"));
    const { account, chainId } = await this.assertBatchSendable(calls, options.batchBudget);
    let reference: BatchReference | undefined;
    let beforeBroadcastFailed = false;
    let accepted = false;
    try {
      const result = await this.executeCalls(
        calls,
        {
          ...options,
          assertOwnership: async () => {
            await this.assertOwnership?.(account, chainId);
            await options.assertOwnership?.();
          },
          onBeforeBroadcast: async (broadcast) => {
            try {
              if (broadcast) reference = { ...broadcast, account, chainId };
              await options.onBeforeBroadcast?.(broadcast);
            } catch (error) {
              beforeBroadcastFailed = true;
              throw error;
            }
          },
          // Only the bundler's answer proves the send was accepted; signing does not.
          onBroadcastReference: async (broadcast) => {
            accepted = true;
            const batch = { ...broadcast, account, chainId };
            reference = batch;
            await options.onBatchReference?.(batch);
            await options.onBroadcastReference?.(broadcast);
          },
        },
        true
      );
      return {
        status: "confirmed",
        reference,
        receipts: [{ transactionHash: result.hash, status: "success" }],
        sponsored: true,
      };
    } catch (error) {
      // A bundler that refused the signed batch never took it, as a single send's refusal says.
      if (!reference || beforeBroadcastFailed || (!accepted && refusedByBundler(error)))
        throw error instanceof BatchNotSubmittedError ? error : new BatchNotSubmittedError(error);
      return {
        status: error instanceof TransactionRevertedError ? "reverted" : "unresolved",
        reference,
        receipts: [],
        sponsored: true,
      };
    }
  }

  async reconcileBatch(reference: BatchReference): Promise<BatchExecution> {
    const unresolved: BatchExecution = {
      status: "unresolved",
      reference,
      receipts: [],
      sponsored: true,
    };
    if (
      reference.kind !== "user-operation" ||
      reference.account.toLowerCase() !== this.client.account?.address.toLowerCase()
    )
      return unresolved;
    await this.assertOwnership?.(reference.account, reference.chainId);
    const outcome = await this.reconcileBroadcast(reference);
    return outcome.status === "confirmed"
      ? {
          status: "confirmed",
          reference,
          receipts: [{ transactionHash: outcome.transactionHash, status: "success" }],
          sponsored: true,
        }
      : { ...unresolved, status: outcome.status };
  }

  /** Callers probe for this, so an action nobody has listed still sends one call at a time. */
  async canSendAtomicBatch(chainId: number, action?: AtomicBatchAction): Promise<boolean> {
    const account = this.client.account?.address;
    const profile = this.accountProfile;
    if (!account || !profile || !action) return false;
    if (!isBatchEnabled({ action, rail: "passkey", profile, chainId })) return false;
    return (await this.getBatchCapability({ account, chainId })).atomic === "supported";
  }

  /** The send a caller shares with a wallet. A passkey's also needs `batchBudget`. */
  async sendAtomicBatch(
    calls: ContractCall[],
    { onAccepted, onNeverSent, ...options }: AtomicBatchOptions = {}
  ): Promise<TxResult> {
    let execution: BatchExecution;
    try {
      execution = await this.submitAtomicBatch(calls, {
        ...options,
        onBroadcastReference: async (reference) => {
          await options.onBroadcastReference?.(reference);
          await onAccepted?.();
        },
      });
    } catch (error) {
      if (error instanceof BatchNotSubmittedError) {
        onNeverSent?.();
        throw error.cause;
      }
      throw error;
    }
    return atomicBatchTxResult(execution);
  }
}
