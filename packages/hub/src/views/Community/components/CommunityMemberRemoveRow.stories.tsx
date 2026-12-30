import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import {
  withAdminIdentity,
  withDataRouter,
  withSeededQueryClient,
} from "../../../../../shared/.storybook/decorators";
import { FIXTURE_IMAGE_PROFILE } from "../../../../../shared/.storybook/fixtures";
import { CommunityMemberRemoveRow } from "./CommunityMemberRemoveRow";
import { storyRoster, storyRosterIdentity } from "./communityStoryFixtures";

const GARDENER = storyRoster[2]!;

const meta = {
  title: "Admin/Workflows/Community/MemberRemoveRow",
  component: CommunityMemberRemoveRow,
  tags: ["autodocs"],
  decorators: [
    withAdminIdentity,
    withDataRouter("/community/members"),
    withSeededQueryClient(storyRosterIdentity(FIXTURE_IMAGE_PROFILE)),
  ],
  parameters: { layout: "padded" },
  args: {
    state: {
      kind: "confirming",
      address: GARDENER.address,
      remainingRoles: GARDENER.roles,
    },
    onCancel: fn(),
    onConfirm: fn(),
  },
} satisfies Meta<typeof CommunityMemberRemoveRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ConfirmOpen: Story = {};

export const WaitingForWallet: Story = {
  args: {
    state: {
      kind: "waiting-wallet",
      address: GARDENER.address,
      remainingRoles: GARDENER.roles,
    },
  },
};

export const PendingTransaction: Story = {
  args: {
    state: {
      kind: "pending",
      address: GARDENER.address,
      remainingRoles: GARDENER.roles,
    },
  },
};

export const DeclinedRetryable: Story = {
  args: {
    state: {
      kind: "error",
      address: GARDENER.address,
      remainingRoles: GARDENER.roles,
      message: "Transaction canceled. Try again when you're ready.",
      retryable: true,
    },
  },
};

export const SafeProposalPending: Story = {
  args: {
    state: {
      kind: "proposed",
      address: GARDENER.address,
    },
  },
};
