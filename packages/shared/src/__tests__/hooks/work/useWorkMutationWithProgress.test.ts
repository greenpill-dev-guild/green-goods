/**
 * useWorkMutationWithProgress Hook Tests
 * @vitest-environment happy-dom
 *
 * Tests the combined work mutation + progress tracking hook.
 * Covers progress state management during submission, error handling,
 * wallet stage mapping, and reset behavior.
 */

import { type QueryClient } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockAction,
  createMockFiles,
  createMockWorkDraft,
  MOCK_ADDRESSES,
} from "../../test-utils/mock-factories";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const mockMutateAsync = vi.fn();
const mockMutationReset = vi.fn();

vi.mock("../../../hooks/work/useWorkMutation", () => ({
  useWorkMutation: () => ({
    mutateAsync: mockMutateAsync,
    reset: mockMutationReset,
    isPending: false,
    isSuccess: false,
    isError: false,
    error: null,
  }),
}));

// We let useSubmissionProgress run its real implementation since it's pure React state
// This tests the integration between the two hooks

vi.mock("../../../modules/app/logger", () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
  },
}));

import { useWorkMutationWithProgress } from "../../../hooks/work/useWorkMutationWithProgress";

function createDefaultOptions() {
  return {
    authMode: "wallet" as const,
    gardenAddress: MOCK_ADDRESSES.garden as `0x${string}`,
    actionUID: 1,
    actions: [createMockAction()],
    userAddress: MOCK_ADDRESSES.user as `0x${string}`,
  };
}

describe("useWorkMutationWithProgress", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
    mockMutateAsync.mockResolvedValue({ hash: "0xabc", uid: "0x123" });
  });

  describe("initial state", () => {
    it("starts with idle progress", () => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      expect(result.current.progress.stage).toBe("idle");
      expect(result.current.progress.overallProgress).toBe(0);
      expect(result.current.isInProgress).toBe(false);
      expect(result.current.isPending).toBe(false);
    });

    it("exposes mutation, progress, and convenience methods", () => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      expect(result.current.mutation).toBeDefined();
      expect(result.current.progress).toBeDefined();
      expect(result.current.submitWork).toBeDefined();
      expect(result.current.reset).toBeDefined();
      expect(result.current.setStage).toBeDefined();
      expect(result.current.setStageProgress).toBeDefined();
      expect(result.current.updateProgress).toBeDefined();
    });
  });

  // submitWork — successful flow

  describe("submitWork", () => {
    it("transitions progress through stages on successful submission", async () => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      const draft = createMockWorkDraft();
      const images = createMockFiles(2);

      await act(async () => {
        await result.current.submitWork({ draft, images });
      });

      // Should end at "complete" stage
      expect(result.current.progress.stage).toBe("complete");
      expect(result.current.progress.overallProgress).toBe(100);
    });

    it("resets progress before each new submission", async () => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      // Manually set an error state first
      act(() => {
        result.current.setStage("uploading");
        result.current.setStageProgress(50);
      });

      expect(result.current.progress.stage).toBe("uploading");

      // submitWork should reset before starting
      await act(async () => {
        await result.current.submitWork({
          draft: createMockWorkDraft(),
          images: createMockFiles(3),
        });
      });

      // Should end at complete (after reset + compressing + mutateAsync + complete)
      expect(result.current.progress.stage).toBe("complete");
    });

    it("calls mutation.mutateAsync with draft and images", async () => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      const draft = createMockWorkDraft({ feedback: "My work" });
      const images = createMockFiles(1);

      await act(async () => {
        await result.current.submitWork({ draft, images });
      });

      expect(mockMutateAsync).toHaveBeenCalledWith({ draft, images });
    });

    it("returns mutation result on success", async () => {
      const expectedResult = { hash: "0xTxHash", uid: "0xUID" };
      mockMutateAsync.mockResolvedValue(expectedResult);

      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      let submitResult: any;
      await act(async () => {
        submitResult = await result.current.submitWork({
          draft: createMockWorkDraft(),
          images: [],
        });
      });

      expect(submitResult).toEqual(expectedResult);
    });
  });

  // submitWork — error flow

  describe("submitWork error handling", () => {
    it("sets error state when mutation fails", async () => {
      mockMutateAsync.mockRejectedValue(new Error("Upload failed"));

      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      await act(async () => {
        try {
          await result.current.submitWork({
            draft: createMockWorkDraft(),
            images: createMockFiles(1),
          });
        } catch {
          // Expected
        }
      });

      expect(result.current.progress.stage).toBe("error");
      expect(result.current.progress.error).toBe("Upload failed");
      expect(result.current.isInProgress).toBe(false);
    });

    it("re-throws mutation error for caller handling", async () => {
      const error = new Error("Gas estimation failed");
      mockMutateAsync.mockRejectedValue(error);

      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      await expect(
        act(async () => {
          await result.current.submitWork({
            draft: createMockWorkDraft(),
            images: [],
          });
        })
      ).rejects.toThrow("Gas estimation failed");
    });

    it("uses generic message for non-Error throws", async () => {
      mockMutateAsync.mockRejectedValue("string error");

      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      await act(async () => {
        try {
          await result.current.submitWork({
            draft: createMockWorkDraft(),
            images: [],
          });
        } catch {
          // Expected
        }
      });

      expect(result.current.progress.error).toBe("Submission failed");
    });
  });

  // updateProgress (wallet stage mapping)

  describe("updateProgress (wallet stage mapping)", () => {
    it.each([
      ["validating", "compressing"],
      ["uploading", "uploading"],
      // The wallet asked is its confirming step; the network confirming is its syncing step.
      ["wallet", "confirming"],
      ["confirming", "syncing"],
      ["syncing", "syncing"],
      ["complete", "complete"],
      ["unknown-stage", "idle"],
    ])("maps %s to %s", (input, expected) => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        { queryClient }
      );
      act(() => result.current.updateProgress(input));
      expect(result.current.progress.stage).toBe(expected);
    });
  });

  describe("reset", () => {
    it("resets both mutation and progress state", async () => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      act(() => {
        result.current.setStage("uploading");
      });

      expect(result.current.progress.stage).toBe("uploading");

      act(() => {
        result.current.reset();
      });

      expect(result.current.progress.stage).toBe("idle");
      expect(result.current.progress.overallProgress).toBe(0);
      expect(mockMutationReset).toHaveBeenCalled();
    });

    it("can submit again after reset", async () => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      await act(async () => {
        await result.current.submitWork({
          draft: createMockWorkDraft(),
          images: [],
        });
      });

      expect(result.current.progress.stage).toBe("complete");

      act(() => {
        result.current.reset();
      });

      await act(async () => {
        await result.current.submitWork({
          draft: createMockWorkDraft(),
          images: [],
        });
      });

      expect(result.current.progress.stage).toBe("complete");
      expect(mockMutateAsync).toHaveBeenCalledTimes(2);
    });
  });

  describe("setStageProgress", () => {
    it("allows direct stage progress updates", () => {
      const { result } = renderHookWithQueryClient(
        () => useWorkMutationWithProgress(createDefaultOptions()),
        {
          queryClient,
        }
      );

      act(() => {
        result.current.setStage("uploading");
      });

      act(() => {
        result.current.setStageProgress(50);
      });

      expect(result.current.progress.stageProgress).toBe(50);
      expect(result.current.progress.overallProgress).toBeGreaterThan(0);
    });
  });
});
