import {
  recordGardenDeparture,
  withoutDepartedMembers,
} from "../../modules/garden/garden-departures";
import { pendingJoinGardenIds } from "../../modules/garden/pending-joins";
/**
 * useJoinGarden Hook Tests
 *
 * Tests for joining gardens with openJoining enabled.
 */

import type { QueryClient } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock wagmi
vi.mock("wagmi", () => ({
  useWriteContract: vi.fn(() => ({
    writeContractAsync: vi.fn().mockResolvedValue("0xTxHash"),
    isPending: false,
  })),
}));

vi.mock("@wagmi/core", () => ({
  readContract: vi.fn(),
}));

// Mock user hook
const mockUseUser = vi.fn();
vi.mock("../../hooks/auth/useUser", () => ({
  useUser: () => mockUseUser(),
}));

// Mock gardens hook
const mockUseGardens = vi.fn();
vi.mock("../../hooks/blockchain/useBaseLists", () => ({
  useGardens: () => mockUseGardens(),
}));

const mockFetchHatsModuleAddress = vi.fn();
vi.mock("../../utils/blockchain/garden-hats", () => ({
  fetchHatsModuleAddress: (...args: unknown[]) => mockFetchHatsModuleAddress(...args),
}));

// Mock config
vi.mock("../../config/wallet-config", () => ({
  getWagmiConfig: () => ({}),
}));

vi.mock("../../config/blockchain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
  getDefaultChain: () => ({
    chainId: 11155111,
    rootGarden: { address: "0xRootGarden" },
  }),
}));

vi.mock("../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

// Mock utilities
vi.mock("../../utils/blockchain/address", () => ({
  isAddressInList: vi.fn((address, list) =>
    list?.some((a: string) => a.toLowerCase() === address?.toLowerCase())
  ),
}));

vi.mock("../../utils/contract/simulation", () => ({
  simulateJoinGarden: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("../../utils/blockchain/simulation", () => ({
  simulateJoinGarden: vi.fn().mockResolvedValue({ success: true }),
}));
// A wallet join asks the wallet onto the chain first; these tests have no wallet.
vi.mock("../../modules/transactions/chain-guard", () => ({
  ensureMountedWalletChain: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../modules/transactions/local-fork-safety", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/transactions/local-fork-safety")>()),
  assertLocalArbitrumForkWallet: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../utils/blockchain/contracts", () => ({
  GardenAccountABI: [
    {
      name: "joinGarden",
      type: "function",
      stateMutability: "nonpayable",
      inputs: [],
      outputs: [],
    },
    {
      name: "openJoining",
      type: "function",
      stateMutability: "view",
      inputs: [],
      outputs: [{ type: "bool" }],
    },
  ],
}));

vi.mock("../../utils/errors/contract-errors", () => ({
  parseContractError: vi.fn((error: unknown) => ({
    raw: error instanceof Error ? error.message : String(error),
    name: "UnknownError",
    message: error instanceof Error ? error.message : String(error),
    isKnown: false,
    recoverable: true,
  })),
  isAlreadyGardenerError: vi.fn((error) => error?.message?.includes("AlreadyGardener")),
}));

// Spy on the funnel trackers. `isCancelledTxError` is deliberately left real so
// these tests exercise the actual cancellation classifier.
vi.mock("../../modules/app/analytics-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/app/analytics-events")>()),
  trackGardenJoinStarted: vi.fn(),
  trackGardenJoinSuccess: vi.fn(),
  trackGardenJoinFailed: vi.fn(),
  trackGardenJoinCancelled: vi.fn(),
  trackGardenJoinAlreadyMember: vi.fn(),
}));

vi.mock("../../modules/app/error-tracking", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/app/error-tracking")>()),
  trackContractError: vi.fn(),
}));

import { readContract } from "@wagmi/core";
import {
  checkGardenOpenJoining,
  isGardenMember,
  useJoinGarden,
  usePendingJoinsVersion,
} from "../../hooks/garden/useJoinGarden";
import {
  trackGardenJoinAlreadyMember,
  trackGardenJoinCancelled,
  trackGardenJoinFailed,
  trackGardenJoinStarted,
  trackGardenJoinSuccess,
} from "../../modules/app/analytics-events";
import { trackContractError } from "../../modules/app/error-tracking";
import { registerTelemetrySink } from "../../modules/app/telemetry-sink";
import { captureSendActs } from "../test-utils/send-acts";
import { gardensKeys } from "../../config/query-keys/garden";
import { useActiveGardenStore } from "../../stores/useActiveGardenStore";
import {
  createMockGarden,
  createMockSmartAccountClient,
  MOCK_ADDRESSES,
  MOCK_TX_HASH,
} from "../test-utils/mock-factories";
import { createTestQueryClient } from "../test-utils/query-client";
import { renderHookWithProviders } from "../test-utils/render-helpers";

describe("hooks/garden/useJoinGarden", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = createTestQueryClient();
    vi.clearAllMocks();
    mockFetchHatsModuleAddress.mockResolvedValue(undefined);

    // Default mocks
    mockUseUser.mockReturnValue({
      smartAccountAddress: MOCK_ADDRESSES.smartAccount,
      primaryAddress: MOCK_ADDRESSES.smartAccount,
      smartAccountClient: createMockSmartAccountClient(),
      eoa: null,
    });

    mockUseGardens.mockReturnValue({
      data: [],
      isLoading: false,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    queryClient.clear();
  });

  describe("checkGardenOpenJoining", () => {
    it("returns true when garden has openJoining enabled", async () => {
      vi.mocked(readContract).mockResolvedValue(true);

      const result = await checkGardenOpenJoining(MOCK_ADDRESSES.garden);

      expect(result).toBe(true);
      expect(readContract).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          address: MOCK_ADDRESSES.garden,
          functionName: "openJoining",
        })
      );
    });

    it("returns false when garden has openJoining disabled", async () => {
      vi.mocked(readContract).mockResolvedValue(false);

      const result = await checkGardenOpenJoining(MOCK_ADDRESSES.garden);

      expect(result).toBe(false);
    });

    it("returns true when garden uses Hats and openJoining is enabled", async () => {
      mockFetchHatsModuleAddress.mockResolvedValue(MOCK_ADDRESSES.garden);
      vi.mocked(readContract).mockResolvedValue(true);

      const result = await checkGardenOpenJoining(MOCK_ADDRESSES.garden);

      expect(result).toBe(true);
    });

    it("returns false on error", async () => {
      vi.mocked(readContract).mockRejectedValue(new Error("Network error"));

      const result = await checkGardenOpenJoining(MOCK_ADDRESSES.garden);

      expect(result).toBe(false);
    });
  });

  describe("joinGarden", () => {
    it("joins garden when Hats is enabled", async () => {
      mockFetchHatsModuleAddress.mockResolvedValue(MOCK_ADDRESSES.garden);
      const mockClient = createMockSmartAccountClient();
      mockClient.sendTransaction.mockResolvedValue(MOCK_TX_HASH);

      mockUseUser.mockReturnValue({
        smartAccountAddress: MOCK_ADDRESSES.smartAccount,
        primaryAddress: MOCK_ADDRESSES.smartAccount,
        smartAccountClient: mockClient,
        eoa: null,
      });

      const { result } = renderHookWithProviders(() => useJoinGarden(), { queryClient });

      await act(async () => {
        await expect(result.current.joinGarden(MOCK_ADDRESSES.garden)).resolves.toBe(MOCK_TX_HASH);
      });
    });

    it("records an optimistic rejoin without trusting the pre-departure roster", async () => {
      const account = MOCK_ADDRESSES.smartAccount;
      const garden = createMockGarden({ id: MOCK_ADDRESSES.garden, gardeners: [account] });
      recordGardenDeparture(11155111, garden.id, account, 40n);
      expect(withoutDepartedMembers([garden], 11155111)[0].gardeners).toEqual([]);
      const { result } = renderHookWithProviders(() => useJoinGarden(), { queryClient });
      await act(async () => {
        await result.current.joinGarden(garden.id);
      });
      expect(withoutDepartedMembers([garden], 11155111)[0].gardeners).toEqual([]);
      expect(pendingJoinGardenIds(account).has(garden.id.toLowerCase())).toBe(true);
    });

    it("joins garden successfully with smart account", async () => {
      const mockClient = createMockSmartAccountClient();
      mockClient.sendTransaction.mockResolvedValue(MOCK_TX_HASH);

      mockUseUser.mockReturnValue({
        smartAccountAddress: MOCK_ADDRESSES.smartAccount,
        primaryAddress: MOCK_ADDRESSES.smartAccount,
        smartAccountClient: mockClient,
        eoa: null,
      });

      const { result } = renderHookWithProviders(() => useJoinGarden(), { queryClient });

      let txHash: string | undefined;
      await act(async () => {
        txHash = await result.current.joinGarden(MOCK_ADDRESSES.garden);
      });

      expect(txHash).toBe(MOCK_TX_HASH);
      expect(mockClient.sendTransaction).toHaveBeenCalled();
    });

    // The join lands while the screen is open, so its limit starts after the subscriber mounted.
    it("lapses a join sent from this screen at its limit when the roster never lists it", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      localStorage.clear();
      const account = MOCK_ADDRESSES.smartAccount;
      const garden = MOCK_ADDRESSES.garden;

      const { result } = renderHookWithProviders(
        () => ({ join: useJoinGarden(), version: usePendingJoinsVersion() }),
        { queryClient }
      );
      await act(async () => {
        await result.current.join.joinGarden(garden);
      });
      const afterJoin = result.current.version;
      expect(afterJoin).toBe(1);
      expect(isGardenMember(account, [], [], garden)).toBe(true);

      act(() => vi.advanceTimersByTime(15 * 60_000 + 1));

      expect(result.current.version).toBe(afterJoin + 1);
      expect(isGardenMember(account, [], [], garden)).toBe(false);
    });

    it("handles already-member case gracefully", async () => {
      const mockClient = createMockSmartAccountClient();
      const alreadyGardenerError = new Error("AlreadyGardener");
      mockClient.sendTransaction.mockRejectedValue(alreadyGardenerError);

      mockUseUser.mockReturnValue({
        smartAccountAddress: MOCK_ADDRESSES.smartAccount,
        primaryAddress: MOCK_ADDRESSES.smartAccount,
        smartAccountClient: mockClient,
        eoa: null,
      });

      const { result } = renderHookWithProviders(() => useJoinGarden(), { queryClient });

      let txHash: string | undefined;
      const { endings } = await captureSendActs(async () => {
        await act(async () => {
          txHash = await result.current.joinGarden(MOCK_ADDRESSES.garden);
        });
      });

      // Should return "already-member" for AlreadyGardener errors
      expect(txHash).toBe("already-member");
      expect(result.current.error).toBeNull();
      // Its ending joins the press's send act on one attempt id.
      expect(trackGardenJoinAlreadyMember).toHaveBeenCalledExactlyOnceWith({
        gardenAddress: MOCK_ADDRESSES.garden,
        attemptId: expect.any(String),
      });
      const [{ attemptId }] = vi.mocked(trackGardenJoinAlreadyMember).mock.calls[0]!;
      expect(endings).toEqual([
        expect.objectContaining({ attempt_id: attemptId, act: "garden_join", outcome: "failed" }),
      ]);
    });

    describe("the active garden (DL-147)", () => {
      const scope = `11155111:${MOCK_ADDRESSES.smartAccount.toLowerCase()}`;
      const activeGarden = () => useActiveGardenStore.getState().gardenIdsByScope[scope];

      /** Renders the hook over a passkey session whose send lands or fails as told. */
      const renderJoin = (send: string | Error) => {
        const mockClient = createMockSmartAccountClient();
        if (send instanceof Error) mockClient.sendTransaction.mockRejectedValue(send);
        else mockClient.sendTransaction.mockResolvedValue(send);
        mockUseUser.mockReturnValue({
          smartAccountAddress: MOCK_ADDRESSES.smartAccount,
          primaryAddress: MOCK_ADDRESSES.smartAccount,
          smartAccountClient: mockClient,
          eoa: null,
        });
        return renderHookWithProviders(() => useJoinGarden(), { queryClient }).result;
      };

      beforeEach(() => {
        useActiveGardenStore.setState({ gardenIdsByScope: { [scope]: "0xPrevious" } });
      });

      it.each([
        ["a join that lands", MOCK_TX_HASH],
        ["a join the chain says already happened", new Error("AlreadyGardener")],
      ])("switches to the garden after %s, whatever was active before", async (_case, send) => {
        const result = renderJoin(send);
        await act(async () => {
          await result.current.joinGarden(MOCK_ADDRESSES.garden);
        });

        expect(activeGarden()).toBe(MOCK_ADDRESSES.garden);
      });

      it("keeps the active garden when the join fails", async () => {
        const result = renderJoin(new Error("Network error"));
        await act(async () => {
          await expect(result.current.joinGarden(MOCK_ADDRESSES.garden)).rejects.toThrow();
        });

        expect(activeGarden()).toBe("0xPrevious");
      });

      it("marks the entry it adds to the list as the join's own, not a read of the roster", async () => {
        const key = gardensKeys.byChain(11155111);
        const garden = { id: MOCK_ADDRESSES.garden, gardeners: [] };
        // No observer holds the list here, and the test client would collect it at once.
        queryClient.setQueryDefaults(key, { gcTime: Number.POSITIVE_INFINITY });
        queryClient.setQueryData(key, [garden]);

        const result = renderJoin(MOCK_TX_HASH);
        await act(async () => {
          await result.current.joinGarden(MOCK_ADDRESSES.garden);
        });

        expect(queryClient.getQueryData(key)).toEqual([
          {
            ...garden,
            gardeners: [MOCK_ADDRESSES.smartAccount],
            optimisticGardener: MOCK_ADDRESSES.smartAccount,
          },
        ]);
      });
    });

    it("throws error for other failures", async () => {
      const mockClient = createMockSmartAccountClient();
      mockClient.sendTransaction.mockRejectedValue(new Error("Network error"));

      mockUseUser.mockReturnValue({
        smartAccountAddress: MOCK_ADDRESSES.smartAccount,
        primaryAddress: MOCK_ADDRESSES.smartAccount,
        smartAccountClient: mockClient,
        eoa: null,
      });

      const { result } = renderHookWithProviders(() => useJoinGarden(), { queryClient });

      await act(async () => {
        try {
          await result.current.joinGarden(MOCK_ADDRESSES.garden);
        } catch (error) {
          expect((error as Error).message).toBe("Network error");
        }
      });

      expect(result.current.error).toBeDefined();
    });
  });

  describe("failure telemetry", () => {
    const renderWithRejection = (error: Error) => {
      const mockClient = createMockSmartAccountClient();
      mockClient.sendTransaction.mockRejectedValue(error);

      mockUseUser.mockReturnValue({
        smartAccountAddress: MOCK_ADDRESSES.smartAccount,
        primaryAddress: MOCK_ADDRESSES.smartAccount,
        smartAccountClient: mockClient,
        eoa: null,
      });

      return renderHookWithProviders(() => useJoinGarden(), { queryClient });
    };

    it("records a declined prompt as cancelled, not a conversion failure", async () => {
      const { result } = renderWithRejection(new Error("User rejected the request."));

      const { endings } = await captureSendActs(async () => {
        await act(async () => {
          await expect(result.current.joinGarden(MOCK_ADDRESSES.garden)).rejects.toThrow(
            "User rejected the request."
          );
        });
      });

      expect(trackGardenJoinCancelled).toHaveBeenCalledWith({
        gardenAddress: MOCK_ADDRESSES.garden,
        authMode: "passkey",
        attemptId: expect.any(String),
      });
      const [{ attemptId }] = vi.mocked(trackGardenJoinCancelled).mock.calls[0]!;
      expect(endings).toEqual([
        expect.objectContaining({
          attempt_id: attemptId,
          act: "garden_join",
          outcome: "cancelled",
        }),
      ]);
      // The funnel event drives `failures.conversion-kill`; an abort is not a kill.
      expect(trackGardenJoinFailed).not.toHaveBeenCalled();
      // Nor is a user changing their mind an exception worth dashboarding.
      expect(trackContractError).not.toHaveBeenCalled();
    });

    it("records a genuine failure as the parsed family, never the raw message", async () => {
      // Shape mirrors a viem wallet error, which embeds the signer address.
      // The address here is synthetic — never commit a real one.
      const signerAddress = "0x1234567890AbcdEF1234567890aBcdef12345678";
      const { result } = renderWithRejection(
        new Error(`An unknown RPC error occurred.\n\nRequest Arguments:\n  from: ${signerAddress}`)
      );

      const { endings } = await captureSendActs(async () => {
        await act(async () => {
          await expect(result.current.joinGarden(MOCK_ADDRESSES.garden)).rejects.toThrow(
            "An unknown RPC error occurred."
          );
        });
      });
      const [{ attemptId }] = vi.mocked(trackGardenJoinFailed).mock.calls[0]!;
      expect(endings).toEqual([
        expect.objectContaining({ attempt_id: attemptId, act: "garden_join", outcome: "failed" }),
      ]);

      expect(trackGardenJoinFailed).toHaveBeenCalledWith({
        gardenAddress: MOCK_ADDRESSES.garden,
        error: "UnknownError",
        parsedErrorFamily: "UnknownError",
        authMode: "passkey",
        attemptId: expect.any(String),
      });
      expect(trackGardenJoinCancelled).not.toHaveBeenCalled();
      expect(trackContractError).toHaveBeenCalled();

      // The signer address must never reach a PostHog property.
      const payload = JSON.stringify(vi.mocked(trackGardenJoinFailed).mock.calls[0]?.[0]);
      expect(payload).not.toContain(signerAddress);
    });

    it("records each join's start and ending, a join that may still land as confirming (PRD-1553)", async () => {
      const captured: Array<[string, Record<string, unknown>]> = [];
      const unregister = registerTelemetrySink({
        capture: (event, properties) => {
          if (event.startsWith("send_act_")) captured.push([event, properties]);
        },
      });
      try {
        const mockClient = createMockSmartAccountClient();
        const timedOut = new Error(`Timed out waiting for ${MOCK_ADDRESSES.smartAccount}`);
        timedOut.name = "WaitForUserOperationReceiptTimeoutError";
        mockClient.sendTransaction
          .mockResolvedValueOnce(MOCK_TX_HASH)
          .mockRejectedValueOnce(timedOut);
        mockUseUser.mockReturnValue({
          smartAccountAddress: MOCK_ADDRESSES.smartAccount,
          primaryAddress: MOCK_ADDRESSES.smartAccount,
          smartAccountClient: mockClient,
          eoa: null,
        });
        const { result } = renderHookWithProviders(() => useJoinGarden(), { queryClient });

        await act(async () => {
          await result.current.joinGarden(MOCK_ADDRESSES.garden);
          await expect(result.current.joinGarden(MOCK_ADDRESSES.garden)).rejects.toBe(timedOut);
        });

        expect(captured.map(([event, { act, outcome }]) => [event, act, outcome])).toEqual([
          ["send_act_started", "garden_join", undefined],
          ["send_act_ended", "garden_join", "confirmed"],
          ["send_act_started", "garden_join", undefined],
          ["send_act_ended", "garden_join", "confirming"],
        ]);
        expect(trackGardenJoinFailed).not.toHaveBeenCalled();

        // Each press is one attempt: the join's own events carry its send act's id (PRD-1561).
        const actAttempts = captured.map(([, { attempt_id }]) => attempt_id);
        expect(actAttempts[0]).toEqual(expect.any(String));
        expect(actAttempts[1]).toBe(actAttempts[0]);
        expect(actAttempts[3]).toBe(actAttempts[2]);
        expect(actAttempts[2]).not.toBe(actAttempts[0]);
        expect(
          vi.mocked(trackGardenJoinStarted).mock.calls.map(([properties]) => properties.attemptId)
        ).toEqual([actAttempts[0], actAttempts[2]]);
        expect(vi.mocked(trackGardenJoinSuccess).mock.calls[0]?.[0].attemptId).toBe(actAttempts[0]);

        // A wallet join returns at broadcast, before its receipt, so it may still land. An
        // embedded wallet joins the same way and records its own sign-in kind.
        for (const authMode of ["wallet", "embedded"] as const) {
          // The shapes useUser() returns: an embedded wallet has no eoa and no smart account,
          // only the primary address it derives (PRD-1570).
          mockUseUser.mockReturnValue({
            smartAccountAddress: null,
            smartAccountClient: null,
            eoa: authMode === "wallet" ? { address: MOCK_ADDRESSES.smartAccount } : null,
            primaryAddress: MOCK_ADDRESSES.smartAccount,
            authMode,
          });
          const wallet = renderHookWithProviders(() => useJoinGarden(), { queryClient });
          await act(async () => {
            await wallet.result.current.joinGarden(MOCK_ADDRESSES.garden);
          });
        }
        expect(
          captured.slice(4).map(([event, { auth_mode, outcome }]) => [event, auth_mode, outcome])
        ).toEqual([
          ["send_act_started", "wallet", undefined],
          ["send_act_ended", "wallet", "confirming"],
          ["send_act_started", "embedded", undefined],
          ["send_act_ended", "embedded", "confirming"],
        ]);
        // The join funnel names the same sign-in kind as the send act.
        for (const tracker of [trackGardenJoinStarted, trackGardenJoinSuccess])
          expect(
            vi
              .mocked(tracker)
              .mock.calls.slice(-2)
              .map(([properties]) => properties.authMode)
          ).toEqual(["wallet", "embedded"]);
        const sent = JSON.stringify(captured);
        expect(sent).not.toContain(MOCK_ADDRESSES.smartAccount);
        expect(sent).not.toContain(MOCK_ADDRESSES.garden);
      } finally {
        unregister();
      }
    });
  });

  describe("State management", () => {
    it("tracks joining state correctly", async () => {
      const mockClient = createMockSmartAccountClient();
      // Delay resolution to test isJoining state
      mockClient.sendTransaction.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve(MOCK_TX_HASH), 100))
      );

      mockUseUser.mockReturnValue({
        smartAccountAddress: MOCK_ADDRESSES.smartAccount,
        primaryAddress: MOCK_ADDRESSES.smartAccount,
        smartAccountClient: mockClient,
        eoa: null,
      });

      const { result } = renderHookWithProviders(() => useJoinGarden(), { queryClient });

      expect(result.current.isJoining).toBe(false);

      let joinPromise: Promise<string>;
      act(() => {
        joinPromise = result.current.joinGarden(MOCK_ADDRESSES.garden);
      });

      // Should be joining now
      await waitFor(() => {
        expect(result.current.isJoining).toBe(true);
      });

      await act(async () => {
        await joinPromise;
      });

      // Should be done
      expect(result.current.isJoining).toBe(false);
    });
  });
});
