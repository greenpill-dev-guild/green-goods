import {
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  getContractAddress,
  type Hex,
  keccak256,
  parseAbi,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import { createServiceRehearsalSnapshot } from "../modules/commitment-pooling/demo/demo-service-access-fixtures";
import {
  GREEN_GOODS_ACCESS_MANAGER,
  GREEN_GOODS_SAFE,
  SERVICE_ZERO_HASH as ZERO,
} from "../modules/commitment-pooling/service-access-chain-values";
import { createLiveServiceAccessAdapter } from "../modules/commitment-pooling/service-access-live";
import {
  type ServiceLiveChain,
  verifyServiceLiveRoute,
} from "../modules/commitment-pooling/service-access-live-chain";
import type {
  ServiceDeploymentPin,
  ServiceLiveRoute,
} from "../modules/commitment-pooling/service-access-live-config";
import type {
  ServiceAccessAction,
  ServiceAccessKey,
} from "../modules/commitment-pooling/service-access-types";
import type { ServiceIssuerRoute } from "../modules/commitment-pooling/service-issuer-types";
import {
  type ContractCall,
  TransactionRevertedError,
  type TransactionSender,
} from "../modules/transactions/types";
import type { Address } from "../types/domain";

const account = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const H = `0x${"a".repeat(64)}` as Hex;
const key: ServiceAccessKey = {
  sourceChainId: 42161,
  coreModule: account(1),
  commitmentId: 1024n,
  buyer: account(2),
};
function fixture() {
  const s = createServiceRehearsalSnapshot(key);
  s.evidence = "onchain";
  const row = s.voucherSetups[0]!;
  const d = row.destination!;
  // A fresh authorized setup with no custody, ready for a finite holder approval.
  d.result = {
    ...d.result,
    phase: "authorized",
    decision: "none",
    depositedUnits: 0n,
    depositReceiptHash: null,
    appliedDecisionId: null,
    setupRefundedUnits: 0n,
    issuerApproved: true,
  };
  d.finalAllocation = null;
  d.allowance = 0n;
  d.holderBalance = 200n;
  d.pendingAction = null;
  const storage = new Map<string, string>();
  const persistent = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storage.set(k, v);
    },
    removeItem: (k: string) => {
      storage.delete(k);
    },
  };
  const pin = (address: Address): ServiceDeploymentPin => ({
    address,
    owner: account(10),
    receipt: {
      transactionHash: `0x${address.slice(2).padStart(64, "0")}`,
      blockNumber: 10n,
      blockHash: H,
    },
    runtimeCodeHash: keccak256("0x6001"),
    implementation: { address: account(90), runtimeCodeHash: keccak256("0x6002") },
  });
  const route: ServiceLiveRoute = {
    id: "test-pilot",
    revision: 1,
    sourceChainId: 42161,
    core: pin(key.coreModule),
    source: {
      ...pin(row.authorization.sourceModule),
      guardian: account(11),
      router: account(12),
      remoteSelector: 13n,
    },
    destination: {
      ...pin(row.authorization.destinationEscrow),
      guardian: account(11),
      router: account(12),
      remoteSelector: 14n,
    },
    assets: [
      {
        token: row.authorization.token,
        issuer: row.authorization.issuer,
        symbol: "TEST",
        decimals: 0,
        runtimeCodeHash: keccak256("0x6001"),
        implementation: { address: account(90), runtimeCodeHash: keccak256("0x6002") },
      },
    ],
    buyerGardens: s.eligibleBuyerGardens,
  };
  let paused = false;
  let failReceipt = false;
  let lastCall: ContractCall | undefined;
  const broadcast = vi.fn();
  const chain: ServiceLiveChain = {
    code: async (_chain, a) => (a === key.buyer ? "0x" : a === account(90) ? "0x6002" : "0x6001"),
    storage: async () => `0x${"0".repeat(24)}${account(90).slice(2)}`,
    receipt: async (_chain, tx) => {
      if (failReceipt && tx === `0x${"b".repeat(64)}`) throw new Error("RPC unavailable");
      return {
        status: "success",
        transactionHash: tx,
        blockNumber: 10n,
        blockHash: H,
        to: tx === `0x${"b".repeat(64)}` ? lastCall!.address : (`0x${tx.slice(-40)}` as Address),
        contractAddress: null,
      };
    },
    transaction: async () => ({
      from: key.buyer,
      to: lastCall!.address,
      value: lastCall!.value ?? 0n,
      input: encodeFunctionData({
        abi: lastCall!.abi,
        functionName: lastCall!.functionName,
        args: lastCall!.args,
      }),
    }),
    balance: async () => 100n,
    read: async ({ chainId, address, functionName }) => {
      const source = chainId === 42161;
      switch (functionName) {
        case "owner":
          return address === row.authorization.token ? row.authorization.issuer : account(10);
        case "symbol":
          return "TEST";
        case "decimals":
          return 0;
        case "serviceOfferProtocolVersion":
        case "voucherAcceptanceProtocolVersion":
          return 1;
        case "voucherServiceSetupModule":
          return route.source.address;
        case "commitmentPooling":
          return key.coreModule;
        case "guardian":
          return account(11);
        case "CCIP_ROUTER":
          return account(12);
        case "LOCAL_CHAIN_ID":
          return BigInt(chainId);
        case "remoteChainId":
          return source ? 100n : 42161n;
        case "remotePeer":
          return source ? route.destination.address : route.source.address;
        case "remoteChainSelector":
          return source ? 13n : 14n;
        case "paused":
          return paused;
        case "allowance":
          return d.allowance;
        case "balanceOf":
          return d.holderBalance;
        case "quoteSetupCommand":
        case "quoteSetupAbortRequest":
        case "quoteSetupAcknowledgment":
          return 2n;
        case "getSetupExecution":
          return {
            authorization: "0x01",
            result: {
              version: 2,
              setupId: row.setupId,
              authorizationHash: row.authorizationHash,
              resultSequence: d.result.sequence,
              phase: [
                "none",
                "authorized",
                "deposited",
                "active",
                "abort-refund-pending",
                "aborted",
              ].indexOf(d.result.phase),
              decision: ["none", "activate", "abort"].indexOf(d.result.decision),
              issuerApproved: d.result.issuerApproved,
              depositReceiptHash: d.result.depositReceiptHash ?? ZERO,
              depositedUnits: d.result.depositedUnits,
              setupRefundedUnits: d.result.setupRefundedUnits,
              appliedDecisionId: d.result.appliedDecisionId ?? ZERO,
              actionSucceeded: d.result.actionSucceeded,
              failureHash: d.result.failureHash ?? ZERO,
            },
            pendingAction:
              d.pendingAction === "deposit" ? 1 : d.pendingAction === "abort-refund" ? 2 : 0,
            decision: "0x",
            failureReason: "0x",
            issuerReturnCeiling: 100n,
            holderAbortRequested: false,
            setupAcknowledgment: { sequence: 0n, messageId: ZERO, failureHash: ZERO },
            finalAcknowledgment: { sequence: 0n, messageId: ZERO, failureHash: ZERO },
            finalSequence: 0n,
            finalAllocation: {
              decisionId: ZERO,
              activationDecisionId: ZERO,
              issuerReturnApprovalAtFreeze: 0n,
              allocation: {},
              release: {},
              refund: {},
            },
          };
      }
      throw new Error(`Unhandled read ${functionName}`);
    },
  };
  const session = {
    address: key.buyer as Address | null,
    authMode: "wallet" as "wallet" | "passkey",
    profile: null as string | null,
    generation: 1,
    online: true,
  };
  const sender: TransactionSender = {
    authMode: "wallet",
    supportsBatching: false,
    supportsSponsorship: false,
    assertOwnership: vi.fn(async () => {}),
    sendContractCall: vi.fn(async (call, options) => {
      lastCall = call;
      await options?.assertOwnership?.();
      await options?.onBeforeBroadcast?.();
      broadcast(call);
      const hash = `0x${"b".repeat(64)}` as Hex;
      await options?.onBroadcastReference?.({
        kind: "transaction",
        hash,
        chainId: call.chainId,
        account: key.buyer,
      });
      if (call.functionName === "approve") d.allowance = call.args[1] as bigint;
      return { hash, sponsored: false };
    }),
  };
  const dependencies = {
    session: () => session,
    sender: () => sender,
    readSnapshot: async () => structuredClone(s),
    routes: [route],
    chain,
    membership: async () => true,
    storage: persistent,
  };
  const adapter = () => createLiveServiceAccessAdapter(dependencies);
  const action: ServiceAccessAction = {
    action: "approveVoucherAllowance",
    sourceChainId: 42161,
    sourceModule: row.authorization.sourceModule,
    setupId: row.setupId,
    expectedAuthorizationHash: row.authorizationHash,
  };
  return {
    s,
    row,
    d,
    route,
    chain,
    session,
    sender,
    broadcast,
    storage,
    dependencies,
    adapter,
    action,
    setPaused: (v: boolean) => {
      paused = v;
    },
    setFailReceipt: (v: boolean) => {
      failReceipt = v;
    },
  };
}

describe("live service access", () => {
  it("requires a receipt-backed route before asking a member to sign", async () => {
    const adapter = createLiveServiceAccessAdapter({
      session: () => ({
        address: null,
        authMode: null,
        profile: null,
        generation: 0,
        online: true,
      }),
      sender: () => null,
      readSnapshot: async () => {
        throw new Error("must not read an unconfigured route");
      },
    });
    await expect(
      adapter.execute(
        {
          sourceChainId: 42161,
          coreModule: "0x0000000000000000000000000000000000000001",
          commitmentId: 1n,
          buyer: "0x0000000000000000000000000000000000000002",
        },
        { action: "withdrawClaim", expectedClaimHash: `0x${"a".repeat(64)}` }
      )
    ).rejects.toThrow("reviewed deployment");
  });

  it("reads the routed core's other promises as unrouted ones and acts on none of them", async () => {
    const f = fixture();
    const legacy = { ...structuredClone(f.s), mode: "legacy" as const };
    f.dependencies.readSnapshot = async () => structuredClone(legacy);
    const receipt = vi.spyOn(f.chain, "receipt");
    await expect(f.adapter().read(key)).resolves.toEqual(legacy);
    expect(receipt).not.toHaveBeenCalled();
    await expect(f.adapter().execute(key, f.action)).rejects.toThrow(
      "Authoritative live service state unavailable"
    );
    expect(f.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("keeps a routed promise it could not read a failure, never an ordinary promise", async () => {
    const f = fixture();
    // A failed authoritative read: no chain evidence, so its route is unknown.
    f.dependencies.readSnapshot = async () => ({
      ...structuredClone(f.s),
      evidence: "indexed" as const,
      mode: "unavailable" as const,
    });
    const receipt = vi.spyOn(f.chain, "receipt");
    await expect(f.adapter().read(key)).rejects.toThrow(
      "Authoritative live service state unavailable"
    );
    expect(receipt).not.toHaveBeenCalled();
  });

  it("keeps an unknown buyer-garden membership a read failure the member can retry", async () => {
    const f = fixture();
    const adapter = createLiveServiceAccessAdapter({
      ...f.dependencies,
      membership: async () => null,
    });
    await expect(adapter.read(key)).rejects.toThrow("Buyer garden membership unavailable");
  });

  it("keeps a confirmed garden usable while another garden's membership is unknown", async () => {
    const f = fixture();
    const other = { address: account(55), name: "Other garden" };
    f.route.buyerGardens = [...f.route.buyerGardens, other];
    const adapter = createLiveServiceAccessAdapter({
      ...f.dependencies,
      membership: async (garden) => (garden === other.address ? null : true),
    });
    expect((await adapter.read(key)).eligibleBuyerGardens).toEqual(f.s.eligibleBuyerGardens);
  });

  it("proves the route for the first read and again only right before the broadcast", async () => {
    const f = fixture();
    const receipt = vi.spyOn(f.chain, "receipt");
    await f.adapter().execute(key, f.action);
    const proofs = receipt.mock.calls.filter(
      ([, hash]) => hash === f.route.core.receipt.transactionHash
    );
    expect(proofs).toHaveLength(2);
  });

  // PRD-1599: one capped allowance (what the member holds, never unlimited) serves later bookings too.
  it("sends one capped finite approval with a member-owned EOA and confirmed Gnosis readback", async () => {
    const f = fixture();
    const result = await f.adapter().execute(key, f.action);
    expect(result.kind).toBe("onchain");
    expect(result.observationId).toMatch(/^100:0x/);
    expect(f.sender.sendContractCall).toHaveBeenCalledOnce();
    expect(f.sender.sendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        account: key.buyer,
        chainId: 100,
        address: f.row.authorization.token,
        functionName: "approve",
        args: [f.route.destination.address, 200n],
        value: 0n,
      }),
      expect.anything()
    );
    expect(f.storage.size).toBe(0);
    expect(result.snapshot.voucherSetups[0]!.availableActions).toContain("revokeVoucherAllowance");
  });

  it("PWA-143 refuses a reviewed deposit until service and balance reads recover", async () => {
    const f = fixture();
    const adapter = f.adapter();
    const units = f.row.authorization.voucherUnits;
    f.d.allowance = units;
    const deposit = { ...f.action, action: "presentVoucherSetup" } as const;
    const review = await adapter.read(key);
    expect(review.voucherSetups[0]!.availableActions).toContain("presentVoucherSetup");

    f.d.holderBalance = units - 1n;
    await expect(adapter.execute(key, deposit)).rejects.toThrow("action-unavailable");
    const read = f.chain.read;
    f.chain.read = async (call) => {
      if (call.functionName === "balanceOf") throw new Error("Balance unavailable");
      return read(call);
    };
    await expect(adapter.execute(key, deposit)).rejects.toThrow("Balance unavailable");
    f.chain.read = read;
    f.s.capabilities.reasons = ["authoritative-read-failed"];
    await expect(adapter.execute(key, deposit)).rejects.toThrow(
      "Authoritative live service state unavailable"
    );
    expect(f.sender.sendContractCall).not.toHaveBeenCalled();
    expect(f.storage.size).toBe(0);

    f.s.capabilities.reasons = [];
    f.d.holderBalance = units;
    const recovered = (await adapter.read(key)).voucherSetups[0]!;
    expect(recovered.destination?.holderBalance).toBe(units);
    expect(recovered.availableActions).toContain("presentVoucherSetup");
  });

  it("keeps a finite approval revocable after the service becomes paused or stale", async () => {
    const f = fixture();
    f.d.allowance = 100n;
    f.setPaused(true);
    f.s.coreState = "CANCELLED";
    const result = await f
      .adapter()
      .execute(key, { ...f.action, action: "revokeVoucherAllowance" });
    expect(f.d.allowance).toBe(0n);
    expect(result.snapshot.voucherSetups[0]!.destination!.allowance).toBe(0n);
  });

  it.each([
    "kernel-0.3.3",
    "kernel-0.3.3-pilot",
  ])("accepts %s passkey sessions for the same guarded service actions", async (profile) => {
    const f = fixture();
    f.session.authMode = "passkey";
    f.session.profile = profile;
    f.dependencies.sender = () => ({ ...f.sender, authMode: "passkey" });
    const result = await f.adapter().execute(key, f.action);
    expect(result.kind).toBe("onchain");
    expect(f.sender.sendContractCall).toHaveBeenCalledOnce();
  });

  it.each([
    "legacy-profile",
    "wrong-wallet",
    "offline",
    "stale-authorization",
  ])("rejects %s before asking for a transaction", async (failure) => {
    const f = fixture();
    if (failure === "legacy-profile") {
      f.session.authMode = "passkey";
      f.session.profile = "kernel-0.3.1-legacy";
    }
    if (failure === "wrong-wallet") f.session.address = account(3);
    if (failure === "offline") f.session.online = false;
    const action =
      failure === "stale-authorization" ? { ...f.action, expectedAuthorizationHash: H } : f.action;
    await expect(f.adapter().execute(key, action)).rejects.toThrow();
    expect(f.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("checks the session again after a wallet chain-switch prompt", async () => {
    const f = fixture();
    f.sender.sendContractCall = vi.fn(async (_call, options) => {
      f.session.generation++;
      await options?.assertOwnership?.();
      throw new Error("must not broadcast");
    });
    await expect(f.adapter().execute(key, f.action)).rejects.toThrow("session changed");
    expect(f.storage.size).toBe(0);
  });

  it("retains an ambiguous receipt and reconciles it on restore without a second approval", async () => {
    const f = fixture();
    f.setFailReceipt(true);
    await expect(f.adapter().execute(key, f.action)).rejects.toThrow("RPC unavailable");
    expect(f.storage.size).toBe(1);
    await expect(f.adapter().execute(key, f.action)).rejects.toThrow("pending");
    expect(f.sender.sendContractCall).toHaveBeenCalledOnce();
    f.setFailReceipt(false);
    const restored = await f.adapter().read(key);
    expect(f.storage.size).toBe(0);
    expect(restored.voucherSetups[0]!.destination!.allowance).toBe(200n);
    expect(f.sender.sendContractCall).toHaveBeenCalledOnce();
  });

  it("reconciles a receipt kept before its pins named the access manager", async () => {
    const f = fixture();
    f.setFailReceipt(true);
    await expect(f.adapter().execute(key, f.action)).rejects.toThrow("RPC unavailable");
    expect(f.storage.size).toBe(1);
    for (const pin of [f.route.core, f.route.source, f.route.destination])
      pin.accessManager = GREEN_GOODS_ACCESS_MANAGER;
    f.setFailReceipt(false);
    const restored = await f.adapter().read(key);
    expect(f.storage.size).toBe(0);
    expect(restored.voucherSetups[0]!.destination!.allowance).toBe(200n);
    expect(f.sender.sendContractCall).toHaveBeenCalledOnce();
  });

  it.each([
    "cancel",
    "revert",
  ])("clears a proved %s without losing other accounts' checkpoints", async (failure) => {
    const f = fixture();
    f.storage.set("other-account", "untouched");
    f.sender.sendContractCall = vi.fn(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      throw failure === "cancel"
        ? Object.assign(new Error("declined"), { code: 4001 })
        : new TransactionRevertedError(H);
    });
    await expect(f.adapter().execute(key, f.action)).rejects.toThrow();
    expect([...f.storage.keys()]).toEqual(["other-account"]);
  });

  it("rejects implementation, owner, peer and receipt drift independently", async () => {
    for (const field of ["implementation", "owner", "peer", "receipt"]) {
      const f = fixture();
      if (field === "implementation") f.chain.storage = async () => ZERO;
      if (field === "receipt") f.route.core.receipt.blockHash = ZERO;
      if (field === "owner" || field === "peer") {
        const original = f.chain.read;
        f.chain.read = async (input) =>
          input.functionName === (field === "owner" ? "owner" : "remotePeer")
            ? account(99)
            : original(input);
      }
      await expect(verifyServiceLiveRoute(f.route, f.chain)).rejects.toThrow();
      expect(f.sender.sendContractCall).not.toHaveBeenCalled();
    }
  });

  it("accepts the pinned owner or the access manager a deployment pin names", async () => {
    for (const live of [GREEN_GOODS_SAFE, GREEN_GOODS_ACCESS_MANAGER]) {
      const f = fixture();
      for (const pin of [f.route.core, f.route.source, f.route.destination]) {
        pin.owner = GREEN_GOODS_SAFE;
        pin.accessManager = GREEN_GOODS_ACCESS_MANAGER;
      }
      const { read } = f.chain;
      f.chain.read = async (input) =>
        input.functionName === "owner" && input.address !== f.row.authorization.token
          ? live
          : read(input);
      await expect(verifyServiceLiveRoute(f.route, f.chain)).resolves.toBeUndefined();
    }
  });

  it("refuses the access manager as owner where a pin does not name it", async () => {
    const f = fixture();
    const { read } = f.chain;
    f.chain.read = async (input) =>
      input.functionName === "owner" && input.address !== f.row.authorization.token
        ? GREEN_GOODS_ACCESS_MANAGER
        : read(input);
    await expect(verifyServiceLiveRoute(f.route, f.chain)).rejects.toThrow(
      "Service deployment receipt, implementation or owner changed"
    );
  });

  it("keeps a voucher token's owner exactly its issuer, even beside managed deployments", async () => {
    const f = fixture();
    for (const pin of [f.route.core, f.route.source, f.route.destination])
      pin.accessManager = GREEN_GOODS_ACCESS_MANAGER;
    const { read } = f.chain;
    f.chain.read = async (input) =>
      input.functionName === "owner" && input.address === f.row.authorization.token
        ? GREEN_GOODS_ACCESS_MANAGER
        : read(input);
    await expect(verifyServiceLiveRoute(f.route, f.chain)).rejects.toThrow(
      "Service voucher token changed"
    );
  });

  it("rejects a contract wallet or unfunded EOA fallback before asking it to sign", async () => {
    for (const failure of ["contract-wallet", "gas"]) {
      const f = fixture();
      if (failure === "gas") f.chain.balance = async () => 0n;
      else {
        const original = f.chain.code;
        f.chain.code = (chain, address) =>
          address === key.buyer ? Promise.resolve("0x6001") : original(chain, address);
      }
      await expect(f.adapter().execute(key, f.action)).rejects.toThrow(
        failure === "gas" ? "native gas" : "member-owned EOA"
      );
      expect(f.sender.sendContractCall).not.toHaveBeenCalled();
    }
  });

  it("keeps an escrow transfer failure retryable despite a successful outer receipt", async () => {
    const f = fixture();
    f.d.allowance = 100n;
    const send = f.sender.sendContractCall;
    f.sender.sendContractCall = vi.fn(async (call, options) => {
      const sent = await send(call, options);
      f.d.pendingAction = "deposit";
      f.d.result.actionSucceeded = false;
      f.d.result.failureHash = H;
      return sent;
    });
    const result = await f.adapter().execute(key, { ...f.action, action: "presentVoucherSetup" });
    const observed = result.snapshot.voucherSetups[0]!;
    expect(observed.destination!.result.depositedUnits).toBe(0n);
    expect(observed.availableActions).toContain("retryVoucherSetupAction");
    expect(observed.availableActions).toContain("revokeVoucherAllowance");
    expect(f.sender.sendContractCall).toHaveBeenCalledOnce();
  });

  it("does not treat an unrelated successful transaction as its own execution", async () => {
    const f = fixture();
    const original = f.chain.transaction;
    f.chain.transaction = async (chain, hash) => ({
      ...(await original(chain, hash)),
      to: account(44),
    });
    await expect(f.adapter().execute(key, f.action)).rejects.toThrow("does not match");
    expect(f.storage.size).toBe(1);
    await expect(f.adapter().read(key)).rejects.toThrow("does not match");
    expect(f.sender.sendContractCall).toHaveBeenCalledOnce();
  });

  it("refuses a changed reviewed fee without a transport send", async () => {
    const f = fixture();
    await expect(
      f.adapter().execute(key, {
        ...f.action,
        action: "dispatchVoucherSetupCommand",
        kind: "authorization",
        expectedDecisionId: null,
        reviewedNativeFee: 9n,
      })
    ).rejects.toThrow("fee-changed");
    expect(f.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("does not reinterpret fictional pilot rewards or exchange observations as live calls", async () => {
    const f = fixture();
    for (const action of [
      { action: "observePilotRole", observation: "work-fulfilled" },
      { action: "deliverPilotReward", asset: "voucher" },
      { action: "quotePilotExchange" },
    ] as const)
      await expect(f.adapter().execute(key, action)).rejects.toThrow(
        "no reviewed live service implementation"
      );
    expect(f.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it.each([
    "reviewed-upgrade",
    "unrelated-call",
    "failed-safe",
  ])("checks actual Safe adoption evidence for %s", async (kind) => {
    const f = fixture();
    f.route.core.receipt.kind = "safe-upgrade";
    const abi = parseAbi([
      "function execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,bytes signatures) returns (bool)",
      "function upgradeTo(address implementation)",
      "event ExecutionSuccess(bytes32 txHash,uint256 payment)",
      "event ExecutionFailure(bytes32 txHash,uint256 payment)",
      "event Upgraded(address indexed implementation)",
    ]);
    const inner = encodeFunctionData({ abi, functionName: "upgradeTo", args: [account(90)] });
    const outer = encodeFunctionData({
      abi,
      functionName: "execTransaction",
      args: [
        kind === "unrelated-call" ? account(99) : (f.route.core.address as `0x${string}`),
        0n,
        inner,
        0,
        0n,
        0n,
        0n,
        account(0),
        account(0),
        "0x1122",
      ],
    });
    const receipt = f.chain.receipt;
    f.chain.receipt = async (chain, hash) =>
      hash === f.route.core.receipt.transactionHash
        ? {
            ...(await receipt(chain, hash)),
            to: f.route.core.owner,
            logs: [
              {
                address: f.route.core.owner,
                topics: encodeEventTopics({
                  abi,
                  eventName: kind === "failed-safe" ? "ExecutionFailure" : "ExecutionSuccess",
                }) as Hex[],
                data: encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [H, 0n]),
              },
              {
                address: f.route.core.address,
                topics: encodeEventTopics({
                  abi,
                  eventName: "Upgraded",
                  args: { implementation: account(90) },
                }) as Hex[],
                data: "0x",
              },
            ],
          }
        : receipt(chain, hash);
    f.chain.transaction = async () => ({
      from: account(8),
      to: f.route.core.owner,
      value: 0n,
      input: outer,
    });
    if (kind === "reviewed-upgrade")
      await expect(verifyServiceLiveRoute(f.route, f.chain)).resolves.toBeUndefined();
    else await expect(verifyServiceLiveRoute(f.route, f.chain)).rejects.toThrow("receipt");
  });

  it.each([
    ["owner", account(66)],
    ["symbol", "OTHER"],
    ["decimals", 6],
  ])("refuses a route whose voucher token now reports another %s", async (functionName, value) => {
    const f = fixture();
    const { read } = f.chain;
    f.chain.read = async (input) =>
      input.address === f.row.authorization.token && input.functionName === functionName
        ? value
        : read(input);
    await expect(verifyServiceLiveRoute(f.route, f.chain)).rejects.toThrow(
      "Service voucher token changed"
    );
  });

  it.each([
    "reviewed-create2",
    "other-address",
    "direct-call",
    "no-proxy-log",
    "deployer-changed",
  ])("checks a CREATE2 deployment receipt for %s", async (kind) => {
    const f = fixture();
    const deployer = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as Address;
    const deployerRuntime =
      "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
    const initCode = "0x60806040" as Hex;
    const created = getContractAddress({
      opcode: "CREATE2",
      from: deployer,
      salt: H,
      bytecode: initCode,
    });
    f.route.core.address = kind === "other-address" ? account(77) : created;
    f.route.core.receipt.kind = "create2";
    const { code, read, receipt } = f.chain;
    const target = kind === "direct-call" ? f.route.core.address : deployer;
    f.chain.code = async (chain, a) =>
      a === deployer ? (kind === "deployer-changed" ? "0x6001" : deployerRuntime) : code(chain, a);
    f.chain.read = async (input) =>
      input.functionName === "commitmentPooling" ? f.route.core.address : read(input);
    f.chain.receipt = async (chain, hash) =>
      hash === f.route.core.receipt.transactionHash
        ? {
            ...(await receipt(chain, hash)),
            to: target,
            contractAddress: null,
            logs:
              kind === "no-proxy-log"
                ? []
                : [{ address: f.route.core.address, topics: [H], data: "0x" }],
          }
        : receipt(chain, hash);
    f.chain.transaction = async () => ({
      from: account(8),
      to: target,
      value: 0n,
      input: `${H}${initCode.slice(2)}`,
    });
    if (kind === "reviewed-create2")
      await expect(verifyServiceLiveRoute(f.route, f.chain)).resolves.toBeUndefined();
    else await expect(verifyServiceLiveRoute(f.route, f.chain)).rejects.toThrow("receipt");
  });
});

describe("a member's agreement to a request's voucher reward", () => {
  const MODULE = account(40);
  /** A routed open request whose 1-voucher reward, in the route's reviewed voucher, is frozen. */
  function rewarded() {
    const f = fixture();
    const asset = f.route.assets[0]!;
    const request = structuredClone(f.s);
    Object.assign(request, {
      mode: "legacy",
      knownService: false,
      coreState: "REQUESTED",
      voucherSetups: [],
    });
    request.pause.core = false;
    request.acceptancePolicy.earned = {
      ...request.acceptancePolicy.earned,
      status: "bound",
      module: MODULE,
      revision: 1n,
      termsHash: H,
      terms: {
        issuer: asset.issuer,
        issuerAuthority: account(30),
        asset: { chainId: 100, token: asset.token, symbol: null, decimals: null },
        totalUnits: 1n,
        allocationPolicy: H,
        serviceTermsRef: H,
        season: 3n,
        issuerApproved: true,
        frozen: true,
      },
      creator: account(30),
      claimType: "individual",
      viewerConsentRevision: 0n,
      modulePaused: false,
    };
    f.dependencies.readSnapshot = async () => structuredClone(request);
    // The reviewed issuer route over the same core pins the reward module, proven like any pin.
    const issuerRoutes = [
      {
        service: f.route,
        adapter: {
          ...f.route.core,
          address: account(44),
          receipt: {
            transactionHash: `0x${account(44).slice(2).padStart(64, "0")}` as Hex,
            blockNumber: 10n,
            blockHash: H,
          },
          guardian: account(11),
          router: account(12),
          sourcePeer: MODULE,
          sourceSelector: 14n,
        },
        adapterSource: {
          address: MODULE,
          owner: account(10),
          receipt: {
            transactionHash: `0x${MODULE.slice(2).padStart(64, "0")}` as Hex,
            blockNumber: 10n,
            blockHash: H,
          },
          runtimeCodeHash: keccak256("0x6001"),
          implementation: { address: account(90), runtimeCodeHash: keccak256("0x6002") },
          guardian: account(11),
          router: account(12),
          remoteSelector: 13n,
        },
        assets: [
          {
            token: { address: asset.token },
            ownerReserve: asset.issuer,
            sourceAuthority: account(30),
          },
        ],
      } as unknown as ServiceIssuerRoute,
    ];
    const sourceState: Record<string, unknown> = {
      guardian: account(11),
      CCIP_ROUTER: account(12),
      LOCAL_CHAIN_ID: 42161n,
      remoteChainId: 100n,
      remotePeer: account(44),
      remoteChainSelector: 13n,
      issuerAuthority: account(30),
    };
    const destinationState: Record<string, unknown> = {
      owner: account(10),
      guardian: account(11),
      CCIP_ROUTER: account(12),
      LOCAL_CHAIN_ID: 100n,
      remoteChainId: 42161n,
      remotePeer: MODULE,
      remoteChainSelector: 14n,
      assetAuthorizations: [account(30), true],
    };
    const read = f.chain.read;
    f.chain.read = async (input) =>
      input.address === MODULE && input.functionName in sourceState
        ? sourceState[input.functionName]
        : input.address === account(44) && input.functionName in destinationState
          ? destinationState[input.functionName]
          : read(input);
    const adapter = () => createLiveServiceAccessAdapter({ ...f.dependencies, issuerRoutes });
    return { f, request, adapter, sourceState, destinationState };
  }

  it("offers it only under the reviewed module and voucher, and sends exactly that agreement", async () => {
    const { f, adapter } = rewarded();
    const read = await adapter().read(key);
    expect(read.availableActions).toEqual(["consentEarnedTerms"]);
    expect(read.capabilities).toMatchObject({ mutation: "onchain", canSignSource: true });
    // The live read names the reward's voucher from the reviewed route.
    expect(read.acceptancePolicy.earned.terms?.asset).toMatchObject({
      symbol: "TEST",
      decimals: 0,
    });
    await adapter().execute(key, {
      action: "consentEarnedTerms",
      expectedRevision: 1n,
      expectedTermsHash: H,
    });
    expect(f.sender.sendContractCall).toHaveBeenCalledTimes(1);
    expect(f.sender.sendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: MODULE,
        chainId: 42161,
        account: key.buyer,
        functionName: "consentTerms",
        args: [key.commitmentId, 1n],
        value: 0n,
      }),
      expect.anything()
    );
  });

  it("composes a fulfilled request with its real destination delivery read without sending", async () => {
    const { f, request, adapter, sourceState, destinationState } = rewarded();
    request.coreState = "FULFILLED";
    destinationState.assetAuthorizations = [account(30), false];
    sourceState.distributionOfCommitment = H;
    sourceState.getDistribution = {
      commitmentId: key.commitmentId,
      payloadHash: H,
      state: 2,
      resultSequence: 0n,
      resultHash: ZERO,
      failureHash: ZERO,
      lastMessageId: H,
    };
    destinationState.getExecutionResult = {
      payloadHash: H,
      sequence: 1n,
      success: true,
      acknowledgmentSequence: 0n,
      failureHash: ZERO,
      acknowledgmentMessageId: ZERO,
      acknowledgmentFailureHash: ZERO,
    };
    const result = await adapter().read(key);
    expect(result.earnedReward).toMatchObject({
      status: "received",
      messageId: H,
      amount: 1n,
      asset: { symbol: "TEST", decimals: 0 },
    });
    expect(f.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it.each([
    ["a module outside the reviewed route", "module"],
    ["a voucher outside the reviewed route", "asset"],
  ] as const)("shows but never offers agreement to %s", async (_case, drift) => {
    const { f, request, adapter } = rewarded();
    if (drift === "module") request.acceptancePolicy.earned.module = account(41);
    else request.acceptancePolicy.earned.terms!.asset.token = account(42);
    // The page still reads the reward as the core reports it; only agreeing is refused.
    const read = await adapter().read(key);
    expect(read.availableActions).not.toContain("consentEarnedTerms");
    expect(read.acceptancePolicy.earned.status).toBe("bound");
    await expect(
      adapter().execute(key, {
        action: "consentEarnedTerms",
        expectedRevision: 1n,
        expectedTermsHash: H,
      })
    ).rejects.toThrow("outside the reviewed route");
    expect(f.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it.each([
    ["guardian", account(50)],
    ["CCIP_ROUTER", account(51)],
    ["LOCAL_CHAIN_ID", 1n],
    ["remoteChainId", 1n],
    ["remotePeer", account(52)],
    ["remoteChainSelector", 99n],
  ])("withholds and refuses consent after earned route %s drifts", async (field, value) => {
    const { f, adapter, sourceState } = rewarded();
    sourceState[field as string] = value;
    const live = adapter();
    expect((await live.read(key)).availableActions).not.toContain("consentEarnedTerms");
    await expect(
      live.execute(key, {
        action: "consentEarnedTerms",
        expectedRevision: 1n,
        expectedTermsHash: H,
      })
    ).rejects.toThrow("Issuer source peer or recovery authority changed");
    expect(f.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("rechecks mutable earned routing before sending, even after a cached successful review", async () => {
    const { f, adapter, sourceState } = rewarded();
    const live = adapter();
    expect((await live.read(key)).availableActions).toContain("consentEarnedTerms");
    sourceState.remotePeer = account(52);
    await expect(
      live.execute(key, {
        action: "consentEarnedTerms",
        expectedRevision: 1n,
        expectedTermsHash: H,
      })
    ).rejects.toThrow("Issuer source peer");
    // The wallet's fresh pre-broadcast check refused the send; no pending transfer remains.
    expect(
      f.storage.get(`green-goods:service-pending:v1:42161:${key.buyer.toLowerCase()}`)
    ).toBeUndefined();
  });

  // Consent must keep the reviewed payout route and authority on both chains. A cached page
  // review cannot authorize a later send after any of these mutable records changes.
  describe.each(["page review", "before send"])("reward verification at %s", (phase) => {
    it.each([
      ["guardian", account(50)],
      ["CCIP_ROUTER", account(51)],
      ["LOCAL_CHAIN_ID", 1n],
      ["remoteChainId", 1n],
      ["remotePeer", account(52)],
      ["remoteChainSelector", 99n],
      ["owner", account(53)],
    ])("refuses a changed destination %s", async (field, value) => {
      const { f, adapter, destinationState } = rewarded();
      const live = adapter();
      if (phase === "before send")
        expect((await live.read(key)).availableActions).toContain("consentEarnedTerms");
      destinationState[field as string] = value;
      if (phase === "page review")
        expect((await live.read(key)).availableActions).not.toContain("consentEarnedTerms");
      await expect(
        live.execute(key, {
          action: "consentEarnedTerms",
          expectedRevision: 1n,
          expectedTermsHash: H,
        })
      ).rejects.toThrow(/changed/);
      expect(f.broadcast).not.toHaveBeenCalled();
      expect(f.storage.size).toBe(0);
    });

    it.each([
      "runtime",
      "implementation",
      "receipt",
    ])("refuses changed destination %s evidence", async (drift) => {
      const { f, adapter } = rewarded();
      const live = adapter();
      if (phase === "before send")
        expect((await live.read(key)).availableActions).toContain("consentEarnedTerms");
      if (drift === "runtime") {
        const code = f.chain.code;
        vi.spyOn(f.chain, "code").mockImplementation(async (chainId, address) =>
          chainId === 100 && address === account(44) ? "0x6003" : code(chainId, address)
        );
      } else if (drift === "implementation") {
        const storage = f.chain.storage;
        vi.spyOn(f.chain, "storage").mockImplementation(async (chainId, address, slot) =>
          chainId === 100 && address === account(44)
            ? `0x${"0".repeat(24)}${account(91).slice(2)}`
            : storage(chainId, address, slot)
        );
      } else {
        const receipt = f.chain.receipt;
        vi.spyOn(f.chain, "receipt").mockImplementation(async (chainId, hash) => {
          const value = await receipt(chainId, hash);
          return chainId === 100 && value.to === account(44)
            ? { ...value, status: "reverted" }
            : value;
        });
      }
      if (phase === "page review")
        expect((await live.read(key)).availableActions).not.toContain("consentEarnedTerms");
      await expect(
        live.execute(key, {
          action: "consentEarnedTerms",
          expectedRevision: 1n,
          expectedTermsHash: H,
        })
      ).rejects.toThrow(/changed/);
      expect(f.broadcast).not.toHaveBeenCalled();
      expect(f.storage.size).toBe(0);
    });

    it.each([
      "terms",
      "source",
      "destination",
      "disabled",
    ])("refuses %s authority drift", async (drift) => {
      const { f, request, adapter, sourceState, destinationState } = rewarded();
      const live = adapter();
      if (phase === "before send")
        expect((await live.read(key)).availableActions).toContain("consentEarnedTerms");
      if (drift === "terms") request.acceptancePolicy.earned.terms!.issuerAuthority = account(54);
      else if (drift === "source") sourceState.issuerAuthority = account(54);
      else
        destinationState.assetAuthorizations = [
          account(drift === "disabled" ? 30 : 54),
          drift !== "disabled",
        ];
      if (phase === "page review")
        expect((await live.read(key)).availableActions).not.toContain("consentEarnedTerms");
      await expect(
        live.execute(key, {
          action: "consentEarnedTerms",
          expectedRevision: 1n,
          expectedTermsHash: H,
        })
      ).rejects.toThrow(/authority|reviewed route/);
      expect(f.broadcast).not.toHaveBeenCalled();
      expect(f.storage.size).toBe(0);
    });
  });

  it("composes earned agreement with the voucher booking without losing holder capabilities", async () => {
    const { request, adapter } = rewarded();
    Object.assign(request, {
      mode: "voucher",
      knownService: true,
      coreState: "OFFERED",
      consent: null,
      currentVoucherSetupId: null,
      nextRequestNonce: 1n,
    });
    const live = adapter();
    const before = await live.read(key);
    expect(before.availableActions).toContain("consentEarnedTerms");
    expect(before.availableActions).not.toContain("requestClaim");
    expect(before.capabilities).toMatchObject({ canSignHolder: true, gnosisHolder: key.buyer });
    request.acceptancePolicy.earned.viewerConsentRevision = 1n;
    const after = await live.read(key);
    expect(after.availableActions).toContain("requestClaim");
    expect(after.availableActions).not.toContain("consentEarnedTerms");
  });

  it.each([
    false,
    true,
  ])("requires current buyer membership before booking reward consent (previously eligible: %s)", async (wasEligible) => {
    const { f, request, adapter } = rewarded();
    Object.assign(request, {
      mode: "voucher",
      knownService: true,
      coreState: "OFFERED",
      consent: null,
      currentVoucherSetupId: null,
      nextRequestNonce: 1n,
    });
    let eligible = wasEligible;
    f.dependencies.membership = async () => eligible;
    const live = adapter();
    if (wasEligible)
      expect((await live.read(key)).availableActions).toContain("consentEarnedTerms");
    eligible = false;
    const current = await live.read(key);
    expect(current.eligibleBuyerGardens).toEqual([]);
    expect(current.availableActions).not.toContain("consentEarnedTerms");
    await expect(
      live.execute(key, {
        action: "consentEarnedTerms",
        expectedRevision: 1n,
        expectedTermsHash: H,
      })
    ).rejects.toThrow("action-unavailable");
    expect(f.broadcast).not.toHaveBeenCalled();
    expect(f.storage.size).toBe(0);
  });
});
