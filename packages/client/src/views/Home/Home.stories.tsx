import {
  useCommitmentPools,
  useCommitments,
  useServiceAccessReads,
} from "@green-goods/shared/commitment-pooling";
import { getDefaultChain } from "@green-goods/shared/config/blockchain";
import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import { useArrivalState } from "@green-goods/shared/hooks/app/useArrivalState";
import { usePrimaryAddress } from "@green-goods/shared/hooks/auth/usePrimaryAddress";
import { useUser } from "@green-goods/shared/hooks/auth/useUser";
import {
  useActions,
  useGardeners,
  useGardens,
} from "@green-goods/shared/hooks/blockchain/useBaseLists";
import { useConvictionStrategies } from "@green-goods/shared/hooks/conviction/useConvictionStrategies";
import { useActiveGarden } from "@green-goods/shared/hooks/garden/useActiveGarden";
import { usePoolAccess } from "@green-goods/shared/hooks/client-ui/pool/useGardenPoolController";
import {
  useGardenOpenCycles,
  useGardenOpenPromises,
  useGardenRecentActivity,
} from "@green-goods/shared/hooks/garden/useGardenJournal";
import { useAwaitingJoinRequests } from "@green-goods/shared/hooks/garden/useAwaitingJoinRequests";
import { useGardenNotifications } from "@green-goods/shared/hooks/garden/useGardenNotifications";
import { useHasRole } from "@green-goods/shared/hooks/roles/useHasRole";
import { useGardenVaults } from "@green-goods/shared/hooks/vault/useGardenVaults";
import { useVaultDeposits } from "@green-goods/shared/hooks/vault/useVaultDeposits";
import { useWorks } from "@green-goods/shared/hooks/work/useWorks";
import { useYourWorkOnPhone } from "@green-goods/shared/hooks/work/useYourWorkOnPhone";
import { useYourWorkCount } from "@green-goods/shared/hooks/work/useYourWorkCount";
import { ToastViewport } from "@green-goods/shared/components/Toast/ToastViewport";
import en from "@green-goods/shared/i18n/en";
import es from "@green-goods/shared/i18n/es";
import pt from "@green-goods/shared/i18n/pt";
import type { Address, Garden } from "@green-goods/shared/types/domain";
import { getNetworkContracts } from "@green-goods/shared/utils/blockchain/contracts";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { IntlProvider } from "react-intl";
import { expect, fn, mocked, screen, userEvent, waitFor, within } from "storybook/test";
import {
  withClientAppRuntime,
  withInstalledPwa,
  withQueueFailureToast,
  withRouter,
  withSeededQueryClient,
} from "../../../../shared/.storybook/decorators";
import {
  AIYELOJA,
  activeGarden,
  communityGarden,
  ILHAS,
  memberGarden,
  STORY_ACCOUNT,
  TAS_HUB,
  VIDA_VERDE,
} from "../../../../shared/.storybook/homeFixtures";
import {
  JOURNEY_GARDEN,
  JOURNEY_GARDEN_RECORD,
} from "../../../../shared/.storybook/clientJourneyFixtures";
import {
  openCyclesFixture,
  openPromisesFixture,
  recentActivityFixture,
} from "../../../../shared/.storybook/homeJournalFixtures";
import { resetHookMocks } from "../../../../shared/.storybook/moduleMocks";
import {
  bookingStoryController,
  bookingStorySnapshot,
} from "../../../../shared/.storybook/voucherBookingFixtures";
import { VOUCHER_STORY_SCOPE } from "../../../../shared/.storybook/voucherPilotFixtures";
import { notificationEvents } from "../../../../shared/.storybook/notificationFixtures";
import { AppBar } from "../../components/Layout/AppBar";
import Home from "./index";

const ROOT_GARDEN =
  getDefaultChain().rootGarden?.address ?? "0x6000000000000000000000000000000000000009";
const COMMUNITY = communityGarden(ROOT_GARDEN);
const LISTED: Garden[] = [TAS_HUB, AIYELOJA, VIDA_VERDE, ILHAS, COMMUNITY];
const SEVERAL = [memberGarden(TAS_HUB, ["steward"]), memberGarden(AIYELOJA, ["gardener"])];

/**
 * The hooks Home reads, set for one story: the account's active garden and gardens, the
 * gardens the app lists, the requests awaiting review, and the reads the garden's page makes
 * inside the journal. Returns the cleanup that gives later stories the real hooks back.
 */
function homeState(active: ReturnType<typeof activeGarden>, { awaiting = [] as Garden[] } = {}) {
  return () => {
    mocked(useActiveGarden).mockReturnValue(active);
    mocked(usePrimaryAddress).mockReturnValue(STORY_ACCOUNT);
    mocked(useUser).mockReturnValue({ primaryAddress: STORY_ACCOUNT } as ReturnType<
      typeof useUser
    >);
    mocked(useArrivalState).mockReturnValue({ kind: "none" });
    mocked(useGardens).mockReturnValue({
      data: LISTED,
      isPending: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: () => Promise.resolve(),
    } as unknown as ReturnType<typeof useGardens>);
    mocked(useGardeners).mockReturnValue({ data: [] } as unknown as ReturnType<
      typeof useGardeners
    >);
    mocked(useActions).mockReturnValue({ data: [] } as unknown as ReturnType<typeof useActions>);
    mocked(useAwaitingJoinRequests).mockReturnValue(
      new Set(awaiting.map(({ id }) => id.toLowerCase()))
    );
    mocked(useYourWorkCount).mockReturnValue({ count: 0 } as ReturnType<typeof useYourWorkCount>);
    mocked(useWorks).mockReturnValue({
      works: [],
      isFetching: false,
      isLoading: false,
      isError: false,
      isPaused: false,
      refetch: () => undefined,
    } as unknown as ReturnType<typeof useWorks>);
    mocked(useCommitmentPools).mockReturnValue({
      pools: [],
      availability: { status: "unknown-chain" },
    } as unknown as ReturnType<typeof useCommitmentPools>);
    mocked(useConvictionStrategies).mockReturnValue({
      strategies: [],
    } as unknown as ReturnType<typeof useConvictionStrategies>);
    mocked(useGardenVaults).mockReturnValue({ vaults: [] } as unknown as ReturnType<
      typeof useGardenVaults
    >);
    mocked(useVaultDeposits).mockReturnValue({ deposits: [] } as unknown as ReturnType<
      typeof useVaultDeposits
    >);
    mocked(useHasRole).mockReturnValue({ hasRole: false } as ReturnType<typeof useHasRole>);
    // The bell's read model: three of the garden's events not shown on this device yet.
    const events = notificationEvents().slice(0, 3);
    mocked(useGardenNotifications).mockReturnValue({
      notifications: events.map((event) => ({ ...event, isNew: true })),
      newCount: events.length,
      isLoading: false,
      isError: false,
      isIncomplete: false,
      markSeen: fn(),
      clearAll: fn(),
      refresh: fn(),
      isFetching: false,
    });
    return resetHookMocks(
      useActiveGarden,
      usePrimaryAddress,
      useUser,
      useArrivalState,
      useGardens,
      useGardeners,
      useActions,
      useAwaitingJoinRequests,
      useYourWorkCount,
      useWorks,
      useCommitmentPools,
      useConvictionStrategies,
      useGardenVaults,
      useVaultDeposits,
      useHasRole,
      useGardenNotifications
    );
  };
}

/**
 * Home in the member's active garden (DL-123, DL-124, DL-130): the shared garden chip in the
 * title's place, then Wallet, Promises, Your Work and the bell, in a header that stays at the
 * top. The body follows the active garden's five states: a remembered garden goes straight in
 * while the account's gardens load, a failed read says nothing was lost, no active garden opens
 * one page that finds or picks one (DL-155), and a chosen garden opens its journal.
 */
const meta: Meta<typeof Home> = {
  title: "Client/PWA/Home",
  component: Home,
  tags: ["autodocs"],
  parameters: { layout: "fullscreen" },
  globals: { viewport: { value: "mobile" } },
  decorators: [withRouter(["/home"]), withInstalledPwa(), withClientAppRuntime],
};

export default meta;
type Story = StoryObj<typeof Home>;

/**
 * A chosen garden: the chip names it, the bell ends the header with its badge counting what is
 * new, and the journal shows the garden's page until it lands.
 */
export const Ready: Story = {
  beforeEach: homeState(activeGarden("ready", SEVERAL, TAS_HUB.id), { awaiting: [VIDA_VERDE] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = await canvas.findByRole("button", { name: /TAS HUB/ });
    const header = chip.closest<HTMLElement>("[data-component='HomeHeader']");
    await expect(header).not.toBeNull();
    await expect(getComputedStyle(header as HTMLElement).position).toBe("fixed");
    await expect(chip.getBoundingClientRect().height).toBeCloseTo(32, 0);
    await expect(canvas.queryByRole("button", { name: "Filters" })).toBeNull();
    // The bell is the last launcher; its count lands once the header's reads mount at idle.
    const badge = await within(header as HTMLElement).findByTestId("notifications-badge");
    await expect(badge).toHaveTextContent("3");
    const launchers = within(header as HTMLElement).getAllByRole("button");
    await expect(launchers.at(-1)).toHaveAttribute("data-testid", "notifications-button");
    await userEvent.click(chip);
    const switcher = within(await screen.findByRole("dialog", { name: "Your Gardens" }));
    await expect(switcher.getByRole("button", { name: /Vida Verde/ })).toHaveTextContent(
      "Waiting for approval"
    );
  },
};

/** One garden: it opened by itself, and the chip still opens the switcher. */
export const OneGarden: Story = {
  beforeEach: homeState(activeGarden("ready", [memberGarden(AIYELOJA, ["gardener"])], AIYELOJA.id)),
};

/**
 * A gardener of the fictional Riverside Commons Garden, whose pool is open, on a Home with its
 * journal read: the state the Offer or Request stories and the Make a Promise guide's capture share.
 */
function offerOrAskState() {
  const resetHome = homeState(
    activeGarden("ready", [memberGarden(JOURNEY_GARDEN_RECORD, ["gardener"])], JOURNEY_GARDEN)
  )();
  mocked(useCommitmentPools).mockReturnValue({
    pools: [
      { poolId: 1n, garden: JOURNEY_GARDEN.toLowerCase(), state: "OPEN", poolType: "GARDEN" },
    ],
    availability: { status: "available" },
  } as unknown as ReturnType<typeof useCommitmentPools>);
  mocked(usePoolAccess).mockReturnValue({ canCreate: true, stewardsPool: false });
  mocked(useGardenRecentActivity).mockReturnValue(recentActivityFixture());
  mocked(useGardenOpenCycles).mockReturnValue(openCyclesFixture());
  mocked(useGardenOpenPromises).mockReturnValue(openPromisesFixture());
  // Nothing of the gardener's waits on this phone, so Continue reads empty.
  mocked(useYourWorkOnPhone).mockReturnValue({
    submissions: [],
    decisions: [],
    drafts: [],
    proofs: [],
    decisionFor: () => undefined,
    isLinked: () => false,
    count: 0,
    isLoading: false,
    isError: false,
    queueUnreadable: false,
    refetch: () => undefined,
  } as unknown as ReturnType<typeof useYourWorkOnPhone>);
  const resetJournal = resetHookMocks(
    usePoolAccess,
    useGardenRecentActivity,
    useGardenOpenCycles,
    useGardenOpenPromises,
    useYourWorkOnPhone
  );
  return () => {
    resetHome();
    resetJournal();
  };
}

/** Home over the app's bottom bar, as the installed app draws it, so the + sits where it does. */
function HomeWithAppBar() {
  return (
    <div className="pb-[calc(69px+var(--safe-area-bottom))]">
      <Home />
      <AppBar />
    </div>
  );
}

/**
 * Offer or Request at rest (DL-181): a gardener whose garden has an open pool gets the garden page's
 * + over the journal, 16px above the bottom bar.
 */
export const OfferOrAsk: Story = {
  beforeEach: offerOrAskState,
  render: () => <HomeWithAppBar />,
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole("button", { name: "Offer or Request" })
    ).toBeVisible();
  },
};

/** Offer or Request open: the + opens the garden page's own sheet with its Offer and Ask doors. */
export const OfferOrAskOpen: Story = {
  beforeEach: offerOrAskState,
  render: () => <HomeWithAppBar />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Offer or Request" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Offer or Request" }));
    await expect(sheet.getByRole("button", { name: /^Offer/ })).toBeVisible();
    await expect(sheet.getByRole("button", { name: /^Request/ })).toBeVisible();
  },
};

/** The account's gardens are loading; the remembered garden goes straight in. */
export const LoadingRememberedGarden: Story = {
  beforeEach: homeState(activeGarden("loading", [], TAS_HUB.id)),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("status")).toHaveTextContent(
      "Loading garden..."
    );
  },
};

/** The read failed with nothing remembered: the state block, nothing lost, Try Again. */
export const ReadFailed: Story = {
  beforeEach: homeState(activeGarden("error")),
  play: async ({ canvasElement }) => {
    const alert = await within(canvasElement).findByRole("alert");
    await expect(alert).toHaveTextContent("Nothing was lost");
    await expect(within(alert).getByRole("button", { name: "Try Again" })).toBeVisible();
  },
};

/**
 * No garden yet (DL-155): the Find Your Garden block, then the member's requests waiting for
 * approval, whose rows visit, with only Profile in the header. The Community Garden is one of the
 * gardens Explore lists.
 */
export const NoGardenYet: Story = {
  tags: ["storybook-ci"],
  beforeEach: homeState(activeGarden("none"), { awaiting: [VIDA_VERDE] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Find Your Garden")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Profile" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Notifications" })).toBeNull();
    await expect(canvas.getByRole("button", { name: /Explore Gardens/ })).toBeVisible();
    await expect(canvas.getByRole("region", { name: "Waiting to Join" })).toHaveTextContent(
      "Waiting for approval"
    );
    await expect(canvas.queryByText("Green Goods Community Garden")).toBeNull();
  },
  parameters: { a11y: { test: "todo" } },
};

const NONE_REMEMBERED = activeGarden("choose", SEVERAL);

/**
 * Several gardens and none remembered (DL-155): the page's title in the chip's place, the member's
 * gardens, their requests, and Explore Gardens last. A row makes its garden active and opens Home
 * in it, and no sheet opens by itself.
 */
export const SeveralGardensNoneRemembered: Story = {
  tags: ["storybook-ci"],
  beforeEach: homeState(NONE_REMEMBERED, { awaiting: [VIDA_VERDE] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const gardens = within(await canvas.findByRole("region", { name: "Your Gardens" }));
    await expect(screen.queryByRole("dialog")).toBeNull();
    await expect(canvas.getByRole("heading", { level: 1, name: "Choose a Garden" })).toBeVisible();
    await userEvent.click(gardens.getByRole("button", { name: /Aiyeloja Family Garden/ }));
    await expect(NONE_REMEMBERED.selectGarden).toHaveBeenCalledWith(AIYELOJA.id);
  },
};

/** The fictional Tech and Sun hub day the member asked to book, in TAS HUB's pool. */
const HUB_DAY_BOOKING = {
  ...bookingStoryController("hubDay", "OFFERED").detail!.commitment,
  poolId: 7n,
};
const BOOKER = VOUCHER_STORY_SCOPE.account;

/**
 * A member whose hub-day booking waits on them before the steward accepts it: the issuer
 * approved it and its deposit is due. Until then it is a request, so the member's own list is
 * empty and the booking reaches Home only through their waiting take-up request.
 */
function bookingNeedsYouState() {
  const resetHome = homeState(
    activeGarden("ready", [memberGarden(TAS_HUB, ["gardener"])], TAS_HUB.id)
  )();
  mocked(usePrimaryAddress).mockReturnValue(BOOKER);
  mocked(useCommitmentPools).mockReturnValue({
    pools: [{ poolId: 7n, garden: TAS_HUB.id.toLowerCase(), state: "OPEN", poolType: "GARDEN" }],
    availability: { status: "available" },
  } as unknown as ReturnType<typeof useCommitmentPools>);
  mocked(useCommitments).mockReturnValue({
    commitments: [],
    availability: { status: "available" },
    isLoading: false,
    isError: false,
    refetch: () => Promise.resolve(),
  } as unknown as ReturnType<typeof useCommitments>);
  // Each booking read answers for the promise it was asked about, as the live read does.
  mocked(useServiceAccessReads).mockImplementation(
    (keys) =>
      keys.map((key) => ({
        data: { ...bookingStorySnapshot("hubDay", "readyToDeposit"), key },
      })) as unknown as ReturnType<typeof useServiceAccessReads>
  );
  const resetBooking = resetHookMocks(useCommitments, useServiceAccessReads);
  return () => {
    resetHome();
    resetBooking();
  };
}

/**
 * A booking that needs the member (PRD-1600, section 4): Home's Promises badge counts it before
 * the sheet opens, and the sheet's Live tab and the booking's row say the same.
 */
export const BookingNeedsYou: Story = {
  tags: ["storybook-ci"],
  beforeEach: bookingNeedsYouState,
  decorators: [
    withSeededQueryClient([
      [
        queryKeys.commitmentPooling.memberPendingClaims(DEFAULT_CHAIN_ID, BOOKER),
        [
          {
            claim: { requestedBy: BOOKER, claimant: BOOKER, gardenContext: TAS_HUB.id },
            commitment: HUB_DAY_BOOKING,
          },
        ],
      ],
      // No settled booking of the member's is still open.
      [
        queryKeys.commitmentPooling.openVoucherBookings(
          DEFAULT_CHAIN_ID,
          getNetworkContracts(DEFAULT_CHAIN_ID).commitmentPoolingModule as Address,
          BOOKER
        ),
        [],
      ],
    ]),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The launcher's reads mount at idle; the count lands with them.
    const badge = await canvas.findByTestId(
      "commitments-notification-badge",
      {},
      { timeout: 5000 }
    );
    await expect(badge).toHaveTextContent("1");
    // The launcher opens the sheet only once the sheet's code has loaded.
    const launcher = canvas.getByTestId("commitments-sheet-button");
    await waitFor(() => expect(launcher).toBeEnabled());
    await userEvent.click(launcher);
    const sheet = within(await screen.findByRole("dialog", { name: /Your Promises/ }));
    await expect(sheet.getByTestId("tab-live")).toHaveTextContent("1");
    await expect(await sheet.findByText("Needs you")).toBeVisible();
  },
  parameters: { a11y: { test: "todo" } },
};

const MESSAGES = { en, es, pt } as const;
const PHONE_VIEWPORTS = {
  homePhone360: {
    name: "Phone 360 x 800",
    styles: { width: "360px", height: "800px" },
    type: "mobile",
  },
  homePhone390: {
    name: "Phone 390 x 844",
    styles: { width: "390px", height: "844px" },
    type: "mobile",
  },
} as const;

/** The toast stories pick a language through `parameters.locale`; the global decorator stays English. */
const withLocale: Decorator = (Story, context) => {
  const locale = (context.parameters.locale as keyof typeof MESSAGES | undefined) ?? "en";
  return (
    <IntlProvider locale={locale} messages={MESSAGES[locale]}>
      <Story />
    </IntlProvider>
  );
};

/** The app's toast viewport over Home, where the arrival toast lands. */
const withToastViewport: Decorator = (Story) => (
  <>
    <Story />
    <ToastViewport />
  </>
);

/**
 * Work queued in Vida Verde while the chip shows TAS HUB: the arrival toast names the garden it
 * waits in, and See Your Gardens opens the switcher there without switching (PWA Home step 12).
 */
function arrivalInAnotherGarden() {
  const reset = homeState(
    activeGarden(
      "ready",
      [memberGarden(TAS_HUB, ["steward"]), memberGarden(VIDA_VERDE, ["gardener"])],
      TAS_HUB.id
    )
  )();
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith("greengoods:arrival-shown:")) sessionStorage.removeItem(key);
  }
  mocked(useArrivalState).mockReturnValue({
    kind: "queue",
    orientation: { target: "switcher", gardenId: VIDA_VERDE.id, gardenName: VIDA_VERDE.name },
  });
  return reset;
}

const arrivalStory = (locale: keyof typeof MESSAGES): Story => ({
  beforeEach: arrivalInAnotherGarden,
  decorators: [withToastViewport, withLocale],
  parameters: { locale, viewport: { options: PHONE_VIEWPORTS } },
  globals: { viewport: { value: "homePhone360" } },
});

/** Home raises the arrival toast 700 ms after the page renders. */
const findArrivalToast = () =>
  screen.findByText("Some of your work in Vida Verde hasn't uploaded yet.", {}, { timeout: 3000 });

export const ArrivalUploadsInAnotherGarden: Story = {
  ...arrivalStory("en"),
  play: async () => {
    await expect(await findArrivalToast()).toBeVisible();
    await expect(screen.getByRole("button", { name: "See Your Gardens" })).toBeVisible();
  },
};

/** See Your Gardens opens the switcher over Home; TAS HUB stays the active garden. */
export const ArrivalSeeYourGardens: Story = {
  ...arrivalStory("en"),
  play: async () => {
    await findArrivalToast();
    await userEvent.click(screen.getByRole("button", { name: "See Your Gardens" }));
    const switcher = within(await screen.findByRole("dialog", { name: "Your Gardens" }));
    await expect(switcher.getByRole("button", { name: /Vida Verde/ })).toBeVisible();
  },
};

export const ArrivalUploadsInAnotherGardenSpanish: Story = arrivalStory("es");

export const ArrivalUploadsInAnotherGardenPortuguese: Story = arrivalStory("pt");

/**
 * A steward added the member to Vida Verde while the chip shows TAS HUB (PRD-1492): Home says so
 * once, in a toast that stays until it is acted on, and stays in TAS HUB until Switch.
 */
const addedStory = (locale: keyof typeof MESSAGES): Story => ({
  beforeEach: homeState({
    ...activeGarden(
      "ready",
      [memberGarden(TAS_HUB, ["steward"]), memberGarden(VIDA_VERDE, ["steward"])],
      TAS_HUB.id
    ),
    addedGardens: [VIDA_VERDE],
  }),
  decorators: [withToastViewport, withLocale],
  parameters: { locale, viewport: { options: PHONE_VIEWPORTS } },
  globals: { viewport: { value: "homePhone360" } },
});

export const AddedToAGarden: Story = {
  ...addedStory("en"),
  play: async () => {
    await expect(await screen.findByText("You're now part of Vida Verde")).toBeVisible();
    await expect(screen.getByRole("button", { name: "Switch" })).toBeVisible();
  },
};

export const AddedToAGardenSpanish: Story = addedStory("es");

export const AddedToAGardenPortuguese: Story = addedStory("pt");

const unplacedArrivalStory = (locale: keyof typeof MESSAGES): Story => ({
  ...arrivalStory(locale),
  beforeEach: () => {
    const reset = homeState(activeGarden("error", [], TAS_HUB.id))();
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith("greengoods:arrival-shown:")) sessionStorage.removeItem(key);
    }
    mocked(useArrivalState).mockReturnValue({ kind: "queue", orientation: null });
    return reset;
  },
  play: async () => {
    await expect(
      await screen.findByText(
        MESSAGES[locale]["app.home.arrival.queue.message"],
        {},
        { timeout: 3000 }
      )
    ).toBeVisible();
    await expect(
      screen.queryByRole("button", { name: MESSAGES[locale]["app.home.arrival.queue.action"] })
    ).toBeNull();
  },
});

/** A failed garden read announces uploads without a potentially misleading Review action. */
export const ArrivalGardenReadFailed: Story = {
  ...unplacedArrivalStory("en"),
  tags: ["storybook-ci"],
};
export const ArrivalGardenReadFailedSpanish: Story = {
  ...unplacedArrivalStory("es"),
  tags: ["storybook-ci"],
};
export const ArrivalGardenReadFailedPortuguese: Story = {
  ...unplacedArrivalStory("pt"),
  tags: ["storybook-ci"],
};

/** A queued upload failed in Vida Verde while the chip shows TAS HUB: the queue's toast names it. */
const failedStory = (locale: keyof typeof MESSAGES): Story => ({
  beforeEach: homeState(
    activeGarden(
      "ready",
      [memberGarden(TAS_HUB, ["steward"]), memberGarden(VIDA_VERDE, ["gardener"])],
      TAS_HUB.id
    )
  ),
  decorators: [withQueueFailureToast("work", VIDA_VERDE.name), withLocale],
  parameters: { locale, viewport: { options: PHONE_VIEWPORTS } },
  globals: { viewport: { value: "homePhone360" } },
});

export const UploadFailedInAnotherGarden: Story = {
  ...failedStory("en"),
  play: async () => {
    await expect(
      await screen.findByText(
        "Your work in Vida Verde is still saved on this device. Switch to that garden to try again."
      )
    ).toBeVisible();
    await expect(screen.getByRole("button", { name: "See Your Gardens" })).toBeVisible();
  },
};

export const UploadFailedInAnotherGardenSpanish: Story = failedStory("es");

export const UploadFailedInAnotherGardenPortuguese: Story = failedStory("pt");
