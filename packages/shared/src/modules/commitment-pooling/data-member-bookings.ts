import type { Address } from "../../types/domain";
import { greenGoodsIndexer, type GraphQLReader } from "../data/graphql-client";
import { CLAIM_FIELDS, COMMITMENT_FIELDS, integer, number, queryRows } from "./data-core";
import { mapClaim, mapCommitmentsWithCycleState } from "./data-commitment-mappers";
import { getCommitmentId } from "./ids";
import type { PoolClaimRequestRow } from "./types";

/**
 * The member's own take-up requests that still wait on a steward, each with its promise. Scoped
 * to the member (they asked, or someone asked for them), so the read grows with their requests,
 * not with a pool's. A pending request sits only on a promise nobody has accepted yet.
 */
export async function getMemberPendingClaimRequests(
  input: { chainId: number; account: Address },
  reader: GraphQLReader = greenGoodsIndexer
): Promise<PoolClaimRequestRow[]> {
  const account = input.account.toLowerCase();
  const claimQuery = `query MemberPendingClaims($chainId: Int!, $account: String!) { CommitmentClaimRequest(where: { chainId: { _eq: $chainId }, requestSeen: { _eq: true }, state: { _eq: PENDING }, _or: [{ requestedBy: { _eq: $account } }, { claimant: { _eq: $account } }] }, order_by: [{ requestedAt: desc }, { id: asc }]) { ${CLAIM_FIELDS} } }`;
  const claims = (
    await queryRows(
      claimQuery,
      { chainId: input.chainId, account },
      "CommitmentClaimRequest",
      "getMemberPendingClaims",
      reader
    )
  ).map(mapClaim);
  if (claims.length === 0) return [];
  const ids = [
    ...new Set(claims.map((claim) => getCommitmentId(claim.chainId, claim.commitmentId))),
  ];
  const commitmentQuery = `query MemberPendingClaimCommitments($chainId: Int!, $ids: [String!]!) { Commitment(where: { chainId: { _eq: $chainId }, id: { _in: $ids }, creationSeen: { _eq: true }, state: { _in: [OFFERED, REQUESTED] } }, order_by: { commitmentId: desc }) { ${COMMITMENT_FIELDS} } }`;
  const commitments = await mapCommitmentsWithCycleState(
    await queryRows(
      commitmentQuery,
      { chainId: input.chainId, ids },
      "Commitment",
      "getMemberPendingClaimCommitments",
      reader
    ),
    reader
  );
  const byId = new Map(commitments.map((commitment) => [commitment.id, commitment]));
  return claims.flatMap((claim) => {
    const commitment = byId.get(getCommitmentId(claim.chainId, claim.commitmentId));
    return commitment ? [{ claim, commitment }] : [];
  });
}

/** The most open bookings one member is read for: a member holds a handful at most. */
const OPEN_BOOKINGS_LIMIT = 100;
/** The escrow's setup phases (`VoucherSetupResult`); an aborted setup has refunded all it took. */
const ABORTED_PHASE = 5;

/**
 * The promises whose voucher booking the member made and that can still need them once the
 * promise settles: the escrow took their vouchers, and neither closed its books on a final split
 * nor finished refunding a cancellation. That leaves a split still sending, a failed transfer, a
 * return the issuer proposed, or a refund under way. A booking that never reached Gnosis has no
 * escrow record, and one that never took a deposit has nothing to send, so neither is read.
 * A hint for which bookings to read, never their state.
 */
export async function getOpenVoucherBookingIds(
  input: { sourceChainId: number; coreModule: Address; account: Address },
  reader: GraphQLReader = greenGoodsIndexer
): Promise<bigint[]> {
  const custodyQuery = `query OpenVoucherBookings($source: numeric!, $core: String!, $account: String!) { VoucherServiceCustody(where: { chainId: { _eq: 100 }, sourceChainId: { _eq: $source }, coreModule: { _eq: $core }, buyer: { _eq: $account }, authorizationSeen: { _eq: true }, financialClosedSeen: { _eq: false }, latestSetupResultId: { _is_null: false } }, order_by: { id: asc }, limit: ${OPEN_BOOKINGS_LIMIT}) { id chainId commitmentId latestSetupResultId } }`;
  const custodies = (
    await queryRows(
      custodyQuery,
      {
        source: input.sourceChainId.toString(),
        core: input.coreModule.toLowerCase(),
        account: input.account.toLowerCase(),
      },
      "VoucherServiceCustody",
      "getOpenVoucherBookings",
      reader
    )
  ).filter((row) => number(row.chainId) === 100 && typeof row.latestSetupResultId === "string");
  if (custodies.length === 0) return [];
  const resultQuery = `query OpenVoucherBookingResults($ids: [String!]!) { VoucherServiceSetupResult(where: { chainId: { _eq: 100 }, id: { _in: $ids } }) { id phase depositedUnits } }`;
  const results = await queryRows(
    resultQuery,
    { ids: custodies.map((row) => String(row.latestSetupResultId)) },
    "VoucherServiceSetupResult",
    "getOpenVoucherBookingResults",
    reader
  );
  const holding = new Set(
    results
      .filter((row) => number(row.phase) !== ABORTED_PHASE && integer(row.depositedUnits) > 0n)
      .map((row) => String(row.id))
  );
  return [
    ...new Set(
      custodies
        .filter((row) => holding.has(String(row.latestSetupResultId)))
        .map((row) => integer(row.commitmentId))
    ),
  ];
}
