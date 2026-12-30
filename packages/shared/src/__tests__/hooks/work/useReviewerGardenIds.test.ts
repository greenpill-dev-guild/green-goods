/**
 * Who reviews a garden's work: the check work approval and Home's review duty use, so Your Work's
 * To Review tab shows to the same accounts (DL-149).
 *
 * @vitest-environment happy-dom
 */

import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "../../../config/react-query";
import { useReviewerGardenIds } from "../../../hooks/work/useReviewerGardenIds";
import { withTimeout } from "../../../modules/data/graphql-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";

const mocks = vi.hoisted(() => ({
  gardens: [] as unknown[],
  getGardens: vi.fn(async (): Promise<unknown> => mocks.gardens),
}));
vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({ usePrimaryAddress: () => ACCOUNT }));
vi.mock("../../../modules/data/greengoods", () => ({ getGardens: mocks.getGardens }));

describe("useReviewerGardenIds", () => {
  afterEach(() => {
    mocks.getGardens.mockReset();
    vi.useRealTimers();
    queryClient.clear();
  });

  it.each([
    ["a steward", { stewards: [ACCOUNT] }, true],
    ["an owner", { owners: [ACCOUNT] }, true],
    ["an evaluator alone", { evaluators: [ACCOUNT] }, false],
    ["a gardener alone", { gardeners: [ACCOUNT] }, false],
  ])("answers for %s of a garden", async (_role, roster, reviews) => {
    mocks.gardens = [
      {
        id: "garden",
        stewards: [OTHER],
        owners: [OTHER],
        evaluators: [],
        gardeners: [],
        ...roster,
      },
    ];

    const { result } = renderHookWithQueryClient(() => useReviewerGardenIds());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.reviewerGardenIds).toEqual(reviews ? ["garden"] : []);
  });

  it("gives up on a read that keeps timing out after about 25 s, as the shared rule says", async () => {
    vi.useFakeTimers();
    mocks.getGardens.mockClear();
    mocks.getGardens.mockImplementation(() => withTimeout(new Promise(() => {})));

    const { result } = renderHookWithQueryClient(() => useReviewerGardenIds(), { queryClient });

    // Two 12 s timeouts and the 1 s wait between them.
    await act(() => vi.advanceTimersByTimeAsync(24_900));
    expect(result.current.isLoading).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(result.current.isLoading).toBe(false);
    expect(mocks.getGardens).toHaveBeenCalledTimes(2);
  });
});
