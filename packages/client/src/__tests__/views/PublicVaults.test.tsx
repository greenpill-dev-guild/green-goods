/**
 * Public vault crowdfunding route tests.
 *
 * @vitest-environment happy-dom
 */

import { VaultDepositStageError } from "@green-goods/shared/hooks/vault/vault-helpers";
import type { OctantVaultCampaignManifest } from "@green-goods/shared/modules/vault-crowdfunding/manifest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, Fragment, useEffect } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignCard } from "../../views/Public/VaultsCampaignCard";
import VaultsWalletSurface, { VaultsPageContent } from "../../views/Public/VaultsWalletSurface";

const sharedHookMocks = vi.hoisted(() => ({
  depositPlanAtomic: false,
  depositPlanPaused: false,
  depositPlanSignatures: undefined as number | null | undefined,
  depositPlanOnLanded: undefined as (() => void) | undefined,
  loginWithWallet: vi.fn(),
  octantVaultWalletEndowMutate: vi.fn(),
  octantVaultWalletEndowReset: vi.fn(),
  octantVaultWalletEndowError: null as unknown,
  octantVaultWalletEndowOptions: null as {
    onLifecycleStep?: (step: string) => void;
  } | null,
  wrapEthToWethMutate: vi.fn(),
  wrapEthToWethReset: vi.fn(),
  wrapEthToWethError: null as unknown,
  wrapEthToWethIsPending: false,
  walletBalancesRefetch: vi.fn(async () => undefined),
  walletBalances: {
    nativeBalance: null as bigint | null,
    assetBalance: null as bigint | null,
    gasPrice: null as bigint | null,
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(async () => undefined),
  },
  walletRuntimeProviderRender: vi.fn(),
  primaryAddress: undefined as string | undefined,
  authMode: null as "wallet" | "passkey" | "embedded" | null,
  ensName: null as string | null,
  localArbitrumForkMode: false,
  ethUsdHasFeed: true,
  ethUsdPriceAnswer: 300000000000n,
  octantVaultStats: {
    totalAssets: 0n,
    usdCents: null as bigint | null,
    isLoading: false,
    isError: false,
  },
  harvestableYield: {
    status: "unavailable" as "unavailable" | "zero" | "positive",
    strategyAddress: null as `0x${string}` | null,
    strategyAssets: 0n,
    vaultDebt: 0n,
    harvestableAssets: 0n,
    isLoading: false,
    isError: false,
    unavailableReason: "missing_strategy" as "missing_vault" | "missing_strategy" | "read_error",
  },
  harvestableYieldOptions: [] as unknown[],
  strategyApy: {
    status: "unavailable" as "unavailable" | "zero" | "positive",
    apy: null as number | null,
    apr: null as number | null,
    sourceAddress: null as `0x${string}` | null,
    sourceKind: "yearn-v3" as "yearn-v3" | "aave-v3" | "lido" | "unknown",
    isLoading: false,
    isError: false,
  },
}));

vi.mock("@green-goods/shared/hooks/auth/useAuth", () => ({
  useAuth: () => ({
    loginWithWallet: sharedHookMocks.loginWithWallet,
  }),
}));

vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({
  useUser: () => ({
    primaryAddress: sharedHookMocks.primaryAddress,
    authMode: sharedHookMocks.authMode,
  }),
}));

vi.mock("@green-goods/shared/hooks/auth/useWalletModalOpen", () => ({
  useWalletConnectDismissGuard: () => ({
    markConnecting: () => {},
    shouldBlockDismiss: () => false,
  }),
}));

vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useEnsName: () => ({
      data: sharedHookMocks.ensName,
      isLoading: false,
      isError: false,
    }),
  };
});

vi.mock("@green-goods/shared/config/local-fork", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    isLocalArbitrumForkMode: () => sharedHookMocks.localArbitrumForkMode,
    LOCAL_ARBITRUM_FORK_CHAIN_ID: 42161,
  };
});

vi.mock("@green-goods/shared/hooks/vault/useVaultDeposit", () => ({
  useDepositPlan: (input: { onLanded?: () => void }) => {
    sharedHookMocks.depositPlanOnLanded = input.onLanded;
    return {
      atomic: sharedHookMocks.depositPlanAtomic,
      isPaused: sharedHookMocks.depositPlanPaused,
      signatures: sharedHookMocks.depositPlanSignatures,
      holdFeedback: null,
    };
  },
}));

vi.mock("@green-goods/shared/hooks/vault/useOctantVaultWalletEndow", () => ({
  useOctantVaultWalletEndow: (options?: { onLifecycleStep?: (step: string) => void }) => {
    sharedHookMocks.octantVaultWalletEndowOptions = options ?? null;
    return {
      mutate: sharedHookMocks.octantVaultWalletEndowMutate,
      reset: sharedHookMocks.octantVaultWalletEndowReset,
      error: sharedHookMocks.octantVaultWalletEndowError,
      isPending: false,
    };
  },
}));

vi.mock("@green-goods/shared/hooks/vault/useWrapEthToWeth", () => ({
  useWrapEthToWeth: () => ({
    mutate: sharedHookMocks.wrapEthToWethMutate,
    reset: sharedHookMocks.wrapEthToWethReset,
    error: sharedHookMocks.wrapEthToWethError,
    isPending: sharedHookMocks.wrapEthToWethIsPending,
  }),
}));

vi.mock("@green-goods/shared/hooks/vault/useOctantVaultWalletBalances", () => ({
  useOctantVaultWalletBalances: () => sharedHookMocks.walletBalances,
}));

vi.mock("@green-goods/shared/hooks/blockchain/useEthUsdPrice", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useEthUsdPrice: () => ({
      hasFeed: sharedHookMocks.ethUsdHasFeed,
      priceAnswer: sharedHookMocks.ethUsdPriceAnswer,
      isLoading: false,
      isError: false,
      isStale: false,
      updatedAt: 1770000000n,
    }),
  };
});

vi.mock("@green-goods/shared/hooks/vault/useOctantVaultStats", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOctantVaultStats: () => sharedHookMocks.octantVaultStats,
  };
});

vi.mock(
  "@green-goods/shared/hooks/vault/useOctantVaultHarvestableYield",
  async (importOriginal) => {
    return {
      ...(await importOriginal()),
      useOctantVaultHarvestableYield: (options: unknown) => {
        sharedHookMocks.harvestableYieldOptions.push(options);
        return sharedHookMocks.harvestableYield;
      },
    };
  }
);

vi.mock("@green-goods/shared/hooks/vault/useOctantVaultStrategyApy", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOctantVaultStrategyApy: () => sharedHookMocks.strategyApy,
  };
});

vi.mock("@green-goods/shared/hooks/vault/useOctantVaultPositions", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOctantVaultPositions: () => ({
      positions: [],
      hasPositions: false,
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: vi.fn(async () => undefined),
    }),
  };
});

vi.mock("@green-goods/shared/hooks/vault/useOctantVaultWithdraw", () => ({
  useOctantVaultRedeem: () => ({
    mutateAsync: vi.fn(async () => "0xhash"),
    mutate: vi.fn(),
    reset: vi.fn(),
    isPending: false,
    error: null,
  }),
}));

vi.mock("@/components/Public/PublicWalletRuntimeProviders", async () => {
  const { createElement } = await import("react");

  return {
    default: ({ children }: { children: React.ReactNode }) => {
      sharedHookMocks.walletRuntimeProviderRender();
      return createElement("div", { "data-testid": "wallet-runtime-provider", children });
    },
  };
});

const VALID_RECEIVER_ADDRESS = "0x3333333333333333333333333333333333333333";

function makeCompleteCampaign(): OctantVaultCampaignManifest {
  return {
    slug: "synthetic-complete",
    displayName: "Synthetic complete campaign",
    communityName: "Synthetic Community",
    fixtureRole: "standard_campaign",
    routePath: "/vaults",
    targetProtocol: "octant-v2-ethereum",
    campaignCopy: {
      headline: "Fund a complete Octant vault",
      summary: "A complete fixture for manifest validation.",
      fundingPurpose: "Support public goods work through a dedicated vault.",
      recipientLogic: "Yield routes through the supplied recipient configuration.",
      riskNote: "Vault deposits depend on the underlying token and Octant vault strategy.",
    },
    vault: {
      chainId: 1,
      vaultAddress: "0x1111111111111111111111111111111111111111",
      asset: {
        address: "0x2222222222222222222222222222222222222222",
        symbol: "USDC",
        decimals: 6,
      },
      explorerLink: "https://etherscan.io/address/0x1111111111111111111111111111111111111111",
    },
    recipientRoutingSummary: "Yield routes to a verified public goods recipient.",
    protocolGuildDestinationContext: "Protocol Guild allocation context is recorded.",
  };
}

function renderView(path = "/vaults") {
  return render(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(
        IntlProvider,
        { locale: "en", messages: { "app.common.close": "Close" } },
        createElement(VaultsWalletSurface)
      )
    )
  );
}

function LocationProbe({ onChange }: { onChange: (location: string) => void }) {
  const location = useLocation();

  useEffect(() => {
    onChange(`${location.pathname}${location.search}${location.hash}`);
  }, [location.hash, location.pathname, location.search, onChange]);

  return null;
}

function renderViewWithLocationProbe(path: string, onLocationChange: (location: string) => void) {
  return render(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(
        IntlProvider,
        { locale: "en", messages: { "app.common.close": "Close" } },
        createElement(
          Fragment,
          null,
          createElement(VaultsWalletSurface),
          createElement(LocationProbe, { onChange: onLocationChange })
        )
      )
    )
  );
}

function renderContent(campaigns: OctantVaultCampaignManifest[], path = "/vaults") {
  return render(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(IntlProvider, {
        locale: "en",
        messages: { "app.common.close": "Close" },
        children: <VaultsPageContent campaigns={campaigns} />,
      })
    )
  );
}

function renderCard(campaign: OctantVaultCampaignManifest) {
  return render(
    createElement(
      MemoryRouter,
      { initialEntries: ["/vaults"] },
      createElement(
        IntlProvider,
        { locale: "en", messages: { "app.common.close": "Close" } },
        createElement(CampaignCard, { campaign })
      )
    )
  );
}

/** An in-flight checkout action stays focusable: busy and aria-disabled, never natively disabled. */
function expectBusyAction(name: string) {
  const action = screen.getByRole("button", { name });
  expect(action).toHaveAttribute("aria-busy", "true");
  expect(action).toHaveAttribute("aria-disabled", "true");
  expect(action).toBeEnabled();
}

function stubMatchMedia(widthPx = 1024) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => {
      const matches = query.includes("max-width: 639px")
        ? widthPx <= 639
        : query.includes("min-width: 640px")
          ? widthPx >= 640
          : false;

      return {
        matches,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      } as MediaQueryList;
    }),
  });
}

vi.mock("@green-goods/shared/config/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/config/app")>()),
  ENDOWMENT_DEPOSITS_ENABLED: true,
}));

describe("VaultsPage", () => {
  beforeEach(() => {
    sharedHookMocks.loginWithWallet.mockReset();
    sharedHookMocks.loginWithWallet.mockResolvedValue(undefined);
    sharedHookMocks.depositPlanAtomic = false;
    sharedHookMocks.depositPlanPaused = false;
    sharedHookMocks.depositPlanSignatures = undefined;
    sharedHookMocks.octantVaultWalletEndowMutate.mockClear();
    sharedHookMocks.octantVaultWalletEndowReset.mockClear();
    sharedHookMocks.octantVaultWalletEndowError = null;
    sharedHookMocks.octantVaultWalletEndowOptions = null;
    sharedHookMocks.wrapEthToWethMutate.mockClear();
    sharedHookMocks.wrapEthToWethReset.mockClear();
    sharedHookMocks.wrapEthToWethError = null;
    sharedHookMocks.wrapEthToWethIsPending = false;
    sharedHookMocks.walletBalancesRefetch.mockClear();
    sharedHookMocks.walletBalances = {
      nativeBalance: null,
      assetBalance: null,
      gasPrice: null,
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: sharedHookMocks.walletBalancesRefetch,
    };
    sharedHookMocks.walletRuntimeProviderRender.mockClear();
    sharedHookMocks.primaryAddress = undefined;
    sharedHookMocks.authMode = null;
    sharedHookMocks.ensName = null;
    sharedHookMocks.localArbitrumForkMode = false;
    sharedHookMocks.ethUsdHasFeed = true;
    sharedHookMocks.ethUsdPriceAnswer = 300000000000n;
    sharedHookMocks.octantVaultStats = {
      totalAssets: 0n,
      usdCents: null,
      isLoading: false,
      isError: false,
    };
    sharedHookMocks.harvestableYield = {
      status: "unavailable",
      strategyAddress: null,
      strategyAssets: 0n,
      vaultDebt: 0n,
      harvestableAssets: 0n,
      isLoading: false,
      isError: false,
      unavailableReason: "missing_strategy",
    };
    sharedHookMocks.harvestableYieldOptions = [];
    sharedHookMocks.strategyApy = {
      status: "unavailable",
      apy: null,
      apr: null,
      sourceAddress: null,
      sourceKind: "yearn-v3",
      isLoading: false,
      isError: false,
    };
    stubMatchMedia();
    window.localStorage.clear();
  });

  it("renders the dedicated /vaults browse surface without wallet connection", () => {
    renderView();

    // Anchored: a string argument matches part of the text and would let a closing period back in.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Public goods campaigns, powered by Octant vaults$/
    );
    expect(screen.getByRole("heading", { name: "Greenpill NYC" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: "EVMavericks Fantasy Football League",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Explore public goods campaigns ready for support.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Each campaign turns support today into ongoing public goods funding.")
    ).toBeInTheDocument();
    const nycCard = screen.getByTestId("vault-campaign-card-greenpill-nyc");
    const evmavericksCard = screen.getByTestId("vault-campaign-card-evmavericks");
    expect(within(nycCard).getAllByText("Greenpill Network")).toHaveLength(2);
    expect(within(nycCard).getByRole("link", { name: "Greenpill Network" })).toHaveAttribute(
      "href",
      "https://greenpill.network/"
    );
    expect(within(nycCard).getByRole("link", { name: "Decentral Park" })).toHaveAttribute(
      "href",
      "https://decentralpark.nyc/"
    );
    expect(within(evmavericksCard).getByRole("link", { name: "ManeNet DAO" })).toHaveAttribute(
      "href",
      "https://dao.evmavericks.xyz/"
    );
    expect(within(evmavericksCard).getByRole("link", { name: "Protocol Guild" })).toHaveAttribute(
      "href",
      "https://www.protocolguild.org/"
    );
    expect(screen.queryByTestId("vault-campaign-story-row-greenpill-nyc")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-campaign-story-row-evmavericks")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-campaign-amount-row-greenpill-nyc")).toBeInTheDocument();
    expect(screen.getByTestId("vault-campaign-amount-row-evmavericks")).toBeInTheDocument();
    expect(screen.queryByText("Ready for checkout")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "This page is for Octant-backed campaigns. For the wider Green Goods network, explore gardens."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explore Gardens" })).toHaveAttribute(
      "href",
      "/gardens"
    );
    expect(sharedHookMocks.walletRuntimeProviderRender).not.toHaveBeenCalled();
    expect(screen.queryByTestId("wallet-runtime-provider")).not.toBeInTheDocument();
  });

  it("scrubs the deprecated Card Endow QA query param while preserving valid route params", async () => {
    const locations: string[] = [];

    // `ref` stands in for an unrelated route param to preserve. (`manage=positions`
    // is no longer inert; it opens the route-local management panel.)
    renderViewWithLocationProbe("/vaults?cardEndowQa=1&ref=newsletter", (location) => {
      locations.push(location);
    });

    await waitFor(() => expect(locations.at(-1)).toBe("/vaults?ref=newsletter"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Public goods campaigns, powered by Octant vaults$/
    );
    expect(screen.getByRole("button", { name: "Endow to Greenpill NYC" })).toBeEnabled();
  });

  it("shows wallet-only Endow CTAs for both vault fixtures", () => {
    renderView();

    const nycCard = screen.getByTestId("vault-campaign-card-greenpill-nyc");
    const evmavericksCard = screen.getByTestId("vault-campaign-card-evmavericks");

    // Greenpill NYC exposes a single vault Endow CTA without a card payment branch.
    expect(within(nycCard).getByRole("button", { name: "Endow to Greenpill NYC" })).toBeEnabled();
    expect(
      within(nycCard).queryByRole("button", { name: /choose amount/i })
    ).not.toBeInTheDocument();
    expect(within(nycCard).queryByRole("button", { name: /pay by card/i })).not.toBeInTheDocument();

    // EVMavericks uses the same wallet-only vault checkout treatment.
    expect(
      within(evmavericksCard).getByRole("button", {
        name: "Endow to EVMavericks Fantasy Football League",
      })
    ).toBeEnabled();
    expect(within(evmavericksCard).queryByText("Ready for checkout")).not.toBeInTheDocument();
    expect(
      within(evmavericksCard).getByText(
        "EVMavericks brings Ethereum community members together around shared incentives, public goods, and a long-running fantasy football ritual. This campaign uses that seasonal league energy to support Protocol Guild, helping fund the contributors who maintain Ethereum's core protocol."
      )
    ).toBeInTheDocument();
    expect(within(evmavericksCard).getByRole("link", { name: "ManeNet DAO" })).toBeInTheDocument();
    expect(
      within(evmavericksCard).getByRole("link", { name: "Protocol Guild" })
    ).toBeInTheDocument();
    expect(within(evmavericksCard).queryByText("Preview")).not.toBeInTheDocument();
    expect(
      within(evmavericksCard).queryByRole("button", { name: /pay by card/i })
    ).not.toBeInTheDocument();
    expect(
      within(evmavericksCard).queryByText("Protocol Guild destination context")
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/manifest/i)).not.toBeInTheDocument();
  });

  it("keeps Donate and Card Donate labels out of the vault campaign route", () => {
    renderView();

    expect(screen.queryByText("Donate")).not.toBeInTheDocument();
    expect(screen.queryByText("Card Donate")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Endow to Greenpill NYC" })).toBeEnabled();
  });

  it("renders one Endow CTA for a complete manifest card", () => {
    renderCard(makeCompleteCampaign());

    expect(screen.queryByText("Ready for checkout")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    ).toBeEnabled();
    // No early payment-method or Card Endow exposure on the card itself.
    expect(screen.queryByText(/Card Endow/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-wallet")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect Wallet" })).not.toBeInTheDocument();
  });

  it("offers a complete non-production campaign Wallet checkout only, never Card", async () => {
    const user = userEvent.setup();

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );

    const primaryAction = screen.getByRole("button", {
      name: "Enter an amount",
    });
    expect(primaryAction).toBeDisabled();
    expect(screen.queryByTestId("vault-checkout-method-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-wallet")).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId("vault-wallet-endow-path")).getByText(
        "Choose an endowment amount, connect your wallet, and confirm when you're ready."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("How would you like to pay?")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Enter a dollar amount first to choose a payment method.")
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect Wallet" })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Amount to endow"), "2.50");
    expect(screen.getByRole("button", { name: "Connect Wallet" })).toBeEnabled();

    // Card stays gated to the production campaign; this fixture exposes Wallet only.
    expect(screen.getByTestId("vault-wallet-endow-path")).toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-card-endow-flow")).not.toBeInTheDocument();
    expect(screen.queryByTestId("thirdweb-buy-widget")).not.toBeInTheDocument();
  });

  it("opens EVMavericks with Wallet checkout only and keeps Card Endow hidden", async () => {
    const user = userEvent.setup();

    renderView();

    await user.click(
      screen.getByRole("button", {
        name: "Endow to EVMavericks Fantasy Football League",
      })
    );

    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDisabled();
    expect(screen.queryByTestId("vault-checkout-method-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-wallet")).not.toBeInTheDocument();
    expect(screen.queryByText("How would you like to pay?")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Amount to endow"), "25");
    expect(screen.getByRole("button", { name: "Connect Wallet" })).toBeEnabled();

    expect(await screen.findByTestId("vault-wallet-endow-path")).toBeInTheDocument();
    expect(screen.queryByTestId("vault-card-endow-flow")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-card-payment-panel")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-card-endow-plan-details")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue to Card" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("thirdweb-buy-widget")).not.toBeInTheDocument();
  });

  it("explains generated yield without personal-return copy", () => {
    renderView();

    expect(sharedHookMocks.harvestableYieldOptions).toContainEqual(
      expect.objectContaining({
        vaultAddress: "0xaC8F844CEA2Fd75B7A5514f11974895B334fd9A5",
        chainId: 1,
        asset: expect.objectContaining({
          address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
          symbol: "WETH",
          decimals: 18,
        }),
        yieldSource: expect.objectContaining({
          address: "0xc56413869c6CDf96496f2b1eF801fEDBdFA7dDB0",
          kind: "yearn-v3",
          chainId: 1,
        }),
        yieldStrategy: expect.objectContaining({
          address: "0xaC8F844CEA2Fd75B7A5514f11974895B334fd9A5",
          chainId: 1,
        }),
      })
    );
    expect(screen.getByRole("heading", { name: "How yield support works" })).toBeInTheDocument();
    const nycYieldRow = screen.getByTestId("vault-campaign-yield-row-greenpill-nyc");
    expect(within(nycYieldRow).getByText("Generated for the campaign")).toBeInTheDocument();
    expect(within(nycYieldRow).getByText("Current yield rate")).toBeInTheDocument();
    expect(within(nycYieldRow).getAllByText("Not available yet")).toHaveLength(2);
    expect(
      screen.queryByTestId("vault-generated-yield-metric-greenpill-nyc")
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /Each endowment helps back a campaign today, while the yield it generates can keep supporting the work over time/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/keeping an exit path/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/These campaigns use Octant's yield donating strategy model/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Octant docs" })).toHaveAttribute(
      "href",
      "https://docs.v2.octant.build/"
    );
    expect(
      screen.queryByText(
        "Generated yield supports the local civic tech initiatives Greenpill NYC surfaces in New York City."
      )
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Technical docs")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Octant Yield Donating Strategy docs" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Yield Donating Strategy introduction" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Yield Donating Strategy architecture" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Yield Donating Strategy lifecycle mental model" })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Donated yield/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/guaranteed/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/accrued profit/i)).not.toBeInTheDocument();
  });

  it("shows a live underlying-source rate when the strategy APY is positive", () => {
    sharedHookMocks.strategyApy = {
      status: "positive",
      apy: 1.43,
      apr: 1.43,
      sourceAddress: "0xc56413869c6CDf96496f2b1eF801fEDBdFA7dDB0",
      sourceKind: "yearn-v3",
      isLoading: false,
      isError: false,
    };

    renderView();

    const yieldRow = screen.getByTestId("vault-campaign-yield-row-greenpill-nyc");
    expect(within(yieldRow).getByText("1.43%")).toBeInTheDocument();
    expect(within(yieldRow).getByText("Current yield rate")).toBeInTheDocument();
  });

  it("shows no percentage in the strategy APY line when the source rate is unavailable", () => {
    // strategyApy defaults to the unavailable state in beforeEach.
    renderView();

    const yieldRow = screen.getByTestId("vault-campaign-yield-row-greenpill-nyc");
    expect(within(yieldRow).getAllByText("Not available yet")).toHaveLength(2);
    expect(within(yieldRow).queryByText(/%/)).toBeNull();
  });

  it("warns instead of offering a wrap when ETH covers the shortfall but not the gas reserve", async () => {
    const user = userEvent.setup();
    // Connected wallet with no WETH and just over the wrap shortfall in ETH, but a
    // gas price high enough that the reserve (gasPrice * 500k) dwarfs the balance,
    // so a wrap would strand the follow-on approve/deposit gas.
    sharedHookMocks.primaryAddress = "0x4444444444444444444444444444444444444444";
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.walletBalances = {
      nativeBalance: 1_000_000_000_000_000_000n, // 1 ETH, well above the WETH shortfall
      assetBalance: 0n, // no WETH → wrap would be required
      gasPrice: 10_000_000_000_000n, // reserve = 5e18 wei, far above the 1 ETH balance
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: sharedHookMocks.walletBalancesRefetch,
    };

    renderView();

    await user.click(
      screen.getByRole("button", {
        name: "Endow to EVMavericks Fantasy Football League",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "25");

    expect(await screen.findByTestId("vault-wallet-endow-path")).toBeInTheDocument();
    expect(
      screen.getByText(
        "You have enough ETH to wrap, but not enough left for network fees on the approve and deposit steps. Add a little more ETH, then try again."
      )
    ).toBeInTheDocument();
    // The wrap prompt must NOT be offered in this state.
    expect(screen.queryByText(/Wrap .* ETH into WETH before confirming/i)).toBeNull();
  });

  it("keeps generated-yield unavailable in the campaign card when strategy proof is unavailable", () => {
    sharedHookMocks.harvestableYield = {
      status: "unavailable",
      strategyAddress: null,
      strategyAssets: 0n,
      vaultDebt: 0n,
      harvestableAssets: 0n,
      isLoading: false,
      isError: false,
      unavailableReason: "missing_strategy",
    };

    renderView();

    const yieldRow = screen.getByTestId("vault-campaign-yield-row-greenpill-nyc");
    expect(within(yieldRow).getByText("Generated for the campaign")).toBeInTheDocument();
    expect(within(yieldRow).getAllByText("Not available yet")).toHaveLength(2);
    expect(within(yieldRow).queryByText(/WETH/)).toBeNull();
    expect(
      screen.queryByTestId("vault-generated-yield-metric-greenpill-nyc")
    ).not.toBeInTheDocument();
  });

  it("renders positive generated yield in the campaign card without individual profit copy", () => {
    sharedHookMocks.harvestableYield = {
      status: "positive",
      strategyAddress: "0x1111111111111111111111111111111111111111",
      strategyAssets: 5_000_000_000_000_000n,
      vaultDebt: 3_000_000_000_000_000n,
      harvestableAssets: 2_000_000_000_000_000n,
      isLoading: false,
      isError: false,
      unavailableReason: "missing_strategy",
    };

    renderView();

    const yieldRow = screen.getByTestId("vault-campaign-yield-row-greenpill-nyc");
    expect(within(yieldRow).getByText("0.002 WETH")).toBeInTheDocument();
    expect(
      screen.queryByTestId("vault-generated-yield-metric-greenpill-nyc")
    ).not.toBeInTheDocument();
    expect(within(yieldRow).queryByText(/your accrued/i)).toBeNull();
  });

  it("renders zero generated yield as no yield yet in the campaign card", () => {
    sharedHookMocks.harvestableYield = {
      status: "zero",
      strategyAddress: "0x1111111111111111111111111111111111111111",
      strategyAssets: 3_000_000_000_000_000n,
      vaultDebt: 3_000_000_000_000_000n,
      harvestableAssets: 0n,
      isLoading: false,
      isError: false,
      unavailableReason: "missing_strategy",
    };

    renderView();

    const yieldRow = screen.getByTestId("vault-campaign-yield-row-greenpill-nyc");
    expect(within(yieldRow).getByText("No yield yet")).toBeInTheDocument();
  });

  it("renders loading yield and funding-rate states in the campaign card", () => {
    sharedHookMocks.harvestableYield = {
      status: "unavailable",
      strategyAddress: null,
      strategyAssets: 0n,
      vaultDebt: 0n,
      harvestableAssets: 0n,
      isLoading: true,
      isError: false,
      unavailableReason: "missing_strategy",
    };
    sharedHookMocks.strategyApy = {
      status: "unavailable",
      apy: null,
      apr: null,
      sourceAddress: null,
      sourceKind: "yearn-v3",
      isLoading: true,
      isError: false,
    };

    renderView();

    const yieldRow = screen.getByTestId("vault-campaign-yield-row-greenpill-nyc");
    expect(yieldRow.querySelectorAll("[data-editorial-skeleton]")).toHaveLength(2);
    expect(within(yieldRow).queryByText("Reading")).toBeNull();
  });

  it("renders a desktop dialog and a mobile bottom sheet for checkout setup", async () => {
    const desktopUser = userEvent.setup();

    const desktop = renderContent([makeCompleteCampaign()]);
    await desktopUser.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );

    expect(
      screen.getByRole("dialog", {
        name: "Endow to Synthetic complete campaign",
      })
    ).toBeInTheDocument();
    expect(screen.getByTestId("vault-checkout-screen")).toHaveClass("overflow-hidden");
    expect(screen.getByTestId("vault-checkout-scroll-body")).toHaveClass("overflow-y-auto");
    expect(screen.getByTestId("vault-checkout-footer")).toBeInTheDocument();
    const detailsButton = screen.getByRole("button", { name: "Transaction details" });
    expect(detailsButton).toHaveAttribute("aria-expanded", "false");
    expect(detailsButton).toHaveAttribute("aria-haspopup", "dialog");

    const originalInnerHeight = window.innerHeight;
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight"
    );
    const rectSpy = vi.spyOn(detailsButton, "getBoundingClientRect").mockReturnValue({
      x: 40,
      y: 260,
      width: 120,
      height: 24,
      top: 260,
      right: 160,
      bottom: 284,
      left: 40,
      toJSON: () => ({}),
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 300,
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get() {
        return this.getAttribute("aria-labelledby") ? 120 : 0;
      },
    });

    try {
      await desktopUser.click(detailsButton);
      const transactionDetails = await screen.findByRole("dialog", {
        name: "Transaction details",
      });
      await waitFor(() => expect(transactionDetails).toHaveFocus());
      expect(transactionDetails).toHaveClass("bottom-full");
      expect(transactionDetails.style.maxHeight).toBe("244px");

      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Transaction details" })
        ).not.toBeInTheDocument()
      );
      await waitFor(() => expect(detailsButton).toHaveFocus());
      expect(
        screen.getByRole("dialog", {
          name: "Endow to Synthetic complete campaign",
        })
      ).toBeInTheDocument();
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: originalInnerHeight,
      });
      if (originalOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", originalOffsetHeight);
      } else {
        delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
      }
    }
    expect(screen.queryByTestId("vault-checkout-sheet")).not.toBeInTheDocument();
    desktop.unmount();

    stubMatchMedia(390);
    const mobileUser = userEvent.setup();
    renderContent([makeCompleteCampaign()]);
    await mobileUser.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );

    expect(screen.getByTestId("vault-checkout-sheet")).toHaveAttribute(
      "data-component",
      "PwaSheet"
    );
    expect(screen.getByTestId("vault-checkout-sheet-drag-handle")).toBeInTheDocument();
    expect(screen.getByTestId("vault-checkout-screen")).toHaveClass("overflow-hidden");
    expect(screen.getByTestId("vault-checkout-scroll-body")).toHaveClass("overflow-y-auto");
    expect(screen.getByTestId("vault-checkout-footer")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("vault-wallet-endow-path")).getByText(
        "Choose an endowment amount, connect your wallet, and confirm when you're ready."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Transaction details").closest("details")).not.toHaveAttribute("open");
  });

  it("marks invalid dollar input as a field error and keeps the primary action disabled", async () => {
    const user = userEvent.setup();

    renderView();

    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    expect(screen.queryByTestId("vault-checkout-method-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-wallet")).not.toBeInTheDocument();
    const primaryAction = screen.getByRole("button", { name: "Enter an amount" });
    const amountInput = screen.getByLabelText("Amount to endow");
    expect(screen.queryByTestId("vault-checkout-amount-feedback")).not.toBeInTheDocument();

    await user.type(amountInput, "abc");

    const amountFeedback = screen.getByTestId("vault-checkout-amount-feedback");
    expect(amountInput).toHaveAttribute("aria-invalid", "true");
    expect(amountFeedback).toHaveAttribute("data-state", "visible");
    expect(screen.getByText("Enter a valid dollar amount.")).toBeInTheDocument();
    expect(primaryAction).toBeDisabled();
  });

  it("treats unavailable ETH pricing as a status callout, not an amount field error", async () => {
    const user = userEvent.setup();
    sharedHookMocks.ethUsdHasFeed = false;

    renderView();

    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    expect(screen.queryByTestId("vault-checkout-method-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-wallet")).not.toBeInTheDocument();
    const amountInput = screen.getByLabelText("Amount to endow");
    await user.type(amountInput, "30");

    expect(amountInput).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByTestId("vault-checkout-amount-feedback")).toHaveAttribute(
      "data-state",
      "visible"
    );
    expect(screen.queryByText("Enter a valid dollar amount.")).not.toBeInTheDocument();
    expect(
      screen.getByText("We can't estimate ETH right now. Try again in a moment.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDisabled();
  });

  it("does not expose card payment minimums in wallet-only checkout", async () => {
    const user = userEvent.setup();

    renderView();

    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    expect(screen.queryByTestId("vault-checkout-method-card")).not.toBeInTheDocument();
    expect(screen.queryByText("Debit or credit · $2 minimum")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue to Card" })).not.toBeInTheDocument();
    const amountInput = screen.getByLabelText("Amount to endow");
    await user.type(amountInput, "1.50");
    expect(
      screen.queryByText(
        "Card payments need at least $2.00. Enter a higher amount or choose Wallet."
      )
    ).not.toBeInTheDocument();
    expect(amountInput).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByRole("button", { name: "Connect Wallet" })).toBeEnabled();
  });

  it("uses one connected-aware checkout surface while amount stays editable", async () => {
    const user = userEvent.setup();

    renderContent([makeCompleteCampaign()]);

    expect(screen.queryByRole("button", { name: "Connect Wallet" })).not.toBeInTheDocument();
    expect(sharedHookMocks.walletRuntimeProviderRender).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );

    expect(screen.getByTestId("wallet-runtime-provider")).toBeInTheDocument();
    expect(sharedHookMocks.walletRuntimeProviderRender).toHaveBeenCalled();
    expect(screen.queryByTestId("vault-checkout-method-wallet")).not.toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("vault-wallet-endow-path")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDisabled();
    expect(screen.getByText("Review your endowment")).toBeInTheDocument();
    expect(screen.getByText("Octant vault on Ethereum")).toBeInTheDocument();
    expect(screen.getByText("Set when you connect a wallet")).toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-amount-feedback")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Amount to endow"), "2.50");
    expect(screen.getByRole("button", { name: "Connect Wallet" })).toBeEnabled();
    expect(screen.getByDisplayValue("2.50")).toBeInTheDocument();
    expect(screen.getByText(/Prepared as .* USDC for the campaign vault/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Amount to endow"));
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDisabled();
    await user.type(screen.getByLabelText("Amount to endow"), "3.25");
    expect(screen.getByDisplayValue("3.25")).toBeInTheDocument();
    expect(screen.queryByTestId("vault-checkout-method-wallet")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Connect Wallet" }));

    expect(sharedHookMocks.loginWithWallet).toHaveBeenCalledTimes(1);
    expect(sharedHookMocks.octantVaultWalletEndowMutate).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");

    expect(screen.getByTestId("vault-wallet-endow-path")).toBeInTheDocument();
    expect(screen.getByDisplayValue("3.25")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect Wallet" })).toBeInTheDocument();
  });

  it("unlocks the wallet checkout sheet when wallet connection is cancelled", async () => {
    const user = userEvent.setup();
    sharedHookMocks.loginWithWallet.mockRejectedValueOnce(new Error("wallet cancelled"));

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "2.50");
    await user.click(screen.getByRole("button", { name: "Connect Wallet" }));

    expect(sharedHookMocks.loginWithWallet).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Connect Wallet" })).toBeEnabled();
  });

  it("does not treat restored passkey auth as Wallet Endow readiness", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "passkey";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "2.50");
    await user.click(screen.getByRole("button", { name: "Connect Wallet" }));

    expect(sharedHookMocks.loginWithWallet).toHaveBeenCalledTimes(1);
    expect(sharedHookMocks.octantVaultWalletEndowMutate).not.toHaveBeenCalled();
  });

  it("submits Wallet Endow only after a complete manifest, amount, and connected wallet", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.ensName = "vault-owner.eth";

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "2.50");
    expect(screen.getByText("vault-owner.eth")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve vault access (1/2)" }));

    expect(sharedHookMocks.loginWithWallet).not.toHaveBeenCalled();
    expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledWith(
      {
        intentKind: "wallet_endow",
        paymentMethod: "wallet",
        chainId: 1,
        vaultAddress: "0x1111111111111111111111111111111111111111",
        assetAddress: "0x2222222222222222222222222222222222222222",
        assetSymbol: "USDC",
        assetDecimals: 6,
        amount: 2500000n,
        receiver: {
          intentKind: "wallet_endow",
          paymentMethod: "wallet",
          receiverKind: "connected_wallet",
          receiverCustody: "connected_wallet",
          receiverAddress: VALID_RECEIVER_ADDRESS,
        },
      },
      expect.objectContaining({
        onError: expect.any(Function),
        onSuccess: expect.any(Function),
      })
    );
  });

  it("updates wallet checkout action while approval and deposit confirmations run", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.octantVaultWalletEndowMutate.mockImplementationOnce(() => {
      sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("approval");
      sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("deposit");
    });

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "2.50");

    await user.click(screen.getByRole("button", { name: "Approve vault access (1/2)" }));

    expectBusyAction("Confirm endowment (2/2)");
    expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledTimes(1);
  });

  it("expands the wallet checkout counter when allowance reset is required", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.octantVaultWalletEndowMutate.mockImplementationOnce(() => {
      sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("approvalReset");
    });

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "2.50");

    await user.click(screen.getByRole("button", { name: "Approve vault access (1/2)" }));

    expectBusyAction("Reset vault access (1/3)");

    act(() => {
      sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("approval");
    });

    expectBusyAction("Approve vault access (2/3)");

    act(() => {
      sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("deposit");
    });

    expectBusyAction("Confirm endowment (3/3)");
  });

  it("resumes at deposit when retrying after approval already completed", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.octantVaultWalletEndowMutate
      .mockImplementationOnce(
        (_transaction: unknown, options?: { onError?: (error: Error) => void }) => {
          sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("approval");
          sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("deposit");
          sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("error");
          options?.onError?.(new Error("deposit rejected"));
        }
      )
      .mockImplementationOnce(() => undefined);

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "2.50");

    await user.click(screen.getByRole("button", { name: "Approve vault access (1/2)" }));

    expect(screen.getByRole("button", { name: "Confirm endowment (2/2)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Confirm endowment (2/2)" }));

    expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledTimes(2);
  });

  it("resumes at deposit after a post-approval pre-deposit failure", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.octantVaultWalletEndowMutate.mockImplementationOnce(
      (_transaction: unknown, options?: { onError?: (error: Error) => void }) => {
        sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("approval");
        sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("approvalComplete");
        sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("error");
        options?.onError?.(new Error("slippage"));
      }
    );

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "2.50");

    await user.click(screen.getByRole("button", { name: "Approve vault access (1/2)" }));

    expect(screen.getByRole("button", { name: "Confirm endowment (2/2)" })).toBeEnabled();
  });

  it("blocks Ethereum Wallet Endow in local Arbitrum fork mode before submission", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.localArbitrumForkMode = true;
    sharedHookMocks.depositPlanSignatures = null;

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    expect(screen.queryByTestId("vault-checkout-availability-feedback")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Amount to endow"), "2.50");

    expect(screen.getByRole("button", { name: "Unavailable in local fork" })).toBeDisabled();
    const availabilityFeedback = screen.getByTestId("vault-checkout-availability-feedback");
    expect(availabilityFeedback).toHaveAttribute("data-state", "visible");
    expect(
      screen.getByText(
        "Wallet Endow is disabled in local Arbitrum fork mode because this Octant vault settles on Ethereum mainnet. Open a non-fork dev surface or production before sending a real endowment."
      )
    ).toBeInTheDocument();
    expect(sharedHookMocks.loginWithWallet).not.toHaveBeenCalled();
    expect(sharedHookMocks.octantVaultWalletEndowMutate).not.toHaveBeenCalled();
  });

  it("blocks connected WETH checkout with an exact shortfall before wallet submission", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.walletBalances = {
      nativeBalance: 0n,
      assetBalance: 0n,
      gasPrice: 0n,
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: sharedHookMocks.walletBalancesRefetch,
    };

    renderView();

    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    await user.type(screen.getByLabelText("Amount to endow"), "30");

    expect(screen.getByRole("button", { name: "Insufficient funds" })).toBeDisabled();
    expect(screen.getByTestId("vault-checkout-balance-feedback")).toHaveAttribute(
      "data-state",
      "visible"
    );
    expect(
      screen.getByText(
        "This wallet needs 0.01 more WETH, or at least 0.01 ETH to prepare this endowment."
      )
    ).toBeInTheDocument();
    expect(sharedHookMocks.octantVaultWalletEndowMutate).not.toHaveBeenCalled();
  });

  it.each([
    { paused: false, unread: false },
    { paused: true, unread: false },
    { paused: true, unread: true },
  ])("uses one reviewed atomic checkout and blocks a held or unread attempt (%j)", async ({
    paused,
    unread,
  }) => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.depositPlanAtomic = !unread;
    sharedHookMocks.depositPlanPaused = paused;
    sharedHookMocks.depositPlanSignatures = unread ? null : 1;
    sharedHookMocks.walletBalances = {
      nativeBalance: 20_000_000_000_000_000n,
      assetBalance: 4_000_000_000_000_000n,
      gasPrice: null,
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: sharedHookMocks.walletBalancesRefetch,
    };
    renderView();
    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    await user.type(screen.getByLabelText("Amount to endow"), "30");
    const send = screen.getByRole("button", {
      name: unread ? "Loading..." : "Confirm endowment (1/1)",
    });
    if (unread)
      expect(screen.queryByRole("button", { name: /\([123]\/[123]\)/ })).not.toBeInTheDocument();
    if (paused) expect(send).toBeDisabled();
    else {
      await user.click(send);
      expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          atomic: true,
          amount: 10_000_000_000_000_000n,
          wrapAmount: 6_000_000_000_000_000n,
        }),
        expect.anything()
      );
    }
    expect(sharedHookMocks.wrapEthToWethMutate).not.toHaveBeenCalled();
    await act(async () => {
      sharedHookMocks.depositPlanOnLanded?.();
    });
    expect(screen.getByLabelText("Amount to endow")).toHaveValue("");
    expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledTimes(paused ? 0 : 1);
  });

  it("PUB-037 walks wrap, approval and deposit to the campaign transaction receipt", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.walletBalances = {
      nativeBalance: 20_000_000_000_000_000n,
      assetBalance: 0n,
      gasPrice: null,
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: sharedHookMocks.walletBalancesRefetch,
    };
    sharedHookMocks.wrapEthToWethMutate.mockImplementationOnce(
      (_params: unknown, options?: { onSuccess?: (hash: string) => void }) => {
        options?.onSuccess?.("0xwrapwrapwrapwrapwrapwrapwrapwrapwrapwrapwrapwrapwrapwrapwrapwrap");
      }
    );

    renderView();

    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    await user.type(screen.getByLabelText("Amount to endow"), "30");

    const walletPath = screen.getByTestId("vault-wallet-endow-path");
    expect(screen.getByText("Wallet balances")).toBeInTheDocument();
    expect(screen.getByText("ETH balance")).toBeInTheDocument();
    expect(within(walletPath).getByText("0.02 ETH")).toBeInTheDocument();
    expect(screen.getByText("WETH balance")).toBeInTheDocument();
    expect(within(walletPath).getByText("0 WETH")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your wallet has enough ETH. Wrap 0.01 ETH into WETH to prepare this endowment."
      )
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Wrap ETH (1/3)" }));

    expect(sharedHookMocks.wrapEthToWethMutate).toHaveBeenCalledWith(
      {
        chainId: 1,
        wethAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
        amount: 10_000_000_000_000_000n,
      },
      expect.objectContaining({
        onError: expect.any(Function),
        onSuccess: expect.any(Function),
      })
    );
    await waitFor(() => expect(sharedHookMocks.walletBalancesRefetch).toHaveBeenCalledTimes(1));

    let confirmDeposit: (() => void) | undefined;
    const receipt = "0x" + "fc".repeat(32);
    sharedHookMocks.octantVaultWalletEndowMutate.mockImplementationOnce(
      (_params: unknown, options: { onSuccess: (hash: string) => void }) => {
        sharedHookMocks.octantVaultWalletEndowOptions?.onLifecycleStep?.("deposit");
        confirmDeposit = () => options.onSuccess(receipt);
      }
    );
    await user.click(screen.getByRole("button", { name: "Approve vault access (2/3)" }));
    expectBusyAction("Confirm endowment (3/3)");
    expect(screen.queryByText("Endowment submitted")).not.toBeInTheDocument();
    expect(confirmDeposit).toBeDefined();
    act(() => confirmDeposit!());
    expect(await screen.findByTestId("vault-wallet-endow-success")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View Transaction" })).toHaveAttribute(
      "href",
      expect.stringContaining(receipt)
    );
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByTestId("vault-manage-positions-entry"));
    expect(await screen.findByTestId("vault-manage-positions-panel")).toBeVisible();
    expect(sharedHookMocks.wrapEthToWethMutate).toHaveBeenCalledTimes(1);
    expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledTimes(1);

    expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        chainId: 1,
        assetAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
        amount: 10_000_000_000_000_000n,
      }),
      expect.anything()
    );
  });

  it("wraps only the WETH shortfall when the wallet already has partial WETH", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.walletBalances = {
      nativeBalance: 1_000_000_000_000_000n,
      assetBalance: 9_000_000_000_000_000n,
      gasPrice: null,
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: sharedHookMocks.walletBalancesRefetch,
    };

    renderView();

    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    await user.type(screen.getByLabelText("Amount to endow"), "30");

    expect(
      screen.getByText(
        "Your wallet has enough ETH. Wrap 0.001 ETH into WETH to prepare this endowment."
      )
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Wrap ETH (1/3)" }));

    expect(sharedHookMocks.wrapEthToWethMutate).toHaveBeenCalledWith(
      {
        chainId: 1,
        wethAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
        amount: 1_000_000_000_000_000n,
      },
      expect.objectContaining({
        onError: expect.any(Function),
        onSuccess: expect.any(Function),
      })
    );
  });

  it("keeps wallet endow disabled while ETH and WETH balances are loading", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.walletBalances = {
      nativeBalance: null,
      assetBalance: null,
      gasPrice: null,
      isLoading: true,
      isError: false,
      isFetching: true,
      refetch: sharedHookMocks.walletBalancesRefetch,
    };

    renderView();

    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    await user.type(screen.getByLabelText("Amount to endow"), "30");

    const submit = screen.getByRole("button", { name: "Loading balances..." });
    expect(submit).toBeDisabled();

    await user.click(submit);
    expect(sharedHookMocks.wrapEthToWethMutate).not.toHaveBeenCalled();
    expect(sharedHookMocks.octantVaultWalletEndowMutate).not.toHaveBeenCalled();
  });

  it("freezes the settlement amount when the wallet action starts so a live price change cannot move it", async () => {
    const user = userEvent.setup();
    const ui = createElement(
      MemoryRouter,
      { initialEntries: ["/vaults"] },
      createElement(
        IntlProvider,
        { locale: "en", messages: { "app.common.close": "Close" } },
        createElement(VaultsWalletSurface)
      )
    );
    const { rerender } = render(ui);

    await user.click(screen.getByRole("button", { name: "Endow to Greenpill NYC" }));
    await user.type(screen.getByLabelText("Amount to endow"), "30");
    await user.click(screen.getByRole("button", { name: "Connect Wallet" }));
    // Committed at $30 with ETH at $3,000 => 0.01 WETH.
    expect(screen.getByText("Prepared as 0.01 WETH for the campaign vault")).toBeInTheDocument();

    // The live ETH price doubles mid-flow; the committed amount must not move.
    sharedHookMocks.ethUsdPriceAnswer = 600000000000n;
    rerender(ui);

    expect(screen.getByText("Prepared as 0.01 WETH for the campaign vault")).toBeInTheDocument();
    expect(
      screen.queryByText("Prepared as 0.005 WETH for the campaign vault")
    ).not.toBeInTheDocument();
  });

  it("shows a wallet success screen with Done and prevents a second submission", async () => {
    const user = userEvent.setup();
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.octantVaultWalletEndowMutate.mockImplementationOnce(
      (_transaction: unknown, options?: { onSuccess?: (hash: string) => void }) => {
        options?.onSuccess?.("0xfeedfeedfeedfeedfeedfeedfeedfeedfeedfeedfeedfeedfeedfeedfeedfeed");
      }
    );

    renderContent([makeCompleteCampaign()]);

    await user.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    await user.type(screen.getByLabelText("Amount to endow"), "2.50");
    await user.click(screen.getByRole("button", { name: "Approve vault access (1/2)" }));

    // Success is a terminal screen; the confirm action is replaced by Done.
    expect(await screen.findByTestId("vault-wallet-endow-success")).toBeInTheDocument();
    expect(screen.getByText("Endowment submitted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View Transaction" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Approve vault access (1/2)" })
    ).not.toBeInTheDocument();
    expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledTimes(1);

    // Done closes the sheet.
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("vault-wallet-endow-success")).not.toBeInTheDocument();
  });

  it("surfaces a recovery note when a wallet submission stalls past 90s", () => {
    vi.useFakeTimers();
    try {
      sharedHookMocks.authMode = "wallet";
      sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
      // The mutation never settles: a genuinely in-flight deposit (the stall case).
      // With no onSuccess/onError, the submission stays pending and walletBusy stays true.
      sharedHookMocks.octantVaultWalletEndowMutate.mockImplementationOnce(() => undefined);

      renderContent([makeCompleteCampaign()]);

      // fireEvent (not userEvent) keeps the flow timer-agnostic under fake timers.
      fireEvent.click(
        screen.getByRole("button", {
          name: "Endow to Synthetic complete campaign",
        })
      );
      fireEvent.change(screen.getByLabelText("Amount to endow"), {
        target: { value: "2.50" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Approve vault access (1/2)" }));

      // In flight: the action is still on the wallet-confirmation path, and no
      // recovery note exists yet.
      expectBusyAction("Approve vault access (1/2)");
      expect(screen.queryByText(/Confirmation is taking a little longer/)).not.toBeInTheDocument();

      // After 90s with no resolution the recovery affordance appears, while the
      // in-flight deposit stays close-locked and cannot be double-submitted.
      act(() => {
        vi.advanceTimersByTime(89_999);
      });

      expect(screen.queryByText(/Confirmation is taking a little longer/)).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(1);
      });

      expect(
        screen.getByText(
          "Confirmation is taking a little longer. Keep this open to follow the endowment as it finishes."
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/return through Manage Endowments/i)).not.toBeInTheDocument();
      // The slow state no longer points to the Fund page; vault positions are
      // managed route-locally from /vaults.
      expect(screen.queryByRole("link", { name: "View on Fund Page" })).not.toBeInTheDocument();
      expect(screen.queryByText(/Fund page/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
      expect(screen.getByLabelText("Amount to endow")).toBeDisabled();
      // The busy action stays focusable, so a second press must be ignored.
      fireEvent.click(screen.getByRole("button", { name: "Approve vault access (1/2)" }));
      expect(sharedHookMocks.octantVaultWalletEndowMutate).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("surfaces a clear WETH-shortfall message instead of an opaque wallet error", async () => {
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    sharedHookMocks.octantVaultWalletEndowError = new VaultDepositStageError(
      "deposit",
      "Connected wallet holds insufficient WETH to complete this deposit",
      "insufficientBalance"
    );

    renderContent([makeCompleteCampaign()]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    fireEvent.change(screen.getByLabelText("Amount to endow"), {
      target: { value: "2.50" },
    });

    // The specific, actionable message shows instead of the generic wallet error.
    expect(
      await screen.findByText(
        "This wallet needs more WETH for this endowment. Wrap ETH to WETH first, then try again."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Wallet Endow could not be submitted. Review the wallet error and retry.")
    ).not.toBeInTheDocument();
  });

  it("says a Safe-proposed Endow approval may still go through and offers no second send (PRD-1570)", async () => {
    sharedHookMocks.authMode = "wallet";
    sharedHookMocks.primaryAddress = VALID_RECEIVER_ADDRESS;
    // The Safe's pending answer, as the sender raises it, wrapped by the approval stage.
    const proposal = Object.assign(new Error("transaction-confirmation-pending"), {
      name: "TransactionConfirmationPendingError",
      submission: {
        hash: `0x${"ab".repeat(32)}`,
        sponsored: false,
        confirmation: "pending",
        awaiting: "safe-signers",
      },
    });
    sharedHookMocks.octantVaultWalletEndowError = new VaultDepositStageError(
      "approval",
      "Approval is waiting for the Safe",
      undefined,
      { cause: proposal }
    );

    renderContent([makeCompleteCampaign()]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Endow to Synthetic complete campaign",
      })
    );
    fireEvent.change(screen.getByLabelText("Amount to endow"), {
      target: { value: "2.50" },
    });

    expect(
      await screen.findByText(
        "Your Safe has the proposal. It goes through once enough of the Safe's owners sign it."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "We couldn't submit this endowment. Review the wallet message and try again."
      )
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve vault access (1/2)" })).toBeDisabled();
  });

  it("shows the onchain vault total on the campaign card", () => {
    sharedHookMocks.octantVaultStats = {
      totalAssets: 15000000000n,
      usdCents: 1500000n,
      isLoading: false,
      isError: false,
    };

    renderCard(makeCompleteCampaign());

    const strip = screen.getByTestId("vault-campaign-stats-synthetic-complete");
    expect(within(strip).getByText("Backed so far")).toBeInTheDocument();
    expect(strip).toHaveTextContent("15,000");
    expect(within(strip).queryByText(/Just launched/)).not.toBeInTheDocument();
  });

  it("shows a just-launched state when the vault is empty", () => {
    sharedHookMocks.octantVaultStats = {
      totalAssets: 0n,
      usdCents: null,
      isLoading: false,
      isError: false,
    };

    renderCard(makeCompleteCampaign());

    const strip = screen.getByTestId("vault-campaign-stats-synthetic-complete");
    expect(within(strip).getByText("Just launched. Be the first to endow.")).toBeInTheDocument();
  });
});
