import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { GraphQLClient, type RequestDocument } from "graphql-request";

import { getEasGraphqlUrl, getIndexerUrl } from "../../config/blockchain";
import { type Dependency, reportDependencyFailure } from "../app/dependency-failures";
import { connectivityStore } from "../../stores/connectivity";
import { withCombinedAbortSignal } from "../../utils/abort-signals";

/** Vite environment interface for indexer URL access */
interface ViteEnv {
  VITE_ENVIO_INDEXER_URL?: string;
}

/** Default network timeout for GraphQL queries (12 seconds) */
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
    private readonly dependency: Dependency = "indexer"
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
      // A failed outside read is a dependency failure, not an app error: report it once per
      // session and endpoint, not on every retry (PRD-594).
      void connectivityStore.failedOnSteadyConnection(startedAt).then((steady) => {
        if (!steady) return;
        reportDependencyFailure({
          dependency: this.dependency,
          url: this.url,
          operationName,
          error: normalizedError,
          timeoutMs: error instanceof TimeoutError ? error.timeoutMs : undefined,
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
