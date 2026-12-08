/**
 * How many join requests wait in a garden, read with the count grant a signed check left in this
 * browser (PRD-1381). Home draws a row and a bell event from it, so what matters is when it reads
 * nothing at all and when its answer stands for "something may be missing". The grant's keeping
 * and the badge's fallback are the admin hook's (admin-ui/useJoinRequestsWaiting.test.ts).
 *
 * @vitest-environment happy-dom
 */

import { onlineManager } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useJoinRequestCount,
  useJoinRequestCountUpdates,
} from "../../../hooks/garden/useJoinRequestCount";
import {
  joinRequestCountGrantScope,
  useJoinRequestCountGrantStore,
} from "../../../stores/useJoinRequestCountGrantStore";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const GARDEN = "0x1111111111111111111111111111111111111111";
const SCOPE = joinRequestCountGrantScope(42161, "0x3333333333333333333333333333333333333333")!;
const GRANT = { token: "grant.token", expiresAt: 4_000_000_000 };

vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => "0x3333333333333333333333333333333333333333",
}));
vi.mock("../../../hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => 42161,
}));

const fetchMock = vi.fn<typeof fetch>();

function answers(status: number, body: unknown) {
  fetchMock.mockImplementation(async () => Response.json(body, { status }));
}

describe("useJoinRequestCount", () => {
  beforeEach(() => {
    useJoinRequestCountGrantStore.setState({ grantsByScope: {}, stewardGrantByScope: {} });
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads with the sign-in grant where no count grant is kept, forgetting it only when it lapsed (PRD-1694)", async () => {
    useJoinRequestCountGrantStore.getState().keepStewardGrant(SCOPE, GRANT);
    answers(200, { ok: true, waiting: 3 });
    const queryClient = createTestQueryClient();
    const read = renderHookWithQueryClient(() => useJoinRequestCount(GARDEN), { queryClient });
    await waitFor(() => expect(read.result.current.waiting).toBe(3));
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "GG-JoinSteward grant.token"
    );

    // A lapsed garden grant gives way to the sign-in grant.
    useJoinRequestCountGrantStore
      .getState()
      .keepGrant(SCOPE, GARDEN, { token: "old", expiresAt: 1 });
    await act(async () => read.result.current.refetch());
    const lastInit = fetchMock.mock.calls.at(-1)?.[1] as RequestInit;
    expect((lastInit.headers as Record<string, string>).Authorization).toBe(
      "GG-JoinSteward grant.token"
    );
    fetchMock.mockClear();

    // Not a steward of this garden: the grant still reads the account's other gardens.
    answers(403, { ok: false, errorCode: "garden_role_required" });
    const other = "0x9999999999999999999999999999999999999999";
    const refused = renderHookWithQueryClient(() => useJoinRequestCount(other), { queryClient });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refused.result.current.isFetching).toBe(false));
    expect(useJoinRequestCountGrantStore.getState().stewardGrantByScope[SCOPE]).toEqual(GRANT);

    answers(401, { ok: false, errorCode: "signature_invalid" });
    await act(async () => read.result.current.refetch());
    await waitFor(() =>
      expect(useJoinRequestCountGrantStore.getState().stewardGrantByScope[SCOPE]).toBeUndefined()
    );
  });

  it("reads nothing without a grant, and Try Again sends nothing either", () => {
    answers(200, { ok: true, waiting: 4 });
    const { result } = renderHookWithQueryClient(() => useJoinRequestCount(GARDEN));

    result.current.refetch();

    expect(result.current).toMatchObject({ waiting: undefined, isLoading: false, isError: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads one queue for a steward, and nothing for a reader who may not answer it, grant or not", async () => {
    useJoinRequestCountGrantStore.getState().keepGrant(SCOPE, GARDEN, GRANT);
    answers(200, { ok: true, waiting: 4 });
    const queryClient = createTestQueryClient();
    const membership = { kind: "garden_membership" } as const;
    const steward = renderHookWithQueryClient(() => useJoinRequestCount(GARDEN, membership), {
      queryClient,
    });
    await waitFor(() => expect(steward.result.current.waiting).toBe(4));
    expect(fetchMock.mock.calls[0]?.[0]).toContain(
      `/public/gardens/${GARDEN}/join-requests/count?kind=garden_membership`
    );

    // The same account on a record that no longer names it: the cached answer stays unsaid.
    const { result } = renderHookWithQueryClient(
      () => useJoinRequestCount(GARDEN, { ...membership, enabled: false }),
      { queryClient }
    );
    result.current.refetch();

    expect(result.current).toMatchObject({ waiting: undefined, isLoading: false, isError: false });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("says an outage may hide requests, and keeps the grant for the next read", async () => {
    useJoinRequestCountGrantStore.getState().keepGrant(SCOPE, GARDEN, GRANT);
    answers(503, { ok: false, errorCode: "provider_unavailable", message: "down" });

    const { result } = renderHookWithQueryClient(() => useJoinRequestCount(GARDEN));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.waiting).toBeUndefined();
    expect(useJoinRequestCountGrantStore.getState().grantsByScope[SCOPE]?.[GARDEN]).toEqual(GRANT);
  });

  it("waits offline instead of failing, and reads once the connection is back", async () => {
    useJoinRequestCountGrantStore.getState().keepGrant(SCOPE, GARDEN, GRANT);
    // The app's client tries a read once even offline (config/react-query.ts), where it fails.
    const queryClient = createTestQueryClient();
    const defaults = queryClient.getDefaultOptions();
    queryClient.setDefaultOptions({
      ...defaults,
      queries: { ...defaults.queries, networkMode: "offlineFirst" },
    });
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    onlineManager.setOnline(false);
    try {
      const { result } = renderHookWithQueryClient(() => useJoinRequestCount(GARDEN), {
        queryClient,
      });

      // No "Couldn't load it all" for a phone that is merely offline.
      expect(result.current).toMatchObject({
        waiting: undefined,
        isLoading: false,
        isError: false,
      });
      expect(fetchMock).not.toHaveBeenCalled();

      answers(200, { ok: true, waiting: 3 });
      act(() => onlineManager.setOnline(true));
      await waitFor(() => expect(result.current.waiting).toBe(3));
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("reads with the grant a signed check just kept, though the last read used an older one", async () => {
    const newer = { token: "newer.token", expiresAt: 4_100_000_000 };
    useJoinRequestCountGrantStore.getState().keepGrant(SCOPE, GARDEN, GRANT);
    answers(200, { ok: true, waiting: 4 });
    const { result } = renderHookWithQueryClient(() => ({
      count: useJoinRequestCount(GARDEN),
      updates: useJoinRequestCountUpdates(GARDEN),
    }));
    await waitFor(() => expect(result.current.count.waiting).toBe(4));

    // By now the older grant has lapsed; only the one the new check returned reads.
    fetchMock.mockImplementation(async (_url, init) =>
      new Headers(init?.headers).get("Authorization") === "GG-JoinCount newer.token"
        ? Response.json({ ok: true, waiting: 2 })
        : Response.json(
            { ok: false, errorCode: "signature_invalid", message: "expired" },
            { status: 401 }
          )
    );
    act(() => result.current.updates.keepCountGrant(newer));

    await waitFor(() => expect(result.current.count.waiting).toBe(2));
    expect(useJoinRequestCountGrantStore.getState().grantsByScope[SCOPE]?.[GARDEN]).toEqual(newer);
  });

  it("forgets a lapsed grant without calling it a failure, so Home shows nothing", async () => {
    useJoinRequestCountGrantStore.getState().keepGrant(SCOPE, GARDEN, GRANT);
    answers(401, { ok: false, errorCode: "signature_invalid", message: "expired" });

    const { result } = renderHookWithQueryClient(() => useJoinRequestCount(GARDEN));

    await waitFor(() => expect(useJoinRequestCountGrantStore.getState().grantsByScope).toEqual({}));
    expect(result.current).toMatchObject({ waiting: undefined, isLoading: false, isError: false });
  });
});
