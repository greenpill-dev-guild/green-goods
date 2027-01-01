import { within, expect } from "storybook/test";
import type { Meta, StoryObj } from "@storybook/react";
import { CampaignAdvancedSection } from "./CampaignAdvancedSection";
import {
  campaignCookieJarCreateFormProps,
  campaignCookieJarStoryDecorators,
} from "./CampaignCookieJar.stories.fixtures";

const meta: Meta<typeof CampaignAdvancedSection> = {
  title: "Admin/Workflows/Community/Payouts/CampaignCookieJar/AdvancedSection",
  component: CampaignAdvancedSection,
  tags: ["autodocs"],
  decorators: campaignCookieJarStoryDecorators,
};

export default meta;
type Story = StoryObj<typeof CampaignAdvancedSection>;

export const Default: Story = {
  render: () => <CampaignAdvancedSection {...campaignCookieJarCreateFormProps} advancedOpen />,
};

export const WeeklyPilot: Story = {
  tags: ["storybook-ci"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText(/Extra allowlist addresses/)).toBeVisible();
    await expect(canvas.queryByLabelText(/Jar owner/)).toBeNull();
    await expect(canvas.queryByText("Use custom token")).toBeNull();
  },
  render: () => (
    <CampaignAdvancedSection
      {...campaignCookieJarCreateFormProps}
      claimSchedule="weekly"
      advancedOpen
    />
  ),
};
