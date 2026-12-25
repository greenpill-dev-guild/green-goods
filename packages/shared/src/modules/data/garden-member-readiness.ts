import { isAddress } from "viem";
import { getEASConfig } from "../../config/blockchain";
import type { Address } from "../../types/domain";
import { isZeroBytes32 } from "../../utils/blockchain/bytes";
import { logger } from "../app/logger";
import { withLatestApproval } from "../work/work-list";
import { readWorkVisibility, type WorkVisibilitySnapshot } from "../work/work-visibility";
import { readWorkApprovalsForWorks } from "./eas-work-list";
import { parseDataToWork } from "./eas-parse";
import { easStoredAddress, validatedAttestations } from "./eas-read-validation";
import { easGraphQL } from "./graphql";
import { createEasClient, type GraphQLReader } from "./graphql-client";

/**
 * How far a member has come, read from what the chain records of them in one garden: joined
 * only, sent work, or had work approved. Nothing is stored or set by hand (PRD-1537).
 */
type MemberReadinessStage = "registered" | "gettingStarted" | "contributing";

export type GardenMemberReadiness =
  | { status: "loading" | "unavailable" }
  | {
      status: "read";
      stage: MemberReadinessStage;
      /** When their first work in the garden was sent (ms); null when none was. */
      firstSentAt: number | null;
      /**
       * When the earliest of their approved works was approved (ms), each work by the decision
       * that stands; null when there is no approval or the history is only partly read.
       */
      firstApprovedAt: number | null;
    };

interface Scope {
  garden: Address;
  accounts: readonly Address[];
  chainId: number;
}

const PAGE_SIZE = 100;
/** Past this many works one member's evidence is not read further. */
const MAX_PAGES = 5;

const QUERY = easGraphQL(/* GraphQL */ `
  query MemberReadinessWorks($where: AttestationWhereInput, $take: Int!, $skip: Int!) {
    attestations(
      where: $where
      take: $take
      skip: $skip
      orderBy: [{ timeCreated: asc }, { id: asc }]
    ) {
      id
      attester
      recipient
      timeCreated
      decodedDataJson
    }
  }
`);

/** The stage a member's evidence puts them at. */
function readinessStage(
  firstSentAt: number | null,
  firstApprovedAt: number | null
): MemberReadinessStage {
  if (firstApprovedAt !== null) return "contributing";
  return firstSentAt !== null ? "gettingStarted" : "registered";
}

async function readOne(
  scope: Scope,
  account: Address,
  reader: GraphQLReader,
  visibility: WorkVisibilitySnapshot,
  signal?: AbortSignal
): Promise<GardenMemberReadiness> {
  const config = getEASConfig(scope.chainId);
  // Hidden work is read too: it was still sent (Afo, 23 Nov 2026), though it is never approved here.
  const where = {
    schemaId: { equals: config.WORK.uid },
    recipient: { equals: easStoredAddress(scope.garden) },
    attester: { equals: easStoredAddress(account) },
    revoked: { equals: false },
  };
  const works: { id: string; at: number; row: Parameters<typeof withLatestApproval>[0] }[] = [];
  let whole = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    signal?.throwIfAborted();
    // Only the last page needs a probe: an exactly full history is still complete.
    const take = page === MAX_PAGES - 1 ? PAGE_SIZE + 1 : PAGE_SIZE;
    const { data, error } = await reader.query(
      QUERY,
      { where, take, skip: page * PAGE_SIZE },
      "getMemberReadinessWorks",
      signal
    );
    if (error || !Array.isArray(data?.attestations)) throw error ?? new Error("Works unavailable");
    // A row that could not be read is one this member's evidence cannot rule out.
    const pageRows = data.attestations.slice(0, PAGE_SIZE);
    const rows = validatedAttestations(pageRows, "getMemberReadinessWorks");
    if (rows.length < pageRows.length) throw new Error("Malformed work in evidence");
    for (const row of rows) {
      if (row.attester.toLowerCase() !== account.toLowerCase()) {
        throw new Error("Work outside the member's evidence");
      }
      works.push({
        id: row.id,
        at: Number(row.timeCreated) * 1000,
        row: parseDataToWork(
          row.id,
          { attester: row.attester, recipient: row.recipient, time: Number(row.timeCreated) },
          row.decodedDataJson
        ),
      });
    }
    if (data.attestations.length < take) {
      whole = true;
      break;
    }
  }
  const firstSentAt = works[0]?.at ?? null;
  if (works.length === 0) {
    return { status: "read", stage: "registered", firstSentAt: null, firstApprovedAt: null };
  }
  const hidden = new Set(visibility.excludedWorkUIDs.map((uid) => uid.toLowerCase()));
  const shown = works.filter((work) => !hidden.has(work.id.toLowerCase()));
  // A member whose work is all hidden has sent work and has none approved, once every work is read.
  if (shown.length === 0) {
    return whole
      ? { status: "read", stage: "gettingStarted", firstSentAt, firstApprovedAt: null }
      : { status: "unavailable" };
  }
  // On a chain with no decision schema whether work is approved is unknown, not "no".
  if (isZeroBytes32(config.WORK_APPROVAL.uid)) return { status: "unavailable" };
  const { approvals, failedWorkUIDs, dropped } = await readWorkApprovalsForWorks(
    shown.map((work) => work.id),
    scope.chainId,
    reader
  );
  // An unread decision may approve a work or reverse the approval we read.
  if (failedWorkUIDs.length > 0 || dropped > 0) {
    throw new Error("Work approvals could not be read in full");
  }
  const excluded = new Set(visibility.excludedApprovalUIDs.map((uid) => uid.toLowerCase()));
  const byWork = new Map<string, typeof approvals>();
  for (const approval of approvals) {
    if (excluded.has(approval.id.toLowerCase())) continue;
    const key = approval.workUID.toLowerCase();
    byWork.set(key, [...(byWork.get(key) ?? []), approval]);
  }
  // A work counts as approved by the decision that stands, its latest, as Review reads it: an
  // approval a later decision reversed does not count.
  const approvedAt = shown.flatMap((work) => {
    const latest = withLatestApproval(work.row, byWork.get(work.id.toLowerCase()) ?? []).approval;
    return latest?.approved ? [latest.createdAt * 1000] : [];
  });
  const firstApprovedAt = approvedAt.length > 0 ? Math.min(...approvedAt) : null;
  // Past the read's limit, a member with no approval found may still have one.
  if (firstApprovedAt === null && !whole) return { status: "unavailable" };
  return {
    status: "read",
    stage: readinessStage(firstSentAt, firstApprovedAt),
    firstSentAt,
    // An approval of an omitted work may predate the earliest one we read.
    firstApprovedAt: whole ? firstApprovedAt : null,
  };
}

/**
 * Each member's readiness evidence in one garden: their first work sent and the first decision
 * approving their work, from the garden's own records. Hidden work counts as sent but never as
 * approved. A member whose evidence cannot be read in full is unavailable, never "registered".
 */
export async function getGardenMemberReadiness(
  scope: Scope,
  reader: GraphQLReader = createEasClient(scope.chainId),
  signal?: AbortSignal
): Promise<Record<string, GardenMemberReadiness>> {
  if (
    !isAddress(scope.garden, { strict: false }) ||
    scope.accounts.some((account) => !isAddress(account, { strict: false }))
  ) {
    throw new Error("Invalid readiness scope");
  }
  if (isZeroBytes32(getEASConfig(scope.chainId).WORK.uid)) throw new Error("No work schema");
  const accounts = [...new Set(scope.accounts.map((account) => account.toLowerCase() as Address))];
  const logScope = { chainId: scope.chainId, garden: scope.garden };
  let visibility: WorkVisibilitySnapshot;
  try {
    visibility = await readWorkVisibility(scope.chainId);
  } catch (error) {
    if (!signal?.aborted) {
      logger.warn("Failed to read garden readiness visibility", { ...logScope, accounts });
    }
    throw error;
  }

  const result: Record<string, GardenMemberReadiness> = {};
  // Bounded, as the contribution read is, so a large roster does not flood the reader.
  for (let start = 0; start < accounts.length; start += 5) {
    await Promise.all(
      accounts.slice(start, start + 5).map(async (account) => {
        try {
          result[account] = await readOne(scope, account, reader, visibility, signal);
        } catch (error) {
          if (signal?.aborted) throw error;
          logger.warn("Failed to read garden member readiness", { ...logScope, account });
          result[account] = { status: "unavailable" };
        }
      })
    );
  }
  return result;
}
