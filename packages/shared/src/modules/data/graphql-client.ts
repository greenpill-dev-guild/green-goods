import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { GraphQLClient, type RequestDocument } from "graphql-request";

import { getEasGraphqlUrl, getIndexerUrl } from "../../config/blockchain";
import { type Dependency, reportDependencyFailure } from "../app/dependency-failures";
import { trackGraphQLError } from "../app/error-tracking";
import { connectivityStore } from "../../stores/connectivity";
import { withCombinedAbortSignal } from "../../utils/abort-signals";

/** Vite environment interface for indexer URL access */
interface ViteEnv {
  VITE_ENVIO_INDEXER_URL?: string;
}

/**
 * How long one `GQLClient.query` request may take, to EAS or the indexer. A read that sends several
 * in a row gives each its own 12 s, so its total can be longer.
 *
 * Measured on 15 December 2026 (production 2.1.3, signed-in Chrome): two single EAS requests
 * answered in 8.9 s and 10.4 s, so 12 s left 1.6 s above the slower one. Six in a row took over
 * 45 s together; that is a total, not one request's time, and no reason to raise this. Two samples
 * set no upper bound, and the indexer was not measured: measure again before changing it.
 *
 * By default the query client retries a timed-out read once, after 1 s (`config/react-query`), so
 * a single request that never answers shows its error after about 25 s.
 */
export const GRAPHQL_TIMEOUT_MS = 12_000;

/**
 * Custom timeout error for GraphQL operations
 */
export class TimeoutError extends Error {
  constructor(
    message: string,
    public readonly timeoutMs: number
  ) {
    super(message);
    this.name = "TimeoutError";
  }
}

/**
 * Wraps a promise with a timeout. Rejects with TimeoutError if the promise
 * doesn't resolve within the specified duration.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = GRAPHQL_TIMEOUT_MS,
  operationName: string = "Operation",
  signal?: AbortSignal
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      reject(new TimeoutError(`${operationName} timed out after ${timeoutMs}ms`, timeoutMs));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(signal?.reason);
    };

    promise
      .then((result) => {
        cleanup();
        resolve(result);
      })
      .catch((error) => {
        cleanup();
        reject(error);
      });
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

// A service that answers a read with these is struggling, not refusing our query.
const STRUGGLING_STATUSES = new Set([408, 429]);
const STRUGGLING_MESSAGE =
  /timed? ?out|timeout|connection pool|too many (connections|requests)|unavailable/i;

/**
 * Whether a read failed because the service did (no answer, a timeout, an overloaded or broken
 * server) rather than because it rejected our query. A rejected query (a field the schema lacks,
 * a variable of the wrong type) is our bug and stays an app error.
 */
function isDependencyFailure(error: unknown): boolean {
  if (error instanceof TimeoutError) return true;
  const response = (error as { response?: { status?: unknown; errors?: unknown } } | null)
    ?.response;
  // No answer at all: the request never got through (a failed fetch, a dropped connection), or
  // what came back was not JSON. A request that failed before it was sent is ours to fix.
  if (!response || typeof response !== "object") return noAnswer(error);
  const status = typeof response.status === "number" ? response.status : 0;
  if (status >= 500 || STRUGGLING_STATUSES.has(status)) return true;
  // Some services answer an overload with 200 and an error, such as the EAS index's
  // connection-pool timeouts of November 2026.
  const errors = Array.isArray(response.errors) ? response.errors : [];
  return (
    errors.length > 0 &&
    errors.every((entry) =>
      STRUGGLING_MESSAGE.test(String((entry as { message?: unknown })?.message))
    )
  );
}

/** Each browser's words for a fetch that got no answer: "Failed to fetch", "Load failed", etc. */
const NO_ANSWER = /fetch|network|load failed/i;

function noAnswer(error: unknown): boolean {
  return (
    error instanceof SyntaxError || (error instanceof TypeError && NO_ANSWER.test(error.message))
  );
}

export interface GraphQLReader {
  query<TData, TVariables extends Record<string, unknown> = Record<string, unknown>>(
    document: TypedDocumentNode<TData, TVariables> | RequestDocument,
    variables?: TVariables,
    operationName?: string,
    signal?: AbortSignal
  ): Promise<{ data: TData; error?: undefined } | { data?: undefined; error: Error }>;
}

/**
 * Lightweight GraphQL client wrapper using graphql-request
 * Provides a consistent interface for all GraphQL operations
 */
export class GQLClient implements GraphQLReader {
  private client: GraphQLClient;

  constructor(
    private readonly url: string,
    /** Which outside service this client reads, for reporting its failures. */
    private readonly dependency: Dependency
  ) {
    this.client = new GraphQLClient(url, {
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  /**
   * Execute a GraphQL query with automatic timeout and error handling.
   * Works with both TypedDocumentNode and gql.tada documents.
   */
  async query<TData, TVariables extends Record<string, unknown> = Record<string, unknown>>(
    document: TypedDocumentNode<TData, TVariables> | RequestDocument,
    variables?: TVariables,
    operationName?: string,
    signal?: AbortSignal
  ): Promise<{ data: TData; error?: undefined } | { data?: undefined; error: Error }> {
    const startedAt = Date.now();
    const controller = new AbortController();
    try {
      signal?.throwIfAborted();
      // Cast to RequestDocument for graphql-request compatibility.
      // TypedDocumentNode is a subtype that includes the same runtime structure.
      const data = await withTimeout(
        withCombinedAbortSignal([controller.signal, signal], (requestSignal) =>
          this.client.request<TData>({
            document: document as RequestDocument,
            variables,
            signal: requestSignal,
          })
        ),
        GRAPHQL_TIMEOUT_MS,
        operationName,
        signal
      );
      return { data };
    } catch (error) {
      // Stop the HTTP request before a timed-out garden read releases its slot.
      if (error instanceof TimeoutError) controller.abort(error);
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      if (signal?.aborted) return { error: normalizedError };

      // A device that changes networks breaks requests to every service; only a
      // failure on a connection that stayed steady for the whole request is a
      // failure of this one.
      void connectivityStore.failedOnSteadyConnection(startedAt).then((steady) => {
        if (!steady) return;
        // The service's own trouble is a dependency failure, reported once per endpoint rather
        // than on every retry (PRD-594). A query it rejected is our bug: an app error, as before.
        if (isDependencyFailure(error)) {
          reportDependencyFailure({
            dependency: this.dependency,
            url: this.url,
            operationName,
            error: normalizedError,
            timeoutMs: error instanceof TimeoutError ? error.timeoutMs : undefined,
          });
          return;
        }
        trackGraphQLError(normalizedError, {
          source: "GQLClient.query",
          userAction: operationName
            ? `executing ${operationName} query`
            : "executing GraphQL query",
          recoverable: true,
          metadata: { operation_name: operationName, is_timeout: false, is_offline: false },
        });
      });

      return { error: normalizedError };
    }
  }

  /**
   * Execute a GraphQL query and return data directly (throws on error).
   * Works with both TypedDocumentNode and gql.tada documents.
   */
  async request<TData, TVariables extends Record<string, unknown> = Record<string, unknown>>(
    document: TypedDocumentNode<TData, TVariables> | RequestDocument,
    variables?: TVariables
  ): Promise<TData> {
    // Cast to RequestDocument for graphql-request compatibility.
    // TypedDocumentNode is a subtype that includes the same runtime structure.
    return this.client.request<TData>(
      document as RequestDocument,
      variables as Record<string, unknown>
    );
  }
}

/**
 * The same reader, with every query stopped when `signal` is: a read whose page has closed stops
 * instead of running out its timeout, and a stopped read is not reported. Pass the `signal` React
 * Query hands a query function.
 */
export function cancellableReader(reader: GraphQLReader, signal?: AbortSignal): GraphQLReader {
  if (!signal) return reader;
  return {
    query(document, variables, operationName, querySignal) {
      return reader.query(document, variables, operationName, querySignal ?? signal);
    },
  };
}

/** Creates a chain-specific GraphQL client for EAS GraphQL API */
export function createEasClient(chainId?: number | string): GQLClient {
  return new GQLClient(getEasGraphqlUrl(chainId), "eas");
}

/** Creates a GraphQL client for the Green Goods indexer */
export function createIndexerClient(url: string): GQLClient {
  return new GQLClient(url, "indexer");
}

/** Creates a GraphQL client for the Green Goods indexer using environment config */
function createGreenGoodsIndexerClient(env: ViteEnv, isDev: boolean): GQLClient {
  return new GQLClient(getIndexerUrl(env, isDev), "indexer");
}

/** Singleton Green Goods indexer client */
export const greenGoodsIndexer = createGreenGoodsIndexerClient(
  typeof import.meta !== "undefined"
    ? { VITE_ENVIO_INDEXER_URL: import.meta.env.VITE_ENVIO_INDEXER_URL }
    : {},
  typeof import.meta !== "undefined" ? !!import.meta.env.DEV : false
);
