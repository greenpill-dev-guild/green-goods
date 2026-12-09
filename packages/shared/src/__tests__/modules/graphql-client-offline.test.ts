/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  reportDependencyFailure: vi.fn(),
  trackGraphQLError: vi.fn(),
  failedOnSteadyConnection: vi.fn(),
  steady: true,
}));

vi.mock("graphql-request", () => ({
  GraphQLClient: class {
    request = mocks.request;
  },
}));

vi.mock("../../modules/app/dependency-failures", () => ({
  reportDependencyFailure: mocks.reportDependencyFailure,
}));

vi.mock("../../modules/app/error-tracking", () => ({
  trackGraphQLError: mocks.trackGraphQLError,
}));

/** What graphql-request throws when the service answered: a status, and maybe GraphQL errors. */
function answered(status: number, messages: string[] = []) {
  return Object.assign(new Error(`GraphQL Error (Code: ${status})`), {
    response: { status, errors: messages.map((message) => ({ message })) },
  });
}

vi.mock("../../stores/connectivity", () => ({
  connectivityStore: {
    failedOnSteadyConnection: mocks.failedOnSteadyConnection,
  },
}));

import { cancellableReader, createEasClient, GQLClient } from "../../modules/data/graphql-client";

describe("GraphQL error telemetry connectivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.steady = true;
    mocks.request.mockRejectedValue(new TypeError("network unavailable"));
    mocks.failedOnSteadyConnection.mockImplementation(() => Promise.resolve(mocks.steady));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports a query failure on a steady connection", async () => {
    const result = await new GQLClient("https://example.test/graphql", "indexer").query(
      "query Test { value }",
      {},
      "Test"
    );

    expect(result).toMatchObject({ error: { message: "network unavailable" } });
    await vi.waitFor(() => expect(mocks.reportDependencyFailure).toHaveBeenCalledTimes(1));
    expect(mocks.reportDependencyFailure).toHaveBeenCalledWith({
      dependency: "indexer",
      url: "https://example.test/graphql",
      operationName: "Test",
      error: expect.objectContaining({ message: "network unavailable" }),
      timeoutMs: undefined,
    });
  });

  it("keeps a query the service rejected as an app error: that is our bug", async () => {
    mocks.request.mockRejectedValue(answered(200, ['Cannot query field "name" on type "Garden"']));

    await new GQLClient("https://example.test/graphql", "indexer").query(
      "query Test { value }",
      {},
      "getGardens"
    );

    await vi.waitFor(() => expect(mocks.trackGraphQLError).toHaveBeenCalledTimes(1));
    expect(mocks.reportDependencyFailure).not.toHaveBeenCalled();
  });

  it.each([
    ["a server error", answered(503)],
    ["a rate limit", answered(429)],
    [
      "an overload answered as a GraphQL error",
      answered(200, ["Timed out fetching a new connection from the connection pool."]),
    ],
  ])("reports %s as the service's failure", async (_case, error) => {
    mocks.request.mockRejectedValue(error);

    await new GQLClient("https://example.test/graphql", "eas").query(
      "query Test { value }",
      {},
      "getWorks"
    );

    await vi.waitFor(() => expect(mocks.reportDependencyFailure).toHaveBeenCalledTimes(1));
    expect(mocks.trackGraphQLError).not.toHaveBeenCalled();
  });

  it("names the EAS index as the dependency of an EAS read", async () => {
    await createEasClient(42161).query("query Test { value }", {}, "getWorks");

    await vi.waitFor(() =>
      expect(mocks.reportDependencyFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          dependency: "eas",
          url: "https://arbitrum.easscan.org/graphql",
          operationName: "getWorks",
        })
      )
    );
  });

  it("does not report a read its caller cancelled", async () => {
    const controller = new AbortController();
    mocks.request.mockImplementation(
      () =>
        new Promise((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(controller.signal.reason), {
            once: true,
          });
        })
    );

    const result = new GQLClient("https://example.test/graphql", "indexer").query(
      "query Test { value }",
      {},
      "Test",
      controller.signal
    );
    controller.abort(new DOMException("left the page", "AbortError"));

    await expect(result).resolves.toMatchObject({ error: expect.any(Error) });
    await Promise.resolve();
    expect(mocks.failedOnSteadyConnection).not.toHaveBeenCalled();
    expect(mocks.reportDependencyFailure).not.toHaveBeenCalled();
  });

  it("does not report a query failure that a network change caused", async () => {
    mocks.steady = false;

    const result = await new GQLClient("https://example.test/graphql", "indexer").query(
      "query Test { value }",
      {},
      "Test"
    );

    expect(result).toMatchObject({ error: { message: "network unavailable" } });
    await Promise.resolve();
    expect(mocks.reportDependencyFailure).not.toHaveBeenCalled();
  });

  it("stops a wrapped reader's read with the signal of the page that asked for it", async () => {
    const controller = new AbortController();
    mocks.request.mockImplementation(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        })
    );

    const result = cancellableReader(
      new GQLClient("https://example.test/graphql", "indexer"),
      controller.signal
    ).query("query Test { value }", {}, "getGardens");
    controller.abort(new DOMException("left the page", "AbortError"));

    await expect(result).resolves.toMatchObject({ error: expect.any(Error) });
    await Promise.resolve();
    expect(mocks.reportDependencyFailure).not.toHaveBeenCalled();
    expect(mocks.trackGraphQLError).not.toHaveBeenCalled();
  });

  it("classifies a failure from the moment its request started", async () => {
    vi.useFakeTimers();
    const startedAt = Date.now();
    mocks.request.mockImplementation(
      () =>
        new Promise((_, reject) => {
          setTimeout(() => reject(new TypeError("network unavailable")), 3_000);
        })
    );

    const result = new GQLClient("https://example.test/graphql", "indexer").query(
      "query Test { value }",
      {},
      "Test"
    );
    await vi.advanceTimersByTimeAsync(3_000);

    await expect(result).resolves.toMatchObject({ error: { message: "network unavailable" } });
    expect(mocks.failedOnSteadyConnection).toHaveBeenCalledWith(startedAt);
  });
});
