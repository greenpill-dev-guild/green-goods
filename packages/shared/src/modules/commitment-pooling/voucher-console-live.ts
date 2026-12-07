import EscrowABI from "@green-goods/contracts/abis/GnosisVoucherEscrow.json";
import { type Abi, encodeFunctionData, type Hex, type PublicClient } from "viem";
import { createPublicClientForChain } from "../../config/pimlico";
import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import type { GraphQLReader } from "../data/graphql-client";
import type { ContractCall } from "../transactions/types";
import { LEDGER_MAX_AGE_SECONDS, ledgerAgeSeconds } from "./data-pool-funding-freshness";
import { queryProcessedBlocks } from "./data-pool-funding-indexed-queries";
import {
  serviceAddress,
  serviceHash,
  serviceTuple,
  serviceUint,
} from "./service-access-chain-values";
import { serviceLiveCall } from "./service-access-live-commands";
import { ServiceRouteChangedError } from "./service-access-live-route";
import type { VoucherLegProgress } from "./service-access-voucher-types";
import {
  UNAVAILABLE_VOUCHER_CONSOLE,
  type VoucherAsk,
  type VoucherBooking,
  type VoucherConsoleSnapshot,
  type VoucherConsoleUnavailableReason,
  type VoucherIssuerReserve,
} from "./voucher-console";
import { readBookingHubDays } from "./voucher-console-hub-days";
import { context, type Dependencies, issuerFor, same } from "./voucher-console-live-context";
import {
  prepareVoucherAllowanceTransaction,
  readLiveVoucherReserve,
  voucherReserveTargets,
} from "./voucher-reserve-live";
import { selectVoucherStart, type VoucherStartState } from "./voucher-start";
import { voucherVisitHours } from "./voucher-visit-report";

const needsExecution = (leg: VoucherLegProgress | undefined) =>
  leg?.state === "pending" || leg?.state === "failed";

/**
 * Whether the index has every booking prepared on the source chain up to two minutes ago, read
 * from the time of the last block it processed there.
 */
async function discoveryCurrent(
  chainId: number,
  reader: GraphQLReader,
  deps: Dependencies
): Promise<boolean> {
  const processed = await queryProcessedBlocks(reader, [chainId]);
  if (!processed) {
    logger.warn("Voucher discovery cannot read the indexer's progress", { chainId });
    return false;
  }
  const createClient =
    deps.createClient ?? (createPublicClientForChain as (chainId: number) => PublicClient);
  const timestamps = await Promise.all(
    processed.map(({ chainId: chain, block }) =>
      createClient(chain)
        .getBlock({ blockNumber: block })
        .then(
          (read) => Number(read.timestamp),
          (error: unknown) => {
            logger.warn("Voucher discovery cannot read the indexer's last block", {
              error,
              chainId: chain,
              block: block.toString(),
            });
            return null;
          }
        )
    )
  );
  const age = ledgerAgeSeconds(timestamps, deps.now ?? Math.floor(Date.now() / 1_000));
  return age !== null && age <= LEDGER_MAX_AGE_SECONDS;
}

/** The index discovers candidates; exact source consent and destination custody own the console. */
export async function readLiveVoucherConsole(
  input: { chainId: number; garden: Address },
  deps: Dependencies = {}
): Promise<VoucherConsoleSnapshot> {
  let ctx;
  try {
    ctx = await context(input, deps);
  } catch (error) {
    const reason = unavailableReason(error, "chain-unreadable");
    logger.warn("Voucher console route is unavailable", { error, reason, garden: input.garden });
    return { ...UNAVAILABLE_VOUCHER_CONSOLE, reason };
  }
  if (!ctx) return UNAVAILABLE_VOUCHER_CONSOLE;
  const { route, reader, chain } = ctx;
  const asset = route.assets.find((a) => a.garden && same(a.garden, input.garden));
  const snapshot: VoucherConsoleSnapshot = {
    evidence: "onchain",
    status: "observed",
    observedAt: 0,
    asks: [],
    bookings: [],
    reserve: null,
    issuer: asset
      ? {
          kind: "collective",
          name: asset.issuerName ?? asset.symbol,
          safe: asset.issuer,
          decimals: asset.decimals,
          chainId: 100,
          execution: "safe-file",
        }
      : null,
    incomplete: true,
  };
  const current = discoveryCurrent(input.chainId, reader, deps).catch((error: unknown) => {
    logger.warn("Voucher discovery freshness is unknown", { error, garden: input.garden });
    return false;
  });
  // The index lists candidates first; once every row has passed its identity check, a failure
  // comes from the chain reads that own each booking.
  let failing: VoucherConsoleUnavailableReason = "index-unavailable";
  try {
    const result = await reader.query<{ VoucherServiceSetup: unknown[] }>(
      `query GardenVoucherSetups($chain: Int!, $module: String!, $core: String!, $garden: String!) {
        VoucherServiceSetup(where: {chainId: {_eq: $chain}, moduleAddress: {_eq: $module}, coreModule: {_eq: $core}, providerGarden: {_eq: $garden}, authorizationSeen: {_eq: true}}, order_by: {id: asc}, limit: 101) {
          id chainId moduleAddress coreModule providerGarden setupId commitmentId buyer authorizationSeen
        }
      }`,
      {
        chain: input.chainId,
        module: route.source.address.toLowerCase(),
        core: route.core.address.toLowerCase(),
        garden: input.garden.toLowerCase(),
      },
      "gardenVoucherSetups"
    );
    if (result.error) throw result.error;
    if (!Array.isArray(result.data.VoucherServiceSetup))
      throw new Error("Voucher console discovery unavailable");
    const seen = new Set<Hex>();
    const candidates: { setupId: Hex; commitmentId: string; buyer: unknown }[] = [];
    // The issuer's live offers in this garden as read, for the terms they share.
    const offers = new Map<bigint, { revision: bigint; unitLabel: string; serviceUnits: bigint }>();
    for (const value of result.data.VoucherServiceSetup.slice(0, 100)) {
      const row = serviceTuple(value, [
        "id",
        "chainId",
        "moduleAddress",
        "coreModule",
        "providerGarden",
        "setupId",
        "commitmentId",
        "buyer",
        "authorizationSeen",
      ]);
      const setupId = serviceHash(row.setupId);
      if (
        seen.has(setupId) ||
        row.id !== `${input.chainId}-${route.source.address.toLowerCase()}-${setupId}` ||
        row.chainId !== input.chainId ||
        row.authorizationSeen !== true ||
        !same(serviceAddress(row.moduleAddress), route.source.address) ||
        !same(serviceAddress(row.coreModule), route.core.address) ||
        !same(serviceAddress(row.providerGarden), input.garden) ||
        typeof row.commitmentId !== "string" ||
        !/^(0|[1-9]\d*)$/.test(row.commitmentId)
      )
        throw new Error("Voucher console discovery identity mismatch");
      seen.add(setupId);
      candidates.push({ setupId, commitmentId: row.commitmentId, buyer: row.buyer });
    }
    failing = "chain-unreadable";
    const asks: VoucherAsk[] = [];
    const bookings: VoucherBooking[] = [];
    // Accepted on the source but not yet activated on Gnosis: neither an ask nor a booking yet.
    let awaitingActivation = false;
    for (const { setupId, commitmentId, buyer } of candidates) {
      const { snapshot: source, setup } = await ctx.booking(
        serviceUint(BigInt(commitmentId)),
        serviceAddress(buyer),
        setupId
      );
      snapshot.observedAt = Math.max(snapshot.observedAt, Number(source.sourceTimestamp ?? 0n));
      // Only the offers paid in this garden's own issuer's vouchers say its reserve's terms.
      const voucher = source.offer?.voucher;
      if (
        source.offer &&
        voucher &&
        asset &&
        same(voucher.asset.token, asset.token) &&
        same(voucher.issuer, asset.issuer)
      )
        offers.set(serviceUint(BigInt(commitmentId)), {
          revision: source.offer.revision,
          unitLabel: source.offer.unitLabel,
          serviceUnits: source.offer.serviceUnits,
        });
      if (source.currentVoucherSetupId !== setupId) continue;
      const issuer = issuerFor(route, setup);
      const a = setup.authorization;
      const d = setup.destination;
      if (source.consent?.state === "pending") {
        asks.push({
          paused:
            source.pause.core !== false ||
            source.pause.sourceVoucher !== false ||
            source.pause.destinationVoucher !== false,
          commitmentId: a.commitmentId,
          buyer: a.buyer,
          claimHash: source.consent.claimHash,
          agreed: { revision: source.consent.revision, termsHash: source.consent.termsHash },
          current: { revision: source.offer!.revision, termsHash: source.offer!.termsHash },
          agreedAt: null,
          issuer,
          setup: d
            ? {
                setupId: setup.setupId,
                authorizationHash: setup.authorizationHash,
                voucherUnits: a.voucherUnits,
                approvedAt: null,
                issuerApproved: d.result.issuerApproved,
                depositedUnits: d.result.depositedUnits - d.result.setupRefundedUnits,
                depositConfirmed:
                  setup.source.setupResult !== null &&
                  setup.source.setupResult.depositReceiptHash !== null &&
                  setup.source.setupResult.depositReceiptHash === d.result.depositReceiptHash &&
                  setup.source.setupResult.depositedUnits === d.result.depositedUnits &&
                  setup.source.setupResult.setupRefundedUnits === d.result.setupRefundedUnits,
                acceptBy: Number(a.acceptanceDeadline),
                // Before acceptance there is no decision to quote; the booking's own message to
                // the escrow rides the same gas limit, so its quote stands in.
                startFee: setup.fees.decision ?? setup.fees.authorization,
              }
            : null,
        });
      }
      if (source.consent?.state === "accepted" && (!d || d.result.decision === "none"))
        awaitingActivation = true;
      if (
        source.consent?.state !== "accepted" ||
        d?.result.decision !== "activate" ||
        d.finalAllocation?.financiallyClosed
      )
        continue;
      const final = d.finalAllocation;
      const visitHours = voucherVisitHours(
        {
          token: a.token,
          issuer: a.issuer,
          serviceUnits: a.serviceUnits,
          unitLabel: source.offer!.unitLabel,
        },
        deps.issuerRoutes
      );
      // The escrow keeps only the ceiling: whether a return was authorized at zero is its event's.
      // A ceiling above zero says a return was authorized; at zero it takes the event, read below
      // only where it decides the row.
      const returnAuthorized = (d.issuerReturnCeiling ?? 0n) > 0n ? true : undefined;
      const releaseNeedsExecution = needsExecution(final?.release);
      const refundNeedsExecution = needsExecution(final?.refund);
      bookings.push({
        commitmentId: a.commitmentId,
        holder: a.holder,
        setupId,
        issuer,
        voucherUnits: a.voucherUnits,
        expirable: source.coreState === "ACCEPTED" || source.coreState === "READY_FOR_CONFIRMATION",
        accepted: source.coreState === "ACCEPTED",
        service:
          visitHours !== null
            ? {
                kind: "visit",
                hours: visitHours,
                report: null,
                // Sent for the member's confirmation: a report whose send didn't go still waits.
                sent:
                  source.coreState === "READY_FOR_CONFIRMATION" || source.coreState === "FULFILLED",
                returnLimit:
                  d.finalAllocation || d.issuerReturnCeiling === null ? null : a.voucherUnits,
                returnCeiling: d.issuerReturnCeiling ?? 0n,
                returnAuthorized,
              }
            : {
                kind: "units",
                units: a.serviceUnits,
                label: source.offer!.unitLabel,
                // This is the contract ceiling for a new issuer permission, not a calculated remedy entitlement.
                // Safe signers must review the pinned service/remedy terms before authorizing it.
                returnLimit:
                  d.finalAllocation || d.issuerReturnCeiling === null ? null : a.voucherUnits,
                returnCeiling: d.issuerReturnCeiling ?? 0n,
              },
        stage:
          releaseNeedsExecution || refundNeedsExecution
            ? {
                kind:
                  final?.release.state === "failed"
                    ? "transfer-failed"
                    : final?.refund.state === "failed"
                      ? "return-failed"
                      : "transfer-pending",
                units:
                  (releaseNeedsExecution ? final!.allocation.releaseVoucherUnits : 0n) +
                  (refundNeedsExecution ? final!.allocation.refundVoucherUnits : 0n),
              }
            : !final && (source.coreState === "CANCELLED" || source.coreState === "EXPIRED")
              ? // The promise ended before its service: the vouchers wait in escrow until the
                // issuer proposes a return (PRD-1462, the PRD-1404 remedy).
                {
                  kind: "ended-early",
                  returnLimit: a.voucherUnits,
                  returnCeiling: d.issuerReturnCeiling ?? 0n,
                  returnAuthorized,
                }
              : { kind: "in-progress" },
      });
    }
    // Due dates, hub-day reports and return authorizations: none of them decides custody.
    const hubDaysRead = await readBookingHubDays(bookings, input, { route, chain, reader }, deps);
    snapshot.asks = asks;
    snapshot.bookings = bookings;
    snapshot.reserve = await readLiveVoucherReserve(
      { route, garden: input.garden, openBookings: bookings.length, offers: [...offers.values()] },
      { read: ctx.chain.read, ...deps.reserve, reader }
    );
    // A full bounded read, an activation still crossing to Gnosis, or an index behind the
    // source chain can each leave a booking out.
    snapshot.incomplete =
      result.data.VoucherServiceSetup.length > 100 ||
      awaitingActivation ||
      !hubDaysRead ||
      !(await current);
  } catch (error) {
    snapshot.status = "unavailable";
    snapshot.reason = unavailableReason(error, failing);
    logger.warn("Voucher console discovery is unavailable", {
      error,
      reason: snapshot.reason,
      garden: input.garden,
    });
  }
  return snapshot;
}

function unavailableReason(
  error: unknown,
  otherwise: VoucherConsoleUnavailableReason
): VoucherConsoleUnavailableReason {
  return error instanceof ServiceRouteChangedError ? "route-changed" : otherwise;
}

/**
 * The next send of a booking's start from the steward who accepted it (DL-193). Each call reads
 * the booking from the chain again and proves the reviewed route before building anything, so a
 * send never rests on an earlier read. The call names the steward as its sender; only the start's
 * two sends may (`serviceLiveCall`).
 */
export async function prepareVoucherStartSend(
  input: { chainId: number; garden: Address },
  target: { commitmentId: bigint; buyer: Address; setupId: Hex },
  sender: Address,
  deps: Dependencies = {}
): Promise<{ state: VoucherStartState; call: ContractCall | null }> {
  const ctx = await context(input, deps);
  if (!ctx) throw new Error("Voucher route unavailable");
  const { snapshot, setup } = await ctx.booking(target.commitmentId, target.buyer, target.setupId);
  const state = selectVoucherStart(snapshot, setup);
  return {
    state,
    call: state.kind === "send" ? serviceLiveCall(snapshot, state.act, ctx.route, sender) : null,
  };
}

export interface VoucherSafeFile {
  version: "1.0";
  chainId: "100";
  createdAt: number;
  meta: { name: string; description: string; createdFromSafeAddress: Address };
  transactions: { to: Address; value: "0"; data: Hex }[];
}

/** Re-read before exporting. The file is a proposal; Safe execution and canonical observations remain separate. */
export async function prepareVoucherSafeFile(
  input: { chainId: number; garden: Address },
  action:
    | { kind: "approve"; ask: VoucherAsk }
    | { kind: "return"; booking: VoucherBooking; ceiling: bigint }
    | { kind: "retry"; booking: VoucherBooking },
  deps: Dependencies = {}
): Promise<VoucherSafeFile> {
  const ctx = await context(input, deps);
  if (!ctx) throw new Error("Voucher route unavailable");
  const candidate = action.kind === "approve" ? action.ask : action.booking;
  if (candidate.issuer.kind !== "collective")
    throw new Error("Member issuers do not use Safe files");
  const buyer = action.kind === "approve" ? action.ask.buyer : action.booking.holder;
  const { snapshot, setup } = await ctx.booking(
    candidate.commitmentId,
    buyer,
    action.kind === "approve" ? undefined : action.booking.setupId
  );
  const issuer = issuerFor(ctx.route, setup);
  const a = setup.authorization;
  const d = setup.destination;
  if (
    !same(issuer.safe, candidate.issuer.safe) ||
    issuer.chainId !== candidate.issuer.chainId ||
    !d ||
    d.evidence !== "onchain"
  )
    throw new Error("Voucher issuer or execution state changed");
  let functionName: string;
  let calls: readonly (readonly unknown[])[];
  if (action.kind === "approve") {
    if (
      snapshot.pause.core !== false ||
      snapshot.pause.sourceVoucher !== false ||
      snapshot.pause.destinationVoucher !== false ||
      snapshot.consent?.state !== "pending" ||
      snapshot.consent.claimHash !== action.ask.claimHash ||
      snapshot.offer?.termsHash !== action.ask.current.termsHash ||
      snapshot.offer.revision !== action.ask.current.revision ||
      action.ask.setup?.setupId !== setup.setupId ||
      action.ask.setup.authorizationHash !== setup.authorizationHash ||
      action.ask.setup.voucherUnits !== a.voucherUnits ||
      action.ask.setup.acceptBy !== Number(a.acceptanceDeadline) ||
      a.claimHash !== snapshot.consent.claimHash ||
      a.termsHash !== snapshot.offer.termsHash ||
      a.termsRevision !== snapshot.offer.revision ||
      snapshot.sourceTimestamp === null ||
      snapshot.sourceTimestamp > a.acceptanceDeadline ||
      d.result.issuerApproved ||
      d.result.decision !== "none" ||
      d.holderAbortRequested
    )
      throw new Error("Booking consent, deadline or approval changed");
    functionName = "approveSetupAuthorization";
    calls = [[setup.setupId, setup.authorizationHash]];
  } else if (action.kind === "return") {
    if (
      !d.result.issuerApproved ||
      d.result.decision !== "activate" ||
      d.finalAllocation ||
      d.issuerReturnCeiling === null ||
      action.ceiling <= d.issuerReturnCeiling ||
      action.ceiling > a.voucherUnits
    )
      throw new Error("Return ceiling is invalid or the allocation is already frozen");
    serviceUint(action.ceiling);
    functionName = "authorizeReturn";
    calls = [[setup.setupId, setup.authorizationHash, action.ceiling]];
  } else {
    const final = d.finalAllocation;
    if (!final) throw new Error("No pending or failed frozen transfer to execute");
    calls = [final.release, final.refund].flatMap((leg, index) =>
      needsExecution(leg) ? [[setup.setupId, final.decisionId, index]] : []
    );
    if (!calls.length) throw new Error("No pending or failed frozen transfer to execute");
    functionName = "executeFinalLeg";
  }
  return {
    version: "1.0",
    chainId: "100",
    createdAt: Date.now(),
    meta: {
      name: `Voucher ${action.kind}`,
      createdFromSafeAddress: issuer.safe,
      description: `Review current state in Safe before execution. Holder ${a.holder}; token ${a.token}; voucher units ${a.voucherUnits}; service units ${a.serviceUnits}; terms revision ${a.termsRevision}; source acceptance deadline ${a.acceptanceDeadline}. Setup ${setup.setupId}; authorization ${setup.authorizationHash}; service terms ${a.serviceTermsRef}; remedy terms ${a.remedyTermsRef}.${action.kind === "return" ? ` Authorized return ceiling: ${action.ceiling} voucher units.` : ""} No transaction has been submitted.`,
    },
    transactions: calls.map((args) => ({
      to: ctx.route.destination.address,
      value: "0",
      data: encodeFunctionData({ abi: EscrowABI as Abi, functionName, args }),
    })),
  };
}

/**
 * Raise Allowance's Safe file (PRD-1671): the reserve's `approve` for the reward adapter. The
 * reserve is read again first, and the file is prepared only for an allowance within the issuer's
 * published ceiling; otherwise `VoucherAllowanceRefused` says why. It creates no vouchers.
 */
export async function prepareVoucherAllowanceSafeFile(
  input: { chainId: number; garden: Address },
  expected: VoucherIssuerReserve,
  allowance: bigint,
  deps: Dependencies = {}
): Promise<VoucherSafeFile> {
  const ctx = await context(input, deps);
  if (!ctx) throw new Error("Voucher route unavailable");
  const targets = voucherReserveTargets(ctx.route, input.garden, deps.reserve?.issuerRoutes);
  const reserve = await readLiveVoucherReserve(
    { route: ctx.route, garden: input.garden, openBookings: expected.openBookings },
    { read: ctx.chain.read, ...deps.reserve, reader: ctx.reader }
  );
  if (!targets || !reserve) throw new Error("Voucher reserve unavailable");
  const transaction = prepareVoucherAllowanceTransaction(
    reserve,
    expected,
    allowance,
    targets.adapter,
    targets.token
  );
  const policy = reserve.policy?.state === "published" ? reserve.policy : null;
  return {
    version: "1.0",
    chainId: "100",
    createdAt: Date.now(),
    meta: {
      name: "Voucher allowance",
      createdFromSafeAddress: reserve.issuer.safe,
      description: `Review current state in Safe before execution. Reserve ${reserve.issuer.safe}; token ${targets.token}; reward adapter ${targets.adapter}. Allowance now ${reserve.allowance.left} voucher units left${reserve.allowance.limit === null ? "" : ` of ${reserve.allowance.limit}`}; new allowance ${allowance}, bounded by the allowance ceiling ${reserve.allowance.ceiling} and In reserve ${reserve.inReserve} (policy ${policy?.reference}, digest ${policy?.digest}; issuance ceiling ${reserve.cap.ceiling}, monitored, not this bound). All amounts are voucher base units. It creates no vouchers. No transaction has been submitted.`,
    },
    transactions: [transaction],
  };
}
