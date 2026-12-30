import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import type { Meta, StoryObj } from "@storybook/react";
import type { QueryKey } from "@tanstack/react-query";
import { expect, waitFor, within } from "storybook/test";
import {
  STORYBOOK_ADMIN_ACTIONS,
  STORYBOOK_ADMIN_SHELL_SEEDS,
} from "../../../../../../shared/.storybook/adminFixtures";
import {
  withAdminIdentity,
  withDataRouter,
  withSeededQueryClient,
} from "../../../../../../shared/.storybook/decorators";
import { daysAgo, daysFromNow } from "../../../../../../shared/.storybook/fixtures";
import { POOL_STORY_SEEDS, STORY_GARDEN, storyPool } from "../poolStoryFixtures";
import { STORY_CYCLES } from "../poolStoryPools";
import { SeedCommitmentDialog } from "./index";

// The seeding console reads the pool through the shared controllers; the
// cache carries the pool, its cycles, the (unregistered) protocol pool and the
// pool's open-commitment counts (nobody holds any yet) so the real component
// renders without an indexer or a chain.
const SEED_STORY_SEEDS: ReadonlyArray<readonly [QueryKey, unknown]> = [
  ...STORYBOOK_ADMIN_SHELL_SEEDS,
  ...POOL_STORY_SEEDS,
  [
    queryKeys.commitmentPooling.pool(DEFAULT_CHAIN_ID, 7n),
    { pool: storyPool(), unitSummaries: [], providerExposures: [] },
  ],
  [queryKeys.commitmentPooling.protocolPool(DEFAULT_CHAIN_ID), { poolId: null, rootGarden: null }],
  [
    queryKeys.commitmentPooling.settlementAccount(DEFAULT_CHAIN_ID, STORY_GARDEN),
    { account: null, route: null },
  ],
];

/** The pool's cycles, the named ones past their end though no steward has ended them (DL-162). */
const withEndedCycles = (...ended: bigint[]) =>
  withSeededQueryClient([
    ...SEED_STORY_SEEDS,
    [
      queryKeys.commitmentPooling.cycles(DEFAULT_CHAIN_ID, 7n, {}),
      STORY_CYCLES.map((cycle) =>
        ended.includes(cycle.cycleId) ? { ...cycle, endTime: BigInt(daysAgo(2)) } : cycle
      ),
    ],
  ]);

const meta: Meta<typeof SeedCommitmentDialog> = {
  title: "Admin/Pool/SeedCommitmentDialog",
  component: SeedCommitmentDialog,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Seed Promises (PRD-1022 screens 01–12), the steward's seeding flow over the member composer's shared form: What → How Much → Proof & Confirmation → a sectioned Review. One answer can create up to fifty separate promises, each taken up, proven and confirmed on its own, shown as one group. A wallet that can bundle is asked once per ten; any other once per promise, with Try Again for what didn't send. From the Review, Add Another Like This keeps the answer and starts the next from the same one.",
      },
    },
  },
  args: { open: true, chainId: DEFAULT_CHAIN_ID, garden: STORY_GARDEN, onClose: () => undefined },
  decorators: [
    withAdminIdentity,
    withSeededQueryClient(SEED_STORY_SEEDS),
    withDataRouter("/garden/pool/seed"),
  ],
};

export default meta;
type Story = StoryObj<typeof SeedCommitmentDialog>;

export const What: Story = {
  play: async () => {
    const dialog = within(document.body);
    await expect(await dialog.findByRole("heading", { name: "What" })).toBeVisible();
    await expect(dialog.getByLabelText("What does this promise tie to?")).toHaveValue("12");
  },
};

/** The campaign has ended and the season has not: the season is the default, the campaign is gone. */
export const CampaignEnded: Story = {
  tags: ["storybook-ci"],
  decorators: [withEndedCycles(13n)],
  play: async () => {
    const dialog = within(document.body);
    const cycle = await dialog.findByLabelText("What does this promise tie to?");
    await waitFor(() => expect(cycle).toHaveValue("12"));
    await expect(within(cycle).queryByText(/Market rides/)).toBeNull();
    await expect(dialog.queryByText(/No season or campaign is open/)).toBeNull();
  },
};

/** Every cycle has ended: the first step says so before the steward answers anything. */
export const NoOpenCycle: Story = {
  tags: ["storybook-ci"],
  decorators: [withEndedCycles(12n, 13n)],
  play: async () => {
    const dialog = within(document.body);
    // The sheet fades in, so the notice is in the page before it can be seen.
    await waitFor(() => expect(dialog.getByText(/No season or campaign is open/)).toBeVisible());
    const cycle = dialog.getByLabelText("What does this promise tie to?");
    await expect(cycle).toHaveValue("0");
    await expect(within(cycle).getAllByRole("option")).toHaveLength(1);
  },
};

/**
 * Seeding into the protocol pool: requests default to steward review because
 * the pool itself is the protocol's, wherever the wizard was opened from.
 */
export const ProtocolContext: Story = {
  tags: ["storybook-ci"],
  globals: { viewport: { value: "mobile" } },
  decorators: [
    withSeededQueryClient([
      ...SEED_STORY_SEEDS,
      [
        queryKeys.commitmentPooling.pools(DEFAULT_CHAIN_ID, STORY_GARDEN),
        [storyPool({ poolType: "PROTOCOL" })],
      ],
      [
        queryKeys.commitmentPooling.pool(DEFAULT_CHAIN_ID, 7n),
        { pool: storyPool({ poolType: "PROTOCOL" }), unitSummaries: [], providerExposures: [] },
      ],
      [
        queryKeys.actions.byChain(DEFAULT_CHAIN_ID),
        [
          {
            ...STORYBOOK_ADMIN_ACTIONS[0],
            id: `${DEFAULT_CHAIN_ID}-44`,
            startTime: daysAgo(7) * 1_000,
            endTime: daysFromNow(30) * 1_000,
          },
        ],
      ],
    ]),
  ],
  play: async ({ canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body);
    const element = await page.findByRole("dialog", { name: "Seed Promises" });
    const dialog = within(element);
    const next = () => userEvent.click(dialog.getByRole("button", { name: /^Next$/ }));

    await userEvent.click(dialog.getByRole("radio", { name: /^garden work/i }));
    await userEvent.click(dialog.getByRole("radio", { name: /^the pool asks/i }));
    await userEvent.type(dialog.getByRole("textbox", { name: /^title/i }), "Canopy survey");
    await next();
    const unit = await dialog.findByRole("textbox", { name: /^unit/i });
    await userEvent.clear(unit);
    await userEvent.type(unit, "hours");
    await userEvent.click(await dialog.findByRole("button", { name: "Add Action" }));
    await userEvent.selectOptions(dialog.getByLabelText("Action", { exact: true }), "44");
    await next();
    await expect(dialog.getByRole("radio", { name: /^an individual gardener/i })).toBeChecked();
    await userEvent.click(dialog.getByRole("radio", { name: /^a garden\b/i }));
    await expect(dialog.getByRole("radio", { name: /^steward-reviewed/i })).toBeChecked();

    const body = element.querySelector<HTMLElement>('[data-component="SheetBody"]')!;
    body.scrollTop = body.scrollHeight;
    await expect(body.scrollTop).toBeGreaterThan(0);
    await next();
    const review = within(await dialog.findByTestId("seed-review"));
    await waitFor(() => expect(body.scrollTop).toBe(0));
    await expect(review.getByText("1 hour", { exact: true })).toBeVisible();
    await expect(review.getByText("A garden", { exact: true })).toBeVisible();
    const text = element.innerText.replace(/\s+/g, " ");
    await expect(text.match(/Writing to the Green Goods protocol pool/g)).toHaveLength(1);
    await expect(text).not.toContain("Changes here can affect promises across gardens");
  },
  parameters: { a11y: { test: "todo" } },
};
