/**
 * SendTab Tests
 * @vitest-environment happy-dom
 */

import { getTestQueryClient } from "@green-goods/shared/__tests__/test-utils/query-client";
import { getStablecoinSendableTokens } from "@green-goods/shared/config/tokens";
import type { SendableTokenBalance } from "@green-goods/shared/hooks/blockchain/useSendableTokens";
import type { useCeloWallet } from "@green-goods/shared/hooks/client-ui/wallet/useCeloWallet";
import { waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders as render, screen } from "../test-utils";

const SELF = "0x1111111111111111111111111111111111111111" as const;
const MEMBER = "0x2222222222222222222222222222222222222222" as const;
const NON_GARDENER = "0x3333333333333333333333333333333333333333" as const;
const GOODS_ADDR = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const USDC_ADDR = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const;

const goodsToken: SendableTokenBalance = {
  chainId: 42161,
  symbol: "GOODS",
  label: "Green Goods",
  address: GOODS_ADDR,
  decimals: 18,
  confersGovernance: true,
  supported: true,
  balance: 1000n * 10n ** 18n,
  errored: false,
};
const usdcToken: SendableTokenBalance = {
  chainId: 42161,
  symbol: "USDC",
  label: "USDC",
  address: USDC_ADDR,
  decimals: 6,
  confersGovernance: false,
  supported: true,
  balance: 50n * 10n ** 6n,
  errored: false,
};

const celoToken: SendableTokenBalance = {
  chainId: 42220,
  symbol: "G$",
  label: "GoodDollar",
  address: "0x62B8B11039FcfE5aB0C56E502b1C372A3d2a9c7A",
  decimals: 18,
  confersGovernance: false,
  supported: true,
  balance: 25n * 10n ** 18n,
  errored: false,
};
const mockFeeRead = vi.fn();
let mockSendFailed = false;
let mockSendPending = false;
let mockSendNotice: string | null = null;
const mockCancelWalletWait = vi.fn();
const mockCeloRefetch = vi.fn();
let mockAuthMode = "passkey";
let mockChainId = 42161;
let mockCeloState = makeCeloState();
function makeCeloState(): ReturnType<typeof useCeloWallet> {
  return {
    token: { ...celoToken, balance: 0n },
    readiness: "ready",
    balanceLoading: false,
    balanceError: null,
    receipts: [],
    historyLoading: false,
    historyError: null,
    canSend: false,
    isOffline: false,
    refetch: mockCeloRefetch,
  };
}

const mockSend = vi.fn();
const mockRefetch = vi.fn();
let mockIsOnline = true;
let mockRealConfirm = false;
let mockGardeners: string[] = [MEMBER];
let mockExtraMember = false;
let mockGardenTokenId = 2n;

let mockTokensState: { tokens: SendableTokenBalance[]; isLoading: boolean; isError: boolean } = {
  tokens: [usdcToken],
  isLoading: false,
  isError: false,
};

vi.mock("@green-goods/shared/components/Dialog/ConfirmDialog", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@green-goods/shared/components/Dialog/ConfirmDialog")>();
  return {
    ...original,
    ConfirmDialog: (
      props: import("@green-goods/shared/components/Dialog/ConfirmDialog").ConfirmDialogProps
    ) =>
      mockRealConfirm ? (
        <original.ConfirmDialog {...props} />
      ) : props.isOpen ? (
        <div role="dialog" aria-label="Confirm Send">
          <button type="button" data-testid="confirm-send" onClick={props.onConfirm}>
            confirm
          </button>
          <button type="button" data-testid="cancel-send" onClick={props.onClose}>
            Cancel
          </button>
        </div>
      ) : null,
  };
});

vi.mock("@green-goods/shared/hooks/auth/useUser", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useUser: () => ({ primaryAddress: SELF, authMode: mockAuthMode }),
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useChainConfig", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useCurrentChain: () => mockChainId,
  };
});

vi.mock("@green-goods/shared/hooks/app/useOnlineStatus", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOnlineStatus: () => mockIsOnline,
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useGardens: () => ({
      data: [
        {
          id: "0xgarden",
          chainId: 42161,
          tokenID: mockGardenTokenId,
          name: "Garden Alpha",
          gardeners: mockGardeners,
          stewards: mockExtraMember ? [SELF, NON_GARDENER] : [SELF],
          evaluators: [],
          owners: [],
          funders: [],
          communities: [],
        },
      ],
    }),
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useRecentRecipients", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useRecentRecipients: () => [],
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useEnsName: () => ({ data: "alice.eth" }),
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useEnsAvatar", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useEnsAvatar: () => ({ data: null }),
  };
});

// Each recipient row is a person row: its name comes from the shared address display and
// its avatar from the person's profile photo, neither of which this test reads.
vi.mock("@green-goods/shared/hooks/ens/useGreenGoodsEnsName", async (importOriginal) => ({
  ...(await importOriginal()),
  useGreenGoodsEnsName: () => ({ data: null }),
}));

vi.mock("@green-goods/shared/hooks/profile/useProfileAvatar", async (importOriginal) => ({
  ...(await importOriginal()),
  useResolvedProfileAvatar: () => ({ avatarUri: null, isLoading: false }),
}));

vi.mock("@green-goods/shared/hooks/blockchain/useEnsAddress", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useEnsAddress: () => ({ data: null, isFetching: false }),
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useSendableTokens", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useSendableTokens: () => ({ ...mockTokensState, refetch: mockRefetch }),
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useSendToken", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useSendToken: () => ({
      mutate: mockSend,
      isPending: mockSendPending,
      isError: mockSendFailed,
      notice: mockSendNotice,
      cancelWalletWait: mockCancelWalletWait,
    }),
  };
});

vi.mock("@green-goods/shared/hooks/client-ui/wallet/useCeloWallet", async (importOriginal) => ({
  ...(await importOriginal()),
  useCeloWallet: () => mockCeloState,
}));

vi.mock("@green-goods/shared/config/pimlico", async (importOriginal) => ({
  ...(await importOriginal()),
  createPublicClientForChain: () => ({ readContract: mockFeeRead }),
}));

import { ZAR_RATE_QUERY_KEY } from "../../views/Home/WalletSheet/Send/valrCashOut";
import { SendTab } from "../../views/Home/WalletSheet/SendTab";

async function pickMemberAndToken(user: ReturnType<typeof userEvent.setup>, tokenName: RegExp) {
  // The Tokens tab opens on Balance — switch to the Send flow first.
  await user.click(screen.getByRole("tab", { name: "Send" }));
  await user.click(await screen.findByRole("button", { name: /alice\.eth/i }));
  await user.click(await screen.findByRole("button", { name: tokenName }));
  await user.type(screen.getByRole("textbox", { name: "How much" }), "10");
}

describe("SendTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSend.mockReset();
    mockSendFailed = false;
    mockRealConfirm = false;
    mockSendPending = false;
    mockSendNotice = null;
    mockFeeRead.mockResolvedValue([10n ** 18n, true]);
    mockIsOnline = true;
    mockAuthMode = "passkey";
    mockChainId = 42161;
    mockGardeners = [MEMBER];
    mockGardenTokenId = 2n;
    mockExtraMember = false;
    mockCeloState = makeCeloState();
    mockTokensState = { tokens: [goodsToken, usdcToken], isLoading: false, isError: false };
  });

  it.each([
    "openfort",
    "passkey",
    "wallet",
  ])("guides a Dignity %s account through an Arbitrum USDC send", async (authMode) => {
    const user = userEvent.setup();
    const nativeUsdc = getStablecoinSendableTokens(42161).find((token) => token.symbol === "USDC")!;
    localStorage.clear();
    getTestQueryClient().setQueryData(ZAR_RATE_QUERY_KEY, {
      rate: 17.5,
      date: new Date().toISOString().slice(0, 10),
    });
    mockGardenTokenId = 18n;
    mockGardeners = [SELF];
    mockAuthMode = authMode;
    mockTokensState = { ...mockTokensState, tokens: [{ ...usdcToken, ...nativeUsdc }] };
    mockSend.mockImplementation((_params, callbacks) =>
      authMode === "passkey"
        ? callbacks.onError(
            Object.assign(new Error("Receipt timeout"), {
              name: "WaitForUserOperationReceiptTimeoutError",
            })
          )
        : callbacks.onSuccess({
            sponsored: authMode !== "wallet",
            hash: `0x${"1".repeat(64)}`,
            account: SELF,
          })
    );

    render(<SendTab />);
    expect(screen.getByText(/balance is worth about R100 or more/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cash out to bank" }));
    expect(screen.getByRole("link", { name: "Open VALR" })).toHaveAttribute(
      "href",
      "https://www.valr.com/"
    );
    const address = screen.getByRole("textbox", { name: "VALR deposit address" });
    await user.type(address, "0xinvalid");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await user.clear(address);
    await user.type(address, MEMBER);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(screen.getByRole("textbox", { name: "How much" }), "10");
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByText(MEMBER)).toBeVisible();
    expect(screen.getByText(/175\.00/)).toBeVisible();
    expect(
      screen.getByText(
        authMode === "wallet"
          ? /you pay the arbitrum network fee in eth/i
          : /green goods covers the network fee/i
      )
    ).toBeVisible();
    expect(mockSend).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Send to VALR" }));
    expect(mockSend).toHaveBeenCalledOnce();
    expect(mockSend.mock.calls[0][0]).toMatchObject({
      token: nativeUsdc,
      to: MEMBER,
      amount: 10_000_000n,
    });
    if (authMode === "passkey") {
      expect(screen.getByText(/This transfer may still arrive/)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Send to VALR" })).not.toBeInTheDocument();
      expect(screen.queryByText("USDC sent to your VALR address")).not.toBeInTheDocument();
      return;
    }
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Cash out to bank" }));
    expect(screen.getByRole("textbox", { name: "VALR deposit address" })).toHaveValue(MEMBER);
  });

  it.each([
    [2n, 42161, "passkey", true],
    [18n, 42220, "passkey", true],
    [18n, 42161, "embedded", true],
    [18n, 42161, "wallet", false],
    [18n, 42161, "passkey", false],
  ])("hides the pilot for garden %s, wallet chain %s, auth mode %s, gardener %s", (garden, chain, auth, member) => {
    const nativeUsdc = getStablecoinSendableTokens(42161).find((token) => token.symbol === "USDC")!;
    mockGardenTokenId = garden;
    mockGardeners = [member ? SELF : MEMBER];
    mockChainId = chain;
    mockAuthMode = auth;
    mockTokensState = { ...mockTokensState, tokens: [{ ...usdcToken, ...nativeUsdc }] };
    render(<SendTab />);
    expect(screen.queryByRole("button", { name: "Cash out to bank" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Send USDC/ })).toBeVisible();
  });

  it("walks recipient → token+amount → review and confirms a USDC send", async () => {
    const user = userEvent.setup();
    render(<SendTab />);

    // Enter the Send flow (the tab opens on Balance).
    await user.click(screen.getByRole("tab", { name: "Send" }));

    // Step 1: pick a fellow garden member.
    await user.click(await screen.findByRole("button", { name: /alice\.eth/i }));
    expect(screen.getByText(/Sending to/i)).toBeInTheDocument();

    // Step 2: choose GOODS and enter an amount.
    await user.click(await screen.findByRole("button", { name: /USDC/ }));
    await user.type(screen.getByRole("textbox", { name: "How much" }), "10");
    await user.click(screen.getByRole("button", { name: "Review" }));

    // Step 3: ordinary transfer review, then confirm.
    expect(screen.queryByText("Sending governance")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.click(screen.getByTestId("confirm-send"));

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.calls[0][0]).toMatchObject({
      to: MEMBER,
      amount: 10n * 10n ** 6n,
    });
    expect(mockSend.mock.calls[0][0].token.symbol).toBe("USDC");
  });

  it("deduplicates Celo G$ and hides tokens the passkey policy cannot sponsor", async () => {
    mockChainId = 42220;
    mockCeloState = { ...mockCeloState, token: celoToken, canSend: true };
    mockTokensState = {
      tokens: [{ ...usdcToken, chainId: 42220 }, celoToken],
      isLoading: false,
      isError: false,
    };
    const user = userEvent.setup();
    render(<SendTab />);
    expect(screen.getAllByRole("button", { name: "Send G$ · 25" })).toHaveLength(1);
    await user.click(screen.getByRole("tab", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: /alice\.eth/i }));
    expect(screen.queryByRole("button", { name: /USDC · Celo/ })).not.toBeInTheDocument();
  });

  it("keeps supported Celo USDC available for a connected wallet", async () => {
    mockChainId = 42220;
    mockAuthMode = "wallet";
    mockTokensState = {
      tokens: [{ ...usdcToken, chainId: 42220 }],
      isLoading: false,
      isError: false,
    };
    const user = userEvent.setup();
    render(<SendTab />);
    await user.click(screen.getByRole("tab", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: /alice\.eth/i }));
    expect(screen.getByRole("button", { name: /USDC/ })).toBeInTheDocument();
  });

  it("does not show the governance callout for a non-governance token", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /USDC/);
    await user.click(screen.getByRole("button", { name: "Review" }));

    expect(screen.queryByText("Sending governance")).not.toBeInTheDocument();
  });

  it("disables sending and explains why when offline", async () => {
    mockIsOnline = false;
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /USDC/);
    await user.click(screen.getByRole("button", { name: "Review" }));

    expect(screen.getByText("You're offline. Reconnect to send.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("shows the wallet QR code on the Receive tab", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await user.click(screen.getByRole("tab", { name: "Receive" }));

    expect(screen.getByRole("img", { name: "Your wallet QR code" })).toBeInTheDocument();
  });

  it("returns to the Balance view when the reset nonce changes (tab re-tap)", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SendTab resetNonce={0} />);
    await user.click(screen.getByRole("tab", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: /alice\.eth/i }));
    expect(screen.getByText(/Sending to/i)).toBeInTheDocument();

    rerender(<SendTab resetNonce={1} />);

    // The send flow reset — back on the Balance list.
    expect(await screen.findByRole("button", { name: /^Send USDC/ })).toBeInTheDocument();
    expect(screen.queryByText(/Sending to/i)).not.toBeInTheDocument();
  });

  it("clears a send that may still pay, so the same draft cannot go out twice (PRD-1551)", async () => {
    // Its receipt outlasted the limit: it went out and may still land.
    mockSend.mockImplementation((_params, opts) =>
      opts?.onError?.(Object.assign(new Error("No receipt"), { name: "ReceiptWaitLimitError" }))
    );
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /USDC/);
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.click(screen.getByTestId("confirm-send"));

    expect(await screen.findByRole("button", { name: /^Send USDC/ })).toBeInTheDocument();
    expect(screen.queryByText(/Sending to/i)).not.toBeInTheDocument();
  });

  it("lands back on the Balance view after a successful send", async () => {
    mockSend.mockImplementation((_params, opts) => opts?.onSuccess?.());
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /USDC/);
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.click(screen.getByTestId("confirm-send"));

    expect(await screen.findByRole("button", { name: /^Send USDC/ })).toBeInTheDocument();
    expect(screen.queryByText(/Sending to/i)).not.toBeInTheDocument();
  });

  it("sends nothing and stays on review when the confirm is cancelled", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /USDC/);
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(screen.getByRole("button", { name: "Send" }));

    await user.click(screen.getByTestId("cancel-send"));

    expect(mockSend).not.toHaveBeenCalled();
    expect(screen.queryByTestId("confirm-send")).not.toBeInTheDocument();
    expect(screen.queryByText("Sending governance")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  // PRD-1551: a wallet that has not answered for 20 seconds, and a send the person stopped.
  it("says to open the wallet and offers Cancel, and never calls a stopped send failed", async () => {
    mockSendPending = true;
    mockSendNotice = "wallet-slow";
    const user = userEvent.setup();
    const view = render(<SendTab />);
    await user.click(screen.getByRole("tab", { name: "Send" }));

    expect(
      screen.getByText("Still waiting for your wallet. Open it to approve or reject the request.")
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockCancelWalletWait).toHaveBeenCalledOnce();

    mockSendPending = false;
    mockSendFailed = true;
    mockSendNotice = "stopped";
    view.rerender(<SendTab />);
    expect(screen.getByText(/^Stopped waiting\./)).toBeInTheDocument();
    expect(screen.queryByText(/didn't complete/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("says each stage of a running send, and a Safe proposal above the view once it settles", async () => {
    mockSendPending = true;
    mockSendNotice = "wallet";
    const user = userEvent.setup();
    const view = render(<SendTab />);
    await user.click(screen.getByRole("tab", { name: "Send" }));
    expect(screen.getByText("Confirm in your wallet")).toBeInTheDocument();

    mockSendNotice = "confirming";
    view.rerender(<SendTab />);
    expect(screen.getByText("Confirming…")).toBeInTheDocument();

    // Settled as a Safe proposal: nothing has paid yet, and the line says what it waits for.
    mockSendPending = false;
    mockSendNotice = "safe-signers";
    view.rerender(<SendTab />);
    expect(screen.getByText("Waiting for the Safe's signers")).toBeInTheDocument();
  });

  it("keeps the review step ready to retry when a send does not succeed", async () => {
    // The mutation reports its own toast; the flow only resets on success.
    mockSend.mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /USDC/);
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.click(screen.getByTestId("confirm-send"));

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Sending governance")).not.toBeInTheDocument();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeEnabled();

    await user.click(send);
    await user.click(screen.getByTestId("confirm-send"));

    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(mockSend.mock.calls[1][0]).toMatchObject({ to: MEMBER, amount: 10n * 10n ** 6n });
  });

  it("lets you edit the recipient from the review step", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /USDC/);
    await user.click(screen.getByRole("button", { name: "Review" }));

    // The "To" row is the first tappable "Change" affordance on the review step.
    await user.click(screen.getAllByRole("button", { name: "Change" })[0]);

    // The recipient you chose is still chosen, and reads as pressed, not as an open record.
    expect(
      await screen.findByRole("button", { name: /alice\.eth/i, pressed: true })
    ).not.toHaveAttribute("aria-current");
  });

  it("opens on the Balance view listing ordinary holdings without governance", async () => {
    render(<SendTab />);
    expect(await screen.findByRole("button", { name: /^Send USDC/ })).toBeInTheDocument();
    expect(screen.queryByText("Governance")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send GOODS/ })).not.toBeInTheDocument();
  });

  it("shows a load error with retry — never a fake empty state — when balances fail", async () => {
    mockTokensState = { tokens: [], isLoading: false, isError: true };
    const user = userEvent.setup();
    render(<SendTab />);

    expect(await screen.findByText("Some balances couldn't load.")).toBeInTheDocument();
    expect(screen.queryByText("No tokens yet")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it("explains offline instead of claiming an empty wallet when nothing is cached", () => {
    mockIsOnline = false;
    mockTokensState = { tokens: [], isLoading: false, isError: true };
    render(<SendTab />);

    expect(
      screen.getByText("You're offline, so balances can't refresh right now.")
    ).toBeInTheDocument();
    expect(screen.queryByText("No tokens yet")).not.toBeInTheDocument();
    // Retry is pointless without a connection.
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("keeps cached balances visible offline, with a status note", () => {
    mockIsOnline = false;
    render(<SendTab />);

    expect(
      screen.getByText("You're offline, so balances can't refresh right now.")
    ).toHaveTextContent("You're offline, so balances can't refresh right now.");
    expect(screen.getByRole("button", { name: /^Send USDC/ })).toBeInTheDocument();
  });

  it("shows a dash — not a zero — when a token balance can't be read", () => {
    mockTokensState = {
      tokens: [{ ...usdcToken, balance: null, errored: true }],
      isLoading: false,
      isError: false,
    };
    render(<SendTab />);

    expect(
      screen.getByRole("button", { name: "Send USDC · Balance unavailable" })
    ).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Some balances couldn't load.")).toBeInTheDocument();
  });

  it("tells you there's nothing to send when the token list is empty mid-flow", async () => {
    mockTokensState = { tokens: [], isLoading: false, isError: false };
    const user = userEvent.setup();
    render(<SendTab />);

    await user.click(screen.getByRole("tab", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: /alice\.eth/i }));

    expect(screen.getByText("No tokens to send yet.")).toBeInTheDocument();
  });

  it("starts a pre-filled send from a Balance token", async () => {
    const user = userEvent.setup();
    render(<SendTab />);

    // Tap USDC in the Balance list → send flow with USDC pre-selected.
    await user.click(await screen.findByRole("button", { name: /^Send USDC/ }));
    await user.click(await screen.findByRole("button", { name: /alice\.eth/i }));

    // The amount step is reached directly, with the token already chosen.
    expect(screen.getByRole("textbox", { name: "How much" })).toBeInTheDocument();
  });
});

describe("Celo wallet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSend.mockReset();
    mockSendFailed = false;
    mockRealConfirm = false;
    mockSendPending = false;
    mockSendNotice = null;
    mockFeeRead.mockResolvedValue([10n ** 18n, true]);
    mockIsOnline = true;
    mockAuthMode = "passkey";
    mockCeloState = { ...makeCeloState(), token: celoToken, canSend: true };
    mockGardeners = [MEMBER];
    mockExtraMember = false;
    mockTokensState = { tokens: [goodsToken, usdcToken], isLoading: false, isError: false };
  });

  it("uses the same balance list for G$ and other tokens, and receives through the network picker", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    expect(screen.queryByRole("heading", { name: "G$ · Celo" })).not.toBeInTheDocument();
    expect(screen.getByText("GoodDollar · Celo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Send USDC/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Send G\$ ·/ })).toBeEnabled();
    await user.click(screen.getByRole("tab", { name: "Receive" }));
    await user.click(screen.getByRole("radio", { name: "Celo" }));
    expect(screen.getByRole("img", { name: "Your Celo wallet QR code" })).toBeInTheDocument();
    expect(screen.getByText("Receive G$ on the Celo network at this address.")).toBeInTheDocument();
  });

  it("keeps loaded balances visible while the Celo balance is still pending", () => {
    mockCeloState = {
      ...mockCeloState,
      token: { ...celoToken, balance: null },
      balanceLoading: true,
      canSend: false,
    };
    const { rerender } = render(<SendTab />);
    expect(screen.getByRole("button", { name: "Send USDC · 50" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send G$ · Loading..." })).toBeDisabled();
    expect(screen.getByText("Checking your Celo wallet…")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Send G$ · Balance unavailable" })
    ).not.toBeInTheDocument();
    mockCeloState = { ...mockCeloState, token: celoToken, balanceLoading: false, canSend: true };
    rerender(<SendTab />);
    expect(screen.getByRole("button", { name: "Send G$ · 25" })).toBeEnabled();
    expect(screen.queryByText("Checking your Celo wallet…")).not.toBeInTheDocument();
  });

  it("starts a G$ send from the shared balance row", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await user.click(screen.getByRole("button", { name: "Send G$ · 25" }));
    await user.click(await screen.findByRole("button", { name: /alice\.eth/i }));
    expect(screen.getByRole("textbox", { name: "How much" })).toBeInTheDocument();
    expect(screen.getByText("G$ · Celo")).toBeInTheDocument();
  });

  it("switches receive networks without initiating a transfer", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await user.click(screen.getByRole("tab", { name: "Receive" }));
    expect(screen.getByRole("img", { name: "Your wallet QR code" })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Celo" }));
    expect(screen.getByRole("img", { name: "Your Celo wallet QR code" })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Arbitrum One" }));
    expect(screen.getByRole("img", { name: "Your wallet QR code" })).toBeInTheDocument();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it.each([
    "wallet",
    "embedded",
  ])("discloses user-paid network fees for %s users", async (authMode) => {
    mockAuthMode = authMode;
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    expect(
      screen.getByText(
        "Your wallet will switch to Celo. You pay the Celo network fee, plus any G$ token fee."
      )
    ).toBeInTheDocument();
  });

  it.each([
    [
      "address-mismatch",
      "We couldn't verify that this Celo account matches your wallet. Sending is paused.",
    ],
    ["unavailable", "Your Celo account couldn't be prepared. Try again."],
  ] as const)("explains %s and blocks sending", (readiness, message) => {
    mockCeloState = { ...mockCeloState, readiness, canSend: false };
    render(<SendTab />);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Send G\$ ·/ })).toBeDisabled();
    expect(screen.getByRole("tab", { name: "Receive" })).toBeEnabled();
  });

  it("shows unavailable for a failed Celo read without a retry button", () => {
    mockCeloState = {
      ...mockCeloState,
      balanceError: new Error("unavailable"),
      token: { ...celoToken, balance: null, errored: true },
      canSend: false,
    };
    render(<SendTab />);
    expect(
      screen.getByRole("button", { name: "Send G$ · Balance unavailable" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your Celo balance couldn't refresh. Any balance shown is from the last successful check."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry/i })).not.toBeInTheDocument();
  });

  it("retains a cached Celo balance and disables sending offline", () => {
    mockIsOnline = false;
    mockCeloState = { ...mockCeloState, isOffline: true, canSend: false };
    render(<SendTab />);
    expect(
      screen.getByText("You're offline. Showing your last Celo wallet details; reconnect to send.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send G$ · 25" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Send G\$ ·/ })).toBeDisabled();
  });

  it("shows sender-paid G$ fees on amount and review, hides Max, and sends the reviewed quote", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    expect(await screen.findByText("11 G$")).toBeInTheDocument();
    expect(screen.getByText("Total from your balance")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Max" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByText("To")).toBeInTheDocument();
    expect(screen.getByText("11 G$")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.click(await screen.findByTestId("confirm-send"));
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        token: expect.objectContaining({ chainId: 42220 }),
        amount: 10n * 10n ** 18n,
        reviewedFee: expect.objectContaining({ fee: 10n ** 18n, totalDebit: 11n * 10n ** 18n }),
      }),
      expect.anything()
    );
  });

  it("shows the recipient's net G$ amount for receiver-paid fees", async () => {
    mockFeeRead.mockResolvedValue([10n ** 18n, false]);
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    expect(await screen.findByText("9 G$")).toBeInTheDocument();
    expect(screen.getByText("Recipient receives")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Max" })).toBeInTheDocument();
  });

  it("blocks Review when the balance cannot cover the sender-paid token fee", async () => {
    mockCeloState = { ...mockCeloState, token: { ...celoToken, balance: 10n * 10n ** 18n } };
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    expect(
      await screen.findByText("Your balance doesn't cover the amount and G$ token fee.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
  });

  it("blocks invalid quotes and preserves the amount when retrying the fee", async () => {
    mockFeeRead.mockResolvedValue(["invalid", true]);
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    expect(
      await screen.findByText("The G$ token fee couldn't be checked. Retry before sending.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
    mockFeeRead.mockResolvedValue([10n ** 18n, true]);
    await user.click(screen.getByRole("button", { name: "Retry G$ fee" }));
    expect(await screen.findByText("11 G$")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "How much" })).toHaveValue("10");
  });

  it("retains recipient and amount and restores Send focus after cancellation", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    await screen.findByText("11 G$");
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(await screen.findByRole("button", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Send" })).toHaveFocus();
    expect(screen.getAllByText("10 G$")).toHaveLength(2);
    expect(screen.getByText(/Sending to: alice.eth/)).toBeInTheDocument();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("announces pending and failed sends while retaining the review for retry", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    await screen.findByText("11 G$");
    await user.click(screen.getByRole("button", { name: "Review" }));
    await screen.findByRole("button", { name: "Send" });
    mockSendPending = true;
    rerender(<SendTab />);
    expect(screen.getByText("Sending G$ on Celo. Waiting for confirmation…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("aria-disabled", "true");
    mockSendPending = false;
    mockSendFailed = true;
    rerender(<SendTab />);
    expect(
      screen.getByText(
        "The send didn't complete. Your recipient and amount are saved here; try again when you're ready."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(screen.getByText(/Sending to: alice.eth/)).toBeInTheDocument();
    mockSendNotice = "fee-not-covered";
    rerender(<SendTab />);
    expect(screen.getByText(/Nothing was sent, and your balance hasn't changed/)).toBeVisible();
    expect(screen.queryByText(/The send didn't complete/)).not.toBeInTheDocument();
  });

  it("says why a cash-out Green Goods couldn't cover did not go", async () => {
    const user = userEvent.setup();
    const nativeUsdc = getStablecoinSendableTokens(42161).find((token) => token.symbol === "USDC")!;
    localStorage.clear();
    mockGardenTokenId = 18n;
    mockGardeners = [SELF];
    mockTokensState = { ...mockTokensState, tokens: [{ ...usdcToken, ...nativeUsdc }] };
    mockSendNotice = "fee-not-covered";
    mockSend.mockImplementation((_params, callbacks) => callbacks.onError(new Error("Refused")));

    render(<SendTab />);
    await user.click(screen.getByRole("button", { name: "Cash out to bank" }));
    await user.type(screen.getByRole("textbox", { name: "VALR deposit address" }), MEMBER);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(screen.getByRole("textbox", { name: "How much" }), "10");
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(screen.getByRole("button", { name: "Send to VALR" }));
    expect(
      await screen.findByText(/Nothing was sent, and your balance hasn't changed/)
    ).toBeVisible();
  });

  it("asks for another review when the fresh G$ fee changes", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    await screen.findByText("11 G$");
    await user.click(screen.getByRole("button", { name: "Review" }));
    await screen.findByRole("button", { name: "Send" });
    mockFeeRead.mockResolvedValue([2n * 10n ** 18n, true]);
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(
      await screen.findByText("The G$ token fee changed. Check the updated amounts before sending.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("12 G$")).toBeInTheDocument();
  });

  it("allows G$ selection only for gardeners in the recipient picker", async () => {
    mockExtraMember = true;
    const user = userEvent.setup();
    render(<SendTab />);
    await user.click(screen.getByRole("button", { name: "Send G$ · 25" }));
    await user.type(screen.getByRole("textbox", { name: /Search people/i }), NON_GARDENER);
    expect(screen.queryByRole("button", { name: /alice\.eth/i })).not.toBeInTheDocument();
    expect(
      screen.getAllByText("For now, G$ can only be sent to gardeners in Green Goods.")
    ).toHaveLength(2);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("says a pasted address is the person's own, not that they aren't a gardener", async () => {
    mockGardeners = [SELF, MEMBER];
    const user = userEvent.setup();
    render(<SendTab />);
    await user.click(screen.getByRole("button", { name: "Send G$ · 25" }));
    await user.type(screen.getByRole("textbox", { name: /Search people/i }), SELF);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This is your own Green Goods address. Choose the gardener you want to send G$ to."
    );
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("blocks Review if a selected G$ recipient loses the gardener role", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    await screen.findByText("11 G$");
    mockGardeners = [];
    rerender(<SendTab />);
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
    expect(
      screen.getByText("For now, G$ can only be sent to gardeners in Green Goods.")
    ).toBeInTheDocument();
    mockGardeners = [MEMBER];
    rerender(<SendTab />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Review" })).toBeEnabled());
    expect(screen.getByRole("textbox", { name: "How much" })).toHaveValue("10");
    expect(screen.getByText(/Sending to: alice.eth/)).toBeInTheDocument();
  });

  it("keeps the address mismatch explanation when receiving at the stored address", async () => {
    mockCeloState = { ...mockCeloState, readiness: "address-mismatch", canSend: false };
    const user = userEvent.setup();
    render(<SendTab />);
    await user.click(screen.getByRole("tab", { name: "Receive" }));
    await user.click(screen.getByRole("radio", { name: "Celo" }));
    expect(
      screen.getByText(
        "We couldn't verify that this Celo account matches your wallet. Sending is paused."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Your Celo wallet QR code" })).toBeInTheDocument();
  });

  it("restores Send focus after closing the actual confirmation dialog", async () => {
    mockRealConfirm = true;
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    await screen.findByText("11 G$");
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(await screen.findByRole("button", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Send" })).toHaveFocus();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("shows tiny G$ fees and the exact total debit without rounding", async () => {
    mockFeeRead.mockResolvedValue([10n ** 13n, true]);
    const user = userEvent.setup();
    render(<SendTab />);
    await pickMemberAndToken(user, /G\$ · Celo/);
    const amount = screen.getByRole("textbox", { name: "How much" });
    await user.clear(amount);
    await user.type(amount, "1");
    expect(await screen.findByText("1.00001 G$")).toBeInTheDocument();
    expect(screen.getByText("0.00001 G$")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review" }));
    await screen.findByRole("button", { name: "Send" });
    expect(screen.getByText("1.00001 G$")).toBeInTheDocument();
    expect(screen.getByText("0.00001 G$")).toBeInTheDocument();
  });
});

describe("Send to my own wallet (PRD-1785)", () => {
  const OUTSIDE = "0x4444444444444444444444444444444444444444" as const;
  const OWN = "Send to my own wallet";

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockSend.mockReset();
    mockSendFailed = false;
    mockSendPending = false;
    mockSendNotice = null;
    mockFeeRead.mockReset();
    mockFeeRead.mockResolvedValue([0n, false]);
    mockIsOnline = true;
    mockAuthMode = "passkey";
    mockChainId = 42161;
    mockCeloState = { ...makeCeloState(), token: celoToken, canSend: true };
    mockGardeners = [SELF, MEMBER];
    mockGardenTokenId = 2n;
    mockExtraMember = false;
    mockTokensState = { tokens: [], isLoading: false, isError: false };
  });

  async function reviewSend(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: OWN }));
    await user.type(screen.getByRole("textbox", { name: "Your wallet address" }), OUTSIDE);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(screen.getByRole("textbox", { name: "How much" }), "10");
    await waitFor(() => expect(screen.getByRole("button", { name: "Review" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Review" }));
    return screen.findByRole("button", { name: "Send G$" });
  }

  it("sends G$ only to a checked outside wallet, then opens on it next time", async () => {
    const user = userEvent.setup();
    mockSend.mockImplementation((_params, callbacks) =>
      callbacks.onSuccess({ sponsored: true, hash: `0x${"1".repeat(64)}`, account: SELF })
    );
    render(<SendTab />);
    await user.click(screen.getByRole("button", { name: OWN }));

    const address = screen.getByRole("textbox", { name: "Your wallet address" });
    for (const [refused, reason] of [
      [SELF, /This is your Green Goods address, where your G\$ already is/],
      [celoToken.address, /G\$ can’t go to this one/],
      ["0x546698368a246539Df5e641EdC2b79c5782ea359", /G\$ can’t go to this one/],
      ["0xinvalid", /G\$ can’t go to this one/],
    ] as const) {
      await user.clear(address);
      await user.type(address, refused);
      expect(screen.getByText(reason)).toBeVisible();
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    }

    await user.clear(address);
    await user.type(address, OUTSIDE);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/First time\? Send a small amount/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Max" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Review" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Review" }));
    const send = await screen.findByRole("button", { name: "Send G$" });
    expect(screen.getByText(OUTSIDE)).toBeVisible();
    expect(mockSend).not.toHaveBeenCalled();
    await user.click(send);

    expect(await screen.findByText("25 G$ sent")).toBeVisible();
    expect(screen.getByText(/This address is saved on this device/)).toBeVisible();
    expect(mockSend).toHaveBeenCalledOnce();
    expect(mockSend.mock.calls[0][0]).toMatchObject({
      to: OUTSIDE,
      amount: celoToken.balance,
      token: { chainId: 42220, address: celoToken.address },
      reviewedFee: { fee: 0n, recipientAmount: celoToken.balance },
    });
    expect(screen.getByRole("link", { name: "View receipt" })).toHaveAttribute(
      "href",
      `https://celoscan.io/tx/0x${"1".repeat(64)}`
    );

    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: OWN }));
    expect(screen.getByRole("textbox", { name: "How much" })).toHaveValue("");
    expect(screen.queryByText(/First time\?/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Change wallet" }));
    const saved = screen.getByRole("textbox", { name: "Your wallet address" });
    expect(saved).toHaveValue(OUTSIDE);

    // A different wallet is a first send again, whatever was saved before.
    await user.clear(saved);
    await user.type(saved, NON_GARDENER);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/First time\?/)).toBeVisible();
  });

  it("never calls a send that may still land failed, or offers it again", async () => {
    const user = userEvent.setup();
    mockSend.mockImplementation((_params, callbacks) =>
      callbacks.onError(
        Object.assign(new Error("Receipt timeout"), {
          name: "WaitForUserOperationReceiptTimeoutError",
        })
      )
    );
    render(<SendTab />);
    await user.click(await reviewSend(user));
    expect(await screen.findByText(/This transfer may still arrive/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send G$" })).not.toBeInTheDocument();
  });

  it("says a fee Green Goods couldn't cover is on our side, instead of asking for another try", async () => {
    const user = userEvent.setup();
    mockSendNotice = "fee-not-covered";
    mockSend.mockImplementation((_params, callbacks) => callbacks.onError(new Error("Refused")));
    render(<SendTab />);
    await user.click(await reviewSend(user));
    expect(
      await screen.findByText(/Nothing was sent, and your balance hasn't changed/)
    ).toHaveTextContent("trying again now won't help. Please tell your steward.");
    expect(screen.queryByText(/The send didn't complete/)).not.toBeInTheDocument();
  });

  it("holds a retry whose token fee changed, and sends once the new fee is reviewed", async () => {
    const user = userEvent.setup();
    mockSend.mockImplementationOnce((_params, callbacks) =>
      callbacks.onError(new Error("User rejected"))
    );
    render(<SendTab />);
    await user.click(await reviewSend(user));
    expect(await screen.findByText(/The send didn't complete/)).toBeVisible();
    mockFeeRead.mockResolvedValue([10n ** 18n, true]);
    await user.click(screen.getByRole("button", { name: "Send G$" }));
    expect(await screen.findByText(/The G\$ token fee changed/)).toBeVisible();
    expect(screen.getByText("11 G$")).toBeVisible();
    expect(mockSend).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Send G$" }));
    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(2));
    expect(mockSend.mock.calls[1][0].reviewedFee).toMatchObject({ fee: 10n ** 18n });
  });

  it("sends once however often Send is pressed while a retry checks the fee", async () => {
    const user = userEvent.setup();
    mockSend.mockImplementationOnce((_params, callbacks) =>
      callbacks.onError(new Error("User rejected"))
    );
    render(<SendTab />);
    await user.click(await reviewSend(user));
    expect(await screen.findByText(/The send didn't complete/)).toBeVisible();

    let answer: (fee: [bigint, boolean]) => void = () => {};
    mockFeeRead.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    const retry = screen.getByRole("button", { name: "Send G$" });
    await user.click(retry);
    await user.click(retry);
    await user.click(retry);
    expect(mockSend).toHaveBeenCalledOnce();
    answer([0n, false]);
    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(2));
  });

  it("lets a person close during a slow fee check, and then sends nothing", async () => {
    const user = userEvent.setup();
    render(<SendTab />);
    const send = await reviewSend(user);
    let answer: (fee: [bigint, boolean]) => void = () => {};
    mockFeeRead.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    await user.click(send);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("button", { name: "Send G$" })).not.toBeInTheDocument();
    answer([0n, false]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("claims a saved wallet only when the device kept it", async () => {
    const user = userEvent.setup();
    const device = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("Storage is blocked");
      },
    });
    mockSend.mockImplementation((_params, callbacks) =>
      callbacks.onSuccess({ sponsored: true, hash: `0x${"1".repeat(64)}`, account: SELF })
    );
    render(<SendTab />);
    await user.click(await reviewSend(user));
    expect(await screen.findByText("10 G$ sent")).toBeVisible();
    expect(screen.queryByText(/saved on this device/)).not.toBeInTheDocument();
    vi.stubGlobal("localStorage", device);
  });

  it("withdraws Max when G$ charges its fee on top of the whole balance", async () => {
    const user = userEvent.setup();
    mockFeeRead.mockResolvedValue([10n ** 18n, true]);
    render(<SendTab />);
    await user.click(screen.getByRole("button", { name: OWN }));
    await user.type(screen.getByRole("textbox", { name: "Your wallet address" }), OUTSIDE);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Max" }));
    expect(await screen.findByText(/Enter an amount that leaves room/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Max" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
  });

  it("says the balance could not refresh instead of showing a zero send", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SendTab />);
    await reviewSend(user);
    mockCeloState = { ...mockCeloState, token: { ...celoToken, errored: true }, canSend: false };
    rerender(<SendTab />);
    expect(screen.getByText(/Your Celo balance couldn't refresh/)).toBeVisible();
    expect(screen.queryByText("You send")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send G$" })).toBeDisabled();
  });

  it("keeps one account's saved wallet from another on the same device", async () => {
    const user = userEvent.setup();
    localStorage.setItem(`green-goods:own-wallet:celo-gdollar:v1:${MEMBER}`, OUTSIDE);
    render(<SendTab />);
    await user.click(screen.getByRole("button", { name: OWN }));
    expect(screen.getByRole("textbox", { name: "Your wallet address" })).toHaveValue("");
  });

  it.each([
    ["another garden", () => (mockGardenTokenId = 18n)],
    ["someone who is not a gardener", () => (mockGardeners = [MEMBER])],
    ["a connected wallet", () => (mockAuthMode = "wallet")],
  ])("is not offered to %s", (_who, arrange) => {
    arrange();
    render(<SendTab />);
    expect(screen.queryByRole("button", { name: OWN })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Send G\$/ })).toBeVisible();
  });
});
