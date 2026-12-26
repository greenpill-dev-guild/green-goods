/** @vitest-environment happy-dom */
// TEST-QUALITY: allow-small-test-file - Protect persisted pre-adoption cache migration, rehearsal isolation, the clock's scheduling and Report Visit's Add and Send through the real hook.
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitmentPoolingKeys } from "../config/query-keys/commitment-pooling";
import { useVoucherConsole } from "../hooks/admin-ui/pool/useVoucherConsole";
import {
  UNAVAILABLE_VOUCHER_CONSOLE,
  type VoucherBooking,
  type VoucherConsoleSnapshot,
  type VoucherVisitReport,
} from "../modules/commitment-pooling/voucher-console";
import { createTestQueryClient } from "./test-utils/query-client";
import { renderHookWithProviders } from "./test-utils/render-helpers";

const edge = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../modules/commitment-pooling/voucher-console-live", () => ({
  readLiveVoucherConsole: edge.read,
  prepareVoucherSafeFile: vi.fn(),
}));
const STEWARD = "0x00000000000000000000000000000000000000a1" as const;
const PROVIDER = "0x00000000000000000000000000000000000000b2" as const;
const jobs = vi.hoisted(() => ({
  enqueue: vi.fn(),
  sendQueued: vi.fn(),
  sendsProofWithItsSend: false,
  viewer: "0x00000000000000000000000000000000000000a1",
}));
const consent = vi.hoisted(() => ({ request: vi.fn() }));
const detail = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../hooks/commitment-pooling/useCommitmentJobs", () => ({ useCommitmentJobs: () => jobs }));
vi.mock("../hooks/work/useUploadPolicy", () => ({
  useUploadPolicy: () => ({ request: consent.request, prompt: null }),
}));
vi.mock("../modules/commitment-pooling/data-commitments", () => ({
  getCommitmentDetail: detail.get,
}));
// The queue the report act reads for an earlier attempt's proof and its send.
const queue = vi.hoisted(() => ({
  jobs: [] as { id: string; kind: string; payload: unknown; synced: boolean; chainId: number }[],
}));
vi.mock("../modules/job-queue/default-instance", () => ({
  jobQueue: {
    getJobs: async (_owner: string, filter: { kind?: string }) =>
      queue.jobs.filter((job) => job.kind === filter.kind),
    discardJob: async (id: string) => {
      queue.jobs = queue.jobs.filter((job) => job.id !== id);
      return true;
    },
  },
}));
/** The send Add and Send queued for the promise, waiting for its second signature. */
const queuedSend = () => ({
  id: "send",
  kind: "confirmation",
  payload: { action: "submit", commitmentId: 63n },
  synced: false,
  chainId: 42161,
});
const input = { chainId: 42161, garden: "0x0000000000000000000000000000000000000001" as const };
const key = commitmentPoolingKeys.voucherConsole(input.chainId, input.garden);
const observed: VoucherConsoleSnapshot = {
  ...UNAVAILABLE_VOUCHER_CONSOLE,
  status: "observed",
  evidence: "onchain",
  observedAt: 100,
};

describe("live voucher console query lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    edge.read.mockResolvedValue(observed);
  });
  afterEach(() => vi.useRealTimers());
  it("replaces a persisted pre-adoption unavailable result with live observations", async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(key, UNAVAILABLE_VOUCHER_CONSOLE, { updatedAt: Date.now() - 60_000 });
    const hook = renderHookWithProviders(() => useVoucherConsole(input), { queryClient });
    await waitFor(() => expect(hook.result.current.snapshot.status).toBe("observed"));
    expect(edge.read).toHaveBeenCalledWith(input);
    expect(hook.result.current.snapshot.evidence).toBe("onchain");
    hook.unmount();
    queryClient.clear();
  });
  it("reports isLoading while the first read is in flight and keeps observed data across transient errors", async () => {
    const queryClient = createTestQueryClient();
    let resolveFirst!: (value: VoucherConsoleSnapshot) => void;
    edge.read.mockImplementationOnce(
      () =>
        new Promise<VoucherConsoleSnapshot>((resolve) => {
          resolveFirst = resolve;
        })
    );
    const hook = renderHookWithProviders(() => useVoucherConsole(input), { queryClient });
    expect(hook.result.current.isLoading).toBe(true);

    resolveFirst(observed);
    await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
    expect(hook.result.current.snapshot.status).toBe("observed");

    // A transient background failure keeps the previously observed snapshot intact.
    edge.read.mockResolvedValue({
      ...UNAVAILABLE_VOUCHER_CONSOLE,
      reason: "index-unavailable",
    });
    vi.useFakeTimers();
    await act(async () => {
      const refetch = queryClient.refetchQueries({ queryKey: key });
      await vi.advanceTimersByTimeAsync(3_000);
      await refetch;
    });
    expect(hook.result.current.snapshot.status).toBe("observed");
    vi.useRealTimers();
    hook.unmount();
    queryClient.clear();
  });
  it("keeps explicitly labeled rehearsal seeds isolated from background live reads", async () => {
    vi.useFakeTimers();
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(key, { ...observed, evidence: "local-rehearsal" });
    const hook = renderHookWithProviders(() => useVoucherConsole(input), { queryClient });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    expect(edge.read).not.toHaveBeenCalled();
    expect(hook.result.current.snapshot.evidence).toBe("local-rehearsal");
    hook.unmount();
    queryClient.clear();
  });
  // Hub days are undated passes (ruled 5 December 2026): a booked visit sets no deadline, so the
  // console's clock ticks only past its asks' acceptance deadlines.
  it("sets no deadline for a booked visit, whose report is due once it starts", async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(key, {
      ...observed,
      evidence: "local-rehearsal",
      observedAt: 1_800_000_000,
      bookings: [
        {
          commitmentId: 43n,
          holder: "0x0000000000000000000000000000000000000002",
          setupId: `0x${"a4".repeat(32)}`,
          issuer: {
            kind: "individual",
            name: "Teo",
            chainId: 100,
            account: "0x0000000000000000000000000000000000000003",
            decimals: 6,
          },
          voucherUnits: 1_000_000n,
          service: {
            kind: "visit",
            hours: 4,
            report: null,
            sent: false,
            returnLimit: 1_000_000n,
            returnCeiling: 0n,
          },
          stage: { kind: "in-progress" },
        },
      ],
    } satisfies VoucherConsoleSnapshot);
    const hook = renderHookWithProviders(() => useVoucherConsole(input), { queryClient });
    const before = hook.result.current.now;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(hook.result.current.now).toBe(before);
    hook.unmount();
    queryClient.clear();
  });
});

// PRD-1668: Report Visit is the promise's Add and Send, from the steward's own account.
describe("Report Visit", () => {
  const visit = (report: VoucherVisitReport | null = null, sent = false): VoucherBooking => ({
    commitmentId: 63n,
    holder: "0x0000000000000000000000000000000000000002",
    setupId: `0x${"a4".repeat(32)}`,
    issuer: {
      kind: "collective",
      name: "Tech and Sun",
      chainId: 100,
      safe: "0x0000000000000000000000000000000000000003",
      decimals: 6,
    },
    voucherUnits: 1_000_000n,
    service: { kind: "visit", hours: 4, report, sent, returnLimit: 1_000_000n, returnCeiling: 0n },
    stage: { kind: "in-progress" },
  });
  const photo = new File(["sun"], "hub.jpg", { type: "image/jpeg" });
  const entry = (usableHours: number) => ({
    visitedOn: "2026-12-04",
    checkedIn: true,
    usableHours,
    photos: [photo],
    note: "Worked the whole day",
  });
  const render = () =>
    renderHookWithProviders(() => useVoucherConsole(input), {
      queryClient: createTestQueryClient(),
    }).result.current.acts;

  beforeEach(() => {
    vi.clearAllMocks();
    edge.read.mockResolvedValue(observed);
    jobs.sendsProofWithItsSend = false;
    consent.request.mockResolvedValue({ policyVersion: "2026-11-05", uploaderAddress: STEWARD });
    detail.get.mockResolvedValue({ commitment: { leadProvider: PROVIDER, creator: PROVIDER } });
    queue.jobs = [];
    jobs.enqueue.mockImplementation(async ({ report }) => {
      // A wallet's Add and Send lands the proof and leaves its send queued for the second signature.
      if (!jobs.sendsProofWithItsSend) queue.jobs.push(queuedSend());
      report?.({ stage: "admitted", jobId: "proof", followUpJobId: "send" });
      report?.({ stage: "landed", txHash: null });
      return "proof";
    });
    jobs.sendQueued.mockResolvedValue("landed");
  });

  it("adds a full day's report crediting the lead provider, then sends it for confirmation", async () => {
    await render().reportVisit(visit(), entry(4));
    expect(jobs.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        act: "evidence",
        sendToo: true,
        payload: expect.objectContaining({
          commitmentId: 63n,
          gardenAddress: input.garden,
          creditedContributors: [PROVIDER],
          note: "Worked the whole day",
          media: [photo],
          visit: {
            visitedOn: "2026-12-04",
            checkedIn: true,
            usableHours: 4,
            ofHours: 4,
          },
        }),
      })
    );
    // A wallet that can't send both as one request signs the send second.
    expect(jobs.sendQueued).toHaveBeenCalledWith({ jobId: "send", commitmentId: 63n });
  });

  it("reports a day cut short with the hours it had", async () => {
    await render().reportVisit(visit(), entry(2));
    expect(jobs.enqueue.mock.calls[0]![0].payload.visit).toMatchObject({
      usableHours: 2,
      ofHours: 4,
    });
  });

  it("asks one signature where the wallet sends both as one request", async () => {
    jobs.sendsProofWithItsSend = true;
    await render().reportVisit(visit(), entry(4));
    expect(jobs.sendQueued).not.toHaveBeenCalled();
  });

  it("says the report was added but not sent when the second signature is declined", async () => {
    jobs.sendQueued.mockRejectedValue(new Error("User rejected the request"));
    await expect(render().reportVisit(visit(), entry(4))).rejects.toThrow(
      "The report was added, but not sent for confirmation"
    );
  });

  it("only sends a report already added whose send didn't go", async () => {
    const report = {
      visitedOn: "2026-12-04",
      checkedIn: true,
      usableHours: 4,
      ofHours: 4,
      photos: 1,
    };
    await render().reportVisit(visit(report, false));
    expect(jobs.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        act: "sendForConfirmation",
        commitmentId: 63n,
        gardenAddress: input.garden,
      })
    );
    expect(consent.request).not.toHaveBeenCalled();
    // The send Add and Send already queued is the one sent again, never a second one.
    jobs.enqueue.mockClear();
    queue.jobs = [queuedSend()];
    await render().reportVisit(visit(report, false));
    expect(jobs.enqueue).not.toHaveBeenCalled();
    expect(jobs.sendQueued).toHaveBeenCalledWith({ jobId: "send", commitmentId: 63n });
  });

  it("refuses a visit already sent, and a day after today", async () => {
    await expect(render().reportVisit(visit(null, true), entry(4))).rejects.toThrow("already sent");
    await expect(
      render().reportVisit(visit(), { ...entry(4), visitedOn: "2999-01-01" })
    ).rejects.toThrow("before its day");
    await expect(render().reportVisit(visit(), { ...entry(4), checkedIn: false })).rejects.toThrow(
      "check-in"
    );
    expect(jobs.enqueue).not.toHaveBeenCalled();
  });

  it("sends nothing for a report outside the day's hours", async () => {
    await expect(render().reportVisit(visit(), entry(5))).rejects.toThrow("malformed");
    expect(jobs.enqueue).not.toHaveBeenCalled();
  });
});
