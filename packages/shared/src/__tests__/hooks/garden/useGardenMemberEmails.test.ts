/**
 * The emails a garden's stewards may see (PRD-1772). What matters is that none outlive the right
 * to see them: a read turned off, or refused because the steward role is gone, shows no emails,
 * even ones an earlier read left in the cache.
 *
 * TEST-QUALITY: allow-small-test-file - no other file covers this hook; the member-email module
 * test runs in the node environment without React, and these cases need a rendered query.
 *
 * @vitest-environment happy-dom
 */

import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGardenMemberEmails } from "../../../hooks/garden/useMemberEmails";
import {
  joinRequestCountGrantScope,
  useJoinRequestCountGrantStore,
} from "../../../stores/useJoinRequestCountGrantStore";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const GARDEN = "0x1111111111111111111111111111111111111111";
const MEMBER = "0x5555555555555555555555555555555555555555" as const;
const STEWARD = "0x3333333333333333333333333333333333333333";
const SCOPE = joinRequestCountGrantScope(42161, STEWARD)!;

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

function renderEmails(queryClient = createTestQueryClient()) {
  const read = renderHookWithQueryClient(
    ({ enabled }: { enabled: boolean }) => useGardenMemberEmails(GARDEN, [MEMBER], { enabled }),
    { queryClient, initialProps: { enabled: true } }
  );
  return { read, queryClient };
}

describe("useGardenMemberEmails", () => {
  beforeEach(() => {
    useJoinRequestCountGrantStore.setState({ grantsByScope: {}, stewardGrantByScope: {} });
    useJoinRequestCountGrantStore
      .getState()
      .keepStewardGrant(SCOPE, { token: "grant.token", expiresAt: 4_000_000_000 });
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows emails only while the read may run, not from the cache after it is turned off", async () => {
    answers(200, { ok: true, emails: { [MEMBER]: "member@example.org" } });
    const { read } = renderEmails();
    await waitFor(() =>
      expect(read.result.current.emails).toEqual({ [MEMBER]: "member@example.org" })
    );

    // The steward lost the role: the member list turns the read off.
    read.rerender({ enabled: false });
    expect(read.result.current.emails).toEqual({});
    expect(read.result.current.isError).toBe(false);
  });

  it("drops the cached emails when the agent says the steward role is gone", async () => {
    answers(200, { ok: true, emails: { [MEMBER]: "member@example.org" } });
    const { read, queryClient } = renderEmails();
    await waitFor(() =>
      expect(read.result.current.emails).toEqual({ [MEMBER]: "member@example.org" })
    );

    answers(403, {
      ok: false,
      errorCode: "garden_role_required",
      message: "A steward or owner role is required.",
    });
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(read.result.current.emails).toEqual({}));
    expect(read.result.current.isError).toBe(false);
  });
});
