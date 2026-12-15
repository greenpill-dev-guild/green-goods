import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { JOURNEY_GARDEN } from "../../../../shared/.storybook/clientJourneyFixtures";
import { withAppPage } from "../../../../shared/.storybook/decorators";
import {
  START_ACTIONS,
  START_ASK_TITLES,
  START_ASKS,
  START_PROMISE_ONE_ACTION,
  START_PROMISE_THREE_ACTIONS,
  startStepFixture,
} from "../../../../shared/.storybook/submitWorkFixtures";
import { Domain } from "@green-goods/shared/types/domain";
import { WorkStart, type WorkStartProps } from "./Start";

/** The step as the flow mounts it; the domain chip is kept here the way the work store keeps it. */
function StartStep(props: WorkStartProps) {
  const [domain, setDomain] = useState(props.selectedDomain);
  return (
    <WorkStart
      {...props}
      selectedDomain={domain}
      setSelectedDomain={(next) => {
        setDomain(next);
        props.setSelectedDomain(next);
      }}
    />
  );
}

/**
 * Logging work's Start step (DL-131), in the shell's page padding. No Start button: a promise or
 * an action moves on, and the domain chips only filter. The member's promises lead as 132px
 * cards, then the garden's Open asks they could take up, with Log Work on Its Own last; a promise
 * or an ask with actions opens its own screen; otherwise the garden's actions are two-up tiles of
 * one height under capsule chips with All.
 */
const meta: Meta<typeof WorkStart> = {
  title: "Client/Work/Start",
  component: WorkStart,
  tags: ["autodocs", "storybook-ci"],
  parameters: { layout: "fullscreen" },
  globals: { viewport: { value: "mobileSmall" } },
  decorators: [
    (Story) => (
      <div className="padded flex flex-col gap-4 py-6">
        <Story />
      </div>
    ),
    withAppPage,
  ],
  args: {
    start: startStepFixture(),
    actionsLoading: false,
    hasActions: true,
    selectedActionUID: null,
    selectedDomain: null,
    setSelectedDomain: fn(),
    gardenQuestion: null,
    link: { status: "none", onRetry: fn(), onLetGo: fn() },
  },
  render: (args) => <StartStep {...args} />,
};

export default meta;
type Story = StoryObj<typeof WorkStart>;

const box = (element: Element) => element.getBoundingClientRect();

/**
 * Every tile one height, each title two lines high (a long one clipped at the second), and the
 * line that says what the action asks for whole, never cut off by an ellipsis.
 */
async function expectTilesFit(canvasElement: HTMLElement) {
  const tiles = within(canvasElement).getAllByRole("option");
  await expect(tiles).toHaveLength(START_ACTIONS.length);
  await expect(new Set(tiles.map((tile) => box(tile).height)).size).toBe(1);
  for (const tile of tiles) {
    const title = within(tile).getByRole("heading");
    const line = Number.parseFloat(getComputedStyle(title).lineHeight);
    await expect(box(title).height).toBeCloseTo(line * 2, 0);
    const asksFor = tile.querySelector('[data-slot="details"] > span') as HTMLElement;
    await expect(asksFor.scrollWidth).toBeLessThanOrEqual(asksFor.clientWidth);
  }
}

/** Nothing owed, three domains: the garden's actions under All and a chip per domain. */
export const NothingOwed: Story = {
  args: { start: startStepFixture({ chooseAction: fn(async () => undefined) }) },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expectTilesFit(canvasElement);
    // The chips hold one row that slides sideways, and only sideways (DL-157).
    const chips = canvas.getByRole("group", { name: "Domains" });
    await expect(getComputedStyle(chips).touchAction).toBe("pan-x");
    await expect(getComputedStyle(chips).overflowY).toBe("hidden");
    await expect(new Set([...chips.children].map((chip) => box(chip).top)).size).toBe(1);
    // A chip filters and chooses nothing; a tile chooses and moves on.
    await userEvent.click(canvas.getByRole("button", { name: "Waste" }));
    await expect(args.setSelectedDomain).toHaveBeenLastCalledWith(Domain.WASTE);
    await expect(canvas.getAllByRole("option")).toHaveLength(1);
    await expect(args.start.chooseAction).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "All" }));
    await userEvent.click(canvas.getAllByRole("option")[0]);
    await expect(args.start.chooseAction).toHaveBeenCalledWith(1);
  },
};

/** Spanish and Portuguese at a 360px phone: the longer media line still reads whole on every tile. */
export const NothingOwedSpanish: Story = {
  args: NothingOwed.args,
  globals: { locale: "es", viewport: { value: "mobileSmall" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("Selecciona tu acción");
    await expectTilesFit(canvasElement);
    await expect(canvas.getAllByText("Pide 2 fotos o videos")).toHaveLength(2);
  },
};

export const NothingOwedPortuguese: Story = {
  args: NothingOwed.args,
  globals: { locale: "pt", viewport: { value: "mobileSmall" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("Selecione sua ação");
    await expectTilesFit(canvasElement);
    await expect(canvas.getAllByText("Pede 2 fotos ou vídeos")).toHaveLength(2);
  },
};

/** Nothing owed in a garden with one domain: no chips. */
export const NothingOwedOneDomain: Story = {
  args: {
    start: startStepFixture({
      actions: START_ACTIONS.filter((action) => action.domain === Domain.EDU),
      domains: [Domain.EDU],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("group", { name: "Domains" })).toBeNull();
    await expect(canvas.getAllByRole("option")).toHaveLength(3);
  },
};

/** The member's promises: a promise with one action and one with three and evidence. */
export const Promises: Story = {
  args: {
    start: startStepFixture({
      screen: { kind: "promises" },
      promises: [START_PROMISE_ONE_ACTION, START_PROMISE_THREE_ACTIONS],
    }),
  },
  play: async ({ canvasElement }) => {
    const cards = Array.from(canvasElement.querySelectorAll('[data-component="PromiseCard"]'));
    await expect(cards).toHaveLength(2);
    for (const card of cards) await expect(box(card).height).toBe(132);
    // Three actions and evidence: two needs show and the other two fold into +2.
    await expect(within(cards[1] as HTMLElement).getByText("+2")).toBeVisible();
    await expect(canvasElement.querySelector('[data-component="LogWorkOnItsOwn"]')).toBeTruthy();
  },
};

/** Garden work logged against a promise counted in buckets, progress and unit together. */
export const WasteBuckets: Story = {
  args: {
    start: startStepFixture({
      screen: { kind: "promises" },
      promises: [
        {
          ...START_PROMISE_ONE_ACTION,
          title: "Weekly waste collection",
          unitLabel: "buckets",
          targetUnits: 25n,
          progress: { approved: 4, required: 25 },
        },
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    const card = canvasElement.querySelector('[data-component="PromiseCard"]') as HTMLElement;
    await expect(box(card).height).toBe(132);
    await expect(within(card).getByText("25 buckets")).toBeVisible();
    await expect(within(card).getByText("4 of 25 approved")).toBeVisible();
  },
};

/** Three copies of one bucket request the member took up: each one Start can count work toward. */
const bucketCopy = (
  commitmentId: bigint,
  dueDate: bigint,
  approved: number,
  acceptanceAt: number,
  coveredWorks = approved
): typeof START_PROMISE_ONE_ACTION => ({
  ...START_PROMISE_ONE_ACTION,
  commitmentId,
  title: "Bring 5 buckets of food scraps",
  dueDate,
  targetUnits: 5n,
  unitLabel: "buckets",
  progress: { approved, required: 5 },
  approvedUnits: BigInt(approved),
  acceptanceAt,
  coveredWorks,
  copyKey: "held|food-scraps",
});

/**
 * The copies of one request the member holds stand together, soonest due first, each with its
 * progress in buckets, and the soonest due still needing work says Up Next (DL-221). The soonest
 * has all five buckets logged and waiting for review, so Up Next is the next one. Tapping a card
 * still opens the copy tapped.
 */
export const CopiesYouHold: Story = {
  args: {
    start: startStepFixture({
      screen: { kind: "promises" },
      promises: [
        bucketCopy(61n, 1_798_218_000n, 0, 300),
        START_PROMISE_THREE_ACTIONS,
        bucketCopy(62n, 1_797_613_200n, 2, 100, 5),
        bucketCopy(63n, 1_797_613_200n, 4, 200),
      ],
      pickPromise: fn(),
    }),
  },
  play: async ({ canvasElement, args }) => {
    const cards = Array.from(
      canvasElement.querySelectorAll<HTMLElement>('[data-component="PromiseCard"]')
    );
    await expect(cards).toHaveLength(4);
    for (const card of cards) await expect(box(card).height).toBe(132);
    // The copies stand where the first of them stood, soonest due first, then by take-up.
    await expect(within(cards[0]!).getByText("2 of 5 buckets")).toBeVisible();
    await expect(within(cards[1]!).getByText("4 of 5 buckets")).toBeVisible();
    await expect(within(cards[2]!).getByText("0 of 5 buckets")).toBeVisible();
    await expect(cards[3]).toHaveTextContent("Node uptime log");
    // Only the soonest due still needing work says Up Next: the first has its work logged.
    await expect(within(cards[1]!).getByText("Up next")).toBeVisible();
    await expect(canvasElement.querySelectorAll('[data-component="PromiseCardNext"]')).toHaveLength(
      1
    );
    await userEvent.click(cards[2]!);
    await expect(args.start.pickPromise).toHaveBeenCalledWith(
      expect.objectContaining({ commitmentId: 61n })
    );
  },
};

/** A promise with one action, on its own screen: the action as a row, and no evidence row. */
export const PromiseWithOneAction: Story = {
  args: {
    start: startStepFixture({
      screen: { kind: "promise", promise: START_PROMISE_ONE_ACTION },
      promises: [START_PROMISE_ONE_ACTION],
    }),
  },
};

/** A promise with three actions that takes evidence: Add Evidence first, then three rows. */
export const PromiseWithThreeActionsAndEvidence: Story = {
  args: {
    start: startStepFixture({
      screen: { kind: "promise", promise: START_PROMISE_THREE_ACTIONS },
      promises: [START_PROMISE_THREE_ACTIONS],
    }),
  },
  play: async ({ canvasElement }) => {
    const evidence = canvasElement.querySelector('[data-component="AddEvidence"]') as Element;
    const heading = within(canvasElement).getByRole("heading", {
      name: "Actions for This Promise",
    });
    await expect(evidence.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect(within(canvasElement).queryByRole("listbox")).toBeNull();
  },
};

/**
 * The garden's Open asks after Amara's promise (decision 18), read through the rule the step
 * reads them with: the ask she can take up in one tap is listed, while an approval-gated ask and
 * one she already asked for are not. The step says how many prompts taking one up brings.
 */
export const OpenAsk: Story = {
  args: {
    start: startStepFixture({
      screen: { kind: "promises" },
      promises: [START_PROMISE_ONE_ACTION],
      asks: START_ASKS,
      pickPromise: fn(),
    }),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const [listed, gated, requested] = [...START_ASK_TITLES.values()];
    await expect(canvas.getByRole("heading", { name: "Take Up a Request" })).toBeVisible();
    await expect(
      canvas.getByText(
        "Taking one up opens 3 wallet or passkey prompts: the take-up, the work and its link."
      )
    ).toBeVisible();
    await expect(canvas.getByText(listed)).toBeVisible();
    await expect(canvas.queryByText(gated)).toBeNull();
    await expect(canvas.queryByText(requested)).toBeNull();
    const cards = Array.from(canvasElement.querySelectorAll('[data-component="PromiseCard"]'));
    for (const card of cards) await expect(box(card).height).toBe(132);
    await userEvent.click(canvas.getByText(listed));
    await expect(args.start.pickPromise).toHaveBeenCalledWith(START_ASKS[0]);
  },
};

export const OpenAskSpanish: Story = {
  args: OpenAsk.args,
  globals: { locale: "es", viewport: { value: "mobileSmall" } },
};

export const OpenAskPortuguese: Story = {
  args: OpenAsk.args,
  globals: { locale: "pt", viewport: { value: "mobileSmall" } },
};

/** An Open ask on its own screen: its action as a row, which takes the ask up as the work goes. */
export const OpenAskOwnScreen: Story = {
  args: {
    start: startStepFixture({
      screen: { kind: "promise", promise: START_ASKS[0] },
      asks: START_ASKS,
    }),
  },
};

/** No garden the flow can use yet: the garden question, with the Community Garden's door. */
export const NoGardenYet: Story = {
  args: {
    gardenQuestion: {
      gardens: [],
      selected: null,
      onSelect: fn(),
      hasJoined: false,
      loading: false,
      joinable: {
        id: JOURNEY_GARDEN,
        name: "Green Goods Community Garden",
      } as NonNullable<WorkStartProps["gardenQuestion"]>["joinable"],
      joining: false,
      onJoin: fn(),
    },
  },
};
