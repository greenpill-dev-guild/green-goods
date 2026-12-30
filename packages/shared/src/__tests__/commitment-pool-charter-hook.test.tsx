/** @vitest-environment happy-dom */

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePoolCharter } from "../hooks/commitment-pooling/usePoolCharter";
import type { CommitmentDocumentStore } from "../modules/commitment-pooling/document-store";
import { createTestQueryClient } from "./test-utils/query-client";
import { renderHookWithProviders } from "./test-utils/render-helpers";

const readJson = vi.fn();
const documents: CommitmentDocumentStore = { pinJson: vi.fn(), readJson };

function createCharterQueryClient() {
  const queryClient = createTestQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({
    ...defaults,
    queries: { ...defaults.queries, retryDelay: 0 },
  });
  return queryClient;
}

describe("usePoolCharter", () => {
  beforeEach(() => {
    readJson.mockReset();
  });

  it("reads the purpose behind a charter CID", async () => {
    readJson.mockResolvedValue({ version: 1, purpose: "Neighbourly help in Rocinha" });

    const { result } = renderHookWithProviders(
      () => usePoolCharter("bafy-charter", { documents }),
      { queryClient: createCharterQueryClient() }
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.charter).toEqual({ version: 1, purpose: "Neighbourly help in Rocinha" });
    expect(result.current.isUnavailable).toBe(false);
    expect(readJson).toHaveBeenCalledWith("bafy-charter");
  });

  it("treats no CID as no charter, without a read", () => {
    const { result } = renderHookWithProviders(() => usePoolCharter(null, { documents }), {
      queryClient: createCharterQueryClient(),
    });

    expect(result.current).toEqual({ charter: null, isLoading: false, isUnavailable: false });
    expect(readJson).not.toHaveBeenCalled();
  });

  it("says the words are unavailable when the document cannot be read", async () => {
    readJson.mockRejectedValue(new Error("gateway down"));

    const { result } = renderHookWithProviders(
      () => usePoolCharter("bafy-charter", { documents }),
      { queryClient: createCharterQueryClient() }
    );

    // The hook retries a failed gateway read once before giving up.
    await waitFor(() => expect(result.current.isUnavailable).toBe(true));
    expect(result.current.charter).toBeNull();
    expect(readJson).toHaveBeenCalledTimes(2);
  });
});
