import {
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  resolveRewardSafeTopUpTarget,
  type RewardSafeTopUpState,
  rewardSafeTxExplorerUrl,
} from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import type { Hex } from "viem";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/__tests__/test-utils";
import { CommitmentUsdcShares } from "@/views/Garden/Pool/CommitmentDialog/CommitmentUsdcShares";
import { PoolStatusCard } from "@/views/Garden/Pool/PoolStatusCard";
import { storyPoolConsole } from "@/views/Garden/Pool/poolStoryFixtures";
import { RewardSafeTopUpDialog } from "@/views/Garden/Pool/RewardSafeTopUpDialog";

const REGISTERED_GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
const STEWARD = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const TX_HASH = `0x${"c3".repeat(32)}` as Hex;
const RESOLVED = resolveRewardSafeTopUpTarget(REWARD_SAFE_TOP_UP_CHAIN_ID, REGISTERED_GARDEN);
if (RESOLVED.status !== "ready") throw new Error("Expected registered reward Safe fixture");
const TARGET = RESOLVED.target;

function dialogProps(
  overrides: Partial<ComponentProps<typeof RewardSafeTopUpDialog>> = {}
): ComponentProps<typeof RewardSafeTopUpDialog> {
  return {
    open: true,
    onOpenChange: vi.fn(),
    target: { gardenName: "Rocinha", isProtocol: false },
    tone: "garden",
    rewardTarget: TARGET,
    unavailableReason: null,
    account: STEWARD,
    isOnline: true,
    safeBalance: 120_000_000n,
    safeBalanceLoading: false,
    safeBalanceFetching: false,
    safeBalanceError: false,
    walletBalance: 500_000_000n,
    walletBalanceLoading: false,
    walletBalanceError: false,
    walletChainId: 42161,
    isWrongNetwork: false,
    isSwitchingNetwork: false,
    txState: { status: "idle" },
    isSending: false,
    isCheckingStatus: false,
    onSwitchNetwork: vi.fn(),
    onSend: vi.fn(),
    onCheckStatus: vi.fn(),
    onClearUnconfirmed: vi.fn(),
    onReset: vi.fn(),
    ...overrides,
  };
}

describe("RewardSafeTopUpDialog", () => {
  it("validates amount, populates Max, reviews non-editable Safe, and submits USDC transfer", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    renderWithProviders(<RewardSafeTopUpDialog {...dialogProps({ onSend })} />);

    const dialog = screen.getByRole("dialog", { name: "Top Up Reward Safe" });
    const amountInput = within(dialog).getByRole("textbox", { name: /Amount \(USDC\)/i });

    // Destination Safe is displayed as a non-editable Arbiscan link, never an editable input.
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(1);
    const safeLink = within(dialog).getByRole("link", { name: /0x6877/i });
    expect(safeLink).toHaveAttribute("href", `https://arbiscan.io/address/${TARGET.safe}`);

    // Rejects >6 decimals and amounts exceeding wallet balance.
    await user.type(amountInput, "1.1234567");
    expect(within(dialog).getByText("USDC supports up to 6 decimal places.")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Review Top-Up" })).toBeDisabled();

    await user.clear(amountInput);
    await user.type(amountInput, "600");
    expect(within(dialog).getByText("Exceeds your wallet's USDC balance.")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Review Top-Up" })).toBeDisabled();

    // Max fills full wallet balance and allows reviewing before signing.
    await user.click(within(dialog).getByRole("button", { name: "Max" }));
    expect(amountInput).toHaveValue("500");

    await user.clear(amountInput);
    await user.type(amountInput, "25.5");
    await user.click(within(dialog).getByRole("button", { name: "Review Top-Up" }));

    expect(within(dialog).getByText("Native USDC")).toBeVisible();
    expect(within(dialog).getByText("Arbitrum One")).toBeVisible();
    expect(within(dialog).getByText("145.5 USDC")).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Send 25.5 USDC" }));
    expect(onSend).toHaveBeenCalledWith(25_500_000n);
  });

  it("explains why top-up is unavailable instead of rendering a form when no Safe is registered", () => {
    renderWithProviders(
      <RewardSafeTopUpDialog
        {...dialogProps({ rewardTarget: null, unavailableReason: "no-registered-safe" })}
      />
    );
    const dialog = screen.getByRole("dialog", { name: "Top Up Reward Safe" });
    expect(within(dialog).getByText("Reward Safe top-up unavailable")).toBeVisible();
    expect(within(dialog).getByText(/no registered reward Safe on Arbitrum One/i)).toBeVisible();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /Send|Review/i })).toBeNull();
  });

  it("prompts to switch network when wallet is not on Arbitrum One", async () => {
    const user = userEvent.setup();
    const onSwitchNetwork = vi.fn();
    renderWithProviders(
      <RewardSafeTopUpDialog
        {...dialogProps({ walletChainId: 42220, isWrongNetwork: true, onSwitchNetwork })}
      />
    );
    const dialog = screen.getByRole("dialog", { name: "Top Up Reward Safe" });
    expect(within(dialog).getByText(/Your wallet is on Celo/i)).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Switch to Arbitrum One" }));
    expect(onSwitchNetwork).toHaveBeenCalledTimes(1);
  });

  it("shows waiting-wallet, pending-tx, unconfirmed check-status without duplicate send, and confirmed receipt", async () => {
    const user = userEvent.setup();
    const onCheckStatus = vi.fn();
    const onSend = vi.fn();
    const explorerUrl = rewardSafeTxExplorerUrl(TX_HASH, 42161);

    const waitingState: RewardSafeTopUpState = { status: "waiting-wallet", amount: 50_000_000n };
    const { rerender } = renderWithProviders(
      <RewardSafeTopUpDialog
        {...dialogProps({ txState: waitingState, isSending: true, onSend, onCheckStatus })}
      />
    );
    expect(screen.getByText("Confirm in your wallet")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Send 50 USDC/i })).toBeNull();

    const unconfirmedState: RewardSafeTopUpState = {
      status: "unconfirmed",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl,
    };
    rerender(
      <RewardSafeTopUpDialog
        {...dialogProps({ txState: unconfirmedState, onSend, onCheckStatus })}
      />
    );
    expect(screen.getByText("Still confirming...")).toBeVisible();
    expect(screen.getByRole("link", { name: /View on Arbiscan/i })).toHaveAttribute(
      "href",
      explorerUrl
    );
    expect(screen.queryByRole("button", { name: /Send/i })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Check Status" }));
    expect(onCheckStatus).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();

    const confirmedState: RewardSafeTopUpState = {
      status: "confirmed",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl,
    };
    rerender(
      <RewardSafeTopUpDialog
        {...dialogProps({ txState: confirmedState, safeBalance: 170_000_000n })}
      />
    );
    expect(screen.getByText("Deposit confirmed")).toBeVisible();
    expect(screen.getByText("170 USDC")).toBeVisible();
    expect(screen.getByRole("link", { name: /View on Arbiscan/i })).toHaveAttribute(
      "href",
      explorerUrl
    );
  });

  it("guides the steward to check wallet activity and lets them explicitly clear an unconfirmed top-up without a hash", async () => {
    const user = userEvent.setup();
    const onClearUnconfirmed = vi.fn();
    renderWithProviders(
      <RewardSafeTopUpDialog
        {...dialogProps({
          txState: {
            status: "unconfirmed",
            amount: 50_000_000n,
            transactionHash: null,
            explorerUrl: null,
          },
          onClearUnconfirmed,
        })}
      />
    );
    const dialog = screen.getByRole("dialog", { name: "Top Up Reward Safe" });
    expect(within(dialog).getByText("Check your wallet before sending again")).toBeVisible();
    expect(within(dialog).getByText(/Check your wallet's activity/i)).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: /Send|Check Status/i })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Clear Notice" }));
    expect(onClearUnconfirmed).toHaveBeenCalledTimes(1);
  });

  it("opens the unavailable explanation when clicking Top Up from PoolStatusCard without a Safe", async () => {
    const user = userEvent.setup();
    const noop = () => undefined;
    renderWithProviders(
      <PoolStatusCard
        console={storyPoolConsole()}
        onEditSettings={noop}
        onPause={noop}
        onClosePool={noop}
        onCompostPool={noop}
        onReopenPool={noop}
        onReviewLive={noop}
        rewardSafe={{
          target: null,
          unavailableReason: "no-registered-safe",
          hasRegisteredSafe: false,
          balance: null,
          isLoading: false,
          isFetching: false,
          isError: false,
          refetch: vi.fn(async () => undefined),
        }}
      />
    );
    expect(screen.getByText("Not registered")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Top Up" }));
    expect(screen.getByText("Reward Safe top-up unavailable")).toBeVisible();
  });

  it("exposes Top Up directly in CommitmentUsdcShares when the Safe balance is short", async () => {
    const user = userEvent.setup();
    const onTopUp = vi.fn();
    renderWithProviders(
      <CommitmentUsdcShares
        shares={[
          {
            promiseChainId: 42161,
            promiseModule: "0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a",
            commitmentId: 1n,
            token: TARGET.token.address,
            recipient: STEWARD,
            amount: 20_000_000n,
            shareId: `0x${"11".repeat(32)}`,
            paidBy: null,
          },
        ]}
        owed={[
          {
            promiseChainId: 42161,
            promiseModule: "0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a",
            commitmentId: 1n,
            token: TARGET.token.address,
            recipient: STEWARD,
            amount: 20_000_000n,
            shareId: `0x${"11".repeat(32)}`,
            paidBy: null,
          },
        ]}
        symbol="USDC"
        decimals={6}
        payerAvailable
        safe={TARGET.safe}
        beneficiarySafeMissing={false}
        splitFixed
        payment={{ status: "refused", refusal: "insufficient-balance" }}
        paymentReading={false}
        paymentReadFailed={false}
        viewer={STEWARD}
        isOnline
        readFailed={false}
        isPaying={false}
        onPay={vi.fn()}
        onSync={vi.fn()}
        onRecheck={vi.fn()}
        onTopUp={onTopUp}
      />
    );
    await user.click(screen.getByRole("button", { name: "Top Up" }));
    expect(onTopUp).toHaveBeenCalledTimes(1);
  });
});
