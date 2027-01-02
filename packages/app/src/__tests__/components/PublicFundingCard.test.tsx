/**
 * PublicFundingCard interaction regressions.
 *
 * @vitest-environment happy-dom
 */

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, type Dispatch, type SetStateAction } from "react";
import { IntlProvider } from "react-intl";
import type { Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

const TEST_GARDEN = "0x1111111111111111111111111111111111111111" as Address;
const TEST_DAI = "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1" as Address;
const TEST_COOKIE_JAR = "0x2222222222222222222222222222222222222222" as Address;
const TEST_VAULT = "0x3333333333333333333333333333333333333333" as Address;
const TEST_WETH = "0x82af49447d8a07e3bd95bd0d56f35241523fbab1" as Address;
const TEST_VAULT_WETH = "0x4444444444444444444444444444444444444444" as Address;
const TEST_OWNER = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address;

const {
  mockCookieJarMutate,
  mockCookieJarReset,
  mockVaultMutate,
  mockVaultReset,
  mockLoginWithWallet,
  mockJarRead,
  mockDepositPlan,
  vaultRejection,
  authState,
} = vi.hoisted(() => ({
  mockCookieJarMutate: vi.fn(),
  mockCookieJarReset: vi.fn(),
  mockVaultMutate: vi.fn(),
  mockVaultReset: vi.fn(),
  mockLoginWithWallet: vi.fn(),
  mockJarRead: vi.fn(),
  mockDepositPlan: vi.fn(),
  vaultRejection: { message: "Wallet rejected the endowment" },
  authState: {
    primaryAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as string | null,
  },
}));

type MockMutationOptions = {
  onError?: (error: Error) => void;
};

function rejectMutation(
  message: string,
  setError: Dispatch<SetStateAction<Error | null>>,
  spy: (params: unknown, options?: MockMutationOptions) => unknown,
  params: unknown,
  options?: MockMutationOptions
) {
  const error = new Error(message);
  spy(params, options);
  setError(error);
  options?.onError?.(error);
}

vi.mock("@green-goods/shared/utils/errors/tx-error-classifier", () => ({
  classifyTxError: (error: Error | null) => ({
    severity: "error",
    kind: error?.message === "unconfirmed" ? "unconfirmed" : "failed",
    rawMessage: error?.message ?? "",
    messageKey: "public.fund.card.error.generic",
    titleKey: "public.fund.card.error.title",
  }),
  isMeaningfulTxErrorMessage: (message?: string) => Boolean(message),
}));

vi.mock("@green-goods/shared/utils/blockchain/vaults", () => ({
  formatTokenAmount: (value: bigint) => String(Number(value) / 1e18),
  getVaultAssetSymbol: (address: string) =>
    address?.toLowerCase() === TEST_WETH.toLowerCase() ? "WETH" : "DAI",
  normalizeDecimalInput: (value: string) => {
    const trimmed = value.trim();
    return /^\.\d+$/.test(trimmed) ? `0${trimmed}` : trimmed;
  },
}));

vi.mock("@green-goods/shared/utils/blockchain/price-feeds", () => ({
  formatUsdCents: (value: bigint) => `$${(Number(value) / 100).toFixed(2)}`,
  formatUsdPrice: () => "$3,000.00",
  parseUsdToCents: (value: string) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? BigInt(Math.round(parsed * 100)) : null;
  },
  usdCentsToWei: (cents: bigint) => cents * 10n ** 16n,
  weiToUsdCents: (wei: bigint) => wei / 10n ** 16n,
}));

vi.mock("@green-goods/shared/utils/blockchain/address", () => ({
  truncateAddress: (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`,
}));

vi.mock("@green-goods/shared/hooks/auth/useWalletModalOpen", () => ({
  useWalletModal: () => ({ openProfile: vi.fn() }),
}));

vi.mock("@green-goods/shared/hooks/auth/useAuth", () => ({
  useAuth: () => ({ loginWithWallet: mockLoginWithWallet }),
}));

vi.mock("@green-goods/shared/hooks/cookie-jar/useCookieJarDeposit", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    useCookieJarDeposit: () => {
      const [error, setError] = React.useState<Error | null>(null);
      return {
        mutate: (params: unknown, options?: MockMutationOptions) =>
          rejectMutation(
            "Wallet rejected the donation",
            setError,
            mockCookieJarMutate,
            params,
            options
          ),
        reset: () => {
          mockCookieJarReset();
          setError(null);
        },
        error,
      };
    },
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useEthUsdPrice", () => ({
  useEthUsdPrice: () => ({
    hasFeed: true,
    isStale: false,
    priceAnswer: 300000000000n,
    updatedAt: 0,
  }),
}));

vi.mock("@green-goods/shared/hooks/cookie-jar/useGardenCookieJars", () => ({
  useGardenCookieJars: mockJarRead,
}));

vi.mock("@green-goods/shared/hooks/vault/useGardenVaults", () => ({
  useGardenVaults: () => ({
    isLoading: false,
    vaults: [
      {
        asset: TEST_DAI,
        chainId: 42161,
        vaultAddress: TEST_VAULT,
      },
      {
        asset: TEST_WETH,
        chainId: 42161,
        vaultAddress: TEST_VAULT_WETH,
      },
    ],
  }),
}));

vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({
  useUser: () => ({ primaryAddress: authState.primaryAddress }),
}));

vi.mock("@green-goods/shared/hooks/vault/useVaultDeposit", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    useDepositPlan: mockDepositPlan,
    useVaultDeposit: () => {
      const [error, setError] = React.useState<Error | null>(null);
      return {
        mutate: (params: unknown, options?: MockMutationOptions) =>
          rejectMutation(vaultRejection.message, setError, mockVaultMutate, params, options),
        reset: () => {
          mockVaultReset();
          setError(null);
        },
        error,
      };
    },
  };
});

import messages from "@green-goods/shared/i18n/en";
import { PublicFundingCard } from "../../components/Public/PublicFundingCard";

const garden = {
  id: TEST_GARDEN,
  address: TEST_GARDEN,
  name: "Solar Community Garden",
  slug: "solar-community-garden",
  description: "A solar-powered community garden",
  location: "Austin, TX",
  bannerImage: "",
  gardenerCount: 2,
  actionCount: 1,
  lastActivityAt: 1700000000,
  stewards: [],
  evaluators: [],
};

const QUIET_PLAN = {
  signatures: null,
  signatureLine: null,
  isHeld: false,
  isPaused: false,
  unconfirmedIsHeld: false,
  holdFeedback: null,
};

function createCard(intent: "donate" | "endow") {
  return createElement(
    IntlProvider,
    { locale: "en", messages },
    createElement(PublicFundingCard, {
      open: true,
      garden,
      intent,
      onClose: vi.fn(),
    })
  );
}

function renderCard(intent: "donate" | "endow") {
  return render(createCard(intent));
}

describe("PublicFundingCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.primaryAddress = TEST_OWNER;
    vaultRejection.message = "Wallet rejected the endowment";
    mockDepositPlan.mockReturnValue(QUIET_PLAN);
    mockJarRead.mockReturnValue({
      isLoading: false,
      jars: [
        {
          assetAddress: TEST_DAI,
          decimals: 18,
          jarAddress: TEST_COOKIE_JAR,
          minDeposit: 0n,
        },
      ],
    });
  });

  it.each([
    { error: new Error("read failed") },
    { isPaused: true },
    { hasDetailReadFailure: true },
    { hasDecimalsReadFailure: true },
  ])("offers retry for unavailable donation options: %j", async (failure) => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    mockJarRead.mockReturnValue({ jars: [], isLoading: false, refetch, ...failure });
    const user = userEvent.setup();
    renderCard("donate");
    expect(screen.getByText(/couldn’t load payment options/)).toBeInTheDocument();
    expect(screen.queryByText(/no donation fund configured/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(mockCookieJarMutate).not.toHaveBeenCalled();
  });

  it("shows a missing donation fund only after a successful empty read", () => {
    mockJarRead.mockReturnValue({ jars: [], isLoading: false, hasNoJar: true });
    renderCard("donate");
    expect(screen.getByText(/no donation fund configured/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
  });

  it("PUB-012 keeps the donation amount and cannot send when wallet login returns without a connection", async () => {
    authState.primaryAddress = null;
    const user = userEvent.setup();
    renderCard("donate");
    const amount = await screen.findByLabelText("Amount");
    await user.type(amount, "10");
    const connect = screen.getByRole("button", { name: "Connect Wallet" });
    await user.click(connect);
    expect(mockLoginWithWallet).toHaveBeenCalledTimes(1);
    expect(amount).toHaveValue("10");
    expect(connect).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^Donate \$/ })).toBeNull();
    expect(mockCookieJarMutate).not.toHaveBeenCalled();
    expect(mockVaultMutate).not.toHaveBeenCalled();
  });

  it("connects via wallet auth (loginWithWallet), not the bare Openfort modal, when no wallet is connected (PRD-497)", async () => {
    authState.primaryAddress = null;
    const user = userEvent.setup();
    renderCard("endow");

    const connect = await screen.findByRole("button", { name: "Connect Wallet" });
    await user.click(connect);

    expect(mockLoginWithWallet).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["donate", "Contribution to this garden’s shared fund"],
    ["endow", "Longer-term support through an endowment"],
  ] as const)("labels the %s funding path in the card header", (intent, pathLabel) => {
    renderCard(intent);

    expect(screen.getByText(pathLabel)).toBeInTheDocument();
  });

  it.each(["donate", "endow"] as const)("opens %s as a full-width mobile sheet", (intent) => {
    renderCard(intent);

    const panel = document.querySelector('[data-component="PublicFundingCard"]');
    expect(panel).toHaveClass("w-full", "max-w-none", "sm:max-w-md");
    expect(screen.getByRole("dialog")).toHaveClass("items-end", "p-0", "sm:p-4");
    expect(mockCookieJarMutate).not.toHaveBeenCalled();
    expect(mockVaultMutate).not.toHaveBeenCalled();
  });

  it.each([
    ["donate", "Donate $5.00 in DAI", "Wallet rejected the donation", mockCookieJarReset],
    ["endow", "Endow $5.00 in DAI", "Wallet rejected the endowment", mockVaultReset],
  ] as const)("keeps %s inline transaction errors visible until the amount or token changes", async (intent, buttonName, errorMessage, resetMutation) => {
    const user = userEvent.setup();
    renderCard(intent);

    await user.type(await screen.findByLabelText("Amount"), "5");
    await user.click(screen.getByRole("button", { name: buttonName }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Transaction failed");
    expect(alert).toHaveTextContent(errorMessage);
    expect(resetMutation).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Amount"), "1");

    await waitFor(() => {
      expect(resetMutation).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("plans an endowment for the chosen vault and says how many signatures it takes", async () => {
    mockDepositPlan.mockReturnValue({ ...QUIET_PLAN, signatureLine: "2 signatures" });
    const user = userEvent.setup();
    renderCard("endow");

    await user.type(await screen.findByLabelText("Amount"), "5");

    expect(screen.getByText("2 signatures")).toBeInTheDocument();
    expect(mockDepositPlan).toHaveBeenLastCalledWith(
      expect.objectContaining({
        amount: 5n * 10n ** 18n,
        enabled: true,
        target: { kind: "vault", address: TEST_VAULT, asset: TEST_DAI, receiver: TEST_OWNER },
      })
    );
  });

  it("plans a donation for the chosen jar, and pauses it while an earlier one is unknown", async () => {
    mockDepositPlan.mockReturnValue({
      ...QUIET_PLAN,
      isHeld: true,
      isPaused: true,
      holdFeedback: {
        title: "We couldn’t confirm your last deposit.",
        message: "Deposits here are paused.",
        detail: "This jar holds 3 DAI now.",
        hasUnreadValues: false,
        isSettling: false,
        onCheckAgain: vi.fn(),
        onMoveOn: vi.fn(),
      },
    });
    const user = userEvent.setup();
    renderCard("donate");

    await user.type(await screen.findByLabelText("Amount"), "5");

    expect(screen.getByRole("button", { name: "Donate $5.00 in DAI" })).toBeDisabled();
    expect(screen.getByText(/This jar holds 3 DAI now/)).toBeInTheDocument();
    expect(mockDepositPlan).toHaveBeenLastCalledWith(
      expect.objectContaining({
        amount: 5n * 10n ** 18n,
        target: { kind: "jar", address: TEST_COOKIE_JAR, asset: TEST_DAI },
      })
    );
  });

  it("pauses an endowment while an earlier deposit is unknown", async () => {
    mockDepositPlan.mockReturnValue({
      ...QUIET_PLAN,
      isHeld: true,
      isPaused: true,
      holdFeedback: {
        title: "We couldn’t confirm your last deposit.",
        message: "Deposits here are paused.",
        detail: "You have 3 WETH in this vault now.",
        hasUnreadValues: false,
        isSettling: false,
        onCheckAgain: vi.fn(),
        onMoveOn: vi.fn(),
      },
    });
    const user = userEvent.setup();
    renderCard("endow");

    await user.type(await screen.findByLabelText("Amount"), "5");

    expect(screen.getByRole("button", { name: "Endow $5.00 in DAI" })).toBeDisabled();
    expect(screen.getByText(/You have 3 WETH in this vault now/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check Again" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Move On" })).toBeEnabled();
  });

  it("clears the amount when a held deposit proves it landed", async () => {
    const user = userEvent.setup();
    renderCard("endow");
    const amount = await screen.findByLabelText("Amount");
    await user.type(amount, "5");
    expect(amount).toHaveValue("5");

    act(() => mockDepositPlan.mock.lastCall?.[0].onLanded());

    await waitFor(() => expect(amount).toHaveValue(""));
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDisabled();
  });

  it("leaves an unknown outcome to the hold notice on a route that holds it", async () => {
    vaultRejection.message = "unconfirmed";
    mockDepositPlan.mockReturnValue({ ...QUIET_PLAN, unconfirmedIsHeld: true });
    const user = userEvent.setup();
    renderCard("endow");

    await user.type(await screen.findByLabelText("Amount"), "5");
    await user.click(screen.getByRole("button", { name: "Endow $5.00 in DAI" }));

    expect(mockVaultMutate).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("lets a WETH endow supporter toggle the amount between USD and WETH, preserving each entry (PRD-519)", async () => {
    const user = userEvent.setup();
    renderCard("endow");

    // The DAI vault is the default selection — pick WETH to surface the toggle.
    await user.click(await screen.findByRole("button", { name: /Wrapped Ether/ }));

    // USD is the accessible default: a $5 entry reads back in dollars.
    await user.type(screen.getByLabelText("Amount"), "5");
    expect(screen.getByRole("button", { name: "Endow $5.00 in WETH" })).toBeInTheDocument();

    // Toggle to WETH — the field clears to its own buffer until a token amount
    // is entered, then the CTA + USD estimate reflect the typed WETH directly.
    await user.click(screen.getByRole("button", { name: "WETH" }));
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeInTheDocument();

    await user.type(screen.getByLabelText("Amount"), "0.05");
    expect(screen.getByRole("button", { name: "Endow 0.05 in WETH" })).toBeInTheDocument();
    expect(screen.getByTestId("usd-estimate")).toBeInTheDocument();

    // Toggling back restores the preserved USD entry (no lossy conversion).
    await user.click(screen.getByRole("button", { name: "USD" }));
    expect(screen.getByRole("button", { name: "Endow $5.00 in WETH" })).toBeInTheDocument();
  });
});
