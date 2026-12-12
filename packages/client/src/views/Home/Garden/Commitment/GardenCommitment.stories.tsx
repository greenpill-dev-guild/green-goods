import {
  useCommitmentMetadataFor,
  useServiceAccess,
  useServiceAccessMutation,
} from "@green-goods/shared/commitment-pooling";
import { usePrimaryAddress } from "@green-goods/shared/hooks/auth/usePrimaryAddress";
import { useActions, useGardens } from "@green-goods/shared/hooks/blockchain/useBaseLists";
import { useEnsName } from "@green-goods/shared/hooks/blockchain/useEnsName";
import { useGardenCommitmentController } from "@green-goods/shared/hooks/client-ui/commitment/useGardenCommitmentController";
import {
  useCommitmentActivity,
  useCommitmentCycle,
} from "@green-goods/shared/hooks/commitment-pooling/useCommitmentPooling";
import { useGreenGoodsEnsName } from "@green-goods/shared/hooks/ens/useGreenGoodsEnsName";
import ptMessages from "@green-goods/shared/i18n/pt";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { IntlProvider } from "react-intl";
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom";
import { expect, fn, mocked, userEvent, waitFor, within } from "storybook/test";
import {
  AUTUMN_PLANTING,
  JOURNEY_CYCLE_NAMES,
  JOURNEY_GARDEN,
  JOURNEY_NAMES,
  PROMISE_PAGE_SEEDS,
  promisePageFixture,
} from "../../../../../../shared/.storybook/clientJourneyFixtures";
import {
  withAppPage,
  withClientAppRuntime,
  withProofToast,
  withSeededQueryClient,
} from "../../../../../../shared/.storybook/decorators";
import { resetHookMocks } from "../../../../../../shared/.storybook/moduleMocks";
import { GardenCommitment } from "./GardenCommitment";

/** The page reads its garden and promise from the route, as the app mounts it. */
const withPromiseRoute: Decorator = (Story, context) => (
  <MemoryRouter initialEntries={[`/home/${JOURNEY_GARDEN}/commitments/9`]}>
    {context.parameters.notificationState ? (
      <Navigate
        to={`/home/${JOURNEY_GARDEN}/commitments/9`}
        state={context.parameters.notificationState}
        replace
      />
    ) : null}
    <Routes>
      <Route path="/home/:id/commitments/:commitmentId" element={<Story />} />
    </Routes>
  </MemoryRouter>
);

const withPortuguese: Decorator = (Story) => (
  <IntlProvider locale="pt" messages={ptMessages}>
    <Story />
  </IntlProvider>
);

type Stage = Parameters<typeof promisePageFixture>[0];
type Page = ReturnType<typeof promisePageFixture>["controller"];

/**
 * The page's controller, the history and place its sections read, and the
 * neighbours' names, for one stage of the fence repair, or `reread` as another promise.
 */
const atStage = (stage: Stage, reread?: (page: Page) => Page) => () => {
  const { controller: fence, history } = promisePageFixture(stage);
  const controller = reread ? reread(fence) : fence;
  mocked(useServiceAccess).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    refetch: fn(),
  } as unknown as ReturnType<typeof useServiceAccess>);
  mocked(useServiceAccessMutation).mockReturnValue({
    isPending: false,
    mutateAsync: fn().mockRejectedValue(
      new Error("Service actions are unavailable in this legacy story")
    ),
  } as unknown as ReturnType<typeof useServiceAccessMutation>);
  mocked(usePrimaryAddress).mockReturnValue(controller.viewer);
  // This case exercises required Garden Work; the proof-only stages remain legacy promises.
  if (stage === "working" && !reread && controller.detail) {
    const commitment = controller.detail.commitment;
    controller.detail = {
      ...controller.detail,
      commitment: {
        ...commitment,
        commitmentType: "DOMAIN_IMPACT",
        requirements: [{ actionUID: 44n, requiredCount: 1 }],
      },
      requirements: [
        {
          id: `${commitment.chainId}-${commitment.commitmentId}-0`,
          chainId: commitment.chainId,
          commitmentId: commitment.commitmentId,
          requirementIndex: 0,
          creationSeen: true,
          domain: null,
          actionUID: 44n,
          requiredCount: 1,
          approvedCount: 0,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    };
  }
  mocked(useGardenCommitmentController).mockReturnValue(controller);
  mocked(useCommitmentMetadataFor).mockReturnValue(fence.metadata);
  mocked(useCommitmentActivity).mockReturnValue({
    events: history,
    isError: false,
  } as unknown as ReturnType<typeof useCommitmentActivity>);
  mocked(useCommitmentCycle).mockReturnValue({
    cycle: AUTUMN_PLANTING,
  } as unknown as ReturnType<typeof useCommitmentCycle>);
  mocked(useGardens).mockReturnValue({
    data: [{ id: JOURNEY_GARDEN, name: "Riverside Commons Garden" }],
  } as unknown as ReturnType<typeof useGardens>);
  mocked(useActions).mockReturnValue({ data: [] } as unknown as ReturnType<typeof useActions>);
  mocked(useGreenGoodsEnsName).mockImplementation(
    (address) =>
      ({ data: address ? (JOURNEY_NAMES[address.toLowerCase()] ?? null) : null }) as ReturnType<
        typeof useGreenGoodsEnsName
      >
  );
  mocked(useEnsName).mockReturnValue({ data: null } as ReturnType<typeof useEnsName>);
  return resetHookMocks(
    useServiceAccess,
    useServiceAccessMutation,
    usePrimaryAddress,
    useGardenCommitmentController,
    useCommitmentMetadataFor,
    useCommitmentActivity,
    useCommitmentCycle,
    useGardens,
    useActions,
    useGreenGoodsEnsName,
    useEnsName
  );
};

/**
 * A promise on its own page: the title that wraps, where it lives, one status
 * block, what was promised as labelled facts, progress and proof, its history,
 * and the acts on one row. Fictional data from the design frames.
 */
const meta: Meta<typeof GardenCommitment> = {
  title: "Client/Commitments/GardenCommitment",
  component: GardenCommitment,
  parameters: { layout: "fullscreen" },
  decorators: [
    withPromiseRoute,
    withSeededQueryClient([...JOURNEY_CYCLE_NAMES, ...PROMISE_PAGE_SEEDS]),
    withAppPage,
  ],
};

export default meta;
type Story = StoryObj<typeof GardenCommitment>;

const reviewedClaim = fn(async () => "queued");

export const TakeUpReview: Story = {
  tags: ["storybook-ci"],
  parameters: { a11y: { test: "todo" } },
  beforeEach: atStage("working", (page) => ({
    ...page,
    actKind: "takeUp",
    seat: "bystander",
    claimNeedsContext: false,
    takeUpOpen: true,
    acts: { ...page.acts, claimPersonal: reviewedClaim },
    detail: page.detail
      ? {
          ...page.detail,
          contributors: [],
          commitment: {
            ...page.detail.commitment,
            direction: "REQUEST",
            derivedState: "REQUESTED",
            onchainState: "REQUESTED",
            leadProvider: null,
            counterparty: null,
          },
        }
      : null,
  })),
  play: async ({ canvasElement }) => {
    reviewedClaim.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Take This Up" }));
    const review = within(await body.findByRole("dialog", { name: "Review This Promise" }));
    await waitFor(() => expect(review.getByText("Riverside Commons Garden")).toBeVisible());
    await expect(reviewedClaim).not.toHaveBeenCalled();
    await userEvent.click(review.getByRole("button", { name: "Cancel" }));
    await expect(reviewedClaim).not.toHaveBeenCalled();
    await userEvent.click(await canvas.findByRole("button", { name: "Take This Up" }));
    const confirmed = within(await body.findByRole("dialog", { name: "Review This Promise" }));
    await userEvent.click(confirmed.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(reviewedClaim).toHaveBeenCalledTimes(1));
  },
};

/** Amara leads the repair and has proof to add: Link Work and Add Proof share one row. */
export const InProgress: Story = {
  tags: ["storybook-ci"],
  beforeEach: atStage("working"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Autumn Planting 2026")).toBeVisible();
    await expect(canvas.getByText("Riverside Commons Garden")).toBeVisible();
    // Work approval advances a Garden Work promise; no manual send is implied.
    await expect(canvas.getByRole("region", { name: "Where this stands" })).toHaveTextContent(
      "Link the required work below. Garden stewards approve it; no separate send is needed."
    );
    await expect(canvas.getByText("Steward")).toBeVisible();
    // The title wraps rather than truncating: it never clips, however wide the page.
    const title = canvas.getByRole("heading", { level: 1 });
    await expect(getComputedStyle(title).whiteSpace).toBe("normal");
    await expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
    // The primary sits right of the secondary, both 48px, on one row.
    const link = canvas.getByRole("button", { name: "Link Work" });
    const proof = canvas.getByRole("button", { name: "Add Proof" });
    const [linkBox, proofBox] = [link.getBoundingClientRect(), proof.getBoundingClientRect()];
    await expect(linkBox.top).toBe(proofBox.top);
    await expect(linkBox.left).toBeGreaterThan(proofBox.left);
    await expect(proofBox.height).toBe(48);
    await expect(Math.abs(linkBox.width - proofBox.width)).toBeLessThanOrEqual(1);
  },
};

/** Amara's own offer as she reads it, before and after a neighbor takes it up. */
const asOfferCreator =
  (taken: boolean) =>
  (page: Page): Page => {
    const { detail, viewer } = page;
    if (!detail) return page;
    const state = taken ? {} : ({ onchainState: "OFFERED", derivedState: "OFFERED" } as const);
    return {
      ...page,
      linkable: false,
      takeUpOpen: !taken,
      actKind: taken ? "addProof" : "withdraw",
      detail: {
        ...detail,
        contributors: taken ? detail.contributors : [],
        commitment: {
          ...detail.commitment,
          ...state,
          direction: "OFFER",
          commitmentType: "SUPPORT_SERVICE",
          creator: viewer,
          leadProvider: taken ? viewer : null,
          counterparty: taken ? detail.commitment.creator : null,
        },
      },
    };
  };

/**
 * Taken up, her offer is hers to prove: Add Proof is the page's one act, and only here does the
 * page say proof moves it forward (DL-151).
 */
export const CreatorAddsProof: Story = {
  tags: ["storybook-ci"],
  beforeEach: atStage("working", asOfferCreator(true)),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Add Proof" })).toHaveAttribute(
      "data-component",
      "CommitmentActionBar"
    );
    await expect(canvas.getByRole("region", { name: "Progress and proof" })).toHaveTextContent(
      "No proof added yet. Proof is what moves this forward."
    );
  },
};

/**
 * Nobody has taken it up, so the chain takes no proof yet: she can withdraw it, and the page says
 * when her proof can come (DL-151).
 */
export const CreatorBeforeTakeUp: Story = {
  tags: ["storybook-ci"],
  beforeEach: atStage("working", asOfferCreator(false)),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Withdraw This" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Add Proof" })).toBeNull();
    const progress = canvas.getByRole("region", { name: "Progress and proof" });
    await expect(progress).toHaveTextContent(
      "No proof added yet. You can add it once someone takes this up."
    );
    await expect(progress).not.toHaveTextContent("Proof is what moves this forward");
  },
};

/** Sent today: nothing waits on Amara, so there is no bar, and History leads with the send. */
export const WaitingOnSteward: Story = {
  tags: ["storybook-ci"],
  beforeEach: atStage("waiting"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: "Add Proof" })).toBeNull();
    const history = canvas.getByRole("region", { name: "History" });
    const lines = within(history).getAllByRole("listitem");
    await expect(lines[0]).toHaveTextContent("You sent it for confirmation");
    await expect(lines[0]).toHaveAttribute("data-latest", "true");
  },
};

/** Kept: one line says who confirmed it, never a second "It was kept" from the same transaction. */
export const Kept: Story = {
  tags: ["storybook-ci"],
  beforeEach: atStage("kept"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The sentence says who confirmed it, so no second "Confirmed by" line repeats it.
    const status = canvas.getByRole("region", { name: "Where this stands" });
    await expect(status).toHaveTextContent("tomas confirmed it was kept");
    await expect(status.querySelector("[data-component=ConfirmProvenance]")).toBeNull();
    const history = canvas.getByRole("region", { name: "History" });
    await expect(within(history).getByText(/confirmed it was kept/)).toBeVisible();
    await expect(within(history).queryByText("It was kept")).toBeNull();
  },
};

/** Portuguese labels: one row while both fit, the primary on top once they don't (D11). */
export const TwoActsInPortuguese: Story = {
  decorators: [withPortuguese],
  beforeEach: atStage("working"),
};

const toasts = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body);

/**
 * Back on the promise after signing (D7, D18): the toast carries the send, and
 * Progress and proof says what is on its way. No notice offers to send it again.
 */
export const ProofSending: Story = {
  tags: ["storybook-ci"],
  decorators: [withProofToast("confirming")],
  beforeEach: atStage("sending"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("Your proof is on its way: 2 photos, 1 voice note, 1 link.")
    ).toBeVisible();
    await expect(canvas.queryByText("May already be sent")).toBeNull();
    await expect(
      await toasts(canvasElement).findByText(
        "Confirming it on the garden record. You can leave this screen."
      )
    ).toBeVisible();
  },
};

/** The proof landed: the new state, the proof itself, its history line and the next act. */
export const ProofAdded: Story = {
  tags: ["storybook-ci"],
  decorators: [withProofToast("added")],
  beforeEach: atStage("added"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("region", { name: "Where this stands" })).toHaveTextContent(
      "Send it to tomas when the team is done"
    );
    // Two photos and the voice note as squares, the link as a row, then who added it and when.
    await expect(
      await canvas.findByRole("button", { name: "Play voice note 1" })
    ).toHaveTextContent("0:24");
    await expect(canvas.getByRole("link", { name: "Repair notes" })).toHaveAttribute(
      "href",
      "https://example.org/riverside/fence-repair"
    );
    await expect(canvas.getByRole("button", { name: "Send for Confirmation" })).toBeVisible();
  },
};

/** Added and sent in one go: the promise waits for Tomás. */
export const ProofSent: Story = {
  decorators: [withProofToast("sent")],
  beforeEach: atStage("waiting"),
};

/** Saved on this phone, not sent: the notice, and Progress and History say it isn't on the promise yet. */
export const ProofQueued: Story = {
  decorators: [withClientAppRuntime],
  tags: ["storybook-ci"],
  beforeEach: atStage("queued"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Saved on this phone, not sent")).toBeVisible();
    await expect(
      canvas.getByText("No proof on the promise yet. Yours is still on this phone (see above).")
    ).toBeVisible();
    const line = canvas.getByText("Your proof is saved on this phone, not sent yet");
    await expect(line.closest("li")).toHaveAttribute("data-local", "true");
  },
};

/** The moment after adding it offline: the toast Submit Work shows. */
export const ProofSavedOffline: Story = {
  decorators: [withProofToast("savedOffline"), withClientAppRuntime],
  beforeEach: atStage("queued"),
};

/** Signature cancelled: nothing was sent, and the proof waits to be sent or discarded. */
export const ProofNotSent: Story = {
  tags: ["storybook-ci"],
  decorators: [withProofToast("notAdded"), withClientAppRuntime],
  beforeEach: atStage("notSent"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Signature canceled. Nothing was sent")).toBeVisible();
    await expect(canvas.getByText("Sending was canceled. Nothing was sent")).toBeVisible();
  },
};

/** It left the phone and no answer came yet: nothing can be discarded or sent twice. */
export const ProofChecking: Story = {
  decorators: [withProofToast("takingLonger"), withClientAppRuntime],
  beforeEach: atStage("checking"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("May already be sent")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Discard" })).toBeNull();
  },
};

/** The send gave up: the proof stays on this phone, with Discard and Try Again. */
export const ProofFailed: Story = {
  tags: ["storybook-ci"],
  decorators: [withProofToast("couldNotAdd"), withClientAppRuntime],
  beforeEach: atStage("failed"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("The send gave up")).toBeVisible();
    await expect(canvas.getByText("Your proof didn't send after several tries")).toBeVisible();
    await expect(
      await toasts(canvasElement).findByRole("button", { name: "Open Your Work" })
    ).toBeVisible();
  },
};

/** Opening a cached notification without ever having loaded its full promise page. */
export const SavedNotificationOffline: Story = {
  parameters: {
    notificationState: {
      commitmentGarden: JOURNEY_GARDEN,
      commitment: promisePageFixture("working").controller.detail?.commitment,
    },
  },
  beforeEach: atStage("working", (page) => ({
    ...page,
    isOnline: false,
    status: "loading",
    detail: null,
  })),
};

/** Existing promise facts remain readable while linked work cannot yet be classified. */
export const WorkVisibilityUnavailable: Story = {
  beforeEach: atStage("working", (page) => ({
    ...page,
    workVisibility: { isReady: false, isLoading: false, isVisible: () => false },
    detail: page.detail
      ? {
          ...page.detail,
          commitment: { ...page.detail.commitment, commitmentType: "DOMAIN_IMPACT" },
        }
      : null,
  })),
};
