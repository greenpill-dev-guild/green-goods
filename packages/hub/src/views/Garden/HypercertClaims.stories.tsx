import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import { withAdminIdentity } from "../../../../shared/.storybook/decorators";
import { daysAgo } from "../../../../shared/.storybook/fixtures";
import { HypercertClaims } from "./HypercertClaims";

const meta: Meta<typeof HypercertClaims> = {
  title: "Admin/Workflows/Garden/HypercertClaims",
  component: HypercertClaims,
  decorators: [withAdminIdentity],
  args: { claims: [], isRetrying: false, onRetry: fn() },
};

export default meta;
type Story = StoryObj<typeof HypercertClaims>;

export const Claimed: Story = {
  args: {
    claims: [
      {
        id: "claim-1",
        claimant: "0x1234567890AbcdEF1234567890aBcdef12345678",
        units: 40_000n,
        claimedAt: daysAgo(4),
        txHash: `0x${"1".repeat(64)}`,
      },
    ],
  },
};

export const NoClaims: Story = {};

/** The claims could not be read, which is not the same as none yet. */
export const Unavailable: Story = { args: { claims: undefined } };
