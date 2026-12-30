/**
 * garden-modules Tests
 *
 * A garden's GardensModule is found, absent, or unreadable. Callers show a garden without one as
 * having no pools or community, so a read that never got an answer must not look like absence.
 */

import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  InternalRpcError,
  RpcRequestError,
} from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../../../modules/app/logger";

const mockReadContract = vi.fn();
vi.mock("@wagmi/core", () => ({
  readContract: (_config: unknown, args: unknown) => mockReadContract(args),
}));

vi.mock("../../../config/wallet-config", () => ({
  getWagmiConfig: () => ({}),
}));

import { readGardensModule } from "../../../utils/blockchain/garden-modules";

const GARDEN = "0x1111111111111111111111111111111111111111";
const TOKEN = "0x2222222222222222222222222222222222222222";
const MODULE = "0x3333333333333333333333333333333333333333";
const ZERO = "0x0000000000000000000000000000000000000000";
const CHAIN_ID = 42161;

const error = vi.spyOn(logger, "error").mockImplementation(() => {});

/** Answers `token()` on the garden and `gardensModule()` on its token. */
function chainAnswers(answers: { token?: unknown; gardensModule?: unknown }) {
  mockReadContract.mockImplementation(async ({ functionName }: { functionName: string }) => {
    const answer = answers[functionName as keyof typeof answers];
    if (answer instanceof Error) throw answer;
    return answer;
  });
}

/** What the chain answers for a read the contract does not have. */
function unanswered(functionName: string) {
  return new ContractFunctionExecutionError(new ContractFunctionZeroDataError({ functionName }), {
    abi: [],
    functionName,
  });
}

/** A revert as viem reports it, around the node's own answer with this JSON-RPC code. */
function reverted(functionName: string, code: number) {
  const answer = new RpcRequestError({
    body: {},
    error: { code, message: code === 3 ? "execution reverted" : "internal error" },
    url: "https://rpc.test",
  });
  const cause = code === InternalRpcError.code ? new InternalRpcError(answer) : answer;
  return new ContractFunctionExecutionError(
    new ContractFunctionRevertedError({ abi: [], functionName, message: answer.details, cause }),
    { abi: [], functionName }
  );
}

describe("readGardensModule", () => {
  beforeEach(() => {
    mockReadContract.mockReset();
    error.mockClear();
  });

  it("finds the module the garden's token names", async () => {
    chainAnswers({ token: [BigInt(CHAIN_ID), TOKEN, 7n], gardensModule: MODULE });

    await expect(readGardensModule(GARDEN, CHAIN_ID)).resolves.toEqual({
      status: "found",
      address: MODULE,
    });
    expect(mockReadContract).toHaveBeenLastCalledWith(
      expect.objectContaining({ address: TOKEN, functionName: "gardensModule", chainId: CHAIN_ID })
    );
  });

  it.each([
    ["a token with no module set", { token: [1n, TOKEN, 7n], gardensModule: ZERO }],
    ["an account with no token", { token: [1n, ZERO, 0n] }],
    [
      "a token from before the module",
      { token: [1n, TOKEN, 7n], gardensModule: unanswered("gardensModule") },
    ],
    [
      "a token whose module read reverts",
      { token: [1n, TOKEN, 7n], gardensModule: reverted("gardensModule", 3) },
    ],
  ])("reads %s as having none", async (_case, answers) => {
    chainAnswers(answers);

    await expect(readGardensModule(GARDEN, CHAIN_ID)).resolves.toEqual({ status: "none" });
    expect(error).not.toHaveBeenCalled();
  });

  it("reads a failed request as unreadable, never as none, and logs it", async () => {
    const offline = new Error("HTTP request failed");
    chainAnswers({ token: [1n, TOKEN, 7n], gardensModule: offline });

    await expect(readGardensModule(GARDEN, CHAIN_ID)).resolves.toEqual({
      status: "unreadable",
      error: offline,
    });
    expect(error).toHaveBeenCalledWith(
      "Failed to fetch GardensModule address",
      expect.objectContaining({ error: offline, gardenAddress: GARDEN })
    );
  });

  it("reads an RPC's internal error as unreadable, though viem reports it as a revert", async () => {
    const overloaded = reverted("gardensModule", InternalRpcError.code);
    expect(overloaded.cause).toBeInstanceOf(ContractFunctionRevertedError);
    chainAnswers({ token: [1n, TOKEN, 7n], gardensModule: overloaded });

    await expect(readGardensModule(GARDEN, CHAIN_ID)).resolves.toEqual({
      status: "unreadable",
      error: overloaded,
    });
  });

  it("reads an answer it cannot make sense of as unreadable", async () => {
    chainAnswers({ token: "0x" });

    await expect(readGardensModule(GARDEN, CHAIN_ID)).resolves.toMatchObject({
      status: "unreadable",
    });
  });
});
