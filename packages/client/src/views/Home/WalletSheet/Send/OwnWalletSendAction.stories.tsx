import { CELO_G_DOLLAR_TOKEN } from "@green-goods/shared/config/tokens";
import type { SendableTokenBalance } from "@green-goods/shared/hooks/blockchain/useSendableTokens";
import type { useSendToken } from "@green-goods/shared/hooks/blockchain/useSendToken";
import { useSendFlowController } from "@green-goods/shared/hooks/client-ui/wallet/useSendFlowController";
import { type SendStep, validateSendAmount } from "@green-goods/shared/modules/wallet/send-flow";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, mocked, screen, userEvent } from "storybook/test";
import { resetHookMocks } from "../../../../../../shared/.storybook/moduleMocks";
import { OwnWalletSendAction } from "./OwnWalletSendAction";
import { saveOwnWallet } from "./ownWallet";

const ACCOUNT = "0x2aa64e6d80390f5c017f0313cb908051be2fd35e" as Address;
const OWN_WALLET = "0x71C7656EC7ab88b098defB751B7401B5f6d8976F" as Address;
const TOKEN: SendableTokenBalance = {
  ...CELO_G_DOLLAR_TOKEN,
  balance: 160_830_530_000_000_000_000_000n,
  errored: false,
};

type Controller = ReturnType<typeof useSendFlowController>;
type SendMutation = ReturnType<typeof useSendToken>;

/** How the send ends once it is pressed. */
function sendEnding(confirmation?: "pending"): SendMutation {
  return {
    isPending: false,
    notice: null,
    cancelWalletWait: fn(),
    mutate: fn<SendMutation["mutate"]>((input, callbacks) =>
      callbacks?.onSuccess?.(
        { account: ACCOUNT, hash: `0x${"a".repeat(64)}`, sponsored: true, confirmation },
        input,
        undefined,
        {} as never
      )
    ),
  } as unknown as SendMutation;
}

/** Green Goods' gas sponsor turned the send down, so nothing went out. */
const feeNotCovered = {
  isPending: false,
  notice: "fee-not-covered",
  cancelWalletWait: fn(),
  mutate: fn<SendMutation["mutate"]>((input, callbacks) =>
    callbacks?.onError?.(new Error("Refused"), input, undefined, {} as never)
  ),
} as unknown as SendMutation;

function atStep({
  step,
  amountInput = "",
  isSending = false,
  saved = false,
}: {
  step: SendStep;
  amountInput?: string;
  isSending?: boolean;
  saved?: boolean;
}) {
  return () => {
    localStorage.removeItem(`green-goods:own-wallet:celo-gdollar:v1:${ACCOUNT}`);
    if (saved) saveOwnWallet(ACCOUNT, OWN_WALLET);
    const validation = validateSendAmount(TOKEN, amountInput);
    const amount = validation.parsedAmount;
    mocked(useSendFlowController).mockImplementation(
      ({ sendMutation }) =>
        ({
          step,
          recipient: { address: OWN_WALLET, source: "manual" },
          selectedToken: TOKEN,
          amountInput,
          validation,
          canAdvance: validation.valid,
          isSending,
          feeQuote: {
            amount,
            fee: 0n,
            senderPays: false,
            totalDebit: amount,
            recipientAmount: amount,
          },
          acts: {
            back: fn(),
            changeAmount: fn(),
            editRecipient: fn(),
            executeSend: () =>
              sendMutation.mutate(
                { token: TOKEN, to: OWN_WALLET, amount, note: "" },
                { onSuccess: fn() }
              ),
            primary: async () => true,
            selectRecipient: fn(),
            selectToken: fn(),
            startSend: fn(),
          },
        }) as unknown as Controller
    );
    return resetHookMocks(useSendFlowController);
  };
}

const open = async () =>
  userEvent.click(await screen.findByRole("button", { name: "Send to my own wallet" }));

/**
 * Sends G$ from a passkey or email account to the person's own wallet outside the app. The first
 * send asks for the address; later ones open on the amount. The send flow controller is mocked per
 * story, so each step renders without reading the token fee from Celo.
 */
const meta: Meta<typeof OwnWalletSendAction> = {
  title: "Client/Sheets/Send to Own Wallet",
  component: OwnWalletSendAction,
  tags: ["autodocs", "storybook-ci"],
  parameters: { layout: "fullscreen" },
  globals: { viewport: { value: "mobile" } },
  args: {
    account: ACCOUNT,
    token: TOKEN,
    canSend: true,
    isOnline: true,
    sendMutation: sendEnding(),
  },
  decorators: [
    (Story) => (
      <main className="min-h-dvh bg-bg-white-0 p-4">
        <Story />
      </main>
    ),
  ],
};
export default meta;
type Story = StoryObj<typeof OwnWalletSendAction>;

export const FirstTime: Story = {
  beforeEach: atStep({ step: "recipient" }),
  play: async () => {
    await open();
    await expect(await screen.findByText("Find your wallet address")).toBeVisible();
    await expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  },
};

export const OwnAccountRefused: Story = {
  beforeEach: atStep({ step: "recipient" }),
  play: async () => {
    await open();
    await userEvent.type(await screen.findByLabelText("Your wallet address"), ACCOUNT);
    await expect(await screen.findByText(/This is your Green Goods address/)).toBeVisible();
    await expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  },
};

export const FirstAmount: Story = {
  beforeEach: atStep({ step: "amount", amountInput: "1000" }),
  play: async () => {
    await open();
    await expect(await screen.findByText(/First time\?/)).toBeVisible();
    await expect(screen.getByRole("button", { name: "Back" })).toBeVisible();
  },
};

export const SavedWallet: Story = {
  beforeEach: atStep({ step: "amount", amountInput: "50000", saved: true }),
  play: async () => {
    await open();
    await expect(await screen.findByRole("button", { name: "Change wallet" })).toBeVisible();
    await expect(screen.queryByText(/First time\?/)).not.toBeInTheDocument();
  },
};

export const Review: Story = {
  beforeEach: atStep({ step: "review", amountInput: "1000" }),
  play: async () => {
    await open();
    await expect(await screen.findByText(OWN_WALLET)).toBeVisible();
    await expect(screen.getByRole("button", { name: "Send G$" })).toBeEnabled();
  },
};

export const Sending: Story = {
  beforeEach: atStep({ step: "review", amountInput: "1000", isSending: true }),
  play: async () => {
    await open();
    await expect(await screen.findByRole("button", { name: "Send G$" })).toHaveAttribute(
      "aria-busy",
      "true"
    );
  },
};

export const Sent: Story = {
  beforeEach: atStep({ step: "review", amountInput: "1000" }),
  play: async () => {
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Send G$" }));
    await expect(await screen.findByText("1,000 G$ sent")).toBeVisible();
  },
};

export const FeeNotCovered: Story = {
  args: { sendMutation: feeNotCovered },
  beforeEach: atStep({ step: "review", amountInput: "1000" }),
  play: async () => {
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Send G$" }));
    const reason = await screen.findByText(/Nothing was sent, and your balance hasn't changed/);
    reason.scrollIntoView({ block: "center" });
    await expect(reason).toBeVisible();
  },
};

export const MayStillArrive: Story = {
  args: { sendMutation: sendEnding("pending") },
  beforeEach: atStep({ step: "review", amountInput: "1000" }),
  play: async () => {
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Send G$" }));
    await expect(await screen.findByText(/This transfer may still arrive/)).toBeVisible();
    await expect(screen.queryByRole("button", { name: "Send G$" })).not.toBeInTheDocument();
  },
};
