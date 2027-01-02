// Assert the authored z-index token directly; computed style can resolve custom properties.
/**
 * @vitest-environment jsdom
 */

import { normalizeAddress } from "@green-goods/shared/utils/blockchain/address";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { del as idbDel, get as idbGet } from "idb-keyval";
import { IntlProvider } from "react-intl";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import { AuthContext, AuthStateContext } from "@green-goods/shared/providers/Auth";
import { useAdminStore } from "@green-goods/shared/stores/useAdminStore";
import {
  type CreateAssessmentFormState,
  useCreateAssessmentStore,
} from "@green-goods/shared/stores/useCreateAssessmentStore";
import { CynefinPhase, Domain } from "@green-goods/shared/types/domain";
import { createTestQueryClient } from "@green-goods/shared/__tests__/test-utils/query-client";
// Loaded up front, so the flow's lazy boundary resolves at once.
import "@/views/Review/CreateAssessment";
import { ReviewFlowHarness } from "../reviewFlowHarness";
import {
  type AuthContextValue,
  authContextValue,
  OPERATOR,
  SELECTED_GARDEN,
} from "../reviewFlowFixtures";

const createAssessmentControllerOverride = vi.hoisted(() => ({
  current: null as null | (() => unknown),
}));

type Controller = ReturnType<
  typeof import("@green-goods/shared/hooks/hub-ui/review/useCreateAssessmentController").useCreateAssessmentController
>;

const accountState = vi.hoisted(() => ({
  address: "0x9999999999999999999999999999999999999999" as string | undefined,
}));

vi.mock("wagmi", () => ({
  useAccount: () => ({
    address: accountState.address,
    isConnected: Boolean(accountState.address),
    isConnecting: false,
  }),
  useReadContract: () => ({ data: 1 }),
  useConfig: () => ({}),
  useWriteContract: () => ({ writeContractAsync: vi.fn() }),
}));

vi.mock(
  "@green-goods/shared/hooks/hub-ui/review/useCreateAssessmentController",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@green-goods/shared/hooks/hub-ui/review/useCreateAssessmentController")
      >();
    return {
      ...actual,
      useCreateAssessmentController: (() =>
        createAssessmentControllerOverride.current
          ? createAssessmentControllerOverride.current()
          : actual.useCreateAssessmentController()) as typeof actual.useCreateAssessmentController,
    };
  }
);

// A complete assessment for the garden above, which documents Solar only.
const ANSWERS: CreateAssessmentFormState = {
  title: "Rooftop array baseline",
  description: "Output of the hub rooftop array before the new panels.",
  location: "Hub rooftop",
  diagnosis: "The hub runs on diesel four hours a day.",
  smartOutcomes: [
    { description: "The hub runs on its own power", metric: "panelsInstalled", target: 12 },
  ],
  cynefinPhase: CynefinPhase.CLEAR,
  domain: Domain.SOLAR,
  selectedActionUIDs: [],
  sdgTargets: [],
  reportingPeriodStart: "2026-07-01",
  reportingPeriodEnd: "2026-09-30",
  attachments: [],
};

const STEPS = [
  { id: "domainContext", title: "Domain & Context" },
  { id: "strategy", title: "Challenge & Goals" },
  { id: "actionsHarvest", title: "Actions & Reporting Period" },
  { id: "review", title: "Review" },
];

/** The controller at one moment of a send, on the Review unless a test says otherwise. */
function controllerAt(overrides: Partial<Controller> = {}): Controller {
  return {
    validationAttempt: 0,
    canReview: true,
    currentStep: STEPS.length - 1,
    goToStep: vi.fn(),
    errorMessage: "",
    errorTitle: "",
    garden: SELECTED_GARDEN,
    handleBack: vi.fn(),
    handleClose: vi.fn(),
    handleCreateAnother: vi.fn(),
    handleDiscard: vi.fn(),
    handleNext: vi.fn(),
    handleSubmit: vi.fn(),
    hasError: false,
    isDirty: false,
    isSent: false,
    isSubmitting: false,
    isPending: false,
    isCheckingConfirmation: false,
    checkConfirmation: vi.fn(),
    confirmWalletCancellation: vi.fn(async () => {}),
    recoveryKey: "",
    normalizedGardenDomainMask: 1,
    reviewForm: ANSWERS,
    showValidation: false,
    stepConfigs: STEPS,
    txErrorView: {
      kind: "unknown",
      severity: "error",
      titleKey: "",
      messageKey: "",
      rawMessage: "",
    } as Controller["txErrorView"],
    ...overrides,
  };
}

const FLOW_SEARCH = `?gardenId=${SELECTED_GARDEN.id}&item=create-assessment`;
const FLOW_URL = `/review/assess${FLOW_SEARCH}`;

function renderCreateAssessment(authOverrides: Partial<AuthContextValue> = {}, entry = FLOW_URL) {
  const auth = { ...authContextValue, ...authOverrides };
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(queryKeys.gardens.byChain(DEFAULT_CHAIN_ID), [SELECTED_GARDEN]);
  queryClient.setQueryData(queryKeys.actions.byChain(DEFAULT_CHAIN_ID), []);
  queryClient.setQueryData(
    queryKeys.role.stewardGardens(normalizeAddress(OPERATOR), DEFAULT_CHAIN_ID),
    [{ id: SELECTED_GARDEN.id, name: SELECTED_GARDEN.name }]
  );
  queryClient.setQueryData(
    queryKeys.role.deploymentPermissions(OPERATOR.toLowerCase(), DEFAULT_CHAIN_ID),
    {
      isOwner: false,
      isInAllowlist: false,
      canDeploy: false,
    }
  );
  const router = createMemoryRouter([{ path: "/review/*", element: <ReviewFlowHarness /> }], {
    initialEntries: [entry],
  });

  render(
    <QueryClientProvider client={queryClient}>
      <IntlProvider locale="en" messages={{}} onError={() => {}}>
        <AuthStateContext.Provider value={auth}>
          <AuthContext.Provider value={auth}>
            <RouterProvider router={router} />
          </AuthContext.Provider>
        </AuthStateContext.Provider>
      </IntlProvider>
    </QueryClientProvider>
  );

  return router;
}

// Every test in this file renders the same garden/operator pair, so they all
// share one persisted draft key. Any test that dirties the form arms a 600ms
// debounced write to it, which can land during a later test and make a
// "pristine" form look dirty. Clear it on both sides of each test.
const DRAFT_KEY = `assessment_draft_${SELECTED_GARDEN.id}_${OPERATOR}_${DEFAULT_CHAIN_ID}`;

describe("CreateAssessment dialog", () => {
  it("shows confirmation checking for an accepted assessment and cannot retry it", async () => {
    const controller = controllerAt({
      isSubmitting: true,
      isPending: true,
      isCheckingConfirmation: false,
      checkConfirmation: vi.fn(),
    });
    createAssessmentControllerOverride.current = () => controller;
    renderCreateAssessment();
    expect(await screen.findByText("Transaction submitted")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Try Again|Create Another|Submit Assessment/ })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
    expect(controller.checkConfirmation).toHaveBeenCalledOnce();
    expect(controller.handleSubmit).not.toHaveBeenCalled();
  });
  beforeEach(async () => {
    accountState.address = OPERATOR;
    await idbDel(DRAFT_KEY);
    useCreateAssessmentStore.getState().reset();
    useAdminStore.setState({
      selectedChainId: DEFAULT_CHAIN_ID,
      selectedGarden: null,
      lastGardenIdsByScope: {},
    });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === "(min-width: 600px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it("offers the assessment form to an authorized passkey account without a Wagmi wallet", async () => {
    accountState.address = undefined;
    renderCreateAssessment({
      authMode: "passkey",
      smartAccountAddress: OPERATOR,
      walletAddress: null,
      eoaAddress: undefined,
    });
    expect(await screen.findByRole("heading", { name: "Domain & Context" })).toBeInTheDocument();
    expect(screen.getAllByRole("textbox").length).toBeGreaterThan(0);
    expect(screen.queryByText(/requires signing in with a wallet account/)).not.toBeInTheDocument();
  });

  afterEach(async () => {
    vi.useRealTimers();
    createAssessmentControllerOverride.current = null;
    useCreateAssessmentStore.getState().reset();
    useAdminStore.setState({ selectedGarden: null, lastGardenIdsByScope: {} });
    cleanup();
    // After cleanup, so a debounce that fires during unmount cannot re-persist.
    await idbDel(DRAFT_KEY);
  });

  it("opens the assessment form from the route garden id without a Zustand selected garden", async () => {
    await act(async () => {
      renderCreateAssessment();
      await Promise.resolve();
    });

    expect(await screen.findByRole("heading", { name: "Domain & Context" })).toBeInTheDocument();
    expect(screen.getByText("Role-Proven Garden")).toBeInTheDocument();
    expect(screen.queryByText("app.garden.admin.notFound")).not.toBeInTheDocument();
  });

  // Automated typing queues keys back to back, so React never goes idle between two of them. An
  // effect that set state on every keystroke then reached React's limit of 50 nested updates,
  // and the key that crossed it was dropped: six letters of this 349-character text (PRD-1775).
  it.each([
    "Title",
    "Location",
    "Description",
  ])("keeps every character of a long %s typed faster than React goes idle", async (name) => {
    renderCreateAssessment();
    const field = (await screen.findByRole("textbox", { name })) as
      | HTMLInputElement
      | HTMLTextAreaElement;
    const text = "Ten people met at the Peace plot to carry one bucket of water per bed. "
      .repeat(5)
      .slice(0, 349);
    const prototype = Object.getPrototypeOf(field) as typeof field;
    const setValue = Object.getOwnPropertyDescriptor(prototype, "value")?.set;

    // `act` would settle every update between two keys, which is what a burst does not do.
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    try {
      for (const character of text) {
        setValue?.call(field, field.value + character);
        field.dispatchEvent(new InputEvent("input", { bubbles: true, data: character }));
      }
    } finally {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    }

    expect(field).toHaveValue(text);
    const key = name.toLowerCase() as "title" | "location" | "description";
    expect(useCreateAssessmentStore.getState().form[key]).toBe(text);
  });

  it("checks the answers as they stand on every Next, also after Back", async () => {
    const { setField } = useCreateAssessmentStore.getState();
    setField("domain", Domain.SOLAR);
    setField("title", ANSWERS.title);
    setField("location", ANSWERS.location);
    renderCreateAssessment();
    const description = await screen.findByRole("textbox", { name: "Description" });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Description is required")).toBeVisible();
    expect(useCreateAssessmentStore.getState().currentStep).toBe(0);

    fireEvent.change(description, { target: { value: ANSWERS.description } });
    expect(screen.queryByText("Description is required")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Challenge & Goals" })).toBeInTheDocument();

    // Back keeps the answers and shows no error; one cleared since the last pass is refused again.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    const reopened = await screen.findByRole("textbox", { name: "Description" });
    expect(reopened).toHaveValue(ANSWERS.description);
    expect(screen.queryByText("Description is required")).not.toBeInTheDocument();
    fireEvent.change(reopened, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Description is required")).toBeVisible();
    expect(useCreateAssessmentStore.getState().currentStep).toBe(0);
  });

  it("keeps the reporting-period calendars interactive above the assessment dialog", async () => {
    // An empty DatePicker opens on the runtime's current month, so the fixed
    // July 2026 days below only exist with the clock pinned. Only Date is faked
    // — real timers keep findBy*/waitFor and the debounced draft save working.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-27T12:00:00Z"));

    useCreateAssessmentStore.setState({ currentStep: 2 });

    await act(async () => {
      renderCreateAssessment();
      await Promise.resolve();
    });

    // DatePicker includes the visible label and help text in the trigger's
    // accessible name, so select it by the field label rather than placeholder.
    const startTrigger = await screen.findByRole("button", { name: /Reporting period start/ });
    fireEvent.click(startTrigger);

    const startDay = await screen.findByRole("button", { name: /Monday, July 27th, 2026/i });
    expect(
      startDay.closest<HTMLElement>('[data-component="DatePickerPopover"]')?.style.zIndex
    ).toBe("calc(var(--z-modal) + 1)");
    fireEvent.click(startDay);

    expect(useCreateAssessmentStore.getState().form.reportingPeriodStart).toBe("2026-07-27");
    expect(startTrigger).toHaveTextContent("Jul 27, 2026");
    expect(startTrigger).toHaveAttribute("aria-expanded", "false");

    const endTrigger = screen.getByRole("button", { name: /Reporting period end/ });
    fireEvent.click(endTrigger);

    const endDay = await screen.findByRole("button", { name: /Tuesday, July 28th, 2026/i });
    fireEvent.click(endDay);

    expect(useCreateAssessmentStore.getState().form.reportingPeriodEnd).toBe("2026-07-28");
    expect(endTrigger).toHaveTextContent("Jul 28, 2026");
    expect(endTrigger).toHaveAttribute("aria-expanded", "false");
  });

  it("clears the persisted draft and in-memory form when the steward confirms Discard", async () => {
    await act(async () => {
      renderCreateAssessment();
      await Promise.resolve();
    });

    const titleInput = await screen.findByLabelText(/^Title/);
    fireEvent.change(titleInput, { target: { value: "Should not survive discard" } });

    // Let the 600ms debounced auto-save actually persist the draft to IndexedDB
    // before discarding it — otherwise this test can't tell "never saved" apart
    // from "saved, then correctly cleared".
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });

    expect(await idbGet(DRAFT_KEY)).toMatchObject({ title: "Should not survive discard" });

    const dialog = screen.getByRole("dialog", { name: "Create Assessment" });
    fireEvent.keyDown(dialog, { key: "Escape" });

    const discardButton = await screen.findByRole("button", { name: "Discard" });
    await act(async () => {
      fireEvent.click(discardButton);
      await Promise.resolve();
    });

    expect(await idbGet(DRAFT_KEY)).toBeUndefined();
    expect(useCreateAssessmentStore.getState().form.title).toBe("");
  });

  it("blocks route context changes while the assessment draft is dirty", async () => {
    let router: ReturnType<typeof renderCreateAssessment> | undefined;
    await act(async () => {
      router = renderCreateAssessment();
      await Promise.resolve();
    });

    const titleInput = await screen.findByLabelText(/^Title/);
    fireEvent.change(titleInput, { target: { value: "Route-backed draft" } });

    await act(async () => {
      void router?.navigate(
        "/review/assess?gardenId=0x2222222222222222222222222222222222222222&item=create-assessment"
      );
      await Promise.resolve();
    });

    expect(await screen.findByRole("button", { name: "Discard" })).toBeInTheDocument();
    await waitFor(() => {
      expect(router?.state.location.search).toBe(FLOW_SEARCH);
    });
  });

  it("allows a persisted pending assessment to close while retaining confirmation controls", async () => {
    const handleClose = vi.fn();
    createAssessmentControllerOverride.current = () =>
      controllerAt({ isPending: true, isSubmitting: false, isDirty: false, handleClose });
    await act(async () => {
      renderCreateAssessment();
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Check confirmation" })).toBeEnabled();
    fireEvent.click(screen.getByLabelText(/close/i));
    expect(handleClose).toHaveBeenCalledOnce();
  });

  it("does not fire the close path while assessment submission is pending", async () => {
    const handleClose = vi.fn();
    createAssessmentControllerOverride.current = () =>
      controllerAt({ garden: undefined, isSubmitting: true, handleClose });

    await act(async () => {
      renderCreateAssessment();
      await Promise.resolve();
    });

    const dialog = await screen.findByRole("dialog", { name: "Create Assessment" });
    expect(screen.getByLabelText(/close/i)).toBeDisabled();

    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(handleClose).not.toHaveBeenCalled();
  });

  it("blocks route navigation while assessment submission is pending", async () => {
    createAssessmentControllerOverride.current = () =>
      controllerAt({ garden: undefined, isSubmitting: true });
    let router: ReturnType<typeof renderCreateAssessment> | undefined;

    await act(async () => {
      router = renderCreateAssessment();
      await Promise.resolve();
    });

    await act(async () => {
      void router?.navigate("/review/work");
      await Promise.resolve();
    });

    expect(router?.state.location.search).toBe(FLOW_SEARCH);
  });

  it("closes straight back to Review when the form is pristine (no discard prompt)", async () => {
    let router: ReturnType<typeof renderCreateAssessment> | undefined;
    await act(async () => {
      router = renderCreateAssessment();
      await Promise.resolve();
    });

    const dialog = await screen.findByRole("dialog", { name: "Create Assessment" });
    await act(async () => {
      fireEvent.keyDown(dialog, { key: "Escape" });
      await Promise.resolve();
    });

    // Pristine form: Escape must not raise the discard confirm — it exits
    // directly to the stage the flow opened over (DL-140).
    await waitFor(() => {
      expect(router?.state.location.search).not.toContain("item=");
      expect(screen.queryByRole("dialog", { name: "Create Assessment" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
  });

  it("opens over the stage it was pressed from and returns there on close (DL-140)", async () => {
    const user = userEvent.setup();
    const stageUrl = `/review/work?gardenId=${SELECTED_GARDEN.id}`;
    let router: ReturnType<typeof renderCreateAssessment> | undefined;
    await act(async () => {
      router = renderCreateAssessment({}, stageUrl);
      await Promise.resolve();
    });
    const url = () => `${router?.state.location.pathname}${router?.state.location.search}`;
    const opener = await screen.findByRole("button", { name: /create assessment/i });

    await user.click(opener);
    await screen.findByRole("dialog", { name: "Create Assessment" });
    expect(url()).toBe(`${stageUrl}&item=create-assessment`);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(url()).toBe(stageUrl));
    await waitFor(() => expect(opener).toHaveFocus());

    // The handled item is gone, so the next press opens it again.
    await user.click(opener);
    expect(await screen.findByRole("dialog", { name: "Create Assessment" })).toBeInTheDocument();
  });

  it("shows the Review, with the answers, before anything is sent", async () => {
    useCreateAssessmentStore.setState({ form: ANSWERS, currentStep: 2 });
    await act(async () => {
      renderCreateAssessment();
      await Promise.resolve();
    });

    fireEvent.click(await screen.findByRole("button", { name: "Next" }));

    expect(await screen.findByRole("heading", { name: "Review" })).toBeInTheDocument();
    const review = within(screen.getByTestId("assessment-review"));
    expect(review.getByText("Rooftop array baseline")).toBeInTheDocument();
    expect(review.getByText("Solar")).toBeInTheDocument();
    expect(review.getByText("The hub runs on its own power")).toBeInTheDocument();
    // The period reads as the attestation will carry it, whatever zone the steward is in.
    expect(review.getByText(/Jul 1.*Sep 30, 2026/)).toBeInTheDocument();
    // Nothing has been sent: the row says what the primary will do, and the primary waits.
    expect(review.getByText("Records this assessment on-chain")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit Assessment" })).toBeEnabled();
  });

  it("ends a sent assessment on the Review with Done, and closes without asking", async () => {
    const controller = controllerAt({ isSent: true });
    createAssessmentControllerOverride.current = () => controller;
    await act(async () => {
      renderCreateAssessment();
      await Promise.resolve();
    });

    // The Review stays up, says the send landed, and keeps what went out on screen.
    const review = within(await screen.findByTestId("assessment-review"));
    expect(review.getByText("Assessment submitted")).toBeInTheDocument();
    expect(review.getByText("Rooftop array baseline")).toBeInTheDocument();
    for (const edit of review.getAllByRole("button", { name: /^Edit / })) {
      expect(edit).toBeDisabled();
    }
    expect(screen.queryByRole("button", { name: "Submit Assessment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create Another" }));
    expect(controller.handleCreateAnother).toHaveBeenCalledTimes(1);

    // Done and the dialog's own close both leave at once: nothing is left to discard.
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Create Assessment" }), {
      key: "Escape",
    });
    expect(controller.handleClose).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
  });

  it("keeps a failed send on the Review, names the cause, and offers Try Again", async () => {
    const controller = controllerAt({
      hasError: true,
      isDirty: true,
      errorTitle: "Transaction cancelled",
      errorMessage: "Transaction was cancelled. Please try again when ready.",
      txErrorView: { ...controllerAt().txErrorView, kind: "cancelled", severity: "warning" },
    });
    createAssessmentControllerOverride.current = () => controller;
    await act(async () => {
      renderCreateAssessment();
      await Promise.resolve();
    });

    const review = within(await screen.findByTestId("assessment-review"));
    expect(review.getByText("Transaction cancelled")).toBeInTheDocument();
    expect(
      review.getByText("Transaction was cancelled. Please try again when ready.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Done" })).not.toBeInTheDocument();

    // The answers are still the steward's: a section reopens, and the same act sends again.
    fireEvent.click(review.getByRole("button", { name: "Edit Domain & Context" }));
    expect(controller.goToStep).toHaveBeenCalledWith(0);
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(controller.handleSubmit).toHaveBeenCalledTimes(1);
  });
});
