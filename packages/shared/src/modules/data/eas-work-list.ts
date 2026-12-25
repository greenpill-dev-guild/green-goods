/**
 * The garden screen's paged work read.
 *
 * Reading a garden used to mean every work attestation it ever had, plus a
 * second query for every approval on the chain, joined in memory. This is the
 * bounded replacement: one page of the newest works, and the approvals for
 * exactly those works. It lives beside `eas.ts` rather than inside it because
 * it is the only read shaped by what one screen shows at a time.
 *
 * @module modules/data/eas-work-list
 */

import { getEASConfig } from "../../config/blockchain";
import type { Address } from "../../types/domain";
import type { EASWork, EASWorkApproval } from "../../types/eas-responses";
import { isZeroBytes32 } from "../../utils/blockchain/bytes";
import { parseDataToWork, parseDataToWorkApproval } from "./eas-parse";
import { EASFetchError, easStoredAddress, validatedAttestations } from "./eas-read-validation";
import { easGraphQL } from "./graphql";
import { createEasClient, type GraphQLReader } from "./graphql-client";

/** Cards a garden screen shows at once; older work is asked for explicitly. */
export const WORK_LIST_PAGE_SIZE = 50;

/**
 * The newest works of one garden, the way the garden screen reads them: one
 * bounded request, newest first, instead of the whole history.
 */
export const getWorkListPage = async (
  gardenAddress: string,
  options: {
    chainId?: number | string;
    take?: number;
    skip?: number;
    excludedWorkUIDs?: readonly string[];
  } = {},
  reader: GraphQLReader = createEasClient(options.chainId)
): Promise<EASWork[]> => {
  const { chainId, take = WORK_LIST_PAGE_SIZE, skip = 0 } = options;
  const QUERY = easGraphQL(/* GraphQL */ `
    query WorkListPage($where: AttestationWhereInput, $take: Int!, $skip: Int!) {
      attestations(
        where: $where
        take: $take
        skip: $skip
        orderBy: [{ timeCreated: desc }, { id: asc }]
      ) {
        id
        attester
        recipient
        timeCreated
        decodedDataJson
      }
    }
  `);
  const easConfig = getEASConfig(chainId);
  if (isZeroBytes32(easConfig.WORK.uid)) return [];
  const { data, error } = await reader.query(
    QUERY,
    {
      where: {
        schemaId: { equals: easConfig.WORK.uid },
        revoked: { equals: false },
        recipient: { equals: easStoredAddress(gardenAddress) },
        ...(options.excludedWorkUIDs?.length
          ? { id: { notIn: [...options.excludedWorkUIDs] } }
          : {}),
      },
      take,
      skip,
    },
    "getWorkListPage"
  );
  if (error || !Array.isArray(data?.attestations)) {
    throw new EASFetchError(
      `Failed to fetch work list: ${error?.message ?? "Invalid attestations response"}`,
      "getWorkListPage",
      error
    );
  }
  return validatedAttestations(data.attestations, "getWorkListPage").map(
    ({ id, attester, recipient, timeCreated, decodedDataJson }) =>
      parseDataToWork(id, { attester, recipient, time: Number(timeCreated) }, decodedDataJson)
  );
};

/** The most works, and the most decisions, one activity read lists. */
const GARDEN_ACTIVITY_LIMIT = 200;

export interface GardenActivityPage {
  /** Works submitted to the garden since the moment, newest first. */
  works: EASWork[];
  /** Decisions given on the garden's works since the moment, newest first. */
  decisions: EASWorkApproval[];
  /** Either list ran past the limit, so earlier entries of the window are missing. */
  truncated: boolean;
  /** The decisions list alone ran past the limit, so the window's earliest decisions are missing. */
  decisionsTruncated: boolean;
  /** A decision row could not be read and was left out, so the decisions list is not whole. */
  decisionsDropped: boolean;
}

/**
 * What happened in one garden since a moment, in one bounded request: the works submitted to
 * it and the decisions given on its works, however far back each decided work was submitted.
 * Decisions are found by garden: the approval resolver refuses a decision whose recipient is
 * not its work's garden. `since` is in seconds.
 */
export const getGardenActivitySince = async (
  gardenAddress: string,
  options: {
    chainId?: number | string;
    since: number;
    take?: number;
    excludedWorkUIDs?: readonly string[];
    excludedApprovalUIDs?: readonly string[];
  },
  reader: GraphQLReader = createEasClient(options.chainId)
): Promise<GardenActivityPage> => {
  const { chainId, since, take = GARDEN_ACTIVITY_LIMIT } = options;
  const QUERY = easGraphQL(/* GraphQL */ `
    query GardenActivity(
      $works: AttestationWhereInput
      $decisions: AttestationWhereInput
      $take: Int!
    ) {
      works: attestations(where: $works, orderBy: [{ timeCreated: desc }, { id: asc }], take: $take) {
        id
        attester
        recipient
        timeCreated
        decodedDataJson
      }
      decisions: attestations(
        where: $decisions
        orderBy: [{ timeCreated: desc }, { id: asc }]
        take: $take
      ) {
        id
        attester
        recipient
        timeCreated
        decodedDataJson
      }
    }
  `);
  const easConfig = getEASConfig(chainId);
  if (isZeroBytes32(easConfig.WORK.uid)) {
    return {
      works: [],
      decisions: [],
      truncated: false,
      decisionsTruncated: false,
      decisionsDropped: false,
    };
  }
  const inWindow = {
    recipient: { equals: easStoredAddress(gardenAddress) },
    revoked: { equals: false },
    timeCreated: { gt: since },
  };
  const { data, error } = await reader.query(
    QUERY,
    {
      works: {
        schemaId: { equals: easConfig.WORK.uid },
        ...inWindow,
        ...(options.excludedWorkUIDs?.length
          ? { id: { notIn: [...options.excludedWorkUIDs] } }
          : {}),
      },
      decisions: {
        schemaId: { equals: easConfig.WORK_APPROVAL.uid },
        ...inWindow,
        ...(options.excludedApprovalUIDs?.length
          ? { id: { notIn: [...options.excludedApprovalUIDs] } }
          : {}),
      },
      // The extra row says the window holds more than one read lists.
      take: take + 1,
    },
    "getGardenActivitySince"
  );
  if (error || !Array.isArray(data?.works) || !Array.isArray(data?.decisions)) {
    throw new EASFetchError(
      `Failed to fetch garden activity: ${error?.message ?? "Invalid attestations response"}`,
      "getGardenActivitySince",
      error
    );
  }
  const decisionRows = data.decisions.slice(0, take);
  const readableDecisions = validatedAttestations(decisionRows, "getGardenActivitySince");
  return {
    works: validatedAttestations(data.works.slice(0, take), "getGardenActivitySince").map(
      ({ id, attester, recipient, timeCreated, decodedDataJson }) =>
        parseDataToWork(id, { attester, recipient, time: Number(timeCreated) }, decodedDataJson)
    ),
    decisions: readableDecisions.map(({ id, attester, recipient, timeCreated, decodedDataJson }) =>
      parseDataToWorkApproval(
        id,
        { attester, recipient, time: Number(timeCreated) },
        decodedDataJson
      )
    ),
    truncated: data.works.length > take || data.decisions.length > take,
    decisionsTruncated: data.decisions.length > take,
    decisionsDropped: readableDecisions.length < decisionRows.length,
  };
};

/** Works one range read asks EAS for at a time. */
const WORK_RANGE_PAGE_SIZE = 200;
/** The most works one range read lists; a range holding more comes back cut. */
const WORK_RANGE_LIMIT = 1000;

export interface WorkRangePage {
  /** Works submitted to the garden in the range, oldest first. */
  works: EASWork[];
  /** The range holds more works than one read lists, so its latest works are missing. */
  truncated: boolean;
  /**
   * When cut, the first omitted work's time (seconds), falling back to the last work read.
   * Null when the range was read in full or no cutoff can be found.
   */
  readThrough: number | null;
  /**
   * When each row left out as malformed was sent (seconds), so a screen can say which part of
   * the range is short. NaN when a dropped row's own time could not be read either.
   */
  droppedAt: number[];
}

/**
 * Every work submitted to one garden between two moments, for screens that show a whole
 * period, such as a month. Unlike the garden screen's page it reads until the range is
 * exhausted, oldest first so that work submitted while it reads lands after the pages already
 * read. `from` is included and `to` is not; both are in seconds.
 */
export const getWorksInRange = async (
  gardenAddress: Address,
  options: {
    chainId?: number | string;
    from: number;
    to: number;
    limit?: number;
    excludedWorkUIDs?: readonly string[];
  },
  reader: GraphQLReader = createEasClient(options.chainId)
): Promise<WorkRangePage> => {
  const { chainId, from, to, limit = WORK_RANGE_LIMIT } = options;
  const QUERY = easGraphQL(/* GraphQL */ `
    query WorksInRange($where: AttestationWhereInput, $take: Int!, $skip: Int!) {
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
  const easConfig = getEASConfig(chainId);
  if (isZeroBytes32(easConfig.WORK.uid) || to <= from) {
    return { works: [], truncated: false, readThrough: null, droppedAt: [] };
  }
  const where = {
    schemaId: { equals: easConfig.WORK.uid },
    revoked: { equals: false },
    recipient: { equals: easStoredAddress(gardenAddress) },
    timeCreated: { gte: from, lt: to },
    ...(options.excludedWorkUIDs?.length ? { id: { notIn: [...options.excludedWorkUIDs] } } : {}),
  };
  const works: EASWork[] = [];
  const droppedAt: number[] = [];
  const seen = new Set<string>();
  // Counted in rows EAS returned, so a malformed row that is skipped still moves the page on.
  let read = 0;
  for (;;) {
    const wanted = Math.min(WORK_RANGE_PAGE_SIZE, limit - read);
    const { data, error } = await reader.query(
      QUERY,
      // The extra row says the range holds more than this page.
      { where, take: wanted + 1, skip: read },
      "getWorksInRange"
    );
    if (error || !Array.isArray(data?.attestations)) {
      throw new EASFetchError(
        `Failed to fetch works in range: ${error?.message ?? "Invalid attestations response"}`,
        "getWorksInRange",
        error
      );
    }
    const page = data.attestations.slice(0, wanted);
    read += page.length;
    const readable = validatedAttestations(page, "getWorksInRange");
    if (readable.length < page.length) {
      const kept = new Set(readable.map((row) => row.id));
      for (const row of page as Array<{ id?: unknown; timeCreated?: unknown } | null>) {
        if (!kept.has(String(row?.id))) droppedAt.push(Number(row?.timeCreated ?? Number.NaN));
      }
    }
    // An attestation indexed between pages shifts the offsets, so a row can come back twice.
    for (const work of readable.map(({ id, attester, recipient, timeCreated, decodedDataJson }) =>
      parseDataToWork(id, { attester, recipient, time: Number(timeCreated) }, decodedDataJson)
    )) {
      const key = work.id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      works.push(work);
    }
    if (data.attestations.length <= wanted) {
      return { works, truncated: false, readThrough: null, droppedAt };
    }
    if (read >= limit) {
      // Prefer the first omitted row, so a day ending before it still counts as whole.
      const lastAt = Number(page.at(-1)?.timeCreated ?? Number.NaN);
      const nextAt = Number(data.attestations[wanted]?.timeCreated ?? Number.NaN);
      const readThrough =
        lastAt >= from && nextAt >= lastAt && nextAt < to
          ? nextAt
          : (works.at(-1)?.createdAt ?? null);
      return { works, truncated: true, readThrough, droppedAt };
    }
  }
};

const APPROVAL_LOOKUP_BATCH = 50;
/** Decisions one approval lookup asks EAS for at a time; a batch may hold more. */
const APPROVAL_PAGE_SIZE = 100;

export interface WorkApprovalReadResult {
  approvals: EASWorkApproval[];
  /** Works whose batch could not be read; absence is unknown rather than pending. */
  failedWorkUIDs: string[];
  /** Decision rows left out as malformed: some work's decisions may be missing. */
  dropped: number;
}

/**
 * Approvals for a known set of works. An approval names its work inside its
 * decoded data, so the lookup matches on that text and then keeps only the
 * approvals whose parsed work id is one of the requested works.
 */
export const readWorkApprovalsForWorks = async (
  workUIDs: string[],
  chainId?: number | string,
  reader: GraphQLReader = createEasClient(chainId)
): Promise<WorkApprovalReadResult> => {
  if (workUIDs.length === 0) return { approvals: [], failedWorkUIDs: [], dropped: 0 };
  const easConfig = getEASConfig(chainId);
  if (isZeroBytes32(easConfig.WORK_APPROVAL.uid)) {
    return { approvals: [], failedWorkUIDs: [], dropped: 0 };
  }
  const QUERY = easGraphQL(/* GraphQL */ `
    query WorkApprovalsForWorks($where: AttestationWhereInput, $take: Int!, $skip: Int!) {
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
  const wanted = new Set(workUIDs.map((uid) => uid.toLowerCase()));
  const approvals: EASWorkApproval[] = [];
  const failedWorkUIDs: string[] = [];
  let dropped = 0;
  for (let start = 0; start < workUIDs.length; start += APPROVAL_LOOKUP_BATCH) {
    const batch = workUIDs.slice(start, start + APPROVAL_LOOKUP_BATCH);
    const where = {
      schemaId: { equals: easConfig.WORK_APPROVAL.uid },
      revoked: { equals: false },
      OR: batch.map((uid) => ({ decodedDataJson: { contains: uid } })),
    };
    // A batch's decisions are kept only once every page of it is read: half a history could
    // place a work's first decision in the wrong week.
    const found: EASWorkApproval[] = [];
    let droppedInBatch = 0;
    try {
      for (let skip = 0; ; skip += APPROVAL_PAGE_SIZE) {
        const { data, error } = await reader.query(
          QUERY,
          { where, take: APPROVAL_PAGE_SIZE, skip },
          "getWorkApprovalsForWorks"
        );
        if (error || !Array.isArray(data?.attestations)) {
          throw new EASFetchError(
            `Failed to fetch work approvals for works: ${error?.message ?? "Invalid attestations response"}`,
            "getWorkApprovalsForWorks",
            error
          );
        }
        const readable = validatedAttestations(data.attestations, "getWorkApprovalsForWorks");
        droppedInBatch += data.attestations.length - readable.length;
        for (const attestation of readable) {
          const { id, attester, recipient, timeCreated, decodedDataJson } = attestation;
          const approval = parseDataToWorkApproval(
            id,
            { attester, recipient, time: Number(timeCreated) },
            decodedDataJson
          );
          if (wanted.has(approval.workUID.toLowerCase())) found.push(approval);
        }
        if (data.attestations.length < APPROVAL_PAGE_SIZE) break;
      }
      approvals.push(...found);
      dropped += droppedInBatch;
    } catch {
      failedWorkUIDs.push(...batch);
    }
  }
  return { approvals, failedWorkUIDs, dropped };
};

/** Strict compatibility read for callers that cannot represent per-work unknown status. */
export const getWorkApprovalsForWorks = async (
  workUIDs: string[],
  chainId?: number | string,
  reader: GraphQLReader = createEasClient(chainId)
): Promise<EASWorkApproval[]> => {
  const result = await readWorkApprovalsForWorks(workUIDs, chainId, reader);
  if (result.failedWorkUIDs.length > 0) {
    throw new EASFetchError(
      `Failed to fetch work approvals for ${result.failedWorkUIDs.length} works`,
      "getWorkApprovalsForWorks"
    );
  }
  return result.approvals;
};
