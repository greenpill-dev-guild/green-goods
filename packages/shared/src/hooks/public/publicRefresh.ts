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

/** A refresh that lost a source. `confirmed` is what is known to be public now. */
export class PublicRefreshError<T = unknown> extends Error {
  readonly confirmed: T;

  constructor(confirmed: T, cause: unknown) {
    super("Some of this public record could not be refreshed", { cause });
    this.name = "PublicRefreshError";
    this.confirmed = confirmed;
  }
}

/**
 * The data a public query may show. The cache keeps the last full read whatever happens after it,
 * so a page reads this instead. What a failed attempt confirmed counts at once, before its retry.
 */
export function publicData<T>(query: {
  data: T | undefined;
  error: unknown;
  failureReason: unknown;
}): T | undefined {
  const lost = [query.failureReason, query.error].find(
    (error): error is PublicRefreshError<T> => error instanceof PublicRefreshError
  );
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
