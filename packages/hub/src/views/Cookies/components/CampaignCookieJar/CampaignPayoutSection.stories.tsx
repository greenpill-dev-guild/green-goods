import { WEEKLY_STEWARD_PILOT } from "@green-goods/shared/public-contracts/steward-pilot";
import { getCampaignCookieJarPayoutAssets } from "@green-goods/shared/utils/cookie-jar-campaign";
import { useIntl } from "react-intl";
import { within, expect } from "storybook/test";
import type { Meta, StoryObj } from "@storybook/react";
import {
  campaignCookieJarCreateFormProps,
  campaignCookieJarStoryDecorators,
} from "./CampaignCookieJar.stories.fixtures";
import { CampaignPayoutSection } from "./CampaignPayoutSection";

const meta: Meta<typeof CampaignPayoutSection> = {
  title: "Admin/Workflows/Community/Payouts/CampaignCookieJar/PayoutSection",
  component: CampaignPayoutSection,
  tags: ["autodocs"],
  decorators: campaignCookieJarStoryDecorators,
};

export default meta;
type Story = StoryObj<typeof CampaignPayoutSection>;

export const Default: Story = {
  render: () => <CampaignPayoutSection {...campaignCookieJarCreateFormProps} />,
};

export const WeeklyPilot: Story = {
  tags: ["storybook-ci"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText(/Claim schedule/)).toHaveValue("weekly");
    const amount = canvas.getByLabelText(/Claim amount per steward/);
    await expect(amount).toHaveValue(WEEKLY_STEWARD_PILOT.amount);
    await expect(amount).toHaveAttribute("readonly");
  },
  render: function Render() {
    const { formatMessage } = useIntl();
    return (
      <CampaignPayoutSection
        {...campaignCookieJarCreateFormProps}
        formatMessage={formatMessage}
        weeklyAvailable
        payoutAssets={getCampaignCookieJarPayoutAssets(WEEKLY_STEWARD_PILOT.chainId)}
        selectedAssetId="usdc"
        tokenSymbol="USDC"
        claimAmount={WEEKLY_STEWARD_PILOT.amount}
        claimSchedule="weekly"
      />
    );
  },
};
