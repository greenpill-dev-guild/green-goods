import { useOnlineStatus } from "@green-goods/shared/hooks/app/useOnlineStatus";
import { useUser } from "@green-goods/shared/hooks/auth/useUser";
import { useGardens } from "@green-goods/shared/hooks/blockchain/useBaseLists";
import { useCurrentChain } from "@green-goods/shared/hooks/blockchain/useChainConfig";
import { useSendableTokens } from "@green-goods/shared/hooks/blockchain/useSendableTokens";
import { useSendToken } from "@green-goods/shared/hooks/blockchain/useSendToken";
import type { Meta, StoryObj } from "@storybook/react";
import { fn, mocked } from "storybook/test";
import { withSeededQueryClient } from "../../../../../../shared/.storybook/decorators";
import { STORYBOOK_NOW_SECONDS } from "../../../../../../shared/.storybook/fixtures";
import { resetHookMocks } from "../../../../../../shared/.storybook/moduleMocks";
import { SendTab } from "../SendTab";
import { VALR_CASH_OUT_TOKEN, ZAR_RATE_QUERY_KEY } from "./valrCashOut";

const ACCOUNT = "0x2aa64e6d80390f5c017f0313cb908051be2fd35e";
const RECEIPT = `0x${"a".repeat(64)}` as const;

const meta: Meta<typeof SendTab> = {
  title: "Client/Sheets/VALR Cash Out",
  component: SendTab,
  tags: ["autodocs"],
  parameters: { layout: "fullscreen" },
  decorators: [
    withSeededQueryClient([
      [
        ZAR_RATE_QUERY_KEY,
        { rate: 17.5, date: new Date(STORYBOOK_NOW_SECONDS * 1000).toISOString().slice(0, 10) },
      ],
    ]),
    (Story) => (
      <main className="mx-auto flex h-dvh max-w-lg flex-col overflow-hidden border-x border-stroke-soft-200 bg-bg-white-0">
        <Story />
      </main>
    ),
  ],
};

export default meta;

function withDignityAccount(authMode: "passkey" | "wallet") {
  return () => {
    mocked(useUser).mockReturnValue({
      primaryAddress: ACCOUNT,
      authMode,
    } as unknown as ReturnType<typeof useUser>);
    mocked(useCurrentChain).mockReturnValue(42161);
    mocked(useOnlineStatus).mockReturnValue(true);
    mocked(useGardens).mockReturnValue({
      data: [{ chainId: 42161, tokenID: 18n, gardeners: [ACCOUNT] }],
    } as unknown as ReturnType<typeof useGardens>);
    mocked(useSendableTokens).mockReturnValue({
      tokens: [{ ...VALR_CASH_OUT_TOKEN!, balance: 12_500_000n, errored: false }],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: fn(async () => undefined),
    });
    mocked(useSendToken).mockReturnValue({
      mutate: fn<ReturnType<typeof useSendToken>["mutate"]>((input, callbacks) =>
        callbacks?.onSuccess?.(
          { account: ACCOUNT, hash: RECEIPT, sponsored: authMode === "passkey" },
          input,
          undefined,
          {} as never
        )
      ),
      isPending: false,
      isError: false,
      notice: null,
    } as unknown as ReturnType<typeof useSendToken>);
    return resetHookMocks(
      useUser,
      useCurrentChain,
      useOnlineStatus,
      useGardens,
      useSendableTokens,
      useSendToken
    );
  };
}

export const DignityGardener: StoryObj<typeof SendTab> = {
  beforeEach: withDignityAccount("passkey"),
};

export const DignityWalletGardener: StoryObj<typeof SendTab> = {
  beforeEach: withDignityAccount("wallet"),
};
