// The QA passkey gate: the write path for a case that acts as the QA passkey account
// (test.use({ identity: "visitor", writes: true, passkey: true }), tests/production-qa/qa-test.ts).
// The passkey's act is a UserOperation that the page builds, has the virtual authenticator sign
// (tests/fixtures/qa-passkey.ts), and posts to the bundler itself, so nothing here signs: the gate
// decides which of the page's bundler requests may leave the browser.
//
// Nothing passes without Afo's private approval file (GREEN_GOODS_QA_APPROVAL), as for the QA
// signer (tests/fixtures/qa-signer.ts). Before the case's first act, `authorize` reads the account
// the App signed in as and checks the case, origin, chain, garden and that account (signer role
// "passkey") against the approval. Then every bundler request that carries a UserOperation, from
// estimation and sponsorship to the broadcast, passes only when it comes from that account, on the
// approved chain and EntryPoint 0.7, and makes only calls to the named contracts with no value
// that the case's own check accepts (tests/fixtures/qa-user-operation.ts). Anything else is
// refused, and the case fails on it.
//
// A broadcast (eth_sendUserOperation) is claimed in the ledger before it leaves, with the cost the
// account itself could pay checked against the approved fee cap (none when the paymaster
// sponsors it). The gate sends it, reads the bundler's answer and reconciles the claim with the
// UserOperation hash, or as nothing sent when the bundler refused it. When the answer is lost the
// claim stays unreconciled, so later jobs are refused until a person checks the chain.
import type { Route } from "@playwright/test";
import {
  type Address,
  createPublicClient,
  getAddress,
  type Hex,
  http,
  isAddress,
  parseAbiItem,
} from "viem";
import {
  type Approval,
  type ApprovedCase,
  claimBroadcast,
  GuardRefusal,
  preflight,
  reconcileBroadcast,
} from "./production-qa-guard";
import {
  bundlerCalls,
  checkOperation,
  ENTRY_POINT_07,
  type OperationScope,
  SEND_OPERATION,
  sendOutcome,
} from "./qa-user-operation";

/** The App's bundler and paymaster (packages/shared/src/config/pimlico.ts). */
export const PASSKEY_BUNDLER = /^https:\/\/api\.pimlico\.io\//;

/** Where a passkey write case runs, and what it writes to. */
export interface PasskeyTarget {
  caseId: string;
  machine: string;
  chainId: number;
  /** The claim ledger: kept between runs, one per environment. */
  ledgerDir: string;
  jobId: string;
  approval: Approval;
}

/** What the page shows before a write: its origin and the garden it writes to. */
export type ObservePasskey = () => Promise<{ origin: string; gardenAddress: string }>;

/** How a sent UserOperation ended on chain, from the EntryPoint's own event. */
export interface LandedOperation {
  success: boolean;
  sender: Address;
  transactionHash: Hex;
}

/** The chain reads the gate needs: kept apart so fixture tests can answer them. */
export interface PasskeyChainReads {
  blockNumber(): Promise<bigint>;
  /** The EntryPoint's UserOperationEvent for this hash since `fromBlock`, or null while none. */
  findOperation(hash: Hex, fromBlock: bigint): Promise<LandedOperation | null>;
}

const userOperationEvent = parseAbiItem(
  "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)"
);

/** The public chain reads, over the run's public RPC. */
export function publicChainReads(rpcUrl: string): PasskeyChainReads {
  const client = createPublicClient({ transport: http(rpcUrl) });
  return {
    blockNumber: () => client.getBlockNumber(),
    findOperation: async (hash, fromBlock) => {
      const [log] = await client.getLogs({
        address: ENTRY_POINT_07,
        event: userOperationEvent,
        args: { userOpHash: hash },
        fromBlock,
        toBlock: "latest",
      });
      if (!log?.transactionHash) return null;
      return {
        success: log.args.success === true,
        sender: getAddress(log.args.sender as Address),
        transactionHash: log.transactionHash,
      };
    },
  };
}

/** The parts of a Playwright route the gate uses, so fixture tests can hand it a fake. */
export type GateRoute = Pick<Route, "request" | "continue" | "abort" | "fetch" | "fulfill">;

/** What the gate did with a request, for the case's receipt and its write check. */
export interface GateNotes {
  /** A write the gate refused: the case fails on it. */
  refused(reason: string): void;
  /** A write the gate let through. */
  allowed(reason: string): void;
}

/** How far before the send the gate looks for its UserOperation's event, in blocks. */
const BLOCK_MARGIN = 20n;

export class PasskeyGate {
  /** UserOperation hashes the bundler accepted in this case, in order. */
  readonly sent: Hex[] = [];
  /** The transactions they landed in, once confirmed. */
  readonly landed: Hex[] = [];
  /** Requests the bundler could not be reached for while the case held it down. */
  outages = 0;
  private authorized = false;
  private approvedCase: ApprovedCase | undefined;
  private scope: OperationScope | undefined;
  private acceptsCall?: (data: Hex) => boolean | Promise<boolean>;
  private down = false;
  /** Broadcasts whose outcome the gate could not learn: the case fails on them. */
  private readonly unknown: string[] = [];
  private readonly sentFrom = new Map<Hex, bigint>();
  private sending: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly target: PasskeyTarget,
    private readonly observe: ObservePasskey,
    private readonly chain: PasskeyChainReads
  ) {}

  get isAuthorized(): boolean {
    return this.authorized;
  }

  get approvalId(): string {
    return this.target.approval.id;
  }

  get acceptsUploadTerms(): boolean {
    return this.target.approval.acceptUploadTerms === true;
  }

  /** The account the approval matched, once authorized. */
  get account(): Address | undefined {
    return this.scope?.sender;
  }

  /**
   * Runs before the case's first act, with the passkey account the App signed in as (null when it
   * names none): the case, origin, chain, garden and that account must be the ones Afo's approval
   * names for the "passkey" signer role. Only the named contracts may then be called, and only
   * calls the case's check accepts.
   */
  async authorize(
    contracts: string[],
    account: string | null,
    acceptsCall?: (data: Hex) => boolean | Promise<boolean>
  ): Promise<void> {
    this.authorized = false;
    if (!contracts.length) throw new Error("A passkey write case names the contracts it calls");
    const contractSet = new Set(contracts.map((contract) => getAddress(contract)));
    if (!account || !isAddress(account, { strict: false }))
      throw new GuardRefusal("wrong-signer", "The App is not signed in with a passkey account");
    const sender = getAddress(account);
    const seen = await this.observe();
    this.approvedCase = this.check(seen, sender, 0n);
    this.scope = { sender, chainId: this.target.chainId, contracts: contractSet };
    this.acceptsCall = acceptsCall;
    this.authorized = true;
  }

  /** Holds the bundler unreachable, or lets it be reached again. */
  setBundlerDown(down: boolean): void {
    this.down = down;
  }

  private check(
    seen: { origin: string; gardenAddress: string },
    sender: Address,
    feeWei: bigint
  ): ApprovedCase {
    return preflight(this.target.approval, {
      caseId: this.target.caseId,
      machine: this.target.machine,
      origin: new URL(seen.origin).origin,
      chainId: this.target.chainId,
      gardenAddress: seen.gardenAddress,
      signerAddress: sender,
      signerRole: "passkey",
      feeWei: feeWei.toString(),
    });
  }

  /**
   * Decides one request to the bundler. Returns false for one that carries no UserOperation, so
   * the read-only guard judges it as any other request; true once the gate has answered it.
   */
  async route(route: GateRoute, notes: GateNotes): Promise<boolean> {
    const request = route.request();
    if (this.down) {
      this.outages++;
      await route.abort("failed");
      return true;
    }
    const parsed = bundlerCalls(request.postData());
    if (!parsed || !parsed.operations.length) return false;
    const methods = parsed.operations.map((call) => call.method).join(", ");
    const refuse = async (why: string) => {
      notes.refused(`JSON-RPC ${methods} to the bundler: ${why}`);
      await route.abort("blockedbyclient");
      return true;
    };
    if (!this.authorized || !this.scope) return refuse("the case has not been authorized");
    if (parsed.others.length) return refuse(`it also asks ${parsed.others.join(", ")}`);
    const verdicts = [];
    for (const call of parsed.operations) {
      const verdict = checkOperation(call, this.scope);
      if (!verdict.ok) return refuse(`the UserOperation ${verdict.reason}`);
      for (const { data } of verdict.calls) {
        let accepted = false;
        try {
          accepted = this.acceptsCall ? await this.acceptsCall(data) : true;
        } catch {
          // A check that cannot decode or verify the call refuses it.
        }
        if (!accepted) return refuse("a call differs from the case's approved operation");
      }
      verdicts.push(verdict);
    }
    const sends = parsed.operations.filter(
      (call) => call.method.toLowerCase() === SEND_OPERATION.toLowerCase()
    );
    if (!sends.length) {
      notes.allowed(`JSON-RPC ${methods} to the bundler`);
      await route.continue();
      return true;
    }
    if (parsed.operations.length !== 1) return refuse("it sends with other calls");
    const [verdict] = verdicts;
    const turn = this.sending.then(() => this.broadcast(route, verdict.maxCostWei, notes));
    this.sending = turn.catch(() => undefined);
    await turn;
    return true;
  }

  /** Claims, sends and reconciles one checked broadcast. */
  private async broadcast(route: GateRoute, maxCostWei: bigint, notes: GateNotes) {
    const scope = this.scope!;
    let approved: ApprovedCase;
    try {
      approved = this.check(await this.observe(), scope.sender, maxCostWei);
    } catch (error) {
      if (!(error instanceof GuardRefusal)) throw error;
      notes.refused(`eth_sendUserOperation to the bundler: ${error.message}`);
      await route.abort("blockedbyclient");
      return;
    }
    // Read before the claim, so a failed read leaves nothing to reconcile.
    const head = await this.chain.blockNumber();
    let claim: string;
    try {
      claim = claimBroadcast(
        this.target.ledgerDir,
        this.target.approval,
        approved,
        this.target.jobId
      );
    } catch (error) {
      if (!(error instanceof GuardRefusal)) throw error;
      notes.refused(`eth_sendUserOperation to the bundler: ${error.message}`);
      await route.abort("blockedbyclient");
      return;
    }
    let response: Awaited<ReturnType<GateRoute["fetch"]>>;
    let body: string;
    try {
      response = await route.fetch();
      body = await response.text();
    } catch (error) {
      // The request may have reached the bundler: only the chain can tell, so the claim stays open.
      this.unknown.push(
        `a UserOperation's broadcast lost its answer (${error instanceof Error ? error.message : String(error)}); its claim stays open`
      );
      await route.abort("failed");
      return;
    }
    const outcome = sendOutcome(body);
    if (outcome && "hash" in outcome) {
      reconcileBroadcast(claim, { hash: outcome.hash });
      this.sent.push(outcome.hash);
      this.sentFrom.set(outcome.hash, head > BLOCK_MARGIN ? head - BLOCK_MARGIN : 0n);
      notes.allowed("JSON-RPC eth_sendUserOperation to the bundler");
    } else if (outcome && "refused" in outcome) {
      reconcileBroadcast(claim, { nothingSent: true });
    } else {
      this.unknown.push(
        `the bundler answered a broadcast with neither a hash nor an error (HTTP ${response.status()}); its claim stays open`
      );
    }
    await route.fulfill({ response, body });
  }

  /**
   * Waits until every UserOperation the bundler accepted landed, from the EntryPoint's own event,
   * and fails on one that failed, came from another account, or never landed, and on any broadcast
   * whose outcome was lost.
   */
  async confirm(timeoutMs = 180_000, pollMs = 3_000): Promise<void> {
    if (this.unknown.length) throw new Error(this.unknown.join("; "));
    for (const hash of this.sent) {
      if (this.landed.length > this.sent.indexOf(hash)) continue;
      const deadline = Date.now() + timeoutMs;
      let found: LandedOperation | null = null;
      while (!found) {
        found = await this.chain.findOperation(hash, this.sentFrom.get(hash) ?? 0n);
        if (found) break;
        if (Date.now() >= deadline)
          throw new Error(`UserOperation ${hash} did not land within ${timeoutMs / 1000} s`);
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
      if (!this.scope || getAddress(found.sender) !== this.scope.sender)
        throw new Error(`UserOperation ${hash} landed from another account`);
      if (!found.success) throw new Error(`UserOperation ${hash} reverted`);
      this.landed.push(found.transactionHash);
    }
  }
}
