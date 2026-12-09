import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import type { CreationSendMode } from "@green-goods/shared/hooks/admin-ui/pool/useSeedTray";
import { COMMITMENT_COMPOSER_DEFAULTS } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentComposerForm";
import type { Action } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { usdcOnlyTermsFixture } from "../../../../../../shared/.storybook/usdcOnlyRewardFixture";
import { useIntl } from "react-intl";
import { STORYBOOK_ADMIN_ACTIONS } from "../../../../../../shared/.storybook/adminFixtures";
import { STORY_JOAO, STORY_MARIA, STORY_PRICE_STATE } from "../poolStoryFixtures";
import { SeedStepReview, type SeedStepReviewProps } from "./SeedStepReview";
import { seedStatusView } from "./seedStatus";
import {
  SEED_STORY_TRAY_ROWS,
  type SeedStoryPhase,
  storySeedCopies,
  storySeedSending,
} from "./seedStoryTray";
import type { SeedCycleOption } from "./seedStepModel";

// The garden's registered actions, keyed the way the registry keys them: only a
// chain-scoped id resolves to the action UID a requirement row carries.
const SEED_ACTIONS: Action[] = STORYBOOK_ADMIN_ACTIONS.map((action, index) => ({
  ...action,
  id: `${DEFAULT_CHAIN_ID}-${index + 1}`,
}));

const CYCLE_OPTIONS: SeedCycleOption[] = [
  { value: "12", label: "Season · Harvest Season 2026" },
  { value: "13", label: "Campaign · Market rides" },
  { value: "0", label: "No cycle (runs on its own)" },
];

const NOW = 1_790_000_000_000;
const noop = () => undefined;

type ReviewStoryArgs = Omit<SeedStepReviewProps, "status" | "editable"> & {
  phase: SeedStoryPhase;
  mode: CreationSendMode;
  walletError?: string;
};

/** The review at one moment of a Create: only the status row changes. */
function ReviewAt({ phase, mode, walletError, ...props }: ReviewStoryArgs) {
  const { formatMessage } = useIntl();
  const count = props.values.count ?? 1;
  const progress = storySeedCopies(phase, count);
  const copies = walletError
    ? (progress?.map((copy) => ({ ...copy, errorMessage: walletError })) ?? null)
    : progress;
  const status = seedStatusView({
    mode,
    isSending: storySeedSending(phase),
    copies,
    // Every story is a first Create, which sends every copy.
    pass: copies,
    total: count,
    grouped: count > 1,
    formatMessage,
  });
  const locked = !["ready", "declined", "refused"].includes(phase);
  return <SeedStepReview {...props} status={status} editable={!status.busy && !locked} />;
}

const meta: Meta<ReviewStoryArgs> = {
  title: "Admin/Pool/SeedStepReview",
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "The last step of Seed Promises: every answer grouped by the step that asked it, each with an Edit, under one status row. The status row keeps its height through ready, approving, declined, created, sending and partial, so the sections never move. The Reward reads in dollars with the G$ amount beside it, fixed when the promises are created.",
      },
    },
  },
  args: {
    phase: "ready",
    mode: "bundle",
    values: {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      kind: "SERVICE",
      direction: "REQUEST",
      cycleId: "12",
      title: "Household water survey",
      unitLabel: "survey",
      targetUnits: 1,
      dueInDays: 14,
      count: 10,
      openTeam: false,
      confirmers: [STORY_MARIA, STORY_JOAO],
      confirmationThreshold: 1,
      protocolFallbackEnabled: false,
      considerationRail: "CELO_SETTLEMENT",
      considerationUsd: "5.00",
      considerationAmount: "",
    },
    onEditStep: noop,
    others: [],
    isLocked: () => false,
    onEditRow: noop,
    onRemoveRow: noop,
    actions: SEED_ACTIONS,
    chainId: DEFAULT_CHAIN_ID,
    cycleOptions: CYCLE_OPTIONS,
    protocolRegistered: true,
    price: STORY_PRICE_STATE,
    usdcMatchAvailable: false,
    capacity: { cap: 3, room: 3, full: false, over: false },
    submitError: null,
    queueUnavailable: false,
    now: NOW,
  },
  render: (args) => <ReviewAt {...args} />,
  decorators: [
    (Story) => (
      <div className="max-w-3xl p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<ReviewStoryArgs>;

/** Ten separate promises, ready: one approval asks for all ten. */
export const Ready: Story = {};

export const ReviewUsdcOnlyRequest: Story = {
  tags: ["storybook-ci"],
  args: {
    values: {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      direction: "REQUEST",
      title: "Household water survey",
      unitLabel: "survey",
      considerationRail: "ARBITRUM_EXTERNAL",
      rewardUsdcAmount: "20.000001",
    },
    chainId: 42161,
    usdcSafe: usdcOnlyTermsFixture().safe,
    price: { status: "unavailable", reason: "stale" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("20.000001 USDC")).toBeVisible();
    await expect(canvas.getByText("Arbitrum One")).toBeVisible();
    await expect(canvas.getByText(usdcOnlyTermsFixture().safe)).toBeVisible();
    await expect(canvas.queryByText(/G\$/)).toBeNull();
  },
};

export const Approving: Story = { args: { phase: "asking" } };

export const Declined: Story = { args: { phase: "declined" } };

export const WalletRefused: Story = {
  args: {
    phase: "refused",
    walletError: "The wallet has no active session on Arbitrum.",
    values: {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      kind: "GARDEN_WORK",
      direction: "REQUEST",
      cycleId: "12",
      title: "Learning reflection",
      count: 1,
      unitLabel: "hours",
      targetUnits: 1,
      claimType: "GARDEN",
      claimMode: "APPROVAL_GATED",
      considerationRail: "CELO_SETTLEMENT",
      considerationUsd: "0.01",
    },
    canChooseClaimant: true,
  },
};

/** The bundle was past one signature's ceilings and never went out: Try Again asks once per promise. */
export const PastCeilings: Story = { args: { phase: "overCeilings", mode: "one-by-one" } };

/** The answer was lost: the answers are fixed, and Try Again finishes what the chain has. */
export const Unconfirmed: Story = { args: { phase: "unconfirmed" } };

export const Created: Story = { args: { phase: "created" } };

/** A wallet that can't bundle: one prompt per promise, with a count and a thin bar. */
export const SendingOneByOne: Story = { args: { phase: "sending", mode: "one-by-one" } };

export const PartialResult: Story = { args: { phase: "partial", mode: "one-by-one" } };

export const FinishLater: Story = { args: { phase: "finishLater", mode: "one-by-one" } };

/** One promise on its own: no Grouping section, and the reward spans the row. */
export const Single: Story = {
  args: {
    values: {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      kind: "SEASON_CAMPAIGN",
      cycleId: "12",
      title: "Market rides for the co-op",
      unitLabel: "rides",
      targetUnits: 12,
      dueInDays: 30,
    },
  },
};

export const GardenWork: Story = {
  args: {
    values: {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      kind: "GARDEN_WORK",
      direction: "REQUEST",
      cycleId: "13",
      title: "Canopy survey before the rains",
      unitLabel: "hours",
      targetUnits: 4,
      dueInDays: 45,
      count: 5,
      openTeam: false,
      claimMode: "APPROVAL_GATED",
      requirements: [
        { actionUID: "1", requiredCount: 3 },
        { actionUID: "2", requiredCount: 1 },
      ],
    },
  },
};

/** Today's G$ price can't be read: the review says the rate is taken at Create. */
export const PriceUnavailable: Story = {
  args: { price: { status: "unavailable", reason: "stale" } },
};

export const SeveralInOneSitting: Story = {
  args: { others: SEED_STORY_TRAY_ROWS.slice(1, 3) },
};

/** More offers than the steward may hold open at once: creating is held until one goes. */
export const MoreOffersThanRoom: Story = {
  args: {
    values: {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      kind: "SEASON_CAMPAIGN",
      direction: "OFFER",
      title: "Seed library sorting",
      unitLabel: "hours",
      targetUnits: 3,
      count: 5,
    },
    capacity: { cap: 3, room: 3, full: true, over: true },
  },
};

export const QueueUnavailable: Story = { args: { queueUnavailable: true } };

const documentationValues = {
  ...COMMITMENT_COMPOSER_DEFAULTS,
  kind: "SERVICE" as const,
  direction: "REQUEST" as const,
  cycleId: "12",
  title: "Check the household rainwater barrels",
  unitLabel: "check",
  targetUnits: 1,
  dueInDays: 14,
  count: 10,
  openTeam: false,
  claimMode: "APPROVAL_GATED" as const,
  note: "Check one household barrel for leaks, clear its inlet and record the water level.",
};
export const Documentation: Story = {
  args: {
    values: documentationValues,
    cycleOptions: [{ value: "12", label: "Season · Autumn Planting" }],
  },
};
export const DocumentationPartial: Story = {
  args: {
    values: documentationValues,
    cycleOptions: [{ value: "12", label: "Season · Autumn Planting" }],
    phase: "partial",
    mode: "one-by-one",
  },
};
