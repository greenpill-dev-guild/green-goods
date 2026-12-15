import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import type {
  ConfirmQueueRow,
  ReviewConfirmQueueController,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { STORYBOOK_ADMIN_SHELL_SEEDS } from "../../../../../shared/.storybook/adminFixtures";
import { withSeededQueryClient } from "../../../../../shared/.storybook/decorators";
import { STORY_GARDEN, STORY_TO_CONFIRM } from "../../Garden/Pool/poolStoryFixtures";
import { ReviewConfirmSeveral } from "./ReviewConfirmSeveral";

const [group] = STORY_TO_CONFIRM.groups;
const base = group!.rows[0]!.commitment;

const row = (commitmentId: bigint): ConfirmQueueRow => ({
  commitment: { ...base, id: `${DEFAULT_CHAIN_ID}-${commitmentId}`, commitmentId },
  garden: STORY_GARDEN,
  gardenName: group!.gardenName,
  eligibility: "ORDINARY",
  title: `Bucket of waste, day ${commitmentId}`,
  state: { status: "waiting" },
  groupSize: null,
});

const ROWS = [row(8n), row(9n), row(10n)];

const controller = (
  overrides: Partial<ReviewConfirmQueueController> = {}
): ReviewConfirmQueueController => ({
  rows: ROWS,
  isOnline: true,
  isLoading: false,
  isError: false,
  isConfirming: false,
  isConfirmingSeveral: false,
  severalProgress: null,
  isDisputing: false,
  canConfirmTogether: () => true,
  signaturesFor: (count) => Math.ceil(count / 10),
  bundleWentWrong: () => false,
  acts: {
    confirm: async () => "job",
    confirmMany: async () => [],
    notYet: async () => "0x1",
  },
  ...overrides,
});

const meta: Meta<typeof ReviewConfirmSeveral> = {
  title: "Admin/Review/ReviewConfirmSeveral",
  component: ReviewConfirmSeveral,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Review's Confirm stage, ticked together: the bar that counts the ticked promises and the signatures they take, the one review that confirms them all, and what a press left unsent.",
      },
    },
  },
  args: {
    queue: controller(),
    chainId: DEFAULT_CHAIN_ID,
    tickedRows: ROWS,
    titleOf: (entry) => entry.title ?? "Promise",
    notSent: null,
    onNotSent: () => undefined,
  },
  decorators: [
    withSeededQueryClient(STORYBOOK_ADMIN_SHELL_SEEDS),
    (Story) => (
      <div className="max-w-2xl p-4" data-tone="review">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof ReviewConfirmSeveral>;

export const Ticked: Story = {
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole("region", {
      name: /promises to confirm together/i,
    });
    await expect(within(bar).getByText("3 promises to confirm")).toBeInTheDocument();
    await expect(within(bar).getByRole("button", { name: /^confirm 3 kept…$/i })).toBeEnabled();
  },
};

export const NotSentAfterRefusedBundle: Story = {
  args: { notSent: { count: 2, oneByOne: true } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(/2 promises aren’t confirmed yet/i)
    ).toBeInTheDocument();
    await expect(
      within(canvasElement).getByText(/the next try asks once for each/i)
    ).toBeInTheDocument();
  },
};

export const Confirming: Story = {
  args: {
    queue: controller({ isConfirmingSeveral: true, severalProgress: { step: 1, total: 1 } }),
  },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole("region", {
      name: /promises to confirm together/i,
    });
    await expect(within(bar).getByRole("status")).toHaveTextContent(/1/);
  },
};

export const NothingTicked: Story = {
  args: { tickedRows: [] },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("region", { name: /promises to confirm together/i })
    ).toBeNull();
  },
};
