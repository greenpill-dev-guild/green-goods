import { type DehydratedState, hashKey } from "@tanstack/react-query";
import { compareGardenerWork } from "../modules/work/gardener-work-order";
import { worksKeys } from "./query-keys/work";

/** The part of a stored query these transforms read, whichever store wrote it. */
type StoredQuery = Pick<DehydratedState["queries"][number], "queryKey" | "queryHash" | "state">;

/** Local queue projections rebuild from durable jobs and never retain object URLs. */
export function isDurableWorkRead(key: readonly unknown[]): boolean {
  return !(
    key[1] === "works" &&
    (key[2] === "offline" ||
      key[2] === "window" ||
      // One record per month or day viewed: kept for the visit, not on the device.
      key[2] === "range" ||
      (key[2] === "mine" && key[5] === true))
  );
}

const READ_MODEL_GROUPS = new Set([
  "gardens",
  "actions",
  "gardeners",
  "gardener-profile",
  "profile-avatars",
  "ens",
]);
const READ_MODEL_WORK_SOURCES = new Set(["online", "metadata", "merged", "mine", "visibility"]);

/**
 * The offline read model: the reads screens need to open without a connection.
 * A restored snapshot keeps these whatever its age; everything else follows the
 * ordinary persistence window.
 */
export function isOfflineReadModelQuery(queryKey: readonly unknown[]): boolean {
  if (queryKey[0] !== "greengoods") return false;
  const group = String(queryKey[1] ?? "");
  if (group === "works") return READ_MODEL_WORK_SOURCES.has(String(queryKey[2] ?? ""));
  return READ_MODEL_GROUPS.has(group);
}

const GARDEN_KEYED_WORK_SOURCES = new Set(["online", "merged", "offline", "local"]);

/**
 * Garden-keyed work reads now use one lowercase garden segment. Snapshots saved
 * before that keep their checksummed spelling until restored here, so offline
 * copies still open after the update.
 */
function withLowercaseGarden<T extends StoredQuery>(query: T): T {
  const key = query.queryKey;
  if (
    key[1] !== "works" ||
    !GARDEN_KEYED_WORK_SOURCES.has(String(key[2])) ||
    typeof key[3] !== "string" ||
    key[3] === key[3].toLowerCase()
  )
    return query;
  const queryKey = [...key.slice(0, 3), key[3].toLowerCase(), ...key.slice(4)];
  return { ...query, queryKey, queryHash: hashKey(queryKey) };
}

/**
 * The personal list was one array holding a gardener's whole history, and is now read in pages.
 * A list saved before that opens offline as its first page until the next read replaces it.
 */
function withPersonalPages<T extends StoredQuery>(query: T): T {
  const [, group, source, userAddress, chainId, includeOffline, timeFilter, limit] = query.queryKey;
  if (
    group !== "works" ||
    source !== "mine" ||
    includeOffline !== false ||
    typeof userAddress !== "string" ||
    typeof chainId !== "number" ||
    typeof limit !== "number" ||
    !Array.isArray(query.state.data)
  )
    return query;
  const saved = query.state.data as Array<{ id: string; createdAt: number }>;
  const rows = [...saved].sort(compareGardenerWork);
  const queryKey = worksKeys.mine(
    userAddress,
    chainId,
    typeof timeFilter === "string" ? timeFilter : undefined,
    limit
  );
  // This snapshot predates server-side visibility filtering. Only the hook
  // can count the first visible page. The next online read replaces it.
  const data = {
    pages: [{ works: rows, nextCursor: null, fromSavedList: true }],
    pageParams: [null],
  };
  return { ...query, queryKey, queryHash: hashKey(queryKey), state: { ...query.state, data } };
}

/** Old mixed queries also contain confirmed approval overlays; keep those remote rows. */
export function restoreDurableWorkQuery<T extends StoredQuery>(stored: T): T {
  const query = withPersonalPages(withLowercaseGarden(stored));
  if (
    query.queryKey[1] !== "works" ||
    query.queryKey[2] !== "merged" ||
    !Array.isArray(query.state.data)
  )
    return query;
  const data = query.state.data.filter((row: unknown) => {
    if (!row || typeof row !== "object") return false;
    const work = row as { id?: unknown; status?: unknown };
    return (
      typeof work.id === "string" &&
      /^0x[0-9a-f]{64}$/i.test(work.id) &&
      !["offline", "syncing", "sync_failed"].includes(String(work.status))
    );
  });
  return { ...query, state: { ...query.state, data } };
}
