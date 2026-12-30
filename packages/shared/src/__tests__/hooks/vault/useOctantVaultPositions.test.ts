/**
 * useOctantVaultPositions Hook Tests
 * @vitest-environment happy-dom
 */

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OctantVaultCampaignManifest } from "../../../modules/vault-crowdfunding";
import type { Address } from "../../../types/domain";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";
import { logger } from "../../../modules/app/logger";

const mockReadContract = vi.fn();

vi.mock("../../../config/pimlico", () => ({
  createPublicClientForChain: () => ({ readContract: (args: unknown) => mockReadContract(args) }),
}));

const OWNER = "0x1111111111111111111111111111111111111111" as Address;
const VAULT_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address;
const VAULT_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as Address;
const ASSET = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" as Address;

function campaign(slug: string, vaultAddress: Address): OctantVaultCampaignManifest {
  return {
    slug,
    displayName: `Campaign ${slug}`,
    communityName: `Community ${slug}`,
    fixtureRole: "standard_campaign",
    routePath: "/vaults",
    targetProtocol: "octant-v2-ethereum",
    vault: {
      chainId: 1,
      vaultAddress,
      asset: { address: ASSET, symbol: "WETH", decimals: 18 },
    },
  } as OctantVaultCampaignManifest;
}

const CAMPAIGNS = [campaign("greenpill-nyc", VAULT_A), campaign("evmavericks", VAULT_B)];

const { useOctantVaultPositions } = await import("../../../hooks/vault/useOctantVaultPositions");

/** Resolve reads by functionName + vault address so allSettled interleaving is irrelevant. */
function mockReads(
  byVault: Record<
    string,
    { shares: bigint; value: bigint; redeemableShares: bigint; redeemAssets: bigint }
  >
) {
  mockReadContract.mockImplementation(
    (call: { address: string; functionName: string; args?: readonly unknown[] }) => {
      const entry = byVault[call.address.toLowerCase()];
      if (!entry) return Promise.resolve(0n);
      if (call.functionName === "balanceOf") return Promise.resolve(entry.shares);
      if (call.functionName === "convertToAssets") {
        return Promise.resolve(
          call.args?.[0] === entry.redeemableShares ? entry.redeemAssets : entry.value
        );
      }
      if (call.functionName === "maxRedeem") return Promise.resolve(entry.redeemableShares);
      return Promise.resolve(0n);
    }
  );
}

describe("hooks/vault/useOctantVaultPositions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns only active positions (shares > 0) with value and redeemable shares", async () => {
    mockReads({
      [VAULT_A.toLowerCase()]: {
        shares: 500n,
        value: 600n,
        redeemableShares: 400n,
        redeemAssets: 480n,
      },
      [VAULT_B.toLowerCase()]: { shares: 0n, value: 0n, redeemableShares: 0n, redeemAssets: 0n },
    });

    const { result } = renderHookWithQueryClient(() =>
      useOctantVaultPositions(OWNER, { campaigns: CAMPAIGNS })
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.positions).toHaveLength(1);
    expect(result.current.hasPositions).toBe(true);
    const position = result.current.positions[0];
    expect(position.campaignSlug).toBe("greenpill-nyc");
    expect(position.vaultAddress).toBe(VAULT_A);
    expect(position.shares).toBe(500n);
    expect(position.shareDecimals).toBe(18);
    expect(position.positionValue).toBe(600n);
    expect(position.redeemableShares).toBe(400n);
    expect(position.estimatedRedeemAssets).toBe(480n);
    expect(position.assetSymbol).toBe("WETH");
    expect(position.chainId).toBe(1);
    expect(result.current.isPartial).toBe(false);

    // Multistrategy vaults are read at the 1% default maxLoss so displayed
    // shares match what the redeem paths will accept.
    expect(mockReadContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: "maxRedeem", args: [OWNER, 100n, []] })
    );
    expect(mockReadContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: "convertToAssets", args: [400n] })
    );
  });

  it("falls back to TokenizedStrategy maxRedeem(owner, maxLoss) when the multistrategy overload is unavailable", async () => {
    mockReadContract.mockImplementation(
      (call: { address: string; functionName: string; args?: readonly unknown[] }) => {
        if (call.address.toLowerCase() === VAULT_B.toLowerCase()) return Promise.resolve(0n);
        if (call.functionName === "balanceOf") return Promise.resolve(500n);
        if (call.functionName === "convertToAssets") return Promise.resolve(600n);
        if (call.functionName === "maxRedeem" && call.args?.length === 3) {
          return Promise.reject(new Error("selector unavailable"));
        }
        if (call.functionName === "maxRedeem" && call.args?.length === 2) {
          return Promise.resolve(500n);
        }
        return Promise.resolve(0n);
      }
    );

    const { result } = renderHookWithQueryClient(() =>
      useOctantVaultPositions(OWNER, { campaigns: CAMPAIGNS })
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.positions).toHaveLength(1);
    expect(result.current.positions[0]).toMatchObject({
      shares: 500n,
      redeemableShares: 500n,
      estimatedRedeemAssets: 600n,
    });
    expect(mockReadContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: "maxRedeem", args: [OWNER, 100n, []] })
    );
    expect(mockReadContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: "maxRedeem", args: [OWNER, 100n] })
    );
  });

  it("preserves redeemable shares when the estimated proceeds preview fails", async () => {
    mockReadContract.mockImplementation(
      (call: { address: string; functionName: string; args?: readonly unknown[] }) => {
        if (call.address.toLowerCase() === VAULT_B.toLowerCase()) return Promise.resolve(0n);
        if (call.functionName === "balanceOf") return Promise.resolve(500n);
        if (call.functionName === "maxRedeem") return Promise.resolve(400n);
        if (call.functionName === "convertToAssets") {
          if (call.args?.[0] === 400n) return Promise.reject(new Error("preview unavailable"));
          return Promise.resolve(600n);
        }
        return Promise.resolve(0n);
      }
    );

    const { result } = renderHookWithQueryClient(() =>
      useOctantVaultPositions(OWNER, { campaigns: CAMPAIGNS })
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.positions).toHaveLength(1);
    expect(result.current.positions[0]).toMatchObject({
      shares: 500n,
      positionValue: 600n,
      redeemableShares: 400n,
      estimatedRedeemAssets: null,
    });
  });

  // A value or amount the vault did not give is unread (null), never 0, and the row stays.
  it.each([
    {
      failing: "convertToAssets" as const,
      expected: { positionValue: null, redeemableShares: 400n, estimatedRedeemAssets: null },
    },
    {
      failing: "maxRedeem" as const,
      expected: { positionValue: 600n, redeemableShares: null, estimatedRedeemAssets: null },
    },
  ])("keeps the row with an unread value when $failing fails", async ({ failing, expected }) => {
    const loggerError = vi.spyOn(logger, "error").mockImplementation(() => {});
    mockReadContract.mockImplementation(
      (call: { address: string; functionName: string; args?: readonly unknown[] }) => {
        if (call.address.toLowerCase() === VAULT_B.toLowerCase()) return Promise.resolve(0n);
        if (call.functionName === failing) return Promise.reject(new Error(`${failing} rpc error`));
        if (call.functionName === "balanceOf") return Promise.resolve(500n);
        if (call.functionName === "maxRedeem") return Promise.resolve(400n);
        if (call.functionName === "convertToAssets") return Promise.resolve(600n);
        return Promise.resolve(0n);
      }
    );

    const { result } = renderHookWithQueryClient(() =>
      useOctantVaultPositions(OWNER, { campaigns: CAMPAIGNS })
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.positions).toHaveLength(1);
    expect(result.current.positions[0]).toMatchObject({ shares: 500n, ...expected });
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining(`${failing} read failed`),
      expect.objectContaining({ vaultAddress: VAULT_A })
    );
    loggerError.mockRestore();
  });

  it("keeps a real 0 from the vault as 0, not unread", async () => {
    mockReads({
      [VAULT_A.toLowerCase()]: { shares: 500n, value: 0n, redeemableShares: 0n, redeemAssets: 0n },
    });

    const { result } = renderHookWithQueryClient(() =>
      useOctantVaultPositions(OWNER, { campaigns: CAMPAIGNS })
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.positions[0]).toMatchObject({
      positionValue: 0n,
      redeemableShares: 0n,
      estimatedRedeemAssets: 0n,
    });
  });

  it("is disabled and reads nothing without an owner", async () => {
    mockReads({});
    const { result } = renderHookWithQueryClient(() =>
      useOctantVaultPositions(undefined, { campaigns: CAMPAIGNS })
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.positions).toEqual([]);
    expect(result.current.hasPositions).toBe(false);
    expect(mockReadContract).not.toHaveBeenCalled();
  });

  it("surfaces an error when every vault read fails", async () => {
    mockReadContract.mockRejectedValue(new Error("rpc down"));

    const { result } = renderHookWithQueryClient(() =>
      useOctantVaultPositions(OWNER, { campaigns: CAMPAIGNS })
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.hasPositions).toBe(false);
  });

  // One vault's read fails while the other answers: the list says it is partial, so the surface
  // never claims there are no positions when the unread vault may hold the deposit.
  const partialCases = [
    { otherShares: 500n, expectedVaults: [VAULT_A] },
    { otherShares: 0n, expectedVaults: [] as Address[] },
  ];
  for (const { otherShares, expectedVaults } of partialCases) {
    it(`flags a partial list when one vault fails and the other holds ${otherShares}`, async () => {
      const loggerError = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockReadContract.mockImplementation((call: { address: string; functionName: string }) => {
        if (call.address.toLowerCase() === VAULT_B.toLowerCase()) {
          return Promise.reject(new Error("vault B rpc error"));
        }
        if (call.functionName === "balanceOf") return Promise.resolve(otherShares);
        if (call.functionName === "convertToAssets") return Promise.resolve(600n);
        if (call.functionName === "maxRedeem") return Promise.resolve(550n);
        return Promise.resolve(0n);
      });

      const { result } = renderHookWithQueryClient(() =>
        useOctantVaultPositions(OWNER, { campaigns: CAMPAIGNS })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.isError).toBe(false);
      expect(result.current.isPartial).toBe(true);
      const vaults = result.current.positions.map((position) => position.vaultAddress);
      expect(vaults).toEqual(expectedVaults);
      expect(loggerError).toHaveBeenCalledWith(
        expect.stringContaining("position read failed"),
        expect.objectContaining({ vaultAddress: VAULT_B })
      );
      loggerError.mockRestore();
    });
  }
});
