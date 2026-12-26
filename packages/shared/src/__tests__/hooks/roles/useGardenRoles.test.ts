/**
 * useGardenRoles Hook Tests
 * @vitest-environment happy-dom
 */

import type { QueryClient } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  InternalRpcError,
  RpcRequestError,
} from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

// Mock external dependencies
const mockReadContract = vi.fn();

vi.mock("@wagmi/core", () => ({
  readContract: (config: unknown, args: unknown) => mockReadContract(config, args),
}));

vi.mock("../../../config/wallet-config", () => ({
  getWagmiConfig: () => ({}),
}));

import { useGardenRoles } from "../../../hooks/roles/useGardenRoles";
import { logger } from "../../../modules/app/logger";

const MOCK_GARDEN = "0x1111111111111111111111111111111111111111";
const MOCK_USER = "0x2222222222222222222222222222222222222222";

describe("useGardenRoles", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = createTestQueryClient();
    vi.clearAllMocks();
  });

  it("returns roles for a user", async () => {
    mockReadContract.mockImplementation(async (_config: unknown, args: unknown) => {
      const functionName = (args as { functionName?: string })?.functionName;
      if (functionName === "isOperator") return true;
      if (functionName === "isGardener") return false;
      if (functionName === "isEvaluator") return false;
      if (functionName === "isOwner") return false;
      if (functionName === "isFunder") return true;
      if (functionName === "isCommunity") return false;
      return false;
    });

    const { result } = renderHookWithQueryClient(() => useGardenRoles(MOCK_GARDEN, MOCK_USER), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.roles).toContain("steward");
    expect(result.current.roles).toContain("funder");
  });

  it("returns all roles when all checks succeed", async () => {
    mockReadContract.mockResolvedValue(true);

    const { result } = renderHookWithQueryClient(() => useGardenRoles(MOCK_GARDEN, MOCK_USER), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.roles.sort()).toEqual([
      "community",
      "evaluator",
      "funder",
      "gardener",
      "owner",
      "steward",
    ]);
  });

  it("returns empty roles when contract calls fail", async () => {
    mockReadContract.mockRejectedValue(new Error("Contract error"));

    const { result } = renderHookWithQueryClient(() => useGardenRoles(MOCK_GARDEN, MOCK_USER), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.roles).toEqual([]);
  });

  it("keeps the roles it read and reports an error when another check gets no answer", async () => {
    const warned = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mockReadContract.mockImplementation(async (_config: unknown, args: unknown) => {
      const { functionName } = args as { functionName: string };
      if (functionName === "isFunder") throw new Error(`RPC timeout, args: ${MOCK_USER}`);
      return functionName === "isOperator";
    });

    const { result } = renderHookWithQueryClient(() => useGardenRoles(MOCK_GARDEN, MOCK_USER), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });

    expect(result.current.roles).toEqual(["steward"]);
    // The account that was checked stays out of the log.
    expect(warned.mock.calls).toEqual([
      [
        "Some garden role checks got no answer",
        { source: "useGardenRoles", gardenAddress: MOCK_GARDEN, errorName: "Error" },
      ],
    ]);
    warned.mockRestore();
  });

  it("keeps the roles it read in place while a failed check is asked again", async () => {
    let answer = (_functionName: string): Promise<boolean> => Promise.reject(new Error("timeout"));
    mockReadContract.mockImplementation((_config: unknown, args: unknown) => {
      const { functionName } = args as { functionName: string };
      return functionName === "isFunder"
        ? answer(functionName)
        : Promise.resolve(functionName === "isOperator");
    });
    const first = renderHookWithQueryClient(() => useGardenRoles(MOCK_GARDEN, MOCK_USER), {
      queryClient,
    });
    await waitFor(() => {
      expect(first.result.current.error).toBeTruthy();
    });

    let settle: (value: boolean) => void = () => undefined;
    answer = () => new Promise((resolve) => (settle = resolve));
    const second = renderHookWithQueryClient(() => useGardenRoles(MOCK_GARDEN, MOCK_USER), {
      queryClient,
    });

    expect(second.result.current).toMatchObject({ roles: ["steward"], isLoading: false });
    expect(first.result.current.roles).toEqual(["steward"]);
    settle(true);
    await waitFor(() => {
      expect(second.result.current).toMatchObject({ roles: ["steward", "funder"], error: null });
    });
  });

  it("takes a contract without the check as not holding that role", async () => {
    mockReadContract.mockImplementation(async (_config: unknown, args: unknown) => {
      const { functionName } = args as { functionName: string };
      if (functionName === "isCommunity") {
        throw new ContractFunctionExecutionError(
          new ContractFunctionZeroDataError({ functionName }),
          { abi: [], functionName }
        );
      }
      return functionName === "isOperator";
    });

    const { result } = renderHookWithQueryClient(() => useGardenRoles(MOCK_GARDEN, MOCK_USER), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.roles).toEqual(["steward"]);
    });

    expect(result.current.error).toBeNull();
  });

  it.each([
    ["upstream timeout", true],
    ["execution reverted", false],
  ])('reads a provider\'s internal error "%s" as unanswered: %s', async (message, unanswered) => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const internal = new InternalRpcError(
      new RpcRequestError({
        body: {},
        url: "https://rpc.example",
        error: { code: -32603, message },
      })
    );
    mockReadContract.mockImplementation(async (_config: unknown, args: unknown) => {
      const { functionName } = args as { functionName: string };
      if (functionName === "isFunder") {
        throw new ContractFunctionExecutionError(
          new ContractFunctionRevertedError({ abi: [], functionName, message, cause: internal }),
          { abi: [], functionName }
        );
      }
      return functionName === "isOperator";
    });

    const { result } = renderHookWithQueryClient(() => useGardenRoles(MOCK_GARDEN, MOCK_USER), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.roles).toEqual(["steward"]);
    });
    expect(Boolean(result.current.error)).toBe(unanswered);
  });

  it("returns empty roles when disabled", () => {
    const { result } = renderHookWithQueryClient(() => useGardenRoles(undefined, undefined), {
      queryClient,
    });

    expect(result.current.roles).toEqual([]);
  });
});
