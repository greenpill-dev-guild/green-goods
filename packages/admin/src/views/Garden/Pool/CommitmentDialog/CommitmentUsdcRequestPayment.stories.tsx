import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { STORYBOOK_ADMIN_SHELL_SEEDS } from "../../../../../../shared/.storybook/adminFixtures";
import {
  withAdminIdentity,
  withSeededQueryClient,
} from "../../../../../../shared/.storybook/decorators";
import { usdcOnlyTermsFixture } from "../../../../../../shared/.storybook/usdcOnlyRewardFixture";
import { storyCommitment } from "../poolStoryCommitments";
import { CommitmentUsdcRequestPayment } from "./CommitmentUsdcRequestPayment";

const terms = usdcOnlyTermsFixture();
const meta: Meta<typeof CommitmentUsdcRequestPayment> = {
  title: "Admin/Pool/CommitmentUsdcRequestPayment",
  component: CommitmentUsdcRequestPayment,
  tags: ["autodocs", "storybook-ci"],
  parameters: {
    docs: {
      description: {
        component:
          "An accepted Request shows its USDC amount and paying Safe before its recipient shares are fixed.",
      },
    },
  },
  decorators: [withAdminIdentity, withSeededQueryClient(STORYBOOK_ADMIN_SHELL_SEEDS)],
  args: {
    commitment: storyCommitment({ ...terms.request, onchainState: "ACCEPTED" }),
    contributors: [],
    rewardVersion: 2,
    isOnline: true,
  },
};
export default meta;
type Story = StoryObj<typeof CommitmentUsdcRequestPayment>;

export const BeforeFulfillment: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("20 USDC")).toBeVisible();
    await expect(canvas.getByText("Arbitrum One")).toBeVisible();
    await expect(canvas.getByTitle(terms.safe)).toBeVisible();
    await expect(canvas.queryByRole("checkbox")).toBeNull();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};
