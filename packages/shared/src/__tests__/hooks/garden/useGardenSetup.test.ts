/**
 * useGardenSetup Hook Tests
 * @vitest-environment happy-dom
 *
 * The parts a mint starts on other chains: a steward Safe on Gnosis and a settlement account on Celo.
 */

import { act, waitFor } from "@testing-library/react";
import {
  type Abi,
  ContractFunctionExecutionError,
  ContractFunctionZeroDataError,
  encodeFunctionData,
} from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../../../modules/app/logger";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const ZERO = "0x0000000000000000000000000000000000000000";
const GARDEN = "0x1111111111111111111111111111111111111111";
const TOKEN = "0x2222222222222222222222222222222222222222";
const HATS = "0x3333333333333333333333333333333333333333";
const SETTLEMENT = "0x4444444444444444444444444444444444444444";
const BOOTSTRAP = "0x5555555555555555555555555555555555555555";
const SOMEONE = "0x6666666666666666666666666666666666666666";
const JARS = "0x7777777777777777777777777777777777777777";
const POOLING = "0x8888888888888888888888888888888888888888";

const mockReadContract = vi.fn();
const mockSend = Object.assign(
  vi.fn(async () => "0xabc"),
  { authMode: "wallet" }
);

// The real ABIs, so a read the hook names in an ABI that lacks it fails here as it does in the app.
vi.mock("../../../utils/blockchain/contracts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../utils/blockchain/contracts")>()),
  createClients: vi.fn(() => ({ publicClient: { readContract: mockReadContract } })),
  getNetworkContracts: vi.fn(() => ({
    gardenToken: TOKEN,
    hatsModule: HATS,
    settlementModule: SETTLEMENT,
    greenGoodsENS: SOMEONE,
    gardensModule: SOMEONE,
    cookieJarModule: JARS,
    commitmentPoolingModule: POOLING,
    octantModule: SOMEONE,
  })),
}));
vi.mock("../../../hooks/blockchain/useChainConfig", () => ({ useCurrentChain: () => 42161 }));
vi.mock("../../../hooks/blockchain/useContractTxSender", () => ({
  useContractTxSender: () => mockSend,
}));
vi.mock("../../../hooks/app/useToastAction", () => ({
  useToastAction: () => ({ executeWithToast: (run: () => Promise<unknown>) => run() }),
}));
vi.mock("../../../modules/app/sendActAnalytics", () => ({
  recordSendAct: (_context: unknown, run: () => Promise<unknown>) => run(),
}));
vi.mock("react-intl", () => ({ useIntl: () => ({ formatMessage: () => "" }) }));

import { useGardenSetup } from "../../../hooks/garden/useGardenSetup";

const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

/** What the chain answers for a read the contract does not have. */
function unsupported(functionName: string) {
  return new ContractFunctionExecutionError(new ContractFunctionZeroDataError({ functionName }), {
    abi: [],
    functionName,
  });
}

/** A fully set up garden minted as token 18, on a token whose upgradeable accounts start at 18. */
function chainAnswers(overrides: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    slug: "harbour-seeds",
    ownerToSlug: "harbour-seeds",
    getGardenCommunity: SOMEONE,
    getGardenSignalPools: [SOMEONE],
    getGardenJars: [SOMEONE],
    getSupportedAssets: [SOMEONE],
    // The contract answers `(uint256 poolId, Pool pool)`, which viem decodes as a pair.
    getPoolByGarden: [3n, { garden: GARDEN, state: 3 }],
    gardenNameReserve: 0n,
    getRegistrationFee: 1n,
    token: [42161n, TOKEN, 18n],
    firstUpgradeableTokenId: 18n,
    stewardSafeBootstrap: BOOTSTRAP,
    settlementAccountBootstrap: ZERO,
    stewardObserver: SOMEONE,
    ...overrides,
  };
  mockReadContract.mockImplementation(
    async ({ abi, functionName, args }: { abi: Abi; functionName: string; args: unknown[] }) => {
      // viem encodes the call before it reaches the chain, and throws for a function not in the ABI.
      encodeFunctionData({ abi, functionName, args });
      if (!(functionName in answers)) throw unsupported(functionName);
      const answer = answers[functionName];
      if (answer instanceof Error) throw answer;
      return answer;
    }
  );
}

async function renderSetup(isOwner = false) {
  const { result } = renderHookWithQueryClient(() => useGardenSetup(GARDEN, true, isOwner));
  await waitFor(() => expect(result.current.steps.length).toBeGreaterThan(0));
  return result;
}

async function readSteps(isOwner = false) {
  return (await renderSetup(isOwner)).current;
}

describe("useGardenSetup", () => {
  beforeEach(() => {
    mockReadContract.mockReset();
    mockSend.mockClear();
    warn.mockClear();
  });

  it("reads a garden with a pool as having its commitment pool, and lets a steward create a missing one", async () => {
    chainAnswers();
    const pooled = await readSteps();
    expect(pooled.steps.find((step) => step.id === "commitmentPool")).toMatchObject({
      status: "done",
    });

    chainAnswers({ getPoolByGarden: [0n, { garden: ZERO, state: 0 }] });
    const unpooled = await readSteps();
    expect(unpooled.steps.find((step) => step.id === "commitmentPool")).toMatchObject({
      status: "missing",
      fix: "self",
    });
  });

  it("lets the Owner create missing jars, names the Owner to a steward, and leaves jars off an older garden", async () => {
    chainAnswers({ getGardenJars: [] });
    const owner = await readSteps(true);
    expect(owner.steps.find((step) => step.id === "jars")).toMatchObject({
      status: "missing",
      fix: "self",
    });
    const steward = await readSteps(false);
    expect(steward.steps.find((step) => step.id === "jars")).toMatchObject({
      status: "missing",
      fix: "owner",
    });

    // The jar module makes none for an account from before upgradeable accounts, and without the
    // token's answer the card cannot tell, so it offers nothing.
    chainAnswers({ getGardenJars: [], token: [42161n, TOKEN, 5n] });
    const older = await readSteps(true);
    expect(older.steps.map((step) => step.id)).not.toContain("jars");
    chainAnswers({ getGardenJars: [], firstUpgradeableTokenId: new Error("rate limited") });
    const unread = await readSteps(true);
    expect(unread.steps.find((step) => step.id === "jars")).toMatchObject({ status: "unknown" });

    // With no jar asset configured, creating jars would make none.
    chainAnswers({ getGardenJars: [], getSupportedAssets: [] });
    const noAssets = await readSteps(true);
    expect(noAssets.steps.map((step) => step.id)).not.toContain("jars");
  });

  it("creates the jars through the jar module and the pool as a garden pool", async () => {
    chainAnswers({ getGardenJars: [], getPoolByGarden: [0n, { garden: ZERO, state: 0 }] });
    const result = await renderSetup(true);

    await act(() => result.current.finish("jars"));
    await act(() => result.current.finish("commitmentPool"));

    expect(mockSend).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ address: JARS, functionName: "createGardenJars", args: [GARDEN] })
    );
    // `PoolType.Garden` is 0; a protocol pool is registered by the module owner, not from here.
    expect(mockSend).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ address: POOLING, functionName: "registerPool", args: [GARDEN, 0] })
    );
  });

  it("lets anyone register a missing name once the name fund covers its fee, and waits until then", async () => {
    chainAnswers({ ownerToSlug: "", gardenNameReserve: 1n, getRegistrationFee: 1n });
    const funded = await readSteps();
    expect(funded.steps.find((step) => step.id === "name")).toMatchObject({
      status: "missing",
      fix: "self",
    });

    chainAnswers({ ownerToSlug: "", gardenNameReserve: 0n, getRegistrationFee: 1n });
    const unfunded = await readSteps();
    expect(unfunded.steps.find((step) => step.id === "name")).toMatchObject({
      status: "missing",
      fix: "waiting",
    });
  });

  it("waits for a Green Goods update, not the team, while no mint opens a settlement account", async () => {
    chainAnswers();

    const setup = await readSteps();

    expect(setup.steps.find((step) => step.id === "stewardSafe")).toMatchObject({
      status: "done",
    });
    expect(setup.steps.find((step) => step.id === "settlement")).toMatchObject({
      status: "pending",
      pendingOn: "update",
    });
    expect(setup.needsAttention).toBe(false);
    expect(setup.hasPending).toBe(true);
  });

  it("leaves both parts off a garden minted before them, and off a token without them", async () => {
    chainAnswers({ token: [42161n, TOKEN, 5n] });
    const older = await readSteps();
    expect(older.steps.map((step) => step.id)).not.toContain("stewardSafe");
    expect(older.steps.map((step) => step.id)).not.toContain("settlement");
    expect(older.hasPending).toBe(false);

    chainAnswers({ firstUpgradeableTokenId: unsupported("firstUpgradeableTokenId") });
    const beforeRelease = await readSteps();
    expect(beforeRelease.steps.map((step) => step.id)).not.toContain("stewardSafe");
    expect(beforeRelease.steps.map((step) => step.id)).not.toContain("settlement");
    // A token without a read is expected, not a failure.
    expect(warn).not.toHaveBeenCalled();
  });

  it("leaves the steward Safe off, and keeps settlement, when the token's mints make no Safe", async () => {
    chainAnswers({ stewardSafeBootstrap: ZERO });

    const setup = await readSteps();

    expect(setup.steps.map((step) => step.id)).not.toContain("stewardSafe");
    expect(setup.steps.map((step) => step.id)).toContain("settlement");
  });

  it("leaves a part it could not reach unknown, keeps the rest, and warns", async () => {
    chainAnswers({
      getGardenJars: new Error("rate limited"),
      stewardSafeBootstrap: new Error("rate limited"),
    });

    const setup = await readSteps();

    expect(setup.steps.find((step) => step.id === "jars")).toMatchObject({ status: "unknown" });
    expect(setup.steps.find((step) => step.id === "stewardSafe")).toMatchObject({
      status: "unknown",
    });
    expect(setup.steps.find((step) => step.id === "community")).toMatchObject({ status: "done" });
    expect(warn).toHaveBeenCalledWith(
      "Garden setup read failed",
      expect.objectContaining({ functionName: "getGardenJars" })
    );
  });

  it("names the team once minting opens settlement accounts and this garden has none", async () => {
    chainAnswers({
      stewardObserver: ZERO,
      settlementAccountBootstrap: BOOTSTRAP,
      settlementAccountOf: { account: ZERO, active: false },
    });

    const setup = await readSteps();

    expect(setup.steps.find((step) => step.id === "stewardSafe")).toMatchObject({
      status: "missing",
      fix: "team",
    });
    expect(setup.steps.find((step) => step.id === "settlement")).toMatchObject({
      status: "missing",
      fix: "team",
    });
    expect(setup.needsAttention).toBe(true);
  });

  it("shows a settlement account on its way until it is active, then ready", async () => {
    chainAnswers({
      settlementAccountBootstrap: BOOTSTRAP,
      settlementAccountOf: { account: SOMEONE, active: false },
    });
    const delivering = await readSteps();
    expect(delivering.steps.find((step) => step.id === "settlement")).toMatchObject({
      status: "pending",
      pendingOn: "delivery",
    });
    expect(delivering.needsAttention).toBe(false);

    chainAnswers({
      settlementAccountBootstrap: BOOTSTRAP,
      settlementAccountOf: { account: SOMEONE, active: true },
    });
    const ready = await readSteps();
    expect(ready.steps.find((step) => step.id === "settlement")).toMatchObject({
      status: "done",
    });
    expect(ready.hasPending).toBe(false);
  });
});
