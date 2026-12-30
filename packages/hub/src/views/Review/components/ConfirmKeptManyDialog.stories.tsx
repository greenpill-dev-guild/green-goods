import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import type { Meta, StoryObj } from "@storybook/react";
import type { QueryKey } from "@tanstack/react-query";
import { expect, screen } from "storybook/test";
import { STORYBOOK_ADMIN_SHELL_SEEDS } from "../../../../../shared/.storybook/adminFixtures";
import { withSeededQueryClient } from "../../../../../shared/.storybook/decorators";
import {
  STORY_GARDEN,
  STORY_JOAO,
  STORY_MARIA,
  STORY_ROOT_GARDEN,
} from "../../Garden/Pool/poolStoryFixtures";
import { type ConfirmKeptManyPromise, ConfirmKeptManyDialog } from "./ConfirmKeptManyDialog";

// The gardens list names each pool; the protocol registration sets the Community Garden's apart.
const SEEDS: ReadonlyArray<readonly [QueryKey, unknown]> = [
  ...STORYBOOK_ADMIN_SHELL_SEEDS,
  [
    queryKeys.commitmentPooling.protocolPool(DEFAULT_CHAIN_ID),
    { poolId: 1n, rootGarden: STORY_ROOT_GARDEN },
  ],
];

const TITLES = [
  "Repair tool handles",
  "Water the seedling beds",
  "Mulch the orchard",
  "Survey the wetland",
  "Turn the compost",
  "Mend the fence",
  "Sort the seed bank",
  "Weed the herb spiral",
  "Clear the drainage",
  "Plant the hedgerow",
  "Count the pollinators",
  "Stake the tomatoes",
];

const promise = (index: number): ConfirmKeptManyPromise => ({
  id: String(20 + index),
  title: TITLES[index] ?? `Promise ${20 + index}`,
  poolGarden: STORY_GARDEN,
  keptBy: index % 2 === 0 ? STORY_MARIA : STORY_JOAO,
  // Every third still needs another confirmation after this one.
  confirmationCount: index % 3 === 0 ? 0 : 1,
  confirmationThreshold: 2,
});

const promises = (count: number) => Array.from({ length: count }, (_, index) => promise(index));

/**
 * Storybook pauses animations once a play function ends, so a dialog still fading in would be
 * checked for contrast mid-flight. Wait for it to finish opening first.
 */
async function settled(dialog: HTMLElement) {
  await Promise.all(
    dialog
      .getAnimations({ subtree: true })
      .map((animation) => animation.finished.catch(() => undefined))
  );
  return dialog;
}

const meta: Meta<typeof ConfirmKeptManyDialog> = {
  title: "Admin/Review/ConfirmKeptManyDialog",
  component: ConfirmKeptManyDialog,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "The review before several promises ticked in Review → Confirm are confirmed from one press: each promise, who kept it and whether this confirmation closes it, the pool each lives in, that none can be taken back, and how many times the wallet will ask before the press. It closes as the confirmations start, and the queue behind it shows the signature the wallet is on.",
      },
    },
  },
  args: {
    open: true,
    onClose: () => undefined,
    onConfirm: () => undefined,
    chainId: DEFAULT_CHAIN_ID,
    promises: promises(3),
    signatures: 1,
  },
  decorators: [
    withSeededQueryClient(SEEDS),
    (Story) => (
      <div className="p-4" data-tone="review">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof ConfirmKeptManyDialog>;

/** A sender that takes several calls at once: one signature for all three. */
export const OneSignature: Story = {
  play: async () => {
    const dialog = await settled(
      await screen.findByRole("dialog", { name: "Confirm 3 Promises Kept" })
    );
    await expect(dialog).toHaveTextContent("Each confirmation is final and cannot be taken back.");
    await expect(dialog).toHaveTextContent("Closes as kept");
    await expect(dialog).toHaveTextContent("Confirmation 1 of 2");
    await expect(dialog).toHaveTextContent("Your wallet will ask you once, for all 3.");
  },
};

/** Twelve promises go in bundles of ten, so the wallet asks twice. */
export const SeveralSignatures: Story = {
  args: { promises: promises(12), signatures: 2 },
  play: async () => {
    const dialog = await settled(
      await screen.findByRole("dialog", { name: "Confirm 12 Promises Kept" })
    );
    await expect(dialog).toHaveTextContent("Your wallet will ask you 2 times, once for every 10.");
  },
};

/** A sender that can't bundle, or a bundle refused before: once for each. */
export const OnePerPromise: Story = {
  args: { signatures: 3 },
  play: async () => {
    const dialog = await settled(
      await screen.findByRole("dialog", { name: "Confirm 3 Promises Kept" })
    );
    await expect(dialog).toHaveTextContent("Your wallet will ask you 3 times, one after another.");
  },
};

/** Promises from two pools name both, and the protocol's own pool is set apart as a warning. */
export const SeveralPools: Story = {
  args: {
    promises: [promise(0), { ...promise(1), poolGarden: STORY_ROOT_GARDEN }],
    signatures: 1,
  },
  play: async () => {
    const dialog = await settled(
      await screen.findByRole("dialog", { name: "Confirm 2 Promises Kept" })
    );
    await expect(dialog).toHaveTextContent("Writing to the Green Goods protocol pool");
  },
};
