/**
 * The personal list's pages, read through the real EAS module against a stand-in for the EAS
 * server, and compared with the whole history `getWorksByGardener` reads.
 * @vitest-environment happy-dom
 */
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Work } from "../../../types/domain";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const OWNER = "0x1111111111111111111111111111111111111111";
const GARDEN = "0x2222222222222222222222222222222222222222";
const OTHER_GARDEN = "0x3333333333333333333333333333333333333333";
const CHAIN = 11155111;
const SCHEMA = { WORK: { uid: "0xWork" }, WORK_APPROVAL: { uid: "0xApproval" } };

type Row = {
  id: string;
  schemaId: string;
  attester: string;
  recipient: string;
  timeCreated: number;
  revoked: boolean;
  decodedDataJson: string;
};
type Filter = Record<string, unknown>;

/** The part of the EAS server these reads use: its filters, its orders, `take` and `skip`. */
const eas = vi.hoisted(() => ({
  rows: [] as unknown[],
  reads: [] as { operation: string; records: number; bytes: number }[],
  /** Runs before each answer; throw to fail the read, or await to hold it. */
  before: async (_operation: string) => {},
}));
const seams = vi.hoisted(() => ({
  completions: [] as unknown[],
  jobs: [] as unknown[],
  excluded: [] as string[],
  beforeVisibility: async () => {},
  retire: vi.fn(async (..._args: unknown[]) => {}),
}));

function matches(row: Row, where: Filter): boolean {
  return Object.entries(where).every(([field, condition]) => {
    if (field === "OR") return (condition as Filter[]).some((branch) => matches(row, branch));
    const value = row[field as keyof Row] as string | number;
    return Object.entries(condition as Filter).every(([test, wanted]) => {
      if (test === "equals") return value === wanted;
      if (test === "in") return (wanted as unknown[]).includes(value);
      if (test === "notIn") return !(wanted as unknown[]).includes(value);
      if (test === "lt") return value < (wanted as typeof value);
      if (test === "gt") return value > (wanted as typeof value);
      if (test === "gte") return value >= (wanted as typeof value);
      throw new Error(`The stand-in has no ${test} filter`);
    });
  });
}

vi.mock("../../../modules/data/graphql", () => ({ easGraphQL: (query: string) => query }));
vi.mock("../../../modules/data/graphql-client", () => ({
  createEasClient: () => ({
    query: async (
      document: string,
      { where, take, skip = 0 }: { where: Filter; take?: number; skip?: number },
      operation: string
    ) => {
      await eas.before(operation);
      if (operation === "getGardenerWorkPage") {
        expect(document.replace(/\s/g, "")).toContain("orderBy:[{timeCreated:desc},{id:asc}]");
      }
      const newestFirst = document.includes("timeCreated: desc");
      const attestations = (eas.rows as Row[])
        .filter((row) => matches(row, where))
        .sort(
          (left, right) =>
            (newestFirst ? right.timeCreated - left.timeCreated : 0) ||
            (left.id < right.id ? -1 : 1)
        )
        .slice(skip, take === undefined ? undefined : skip + take)
        .map(({ id, attester, recipient, timeCreated, decodedDataJson }) => ({
          id,
          attester,
          recipient,
          timeCreated,
          decodedDataJson,
        }));
      const data = { attestations };
      eas.reads.push({
        operation,
        records: attestations.length,
        bytes: JSON.stringify({ data }).length,
      });
      return { data };
    },
  }),
}));
vi.mock("../../../config/blockchain", async (original) => ({
  ...(await original<typeof import("../../../config/blockchain")>()),
  getEASConfig: () => SCHEMA,
}));
vi.mock("../../../config/default-chain", () => ({ DEFAULT_CHAIN_ID: 11155111 }));
vi.mock("../../../modules/work/work-visibility", async (original) => ({
  ...(await original<typeof import("../../../modules/work/work-visibility")>()),
  hasWorkVisibilityExclusions: () => seams.excluded.length > 0,
  readWorkVisibility: async (chainId: number) => {
    await seams.beforeVisibility();
    return {
      chainId,
      excludedWorkUIDs: seams.excluded,
      excludedApprovalUIDs: [],
    };
  },
}));
vi.mock("../../../modules/job-queue/work-completions", () => ({
  retireWorkCompletionSnapshots: seams.retire,
}));
vi.mock("../../../modules/job-queue/default-instance", () => ({
  jobQueue: { getJobs: async () => seams.jobs },
}));
vi.mock("../../../modules/job-queue/event-bus", () => ({
  jobQueueEventBus: { onMultiple: () => () => {}, currentSendStages: () => new Map() },
  useJobQueueEvents: () => {},
}));
vi.mock("../../../modules/job-queue/db", () => ({
  jobQueueDB: {
    getImagesForJob: async () => [],
    observeWorkCompletions: () => ({
      subscribe: (observer: { next: (rows: unknown[]) => void }) => {
        queueMicrotask(() => observer.next(seams.completions));
        return { unsubscribe() {} };
      },
    }),
    observeJobs: () => ({ subscribe: () => ({ unsubscribe() {} }) }),
  },
}));
vi.mock("../../../hooks/auth/useUser", () => ({
  useUser: () => ({ user: { id: "0x1111111111111111111111111111111111111111" } }),
}));

import { worksKeys } from "../../../config/query-keys/work";
import { restoreDurableWorkQuery } from "../../../config/query-persistence-work";
import { useGardenApprovals } from "../../../hooks/work/useAggregatedApprovals";
import { useMyWorks, type UseMyWorksOptions } from "../../../hooks/work/useMyWorks";
import { getWorksByGardener } from "../../../modules/data/eas";

const NOW = Math.floor(Date.now() / 1000);
const DAY = 24 * 60 * 60;
const uid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

/** Ids run against time, so an id order never passes for a time order. */
function workRow(n: number, timeCreated: number, clientWorkId = `client-${n}`): Row {
  return {
    id: uid(n),
    schemaId: SCHEMA.WORK.uid,
    attester: OWNER,
    recipient: GARDEN,
    timeCreated,
    revoked: false,
    decodedDataJson: JSON.stringify([
      { name: "title", type: "string", value: { value: `Work ${n}` } },
      { name: "actionUID", type: "uint256", value: { value: { type: "BigNumber", hex: "0x01" } } },
      { name: "feedback", type: "string", value: { value: "Mulched the north bed." } },
      { name: "metadata", type: "string", value: { value: JSON.stringify({ clientWorkId }) } },
      { name: "media", type: "string[]", value: { value: [`bafybei${n}`.padEnd(59, "a")] } },
    ]),
  };
}

/** A history whose every four works share one second, so page edges fall inside a tie. */
const history = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    workRow(index + 1, NOW - DAY - Math.floor(index / 4) * 60)
  );

/** What the list showed before pages: the whole history, newest first. */
async function wholeHistory(): Promise<string[]> {
  const rows = await getWorksByGardener(OWNER, CHAIN);
  return rows
    .sort((left, right) => right.createdAt - left.createdAt || (left.id < right.id ? -1 : 1))
    .map((row) => row.id);
}

const readsOf = (operation: string) => eas.reads.filter((read) => read.operation === operation);
const pageReads = () => readsOf("getGardenerWorkPage");

let client: QueryClient;
function mount(options: UseMyWorksOptions = { includeOffline: true }) {
  const { result } = renderHookWithQueryClient(() => useMyWorks(options), { queryClient: client });
  return {
    current: () => result.current,
    ids: () => result.current.data.map((work: Work) => work.id),
    ready: () => waitFor(() => expect(result.current.lastSuccessfulRefresh).toBeTruthy()),
    older: () =>
      act(async () => {
        await result.current.loadOlder();
        // React Query tells its observers on the next task.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  onlineManager.setOnline(true);
  client = createTestQueryClient();
  eas.rows = [];
  eas.reads = [];
  eas.before = async () => {};
  seams.completions = [];
  seams.jobs = [];
  seams.excluded = [];
  seams.beforeVisibility = async () => {};
});
afterEach(() => {
  cleanup();
  client.clear();
  onlineManager.setOnline(true);
});

describe("the first page", () => {
  it.each([
    { size: 50, records: 50, older: false, wholeRequests: 1 },
    { size: 500, records: 51, older: true, wholeRequests: 6 },
  ])("reads $records records of a $size-record history in one request", async (expected) => {
    eas.rows = history(expected.size);
    const list = mount();
    await list.ready();

    expect(eas.reads.map((read) => read.operation)).toEqual(["getGardenerWorkPage"]);
    expect(pageReads()[0].records).toBe(expected.records);
    expect(list.current().hasOlder).toBe(expected.older);
    expect(list.ids()).toEqual((await wholeHistory()).slice(0, 50));
    expect(readsOf("getWorksByGardener")).toHaveLength(expected.wholeRequests);
  });

  it("fills the visible first page offline when a legacy snapshot includes a hidden row", async () => {
    eas.rows = history(52);
    const saved = await getWorksByGardener(OWNER, CHAIN);
    const legacy = restoreDurableWorkQuery({
      queryKey: ["greengoods", "works", "mine", OWNER, CHAIN, false, null, 50],
      queryHash: "legacy",
      state: { data: saved, dataUpdatedAt: Date.now() },
    } as unknown as Parameters<typeof restoreDurableWorkQuery>[0]);
    client.setQueryData(legacy.queryKey, legacy.state.data);
    seams.excluded = [uid(1)];
    client.setQueryData(worksKeys.visibility(CHAIN), {
      chainId: CHAIN,
      excludedWorkUIDs: seams.excluded,
      excludedApprovalUIDs: [],
    });
    onlineManager.setOnline(false);
    const list = mount();
    await list.ready();
    expect(list.ids()).toHaveLength(50);
    expect(list.ids()).toContain(uid(51));
    expect(list.ids()).not.toContain(uid(1));
    expect(list.ids()).not.toContain(uid(52));
    expect(pageReads()).toHaveLength(0);
  });

  it("leaves excluded work out before the page is counted", async () => {
    eas.rows = history(60);
    seams.excluded = [uid(3), uid(50)];
    const list = mount();
    await list.ready();
    await waitFor(() => expect(list.ids()).toHaveLength(50));
    expect(list.ids()).toEqual(
      (await wholeHistory()).filter((id) => !seams.excluded.includes(id)).slice(0, 50)
    );
  });
});

describe("older pages", () => {
  it("refills a badge's single work when a later visibility read excludes it", async () => {
    eas.rows = history(3);
    const list = mount({ limit: 1 });
    await waitFor(() => expect(list.ids()).toEqual([uid(1)]));
    seams.excluded = [uid(1)];
    act(() =>
      client.setQueryData(worksKeys.visibility(CHAIN), {
        chainId: CHAIN,
        excludedWorkUIDs: seams.excluded,
        excludedApprovalUIDs: [],
      })
    );
    await waitFor(() => expect(list.ids()).toEqual([uid(2)]));
    expect(pageReads()).toHaveLength(2);
  });

  it("queues an older page behind a refresh still waiting for visibility", async () => {
    eas.rows = history(110);
    const list = mount();
    await list.ready();
    let release = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    seams.beforeVisibility = () => waiting;
    const refresh = list.current().refetch();
    const older = list.current().loadOlder();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const during = pageReads().length;
    release();
    await act(async () => {
      await Promise.all([refresh, older]);
    });
    expect(during).toBe(1);
    await waitFor(() => expect(list.ids()).toHaveLength(100));
  });

  it.each([
    51, 100, 101, 170,
  ])("walk a %s-record history to the same list as the whole read, ties included", async (size) => {
    eas.rows = history(size);
    const list = mount();
    await list.ready();
    const whole = await wholeHistory();
    for (let shown = 50; list.current().hasOlder; shown += 50) {
      expect(list.ids()).toEqual(whole.slice(0, shown));
      await list.older();
    }
    expect(list.ids()).toEqual(whole);
    expect(pageReads()).toHaveLength(Math.ceil(size / 50));
  });

  it("stay whole when work lands between pages and before a refresh", async () => {
    const rows = history(130);
    eas.rows = rows;
    const list = mount();
    await list.ready();
    // One newer than everything, and one tied with the row the first page stopped at.
    eas.rows = [workRow(900, NOW), workRow(901, rows[49].timeCreated), ...rows];
    await list.older();
    // The new work is not read yet, and nothing older was pushed past the page edge.
    expect(list.ids()).toEqual(
      (await wholeHistory()).filter((id) => id !== uid(900)).slice(0, 100)
    );

    await act(async () => void (await list.current().refetch()));
    expect(list.ids()).toEqual((await wholeHistory()).slice(0, 100));
    await list.older();
    expect(list.ids()).toEqual(await wholeHistory());
  });

  it("wait for a refresh under way instead of cancelling it", async () => {
    eas.rows = history(120);
    const list = mount();
    await list.ready();
    let answer = () => {};
    eas.before = () => new Promise<void>((resolve) => (answer = resolve));
    eas.rows = [workRow(900, NOW), ...history(120)];
    const refresh = list.current().refetch();
    await waitFor(() => expect(list.current().isFetching).toBe(true));
    const older = list.current().loadOlder();
    eas.before = async () => {};
    answer();
    await act(async () => void (await Promise.all([refresh, older])));
    await waitFor(() => expect(list.ids()).toHaveLength(100));
    expect(list.ids()).toEqual((await wholeHistory()).slice(0, 100));
  });

  it("keep the rows shown and say so when a page cannot be read", async () => {
    eas.rows = history(60);
    const list = mount();
    await list.ready();
    eas.before = async () => {
      throw new Error("EAS is down");
    };
    let read: boolean | undefined;
    await act(async () => {
      read = await list.current().loadOlder();
    });
    expect(read).toBe(false);
    expect(list.ids()).toHaveLength(50);
    expect(list.current().isError).toBe(false);
    eas.before = async () => {};
    await list.older();
    expect(list.ids()).toEqual(await wholeHistory());
  });

  it("move past a page whose last row is malformed", async () => {
    const rows = history(60);
    rows[49].recipient = "not an address";
    eas.rows = rows;
    const list = mount();
    await list.ready();
    await list.older();
    expect(list.ids()).toEqual(rows.filter((_, index) => index !== 49).map((row) => row.id));
  });

  it("read a time range on the server, as filtering the whole history gave", async () => {
    eas.rows = [
      ...history(60),
      ...Array.from({ length: 200 }, (_, index) => workRow(500 + index, NOW - 30 * DAY - index)),
    ];
    const list = mount({ timeFilter: "week" });
    await list.ready();
    await list.older();
    expect(list.ids()).toEqual((await wholeHistory()).slice(0, 60));
    expect(list.current().hasOlder).toBe(false);
    expect(pageReads().map((read) => read.records)).toEqual([51, 10]);
  });
});

describe("work this phone holds", () => {
  const job = (id: string, clientWorkId: string, createdAt: number) => ({
    id,
    userAddress: OWNER,
    chainId: CHAIN,
    kind: "work",
    createdAt: createdAt * 1000,
    synced: false,
    attempts: 0,
    payload: { gardenAddress: GARDEN, actionUID: 1, title: id, feedback: "", clientWorkId },
  });

  it("lists every queued submission, each giving way only to its own sent copy", async () => {
    eas.rows = history(60);
    seams.jobs = [
      job("queued-old", "never-sent", NOW - 90 * DAY),
      // Sent already, and indexed on the second page.
      job("queued-landed", "client-60", NOW - 90 * DAY),
    ];
    const list = mount();
    await list.ready();
    await waitFor(() => expect(list.ids()).toHaveLength(52));
    expect(list.ids()).toEqual(expect.arrayContaining(["queued-old", "queued-landed"]));

    await list.older();
    expect(list.ids()).toHaveLength(61);
    expect(list.ids()).toEqual(expect.arrayContaining(["queued-old", uid(60)]));
    expect(list.ids()).not.toContain("queued-landed");
  });

  const confirmed = (row: Row) => ({
    userAddress: OWNER,
    chainId: CHAIN,
    work: {
      id: row.id,
      title: "Confirmed",
      actionUID: 1,
      gardenerAddress: OWNER,
      gardenAddress: GARDEN,
      feedback: "",
      metadata: "{}",
      media: [],
      createdAt: row.timeCreated,
      status: "pending",
    },
  });

  it("retires a confirmed work's snapshot by id when it is older than the pages read", async () => {
    eas.rows = history(200);
    const landed = (eas.rows as Row[])[180];
    seams.completions = [confirmed(landed)];
    const list = mount();
    await list.ready();
    await waitFor(() =>
      expect(seams.retire).toHaveBeenCalledWith(expect.anything(), OWNER, CHAIN, [landed.id])
    );
    expect(readsOf("getWorksByUIDs").map((read) => read.records)).toEqual([1]);
    expect(readsOf("getWorksByGardener")).toEqual([]);
    // It waits for its page rather than following the fiftieth row.
    expect(list.ids()).not.toContain(landed.id);
  });

  it("shows a confirmed work the index does not hold yet, above a full page", async () => {
    eas.rows = history(60);
    const sent = workRow(950, NOW);
    seams.completions = [confirmed(sent)];
    const list = mount();
    await list.ready();
    await waitFor(() => expect(list.ids()[0]).toBe(sent.id));
    expect(list.ids().slice(1)).toEqual((await wholeHistory()).slice(0, 50));
    expect(readsOf("getWorksByUIDs")).toEqual([]);
  });

  it("holds an older row known from a garden's list until its page is read", async () => {
    eas.rows = history(120);
    const known = confirmed((eas.rows as Row[])[110]).work;
    client.setQueryData(worksKeys.online(GARDEN, CHAIN), [{ ...known, approval: null }]);
    const list = mount();
    await waitFor(() => expect(pageReads()).toHaveLength(1));
    await waitFor(() => expect(list.ids()).toHaveLength(50));
    expect(list.ids()).not.toContain(known.id);
    await list.older();
    await list.older();
    expect(list.ids()).toEqual(await wholeHistory());
  });
});

it("keeps the approvals already read while an older page's new garden is read", async () => {
  let gardens = [GARDEN];
  const { result, rerender } = renderHookWithQueryClient(() => useGardenApprovals(OWNER, gardens), {
    queryClient: client,
  });
  await waitFor(() => expect(result.current.isRead(GARDEN)).toBe(true));

  const answers: (() => void)[] = [];
  eas.before = () => new Promise<void>((resolve) => void answers.push(resolve));
  gardens = [GARDEN, OTHER_GARDEN];
  rerender();
  await waitFor(() => expect(answers).toHaveLength(2));
  expect(result.current.data).toEqual([]);
  expect(result.current.isRead(GARDEN)).toBe(true);
  expect(result.current.isRead(OTHER_GARDEN)).toBe(false);

  for (const answer of answers) answer();
  await waitFor(() => expect(result.current.isRead(OTHER_GARDEN)).toBe(true));
});
