/** @vitest-environment happy-dom */

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useGardenMembership } from "../../../hooks/roles/useGardenMembership";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithProviders } from "../../test-utils/render-helpers";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));

vi.mock("../../../utils/blockchain/garden-role-reads", () => ({
  readGardenMembership: (...args: unknown[]) => mocks.read(...args),
}));

const GARDEN = "0x1111111111111111111111111111111111111111" as const;
const USER = "0x2222222222222222222222222222222222222222" as const;

function createFastRetryQueryClient() {
  const queryClient = createTestQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({
    ...defaults,
    queries: {
      ...defaults.queries,
      retryDelay: 0,
    },
  });
  return queryClient;
}

describe("useGardenMembership", () => {
  beforeEach(() => {
    mocks.read.mockReset();
  });

  it("answers from the chain's six-role read", async () => {
    mocks.read.mockResolvedValue(true);
    const { result } = renderHookWithProviders(() => useGardenMembership(GARDEN, USER, 42161), {
      queryClient: createFastRetryQueryClient(),
    });
    await waitFor(() => expect(result.current.isMember).toBe(true));
    expect(mocks.read).toHaveBeenCalledWith(GARDEN, USER, 42161);
  });

  it("keeps a failed read unknown, not no, and offers it again", async () => {
    mocks.read.mockResolvedValue(null);
    const { result } = renderHookWithProviders(() => useGardenMembership(GARDEN, USER, 42161), {
      queryClient: createFastRetryQueryClient(),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isMember).toBeNull();
    expect(mocks.read).toHaveBeenCalledTimes(2);

    mocks.read.mockResolvedValue(true);
    result.current.refetch();
    await waitFor(() => expect(result.current.isMember).toBe(true));
  });

  it("does not read without a garden and an account", () => {
    const { result } = renderHookWithProviders(() => useGardenMembership(undefined, USER, 42161), {
      queryClient: createFastRetryQueryClient(),
    });
    expect(result.current).toMatchObject({ isMember: null, isLoading: false, isError: false });
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
