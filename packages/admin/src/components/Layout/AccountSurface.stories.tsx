import type { Meta, StoryObj } from "@storybook/react";
import type { AccountSheetTab } from "@green-goods/shared/hooks/admin-ui/layout/accountSheet.events";
import { useState } from "react";
import { STORYBOOK_ADMIN_SHELL_SEEDS } from "../../../../shared/.storybook/adminFixtures";
import {
  withAdminIdentity,
  withRouter,
  withSeededQueryClient,
} from "../../../../shared/.storybook/decorators";
import { AccountTabList, AccountTabPanels } from "./AccountSurface";

interface AccountSurfaceStoryArgs {
  initialTab: AccountSheetTab;
}

function AccountSurfaceStory({ initialTab }: AccountSurfaceStoryArgs) {
  const [activeTab, setActiveTab] = useState<AccountSheetTab>(initialTab);

  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      <AccountTabList activeTab={activeTab} onTabChange={setActiveTab} />
      <AccountTabPanels activeTab={activeTab} />
    </div>
  );
}

const meta: Meta<AccountSurfaceStoryArgs> = {
  title: "Admin/Shell/AccountSurface",
  component: AccountSurfaceStory,
  tags: ["autodocs"],
  decorators: [
    withRouter(),
    withAdminIdentity,
    withSeededQueryClient(STORYBOOK_ADMIN_SHELL_SEEDS),
    (Story) => (
      <div className="mx-auto max-w-xl p-4">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "The `AccountTabList` and `AccountTabPanels` the Profile page draws, rendered with Storybook auth, wagmi, and deterministic query seeds. Use the initial tab control to inspect tab-panel composition.",
      },
    },
  },
  args: {
    initialTab: "profile",
  },
  argTypes: {
    initialTab: {
      control: "inline-radio",
      options: ["profile", "settings"],
    },
  },
};

export default meta;
type Story = StoryObj<AccountSurfaceStoryArgs>;

export const ProfileTab: Story = {
  render: (args) => <AccountSurfaceStory {...args} />,
};

export const SettingsTab: Story = {
  render: (args) => <AccountSurfaceStory {...args} />,
  args: {
    initialTab: "settings",
  },
};
