import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { decodeEventLog, getAddress, parseAbi, zeroHash, type Address, type Hash } from "viem";
import { gnosis } from "viem/chains";
import { deployedIndexer, query } from "./qa-indexer";
import { canonicalReceipt } from "./qa-receipt";
import { blocked, expect, identityAddress, profile, test } from "./qa-test";

test.use({ identity: "visitor" });

const abi = parseAbi([
  "event VoucherSetupResultRecorded(bytes32 indexed setupId,uint64 indexed sequence,(uint8 version,bytes32 setupId,bytes32 authorizationHash,uint64 resultSequence,uint8 phase,uint8 decision,bool issuerApproved,bytes32 depositReceiptHash,uint256 depositedUnits,uint256 setupRefundedUnits,bytes32 appliedDecisionId,bool actionSucceeded,bytes32 failureHash) result)",
  "event FinalAllocationFrozen(bytes32 indexed setupId,bytes32 indexed decisionId,address indexed holder,bytes32 payloadHash,bytes32 activationDecisionId,uint256 approvedDeliveredServiceUnits,uint256 releaseVoucherUnits,uint256 refundVoucherUnits,uint256 issuerReturnApprovalAtFreeze)",
  "event VoucherEscrowFinanciallyClosed(bytes32 indexed setupId,bytes32 indexed decisionId)",
]);
type Position = { txHash: Hash; logIndex: number; blockNumber: string };
type Booking = {
  id: string;
  setupId: Hash;
  authorizationHash: Hash;
  holder: Address;
  voucherUnits: string;
  serviceUnits: string;
  termsHash: Hash;
  termsRevision: string;
  claimHash: Hash;
  destinationEscrow: Address;
  destinationCustodyEntityId: string;
};
type Result = Position & {
  setupEntityId: string;
  authorizationHash: Hash;
  sequence: string;
  phase: number;
  depositedUnits: string;
  setupRefundedUnits: string;
};
type Allocation = {
  custodyEntityId: string;
  decisionId: Hash;
  holder: Address;
  releaseVoucherUnits: string;
  refundVoucherUnits: string;
  approvedDeliveredServiceUnits: string;
  frozenTxHash: Hash;
  frozenLogIndex: number;
  frozenBlockNumber: string;
  closedTxHash: Hash;
  closedLogIndex: number;
  closedBlockNumber: string;
};

async function escrowEvent(booking: Booking, pos: Position) {
  const receipt = await canonicalReceipt(gnosis, pos.txHash);
  expect(receipt.blockNumber).toBe(BigInt(pos.blockNumber));
  const log = receipt.logs.find(
    (l) =>
      l.logIndex === pos.logIndex && getAddress(l.address) === getAddress(booking.destinationEscrow)
  );
  expect(log, "the indexed event was emitted by this booking's escrow").toBeDefined();
  const event = decodeEventLog({ abi, topics: log!.topics, data: log!.data });
  expect(event.args.setupId).toBe(booking.setupId);
  return event;
}

const cases = [
  { id: "PWA-140", label: "Match the booked voucher amount to its Gnosis escrow deposit" },
  { id: "ADM-205", label: "Match the steward's frozen allocation to the approved booking" },
  { id: "PWA-141", label: "Reconcile the delivered service with its closed escrow allocation" },
  {
    id: "PWA-142",
    label: "Reconcile the first completed cancellation return with its pending history",
  },
] as const;

for (const { id, label } of cases) {
  test(`${id} ${label}`, async ({ qa }) => {
    const wallet = identityAddress("gardener");
    if (!wallet || !profile.gardenAddress || profile.chainId !== 42161)
      blocked("The Arbitrum QA garden and member wallet are required");
    const page = await qa.openSite("/fund");
    const endpoint = await deployedIndexer(page);
    const { VoucherServiceSetup: bookings } = await query<{ VoucherServiceSetup: Booking[] }>(
      page,
      endpoint,
      `query($g:String!,$w:String!,$core:String!){
      VoucherServiceSetup(where:{chainId:{_eq:42161},coreModule:{_ilike:$core},authorizationSeen:{_eq:true},destinationChainId:{_eq:"100"},
        holder:{_ilike:$w},voucherUnits:{_gt:"0"},_or:[{buyerGarden:{_ilike:$g}},{providerGarden:{_ilike:$g}}]},order_by:{preparedBlockNumber:desc}){
        id setupId authorizationHash holder voucherUnits serviceUnits termsHash termsRevision claimHash destinationEscrow destinationCustodyEntityId
      }}`,
      { g: profile.gardenAddress, w: wallet, core: deployment.commitmentPoolingModule }
    );
    if (!bookings.length)
      blocked("No authorized Aiyeloja service booking for this member with Gnosis custody");
    for (const booking of bookings) {
      expect(getAddress(booking.holder)).toBe(getAddress(wallet));
      expect(booking.termsHash).not.toBe(zeroHash);
      const { VoucherServiceSetupResult: history } = await query<{
        VoucherServiceSetupResult: Result[];
      }>(
        page,
        endpoint,
        `query($custody:String!){
        VoucherServiceSetupResult(where:{chainId:{_eq:100},setupEntityId:{_eq:$custody},endpointRole:{_eq:"DESTINATION"}},
         order_by:{sequence:asc}){setupEntityId authorizationHash sequence phase depositedUnits setupRefundedUnits txHash blockNumber logIndex}}`,
        { custody: booking.destinationCustodyEntityId }
      );
      const deposited = history.find((r) => BigInt(r.depositedUnits) > 0n);
      if (!deposited) continue;
      const units = BigInt(booking.voucherUnits);
      expect(deposited.authorizationHash).toBe(booking.authorizationHash);
      const deposit = await escrowEvent(booking, deposited);
      if (deposit.eventName !== "VoucherSetupResultRecorded")
        throw new Error("Indexed deposit has the wrong event");
      expect(deposit.args.result.authorizationHash).toBe(booking.authorizationHash);
      expect(deposit.args.result.depositedUnits).toBe(units);
      expect(deposit.args.result.depositReceiptHash).not.toBe(zeroHash);
      if (id === "PWA-140") {
        const { VoucherServiceAcceptance: accepted } = await query<{
          VoucherServiceAcceptance: {
            authorizationHash: Hash;
            claimHash: Hash;
            termsRevision: string;
            depositReceiptHash: Hash;
          }[];
        }>(
          page,
          endpoint,
          `query($s:String!){VoucherServiceAcceptance(where:{chainId:{_eq:42161},sourceSetupEntityId:{_eq:$s}}){authorizationHash claimHash termsRevision depositReceiptHash}}`,
          { s: booking.id }
        );
        if (!accepted.length) continue;
        expect(accepted).toEqual([
          {
            authorizationHash: booking.authorizationHash,
            claimHash: booking.claimHash,
            termsRevision: booking.termsRevision,
            depositReceiptHash: deposit.args.result.depositReceiptHash,
          },
        ]);
      } else if (id === "PWA-142") {
        const returned = history.find((r) => BigInt(r.setupRefundedUnits) > 0n && r.phase === 5);
        if (
          !returned ||
          !history.some((r) => r.phase === 4 && BigInt(r.sequence) < BigInt(returned.sequence))
        )
          continue;
        const refund = await escrowEvent(booking, returned);
        if (refund.eventName !== "VoucherSetupResultRecorded")
          throw new Error("Indexed return has the wrong event");
        expect(refund.args.result.setupRefundedUnits).toBe(units);
        expect(refund.args.result.authorizationHash).toBe(booking.authorizationHash);
        expect(refund.args.result.depositedUnits).toBe(units);
        for (const row of history.filter((r) => BigInt(r.sequence) >= BigInt(returned.sequence)))
          expect(BigInt(row.setupRefundedUnits)).toBe(units);
      } else {
        const filter =
          id === "PWA-141"
            ? ',financialClosedSeen:{_eq:true},approvedDeliveredServiceUnits:{_gt:"0"}'
            : "";
        const { VoucherServiceFinalAllocation: allocations } = await query<{
          VoucherServiceFinalAllocation: Allocation[];
        }>(
          page,
          endpoint,
          `query($c:String!){VoucherServiceFinalAllocation(
          where:{chainId:{_eq:100},custodyEntityId:{_eq:$c},freezeSeen:{_eq:true}${filter}}){custodyEntityId decisionId holder releaseVoucherUnits refundVoucherUnits approvedDeliveredServiceUnits
          frozenTxHash frozenLogIndex frozenBlockNumber closedTxHash closedLogIndex closedBlockNumber}}`,
          { c: booking.destinationCustodyEntityId }
        );
        if (!allocations.length) continue;
        expect(allocations).toHaveLength(1);
        const allocation = allocations[0];
        const frozen = await escrowEvent(booking, {
          txHash: allocation.frozenTxHash,
          blockNumber: allocation.frozenBlockNumber,
          logIndex: allocation.frozenLogIndex,
        });
        if (frozen.eventName !== "FinalAllocationFrozen")
          throw new Error("Indexed allocation has the wrong event");
        expect(frozen.args.decisionId).toBe(allocation.decisionId);
        expect(getAddress(frozen.args.holder)).toBe(getAddress(wallet));
        expect(frozen.args.releaseVoucherUnits).toBe(BigInt(allocation.releaseVoucherUnits));
        expect(frozen.args.refundVoucherUnits).toBe(BigInt(allocation.refundVoucherUnits));
        expect(frozen.args.releaseVoucherUnits + frozen.args.refundVoucherUnits).toBe(units);
        expect(frozen.args.approvedDeliveredServiceUnits).toBe(
          BigInt(allocation.approvedDeliveredServiceUnits)
        );
        expect(frozen.args.approvedDeliveredServiceUnits).toBeLessThanOrEqual(
          BigInt(booking.serviceUnits)
        );
        if (id === "PWA-141") {
          const closed = await escrowEvent(booking, {
            txHash: allocation.closedTxHash,
            blockNumber: allocation.closedBlockNumber,
            logIndex: allocation.closedLogIndex,
          });
          expect(closed).toMatchObject({
            eventName: "VoucherEscrowFinanciallyClosed",
            args: { decisionId: allocation.decisionId },
          });
        }
      }
      await test.info().attach("Reconciled booking", {
        body: JSON.stringify({ setup: booking.setupId, deposit: deposited.txHash }),
      });
      blocked(
        "Historical booking evidence reconciled. The catalog's interactive member and steward workflow still requires supervision"
      );
    }
    blocked(`No QA booking has the receipt history needed to run: ${label}`);
  });
}
