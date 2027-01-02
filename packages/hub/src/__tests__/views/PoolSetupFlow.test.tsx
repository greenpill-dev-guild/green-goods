/**
 * @vitest-environment happy-dom
 */

import type { PoolConsoleController } from "@green-goods/shared/hooks/hub-ui/pool/controller.types";
import {
  cycleFixture,
  poolFixture,
} from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { poolConsoleControllerFixture } from "@green-goods/shared/__tests__/test-utils/controller-fixtures";
import type { PoolSetupSequenceState } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentPoolSetupSequence";
import { PoolDocumentPinError } from "@green-goods/shared/modules/commitment-pooling/pool-charter";
import { selectPoolConsoleModel } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { PoolSetupStep } from "@green-goods/shared/modules/commitment-pooling/pool-setup";
import type {
  CommitmentCycleRecord,
  CommitmentPoolRecord,
} from "@green-goods/shared/modules/commitment-pooling/types-core";

import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultCycleDates,
  STEPS_BY_INTENT,
  type StepId,
} from "@/views/Garden/Pool/SetupFlow/setupFlowModel";
import {
  act,
  fireEvent,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
  within,
} from "../test-utils";

const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

type PoolingModule = typeof import("@green-goods/shared/commitment-pooling");
type SetupSequence = ReturnType<PoolingModule["useCommitmentPoolSetupSequence"]>;

const mocks = vi.hoisted(() => ({
  run: vi.fn<SetupSequence["run"]>(),
  batching: "unavailable" as SetupSequence["batching"],
  retry: vi.fn<SetupSequence["retry"]>(),
  reset: vi.fn<SetupSequence["reset"]>(),
  state: {
    status: "idle",
    steps: [],
    landed: [],
    failedStep: null,
    failure: null,
    error: null,
    cycleId: null,
  } as PoolSetupSequenceState,
  pinPoolCharter: vi.fn(),
  pinCycleMetadata: vi.fn(),
}));

vi.mock("@green-goods/shared/hooks/ui/useMediaQuery", () => ({
  useMediaQuery: () => true,
  useFocusAfterFlip: () => undefined,
}));

vi.mock(
  "@green-goods/shared/hooks/commitment-pooling/useCommitmentPoolSetupSequence",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@green-goods/shared/hooks/commitment-pooling/useCommitmentPoolSetupSequence")
      >();
    return {
      ...actual,
      useCommitmentPoolSetupSequence: () => ({
        state: mocks.state,
        run: mocks.run,
        retry: mocks.retry,
        reset: mocks.reset,
        batching: mocks.batching,
      }),
    };
  }
);

vi.mock("@green-goods/shared/modules/commitment-pooling/cycle-metadata", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@green-goods/shared/modules/commitment-pooling/cycle-metadata")
    >();
  return {
    ...actual,
    pinCycleMetadata: mocks.pinCycleMetadata,
  };
});

vi.mock("@green-goods/shared/modules/commitment-pooling/pool-charter", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@green-goods/shared/modules/commitment-pooling/pool-charter")
    >();
  return {
    ...actual,
    pinPoolCharter: mocks.pinPoolCharter,
  };
});

const { PoolSetupFlow } = await import("@/views/Garden/Pool/SetupFlow");

const BASE_POOL: CommitmentPoolRecord = poolFixture({
  id: "42161-7",
  chainId: 42161,
  poolId: 7n,
  registrationSeen: true,
  garden: GARDEN,
  gardenId: GARDEN,
  poolType: "GARDEN",
  state: "NOT_READY",
  charterCID: null,
  pauseReasonCID: null,
  pauseReasonBlockNumber: null,
  openSeasonCycleId: null,
  openSeasonCycleEntityId: null,
  openCampaignIds: [],
  openCampaignEntityIds: [],
  providerOpenCommitmentCap: 0n,
  liveCommitmentCount: 0n,
  nonTerminalCycleCount: 0n,
  commitmentsOffered: 0n,
  commitmentsRequested: 0n,
  commitmentsAccepted: 0n,
  commitmentsReadyForConfirmation: 0n,
  commitmentsFulfilled: 0n,
  commitmentsCancelled: 0n,
  commitmentsExpired: 0n,
  commitmentsDisputed: 0n,
  workLinkedCount: 0n,
  workApprovedCount: 0n,
  openCommitmentCount: 0n,
  distinctProviderCount: 0n,
  commitmentsDue: 0n,
  createdAt: 1_700_000_000,
  updatedAt: 1_700_000_100,
});

type ControllerOverrides = Omit<Partial<PoolConsoleController>, "pool" | "poolId"> & {
  pool?: CommitmentPoolRecord | null;
  poolId?: bigint;
};

function controller(overrides: ControllerOverrides = {}): PoolConsoleController {
  const pool = overrides.pool === undefined ? BASE_POOL : overrides.pool;
  const cycles = overrides.cycles ?? [];
  const commitments = overrides.commitments ?? [];
  return poolConsoleControllerFixture({
    chainId: 42161,
    garden: GARDEN,
    viewer: "0x1111111111111111111111111111111111111111",
    pool,
    poolId: pool?.poolId,
    cycles,
    commitments,
    refetch: vi.fn().mockResolvedValue([]),
    ...overrides,
    model:
      overrides.model ??
      selectPoolConsoleModel({
        pool,
        cycles,
        commitments,
        pendingClaimCount: overrides.claims?.length ?? 0,
        now: 1_756_000_000n,
      }),
  });
}

function renderFlow(
  props: {
    intent?: keyof typeof STEPS_BY_INTENT;
    console?: PoolConsoleController;
    cycle?: CommitmentCycleRecord;
    target?: { gardenName: string; isProtocol: boolean };
  } = {}
) {
  const onClose = vi.fn();
  const router = createMemoryRouter(
    [
      {
        path: "/garden/pool",
        element: (
          <PoolSetupFlow
            open
            intent={props.intent ?? "first-run"}
            cycle={props.cycle}
            console={props.console ?? controller()}
            target={props.target ?? { gardenName: "Rocinha", isProtocol: false }}
            onClose={onClose}
          />
        ),
      },
    ],
    { initialEntries: ["/garden/pool"] }
  );
  const rendered = renderWithProviders(<RouterProvider router={router} />);
  return { onClose, ...rendered };
}

/** Mounted as PoolDialogs mounts it: the flow closes by setting state, and the page can go Back. */
function renderPoolPageFlow() {
  const pool = controller();
  function PoolPage() {
    const [open, setOpen] = useState(true);
    return (
      <PoolSetupFlow
        open={open}
        intent="first-run"
        console={pool}
        target={{ gardenName: "Rocinha", isProtocol: false }}
        onClose={() => setOpen(false)}
      />
    );
  }

  const router = createMemoryRouter(
    [
      { path: "/garden/pool", element: <PoolPage /> },
      { path: "/garden/health", element: <p>Health tab</p> },
    ],
    { initialEntries: ["/garden/health", "/garden/pool"], initialIndex: 1 }
  );
  renderWithProviders(<RouterProvider router={router} />);
  return router;
}

function dialog() {
  return screen.getByRole("dialog");
}

function next() {
  fireEvent.click(within(dialog()).getByRole("button", { name: /^next$/i }));
}

async function fillHow() {
  fireEvent.change(within(dialog()).getByLabelText(/what this pool is for/i), {
    target: { value: "Neighbourly help in Rocinha" },
  });
  const capField = within(dialog()).getByLabelText(/how many promises/i);
  fireEvent.change(capField, { target: { value: "24" } });
}

function assertStep(step: StepId) {
  if (step === "how") {
    expect(within(dialog()).getByLabelText(/what this pool is for/i)).toBeInTheDocument();
  } else if (step === "cycle") {
    expect(within(dialog()).getByLabelText(/^name/i)).toBeInTheDocument();
  } else if (step === "split") {
    expect(within(dialog()).getByText(/total: 100 %/i)).toBeInTheDocument();
    // The step says the split is fixed at open, and a preset reads as its roles.
    expect(
      within(dialog()).getByText(/this split is fixed for good once the (season|campaign) opens/i)
    ).toBeVisible();
    expect(within(dialog()).getByText(/^gardeners 60 % · treasury 15 %/i)).toBeInTheDocument();
  } else {
    expect(
      within(dialog()).getByRole("button", { name: /^(open|set up and open)/i })
    ).toBeInTheDocument();
  }
}

function makePreparedCycle(type: "SEASON" | "CAMPAIGN") {
  return cycleFixture({
    id: `42161-${type.toLowerCase()}`,
    cycleId: type === "SEASON" ? 50n : 51n,
    poolId: 7n,
    cycleType: type,
    state: "SEEDED",
    startTime: 1n,
    endTime: 2n,
    metadataCID: `bafy-${type.toLowerCase()}`,
  });
}

function fillCycle() {
  fireEvent.change(within(dialog()).getByLabelText(/^name/i), {
    target: { value: "Season of First Rains" },
  });
  fireEvent.change(within(dialog()).getByLabelText(/^starts/i), {
    target: { value: "2026-09-01" },
  });
  fireEvent.change(within(dialog()).getByLabelText(/runs through/i), {
    target: { value: "2026-09-30" },
  });
}

describe("PoolSetupFlow (W11)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.batching = "unavailable";
    mocks.state = {
      status: "idle",
      steps: [],
      landed: [],
      failedStep: null,
      failure: null,
      error: null,
      cycleId: null,
    };
    mocks.pinPoolCharter.mockResolvedValue("bafy-charter");
    mocks.pinCycleMetadata.mockResolvedValue("bafy-season");
    mocks.run.mockResolvedValue({
      status: "complete",
      landed: [],
      failedStep: null,
      failure: null,
      error: null,
      cycleId: 40n,
    });
  });

  it.each(
    Object.entries(STEPS_BY_INTENT)
  )("composes the declared %s steps in order", async (intent, steps) => {
    const cycle =
      intent === "open-season"
        ? makePreparedCycle("SEASON")
        : intent === "open-campaign"
          ? makePreparedCycle("CAMPAIGN")
          : undefined;
    renderFlow({ intent: intent as keyof typeof STEPS_BY_INTENT, cycle });

    for (const [index, step] of steps.entries()) {
      assertStep(step as StepId);
      if (step === "how") await fillHow();
      if (step === "cycle") fillCycle();
      if (index < steps.length - 1) next();
    }
  });

  it.each([
    ["cycle", "The name could not be stored", mocks.pinCycleMetadata],
    ["charter", "The agreement could not be stored", mocks.pinPoolCharter],
  ] as const)("keeps the form open when the %s pin fails", async (document, message, pin) => {
    pin.mockRejectedValueOnce(new PoolDocumentPinError(document, new Error("offline")));
    renderFlow();
    await fillHow();
    next();
    fillCycle();
    next();
    next();
    fireEvent.click(within(dialog()).getByRole("button", { name: /^set up and open$/i }));

    expect(await within(dialog()).findByText(new RegExp(message, "i"))).toBeInTheDocument();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(dialog()).toBeInTheDocument();
  });

  it("closes pristine state without a discard prompt", async () => {
    renderPoolPageFlow();
    fireEvent.click(within(dialog()).getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks before Cancel, X or Escape discards a dirty flow, and keeps it on Keep Editing", async () => {
    renderPoolPageFlow();
    await fillHow();
    const closes = [
      () => fireEvent.click(within(dialog()).getByRole("button", { name: /^cancel$/i })),
      () => fireEvent.click(within(dialog()).getByRole("button", { name: /^close$/i })),
      () => fireEvent.keyDown(dialog(), { key: "Escape" }),
    ];

    for (const close of closes) {
      close();
      const discardDialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(discardDialog).getByRole("button", { name: /keep editing/i }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(within(dialog()).getByLabelText(/what this pool is for/i)).toHaveValue(
        "Neighbourly help in Rocinha"
      );
    }

    closes[1]();
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: /discard/i })
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it.each([
    [
      "the cap on first-run",
      "first-run" as const,
      () =>
        fireEvent.change(within(dialog()).getByLabelText(/how many promises/i), {
          target: { value: "30" },
        }),
    ],
    [
      "the dates on a campaign",
      "campaign" as const,
      () =>
        fireEvent.change(within(dialog()).getByLabelText(/^starts/i), {
          target: { value: "2099-01-01" },
        }),
    ],
    [
      "the split on a prepared season",
      "open-season" as const,
      () =>
        fireEvent.change(within(dialog()).getAllByLabelText(/^gardeners/i)[0], {
          target: { value: "55" },
        }),
    ],
  ])("asks before discarding a change to %s, the first step it shows", async (_, intent, edit) => {
    const cycle = intent === "open-season" ? makePreparedCycle("SEASON") : undefined;
    const { onClose } = renderFlow({ intent, cycle });

    edit();
    fireEvent.click(within(dialog()).getByRole("button", { name: /^cancel$/i }));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks before browser Back leaves a dirty flow", async () => {
    const router = renderPoolPageFlow();
    await fillHow();

    await act(() => router.navigate(-1));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/garden/pool");
  });

  it("keeps Continue disabled while the split does not total 100 %", async () => {
    renderFlow();
    await fillHow();
    next();
    fillCycle();
    next();
    expect(within(dialog()).getByText(/total: 100 %/i)).toBeInTheDocument();
    const gardeners = within(dialog()).getByLabelText(/^gardeners/i);
    fireEvent.change(gardeners, { target: { value: "64" } });
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(/exactly 100 %/i);
    expect(within(dialog()).getByRole("button", { name: /^next$/i })).toBeDisabled();
    fireEvent.change(gardeners, { target: { value: "60" } });
    expect(within(dialog()).getByRole("button", { name: /^next$/i })).toBeEnabled();
  });

  it("stops the description at 420 characters and the name at 120, counting each", async () => {
    const user = userEvent.setup();
    // A charter pinned before the limit loads in full, and holds the step until it fits.
    const older = { version: 1, purpose: "o".repeat(1500) };
    renderFlow({
      console: controller({ charter: { charter: older, isLoading: false, isUnavailable: false } }),
    });
    const purpose = within(dialog()).getByLabelText(/what this pool is for/i);
    expect(within(dialog()).getByText("1,500 / 420")).toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: /^next$/i })).toBeDisabled();

    await user.clear(purpose);
    await user.paste("x".repeat(421));
    expect(purpose).toHaveValue("x".repeat(420));
    expect(within(dialog()).getByText("420 / 420")).toBeInTheDocument();

    next();
    const name = within(dialog()).getByLabelText(/^name/i);
    await user.click(name);
    await user.paste("y".repeat(121));
    expect(name).toHaveValue("y".repeat(120));
    expect(within(dialog()).getByText("120 / 120")).toBeInTheDocument();
  });

  it.each([
    ["unavailable", "Your wallet will ask you 6 times, one after another."],
    ["available", "Your wallet will ask you twice, one after the other."],
  ] as const)("ADM-056 shows the prompt count with batching %s and opens the pool after pin retry", async (batching, prompts) => {
    mocks.batching = batching;
    // The hook reports the finished run; the flow stays open on its done screen.
    mocks.run.mockImplementation(async (steps) => {
      mocks.state = {
        ...mocks.state,
        status: "complete",
        steps: steps.map((step, index) => ({
          action: step.action,
          status: "landed",
          hash: `0x${String(index + 1).repeat(64)}` as `0x${string}`,
          batched: false,
        })),
        landed: steps.map((step) => step.action),
        cycleId: 40n,
      };
      return {
        status: "complete",
        landed: steps.map((step) => step.action),
        failedStep: null,
        failure: null,
        error: null,
        cycleId: 40n,
      };
    });
    const pool = controller();
    const { onClose } = renderFlow({ console: pool });
    await fillHow();
    next();
    fillCycle();
    next();
    next();
    expect(within(dialog()).getByText(prompts)).toBeInTheDocument();
    const submit = within(dialog()).getByRole("button", { name: /^set up and open$/i });
    for (const [document, message, pin] of [
      ["cycle", /the name could not be stored/i, mocks.pinCycleMetadata],
      ["charter", /the agreement could not be stored/i, mocks.pinPoolCharter],
    ] as const) {
      pin.mockRejectedValueOnce(new PoolDocumentPinError(document, new Error("offline")));
      fireEvent.click(submit);
      expect(await within(dialog()).findByText(message)).toBeInTheDocument();
      expect(submit).toBeEnabled();
      expect(mocks.run).not.toHaveBeenCalled();
    }
    fireEvent.click(submit);

    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(1));
    expect(mocks.pinPoolCharter).toHaveBeenCalledWith({
      purpose: "Neighbourly help in Rocinha",
      gardenAddress: GARDEN,
    });
    expect(mocks.pinCycleMetadata).toHaveBeenCalledWith({
      name: "Season of First Rains",
      gardenAddress: GARDEN,
    });
    const steps = mocks.run.mock.calls[0]?.[0] as PoolSetupStep[];
    expect(steps.map((step) => step.action)).toEqual([
      "setPoolCharter",
      "setProviderOpenCommitmentCap",
      "markPoolReady",
      "seedCycle",
      "openPool",
      "openCycle",
    ]);
    expect(steps[0]).toMatchObject({ poolId: 7n, charterCID: "bafy-charter" });
    expect(steps[1]).toMatchObject({ cap: 24n });
    expect(steps[3]).toMatchObject({
      cycle: { cycleType: "SEASON", metadataCID: "bafy-season" },
      refuseIfPoolHasLiveCycle: true,
    });
    expect(steps[5]).toMatchObject({
      cycleId: "seeded",
      allocation: {
        gardeners: 6000,
        treasury: 1500,
        operator: 1000,
        evaluator: 500,
        community: 500,
        funder: 500,
      },
      recognitionPolicy: { equalParticipationBps: 2000, verifiedContributionBps: 8000 },
    });
    await waitFor(() => expect(screen.getByTestId("pool-setup-done")).toBeInTheDocument());
    expect(within(dialog()).getByText(/rocinha is taking promises/i)).toBeInTheDocument();
    await waitFor(() => expect(pool.refetch).toHaveBeenCalled());
    // Finishing never closes the flow by itself: the steward reads what is live, then leaves.
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(dialog()).getByRole("button", { name: /^done$/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it("names the pool it writes to on every step, and sets the protocol pool apart", async () => {
    const first = renderFlow();
    // At the foot of the step rail, and under the stepper on a narrow screen (PRD-1022 D11).
    expect(within(dialog()).getAllByText("Rocinha’s pool")).toHaveLength(2);
    first.unmount();

    renderFlow({ target: { gardenName: "Green Goods Community Garden", isProtocol: true } });
    expect(
      within(dialog()).getByText("Writing to the Green Goods protocol pool")
    ).toBeInTheDocument();
    expect(within(dialog()).queryByText(/community garden’s pool/i)).not.toBeInTheDocument();
  });

  it("says before the first prompt how many times the wallet will ask, and why each write", async () => {
    renderFlow();
    await fillHow();
    next();
    fillCycle();
    next();
    next();
    expect(
      within(dialog()).getByText("Your wallet will ask you 6 times, one after another.")
    ).toBeInTheDocument();
    const writes = within(screen.getByTestId("pool-setup-writes")).getAllByRole("listitem");
    expect(writes).toHaveLength(6);
    expect(writes[0]).toHaveTextContent(/write the agreement/i);
    expect(writes[0]).toHaveTextContent(/stores what this pool is for/i);
    expect(writes[5]).toHaveTextContent(/fixes the split for good/i);
  });

  it("names what landed when a step fails, and the retry repeats only the unlanded call", async () => {
    mocks.run.mockImplementation(async (steps) => {
      mocks.state = {
        ...mocks.state,
        status: "failed",
        steps: steps.map((step) => ({
          action: step.action,
          status: step.action === "openCycle" ? "failed" : "landed",
          hash: null,
          batched: false,
        })),
        landed: [
          "setPoolCharter",
          "setProviderOpenCommitmentCap",
          "markPoolReady",
          "seedCycle",
          "openPool",
        ],
        failedStep: "openCycle",
        failure: "send-failed",
        error: new Error("reverted"),
        cycleId: 40n,
      };
      return {
        status: "failed",
        landed: mocks.state.landed,
        failedStep: "openCycle",
        failure: "send-failed",
        error: null,
        cycleId: 40n,
      };
    });
    mocks.retry.mockResolvedValue({
      status: "complete",
      landed: [],
      failedStep: null,
      failure: null,
      error: null,
      cycleId: 40n,
    });
    const { onClose } = renderFlow();
    await fillHow();
    next();
    fillCycle();
    next();
    next();
    fireEvent.click(within(dialog()).getByRole("button", { name: /^set up and open$/i }));

    // The mocked hook's state is read on the next render; a rerender follows the run's resolution.
    await waitFor(() => expect(screen.getByTestId("pool-setup-failed")).toBeInTheDocument());
    const rows = within(screen.getByTestId("pool-setup-writes")).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("data-status"))).toEqual([
      "landed",
      "landed",
      "landed",
      "landed",
      "landed",
      "failed",
    ]);
    expect(rows[0]).toHaveTextContent(/agreement written/i);
    expect(rows[5]).toHaveTextContent(/open the season with its split/i);
    expect(rows[5]).toHaveTextContent(/didn’t go through/i);
    expect(within(dialog()).getByText("Stopped with 5 of 6 changes done.")).toBeInTheDocument();
    // Only the failed opening is left, so a retry asks the wallet once more.
    expect(within(dialog()).getByText(/your wallet will ask once more\./i)).toBeInTheDocument();

    fireEvent.click(within(dialog()).getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(mocks.retry).toHaveBeenCalledTimes(1));
    expect(mocks.run).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("starts every fresh open from today, so a discarded date range never comes back", async () => {
    const pool = controller();
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen((value) => !value)}>
            toggle flow
          </button>
          <PoolSetupFlow
            open={open}
            intent="campaign"
            console={pool}
            target={{ gardenName: "Rocinha", isProtocol: false }}
            onClose={() => setOpen(false)}
          />
        </>
      );
    }
    const router = createMemoryRouter([{ path: "/garden/pool", element: <Harness /> }], {
      initialEntries: ["/garden/pool"],
    });
    renderWithProviders(<RouterProvider router={router} />);

    const startField = () => within(dialog()).getByLabelText(/^starts/i) as HTMLInputElement;
    const endField = () => within(dialog()).getByLabelText(/runs through/i) as HTMLInputElement;
    const toggle = () => screen.getByRole("button", { name: /toggle flow/i, hidden: true });
    const initialDates = defaultCycleDates();
    expect(startField().value).toBe(initialDates.start);
    expect(endField().value).toBe(initialDates.end);

    // A steward names the campaign, moves the range, then thinks better of it.
    fillCycle();
    fireEvent.change(startField(), { target: { value: "2099-01-01" } });
    fireEvent.change(endField(), { target: { value: "2099-01-30" } });
    expect(startField().value).toBe("2099-01-01");

    // Cancel asks first, since a name was typed, and Discard closes the flow. PoolDialogs keeps it
    // mounted on `open={flow !== null}`.
    fireEvent.click(within(dialog()).getByRole("button", { name: /^cancel$/i }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: /discard/i })
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(toggle());

    // Nothing unmounted, so the fresh-open reset is the only thing that clears it.
    const reopenedDates = defaultCycleDates();
    expect(startField().value).toBe(reopenedDates.start);
    expect(endField().value).toBe(reopenedDates.end);
    expect((within(dialog()).getByLabelText(/^name/i) as HTMLInputElement).value).toBe("");
  });

  it("blocks a second season and names the running one", () => {
    const running = controller({
      pool: {
        ...BASE_POOL,
        state: "OPEN",
        charterCID: "bafy-charter",
        providerOpenCommitmentCap: 24n,
        openSeasonCycleId: 12n,
        nonTerminalCycleCount: 1n,
      },
      cycles: [
        cycleFixture({
          id: "42161-12",
          cycleId: 12n,
          poolId: 7n,
          cycleType: "SEASON",
          state: "OPEN",
          startTime: 1n,
          endTime: 2n,
          metadataCID: "bafy-season",
        }),
      ],
      cycleNames: new Map([["12", { status: "resolved", name: "Season of First Rains" }]]),
    });
    renderFlow({ intent: "season", console: running });
    fillCycle();
    expect(within(dialog()).getByText(/season of first rains.*still running/i)).toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: /^next$/i })).toBeDisabled();
  });

  it("seeds and opens a campaign on an open pool with two writes", async () => {
    const open = controller({
      pool: {
        ...BASE_POOL,
        state: "OPEN",
        charterCID: "bafy-charter",
        providerOpenCommitmentCap: 24n,
      },
    });
    renderFlow({ intent: "campaign", console: open });
    fillCycle();
    next();
    next();
    fireEvent.click(within(dialog()).getByRole("button", { name: /^open campaign$/i }));
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(1));
    const steps = mocks.run.mock.calls[0]?.[0] as PoolSetupStep[];
    expect(steps.map((step) => step.action)).toEqual(["seedCycle", "openCycle"]);
    expect(steps[0]).toMatchObject({ cycle: { cycleType: "CAMPAIGN" } });
    // Left alone, recognition starts at the protocol's 20% equal and 80% verified.
    expect(steps[1]).toMatchObject({
      recognitionPolicy: { equalParticipationBps: 2000, verifiedContributionBps: 8000 },
    });
    expect(mocks.pinPoolCharter).not.toHaveBeenCalled();
  });
});
