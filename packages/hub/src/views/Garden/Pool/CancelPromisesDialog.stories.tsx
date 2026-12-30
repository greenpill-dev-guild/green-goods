import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import type { Meta, StoryObj } from "@storybook/react";
import { STORYBOOK_ADMIN_SHELL_SEEDS } from "../../../../../shared/.storybook/adminFixtures";
import {
  withAdminIdentity,
  withSeededQueryClient,
} from "../../../../../shared/.storybook/decorators";
import { CancelPromisesDialog } from "./CancelPromisesDialog";
import { STORY_GARDEN } from "./poolStoryFixtures";
import { STORY_GROUP_COPIES } from "./poolStoryGroups";

const OPTIONS = STORY_GROUP_COPIES.slice(0, 4).map((commitment, index) => ({
  commitment:
    index === 3
      ? { ...commitment, onchainState: "ACCEPTED" as const }
      : { ...commitment, onchainState: "REQUESTED" as const },
  title: index === 3 ? "Weekly bucket drop-off (in progress)" : "Weekly bucket drop-off",
}));

const meta: Meta<typeof CancelPromisesDialog> = {
  title: "Admin/Pool/CancelPromisesDialog",
  component: CancelPromisesDialog,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Bulk promise cancellation from a group inspector or the Promises list. Lets a steward select multiple unwanted promises, enter one shared reason, and cancel them in one flow across wallet, Safe, email, or passkey sign-ins.",
      },
    },
  },
  args: {
    open: true,
    onClose: () => undefined,
    onCancelled: () => undefined,
    chainId: DEFAULT_CHAIN_ID,
    garden: STORY_GARDEN,
    isProtocol: false,
    tone: "garden",
    record: "Weekly bucket drop-off",
    options: OPTIONS,
    defaultSelectAvailable: true,
  },
  decorators: [withAdminIdentity, withSeededQueryClient([...STORYBOOK_ADMIN_SHELL_SEEDS])],
};

export default meta;
type Story = StoryObj<typeof CancelPromisesDialog>;

/** Opened from a group inspector with available promises pre-selected. */
export const FromGroup: Story = {};

/** Opened from the Promises list with nothing pre-selected until the steward picks rows. */
export const FromList: Story = {
  args: {
    record: undefined,
    defaultSelectAvailable: false,
  },
};
