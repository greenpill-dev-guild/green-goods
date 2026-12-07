import { describe, expect, it, vi } from "vitest";
import {
  decodeFunctionData,
  erc20Abi,
  keccak256,
  type Abi,
  type Hex,
  type PublicClient,
} from "viem";
import EscrowABI from "@green-goods/contracts/abis/GnosisVoucherEscrow.json";
import type { GraphQLReader } from "../modules/data/graphql-client";
import { readLiveVoucherWallet } from "../modules/commitment-pooling/service-access-wallet";
import { liveVoucherFixture } from "./fixtures/live-voucher";
import { unavailableServiceAccess } from "../modules/commitment-pooling/data-service-access";
import {
  voucherAuthorizationIdentity,
  voucherFinalDecisionId,
  voucherDepositReceiptHash,
} from "../modules/commitment-pooling/service-access-voucher-hashes";
import type {
  ServiceVoucherAuthorization,
  ServiceVoucherSetup,
} from "../modules/commitment-pooling/service-access-voucher-types";
import type { ServiceChainRead } from "../modules/commitment-pooling/service-access-chain";
import {
  prepareVoucherAllowanceSafeFile,
  prepareVoucherSafeFile,
  prepareVoucherStartSend,
  readLiveVoucherConsole,
} from "../modules/commitment-pooling/voucher-console-live";
import {
  readLiveVoucherReserve,
  VoucherAllowanceRefused,
  voucherReserveTargets,
} from "../modules/commitment-pooling/voucher-reserve-live";

const hash = (digit: string) => `0x${digit.repeat(64)}` as Hex;
const zero = hash("0");
function fixture(active = false) {
  const f = liveVoucherFixture();
  const asset = f.route.assets[0]!;
  const garden = asset.garden!;
  const a: ServiceVoucherAuthorization = {
    version: 2,
    sourceChainId: 42161,
    sourceModule: f.route.source.address,
    coreModule: f.route.core.address,
    commitmentId: 7n,
    termsRevision: 1n,
    termsHash: hash("1"),
    claimHash: hash("2"),
    requestNonce: 1n,
    buyer: f.wallet.account,
    holder: f.wallet.account,
    buyerGarden: garden,
    providerGarden: garden,
    destinationChainId: 100,
    destinationEscrow: f.route.destination.address,
    issuer: asset.issuer,
    token: asset.token,
    voucherUnits: 1_000_000n,
    serviceUnits: 1n,
    unitLabelHash: hash("3"),
    serviceTermsRef: hash("4"),
    remedyTermsRef: hash("5"),
    acceptanceDeadline: 200n,
    remedyPolicy: 1,
  };
  const identity = voucherAuthorizationIdentity(a);
  const setup: ServiceVoucherSetup = {
    ...identity,
    authorization: a,
    complete: true,
    relationship: "current",
    asset: { chainId: 100, token: asset.token, symbol: asset.symbol, decimals: 6 },
    source: {
      timestamp: 100n,
      decision: active ? "activate" : "none",
      decisionId: active ? hash("6") : null,
      acceptedEver: null,
      acceptedReceiptHash: null,
      authorizationDispatched: true,
      decisionDispatched: active,
      setupResult: null,
      finalResult: null,
    },
    destination: null,
    acknowledgments: {
      setup: {
        destinationSequence: null,
        sentSequence: null,
        sourceObservedSequence: 0n,
        pending: null,
        sent: false,
      },
      final: {
        destinationSequence: null,
        sentSequence: null,
        sourceObservedSequence: 0n,
        pending: null,
        sent: false,
      },
    },
    fees: {
      authorization: null,
      decision: null,
      holderAbortRequest: null,
      setupAcknowledgment: null,
      finalAcknowledgment: null,
    },
    availableActions: [],
  };
  const key = {
    sourceChainId: 42161,
    coreModule: f.route.core.address,
    commitmentId: 7n,
    buyer: f.wallet.account,
  };
  const snapshot = unavailableServiceAccess(key);
  Object.assign(snapshot, {
    mode: "voucher",
    evidence: "onchain",
    sourceTimestamp: 100n,
    currentVoucherSetupId: identity.setupId,
    offer: {
      route: "voucher",
      revision: 1n,
      termsHash: a.termsHash,
      serviceTermsRef: a.serviceTermsRef,
      remedyTermsRef: a.remedyTermsRef,
      serviceUnits: 1n,
      unitLabel: "visits",
      providerGarden: garden,
      gdPrice: 0n,
      voucher: { asset: setup.asset, issuer: asset.issuer, units: a.voucherUnits },
    },
    consent: {
      revision: 1n,
      requestNonce: 1n,
      termsHash: a.termsHash,
      claimHash: a.claimHash,
      buyerGarden: garden,
      voucherHolder: f.wallet.account,
      state: active ? "accepted" : "pending",
    },
    voucherSetups: [setup],
    pause: { core: false, sourceVoucher: false, destinationVoucher: false },
  });
  const raw = {
    version: 2,
    setupId: identity.setupId,
    authorizationHash: identity.authorizationHash,
    resultSequence: 1n,
    phase: active ? 3 : 1,
    decision: active ? 1 : 0,
    issuerApproved: active,
    depositReceiptHash: active ? voucherDepositReceiptHash(a) : zero,
    depositedUnits: active ? a.voucherUnits : 0n,
    setupRefundedUnits: 0n,
    appliedDecisionId: active ? hash("6") : zero,
    actionSucceeded: true,
    failureHash: zero,
  };
  const read = f.chain.read;
  f.chain.read = async (input) => {
    switch (input.functionName) {
      case "paused":
        return false;
      case "quoteSetupCommand":
      case "quoteSetupAbortRequest":
      case "quoteSetupAcknowledgment":
        return 1n;
      case "allowance":
        return 0n;
      case "getSetupExecution":
        return {
          authorization: "0x",
          result: raw,
          pendingAction: 0,
          decision: 0,
          failureReason: zero,
          issuerReturnCeiling: 0n,
          holderAbortRequested: false,
          setupAcknowledgment: { sequence: 0n, messageId: zero, failureHash: zero },
          finalAcknowledgment: { sequence: 0n, messageId: zero, failureHash: zero },
          finalSequence: 0n,
          finalAllocation: {
            decisionId: zero,
            activationDecisionId: zero,
            issuerReturnApprovalAtFreeze: 0n,
            allocation: {},
            release: {},
            refund: {},
          },
        };
      default:
        return read(input);
    }
  };
  const row = {
    id: `42161-${f.route.source.address.toLowerCase()}-${identity.setupId}`,
    chainId: 42161,
    moduleAddress: f.route.source.address,
    coreModule: f.route.core.address,
    providerGarden: garden,
    setupId: identity.setupId,
    commitmentId: "7",
    buyer: f.wallet.account,
    holder: f.wallet.account,
    authorizationSeen: true,
  };
  f.reader.query = vi.fn().mockResolvedValue({ data: { VoucherServiceSetup: [row] } });
  const input = { chainId: 42161, garden };
  const deps = {
    routes: [f.route],
    issuerRoutes: f.issuerRoutes,
    chain: f.chain,
    reader: f.reader,
    readSnapshot: async () => structuredClone(snapshot),
  };
  return { ...f, a, setup, snapshot, raw, row, input, deps };
}

function expectPoolUnavailable(
  wallet: Awaited<ReturnType<typeof readLiveVoucherWallet>>,
  previous: Awaited<ReturnType<typeof readLiveVoucherWallet>>
) {
  expect(wallet).toMatchObject({
    evidence: "onchain",
    reason: null,
    complete: false,
    bookings: previous.bookings,
    returns: previous.returns,
  });
  expect(
    wallet.holdings.map(({ available, issuer }) => ({ available, asset: issuer.asset }))
  ).toEqual(previous.holdings.map(({ available, issuer }) => ({ available, asset: issuer.asset })));
  for (const [index, issuer] of wallet.issuers.entries()) {
    expect(issuer.standing).toEqual({ bookings: "open", exchange: "unavailable" });
    expect(issuer.exchanges).toEqual(
      previous.issuers[index]!.exchanges!.map((listing) => ({
        ...listing,
        status: "unavailable",
        holding: null,
        limit: null,
      }))
    );
  }
}

describe("live voucher steward integration", () => {
  it("reads pending asks and exports the exact zero-value Gnosis Safe approval without sending", async () => {
    const f = fixture();
    const view = await readLiveVoucherConsole(f.input, f.deps);
    expect(view.status).toBe("observed");
    expect(view.asks).toHaveLength(1);
    expect(view.reserve).toBeNull(); // No invented published capacity or reserve policy.
    const ask = view.asks[0]!;
    expect(ask.setup).toMatchObject({
      issuerApproved: false,
      depositedUnits: 0n,
      depositConfirmed: false,
    });
    const file = await prepareVoucherSafeFile(f.input, { kind: "approve", ask }, f.deps);
    expect(file).toMatchObject({
      version: "1.0",
      chainId: "100",
      meta: { createdFromSafeAddress: f.a.issuer },
      transactions: [{ to: f.route.destination.address, value: "0" }],
    });
    expect(
      decodeFunctionData({ abi: EscrowABI as Abi, data: file.transactions[0]!.data })
    ).toMatchObject({
      functionName: "approveSetupAuthorization",
      args: [f.setup.setupId, f.setup.authorizationHash],
    });
    expect((await readLiveVoucherConsole(f.input, f.deps)).asks[0]!.setup!.issuerApproved).toBe(
      false
    );
  });
  it("keeps a member issuer out of the collective Safe-file path", async () => {
    const f = fixture();
    const ask = (await readLiveVoucherConsole(f.input, f.deps)).asks[0]!;
    ask.issuer = {
      kind: "individual",
      account: f.wallet.account,
      name: "Member issuer",
      chainId: 100,
      decimals: 6,
    };
    await expect(prepareVoucherSafeFile(f.input, { kind: "approve", ask }, f.deps)).rejects.toThrow(
      "Member issuers do not use Safe files"
    );
  });
  it.each([
    "consent",
    "deadline",
    "issuer",
    "paused",
    "scope",
    "quantity",
  ])("rejects a changed %s before exporting", async (change) => {
    const f = fixture();
    const ask = (await readLiveVoucherConsole(f.input, f.deps)).asks[0]!;
    if (change === "consent") f.snapshot.consent!.claimHash = hash("9");
    if (change === "deadline") f.snapshot.sourceTimestamp = 201n;
    if (change === "issuer" && ask.issuer.kind === "collective") ask.issuer.safe = f.wallet.account;
    if (change === "paused") f.snapshot.pause.core = true;
    if (change === "scope") f.snapshot.key.coreModule = f.wallet.account;
    if (change === "quantity") ask.setup!.voucherUnits = 2_000_000n;
    await expect(
      prepareVoucherSafeFile(f.input, { kind: "approve", ask }, f.deps)
    ).rejects.toThrow();
  });
  it("uses canonical active service units and prepares a bounded mutual-return permission", async () => {
    const f = fixture(true);
    const view = await readLiveVoucherConsole(f.input, f.deps);
    const booking = view.bookings[0]!;
    expect(booking.service).toMatchObject({ kind: "units", units: 1n, label: "visits" });
    const file = await prepareVoucherSafeFile(
      f.input,
      { kind: "return", booking, ceiling: 500_000n },
      f.deps
    );
    expect(
      decodeFunctionData({ abi: EscrowABI as Abi, data: file.transactions[0]!.data })
    ).toMatchObject({
      functionName: "authorizeReturn",
      args: [f.setup.setupId, f.setup.authorizationHash, 500_000n],
    });
    await expect(
      prepareVoucherSafeFile(f.input, { kind: "return", booking, ceiling: 1_000_001n }, f.deps)
    ).rejects.toThrow("ceiling");
    await expect(
      prepareVoucherSafeFile(f.input, { kind: "retry", booking }, f.deps)
    ).rejects.toThrow("pending or failed frozen transfer");
  });

  // PRD-1669: hub days are undated passes. A started hub-day booking reads as a visit whose report
  // is due, a report is the promise's evidence that parses as one, and other evidence stays
  // ordinary.
  describe("hub-day visits", () => {
    const hubDay = (active: boolean, evidence: Record<string, unknown>) => {
      const f = fixture(active);
      f.snapshot.offer!.unitLabel = "hours";
      const issuerRoutes = structuredClone(f.issuerRoutes);
      for (const route of issuerRoutes)
        for (const asset of route.assets) asset.service.unit = "hub visits";
      const setups = { data: { VoucherServiceSetup: [f.row] } };
      f.reader.query = vi.fn(async (query: string) =>
        query.includes("VoucherVisitEvidence")
          ? {
              data: {
                CommitmentEvent: Object.keys(evidence).map((cid, index) => ({
                  id: `42161-0x${"e".repeat(64)}-${index}`,
                  chainId: 42161,
                  commitmentId: "7",
                  eventType: "EVIDENCE_ATTACHED",
                  actor: f.wallet.account,
                  data: cid,
                  txHash: `0x${String(index).repeat(64)}`,
                  timestamp: 1_000 - index,
                })),
              },
            }
          : query.includes("VoucherPromiseFacts")
            ? {
                data: {
                  // The holder leads this promise in the fixture, so its evidence may report.
                  Commitment: [
                    {
                      id: "42161-7",
                      chainId: 42161,
                      commitmentId: "7",
                      leadProvider: f.wallet.account,
                      garden: null,
                      dueDate: "1800000000",
                      cycleEntityId: null,
                    },
                  ],
                },
              }
            : setups
      ) as GraphQLReader["query"];
      const readJson = vi.fn(async (cid: string) => evidence[cid]);
      return { ...f, readJson, deps: { ...f.deps, issuerRoutes, readJson } };
    };
    const visitReport = (usableHours: number) => ({
      version: 1,
      visit: {
        visitedOn: "2026-12-04",
        checkedIn: true,
        usableHours,
        ofHours: 1,
      },
    });

    it("reads no visit for a booking not yet started", async () => {
      const f = hubDay(false, {});
      const view = await readLiveVoucherConsole(f.input, f.deps);
      expect(view.bookings).toEqual([]);
      expect(f.readJson).not.toHaveBeenCalled();
    });

    it("reads a started hub day as a visit whose report is due", async () => {
      const f = hubDay(true, {
        bafybeiffffffffffffffffffffffffffffffffffffffffffffffffffff: {
          version: 1,
          note: "Fixed the inverter",
        },
      });
      const view = await readLiveVoucherConsole(f.input, f.deps);
      expect(view.bookings[0]!.service).toMatchObject({
        kind: "visit",
        hours: 1,
        report: null,
        sent: false,
        returnCeiling: 0n,
      });
      // The promise's own due date, after which anyone may expire it.
      expect(view.bookings[0]!.dueAt).toBe(1_800_000_000);
    });

    // PRD-1668: a report whose send for confirmation didn't go still waits on the steward.
    it("reads a visit as sent once its promise went for the member's confirmation", async () => {
      const f = hubDay(true, {
        bafybeiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa: visitReport(1),
      });
      f.snapshot.coreState = "READY_FOR_CONFIRMATION";
      const view = await readLiveVoucherConsole(f.input, f.deps);
      expect(view.bookings[0]!.service).toMatchObject({ kind: "visit", sent: true });
    });

    it("reads the visit's report, and the day it records, from the promise's evidence", async () => {
      const f = hubDay(true, {
        bafybeiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa: visitReport(1),
      });
      const view = await readLiveVoucherConsole(f.input, f.deps);
      // Reported, but not yet ReadyForConfirmation: not fully reported until it is sent.
      expect(view.bookings[0]!.service).toMatchObject({
        kind: "visit",
        report: { visitedOn: "2026-12-04", checkedIn: true, usableHours: 1, ofHours: 1 },
        sent: false,
      });
    });

    it("keeps a malformed report as ordinary evidence, so the report stays due", async () => {
      const f = hubDay(true, {
        bafybeigggggggggggggggggggggggggggggggggggggggggggggggggggg: visitReport(3),
      });
      const view = await readLiveVoucherConsole(f.input, f.deps);
      expect(view.bookings[0]!.service).toMatchObject({ kind: "visit", report: null });
    });

    it("marks the read incomplete when the evidence can't be read", async () => {
      const f = hubDay(true, {
        bafybeiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa: visitReport(1),
      });
      f.readJson.mockRejectedValue(new Error("gateway timeout"));
      const view = await readLiveVoucherConsole(f.input, f.deps);
      expect(view.bookings[0]!.service).toMatchObject({ kind: "visit", report: null });
      expect(view.incomplete).toBe(true);
    });
  });

  // PRD-1462: a booking whose promise was canceled or expired keeps its vouchers in escrow until
  // the issuer proposes a return, so the console says it ended early, not that it is under way.
  it.each([
    "CANCELLED",
    "EXPIRED",
  ])("reads a started booking whose promise is %s as ended early", async (coreState) => {
    const f = fixture(true);
    f.snapshot.coreState = coreState;
    const view = await readLiveVoucherConsole(f.input, f.deps);
    expect(view.bookings[0]!.stage).toEqual({
      kind: "ended-early",
      returnLimit: 1_000_000n,
      returnCeiling: 0n,
    });
    // Ended, the promise can't be expired again, and takes no evidence or send.
    expect(view.bookings[0]).toMatchObject({ expirable: false, accepted: false });
  });

  it("reads a live promise as expirable and accepting evidence, a disputed one as neither", async () => {
    const f = fixture(true);
    f.snapshot.coreState = "ACCEPTED";
    expect((await readLiveVoucherConsole(f.input, f.deps)).bookings[0]).toMatchObject({
      expirable: true,
      accepted: true,
    });
    f.snapshot.coreState = "READY_FOR_CONFIRMATION";
    expect((await readLiveVoucherConsole(f.input, f.deps)).bookings[0]).toMatchObject({
      expirable: true,
      accepted: false,
    });
    f.snapshot.coreState = "DISPUTED";
    expect((await readLiveVoucherConsole(f.input, f.deps)).bookings[0]).toMatchObject({
      expirable: false,
      accepted: false,
    });
  });

  // PRD-1669 (CodeRabbit): the escrow accepts a return authorized at zero and keeps only the
  // ceiling, so where a zero decides the row, the console reads `RedemptionReturnAuthorized`.
  // A failed lookup comes first here, since a found authorization is kept for the session.
  it("marks the read incomplete when the authorization can't be read", async () => {
    const f = fixture(true);
    f.snapshot.coreState = "CANCELLED";
    const failing = vi.fn(async () => Promise.reject(new Error("logs capped")));
    const view = await readLiveVoucherConsole(f.input, {
      ...f.deps,
      chain: { ...f.chain, returnAuthorized: failing },
    });
    expect(view.bookings[0]!.stage).toMatchObject({ kind: "ended-early", returnCeiling: 0n });
    expect(view.incomplete).toBe(true);
  });

  it("reads an authorization only where it decides the row, and keeps one found", async () => {
    const f = fixture(true);
    const returnAuthorized = vi.fn(async () => true);
    const deps = { ...f.deps, chain: { ...f.chain, returnAuthorized } };
    // A booking under way decides nothing by it.
    await readLiveVoucherConsole(f.input, deps);
    expect(returnAuthorized).not.toHaveBeenCalled();
    f.snapshot.coreState = "CANCELLED";
    const view = await readLiveVoucherConsole(f.input, deps);
    expect(view.bookings[0]!.stage).toMatchObject({
      kind: "ended-early",
      returnCeiling: 0n,
      returnAuthorized: true,
    });
    expect(returnAuthorized).toHaveBeenCalledWith(
      f.route.destination.address,
      f.setup.setupId,
      f.route.destination.receipt.blockNumber
    );
    await readLiveVoucherConsole(f.input, deps);
    expect(returnAuthorized).toHaveBeenCalledTimes(1);
  });

  it("hydrates account-wide wallet bookings from canonical custody", async () => {
    const f = fixture(true);
    const wallet = await readLiveVoucherWallet(f.wallet, f.deps);
    expect(wallet).toMatchObject({ evidence: "onchain", complete: false, reason: null });
    expect(wallet.bookings).toHaveLength(1);
    expect(wallet.bookings[0]).toMatchObject({
      held: 1_000_000n,
      stage: "held",
      booking: { setupId: f.setup.setupId },
    });
  });
  it.each([
    ["refund", "pending"],
    ["release", "pending"],
    ["both", "pending"],
    ["refund", "failed"],
    ["release", "failed"],
    ["both", "failed"],
    ["both", "mixed"],
  ] as const)("exports the required frozen %s legs in %s state and refuses delivered legs", async (failed, progress) => {
    const f = fixture(true);
    const release = failed === "refund" ? 0n : failed === "both" ? 500_000n : 1_000_000n;
    const refund = 1_000_000n - release;
    const allocation = {
      approvedDeliveredServiceUnits: release > 0n ? 1n : 0n,
      releaseVoucherUnits: release,
      refundVoucherUnits: refund,
    };
    const decisionId = voucherFinalDecisionId(f.a, hash("6"), allocation, 1_000_000n);
    const leg = (units: bigint, failed: boolean) => ({
      state: units === 0n ? 0 : failed ? 2 : 1,
      attempts: units > 0n && failed ? 1n : 0n,
      failureHash: units > 0n && failed ? hash("8") : zero,
    });
    const final = {
      protocolVersion: 2,
      setupId: f.setup.setupId,
      payloadHash: f.setup.authorizationHash,
      sequence: 1n,
      activationDecisionId: hash("6"),
      decisionId,
      issuerReturnApprovalAtFreeze: 1_000_000n,
      allocation,
      release: leg(release, progress === "failed"),
      refund: leg(refund, progress !== "pending"),
    };
    const read = f.chain.read;
    f.chain.read = async (input) => {
      if (input.functionName === "getFinalResult") return final;
      if (input.functionName === "quoteFinalAcknowledgment") return 1n;
      const value = await read(input);
      if (input.functionName === "getSetupExecution")
        return {
          ...(value as object),
          issuerReturnCeiling: 1_000_000n,
          finalSequence: 1n,
          finalAllocation: {
            decisionId,
            activationDecisionId: hash("6"),
            issuerReturnApprovalAtFreeze: 1_000_000n,
            allocation,
            release: final.release,
            refund: final.refund,
          },
        };
      return value;
    };
    const booking = (await readLiveVoucherConsole(f.input, f.deps)).bookings[0]!;
    expect(booking.stage.kind).toBe(
      progress === "pending"
        ? "transfer-pending"
        : final.release.state === 2
          ? "transfer-failed"
          : "return-failed"
    );
    expect(booking.stage).toMatchObject({ units: 1_000_000n });
    const file = await prepareVoucherSafeFile(f.input, { kind: "retry", booking }, f.deps);
    expect(
      file.transactions.map((tx) => decodeFunctionData({ abi: EscrowABI as Abi, data: tx.data }))
    ).toMatchObject(
      [
        release > 0n
          ? { functionName: "executeFinalLeg", args: [f.setup.setupId, decisionId, 0] }
          : null,
        refund > 0n
          ? { functionName: "executeFinalLeg", args: [f.setup.setupId, decisionId, 1] }
          : null,
      ].filter(Boolean)
    );
    for (const leg of [final.release, final.refund])
      if (leg.state === 1 || leg.state === 2) {
        leg.state = 3;
        leg.attempts = 1n;
        leg.failureHash = zero;
      }
    await expect(
      prepareVoucherSafeFile(f.input, { kind: "retry", booking }, f.deps)
    ).rejects.toThrow("pending or failed frozen transfer");
  });
  it.each([
    ["rpc", "chain-unreadable"],
    ["implementation", "route-changed"],
    ["owner", "route-changed"],
  ] as const)("replaces prior observations when route %s verification fails", async (failure, reason) => {
    const f = fixture();
    expect((await readLiveVoucherConsole(f.input, f.deps)).asks).toHaveLength(1);
    if (failure === "rpc")
      f.chain.code = async () => {
        throw new Error("RPC unavailable");
      };
    if (failure === "implementation") f.chain.storage = async () => zero;
    if (failure === "owner") {
      const read = f.chain.read;
      f.chain.read = async (input) =>
        input.functionName === "owner" ? f.wallet.account : read(input);
    }
    expect(await readLiveVoucherConsole(f.input, f.deps)).toMatchObject({
      status: "unavailable",
      reason,
      asks: [],
      bookings: [],
    });
  });
  it.each([
    "adapter",
    "token",
    "escrow",
    "registry",
    "limiter",
    "pool",
  ] as const)("invalidates only observations depending on changed %s proxy state", async (name) => {
    for (const failure of ["code", "implementation", "implementation-code", "owner"] as const) {
      const f = fixture(true);
      const previous = await readLiveVoucherWallet(f.wallet, f.deps);
      const pool = f.issuerRoutes[0]!.pools[0]!;
      expect(previous.bookings).toHaveLength(1);
      expect(previous.holdings.map((holding) => holding.available)).toEqual([17n, 3n]);
      expect(previous.issuers[0]!.exchanges).toMatchObject([
        {
          poolId: pool.id,
          poolAddress: pool.deployment.address,
          status: "listed",
          holding: 17n,
          limit: 20_000_000n,
        },
      ]);
      const pin =
        name === "token"
          ? { ...f.route.assets[0]!, address: f.route.assets[0]!.token }
          : name === "escrow"
            ? f.route.destination
            : f.route.walletState![name];
      const code = f.chain.code;
      const storage = f.chain.storage;
      const read = f.chain.read;
      f.chain.code = async (id, address) =>
        (failure === "code" && address.toLowerCase() === pin.address.toLowerCase()) ||
        (failure === "implementation-code" &&
          address.toLowerCase() === pin.implementation.address.toLowerCase())
          ? "0x6003"
          : code(id, address);
      f.chain.storage = async (id, address, slot) =>
        failure === "implementation" && address.toLowerCase() === pin.address.toLowerCase()
          ? zero
          : storage(id, address, slot);
      f.chain.read = async (input) =>
        failure === "owner" &&
        input.functionName === "owner" &&
        input.address.toLowerCase() === pin.address.toLowerCase()
          ? f.wallet.account
          : read(input);
      const wallet = await readLiveVoucherWallet(f.wallet, f.deps);
      if (name === "adapter" || name === "token" || name === "escrow") {
        expect(wallet).toMatchObject({
          evidence: "unavailable",
          reason: "canonical-read-unavailable",
          issuers: [],
          holdings: [],
          bookings: [],
          returns: [],
        });
      } else expectPoolUnavailable(wallet, previous);
    }
  });
  it.each([
    "assetAuthorizations",
    "have",
    "limitOf",
    "balanceOf",
  ])("invalidates only observations depending on %s when its read fails", async (functionName) => {
    const f = fixture(true);
    const previous = await readLiveVoucherWallet(f.wallet, f.deps);
    expect(previous.bookings).toHaveLength(1);
    expect(previous.holdings.map((holding) => holding.available)).toEqual([17n, 3n]);
    expect(previous.issuers[0]!.exchanges).toMatchObject([
      { status: "listed", holding: 17n, limit: 20_000_000n },
    ]);
    const read = f.chain.read;
    f.chain.read = async (input) => {
      if (input.functionName === functionName) throw new Error("RPC unavailable");
      return read(input);
    };
    const wallet = await readLiveVoucherWallet(f.wallet, f.deps);
    if (functionName === "have" || functionName === "limitOf")
      expectPoolUnavailable(wallet, previous);
    else
      expect(wallet).toMatchObject({
        evidence: "unavailable",
        reason: "canonical-read-unavailable",
        issuers: [],
        holdings: [],
        bookings: [],
        returns: [],
      });
  });
  it.each([
    "core",
    "sourceVoucher",
    "destinationVoucher",
  ] as const)("marks pending approval paused when %s is paused", async (component) => {
    const f = fixture();
    if (component === "destinationVoucher") {
      const read = f.chain.read;
      f.chain.read = async (input) => (input.functionName === "paused" ? true : read(input));
    } else f.snapshot.pause[component] = true;
    expect((await readLiveVoucherConsole(f.input, f.deps)).asks[0]).toMatchObject({ paused: true });
  });
  it("preserves the live pilot's same-address buyer and holder boundary", async () => {
    const f = fixture(true);
    f.snapshot.voucherSetups[0]!.authorization.holder = f.route.core.owner;
    expect(await readLiveVoucherConsole(f.input, f.deps)).toMatchObject({
      status: "unavailable",
      reason: "chain-unreadable",
      bookings: [],
    });
  });
  it("does not turn missing tables into an observed empty console", async () => {
    const f = fixture();
    f.reader.query = async () => ({ error: new Error("VoucherServiceSetup missing") });
    expect(await readLiveVoucherConsole(f.input, f.deps)).toMatchObject({
      status: "unavailable",
      reason: "index-unavailable",
      asks: [],
      bookings: [],
      reserve: null,
    });
  });
  it("warns of missing bookings while an activation crosses, the index trails or its progress is unknown", async () => {
    const f = fixture();
    const now = 1_800_000_000;
    let processedAt = now - 30;
    const setups = { data: { VoucherServiceSetup: [f.row] } };
    const progress = {
      data: { chain_metadata: [{ chain_id: 42161, latest_processed_block: "9" }] },
    };
    f.reader.query = vi.fn(async (_query: unknown, _variables?: unknown, operation?: string) =>
      operation === "getPoolFundingFreshness" ? progress : setups
    ) as unknown as GraphQLReader["query"];
    const deps = {
      ...f.deps,
      now,
      createClient: () =>
        ({ getBlock: async () => ({ timestamp: BigInt(processedAt) }) }) as unknown as PublicClient,
    };
    expect(await readLiveVoucherConsole(f.input, deps)).toMatchObject({
      status: "observed",
      incomplete: false,
    });
    // Accepted on Arbitrum but not yet activated on Gnosis: neither an ask nor a booking yet.
    f.snapshot.consent!.state = "accepted";
    expect(await readLiveVoucherConsole(f.input, deps)).toMatchObject({
      asks: [],
      bookings: [],
      incomplete: true,
    });
    f.snapshot.consent!.state = "pending";
    processedAt = now - 600;
    expect((await readLiveVoucherConsole(f.input, deps)).incomplete).toBe(true);
    f.reader.query = vi.fn().mockResolvedValue(setups);
    expect((await readLiveVoucherConsole(f.input, deps)).incomplete).toBe(true);
  });
  it("rejects a foreign indexed scope without displaying its records", async () => {
    const f = fixture();
    f.row.providerGarden = f.wallet.account;
    expect(await readLiveVoucherConsole(f.input, f.deps)).toMatchObject({
      status: "unavailable",
      reason: "index-unavailable",
      asks: [],
      bookings: [],
    });
  });
});

describe("a steward's start of a booking they accepted (DL-193)", () => {
  const STEWARD = "0x0000000000000000000000000000000000000777" as const;
  const target = (f: ReturnType<typeof fixture>) => ({
    commitmentId: 7n,
    buyer: f.a.buyer,
    setupId: f.setup.setupId,
  });
  /** The source has accepted the booking; nothing has started it. */
  const accept = (f: ReturnType<typeof fixture>) => {
    const row = f.snapshot.voucherSetups[0]!;
    row.source.acceptedEver = {
      setupModule: f.a.sourceModule,
      claimHash: f.a.claimHash,
      termsRevision: f.a.termsRevision,
      requestNonce: f.a.requestNonce,
      setupId: f.setup.setupId,
      authorizationHash: f.setup.authorizationHash,
      depositReceiptHash: voucherDepositReceiptHash(f.a),
    };
    row.source.acceptedReceiptHash = hash("8");
    f.snapshot.consent!.state = "accepted";
  };

  it("prices the start before acceptance from the booking's own message quote", async () => {
    const f = fixture();
    const view = await readLiveVoucherConsole(f.input, f.deps);
    expect(view.asks[0]!.setup?.startFee).toBe(1n);
  });

  it("reads the booking again and records its start from the steward's account", async () => {
    const f = fixture();
    accept(f);
    const read = vi.spyOn(f.deps, "readSnapshot");
    const next = await prepareVoucherStartSend(f.input, target(f), STEWARD, f.deps);
    expect(read).toHaveBeenCalledTimes(1);
    expect(next.state).toMatchObject({
      kind: "send",
      act: { action: "finalizeVoucherActivation", expectedAcceptedReceiptHash: hash("8") },
    });
    expect(next.call).toMatchObject({
      account: STEWARD,
      chainId: 42161,
      address: f.route.source.address,
      functionName: "finalizeActivation",
      args: [f.setup.setupId, f.setup.authorizationHash],
      value: 0n,
    });
  });

  it("builds nothing for a booking the source hasn't accepted", async () => {
    const f = fixture();
    await expect(prepareVoucherStartSend(f.input, target(f), STEWARD, f.deps)).resolves.toEqual({
      state: { kind: "notAccepted" },
      call: null,
    });
  });

  it("refuses a booking from another garden", async () => {
    const f = fixture();
    accept(f);
    await expect(
      prepareVoucherStartSend(
        { ...f.input, garden: "0x0000000000000000000000000000000000000abc" },
        target(f),
        STEWARD,
        f.deps
      )
    ).rejects.toThrow();
  });
});

// PRD-1671: the console's reserve reads the terms from the issuer's own live offers, and counts
// the open bookings it found.
describe("the console's reserve", () => {
  it("reads the reserve with the issuer's live offers and its open bookings", async () => {
    const f = fixture(true);
    f.snapshot.offer!.unitLabel = "hours";
    const asset = f.route.assets[0]!;
    const read: ServiceChainRead = async (input) => {
      if (input.chainId === 100 && input.functionName === "balanceOf") return 8_000_000n;
      if (input.chainId === 100 && input.functionName === "allowance") return 0n;
      if (input.chainId === 100 && input.functionName === "totalSupply") return 20_000_000n;
      return f.chain.read(input);
    };
    const view = await readLiveVoucherConsole(f.input, {
      ...f.deps,
      reserve: {
        read,
        safeApproval: async () => 0n,
        fetchPolicy: async () => new Uint8Array(),
        issuerRoutes: f.issuerRoutes,
      },
    });
    expect(asset.reservePolicy).toBeUndefined();
    expect(view.reserve).toMatchObject({
      inReserve: 8_000_000n,
      openBookings: view.bookings.length,
      terms: { version: 1n, returns: { kind: "usable-hours", of: 1 } },
    });
    expect(view.bookings).toHaveLength(1);
  });
});

// PRD-1671: Raise Allowance's Safe file reads the reserve again and refuses on that read, never on
// the snapshot the dialog showed, and tells its signers the bound it applies.
describe("Raise Allowance's Safe file", () => {
  const VOUCHER = 1_000_000n;
  const REFERENCE = "https://policies.example/tsv-reserve.json";
  const setup = () => {
    const f = fixture(true);
    const asset = f.route.assets[0]!;
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        kind: "green-goods:voucher-reserve-policy",
        chainId: 100,
        token: asset.token,
        issuer: asset.issuer,
        decimals: asset.decimals,
        ceiling: (12n * VOUCHER).toString(),
        allowanceCeiling: (6n * VOUCHER).toString(),
      })
    );
    asset.reservePolicy = { reference: REFERENCE, digest: keccak256(bytes) };
    const state = { inReserve: 8n * VOUCHER };
    const read: ServiceChainRead = async (input) => {
      if (input.chainId === 100 && input.functionName === "balanceOf") return state.inReserve;
      if (input.chainId === 100 && input.functionName === "allowance") return 0n;
      if (input.chainId === 100 && input.functionName === "totalSupply") return 20n * VOUCHER;
      return f.chain.read(input);
    };
    const reserve = {
      read,
      safeApproval: async () => 4n * VOUCHER,
      fetchPolicy: async () => bytes,
      readTitle: async () => null,
      issuerRoutes: f.issuerRoutes,
    };
    const deps = { ...f.deps, reserve };
    const expected = async () =>
      (await readLiveVoucherReserve(
        { route: f.route, garden: f.input.garden, openBookings: 0 },
        { ...reserve, reader: f.reader }
      ))!;
    const refusal = (fn: () => Promise<unknown>) =>
      fn().then(
        () => null,
        (error: unknown) => (error instanceof VoucherAllowanceRefused ? error.reason : error)
      );
    return { f, asset, state, deps, expected, refusal };
  };

  it("approves the reward adapter from the reserve Safe, naming the bound it applies", async () => {
    const { f, asset, deps, expected } = setup();
    const snapshot = await expected();
    expect(snapshot.allowance.ceiling).toBe(6n * VOUCHER);
    const file = await prepareVoucherAllowanceSafeFile(f.input, snapshot, 5n * VOUCHER, deps);
    const targets = voucherReserveTargets(f.route, f.input.garden, f.issuerRoutes)!;
    expect(file).toMatchObject({
      chainId: "100",
      meta: { createdFromSafeAddress: asset.issuer },
      transactions: [{ to: targets.token, value: "0" }],
    });
    expect(file.transactions).toHaveLength(1);
    expect(decodeFunctionData({ abi: erc20Abi, data: file.transactions[0]!.data })).toEqual({
      functionName: "approve",
      args: [targets.adapter, 5n * VOUCHER],
    });
    expect(file.meta.description).toContain(`allowance ceiling ${6n * VOUCHER}`);
    expect(file.meta.description).toContain(`In reserve ${8n * VOUCHER}`);
  });

  it("refuses on the reserve as read again: a policy gone missing, or less in reserve", async () => {
    const { f, asset, state, deps, expected, refusal } = setup();
    const snapshot = await expected();
    state.inReserve = 4n * VOUCHER;
    expect(
      await refusal(() => prepareVoucherAllowanceSafeFile(f.input, snapshot, 5n * VOUCHER, deps))
    ).toBe("above-reserve");
    state.inReserve = 8n * VOUCHER;
    asset.reservePolicy = undefined;
    expect(
      await refusal(() => prepareVoucherAllowanceSafeFile(f.input, snapshot, 5n * VOUCHER, deps))
    ).toBe("policy-missing");
  });
});
