/**
 * Campaign Cookie Jar public page tests.
 *
 * @vitest-environment happy-dom
 */

import { MemoryRouter } from "react-router-dom";
import { webcrypto } from "node:crypto";
import { clear, createStore } from "idb-keyval";
import { stewardClaimStorage } from "../../components/Public/stewardClaimStorage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  renderWithProviders as render,
  screen,
  userEvent,
  waitFor,
  within,
} from "../test-utils";

const TEST_JAR = "0x1111111111111111111111111111111111111111" as const;
const TEST_TOKEN = "0x2222222222222222222222222222222222222222" as const;
const TEST_WALLET = "0x3333333333333333333333333333333333333333" as const;

const mockLoginWithWallet = vi.fn();
const loginWithPasskey = vi.fn();
const reconcile = vi.fn();
const cancelWalletWait = vi.fn();
const sendState: Record<string, unknown> = {};
const mockSignOut = vi.fn();
const authMode = vi.hoisted(() => ({
  current: "wallet" as "wallet" | "passkey" | "openfort",
}));
const transfer = vi.fn();
vi.mock("@green-goods/shared/hooks/blockchain/useSendToken", () => ({
  useSendToken: () => ({ mutate: transfer, cancelWalletWait, ...sendState }),
}));
vi.mock("@green-goods/shared/hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => 42161,
}));
const mockClaimMutate = vi.fn();
const mockDepositMutate = vi.fn();
const mockClaimReset = vi.fn();
const mockDepositReset = vi.fn();
const mockUseCampaignCookieJar = vi.fn();
const mockUseCampaignCookieJarCampaigns = vi.fn();
const mockUsePublicGardens = vi.fn();
const mockUseUser = vi.fn();
const mockDepositPlan = vi.fn();
const QUIET_PLAN = {
  signatures: null,
  signatureLine: null,
  isHeld: false,
  isPaused: false,
  unconfirmedIsHeld: false,
  holdFeedback: null,
};
let claimError: Error | null = null;
let depositError: Error | null = null;

const eligibleJar = {
  jarAddress: TEST_JAR,
  assetAddress: TEST_TOKEN,
  balance: 100000000000000000000n,
  decimals: 18,
  symbol: "GOOD",
  fixedAmount: 10000000000000000000n,
  maxWithdrawal: 10000000000000000000n,
  minDeposit: 0n,
  withdrawalInterval: 0n,
  withdrawalType: "fixed",
  accessType: "allowlist",
  oneTimeWithdrawal: true,
  strictPurpose: true,
  isPaused: false,
  isEligible: true,
  canClaimNow: true,
  totalWithdrawn: 0n,
  nextClaimAt: null,
  allowlist: [TEST_WALLET],
  metadata: {
    title: "Earth Week Cookie Jar",
    slug: "earth-week",
    description: "Garden steward rewards for Earth Week.",
    image: "https://cdn.greengoods.app/campaigns/earth-week.webp",
    externalUrl: "https://greengoods.app/cookies?campaign=earth-week",
  },
};

vi.mock("@/components/Public/PublicWalletRuntimeProviders", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@green-goods/shared/hooks/blockchain/useErc20Balance", () => ({
  useErc20Balance: () => ({ data: { formatted: "42", symbol: "GOOD", value: 42_000_000n } }),
}));

vi.mock("@green-goods/shared/components/Alert", async () => {
  return {
    Alert: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

vi.mock("@green-goods/shared/utils/errors/tx-error-classifier", async (original) => ({
  ...(await original<typeof import("@green-goods/shared/utils/errors/tx-error-classifier")>()),
  classifyTxError: (error: Error | null) => ({
    kind: error?.message === "unconfirmed" ? "unconfirmed" : "failed",
    severity: "error",
    rawMessage: error?.message ?? "",
    messageKey: "app.transaction.error.generic",
    titleKey: "app.transaction.error.title",
  }),
  isMeaningfulTxErrorMessage: (message?: string) => Boolean(message),
}));

vi.mock("@green-goods/shared/utils/blockchain/vaults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/utils/blockchain/vaults")>()),
  formatTokenAmount: (value: bigint, decimals = 18) => String(Number(value) / 10 ** decimals),
}));

vi.mock("@green-goods/shared/components/Display/ImageWithFallback", async () => {
  return {
    ImageWithFallback: ({ alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => (
      <img alt={alt} {...props} />
    ),
  };
});

vi.mock("@green-goods/shared/modules/data/ipfs/resolve", () => ({
  resolveIPFSUrl: (url: string) => url,
}));

vi.mock("@green-goods/shared/utils/blockchain/address", () => ({
  truncateAddress: (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`,
}));

vi.mock("@green-goods/shared/components/feedback/TxInlineFeedback", () => ({
  TxHoldFeedback: ({ detail }: { detail: string }) => <p>{detail}</p>,
  TxInlineFeedback: ({
    visible,
    title,
    message,
  }: {
    visible: boolean;
    title: string;
    message: string;
  }) => (visible ? <div role="alert">{`${title}: ${message}`}</div> : null),
}));

vi.mock("@green-goods/shared/hooks/ui/useInViewReveal", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    useInViewReveal: () => ({ ref: React.createRef<HTMLElement>(), revealed: true }),
  };
});

const requestSignInCode = vi.fn();
const loginWithCode = vi.fn();
vi.mock("@green-goods/shared/hooks/auth/useAuth", () => ({
  useAuth: () => ({
    requestSignInCode,
    loginWithPasskey,
    loginWithCode,
    isAuthenticating: false,
    loginWithWallet: mockLoginWithWallet,
    signOut: mockSignOut,
    authMode: authMode.current,
  }),
}));

vi.mock("@green-goods/shared/hooks/cookie-jar/useCampaignCookieJar", () => ({
  useCampaignCookieJar: (jarAddress: string) => mockUseCampaignCookieJar(jarAddress),
  useCampaignCookieJarDeposit: () => ({
    mutate: mockDepositMutate,
    isPending: false,
    error: depositError,
    reset: mockDepositReset,
  }),
  useCampaignCookieJarWithdraw: () => ({
    reconcile,
    mutate: mockClaimMutate,
    isPending: false,
    error: claimError,
    reset: mockClaimReset,
  }),
}));

vi.mock("@green-goods/shared/hooks/vault/useVaultDeposit", () => ({
  useDepositPlan: (...args: unknown[]) => mockDepositPlan(...args),
}));

vi.mock("@green-goods/shared/hooks/cookie-jar/useCampaignCookieJarCampaigns", () => ({
  useCampaignCookieJarCampaigns: () => mockUseCampaignCookieJarCampaigns(),
}));

vi.mock("@green-goods/shared/hooks/public/usePublicGardens", () => ({
  usePublicGardens: () => mockUsePublicGardens(),
}));

vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({
  useUser: () => mockUseUser(),
}));

vi.mock("@green-goods/shared/components/feedback/TransactionSuccessAffordance", () => ({
  TransactionSuccessAffordance: () => null,
}));

import CookiesPage from "../../views/Public/Cookies";

// Another tab records the receipt after IndexedDB returned our older snapshot.
function whileOpeningSnapshot(write: () => Promise<void>) {
  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  return vi.spyOn(crypto.subtle, "decrypt").mockImplementationOnce(async (...args) => {
    const result = await decrypt(...args);
    await write();
    return result;
  });
}

function pageAt(path = `/cookies?jar=${TEST_JAR}`) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <CookiesPage />
    </MemoryRouter>
  );
}

function renderPage(path?: string) {
  return render(pageAt(path));
}

describe("CookiesPage", () => {
  beforeEach(async () => {
    await clear(createStore("gg-weekly-claims-v3", "claims"));
    vi.stubGlobal("crypto", webcrypto);
    for (const key of Object.keys(sendState)) delete sendState[key];
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    mockDepositPlan.mockReturnValue(QUIET_PLAN);
    claimError = null;
    depositError = null;
    mockUseUser.mockReturnValue({ primaryAddress: TEST_WALLET });
    mockUsePublicGardens.mockReturnValue({ data: [], isLoading: false });
    mockUseCampaignCookieJarCampaigns.mockReturnValue({
      campaigns: [
        {
          address: TEST_JAR,
          jarAddress: TEST_JAR,
          slug: "earth-week",
          label: "Earth Week",
          title: "Earth Week",
          metadata: null,
          rawMetadata: "",
          source: "indexed",
        },
      ],
      indexedCampaigns: [],
      fallbackCampaigns: [],
      isLoading: false,
      isFallback: false,
      error: null,
    });
    mockUseCampaignCookieJar.mockReturnValue({
      jar: eligibleJar,
      isLoading: false,
      error: null,
      hasDetailReadFailure: false,
    });
    mockClaimMutate.mockImplementation((_params, options) => options?.onSuccess?.());
    mockDepositMutate.mockImplementation((_params, options) => options?.onSuccess?.());
  });

  it("asks for the existing username on a fresh passkey device", async () => {
    mockUseUser.mockReturnValue({ primaryAddress: undefined });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Continue with Passkey" }));
    await user.type(screen.getByLabelText("Username or ENS handle"), "steward");
    await user.click(screen.getByRole("button", { name: "Continue with Passkey" }));
    expect(loginWithPasskey).toHaveBeenCalledWith("steward");
  });
  it("signs in by email without sending a steward to a wallet", async () => {
    vi.stubEnv("VITE_OPENFORT_SIGN_IN_ENABLED", "true");
    vi.stubEnv("VITE_OPENFORT_PUBLISHABLE_KEY", "test");
    vi.stubEnv("VITE_OPENFORT_SHIELD_PUBLISHABLE_KEY", "test");
    mockUseUser.mockReturnValue({ primaryAddress: undefined });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Sign in with Email" }));
    await user.type(screen.getByLabelText("Email"), "pilot@example.org");
    await user.click(screen.getByRole("button", { name: "Send Code" }));
    expect(requestSignInCode).toHaveBeenCalledWith("pilot@example.org");
    await user.type(await screen.findByLabelText("Sign-in code"), "123456");
    await user.click(screen.getByRole("button", { name: "Sign In" }));
    expect(loginWithCode).toHaveBeenCalledWith("pilot@example.org", "123456");
    expect(mockLoginWithWallet).not.toHaveBeenCalled();
  });
  it("offers email, passkey and wallet sign-in for a weekly jar", async () => {
    vi.stubEnv("VITE_OPENFORT_SIGN_IN_ENABLED", "true");
    vi.stubEnv("VITE_OPENFORT_PUBLISHABLE_KEY", "test");
    vi.stubEnv("VITE_OPENFORT_SHIELD_PUBLISHABLE_KEY", "test");
    weeklyJar();
    mockUseUser.mockReturnValue({ primaryAddress: undefined });
    renderPage();
    expect(await screen.findByRole("button", { name: "Sign in with Email" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Continue with Passkey" })).toBeEnabled();
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in with a Wallet" }));
    expect(mockLoginWithWallet).toHaveBeenCalledTimes(1);
  });

  it("offers contextual wallet actions inside each jar", async () => {
    const user = userEvent.setup();
    mockUseUser.mockReturnValue({ primaryAddress: undefined });

    renderPage();

    // Settle the real lazy module before asserting the loaded card, not its fallback.
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    expect(
      screen.getByRole("heading", {
        name: /Shared cookie jars for seasonal campaign work/i,
        level: 1,
      })
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Connect a wallet to check claim access and add funds/i)
    ).toBeInTheDocument();
    const card = await screen.findByRole("article", { name: "Earth Week Cookie Jar" });
    expect(screen.queryByRole("button", { name: "Connect Wallet" })).toBeNull();

    await user.click(within(card).getByRole("button", { name: "Check claim access" }));
    expect(mockLoginWithWallet).toHaveBeenCalledTimes(1);
    await user.click(within(card).getByRole("button", { name: "Add funds" }));
    expect(mockLoginWithWallet).toHaveBeenCalledTimes(2);
  });

  it("does not offer wallet actions when a listed jar cannot be read", async () => {
    mockUseUser.mockReturnValue({ primaryAddress: undefined });
    mockUseCampaignCookieJar.mockReturnValue({
      jar: null,
      isLoading: false,
      error: new Error("read failed"),
      hasDetailReadFailure: true,
    });

    renderPage("/cookies");

    expect(await screen.findByText(/This cookie jar could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check claim access" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add funds" })).toBeNull();
  });

  // PUB-041: Disconnect ends the wallet session it names, instead of opening wallet management.
  it("disconnects the connected wallet from its status line", async () => {
    const user = userEvent.setup();
    renderPage("/cookies");
    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  // A passkey account is the whole app's session: this page never signs it out.
  it("offers no Disconnect to a passkey account", async () => {
    authMode.current = "passkey";
    try {
      renderPage("/cookies");
      expect(await screen.findByText(/Connected as/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    } finally {
      authMode.current = "wallet";
    }
  });

  it("shows public cookie jars without requiring an explore action", async () => {
    renderPage("/cookies");

    expect(screen.queryByRole("button", { name: "Explore Cookie Jars" })).toBeNull();
    expect(
      await screen.findByRole("article", { name: "Earth Week Cookie Jar" })
    ).toBeInTheDocument();
  });

  it("uses editorial record skeletons while the campaign list loads", async () => {
    mockUseCampaignCookieJarCampaigns.mockReturnValue({
      campaigns: [],
      indexedCampaigns: [],
      fallbackCampaigns: [],
      isLoading: true,
      isFallback: false,
      error: null,
    });

    const { container } = renderPage("/cookies");

    await waitFor(() => {
      expect(container.querySelectorAll("[data-editorial-skeleton]").length).toBeGreaterThanOrEqual(
        3
      );
    });
    expect(container.querySelector(".animate-pulse")).toBeNull();
    const cards = container.querySelectorAll("[data-editorial-skeleton-layout='cookie-jar']");
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(
        card.querySelector("[data-editorial-skeleton-layout='jar-actions']")
      ).toBeInTheDocument();
      expect(card.querySelectorAll("[data-skeleton-action]")).toHaveLength(2);
      expect(card).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("reserves the inline claim and deposit layout while a listed jar loads", async () => {
    mockUseCampaignCookieJar.mockReturnValue({ jar: null, isLoading: true, error: null });
    renderPage("/cookies");

    const card = await screen.findByRole("article", { name: "Earth Week" });
    expect(
      card.querySelector("[data-editorial-skeleton-layout='jar-actions']")
    ).toBeInTheDocument();
    expect(card.querySelectorAll("[data-skeleton-action]")).toHaveLength(2);
    expect(within(card).queryByRole("button")).toBeNull();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function weeklyJar() {
    mockUseCampaignCookieJar.mockReturnValue({
      jar: {
        ...eligibleJar,
        assetAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
        decimals: 6,
        symbol: "USDC",
        fixedAmount: 24_000_000n,
        withdrawalInterval: 604800n,
        oneTimeWithdrawal: false,
        metadata: { ...eligibleJar.metadata, operatorPolicy: "weekly-stewards" },
      },
      isLoading: false,
      error: null,
    });
  }

  it.each([
    { isLoading: true },
    { hasMetadataReadFailure: true },
    { moduleConfigured: false },
  ])("does not offer an ordinary claim with unresolved weekly metadata (%j)", async (state) => {
    weeklyJar();
    const data = mockUseCampaignCookieJar();
    mockUseCampaignCookieJar.mockReturnValue({
      ...data,
      ...state,
      jar: { ...data.jar, withdrawalInterval: 0n, metadata: null },
    });
    renderPage();
    await screen.findByRole("article");
    expect(screen.queryByRole("button", { name: "Claim Cookie" })).toBeNull();
  });

  it.each([
    { withdrawalType: "variable" },
    { oneTimeWithdrawal: true },
  ])("keeps ordinary jar actions when metadata fails (%j)", async (shape) => {
    mockUseCampaignCookieJar.mockReturnValue({
      jar: { ...eligibleJar, ...shape, metadata: null },
      isLoading: false,
      hasMetadataReadFailure: true,
    });
    renderPage();
    expect(await screen.findByLabelText("Deposit amount")).toBeVisible();
  });

  it("does not take over an unrelated direct-link fixed weekly jar", async () => {
    weeklyJar();
    const data = mockUseCampaignCookieJar();
    mockUseCampaignCookieJar.mockReturnValue({ ...data, jar: { ...data.jar, metadata: null } });
    renderPage();
    expect(await screen.findByRole("button", { name: "Claim Cookie" })).toBeVisible();
  });
  it("shows when the next weekly claim opens instead of a claim button", async () => {
    const opensAt = new Date("2030-01-08T12:00:00Z");
    weeklyJar();
    const data = mockUseCampaignCookieJar();
    mockUseCampaignCookieJar.mockReturnValue({
      ...data,
      jar: {
        ...data.jar,
        totalWithdrawn: 24_000_000n,
        canClaimNow: false,
        nextClaimAt: opensAt.getTime() / 1000,
      },
    });
    renderPage();
    // The page shows the steward's local date: Jan 8 in UTC, already Jan 9 in Auckland.
    const localDate = `Jan ${opensAt.getDate()}, 2030`;
    expect(
      await screen.findByText(`Next claim window opens at ${localDate}`, { exact: false })
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start claim" })).toBeNull();
  });
  it("explains a partly funded jar rather than promising an unavailable claim", async () => {
    weeklyJar();
    const data = mockUseCampaignCookieJar();
    mockUseCampaignCookieJar.mockReturnValue({
      ...data,
      jar: { ...data.jar, balance: 16_000_000n, canClaimNow: false },
    });
    renderPage();
    expect(await screen.findByText(/needs funds before claims/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start claim" })).toBeNull();
  });
  it.each([
    "automatic",
    "manual",
  ])("recovers a replacement after a reload without a second claim (%s)", async (mode) => {
    weeklyJar();
    const scope = stewardClaimStorage(42161, TEST_JAR, TEST_WALLET);
    const reflection = {
      nonce: "b".repeat(32),
      story: "Private week",
      communityNeeds: 10,
      existingPlans: 10,
      unexpectedChallenges: 10,
      connecting: 10,
      practical: 10,
      sharing: 10,
      progress: 3,
    };
    const hash = "0x1234" as const;
    await scope.checkpoint({ reflection, payment: null });
    await scope.checkpoint({
      reflection,
      payment: {
        hash,
        sponsored: true,
        confirmation: "pending",
        broadcastReference: { kind: "user-operation", hash },
      },
    });
    expect(await stewardClaimStorage(42161, TEST_JAR, TEST_TOKEN).readPayment()).toBeNull();
    const otherTab = stewardClaimStorage(42161, TEST_JAR, TEST_WALLET);
    await scope.draft({
      story: reflection.story,
      step: 3,
      mode: "text",
      recording: null,
      priorities: null,
      topic: null,
      progress: 3,
    });
    await otherTab.clear("a".repeat(32), true);
    expect((await scope.readDraft())?.story).toBe(reflection.story);
    expect((await scope.readPayment())?.payment?.hash).toBe(hash);
    reconcile
      .mockResolvedValueOnce({ status: "unresolved" })
      .mockResolvedValueOnce({ status: "confirmed", transactionHash: "0x123" });
    const post = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal("fetch", post);
    const user = userEvent.setup();
    const page = renderPage();
    await user.click(await screen.findByRole("button", { name: "Resume claim" }));
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(post).not.toHaveBeenCalled();
    const manual = "0x" + "1".repeat(64);
    const recovery = await screen.findByLabelText(/transaction hash to recover/i);
    expect(screen.queryByText(/Return to draft/)).toBeNull();
    if (mode === "manual") await user.type(recovery, manual);
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    if (mode === "automatic") {
      expect((await scope.readPayment())?.payment).toEqual({ hash: "0x123", sponsored: true });
      page.unmount();
      renderPage();
      await user.click(await screen.findByRole("button", { name: "Resume claim" }));
    } else {
      expect((await scope.readPayment())?.payment?.hash).toBe(hash);
    }
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/Your reflection is saved/)).toBeVisible();
    expect(mockClaimMutate).not.toHaveBeenCalled();
    expect(JSON.parse(post.mock.calls[1][1].body)).toMatchObject({
      txHash: mode === "manual" ? manual : "0x123",
      reflection,
    });
    expect(await scope.readPayment()).toBeNull();
    expect(await scope.readDraft()).toBeNull();
    // The other tab was still waiting for this same receipt during delivery.
    await scope.draft({
      story: "Next week",
      step: 0,
      mode: "text",
      recording: null,
      priorities: null,
      topic: null,
      progress: null,
    });
    await expect(
      otherTab.checkpoint({ reflection, payment: { hash, sponsored: true } })
    ).rejects.toThrow(/no longer active/i);
    await otherTab.clear(reflection.nonce, true);
    expect((await scope.readDraft())?.story).toBe("Next week");
    expect(await scope.readPayment()).toBeNull();
  });
  it.each([
    "paid",
    "released",
  ])("rechecks a lost wallet response after another tab has %s the reservation", async (change) => {
    weeklyJar();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ready: true })));
    mockClaimMutate.mockImplementationOnce((params, opts) => {
      params.onWalletRequest?.();
      void opts.onError(new DOMException("Connection closed", "AbortError"));
    });
    const scope = stewardClaimStorage(42161, TEST_JAR, TEST_WALLET);
    await scope.draft({
      step: 3,
      mode: "text",
      story: "Recovery",
      recording: null,
      priorities: [10, 10, 10],
      topic: [10, 10, 10],
      progress: 6,
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Resume claim" }));
    await user.click(await screen.findByRole("button", { name: "Claim 24 USDC" }));
    expect(await screen.findByText(/transaction hash to recover/i)).toBeVisible();
    expect(await scope.readPayment()).toMatchObject({
      payment: null,
      reflection: { story: "Recovery" },
    });
    expect(screen.queryByRole("button", { name: "Claim 24 USDC" })).toBeNull();
    const pending = await scope.readPayment();
    const release = () => screen.getByRole("button", { name: /Return to draft/ });
    const failure = vi
      .spyOn(crypto.subtle, "decrypt")
      .mockRejectedValueOnce(new Error("storage unavailable"));
    try {
      await user.click(release());
      expect(await screen.findByRole("alert")).toHaveTextContent(/return to your draft/i);
      expect(release()).toBeEnabled();
      expect(await scope.readPayment()).toMatchObject({ payment: null });
    } finally {
      failure.mockRestore();
    }
    if (change === "released") {
      expect(await scope.releaseUnpaid(pending!.reflection.nonce)).toBe(true);
      await user.click(release());
      expect(await screen.findByRole("button", { name: "Claim 24 USDC" })).toBeEnabled();
      expect(mockClaimMutate).toHaveBeenCalledTimes(1);
      expect(await scope.readPayment()).toBeNull();
      return;
    }
    const race = whileOpeningSnapshot(async () => {
      await scope.checkpoint({ ...pending!, payment: { hash: "0x123", sponsored: false } });
    });
    try {
      await user.click(release());
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /Return to draft/ })).toBeNull()
      );
      expect((await scope.readPayment())?.payment?.hash).toBe("0x123");
      expect(screen.queryByRole("button", { name: "Claim 24 USDC" })).toBeNull();
    } finally {
      race.mockRestore();
    }
  });
  it("keeps the story private and retries only the reflection after a weekly payout", async () => {
    weeklyJar();
    mockClaimMutate.mockImplementationOnce(() => {});
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ready: true }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    const page = renderPage();
    const next = () => screen.getByRole("button", { name: "Next" });
    await user.click(await screen.findByRole("button", { name: "Start claim" }));
    expect(screen.getByRole("dialog", { name: /Weekly claim/ })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Type instead" }));
    expect(next()).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Your story" }), "The beans sprouted");
    await user.click(next());
    expect(next()).toBeDisabled();
    expect(
      screen.getByRole("heading", { name: "What guided your priorities this week?" })
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Community needs" }));
    const triangle = screen.getByRole("button", { name: "Place a dot in the triangle" });
    triangle.focus();
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Resume claim" }));
    expect(screen.getByText(/Community needs 87%/)).toBeInTheDocument();
    await user.click(next());
    expect(next()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Equal mix" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText(/Community needs 87%/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Equal mix" }));
    await user.click(next());
    expect(screen.getByRole("button", { name: "Equal mix" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await user.click(next());
    const button = screen.getByRole("button", { name: "Claim 24 USDC" });
    expect(button).toBeDisabled();
    const slider = screen.getByRole("slider");
    slider.focus();
    expect(button).toBeDisabled();
    await user.keyboard("{Enter}");
    expect(button).toBeEnabled();
    fireEvent.input(slider, { target: { value: "0" } });
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Resume claim" }));
    expect(screen.getByRole("slider")).toHaveValue("0");
    expect(fetch).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Claim 24 USDC" }));
    await waitFor(() => expect(mockClaimMutate).toHaveBeenCalledTimes(1));
    const [request, options] = mockClaimMutate.mock.calls[0];
    expect(request.purpose).toMatch(/^Steward v3 [a-f0-9]{64}$/);
    expect(request.amount).toBe(24_000_000n);
    act(() => options.onSuccess("0x123"));
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/Your reflection is saved/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume claim" })).toBeNull();
    expect(mockClaimMutate).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[1][1].body).toEqual(fetch.mock.calls[2][1].body);
    expect(JSON.parse(fetch.mock.calls[2][1].body).reflection).toMatchObject({
      story: "The beans sprouted",
      progress: 0,
      communityNeeds: 10,
      existingPlans: 10,
      unexpectedChallenges: 10,
      practical: 10,
      connecting: 10,
      sharing: 10,
    });
    const state = mockUseCampaignCookieJar();
    function refresh(canClaimNow: boolean) {
      mockUseCampaignCookieJar.mockReturnValue({ ...state, jar: { ...state.jar, canClaimNow } });
      page.rerender(
        <MemoryRouter initialEntries={[`/cookies?jar=${TEST_JAR}`]}>
          <CookiesPage />
        </MemoryRouter>
      );
    }
    expect(screen.queryByRole("button", { name: "Start claim" })).toBeNull();
    refresh(false);
    refresh(true);
    await user.click(await screen.findByRole("button", { name: "Start claim" }));
    expect(screen.getByRole("button", { name: "Record my story" })).toBeVisible();
    expect(mockClaimMutate).toHaveBeenCalledTimes(1);
  });

  it("offers a typed story if the steward declines the microphone", async () => {
    weeklyJar();
    const user = userEvent.setup();
    vi.stubGlobal("MediaRecorder", class {});
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    try {
      renderPage();
      await user.click(await screen.findByRole("button", { name: "Start claim" }));
      await user.click(await screen.findByRole("button", { name: "Record my story" }));
      expect(await screen.findByText(/Check your microphone/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Type instead" }));
      await user.type(
        screen.getByRole("textbox", { name: "Your story" }),
        "We met a new volunteer"
      );
      expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
      expect(mockClaimMutate).not.toHaveBeenCalled();
    } finally {
      if (descriptor) Object.defineProperty(navigator, "mediaDevices", descriptor);
      else Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });

  it("preserves other answers after discarding a recording, including zero progress", async () => {
    const storage = stewardClaimStorage(42161, TEST_JAR, TEST_WALLET);
    const draft = {
      story: "",
      mode: "voice",
      recording: null,
      step: 0,
      priorities: [10, 10, 10],
      topic: [10, 10, 10],
      progress: 0,
    } as const;
    await storage.draft({ ...draft, priorities: [10, 10, 10], topic: [10, 10, 10] });
    expect(await storage.readDraft()).toEqual(draft);
    await storage.draft({ ...draft, priorities: null, topic: null });
    expect((await storage.readDraft())?.progress).toBe(0);
  });
  it("keeps a voice note local until a successful withdrawal and submits the recording once", async () => {
    weeklyJar();
    mockClaimMutate.mockImplementationOnce(() => {});
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ready: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const stopTrack = vi.fn();
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }),
      },
    });
    const bytes = Uint8Array.of(0, 0, 0, 24, 102, 116, 121, 112, 77, 52, 65, 32);
    vi.stubGlobal(
      "MediaRecorder",
      class {
        static isTypeSupported(type: string) {
          return type === "audio/mp4";
        }
        state = "inactive";
        ondataavailable?: (event: { data: Blob }) => void;
        onstop?: () => void;
        start() {
          this.state = "recording";
        }
        stop() {
          this.state = "inactive";
          this.ondataavailable?.({ data: new Blob([bytes]) });
          this.onstop?.();
        }
      }
    );
    try {
      const user = userEvent.setup();
      renderPage();
      const click = async (name: string | RegExp) =>
        user.click(await screen.findByRole("button", { name }));
      await click("Start claim");
      await click("Record my story");
      await screen.findByRole("button", { name: /Stop recording/ });
      await click("Close");
      await click("Resume claim");
      expect(await screen.findByRole("button", { name: "Discard recording" })).toBeVisible();
      expect(stopTrack).toHaveBeenCalledTimes(1);
      const scope = stewardClaimStorage(42161, TEST_JAR, TEST_WALLET);
      await waitFor(async () => expect((await scope.readDraft())?.recording).toBeTruthy());
      await click("Discard recording");
      await waitFor(async () => expect(await scope.readDraft()).toBeNull());
      await click("Record my story");
      await click(/Stop recording/);
      await screen.findByRole("button", { name: "Discard recording" });
      await click("Next");
      await click("Existing plans");
      await click("Next");
      await click("Documenting and sharing results");
      await click("Close");
      await click("Resume claim");
      expect(
        screen.getByRole("button", { name: "Documenting and sharing results" })
      ).toHaveAttribute("aria-pressed", "true");
      await click("Next");
      fireEvent.input(screen.getByRole("slider"), { target: { value: "7" } });
      expect(fetch).not.toHaveBeenCalled();
      await click("Claim 24 USDC");
      await waitFor(() => expect(mockClaimMutate).toHaveBeenCalledTimes(1));
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ check: true, jar: TEST_JAR });
      act(() => mockClaimMutate.mock.calls[0][1].onSuccess("0x123"));
      expect(await screen.findByText(/Your reflection is saved/)).toBeVisible();
      const form = fetch.mock.calls[1][1].body as FormData;
      expect(JSON.parse(String(form.get("submission"))).reflection).toMatchObject({
        audio: { mime: "audio/mp4" },
        story: "",
        existingPlans: 30,
        sharing: 30,
        progress: 7,
      });
      expect(new Uint8Array(await (form.get("audio") as File).arrayBuffer())).toEqual(bytes);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      if (descriptor) Object.defineProperty(navigator, "mediaDevices", descriptor);
      else Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });

  it.each([
    ["wallet", "Confirm in your wallet"],
    ["confirming", "Confirming…"],
  ])("shows the live %s step", async (notice, label) => {
    weeklyJar();
    Object.assign(sendState, { notice, isPending: true });
    renderPage();
    await userEvent.setup().click(await screen.findByText("Send USDC to a wallet or exchange"));
    expect(screen.getByText(label)).toBeVisible();
  });
  it("explains excess precision for USDC", async () => {
    weeklyJar();
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText("Send USDC to a wallet or exchange"));
    const input = screen.getByDisplayValue("24");
    await user.type(input, ".0000001");
    expect(await screen.findByText("Too many decimal places")).toBeVisible();
    expect(input).toHaveAttribute("aria-invalid", "true");
  });
  it("holds a stopped wallet request even when the wallet could still approve it", async () => {
    weeklyJar();
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText("Send USDC to a wallet or exchange"));
    await user.type(screen.getByLabelText("Arbitrum One deposit address"), TEST_TOKEN);
    await user.click(screen.getByRole("button", { name: "Review" }));
    Object.assign(sendState, {
      notice: "stopped",
      error: Object.assign(new Error(), { name: "WalletAnswerAbandonedError" }),
    });
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText(/Stopped waiting/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm Send" })).toBeNull();
  });
  it("does not say an unconfirmed transfer was sent", async () => {
    weeklyJar();
    Object.assign(sendState, { isSuccess: true, data: { confirmation: "pending" } });
    renderPage();
    await userEvent.setup().click(await screen.findByText("Send USDC to a wallet or exchange"));
    expect(screen.getByText(/Confirming is taking longer/)).toBeVisible();
    expect(screen.queryByText("USDC sent on Arbitrum One.")).toBeNull();
  });
  it("keeps the reviewed intent when a wallet connection closes and the page reloads", async () => {
    weeklyJar();
    const user = userEvent.setup();
    const page = renderPage();
    const expand = async () =>
      user.click(await screen.findByText("Send USDC to a wallet or exchange"));
    await expand();
    await user.type(screen.getByLabelText("Arbitrum One deposit address"), TEST_TOKEN);
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(screen.getByRole("button", { name: "Confirm Send" }));
    const [request, callbacks] = transfer.mock.calls[0];
    await act(async () => {
      await request.hold.record();
      callbacks.onError?.(new DOMException("Connection closed", "AbortError"));
    });
    expect(await screen.findByText(/haven’t confirmed/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm Send" })).toBeNull();
    page.unmount();
    renderPage();
    await expand();
    expect(await screen.findByText(/haven’t confirmed/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
    expect(transfer).toHaveBeenCalledTimes(1);
    const race = whileOpeningSnapshot(() =>
      request.hold.record({ kind: "transaction", hash: "0x123" })
    );
    reconcile.mockReset().mockResolvedValue({ status: "unresolved" });
    try {
      await user.click(screen.getByRole("button", { name: /I checked my wallet/ }));
      expect(await screen.findByRole("button", { name: "Check transfer" })).toBeVisible();
      await waitFor(() =>
        expect(reconcile).toHaveBeenCalledWith(expect.objectContaining({ hash: "0x123" }))
      );
      expect(transfer).toHaveBeenCalledTimes(1);
    } finally {
      race.mockRestore();
    }
  });
  it("requires a separate review before sending Arbitrum USDC outside Green Goods", async () => {
    weeklyJar();
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText("Send USDC to a wallet or exchange"));
    const input = screen.getByLabelText("Arbitrum One deposit address");
    await user.type(input, TEST_WALLET);
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
    await user.clear(input);
    await user.type(input, TEST_TOKEN);
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(transfer).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm Send" }));
    expect(transfer).toHaveBeenCalledWith(
      expect.objectContaining({
        token: expect.objectContaining({ chainId: 42161, symbol: "USDC" }),
        amount: 24_000_000n,
        to: TEST_TOKEN,
      }),
      expect.anything()
    );
  });

  it("an email steward reviews and confirms an Arbitrum USDC transfer to a wallet or exchange", async () => {
    vi.stubEnv("VITE_OPENFORT_SIGN_IN_ENABLED", "true");
    vi.stubEnv("VITE_OPENFORT_PUBLISHABLE_KEY", "test");
    vi.stubEnv("VITE_OPENFORT_SHIELD_PUBLISHABLE_KEY", "test");
    weeklyJar();
    mockUseUser.mockReturnValue({ primaryAddress: undefined });
    // An email session is "openfort" mode, and its address is the account it opens.
    loginWithCode.mockImplementationOnce(async () => {
      authMode.current = "openfort";
      mockUseUser.mockReturnValue({ primaryAddress: TEST_WALLET });
    });
    const destination = "0x4444444444444444444444444444444444444444";
    const disclosure = "Send USDC to a wallet or exchange";
    const user = userEvent.setup();
    const page = renderPage();
    // The mocked hooks hold no React state, so a change in them needs a render to show.
    const showMockedState = () => page.rerender(pageAt());
    try {
      await user.click(await screen.findByRole("button", { name: "Sign in with Email" }));
      await user.type(screen.getByLabelText("Email"), "pilot@example.org");
      await user.click(screen.getByRole("button", { name: "Send Code" }));
      await user.type(await screen.findByLabelText("Sign-in code"), "123456");
      expect(screen.queryByText(disclosure)).toBeNull();
      await user.click(screen.getByRole("button", { name: "Sign In" }));
      expect(loginWithCode).toHaveBeenCalledWith("pilot@example.org", "123456");
      showMockedState();

      await user.click(await screen.findByText(disclosure));
      expect(screen.queryByLabelText("Sign-in code")).toBeNull();
      expect(screen.getByText(/Only use a USDC deposit address on Arbitrum One/)).toBeVisible();
      await user.type(screen.getByLabelText("Arbitrum One deposit address"), destination);
      expect(screen.queryByRole("button", { name: "Confirm Send" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Review" }));
      expect(screen.getByText(`Send 24 USDC to ${destination}?`)).toBeVisible();
      expect(transfer).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Confirm Send" }));
      const [request, callbacks] = transfer.mock.calls[0];
      expect(request).toMatchObject({
        token: { chainId: 42161, symbol: "USDC" },
        amount: 24_000_000n,
        to: destination,
      });

      // The network accepts the operation, then confirms it.
      Object.assign(sendState, { notice: "confirming", isPending: true });
      await act(() => request.hold.record({ kind: "user-operation", hash: "0x123" }));
      expect(screen.getByText("Confirming…")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Confirm Send" })).toBeNull();
      expect(screen.queryByText("USDC sent on Arbitrum One.")).toBeNull();
      const data = { hash: "0x123", sponsored: true };
      Object.assign(sendState, { notice: null, isPending: false, isSuccess: true, data });
      act(() => callbacks.onSuccess(data));
      expect(await screen.findByText("USDC sent on Arbitrum One.")).toBeVisible();
      expect(screen.queryByRole("button", { name: /^(Review|Confirm Send)$/ })).toBeNull();
      expect(transfer).toHaveBeenCalledTimes(1);
      expect(mockLoginWithWallet).not.toHaveBeenCalled();
    } finally {
      authMode.current = "wallet";
    }
  });

  it("claims a fixed cookie amount for an eligible wallet", async () => {
    const user = userEvent.setup();

    renderPage();

    await user.click(await screen.findByRole("button", { name: "Claim Cookie" }));

    expect(mockClaimMutate).toHaveBeenCalledWith(
      {
        jarAddress: TEST_JAR,
        amount: 10000000000000000000n,
        purpose: "Green Goods campaign cookie claim",
      },
      expect.any(Object)
    );
    expect(mockClaimMutate.mock.calls[0]?.[0].purpose.length).toBeGreaterThanOrEqual(27);
  });

  it("resolves campaign aliases from the indexed campaign list", async () => {
    renderPage("/cookies?campaign=earth-week");

    expect((await screen.findAllByText("Earth Week Cookie Jar")).length).toBeGreaterThan(0);
    expect(mockUseCampaignCookieJar).toHaveBeenCalledWith(TEST_JAR);
    await waitFor(() =>
      expect(screen.getByRole("article", { name: "Earth Week Cookie Jar" })).toHaveFocus()
    );
  });

  it("renders campaign image and description metadata", async () => {
    renderPage();

    expect(
      (await screen.findAllByText("Garden steward rewards for Earth Week.")).length
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("img", { name: "Earth Week Cookie Jar campaign artwork" })
    ).toHaveAttribute("src", "https://cdn.greengoods.app/campaigns/earth-week.webp");
    expect(screen.getByRole("link", { name: "Campaign page" })).toHaveAttribute(
      "href",
      "https://greengoods.app/cookies?campaign=earth-week"
    );
  });

  it("renders configured campaign jars with inline actions instead of a dialog", async () => {
    renderPage("/cookies");

    expect(await screen.findByRole("heading", { name: /Seasonal jars/i }));
    const card = await screen.findByRole("article", { name: "Earth Week Cookie Jar" });

    expect(within(card).getByRole("button", { name: "Claim Cookie" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Deposit" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Claim Cookie" })).toHaveAttribute(
      "data-emphasis",
      "primary"
    );
    expect(within(card).getByRole("button", { name: "Deposit" })).toHaveAttribute(
      "data-emphasis",
      "secondary"
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("submits a smaller variable claim when the jar balance is below max withdrawal", async () => {
    const user = userEvent.setup();
    mockUseCampaignCookieJar.mockReturnValue({
      jar: {
        ...eligibleJar,
        balance: 5000000000000000000n,
        fixedAmount: 0n,
        maxWithdrawal: 100000000000000000000n,
        withdrawalType: "variable",
        canClaimNow: true,
      },
      isLoading: false,
      error: null,
      hasDetailReadFailure: false,
    });

    renderPage();

    await user.type(await screen.findByLabelText("Amount to claim"), "3");
    await user.click(screen.getByRole("button", { name: "Claim Cookie" }));

    expect(mockClaimMutate).toHaveBeenCalledWith(
      {
        jarAddress: TEST_JAR,
        amount: 3000000000000000000n,
        purpose: "Green Goods campaign cookie claim",
      },
      expect.any(Object)
    );
    expect(mockClaimMutate.mock.calls[0]?.[0].purpose.length).toBeGreaterThanOrEqual(27);
  });

  it("keeps the claim action disabled for an ineligible wallet", async () => {
    mockUseCampaignCookieJar.mockReturnValue({
      jar: { ...eligibleJar, isEligible: false, canClaimNow: false },
      isLoading: false,
      error: null,
      hasDetailReadFailure: false,
    });

    renderPage();

    expect(await screen.findByText(/wallet is not on the list yet/i));
    expect(screen.getByRole("button", { name: "Claim Cookie" })).toBeDisabled();
  });

  it.each([
    [{ isPaused: true, isEligible: false }, /Claims are paused/],
    [{ isEligible: false, balance: 0n }, /wallet is not on the list yet/],
    [{ balance: 0n, totalWithdrawn: 1n }, /needs funds before claims/],
    [{ totalWithdrawn: 1n, nextClaimAt: 1700000000 }, /already claimed from this jar/],
  ])("preserves the claim notice priority for case %#", async (state, notice) => {
    mockUseCampaignCookieJar.mockReturnValue({
      jar: { ...eligibleJar, ...state },
      isLoading: false,
      error: null,
    });
    renderPage("/cookies");
    expect(await screen.findByText(notice)).toBeInTheDocument();
  });

  it("announces and clears precision errors through the real amount input without submitting", async () => {
    const user = userEvent.setup();
    mockUseCampaignCookieJar.mockReturnValue({
      jar: { ...eligibleJar, decimals: 6 },
      isLoading: false,
      error: null,
      hasDetailReadFailure: false,
    });
    const { container } = renderPage();
    const input = await screen.findByRole("textbox", { name: "Deposit amount" });
    const feedback = container.querySelector(`[id="${input.id}-error"]`);
    expect(feedback).toBeEmptyDOMElement();
    await user.type(input, "0.0000001");
    expect(screen.getByRole("textbox", { name: "Deposit amount" })).toBe(input);
    expect(input).toHaveAccessibleDescription("Too many decimal places");
    expect(screen.getByRole("alert")).toBe(feedback);
    expect(screen.getByRole("button", { name: "Deposit" })).toBeDisabled();
    await user.clear(input);
    await user.type(input, "1");
    expect(feedback).toBeEmptyDOMElement();
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
    expect(screen.getByRole("button", { name: "Deposit" })).toBeEnabled();
    expect(mockDepositMutate).not.toHaveBeenCalled();
  });

  it("submits a deposit from the same public page", async () => {
    const user = userEvent.setup();

    renderPage();

    await user.type(await screen.findByLabelText("Deposit amount"), "2.5");
    await user.click(screen.getByRole("button", { name: "Deposit" }));

    expect(mockDepositMutate).toHaveBeenCalledWith(
      {
        jarAddress: TEST_JAR,
        assetAddress: TEST_TOKEN,
        amount: 2500000000000000000n,
      },
      expect.any(Object)
    );
  });

  it("plans a deposit for this campaign jar and pauses it while an earlier one is unknown", async () => {
    const user = userEvent.setup();
    mockDepositPlan.mockReturnValue({
      ...QUIET_PLAN,
      signatureLine: "2 signatures",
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

    renderPage();

    await user.type(await screen.findByLabelText("Deposit amount"), "2.5");

    expect(screen.getByRole("button", { name: "Deposit" })).toBeDisabled();
    expect(screen.getByText(/This jar holds 3 DAI now/)).toBeInTheDocument();
    expect(screen.getByText("2 signatures")).toBeInTheDocument();
    expect(mockDepositPlan).toHaveBeenLastCalledWith(
      expect.objectContaining({
        amount: 2500000000000000000n,
        target: { kind: "jar", address: TEST_JAR, asset: TEST_TOKEN },
      })
    );
  });

  it("clears the amount when a held deposit proves it landed", async () => {
    const user = userEvent.setup();

    renderPage();

    const amount = await screen.findByLabelText("Deposit amount");
    await user.type(amount, "2.5");
    expect(amount).toHaveValue("2.5");

    act(() => mockDepositPlan.mock.lastCall?.[0].onLanded());

    expect(amount).toHaveValue("");
  });

  it("leaves an unknown deposit to the hold notice, but not an unknown claim", async () => {
    mockDepositPlan.mockReturnValue({ ...QUIET_PLAN, unconfirmedIsHeld: true });
    depositError = new Error("unconfirmed");

    const { unmount } = renderPage();

    await screen.findByLabelText("Deposit amount");
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    depositError = null;
    claimError = new Error("unconfirmed");
    renderPage();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("shows a deposit failure even after a weekly claim error", async () => {
    weeklyJar();
    claimError = new Error("Stale claim");
    depositError = new Error("Deposit declined");
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Deposit declined");
    expect(mockDepositReset).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Deposit amount"), { target: { value: "5" } });
    expect(mockDepositReset).toHaveBeenCalledOnce();
    expect(mockClaimReset).not.toHaveBeenCalled();
  });
  it("surfaces failed transaction state inline", async () => {
    claimError = new Error("No cookies today");

    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("No cookies today");
  });

  it("keeps empty jars in the main grid as needs funding", async () => {
    mockUseCampaignCookieJar.mockReturnValue({
      jar: { ...eligibleJar, balance: 0n, canClaimNow: false },
      isLoading: false,
      error: null,
      hasDetailReadFailure: false,
    });

    renderPage("/cookies");

    const card = await screen.findByRole("article", { name: "Earth Week Cookie Jar" });
    expect(within(card).getByText("Needs funding")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Deposit" })).toBeInTheDocument();
    expect(screen.queryByText(/Closed drops/i)).not.toBeInTheDocument();
  });

  it("labels a completed cookie-jar read failure", async () => {
    mockUseCampaignCookieJar.mockReturnValue({
      jar: null,
      isLoading: false,
      error: null,
      hasDetailReadFailure: true,
    });

    renderPage("/cookies");

    const card = await screen.findByRole("article", { name: "Earth Week" });
    expect(within(card).getByText("Needs link check")).toBeInTheDocument();
  });

  it("keeps paused jars in the main grid as claims paused", async () => {
    mockUseCampaignCookieJar.mockReturnValue({
      jar: { ...eligibleJar, isPaused: true, canClaimNow: false },
      isLoading: false,
      error: null,
      hasDetailReadFailure: false,
    });

    renderPage("/cookies");

    const card = await screen.findByRole("article", { name: "Earth Week Cookie Jar" });
    expect(within(card).getByText("Claims paused")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Deposit" })).toBeInTheDocument();
    expect(screen.queryByText(/Closed drops/i)).not.toBeInTheDocument();
  });
});
