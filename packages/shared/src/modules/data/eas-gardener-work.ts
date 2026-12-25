/**
 * The personal work list's paged read: a gardener's newest works first, and older ones only when
 * asked for. Readers that need the whole history, such as matching a queued send to its
 * attestation, use `getWorksByGardener` instead.
 *
 * @module modules/data/eas-gardener-work
 */

import { getEASConfig } from "../../config/blockchain";
import type { Address } from "../../types/domain";
import type { EASWork } from "../../types/eas-responses";
import { isZeroBytes32 } from "../../utils/blockchain/bytes";
import type { GardenerWorkCursor } from "../work/gardener-work-order";
import { parseDataToWork } from "./eas-parse";
import { EASFetchError, easStoredAddress, validatedAttestations } from "./eas-read-validation";
import { easGraphQL } from "./graphql";
import { createEasClient, type GraphQLReader } from "./graphql-client";

export interface GardenerWorkPage {
  works: EASWork[];
  /** The last row this page read, which the next page starts after; null at the end. */
  nextCursor: GardenerWorkCursor | null;
}

const OPERATION = "getGardenerWorkPage";

/** Where a page stopped, read from its raw rows so a malformed last row still moves it on. */
function cursorAfter(rows: readonly unknown[]): GardenerWorkCursor {
  for (const row of [...rows].reverse() as Array<{ id?: unknown; timeCreated?: unknown } | null>) {
    const createdAt = Number(row?.timeCreated ?? Number.NaN);
    if (typeof row?.id === "string" && Number.isFinite(createdAt)) return { createdAt, id: row.id };
  }
  throw new EASFetchError("Failed to page works by gardener: no readable row", OPERATION);
}

/**
 * One page of a gardener's works. Pages follow a cursor rather than an offset, so work indexed
 * between two reads never repeats a row or pushes one past the next page.
 */
export const getGardenerWorkPage = async (
  gardenerAddress: Address,
  options: {
    chainId?: number | string;
    limit: number;
    /** Continue after this row; the newest page without it. */
    after?: GardenerWorkCursor | null;
    /** Only works sent at or after this moment, in seconds. */
    since?: number;
    excludedWorkUIDs?: readonly string[];
  },
  reader: GraphQLReader = createEasClient(options.chainId)
): Promise<GardenerWorkPage> => {
  const { chainId, limit, after, since, excludedWorkUIDs } = options;
  const QUERY = easGraphQL(/* GraphQL */ `
    query GardenerWorkPage($where: AttestationWhereInput, $take: Int!) {
      attestations(where: $where, take: $take, orderBy: [{ timeCreated: desc }, { id: asc }]) {
        id
        attester
        recipient
        timeCreated
        decodedDataJson
      }
    }
  `);
  const easConfig = getEASConfig(chainId);
  if (isZeroBytes32(easConfig.WORK.uid)) return { works: [], nextCursor: null };
  const { data, error } = await reader.query(
    QUERY,
    {
      where: {
        schemaId: { equals: easConfig.WORK.uid },
        attester: { equals: easStoredAddress(gardenerAddress) },
        revoked: { equals: false },
        ...(since === undefined ? {} : { timeCreated: { gte: since } }),
        ...(excludedWorkUIDs?.length ? { id: { notIn: [...excludedWorkUIDs] } } : {}),
        ...(after
          ? {
              OR: [
                { timeCreated: { lt: after.createdAt } },
                { timeCreated: { equals: after.createdAt }, id: { gt: after.id } },
              ],
            }
          : {}),
      },
      // The extra row says there is older work.
      take: limit + 1,
    },
    OPERATION
  );
  if (error || !Array.isArray(data?.attestations)) {
    throw new EASFetchError(
      `Failed to fetch works by gardener: ${error?.message ?? "Invalid attestations response"}`,
      OPERATION,
      error
    );
  }
  const rows = data.attestations.slice(0, limit);
  return {
    works: validatedAttestations(rows, OPERATION).map(
      ({ id, attester, recipient, timeCreated, decodedDataJson }) =>
        parseDataToWork(id, { attester, recipient, time: Number(timeCreated) }, decodedDataJson)
    ),
    nextCursor: data.attestations.length > limit ? cursorAfter(rows) : null,
  };
};
