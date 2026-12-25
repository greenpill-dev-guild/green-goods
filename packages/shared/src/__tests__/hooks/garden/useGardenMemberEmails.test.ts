/**
 * The emails a garden's stewards may see (PRD-1772). What matters is that none outlive the right
 * to see them: a read turned off, or refused because the steward role is gone, shows no emails,
 * even ones an earlier read left in the cache.
 *
 * TEST-QUALITY: allow-small-test-file - no other file covers these hooks; the member-email module
 * test runs in the node environment without React, and these cases need a rendered query.
 *
 * @vitest-environment happy-dom
 */

import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useGardenMemberEmails,
  useMemberEmailEntryAvailable,
} from "../../../hooks/garden/useMemberEmails";
import { useGardenJoinRequestAvailabilityState } from "../../../hooks/garden/useGardenJoinRequestAvailability";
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
let mockSignInOn = true;
vi.mock("../../../config/openfort", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isOpenfortSignInEnabled: () => mockSignInOn,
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

  it("offers email entry only while email sign-in is on and the agent can add by email", async () => {
    const entry = async (signInOn: boolean, memberEmails: boolean | undefined) => {
      mockSignInOn = signInOn;
      answers(200, {
        ok: true,
        enabled: true,
        supportedKinds: ["garden_membership"],
        memberEmails,
      });
      const read = renderHookWithQueryClient(() => ({
        offered: useMemberEmailEntryAvailable(),
        loading: useGardenJoinRequestAvailabilityState().isLoading,
      }));
      // Read the answer only once the agent's availability is in, so a "no" is the rule's.
      await waitFor(() => expect(read.result.current.loading).toBe(false));
      const { offered } = read.result.current;
      read.unmount();
      return offered;
    };
    try {
      expect(await entry(true, true)).toBe(true);
      // A person added by email must be able to sign in with it.
      expect(await entry(false, true)).toBe(false);
      expect(await entry(true, false)).toBe(false);
      // An older agent says nothing, which is no.
      expect(await entry(true, undefined)).toBe(false);
    } finally {
      mockSignInOn = true;
    }
  });
});
