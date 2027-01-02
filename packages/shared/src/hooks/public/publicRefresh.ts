/**
 * What a public page may still show when a refresh loses a source.
 *
 * A record is public only while its garden is, nothing has excluded it, and its approval stands.
 * A refresh that cannot read one source therefore checks what the page holds against those three
 * as they are now, and rejects with what passed. Any other rejection means nobody could check, so
 * once the retries are spent nothing held is shown, rather than a record that may be withdrawn.
 *
 * @module hooks/public/publicRefresh
 */

import type { QueryClient, QueryKey } from "@tanstack/react-query";

/** A refresh that lost a source. `confirmed` is what is known to be public now. */
export class PublicRefreshError<T = unknown> extends Error {
  readonly confirmed: T;
  /** This attempt could check nothing: `confirmed` is an earlier one's, until the retries end. */
  readonly unchecked: boolean;

  constructor(confirmed: T, cause: unknown, unchecked = false) {
    super("Some of this public record could not be refreshed", { cause });
    this.name = "PublicRefreshError";
    this.confirmed = confirmed;
    this.unchecked = unchecked;
  }
}

/**
 * Rethrows the failure of an attempt. One that could check nothing does not bring back what an
 * earlier attempt of the same refresh took off the page.
 */
export function rejectRefresh(queryClient: QueryClient, queryKey: QueryKey) {
  return (error: unknown): never => {
    const earlier: unknown = queryClient.getQueryState(queryKey)?.fetchFailureReason;
    if (error instanceof PublicRefreshError || !(earlier instanceof PublicRefreshError)) {
      throw error;
    }
    throw new PublicRefreshError(earlier.confirmed, error, true);
  };
}

/** A public query's read, each of whose failed attempts ends in `rejectRefresh`. */
export function publicRead<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  read: (context: { signal: AbortSignal }) => Promise<T>
) {
  return (context: { signal: AbortSignal }) =>
    read(context).catch(rejectRefresh(queryClient, queryKey));
}

interface Failures {
  error: unknown;
  failureReason: unknown;
}

/** The failed refresh whose `confirmed` stands in for the cached record, if there is one. */
export function lostRefresh<T>({
  error,
  failureReason,
}: Failures): PublicRefreshError<T> | undefined {
  const lost = [failureReason, error].find(
    (failure): failure is PublicRefreshError<T> => failure instanceof PublicRefreshError
  );
  return lost?.unchecked && lost === error ? undefined : lost;
}

/**
 * The data a public query may show. The cache keeps the last full read whatever happens after it,
 * so a page reads this instead. What a failed attempt confirmed counts at once, before its retry.
 */
export function publicData<T>(query: Failures & { data: T | undefined }): T | undefined {
  const lost = lostRefresh<T>(query);
  if (lost) return lost.confirmed;
  return query.error ? undefined : query.data;
}

/** `publicData` for the query a page is leaving, whose data stands in while the next one loads. */
export function publicPlaceholder<T>(
  _data: T | undefined,
  query: { state: { data: T | undefined; error: unknown; fetchFailureReason: unknown } } | undefined
): T | undefined {
  return query && publicData({ ...query.state, failureReason: query.state.fetchFailureReason });
}
