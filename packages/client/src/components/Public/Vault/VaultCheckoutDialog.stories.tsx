import { useUser } from "@green-goods/shared/hooks/auth/useUser";
import { useEnsName } from "@green-goods/shared/hooks/blockchain/useEnsName";
import { useEthUsdPrice } from "@green-goods/shared/hooks/blockchain/useEthUsdPrice";
import { useOctantVaultWalletBalances } from "@green-goods/shared/hooks/vault/useOctantVaultWalletBalances";
import { useOctantVaultWalletEndow } from "@green-goods/shared/hooks/vault/useOctantVaultWalletEndow";
import { useDepositPlan } from "@green-goods/shared/hooks/vault/useVaultDeposit";
import { useWrapEthToWeth } from "@green-goods/shared/hooks/vault/useWrapEthToWeth";
import { getOctantVaultCampaigns } from "@green-goods/shared/modules/vault-crowdfunding/copy";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, fn, mocked, screen, userEvent } from "storybook/test";
import PublicWalletRuntimeProviders from "@/components/Public/PublicWalletRuntimeProviders";
import { withAdminIdentity } from "../../../../../shared/.storybook/decorators";
import { resetHookMocks } from "../../../../../shared/.storybook/moduleMocks";
import { VaultCheckoutDialog } from "./VaultCheckoutDialog";

const send = fn();
const wrap = fn();
const read = fn();
function wallet({ atomic = true, held = false } = {}) {
  return () => {
    send.mockClear();
    wrap.mockClear();
    read.mockClear();
    mocked(PublicWalletRuntimeProviders).mockImplementation(
      ({ children }: { children: ReactNode }) => <>{children}</>
    );
    mocked(useUser).mockReturnValue({
      authMode: "wallet",
      primaryAddress: "0x1111111111111111111111111111111111111111",
    } as unknown as ReturnType<typeof useUser>);
    mocked(useEnsName).mockReturnValue({ data: null } as ReturnType<typeof useEnsName>);
    mocked(useEthUsdPrice).mockReturnValue({
      hasFeed: true,
      priceAnswer: 300000000000n,
      isLoading: false,
    } as ReturnType<typeof useEthUsdPrice>);
    mocked(useOctantVaultWalletBalances).mockReturnValue({
      nativeBalance: 20000000000000000n,
      assetBalance: 4000000000000000n,
      gasPrice: 1000000000n,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: fn(),
    } as unknown as ReturnType<typeof useOctantVaultWalletBalances>);
    mocked(useDepositPlan).mockReturnValue({
      atomic,
      isPaused: held,
      holdFeedback: held
        ? {
            title: "Check this deposit",
            message: "Its outcome is unknown.",
            detail: "0.01 WETH",
            hasUnreadValues: false,
            isSettling: false,
            onCheckAgain: read,
            onMoveOn: fn(),
          }
        : null,
    } as unknown as ReturnType<typeof useDepositPlan>);
    mocked(useOctantVaultWalletEndow).mockReturnValue({
      mutate: send,
      reset: fn(),
      isPending: false,
      error: null,
    } as unknown as ReturnType<typeof useOctantVaultWalletEndow>);
    mocked(useWrapEthToWeth).mockReturnValue({
      mutate: wrap,
      reset: fn(),
      isPending: false,
      error: null,
    } as unknown as ReturnType<typeof useWrapEthToWeth>);
    return resetHookMocks(
      PublicWalletRuntimeProviders,
      useUser,
      useEnsName,
      useEthUsdPrice,
      useDepositPlan,
      useOctantVaultWalletBalances,
      useOctantVaultWalletEndow,
      useWrapEthToWeth
    );
  };
}

/** Real checkout, with wallet/data seams mocked. These stories never sign or broadcast. */
const meta: Meta<typeof VaultCheckoutDialog> = {
  title: "Client/Public/Vault/VaultCheckoutDialog",
  component: VaultCheckoutDialog,
  tags: ["autodocs", "storybook-ci"],
  parameters: { layout: "fullscreen" },
  decorators: [withAdminIdentity],
  args: { campaign: getOctantVaultCampaigns()[0], onClose: fn() },
};
export default meta;
type Story = StoryObj<typeof meta>;
const enterAmount = async () =>
  userEvent.type(await screen.findByLabelText("Amount to endow"), "30");

export const AtomicCheckout: Story = {
  beforeEach: wallet(),
  play: async () => {
    await enterAmount();
    const submit = screen.getByRole("button", { name: "Confirm endowment (1/1)" });
    await expect(submit).toBeEnabled();
    await expect(screen.queryByRole("button", { name: /Wrap ETH/ })).not.toBeInTheDocument();
    await userEvent.click(submit);
    await expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ atomic: true, wrapAmount: 6000000000000000n }),
      expect.anything()
    );
    await expect(wrap).not.toHaveBeenCalled();
    await expect(submit).toHaveAttribute("aria-disabled", "true");
    await expect(submit).toHaveTextContent("Confirm endowment (1/1)");
  },
};
export const SequentialCheckout: Story = {
  beforeEach: wallet({ atomic: false }),
  play: async () => {
    await enterAmount();
    await expect(screen.getByRole("button", { name: "Wrap ETH (1/3)" })).toBeEnabled();
  },
};
export const HeldCheckout: Story = {
  beforeEach: wallet({ held: true }),
  play: async () => {
    await enterAmount();
    await expect(screen.getByRole("button", { name: "Confirm endowment (1/1)" })).toBeDisabled();
    const check = screen.getByRole("button", { name: /Check again/i });
    await userEvent.click(check);
    await expect(read).toHaveBeenCalled();
  },
};
