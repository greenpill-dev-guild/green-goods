import {
  type PendingCommitmentCreation,
  useCommitmentMetadata,
} from "@green-goods/shared/commitment-pooling";
import { GardenTab } from "@green-goods/shared/hooks/garden/useGardenTabs";
import { useGardenPoolController } from "@green-goods/shared/hooks/client-ui/pool/useGardenPoolController";
import { useElementHeight } from "@green-goods/shared/hooks/utils/useElementHeight";
import { RiCalendarEventFill, RiMapPin2Fill } from "@remixicon/react";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import { expect, mocked, userEvent, waitFor, within } from "storybook/test";
import {
  gardenPoolControllerFixture,
  JOURNEY_CYCLE_NAMES,
  JOURNEY_POOL,
  LIVE_PROMISES,
  SETTLED_PROMISES,
} from "../../../../../../shared/.storybook/clientJourneyFixtures";
import {
  withAppPage,
  withRouter,
  withSeededQueryClient,
} from "../../../../../../shared/.storybook/decorators";
import FIXTURE_IMAGE_BANNER from "../../../../../../shared/.storybook/fixture-art/documentation-seedlings-generated.jpg?url";
import { daysAgo } from "../../../../../../shared/.storybook/fixtures";
import { resetHookMocks } from "../../../../../../shared/.storybook/moduleMocks";
import {
  STORY_GROUP_METADATA,
  STORY_GROUP_TITLE,
  storyGroup,
} from "@/components/Features/Commitments/promiseGroupStoryFixtures";
import { StandardTabs } from "@/components/Navigation";
import { buildGardenTabs } from "../gardenTabs";
import { GardenPool } from "./GardenPool";

/**
 * The garden page around the tab, as the page draws it: banner, name and place,
 * and the section tabs. It stands in for the page's own header, which this tab
 * does not change, so a capture can sit beside the design frame.
 */
function GardenPageFrame({ children }: { children: ReactNode }) {
  const intl = useIntl();
  // As on the page: the spacer under the fixed header is the header's measured height.
  const [measureHeader, headerHeight] = useElementHeight();
  return (
    <div className="relative flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-bg-canvas">
      <div ref={measureHeader} className="fixed left-0 right-0 top-0 z-20 bg-bg-canvas">
        <div className="relative h-36 w-full overflow-hidden rounded-b-2xl">
          <img
            src={FIXTURE_IMAGE_BANNER}
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        </div>
        <div className="mt-3 flex flex-col gap-1.5 px-4 pb-3">
          <h1 className="line-clamp-2 text-2xl font-bold">Riverside Commons Garden</h1>
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-sm text-text-sub-600">
              <RiMapPin2Fill className="h-4 w-4 flex-shrink-0 text-primary-on-surface" />
              <span className="truncate">Riverside District</span>
            </div>
            <div className="flex min-w-0 items-center gap-1.5 text-sm text-text-sub-600">
              <RiCalendarEventFill className="h-4 w-4 flex-shrink-0 text-primary-on-surface" />
              <span className="truncate">Founded Mar 14, 2024</span>
            </div>
          </div>
        </div>
        <div className="sticky left-0 right-0 top-0 z-10 w-full bg-bg-canvas shadow-sm">
          <StandardTabs
            tabs={buildGardenTabs(intl, { hasPool: true })}
            activeTab={GardenTab.Pool}
            onTabChange={() => undefined}
            ariaLabel="Garden sections"
            variant="compact"
          />
        </div>
      </div>
      <div className="flex-shrink-0" style={{ height: headerHeight ?? 288 }} aria-hidden="true" />
      {/* The app hides scrollbars in its global sheet, which Storybook doesn't load. */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-24 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {children}
      </div>
    </div>
  );
}

const withController = (fixture: ReturnType<typeof gardenPoolControllerFixture>) => () => {
  mocked(useGardenPoolController).mockReturnValue(fixture);
  return resetHookMocks(useGardenPoolController);
};

/**
 * A garden's promises: the seasons and campaigns, one header row (the count, the
 * pool's agreement behind its ⓘ, Status and Kind), then the 88px rows, and the +
 * that opens Offer or Request for members. Fictional data from the design frames.
 */
const meta: Meta<typeof GardenPool> = {
  title: "Client/Commitments/GardenPool",
  component: GardenPool,
  tags: ["autodocs"],
  globals: { viewport: { value: "mobile" } },
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <GardenPageFrame>
        <Story />
      </GardenPageFrame>
    ),
    withSeededQueryClient(JOURNEY_CYCLE_NAMES),
    withRouter(["/home/garden"]),
    withAppPage,
  ],
  args: { pool: JOURNEY_POOL },
};

export default meta;
type Story = StoryObj<typeof GardenPool>;

export const Live: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(gardenPoolControllerFixture(LIVE_PROMISES)),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("7 live")).toBeVisible();
    // The agreement's ⓘ sits 4px after the count and centred on it (D33).
    const count = canvas.getByText("7 live").getBoundingClientRect();
    const info = canvas
      .getByRole("button", { name: "What this pool is for" })
      .getBoundingClientRect();
    await expect(Math.round(info.left - count.right)).toBe(4);
    await expect(
      Math.abs(info.top + info.height / 2 - (count.top + count.height / 2))
    ).toBeLessThanOrEqual(1);
    // Status and Kind are the 32px compact filters (D27).
    for (const name of ["Status", "Kind"]) {
      const select = canvas.getByRole("combobox", { name });
      const style = getComputedStyle(select);
      const face =
        select.getBoundingClientRect().height -
        Number.parseFloat(style.borderTopWidth) -
        Number.parseFloat(style.borderBottomWidth);
      await expect(face).toBe(32);
    }
    // Every row is one 88px frame (D4).
    for (const row of canvasElement.querySelectorAll("[data-component=CommitmentRow]")) {
      await expect(row.getBoundingClientRect().height).toBe(88);
    }
  },
};

const QUEUED_REQUEST: PendingCommitmentCreation = {
  jobId: "job-request-1",
  chainId: 42161,
  poolId: JOURNEY_POOL.poolId.toString(),
  direction: "REQUEST",
  title: "Help turning the compost bays",
  unitLabel: "hours",
  targetUnits: "6",
  waitingForMembership: false,
  failed: false,
  discardable: true,
  createdAt: 1_758_800_000_000,
};
const withQueuedRequest = (creation: PendingCommitmentCreation, sendsFromTap: boolean) =>
  withController(
    gardenPoolControllerFixture(LIVE_PROMISES, {
      ownCreations: [creation],
      shownCreations: [creation],
      sendsFromTap,
    })
  );

/** A request still on this phone for a passkey reader: the background flush sends it. */
export const QueuedCreation: Story = {
  beforeEach: withQueuedRequest(QUEUED_REQUEST, false),
};

const LAST_TRY_FAILED: PendingCommitmentCreation = {
  ...QUEUED_REQUEST,
  sendFailure: { messageId: "app.errors.blockchain.timeout.message" },
};

/**
 * The same request after a try failed. The flush sends it again only when the app opens or
 * reconnects, so the row leads with the failed try and offers Try Again, beside Discard: a try that
 * may have gone out is on record and says so instead.
 */
export const QueuedCreationLastTryFailed: Story = {
  tags: ["storybook-ci"],
  beforeEach: withQueuedRequest(LAST_TRY_FAILED, false),
  play: async ({ canvasElement }) => {
    const row = within(
      canvasElement.querySelector("[data-component=PendingCreationRow]") as HTMLElement
    );
    await expect(row.getByText("Waiting to send")).toBeVisible();
    await expect(row.getByText(/^Last try failed\. Only on this phone\./)).toBeVisible();
    await expect(row.getByRole("button", { name: "Try Again" })).toBeEnabled();
    await expect(row.getByRole("button", { name: "Discard" })).toBeEnabled();
  },
};

/**
 * The same request once a send of it went out and got no answer. It may still land, so the row says
 * that, never that it did not send, and it can only be checked again.
 */
export const QueuedCreationMayBeSent: Story = {
  tags: ["storybook-ci"],
  beforeEach: withQueuedRequest(
    { ...QUEUED_REQUEST, discardable: false, hasRecordedSend: true },
    false
  ),
  play: async ({ canvasElement }) => {
    const row = within(
      canvasElement.querySelector("[data-component=PendingCreationRow]") as HTMLElement
    );
    await expect(row.getByText("May already be sent")).toBeVisible();
    await expect(row.getByRole("button", { name: "Check Again" })).toBeEnabled();
    await expect(row.queryByRole("button", { name: "Discard" })).toBeNull();
  },
};

/** That request while the tapped try runs: the queue has let go of the failure, and the act waits. */
export const QueuedCreationTryingAgain: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(
    gardenPoolControllerFixture(LIVE_PROMISES, {
      ownCreations: [QUEUED_REQUEST],
      shownCreations: [QUEUED_REQUEST],
      busyJobId: QUEUED_REQUEST.jobId,
    })
  ),
  play: async ({ canvasElement }) => {
    const row = within(
      canvasElement.querySelector("[data-component=PendingCreationRow]") as HTMLElement
    );
    await expect(row.getByRole("button", { name: "Try Again" })).toHaveAttribute(
      "aria-busy",
      "true"
    );
    await expect(row.queryByRole("button", { name: "Discard" })).toBeNull();
  },
};

/** The pool's promises are still loading, and the request on this phone already shows. */
export const QueuedCreationListLoading: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(
    gardenPoolControllerFixture([], {
      ownCreations: [QUEUED_REQUEST],
      shownCreations: [QUEUED_REQUEST],
      commitments: { isLoading: true },
    })
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Help turning the compost bays")).toBeVisible();
  },
};

/** This phone's queue could not be read, so the list says a promise on it may be missing. */
export const QueueUnreadable: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(gardenPoolControllerFixture(LIVE_PROMISES, { queueUnreadable: true })),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/this list may be incomplete/)).toBeVisible();
  },
};

/**
 * The same request for a wallet reader after its send failed on the wallet's network. Nothing
 * sends it for them, so the row says it was not sent, leads its details with why (the network
 * to switch to) so a phone keeps it in view, gives its units after it, and offers both acts.
 */
export const QueuedCreationWalletNotSent: Story = {
  tags: ["storybook-ci"],
  beforeEach: withQueuedRequest(
    {
      ...QUEUED_REQUEST,
      sendFailure: {
        messageId: "app.errors.wallet.wrongNetwork.message",
        values: { network: "Arbitrum One" },
      },
    },
    true
  ),
  play: async ({ canvasElement }) => {
    const row = within(
      canvasElement.querySelector("[data-component=PendingCreationRow]") as HTMLElement
    );
    await expect(row.getByText("Not sent")).toBeVisible();
    // At the story's phone width the line keeps one row and drops from its end, so the
    // reason must sit on that row; the units follow it, and the line holds both on hover.
    const reason = row.getByText(/needs to be on Arbitrum One/);
    const line = reason.closest(".gg-item-row-details") as HTMLElement;
    await expect(reason.getBoundingClientRect().top).toBeLessThan(
      line.getBoundingClientRect().bottom
    );
    await expect(line).toHaveAttribute("title", expect.stringMatching(/Arbitrum One.*6 hours/));
    await expect(row.queryByText(/sends when you are connected/i)).toBeNull();
    await expect(row.getByRole("button", { name: "Send Now" })).toBeEnabled();
    await expect(row.getByRole("button", { name: "Discard" })).toBeEnabled();
  },
};

/** A wallet reader's request whose send is on record: it can only be checked again. */
export const QueuedCreationWalletChecking: Story = {
  beforeEach: withQueuedRequest(
    { ...QUEUED_REQUEST, discardable: false, hasRecordedSend: true },
    true
  ),
};

/**
 * A request the queue refused: its season ended before it was sent, so the chain could no
 * longer keep it. It never sends, so the row leads with why and offers only Discard (DL-172).
 */
export const QueuedCreationRefused: Story = {
  tags: ["storybook-ci"],
  beforeEach: withQueuedRequest({ ...QUEUED_REQUEST, failed: true, refusal: "cycle-ended" }, false),
  play: async ({ canvasElement }) => {
    const row = within(
      canvasElement.querySelector("[data-component=PendingCreationRow]") as HTMLElement
    );
    await expect(row.getByText("Didn't send")).toBeVisible();
    await expect(row.getByText(/Its season or campaign ended before it was sent/)).toBeVisible();
    await expect(row.queryByRole("button", { name: "Try Again" })).toBeNull();
    await expect(row.getByRole("button", { name: "Discard" })).toBeEnabled();
  },
};

export const Settled: Story = {
  beforeEach: withController(
    gardenPoolControllerFixture(SETTLED_PROMISES, { liveness: "settled" })
  ),
};

/** Four copies of one set, three untaken and one in progress, all due by now. */
const LAPSED_SET = storyGroup({
  available: 3,
  inProgress: 1,
  // A week before Storybook's fixed now: past, so anyone may expire a copy nobody took up.
  overrides: { dueDate: BigInt(daysAgo(7)) },
});

/**
 * A set past its due date that nobody has expired yet. Its untaken copies are still requested on
 * chain, but anyone may expire them, so the row counts them as ended and none as available, as
 * the group's page does (PRD-1347), and its pill says Past due, as a single past-due promise's
 * does (DL-176).
 */
export const LapsedSet: Story = {
  tags: ["storybook-ci"],
  beforeEach: () => {
    mocked(useGardenPoolController).mockReturnValue(
      gardenPoolControllerFixture(
        LAPSED_SET.group.children.map((commitment) => ({
          title: STORY_GROUP_TITLE,
          row: { commitment, seat: null, needsYou: false },
        }))
      )
    );
    // The set's words name its group, so the tab folds its copies into one row.
    mocked(useCommitmentMetadata).mockReturnValue({
      byCID: STORY_GROUP_METADATA,
      isLoading: false,
    });
    return resetHookMocks(useGardenPoolController, useCommitmentMetadata);
  },
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole("button", {
      name: /A group of 4 separate promises/,
    });
    await expect(within(row).getByRole("status")).toHaveTextContent("Past due");
    await expect(row).toHaveTextContent(/1 in progress, 3 ended/);
    await expect(row).not.toHaveTextContent("None available");
  },
};

export const SeasonSelected: Story = {
  beforeEach: withController(
    gardenPoolControllerFixture(
      [LIVE_PROMISES[0], LIVE_PROMISES[1], LIVE_PROMISES[2], LIVE_PROMISES[3], LIVE_PROMISES[6]],
      { selectedCycleId: 3n }
    )
  ),
};

export const CampaignSelected: Story = {
  beforeEach: withController(
    gardenPoolControllerFixture([LIVE_PROMISES[4], LIVE_PROMISES[5]], { selectedCycleId: 4n })
  ),
};

/** Someone who isn't a member reads every promise and gets no +; the garden header offers Join Garden. */
export const Visitor: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(gardenPoolControllerFixture(LIVE_PROMISES, { canCreate: false })),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("button", { name: "Offer or Request" })
    ).not.toBeInTheDocument();
  },
};

/** The protocol pool: its host garden's stewards start promises, with no notice about it. */
export const ProtocolPool: Story = {
  args: { pool: { ...JOURNEY_POOL, poolType: "PROTOCOL" } },
  beforeEach: withController(
    gardenPoolControllerFixture([LIVE_PROMISES[6], LIVE_PROMISES[5], LIVE_PROMISES[2]], {
      canCreate: false,
    })
  ),
};

/** Loading keeps the loaded layout: the header row, placeholders the filters' widths, 88px rows. */
export const Loading: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(
    gardenPoolControllerFixture([], { rows: [], commitments: { isLoading: true, commitments: [] } })
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const header = canvas.getByTestId("garden-list-header-loading");
    await expect(within(header).getByRole("status")).toHaveTextContent(
      "Gathering… this garden's promises"
    );
    // No ⓘ while loading: it would slide as the line becomes the count. No + either.
    await expect(canvas.queryByRole("button", { name: "What this pool is for" })).toBeNull();
    await expect(canvas.queryByRole("button", { name: "Offer or Request" })).toBeNull();
    // The item row's own frame, led by the icon tile the promises arrive with.
    const rows = canvasElement.querySelectorAll("[data-skeleton=item-row]");
    await expect(rows).toHaveLength(4);
    await expect(rows[0].getBoundingClientRect().height).toBe(88);
    await expect(rows[0].querySelector(".gg-item-row-tile")).not.toBeNull();
  },
};

/** No promises yet: the count and ⓘ stay, the filters hide, and the same + starts one. */
export const Empty: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(gardenPoolControllerFixture([], { rows: [] })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("0 live")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "What this pool is for" })).toBeVisible();
    await expect(canvas.queryByRole("combobox")).toBeNull();
    await expect(canvas.getByRole("button", { name: "Offer or Request" })).toBeVisible();
  },
  parameters: { a11y: { test: "todo" } },
};

/** Couldn't load sits exactly where No promises yet sits, as an alert with Try Again, and no +. */
export const LoadError: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(
    gardenPoolControllerFixture([], { rows: [], commitments: { isError: true, commitments: [] } })
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = canvas.getByRole("alert");
    await expect(alert).toHaveTextContent("Couldn't load promises");
    await expect(within(alert).getByRole("button", { name: "Try Again" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Offer or Request" })).toBeNull();
  },
  parameters: { a11y: { test: "todo" } },
};

/** Offline, the count line says when the saved list was read; the selects still narrow it. */
export const Offline: Story = {
  beforeEach: withController(
    gardenPoolControllerFixture(
      [LIVE_PROMISES[0], LIVE_PROMISES[1], LIVE_PROMISES[2], LIVE_PROMISES[4]],
      { isOnline: false }
    )
  ),
};

/** The ⓘ beside the count opens the pool's agreement in today's compact sheet. */
export const Agreement: Story = {
  tags: ["storybook-ci"],
  beforeEach: withController(gardenPoolControllerFixture(LIVE_PROMISES)),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "What this pool is for" })
    );
    await waitFor(() =>
      expect(within(document.body).getByTestId("app-sheet")).toHaveTextContent(
        "What this pool is for"
      )
    );
  },
};

/** The + opens Offer or Request: two choice cards and a way to Help. */
export const Chooser: Story = {
  beforeEach: withController(gardenPoolControllerFixture(LIVE_PROMISES)),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Offer or Request" }));
    await waitFor(() =>
      expect(within(document.body).getByTestId("app-sheet")).toHaveTextContent("How Promises Work")
    );
  },
};

/** A season's ⓘ opens its details; Show Its Promises selects the card. */
export const SeasonDetails: Story = {
  beforeEach: withController(gardenPoolControllerFixture(LIVE_PROMISES)),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "About Autumn Planting 2026" })
    );
    await waitFor(() =>
      expect(within(document.body).getByTestId("app-sheet")).toHaveTextContent("Kept so far")
    );
  },
};

export const CampaignDetails: Story = {
  beforeEach: withController(gardenPoolControllerFixture(LIVE_PROMISES)),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "About Seed Swap Weekend" })
    );
    await waitFor(() =>
      expect(within(document.body).getByTestId("app-sheet")).toHaveTextContent("Kept so far")
    );
  },
};
