import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import {
  type UsdcReceiptScenario,
  usdcOnlyRewardFixture,
} from "../../../../../../shared/.storybook/usdcOnlyRewardFixture";
import { CommitmentUsdcReceiptList } from "./CommitmentUsdcReceiptList";

const meta = {
  title: "Admin/Pool/CommitmentUsdcReceiptList",
  component: CommitmentUsdcReceiptList,
  tags: ["autodocs", "storybook-ci"],
  decorators: [
    (Story) => (
      <div className="max-w-xl p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CommitmentUsdcReceiptList>;

export default meta;
type Story = StoryObj<typeof meta>;

function receiptArgs(scenario: UsdcReceiptScenario) {
  const { leg, shares, safe, remaining, needsReconciliation } = usdcOnlyRewardFixture(scenario);
  return {
    shares,
    safe,
    symbol: leg.symbol,
    decimals: leg.decimals,
    summary: { chainId: leg.chainId, amount: leg.amount, remaining, needsReconciliation },
  };
}

export const UsdcOnly: Story = {
  args: receiptArgs("unpaid"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Arbitrum One")).toBeVisible();
    await expect(canvas.getAllByText("20 USDC")).toHaveLength(2);
    await expect(canvas.getByText("12 USDC, not paid yet")).toBeVisible();
    await expect(canvas.getByText("8 USDC, not paid yet")).toBeVisible();
    await expect(canvas.queryByText(/G\$/)).toBeNull();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const UsdcOnlyPartlyPaid: Story = {
  args: receiptArgs("partly-paid"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("20 USDC")).toBeVisible();
    await expect(canvas.getByText("8 USDC, paid by the garden")).toBeVisible();
    await expect(canvas.getByText("12 USDC, not paid yet")).toBeVisible();
    await expect(
      canvas.getByText("Left to pay").closest("dt")?.nextElementSibling
    ).toHaveTextContent("12 USDC");
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const UsdcOnlyReceiptsDisagree: Story = {
  args: receiptArgs("receipts-disagree"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("20 USDC")).toBeVisible();
    await expect(canvas.getByText("8 USDC, paid by the garden")).toBeVisible();
    await expect(canvas.getByText("12 USDC, receipt unconfirmed")).toBeVisible();
    await expect(
      canvas.getByText("Left to pay").closest("dt")?.nextElementSibling
    ).toHaveTextContent(
      "Unknown. The promise is marked paid, but some shares have no confirmed receipt."
    );
    await expect(canvas.queryByText(/not paid yet/)).toBeNull();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};
