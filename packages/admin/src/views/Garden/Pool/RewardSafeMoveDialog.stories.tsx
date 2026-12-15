import type { RewardSafeSweepRead } from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import type { Hex } from "viem";
import { RewardSafeMoveDialog } from "./RewardSafeMoveDialog";

const OLD_SAFE = "0xc7F6896E9459AE0131CD2b32bEbbBaBd2aA65F17" as Address;
const OLD_GATE = "0x5Eca6A49B5C7829Ea3262Fe468fBB9C0B8676434" as Address;
const CURRENT_SAFE = "0x7aFe7AfE7AfE7aFE7AFE7aFE7AfE7afe7aFE7Afe" as Address;
const STEWARD = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const CO_STEWARD = "0x0666666666666666666666666666666666666666" as Address;

const ready = (
  overrides: Partial<Extract<RewardSafeSweepRead, { status: "ready" }>> = {}
): RewardSafeSweepRead => ({
  status: "ready",
  transaction: {
    safe: OLD_SAFE,
    to: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" as Address,
    data: "0x" as Hex,
    nonce: 0n,
    hash: `0x${"cd".repeat(32)}` as Hex,
  },
  amount: 200_000_000n,
  owners: [STEWARD],
  threshold: 1,
  approvedBy: [],
  staleSigners: [],
  seatedStewards: (overrides.owners ?? [STEWARD]).filter((owner) => owner !== OLD_GATE),
  viewerWearsHat: true,
  ...overrides,
});

/** The dialog, once its entry animation has finished. */
async function openDialog() {
  const dialog = await screen.findByRole("dialog", { name: "Move USDC to the Current Safe" });
  await waitFor(() => expect(dialog).toBeVisible());
  return within(dialog);
}

const meta: Meta<typeof RewardSafeMoveDialog> = {
  title: "Admin/Pool/RewardSafeMoveDialog",
  component: RewardSafeMoveDialog,
  tags: ["autodocs", "storybook-ci"],
  parameters: {
    docs: {
      description: {
        component:
          "Small dialog that moves everything a garden's earlier reward Safe holds to its current Safe, after the garden's signing rule changed. It says how many signatures the steward's move takes, shows each step, and ends on a done state.",
      },
    },
  },
  args: {
    open: true,
    onOpenChange: fn(),
    tone: "garden",
    chainId: 42161,
    from: OLD_SAFE,
    to: CURRENT_SAFE,
    decimals: 6,
    account: STEWARD,
    isOnline: true,
    read: ready(),
    isReading: false,
    readFailed: false,
    isMoving: false,
    step: null,
    moved: null,
    onMove: fn(),
    onRecheck: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof RewardSafeMoveDialog>;

/** A seated steward moves the whole balance with one signature. */
export const OneSignature: Story = {
  play: async ({ args }) => {
    const dialog = await openDialog();
    await expect(dialog.getByText("One signature from your account.")).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Move 200 USDC" }));
    await expect(args.onMove).toHaveBeenCalledTimes(1);
  },
};

/** A steward with no seat on the earlier Safe signs twice: a seat first, then the move. */
export const SeatFirst: Story = {
  args: { read: ready({ owners: [OLD_GATE] }) },
  play: async () => {
    const dialog = await openDialog();
    await expect(dialog.getByText("2 signatures from your account.")).toBeVisible();
  },
};

/** The move is underway: the bar names the step the steward's signature is on. */
export const Moving: Story = {
  args: { read: ready({ owners: [OLD_GATE] }), isMoving: true, step: "updating-signers" },
};

/** On the earlier two-seat rule, the first steward approves and another runs it. */
export const NeedsAnotherSteward: Story = {
  args: { read: ready({ owners: [STEWARD, CO_STEWARD], threshold: 2 }) },
  play: async () => {
    const dialog = await openDialog();
    await expect(dialog.getByRole("button", { name: "Approve the Move" })).toBeVisible();
    await expect(
      dialog.getByText("0 of 2 signers of the earlier Safe have approved this move.")
    ).toBeVisible();
  },
};

/** Another steward holds a seat: they move it, so this steward takes no seat that could slow it. */
export const AnotherStewardSeated: Story = {
  args: { read: ready({ owners: [CO_STEWARD] }) },
  play: async () => {
    const dialog = await openDialog();
    await expect(
      dialog.getByText("Another steward already has a seat on the earlier Safe, so they move it.")
    ).toBeVisible();
    await expect(dialog.queryByRole("button", { name: /Move/ })).toBeNull();
  },
};

/** Done: the balance moved and the dialog says so. */
export const Moved: Story = {
  args: { read: { status: "refused", refusal: "nothing-to-move" }, moved: 200_000_000n },
  play: async () => {
    const dialog = await openDialog();
    await expect(dialog.getByText("Moved 200 USDC to the current Safe.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Done" })).toBeVisible();
  },
};

/** Someone who doesn't wear the steward hat reads the move but can't make it. */
export const NotSteward: Story = {
  args: { read: ready({ viewerWearsHat: false }) },
};

/** The earlier Safe couldn't be read, so nothing can be moved yet. */
export const ReadFailed: Story = {
  args: { read: null, readFailed: true },
};
