import {
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  resolveRewardSafeTopUpTarget,
  rewardSafeTxExplorerUrl,
} from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import type { Hex } from "viem";
import { RewardSafeTopUpDialog } from "./RewardSafeTopUpDialog";

const REGISTERED_GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
const STEWARD = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const TX_HASH = `0x${"d4".repeat(32)}` as Hex;
const EXPLORER_URL = rewardSafeTxExplorerUrl(TX_HASH, REWARD_SAFE_TOP_UP_CHAIN_ID);
const RESOLVED = resolveRewardSafeTopUpTarget(REWARD_SAFE_TOP_UP_CHAIN_ID, REGISTERED_GARDEN);
if (RESOLVED.status !== "ready") throw new Error("Expected registered Arbitrum One Safe fixture");
const REWARD_TARGET = RESOLVED.target;

const meta: Meta<typeof RewardSafeTopUpDialog> = {
  title: "Admin/Pool/RewardSafeTopUpDialog",
  component: RewardSafeTopUpDialog,
  tags: ["autodocs", "storybook-ci"],
  parameters: {
    docs: {
      description: {
        component:
          "Medium (672px) dialog for topping up a garden's registered Arbitrum One reward Safe with native USDC (PRD-1696): enter amount, review non-editable destination Safe and source wallet, sign, and follow pending, unconfirmed, and confirmed states without triggering duplicate deposits.",
      },
    },
  },
  args: {
    open: true,
    onOpenChange: fn(),
    target: { gardenName: "Rocinha", isProtocol: false },
    tone: "garden",
    rewardTarget: REWARD_TARGET,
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
    onSwitchNetwork: fn(),
    onSend: fn(),
    onCheckStatus: fn(),
    onClearUnconfirmed: fn(),
    onReset: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof RewardSafeTopUpDialog>;

/** Enter a USDC amount, validate bounds, and advance to the pre-signature review screen. */
export const EnterAmount: Story = {
  play: async ({ args }) => {
    const dialog = await screen.findByRole("dialog", { name: "Top Up Reward Safe" });
    await waitFor(() => expect(dialog).toBeVisible());
    const input = within(dialog).getByRole("textbox", { name: /Amount \(USDC\)/i });
    await userEvent.type(input, "25.5");
    await userEvent.click(within(dialog).getByRole("button", { name: "Review Top-Up" }));
    await expect(within(dialog).getByText("Native USDC")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Send 25.5 USDC" }));
    await expect(args.onSend).toHaveBeenCalledWith(25_500_000n);
  },
  parameters: { a11y: { test: "todo" } },
};

/** Pre-signature review showing source wallet, native USDC on Arbitrum One, and registered Safe. */
export const Review: Story = {
  args: { initialStep: "review", initialAmount: "50" },
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("170 USDC")).toBeVisible();
    await expect(within(dialog).getByRole("button", { name: "Send 50 USDC" })).toBeVisible();
  },
  parameters: { a11y: { test: "todo" } },
};

/** Wallet is connected to another network and prompted to switch to Arbitrum One first. */
export const WrongNetwork: Story = {
  args: { walletChainId: 42220, isWrongNetwork: true },
  play: async ({ args }) => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText(/Your wallet is on Celo/i)).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Switch to Arbitrum One" }));
    await expect(args.onSwitchNetwork).toHaveBeenCalledTimes(1);
  },
  parameters: { a11y: { test: "todo" } },
};

/** Waiting for the steward to approve the ERC-20 transfer in their wallet. */
export const WaitingForWallet: Story = {
  args: {
    isSending: true,
    txState: { status: "waiting-wallet", amount: 50_000_000n },
  },
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("Confirm in your wallet")).toBeVisible();
  },
  parameters: { a11y: { test: "todo" } },
};

/** Transaction submitted to Arbitrum One and awaiting on-chain confirmation. */
export const PendingTransaction: Story = {
  args: {
    isSending: true,
    txState: {
      status: "pending-tx",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl: EXPLORER_URL,
    },
  },
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("Pending confirmation")).toBeVisible();
    await expect(within(dialog).getByRole("link", { name: /View on Arbiscan/i })).toHaveAttribute(
      "href",
      EXPLORER_URL
    );
  },
  parameters: { a11y: { test: "todo" } },
};

/** Submitted transaction is still unconfirmed: keeps hash, checks status, disables duplicate send. */
export const UnconfirmedTransaction: Story = {
  args: {
    txState: {
      status: "unconfirmed",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl: EXPLORER_URL,
    },
  },
  play: async ({ args }) => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).queryByRole("button", { name: /Send/i })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Check Status" }));
    await expect(args.onCheckStatus).toHaveBeenCalledTimes(1);
  },
  parameters: { a11y: { test: "todo" } },
};

/** Restored after reload while wallet prompt was open: no hash, guides wallet check and explicit clear. */
export const UnconfirmedWithoutHash: Story = {
  args: {
    txState: {
      status: "unconfirmed",
      amount: 50_000_000n,
      transactionHash: null,
      explorerUrl: null,
    },
  },
  play: async ({ args }) => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("Check your wallet before sending again")).toBeVisible();
    await expect(within(dialog).queryByRole("button", { name: /Send/i })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Clear Notice" }));
    await expect(args.onClearUnconfirmed).toHaveBeenCalledTimes(1);
  },
  parameters: { a11y: { test: "todo" } },
};

/** Deposit confirmed on Arbitrum One with Arbiscan receipt link and refreshed Safe balance. */
export const ConfirmedDeposit: Story = {
  args: {
    safeBalance: 170_000_000n,
    txState: {
      status: "confirmed",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl: EXPLORER_URL,
    },
  },
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("Deposit confirmed")).toBeVisible();
    await expect(within(dialog).getByText("170 USDC")).toBeVisible();
    await expect(within(dialog).getByRole("link", { name: /View on Arbiscan/i })).toHaveAttribute(
      "href",
      EXPLORER_URL
    );
  },
  parameters: { a11y: { test: "todo" } },
};

/** Steward declined the signature request in their wallet; nothing was sent. */
export const DeclinedSignature: Story = {
  args: {
    initialStep: "review",
    initialAmount: "50",
    txState: {
      status: "declined",
      amount: 50_000_000n,
      title: "Signature declined",
      message: "You declined the request in your wallet. Nothing was sent.",
    },
  },
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("Signature declined")).toBeVisible();
  },
  parameters: { a11y: { test: "todo" } },
};

/** Transaction reverted on Arbitrum One, keeping the Arbiscan receipt link visible. */
export const RevertedTransaction: Story = {
  args: {
    initialStep: "review",
    initialAmount: "50",
    txState: {
      status: "reverted",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl: EXPLORER_URL,
      title: "Transaction reverted",
      message: "ERC20: transfer amount exceeds balance",
    },
  },
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("Transaction reverted")).toBeVisible();
    await expect(within(dialog).getByRole("link", { name: /View on Arbiscan/i })).toHaveAttribute(
      "href",
      EXPLORER_URL
    );
  },
  parameters: { a11y: { test: "todo" } },
};

/** Garden has no registered reward Safe on Arbitrum One: explains unavailability with no form. */
export const NoRegisteredSafe: Story = {
  args: {
    rewardTarget: null,
    unavailableReason: "no-registered-safe",
  },
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("Reward Safe top-up unavailable")).toBeVisible();
    await expect(within(dialog).queryByRole("textbox")).toBeNull();
  },
  parameters: { a11y: { test: "todo" } },
};

/** No wallet is connected yet: guides the steward to connect before entering an amount. */
export const WalletNotConnected: Story = {
  args: {
    account: null,
    walletBalance: null,
  },
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(
      within(dialog).getByText("Connect a wallet to top up this garden's reward Safe.")
    ).toBeVisible();
  },
  parameters: { a11y: { test: "todo" } },
};
