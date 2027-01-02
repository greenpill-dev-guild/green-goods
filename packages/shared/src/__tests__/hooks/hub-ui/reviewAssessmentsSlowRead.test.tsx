/**
 * What Review's Assessments tab is told on a slow or failing network (PRD-1774). Its controller,
 * the garden and assessment reads, the GraphQL client's timeout and the app's own query client are
 * all real; only the network's answers and the reads other tabs own are stand-ins. What the tab
 * draws from these answers is the Hub's `ReviewRecordLists.test.tsx`.
 *
 * @vitest-environment happy-dom
 */

import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHAIN_ID } from "../../../config/default-chain";
import { assessmentsKeys, gardensKeys } from "../../../config/query-keys/garden";
import { queryClient } from "../../../config/react-query";
import { useReviewWorkbenchController } from "../../../hooks/hub-ui/review/useReviewWorkbenchController";
import { GRAPHQL_TIMEOUT_MS } from "../../../modules/data/graphql-client";

const GARDEN = "0x1111111111111111111111111111111111111111";
const OTHER_GARDEN = "0x2222222222222222222222222222222222222222";
/** Slow but answered: between the 8.9 s and 10.4 s measured on 15 December 2026, under the timeout. */
const SLOW_MS = 10_000;

const mocks = vi.hoisted(() => ({ selectedGardenId: "", getGardens: vi.fn() }));

vi.mock("../../../modules/data/greengoods", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGardens: mocks.getGardens,
  getActions: async () => [],
}));
vi.mock("../../../hooks/garden/useAdminGardenWorkspaceSelection", () => ({
  useAdminGardenWorkspaceSelection: () => ({
    selectedGarden: { id: mocks.selectedGardenId, name: "Garden" },
    gardenOptions: [],
    handleSelectGarden: () => {},
  }),
}));
// The garden the steward has open stays known through a role read, as it does in the Hub.
vi.mock("../../../hooks/garden/useEligibleAdminGardens", () => ({
  useEligibleAdminGardens: () => ({
    eligibleGardens: [{ id: mocks.selectedGardenId, name: "Garden", domainMask: 0 }],
    hasStaleBaseList: false,
    isError: false,
  }),
}));
// An evaluator: the record tabs, without the Work tab.
vi.mock("../../../hooks/garden/useGardenPermissions", () => ({
  useGardenPermissions: () => ({
    canManageGarden: () => false,
    canReviewGarden: () => true,
    canAddMembers: () => false,
    canManageStewards: () => false,
    isOwnerOfGarden: () => false,
  }),
}));
vi.mock("../../../hooks/garden/useGardenOperations", () => ({
  useGardenOperations: () => ({ isLoading: false }),
}));
vi.mock("../../../hooks/vault/useGardenVaults", () => ({
  useGardenVaults: () => ({ vaults: [], isLoading: false }),
}));
vi.mock("../../../hooks/cookie-jar/useGardenCookieJars", () => ({
  useGardenCookieJars: () => ({ jars: [], hasNoJar: false }),
}));
vi.mock("../../../hooks/conviction/useConvictionStrategies", () => ({
  useConvictionStrategies: () => ({ strategies: [] }),
}));
vi.mock("../../../hooks/conviction/useGardenCommunity", () => ({
  useGardenCommunity: () => ({ community: undefined, isLoading: false, isError: false }),
}));
vi.mock("../../../hooks/conviction/useGardenPools", () => ({
  useGardenPools: () => ({ pools: [], poolsRead: true, poolsUnread: false }),
}));
vi.mock("../../../hooks/conviction/useCreateGardenPools", () => ({
  useCreateGardenPools: () => ({ mutate: () => {}, isPending: false }),
}));
vi.mock("../../../hooks/yield/useYieldAllocations", () => ({
  useYieldAllocations: () => ({ allocations: [], isLoading: false, data: [], isError: false }),
}));
vi.mock("../../../hooks/work/useWorks", () => ({
  useWorks: () => ({ works: [], isLoading: false, isFetching: false, error: null }),
}));
vi.mock("../../../hooks/work/useGardenReviewQueue", () => ({
  useGardenReviewQueue: () => undefined,
}));
vi.mock("../../../hooks/work/useGardenWorkRange", () => ({
  useGardenWorkRange: () => ({ works: [], complete: true, hasRead: false, isLoading: false }),
}));
vi.mock("../../../hooks/work/useReviewBatch", () => ({ useReviewBatch: () => ({}) }));
vi.mock("../../../hooks/hypercerts/useHypercerts", () => ({
  useHypercerts: () => ({ hypercerts: [], isLoading: false, isFetching: false, error: null }),
}));
vi.mock("../../../hooks/hub-ui/review/useReviewConfirmStage", () => ({
  useReviewConfirmStage: () => ({
    chainId: 11155111,
    viewer: undefined,
    toConfirm: { isSteward: false, count: 0 },
    handleOpenCommitment: () => {},
    handleCloseCommitment: () => {},
  }),
}));
/** The Assessments tab's answers from the controller, as the Hub hands them to its list. */
function AssessmentsTab() {
  const review = useReviewWorkbenchController();
  return (
    <>
      <output data-testid="loading">{String(review.fetchingAssessments)}</output>
      <output data-testid="error">{String(review.hasDataError)}</output>
      <output data-testid="stale">{String(review.assessmentsRefreshFailed)}</output>
      <output data-testid="refreshing">{String(review.assessmentsFetching)}</output>
      <ul>
        {review.assessmentList.map((assessment) => (
          <li key={assessment.id}>{assessment.title}</li>
        ))}
      </ul>
      <button type="button" onClick={review.handleRefresh}>
        Try Again
      </button>
    </>
  );
}

/** A garden as the indexer's list holds it. */
const listedGarden = (id: string) => ({
  id,
  chainId: DEFAULT_CHAIN_ID,
  tokenAddress: id,
  tokenID: 1n,
  name: "Garden",
  gardeners: [],
  stewards: [],
  evaluators: [],
  owners: [],
  funders: [],
  communities: [],
  domainMask: 0,
});

type Answer = { afterMs: number; titles: string[] } | "never";

/** What the assessment service answers, one entry per request, in order. */
let answers: Answer[] = [];
let requests: { recipient: string; signal?: AbortSignal | null }[] = [];

function assessmentRow(title: string, recipient: string) {
  return {
    id: `0x${title.replace(/\W/g, "").toLowerCase()}`,
    attester: OTHER_GARDEN,
    recipient,
    timeCreated: 1_760_000_000,
    decodedDataJson: JSON.stringify([{ name: "title", value: { value: title } }]),
  };
}

function answerFetch(_url: unknown, init?: RequestInit): Promise<Response> {
  const body = typeof init?.body === "string" ? init.body : "";
  // The connectivity check that follows a failed read: the device itself is online.
  if (!body.includes("attestations")) return Promise.resolve(new Response(null, { status: 204 }));
  const recipient = JSON.parse(body).variables.where.recipient.equals as string;
  requests.push({ recipient, signal: init?.signal });
  const answer = answers.shift();
  if (!answer) throw new Error("An assessment read the test did not expect");
  if (answer === "never") return new Promise(() => {});
  const attestations = answer.titles.map((title) => assessmentRow(title, recipient));
  return new Promise((resolve) => {
    setTimeout(
      () =>
        resolve(
          new Response(JSON.stringify({ data: { attestations } }), {
            headers: { "Content-Type": "application/json" },
          })
        ),
      answer.afterMs
    );
  });
}

const assessUrl = (gardenId: string) => `/review/assess?gardenId=${gardenId}`;

function openTab() {
  const router = createMemoryRouter([{ path: "/review/:stage", element: <AssessmentsTab /> }], {
    initialEntries: [assessUrl(mocks.selectedGardenId)],
  });
  render(
    <IntlProvider locale="en" messages={{}} onError={() => {}}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </IntlProvider>
  );
  return router;
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const row = (title: string) => screen.queryByText(title);
const told = (testId: string) => screen.getByTestId(testId).textContent === "true";
const tryAgain = () => fireEvent.click(screen.getByRole("button", { name: "Try Again" }));

/** Opens the tab on a read that answers at once. */
async function openWithHeldRecords(titles: string[]) {
  answers = [{ afterMs: 0, titles }];
  const router = openTab();
  await wait(50);
  requests = [];
  return router;
}

const reread = (queryKey: readonly unknown[]) =>
  act(async () => void queryClient.refetchQueries({ queryKey }));

describe("Review's Assessments tab on a slow network", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.selectedGardenId = GARDEN;
    mocks.getGardens.mockReset().mockResolvedValue([GARDEN, OTHER_GARDEN].map(listedGarden));
    answers = [];
    requests = [];
    vi.mocked(fetch).mockImplementation(answerFetch as typeof fetch);
  });

  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
  });

  it("waits out a first read that takes 10 s, then lists it, with no error on the way", async () => {
    answers = [{ afterMs: SLOW_MS, titles: ["Ridge baseline"] }];
    openTab();

    await wait(SLOW_MS - 100);
    expect(told("loading")).toBe(true);
    expect(told("error")).toBe(false);

    await wait(200);
    expect(row("Ridge baseline")).toBeInTheDocument();
    expect(told("loading")).toBe(false);
    expect(told("stale")).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it("keeps loading through one timeout and lists what a 10 s retry answers", async () => {
    answers = ["never", { afterMs: SLOW_MS, titles: ["Ridge baseline"] }];
    openTab();

    // Timed out, and waiting a second before the one retry.
    await wait(GRAPHQL_TIMEOUT_MS + 500);
    expect(told("loading")).toBe(true);
    expect(told("error")).toBe(false);
    expect(requests[0].signal?.aborted).toBe(true);

    await wait(500 + SLOW_MS + 100);
    expect(row("Ridge baseline")).toBeInTheDocument();
    expect(told("error")).toBe(false);
    expect(told("stale")).toBe(false);
    expect(requests).toHaveLength(2);
  });

  it("says the read failed only after the bounded retry, and reads again from there", async () => {
    answers = ["never", "never"];
    openTab();

    // Two 12 s timeouts and the 1 s between them.
    await wait(24_900);
    expect(told("loading")).toBe(true);
    expect(told("error")).toBe(false);
    await wait(200);
    expect(told("error")).toBe(true);
    expect(requests).toHaveLength(2);

    answers = [{ afterMs: SLOW_MS, titles: ["Ridge baseline"] }];
    tryAgain();
    await wait(SLOW_MS + 100);
    expect(row("Ridge baseline")).toBeInTheDocument();
    expect(told("error")).toBe(false);
  });

  it("keeps the last records through a failed refresh, says so, and clears it on success", async () => {
    await openWithHeldRecords(["Ridge baseline"]);
    expect(told("stale")).toBe(false);

    answers = ["never", "never"];
    await reread(assessmentsKeys.all);
    // Retrying: still listed, and nothing has failed for good yet.
    await wait(GRAPHQL_TIMEOUT_MS + 2_000);
    expect(row("Ridge baseline")).toBeInTheDocument();
    expect(told("loading")).toBe(false);
    expect(told("stale")).toBe(false);

    await wait(GRAPHQL_TIMEOUT_MS);
    expect(row("Ridge baseline")).toBeInTheDocument();
    expect(told("error")).toBe(false);
    expect(told("stale")).toBe(true);
    expect(requests).toHaveLength(2);

    // The notice and the records stay while the retry runs; a fresh read clears the notice.
    answers = [{ afterMs: SLOW_MS, titles: ["Ridge baseline", "Creek baseline"] }];
    tryAgain();
    await wait(SLOW_MS - 100);
    expect(row("Ridge baseline")).toBeInTheDocument();
    expect(told("stale")).toBe(true);
    expect(told("refreshing")).toBe(true);
    await wait(200);
    expect(row("Creek baseline")).toBeInTheDocument();
    expect(told("stale")).toBe(false);
  });

  it("keeps the assessments it has read when the garden list's refresh fails", async () => {
    await openWithHeldRecords(["Ridge baseline"]);

    mocks.getGardens.mockRejectedValue(new Error("indexer unavailable"));
    await reread(gardensKeys.byChain(DEFAULT_CHAIN_ID));
    // Three attempts, 1 s and 2 s apart.
    await wait(3_100);

    expect(row("Ridge baseline")).toBeInTheDocument();
    expect(told("error")).toBe(false);
    // The assessments' own read is current, so nothing says it is not.
    expect(told("stale")).toBe(false);
  });

  it("waits for a slow first read after the garden list's refresh failed, with no early error", async () => {
    const router = await openWithHeldRecords(["Ridge baseline"]);
    mocks.getGardens.mockRejectedValue(new Error("indexer unavailable"));
    await reread(gardensKeys.byChain(DEFAULT_CHAIN_ID));
    await wait(3_100);

    answers = [{ afterMs: SLOW_MS, titles: ["Creek baseline"] }];
    mocks.selectedGardenId = OTHER_GARDEN;
    await act(() => router.navigate(assessUrl(OTHER_GARDEN)));
    await wait(SLOW_MS - 100);
    expect(told("loading")).toBe(true);
    expect(told("error")).toBe(false);

    await wait(200);
    expect(row("Creek baseline")).toBeInTheDocument();
  });

  it("never lists one garden's records while another's first read is slow, and stops the old read", async () => {
    const router = await openWithHeldRecords(["Ridge baseline"]);
    answers = ["never", { afterMs: SLOW_MS, titles: ["Creek baseline"] }];
    await reread(assessmentsKeys.all);

    mocks.selectedGardenId = OTHER_GARDEN;
    await act(() => router.navigate(assessUrl(OTHER_GARDEN)));
    await wait(SLOW_MS - 100);

    expect(requests[0].signal?.aborted).toBe(true);
    expect(row("Ridge baseline")).toBeNull();
    expect(told("loading")).toBe(true);
    await wait(200);
    expect(row("Creek baseline")).toBeInTheDocument();
    expect(requests.map(({ recipient }) => recipient)).toEqual([GARDEN, OTHER_GARDEN]);
  });
});
