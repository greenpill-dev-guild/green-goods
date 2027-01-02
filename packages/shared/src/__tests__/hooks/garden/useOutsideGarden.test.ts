/**
 * @vitest-environment happy-dom
 */

import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "../../../types/domain";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const GARDEN = "0x1111111111111111111111111111111111111111" as Address;
const VIEWER = "0x2222222222222222222222222222222222222222" as Address;

const mocks = vi.hoisted(() => ({ readGardenRoleHat: vi.fn() }));
vi.mock("../../../utils/blockchain/garden-role-reads", () => ({
  readGardenRoleHat: mocks.readGardenRoleHat,
}));
vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({ usePrimaryAddress: () => VIEWER }));

const { useOutsideGarden } = await import("../../../hooks/garden/useOutsideGarden");

/** The chain's answers by role; an Error is a read that failed. */
function chainSays(answers: { owner: boolean | Error; steward: boolean | Error }) {
  mocks.readGardenRoleHat.mockImplementation(async (_garden, _account, role) => {
    const answer = answers[role as "owner" | "steward"];
    if (answer instanceof Error) throw answer;
    return answer;
  });
}

function render(enabled = true) {
  const queryClient = createTestQueryClient();
  return {
    queryClient,
    ...renderHookWithQueryClient(() => useOutsideGarden(GARDEN, enabled), { queryClient }),
  };
}
const settled = async (queryClient: ReturnType<typeof createTestQueryClient>) => {
  await waitFor(() => expect(mocks.readGardenRoleHat).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
};

// PRD-1619: a viewer the roster leaves out may still be the garden's Steward.
describe("useOutsideGarden", () => {
  beforeEach(() => mocks.readGardenRoleHat.mockReset());

  it("is true only once the chain says neither owner nor steward, and not while it asks again", async () => {
    chainSays({ owner: false, steward: false });
    const { result, queryClient } = render();
    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));

    let answer!: (wears: boolean) => void;
    mocks.readGardenRoleHat.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    act(() => void queryClient.invalidateQueries());
    await waitFor(() => expect(result.current).toBe(false));
    await act(async () => answer(false));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it.each([
    ["the chain has them as a steward", { owner: false, steward: true }],
    ["the chain has them as an owner", { owner: true, steward: false }],
    ["the steward read failed", { owner: false, steward: new Error("rpc down") }],
    ["the owner read failed", { owner: new Error("rpc down"), steward: false }],
  ])("is false when %s", async (_case, answers) => {
    chainSays(answers);
    const { result, queryClient } = render();
    await settled(queryClient);
    expect(result.current).toBe(false);
  });

  it("goes back to false when a repeat read fails, whatever it said before", async () => {
    chainSays({ owner: false, steward: false });
    const { result, queryClient } = render();
    await waitFor(() => expect(result.current).toBe(true));
    chainSays({ owner: false, steward: new Error("rpc down") });
    await act(async () => void (await queryClient.invalidateQueries()));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(result.current).toBe(false);
  });

  it("reads nothing, and proves nothing, where the answer decides nothing", () => {
    const { result } = render(false);
    expect(result.current).toBe(false);
    expect(mocks.readGardenRoleHat).not.toHaveBeenCalled();
  });
});
