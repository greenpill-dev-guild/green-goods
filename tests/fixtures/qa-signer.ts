// The QA signer handles lane B writes and the scoped ADM-067 withdrawal. It lives in the
// test process; the page's QA wallet asks it to send and never sees a key. Each key comes from the
// secret the run is given (GREEN_GOODS_QA_KEY_<ROLE>), is taken out of the environment before any
// browser starts, and is never written or printed.
//
// Nothing is signed without Afo's private approval file (GREEN_GOODS_QA_APPROVAL). Before a case's
// first upload or queue admission, `authorize` checks the case's target against it and names the
// contracts the case may call; before each broadcast, `sendTransaction` refuses any other contract
// and any value, checks the real fee, claims the broadcast in the ledger, signs, sends and
// reconciles the claim with the hash. ADM-067 also checks the registered vault and exact calldata. A case signs
// typed data only when its approval names the contract and primary type (`signTypedData`). A broadcast that certainly did not leave is
// reconciled as nothing sent; one whose fate is unknown stays unreconciled, so later jobs are
// refused until a person checks the chain (tests/fixtures/production-qa-guard.ts).
import { readFileSync } from "node:fs";
import {
  type Address,
  BaseError,
  type Chain,
  createPublicClient,
  createWalletClient,
  getAddress,
  type Hex,
  http,
  isAddress,
  isHex,
  keccak256,
  RpcRequestError,
} from "viem";
import { type PrivateKeyAccount, privateKeyToAccount } from "viem/accounts";
import * as chains from "viem/chains";
import {
  type Approval,
  type ApprovedCase,
  approvedSignature,
  assertApprovalCurrent,
  claimBroadcast,
  GuardRefusal,
  type Observed,
  preflight,
  reconcileBroadcast,
  previousWithdrawalHash,
  recordSignedWithdrawal,
  WITHDRAWAL_ID,
} from "./production-qa-guard";

import {
  WITHDRAWAL_FEE_CAP,
  approvedWithdrawalVault,
  checkWithdrawalPosition,
  withdrawalCall,
  withdrawalRoute,
  verifyWithdrawalReceipt,
} from "./qa-withdrawal";

import { matchesJoinProof, type JoinIntent } from "./qa-join-proof";
import { matchesProfileAvatar, type ProfileAvatarAction } from "./qa-profile-avatar";

export type SignerRole = "steward" | "gardener" | "evaluator";

export const QA_KEY_ENV: Record<SignerRole, string> = {
  steward: "GREEN_GOODS_QA_KEY_STEWARD",
  gardener: "GREEN_GOODS_QA_KEY_GARDENER",
  evaluator: "GREEN_GOODS_QA_KEY_EVALUATOR",
};

export const QA_APPROVAL_ENV = "GREEN_GOODS_QA_APPROVAL";

/**
 * The gas a case's broadcast is assumed to need when `authorize` runs, before the transaction
 * exists: today's fee for this much gas must fit the approved cap. The real fee is checked again
 * before signing.
 */
const AUTHORIZE_GAS = 1_000_000n;

/**
 * Takes the QA wallets' keys out of the environment, so the browser and its helpers never inherit
 * them. A role without a key is left out; a malformed key fails, naming the role, never the value.
 */
export function takeQaKeys(
  env: NodeJS.ProcessEnv = process.env
): Partial<Record<SignerRole, PrivateKeyAccount>> {
  const accounts: Partial<Record<SignerRole, PrivateKeyAccount>> = {};
  for (const [role, name] of Object.entries(QA_KEY_ENV) as [SignerRole, string][]) {
    const raw = env[name]?.trim();
    delete env[name];
    if (!raw) continue;
    const key = raw.startsWith("0x") ? raw : `0x${raw}`;
    if (!isHex(key) || key.length !== 66) {
      throw new Error(`The QA ${role} key is not a 32-byte hex private key`);
    }
    accounts[role] = privateKeyToAccount(key);
  }
  return accounts;
}

/** Reads Afo's approval file. Errors name what is missing, never a value. */
export function loadApproval(path: string): Approval {
  let approval: Approval;
  try {
    approval = JSON.parse(readFileSync(path, "utf8")) as Approval;
  } catch {
    throw new Error("The QA approval file cannot be read as JSON");
  }
  if (typeof approval.id !== "string" || !approval.id || !Array.isArray(approval.cases)) {
    throw new Error("The QA approval file has no id or no cases");
  }
  return approval;
}

/** The chain a write case signs on, from viem's chain list. */
function chainById(chainId: number): Chain {
  const chain = Object.values(chains).find(
    (candidate) => (candidate as { id?: unknown }).id === chainId
  ) as Chain | undefined;
  if (!chain) throw new Error(`No chain is known for id ${chainId}`);
  return chain;
}

/** Where a write case runs, and what it writes to. */
export interface WriteTarget {
  signerRole?: SignerRole;
  caseId: string;
  machine: string;
  chainId: number;
  /** The claim ledger: kept between runs, one per environment. */
  ledgerDir: string;
  jobId: string;
  approval: Approval;
}

/** What the page shows just before a write: its origin and the garden it writes to. */
export type Observe = () => Promise<{ origin: string; gardenAddress: string }>;

/** A transaction the page asked the wallet to send (eth_sendTransaction's first parameter). */
export interface SendRequest {
  from?: string;
  to?: string;
  data?: string;
  value?: string;
  gas?: string;
  chainId?: string | number;
}

/** A URL's origin, or "null" for one without (about:blank, a data: or malformed URL). */
export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "null";
  }
}

/** An EIP-712 domain's chain id as a number (number, bigint, decimal or hex string), or undefined. */
function chainIdOf(value: unknown): number | undefined {
  let id: bigint | undefined;
  if (typeof value === "number" && Number.isSafeInteger(value)) id = BigInt(value);
  else if (typeof value === "bigint") id = value;
  else if (typeof value === "string" && /^(0x[0-9a-f]+|[0-9]+)$/i.test(value)) id = BigInt(value);
  if (id === undefined || id <= 0n || id > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return Number(id);
}

/** A send the wallet refuses: the page gets it as an EIP-1193 error with this code. */
export class SendRefused extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message);
    this.name = "SendRefused";
  }
}

/**
 * The next nonce each QA account sends with, by chain, kept for this process. A public node can
 * answer the previous count for a moment after a broadcast (ADM-050 and ADM-179 lost their second
 * send to that), so a send uses the larger of the node's pending count and this. It moves on only
 * once a broadcast is known: a send the node refused, or one whose fate is unknown, leaves it, as a
 * nonce skipped past a send that never arrived would hold up every later one.
 */
const NEXT_NONCE = new Map<string, number>();
/** Each account's sends wait for one another, so two can never read the same next nonce. */
const SENDING = new Map<string, Promise<unknown>>();

export class QaSigner {
  /** Hashes broadcast in this case, in order. */
  readonly sent: Hex[] = [];
  /** Signatures made in this case besides its sends, for its receipt. */
  readonly signed: string[] = [];
  private authorized = false;
  private joinProof?: JoinIntent;
  /** The profile photo messages this case may still sign, in order. */
  private profileAvatar: ProfileAvatarAction[] = [];
  cancelledJoinProofs = 0;
  private approvedCase: ApprovedCase | undefined;
  private contracts = new Set<Address>();
  private calldata: string[] = [];
  private acceptsCall?: (data: Hex) => boolean | Promise<boolean>;
  private readonly chain: Chain;
  private readonly publicClient;
  private readonly walletClient;

  constructor(
    private readonly account: PrivateKeyAccount,
    private readonly target: WriteTarget,
    private readonly observe: Observe,
    rpcUrl: string
  ) {
    this.chain = chainById(target.chainId);
    this.publicClient = createPublicClient({ chain: this.chain, transport: http(rpcUrl) });
    this.walletClient = createWalletClient({ account, chain: this.chain, transport: http(rpcUrl) });
  }

  get isWithdrawal(): boolean {
    return this.target.caseId === WITHDRAWAL_ID;
  }

  get address(): Address {
    return this.account.address;
  }

  /** The approval this case writes under, for its receipt. */
  get approvalId(): string {
    return this.target.approval.id;
  }

  private async observed(feeWei: bigint): Promise<Observed> {
    const { origin, gardenAddress } = await this.observe();
    return {
      caseId: this.target.caseId,
      machine: this.target.machine,
      origin: new URL(origin).origin,
      chainId: this.target.chainId,
      gardenAddress,
      signerAddress: this.account.address,
      signerRole: this.target.signerRole,
      feeWei: feeWei.toString(),
    };
  }

  /**
   * Runs before the case's first upload or queue admission: the case, its origin, chain, garden
   * and signer must be the approved ones, and a broadcast at today's gas price must fit the fee
   * cap. Throws the guard's refusal otherwise. Only the named contracts may then be called, with
   * calldata that carries every given fragment (an address or id the write must be about).
   */
  async authorize(
    contracts: string[],
    calldata: string[] = [],
    acceptsCall?: (data: Hex) => boolean | Promise<boolean>,
    joinProof?: JoinIntent,
    profileAvatar: ProfileAvatarAction[] = []
  ): Promise<void> {
    this.authorized = false;
    this.joinProof = undefined;
    this.profileAvatar = [];
    if (
      (!contracts.length && !joinProof && !profileAvatar.length) ||
      !contracts.every((c) => isAddress(c))
    ) {
      throw new Error("A write case names the contracts it calls");
    }
    const estimate =
      this.isWithdrawal || !contracts.length
        ? 0n
        : (await this.publicClient.estimateFeesPerGas()).maxFeePerGas * AUTHORIZE_GAS;
    this.approvedCase = preflight(this.target.approval, await this.observed(estimate));
    if (this.isWithdrawal) {
      const vault = approvedWithdrawalVault(this.approvedCase);
      if (contracts.length !== 1 || getAddress(contracts[0]) !== vault)
        throw new GuardRefusal(
          "wrong-target",
          "The selected vault differs from the withdrawal grant"
        );
      const previous = previousWithdrawalHash(this.target.ledgerDir);
      if (previous) {
        if (!this.sent.includes(previous)) this.sent.push(previous);
      } else {
        await checkWithdrawalPosition(this.publicClient, vault, this.address);
        const [gas, fees] = await Promise.all([
          this.publicClient.estimateGas({
            account: this.address,
            to: vault,
            data: withdrawalCall(this.address),
          }),
          this.publicClient.estimateFeesPerGas(),
        ]);
        preflight(this.target.approval, await this.observed(gas * fees.maxFeePerGas));
      }
    }
    if (
      joinProof &&
      !this.approvedCase.joinProofs?.some(
        (scope) => scope.kind === joinProof.kind && scope.action === joinProof.action
      )
    )
      throw new GuardRefusal(
        "wrong-target",
        "This case has no approval for this garden request signature"
      );
    const approvedAvatar = this.approvedCase.profileAvatar ?? [];
    if (profileAvatar.some((action, i) => approvedAvatar[i] !== action))
      throw new GuardRefusal(
        "wrong-target",
        "This case has no approval for these profile photo signatures, in this order"
      );
    this.joinProof = joinProof;
    this.profileAvatar = [...profileAvatar];
    this.contracts = new Set(contracts.map((c) => getAddress(c)));
    this.calldata = calldata.map((fragment) => fragment.toLowerCase().replace(/^0x/, ""));
    this.acceptsCall = acceptsCall;
    this.authorized = true;
  }

  async answerJoinProof(callerUrl: string, params: unknown) {
    const intent = this.joinProof;
    if (!this.authorized || !intent) return null;
    const target = await this.observed(0n);
    const approval = preflight(this.target.approval, target);
    if (
      originOf(callerUrl) !== target.origin ||
      !approval.joinProofs?.some(
        (scope) => scope.kind === intent.kind && scope.action === intent.action
      )
    )
      return null;
    const message = matchesJoinProof(
      params,
      intent,
      target.origin,
      getAddress(target.gardenAddress),
      this.address,
      target.chainId
    );
    if (!message || this.joinProof !== intent) return null;
    this.joinProof = undefined;
    if (intent.action === "create" && intent.cancel) {
      this.cancelledJoinProofs++;
      return { ok: false as const, code: 4001, message: "User cancelled the QA request" };
    }
    const result = await this.account.signMessage({ message });
    this.signed.push("garden request " + intent.kind + " " + intent.action);
    return { ok: true as const, result };
  }

  /**
   * Signs the App's profile photo message for the next action this case authorized, once, when a
   * page on the approved origin asks with the exact message for this signer and chain
   * (tests/fixtures/qa-profile-avatar.ts). Returns null for anything else, which the wallet then
   * treats as any other message. Nothing is broadcast.
   */
  async answerProfileAvatar(callerUrl: string, params: unknown) {
    const next = this.profileAvatar[0];
    if (!this.authorized || !next) return null;
    const target = await this.observed(0n);
    const approval = preflight(this.target.approval, target);
    if (originOf(callerUrl) !== target.origin || !approval.profileAvatar?.includes(next))
      return null;
    const message = matchesProfileAvatar(params, next, this.address, target.chainId);
    // A second answer for the same step, raced in while this one awaited, finds it spent.
    if (!message || this.profileAvatar[0] !== next) return null;
    this.profileAvatar.shift();
    const result = await this.account.signMessage({ message });
    this.signed.push(`profile photo ${next}`);
    return { ok: true as const, result };
  }

  /** Whether Afo's approval lets the QA accounts accept the App's upload Terms of Use. */
  get acceptsUploadTerms(): boolean {
    return this.target.approval.acceptUploadTerms === true;
  }

  /** Waits for every broadcast's receipt and fails on one that reverted or never landed. */
  async confirm(timeoutMs = 120_000): Promise<void> {
    for (const hash of this.sent) {
      const receipt = await this.publicClient.waitForTransactionReceipt({
        hash,
        timeout: timeoutMs,
      });
      if (this.isWithdrawal && this.approvedCase) {
        if (receipt.transactionHash !== hash) throw new Error("Unexpected withdrawal receipt hash");
        verifyWithdrawalReceipt(receipt, approvedWithdrawalVault(this.approvedCase), this.address);
      }
      if (receipt.status !== "success") throw new Error(`Transaction ${hash} reverted`);
    }
  }

  get isAuthorized(): boolean {
    return this.authorized;
  }

  /**
   * The hosts whose sign-in messages the approval lets this case sign now, with normalized host and
   * origin. The target is checked again as for a send, so there are none before authorization or
   * once the check refuses (an expired approval, another garden or signer).
   */
  async approvedSignInSites(): Promise<{ domain: string; origin: string }[]> {
    if (!this.authorized) return [];
    let approved: ApprovedCase;
    try {
      approved = preflight(this.target.approval, await this.observed(0n));
    } catch (error) {
      if (error instanceof GuardRefusal) return [];
      throw error;
    }
    return (approved.signatures ?? []).flatMap((allowed) => {
      if (allowed.kind !== "siwe") return [];
      try {
        const url = new URL(`https://${allowed.domain}`);
        if (url.pathname !== "/" || url.search || url.username || url.password) return [];
        return [{ domain: url.host, origin: url.origin }];
      } catch {
        return [];
      }
    });
  }

  /**
   * eth_signTypedData_v4 for the page: only after authorization, from a frame on the case's
   * origin, for the signer's own address, and only typed data whose chain, contract and primary
   * type the approval names. The target is checked again as for a send. Returns the signature.
   */
  async signTypedData(callerUrl: string, params: unknown): Promise<Hex> {
    const approvedCase = this.approvedCase;
    if (!this.authorized || !approvedCase) {
      throw new SendRefused(4100, "This case has not been authorized to sign");
    }
    const origin = new URL(approvedCase.origin).origin;
    if (originOf(callerUrl) !== origin) {
      throw new SendRefused(4001, `a frame off ${origin} asked for a signature`);
    }
    const [address, raw] = Array.isArray(params) ? params : [];
    if (
      typeof address !== "string" ||
      !isAddress(address, { strict: false }) ||
      getAddress(address) !== this.address
    ) {
      throw new SendRefused(4001, "The page asked to sign for another account");
    }
    let typed: {
      domain?: { chainId?: unknown; verifyingContract?: unknown };
      types?: Record<string, unknown>;
      primaryType?: unknown;
      message?: unknown;
    };
    try {
      typed = typeof raw === "string" ? JSON.parse(raw) : (raw as typeof typed);
    } catch {
      throw new SendRefused(4001, "The typed data is not JSON");
    }
    const { domain, types, primaryType, message } = typed ?? {};
    const contract = domain?.verifyingContract;
    if (
      !domain ||
      !types ||
      typeof primaryType !== "string" ||
      !message ||
      typeof contract !== "string" ||
      !isAddress(contract, { strict: false })
    ) {
      throw new SendRefused(4001, "The request is not EIP-712 typed data for a contract");
    }
    // One domain, with its chain id as a number, is both checked and signed: viem binds the chain
    // into the signature only for a number or bigint chain id.
    const chainId = chainIdOf(domain.chainId);
    if (chainId === undefined) {
      throw new SendRefused(4001, "The typed data names no chain, so it cannot be bound to one");
    }
    const signedDomain = { ...domain, chainId };
    const approved = preflight(this.target.approval, await this.observed(0n));
    approvedSignature(approved, {
      kind: "typedData",
      chainId,
      verifyingContract: contract,
      primaryType,
    });
    const { EIP712Domain: _domainType, ...signedTypes } = types;
    const signature = await this.account.signTypedData({
      domain: signedDomain as Parameters<PrivateKeyAccount["signTypedData"]>[0]["domain"],
      types: signedTypes as Parameters<PrivateKeyAccount["signTypedData"]>[0]["types"],
      primaryType,
      message: message as Record<string, unknown>,
    });
    this.signed.push(`typed data ${primaryType} for ${getAddress(contract)}`);
    return signature;
  }

  /**
   * eth_sendTransaction for the page: checks, claims, signs, broadcasts and reconciles one
   * transaction, and returns its hash. The fee fields are the signer's own, never the page's.
   */
  async sendTransaction(request: SendRequest, callerUrl?: string): Promise<Hex> {
    if (!this.authorized) {
      throw new SendRefused(4100, "This case has not been authorized to write");
    }
    if (request.from && (!isAddress(request.from) || getAddress(request.from) !== this.address)) {
      throw new SendRefused(4100, "The page asked to send from another account");
    }
    if (!request.to || !isAddress(request.to) || !this.contracts.has(getAddress(request.to))) {
      throw new SendRefused(4001, "The QA signer calls only the contracts this case named");
    }
    let calldata = request.data && isHex(request.data) ? request.data : undefined;
    if (this.isWithdrawal) {
      const exact = withdrawalCall(this.address);
      const hubRequest = withdrawalCall(this.address, 100n);
      const approved = preflight(this.target.approval, await this.observed(0n));
      const vault = approvedWithdrawalVault(approved);
      if (
        !callerUrl ||
        !withdrawalRoute(callerUrl, approved.gardenAddress) ||
        !withdrawalRoute((await this.observe()).origin, approved.gardenAddress) ||
        !request.from ||
        getAddress(request.to) !== vault ||
        (request.chainId !== undefined && chainIdOf(request.chainId) !== this.chain.id) ||
        (request.value !== undefined && BigInt(request.value) !== 0n) ||
        (calldata?.toLowerCase() !== hubRequest && calldata?.toLowerCase() !== exact)
      ) {
        throw new SendRefused(4001, "The request differs from the approved self-withdrawal");
      }
      if (previousWithdrawalHash(this.target.ledgerDir))
        throw new GuardRefusal("duplicate", "The withdrawal already has a signed transaction");
      await checkWithdrawalPosition(this.publicClient, vault, this.address);
      // The Hub permits 1% slippage. The scoped signer can only sign the zero-loss version.
      calldata = exact;
    }
    if (this.acceptsCall) {
      let accepted = false;
      try {
        accepted = await this.acceptsCall(calldata ?? "0x");
      } catch {
        // A predicate that cannot decode or verify the request refuses it.
      }
      if (!accepted)
        throw new SendRefused(4001, "The transaction differs from the case's approved operation");
    }
    const to = getAddress(request.to);
    return this.inTurn(() => this.broadcast(request, to, calldata));
  }

  /** This account on this chain, as the nonce and the send queue are kept. */
  private get sendKey(): string {
    return `${this.chain.id}:${this.address}`;
  }

  /** Runs one send after the account's earlier sends have finished, whatever their outcome. */
  private inTurn<T>(send: () => Promise<T>): Promise<T> {
    const turn = (SENDING.get(this.sendKey) ?? Promise.resolve()).then(send);
    SENDING.set(
      this.sendKey,
      turn.catch(() => undefined)
    );
    return turn;
  }

  /** Prepares, claims, signs, broadcasts and reconciles one checked send. */
  private async broadcast(
    request: SendRequest,
    to: Address,
    calldata: Hex | undefined
  ): Promise<Hex> {
    const key = this.sendKey;
    const pending = await this.publicClient.getTransactionCount({
      address: this.address,
      blockTag: "pending",
    });
    const kept = NEXT_NONCE.get(key);
    const nonce = kept !== undefined && kept > pending ? kept : pending;
    const prepared = await this.walletClient.prepareTransactionRequest({
      account: this.account,
      chain: this.chain,
      to,
      data: calldata,
      value: request.value ? BigInt(request.value) : undefined,
      gas: request.gas ? BigInt(request.gas) : undefined,
      nonce,
      type: "eip1559",
    });
    if (prepared.value && prepared.value > 0n) {
      throw new SendRefused(4001, "The QA signer never sends value");
    }
    const data = (prepared.data ?? "0x").toLowerCase();
    if (!this.calldata.every((fragment) => data.includes(fragment))) {
      throw new SendRefused(4001, "The transaction is not about what this case authorized");
    }
    if (
      this.isWithdrawal &&
      (prepared.maxFeePerGas === undefined || prepared.maxFeePerGas <= 0n || prepared.gas <= 0n)
    )
      throw new GuardRefusal(
        "no-fee-estimate",
        "The signed withdrawal must have an explicit network fee ceiling"
      );
    const feeWei = prepared.gas * (prepared.maxFeePerGas ?? 0n);
    if (this.isWithdrawal && feeWei > WITHDRAWAL_FEE_CAP)
      throw new GuardRefusal("over-limit", "The maximum signed fee exceeds the ADM-067 ceiling");
    const approved = preflight(this.target.approval, await this.observed(feeWei));
    const claim = claimBroadcast(
      this.target.ledgerDir,
      this.target.approval,
      approved,
      this.target.jobId
    );
    let serialized: Hex;
    try {
      serialized = await this.walletClient.signTransaction(prepared);
    } catch (error) {
      reconcileBroadcast(claim, { nothingSent: true });
      throw error;
    }
    const hash = keccak256(serialized);
    if (this.isWithdrawal) {
      recordSignedWithdrawal(claim, hash);
      try {
        // Signing and durable storage can outlast the grant.
        assertApprovalCurrent(this.target.approval);
      } catch (error) {
        reconcileBroadcast(claim, { nothingSent: true });
        throw error;
      }
    }
    try {
      await this.publicClient.sendRawTransaction({ serializedTransaction: serialized });
    } catch (error) {
      // The node said no, or the request may never have arrived: only the chain can tell.
      const known = await this.publicClient
        .getTransaction({ hash })
        .then(() => true)
        .catch(() => false);
      if (known) {
        reconcileBroadcast(claim, { hash });
        NEXT_NONCE.set(key, nonce + 1);
        this.sent.push(hash);
        return hash;
      }
      // An answer from the node is a refusal; a transport failure leaves the outcome unknown.
      const rejected =
        error instanceof BaseError &&
        Boolean(error.walk((cause) => cause instanceof RpcRequestError));
      if (rejected && !this.isWithdrawal) reconcileBroadcast(claim, { nothingSent: true });
      throw error;
    }
    reconcileBroadcast(claim, { hash });
    NEXT_NONCE.set(key, nonce + 1);
    this.sent.push(hash);
    return hash;
  }
}
