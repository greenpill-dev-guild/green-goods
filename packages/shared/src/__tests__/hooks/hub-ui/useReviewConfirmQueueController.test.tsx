/** @vitest-environment happy-dom */

import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useReviewConfirmQueueController } from "../../../hooks/hub-ui/pool/useReviewConfirmQueueController";
import type { CommitmentJobInput } from "../../../hooks/commitment-pooling/useCommitmentJobs";
import type { CommitmentMutationInput } from "../../../hooks/commitment-pooling/useCommitmentMutations";
import type { ConfirmationProgress } from "../../../modules/commitment-pooling/confirm-progress";
import type { ConfirmationSendInput } from "../../../modules/commitment-pooling/confirm-send";
import {
  DEMO_CHAIN_ID,
  DEMO_GARDEN,
  MARIA,
  TUNDE,
} from "../../../modules/commitment-pooling/demo/demo-builders";
import type { HexString } from "../../../modules/commitment-pooling/types";
import { commitmentFixture, toConfirmFixture } from "../../test-utils/commitment-pooling-fixtures";
import { renderHookWithProviders as renderHook } from "../../test-utils/render-helpers";

type Enqueue = (input: CommitmentJobInput) => Promise<string>;
type Mutate = (input: CommitmentMutationInput) => Promise<HexString>;
type SendConfirmations = (input: ConfirmationSendInput) => Promise<ConfirmationProgress[]>;

const mocks = vi.hoisted(() => ({
  isOnline: true,
  jobsPending: false,
  mutationPending: false,
  enqueue: vi.fn<Enqueue>(),
  mutate: vi.fn<Mutate>(),
  metadata: vi.fn(),
  poolCommitments: vi.fn(),
  // Null leaves the probe unanswered, so a test that doesn't read it renders nothing late.
  sendMode: null as "bundle" | "one-by-one" | null,
  sendConfirmations: vi.fn<SendConfirmations>(),
}));

// How confirmations go is `confirm-send`'s, proven over the real queue in its own test.
vi.mock("../../../modules/commitment-pooling/confirm-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../modules/commitment-pooling/confirm-send")>()),
  confirmationSendMode: () =>
    mocks.sendMode ? Promise.resolve(mocks.sendMode) : new Promise<never>(() => undefined),
  sendConfirmations: (input: ConfirmationSendInput) => mocks.sendConfirmations(input),
}));

vi.mock("../../../modules/job-queue/default-instance", () => ({ jobQueue: {} }));

vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => ({ authMode: "wallet" }),
}));

vi.mock("../../../modules/commitment-pooling/data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../modules/commitment-pooling/data")>()),
  getCommitments: (input: unknown) => mocks.poolCommitments(input),
}));

vi.mock("../../../hooks/app/useOnlineStatus", () => ({
  useOnlineStatus: () => mocks.isOnline,
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentJobs", () => ({
  useCommitmentJobs: () => ({
    enqueue: mocks.enqueue,
    isPending: mocks.jobsPending,
    error: null,
    viewer: TUNDE,
  }),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentMutations", () => ({
  useCommitmentMutation: () => ({
    mutateAsync: mocks.mutate,
    isPending: mocks.mutationPending,
  }),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentMetadata", () => ({
  useCommitmentMetadata: mocks.metadata,
}));

const ordinary = commitmentFixture({
  commitmentId: 1001n,
  metadataCID: "bafy-ordinary",
  onchainState: "READY_FOR_CONFIRMATION",
});
const fallback = commitmentFixture({
  commitmentId: 1002n,
  metadataCID: "bafy-fallback",
  onchainState: "READY_FOR_CONFIRMATION",
});
const disputed = commitmentFixture({
  commitmentId: 1003n,
  metadataCID: "bafy-disputed",
  onchainState: "DISPUTED",
});

function confirmationInput() {
  return toConfirmFixture({
    groups: [
      {
        garden: TUNDE,
        gardenName: "River Garden",
        rows: [
          {
            commitment: ordinary,
            seat: "confirmer",
            needsYou: true,
            poolGarden: MARIA,
            canDispute: false,
          },
        ],
      },
    ],
    fallback: [
      {
        commitment: fallback,
        path: "PROTOCOL_FALLBACK",
        garden: MARIA,
        gardenName: "Protocol Garden",
        activeContributors: [],
        poolGarden: DEMO_GARDEN,
        canDispute: true,
      },
    ],
    disputed: [
      {
        commitment: disputed,
        garden: DEMO_GARDEN,
        gardenName: "Orchard Garden",
      },
    ],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isOnline = true;
  mocks.jobsPending = false;
  mocks.mutationPending = false;
  mocks.sendMode = null;
  mocks.enqueue.mockResolvedValue("job-123");
  mocks.sendConfirmations.mockImplementation(async (input) =>
    input.commitments.map(({ commitmentId }) => ({
      commitmentId,
      status: "confirmed",
      txHash: "0xabc",
      jobId: `job-${commitmentId}`,
    }))
  );
  mocks.mutate.mockResolvedValue("0x123");
  mocks.metadata.mockReturnValue({
    byCID: new Map([
      ["bafy-ordinary", { version: 1, title: "Repair tool handles" }],
      ["bafy-fallback", { version: 1, title: "Restore the tool shed" }],
    ]),
    isLoading: false,
  });
});

describe("useReviewConfirmQueueController", () => {
  it("orders ordinary, fallback, and disputed rows with metadata and pool authority", () => {
    const toConfirm = confirmationInput();
    const { result } = renderHook(() =>
      useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" })
    );

    expect(result.current.rows.map((row) => row.eligibility)).toEqual([
      "ORDINARY",
      "PROTOCOL_FALLBACK",
      "DISPUTED",
    ]);
    expect(result.current.rows.map((row) => row.title)).toEqual([
      "Repair tool handles",
      "Restore the tool shed",
      null,
    ]);
    expect(result.current.rows[0]).toMatchObject({
      garden: TUNDE,
      poolGarden: MARIA,
      canDispute: false,
    });
    expect(result.current.rows[2]).toMatchObject({
      garden: DEMO_GARDEN,
      poolGarden: DEMO_GARDEN,
      canDispute: true,
    });
    expect(mocks.metadata).toHaveBeenCalledWith([ordinary, fallback, disputed]);
  });

  it("filters case-insensitively by title or garden name", () => {
    const toConfirm = confirmationInput();
    const { result, rerender } = renderHook(
      ({ search }) =>
        useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search }),
      { initialProps: { search: "rEpAiR" } }
    );

    expect(result.current.rows.map((row) => row.commitment.commitmentId)).toEqual([1001n]);

    rerender({ search: " ORCHARD " });
    expect(result.current.rows.map((row) => row.commitment.commitmentId)).toEqual([1003n]);

    rerender({ search: "missing" });
    expect(result.current.rows).toEqual([]);
  });

  it("confirms with the row authority garden rather than its pool garden", async () => {
    const toConfirm = confirmationInput();
    const { result } = renderHook(() =>
      useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" })
    );
    const row = result.current.rows[0]!;

    await act(async () => {
      await result.current.acts.confirm(row);
    });

    expect(mocks.enqueue).toHaveBeenCalledWith({
      act: "confirm",
      commitmentId: ordinary.commitmentId,
      gardenAddress: TUNDE,
      report: expect.any(Function),
    });
  });

  it("queues the reader's own confirmation as authorized by their account, never by a garden role", async () => {
    const own = commitmentFixture({ commitmentId: 1004n, onchainState: "READY_FOR_CONFIRMATION" });
    const toConfirm = {
      ...confirmationInput(),
      own: [{ commitment: own, garden: TUNDE, gardenName: "River Garden" }],
    };
    const { result } = renderHook(() =>
      useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" })
    );
    const row = result.current.rows.find((entry) => entry.eligibility === "OWN")!;

    await act(async () => {
      await result.current.acts.confirm(row);
    });

    expect(mocks.enqueue).toHaveBeenCalledWith({
      act: "confirm",
      commitmentId: own.commitmentId,
      gardenAddress: TUNDE,
      membershipNotRequired: true,
      report: expect.any(Function),
    });
  });

  it("holds a row confirmed here as its outcome for the visit, and one settled elsewhere as gone", async () => {
    mocks.enqueue.mockImplementation(async (input) => {
      (input as { report?: (event: { stage: string }) => void }).report?.({ stage: "landed" });
      return "job-123";
    });
    const full = confirmationInput();
    const { result, rerender } = renderHook(
      ({ toConfirm }) =>
        useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" }),
      { initialProps: { toConfirm: full } }
    );

    await act(async () => {
      await result.current.acts.confirm(result.current.rows[0]!);
    });
    // The next read no longer lists the confirmed promise, nor the fallback settled elsewhere.
    rerender({ toConfirm: toConfirmFixture({ ...full, groups: [], fallback: [] }) });

    expect(
      result.current.rows.map((row) => [row.commitment.commitmentId, row.state.status])
    ).toEqual([
      [1001n, "confirmed"],
      [1002n, "gone"],
      [1003n, "waiting"],
    ]);
  });

  // PRD-957: what the send reported decides the row, as the Hub's act line reads the same reports.
  // A Safe's proposal, or a send whose receipt outlasted its wait, is not queued here to send.
  it.each([
    ["a Safe only proposed", ["confirming", "safe-signers", "queued"], "safe-signers"],
    ["sent, its receipt still out", ["confirming", "queued"], "still-confirming"],
    ["queued before it went out", ["queued"], "queued"],
    ["landed", ["confirming", "landed"], "confirmed"],
  ])("holds a confirmation %s as that outcome", async (_case, stages, status) => {
    mocks.enqueue.mockImplementation(async (input) => {
      const report = (input as { report?: (event: { stage: string }) => void }).report;
      for (const stage of stages) report?.({ stage });
      return "job-123";
    });
    const full = confirmationInput();
    const { result, rerender } = renderHook(
      ({ toConfirm, garden }) =>
        useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, garden, search: "" }),
      { initialProps: { toConfirm: full, garden: "first" } }
    );

    await act(async () => {
      await result.current.acts.confirm(result.current.rows[0]!);
    });
    expect(result.current.rows[0]?.state.status).toBe(status);

    rerender({
      garden: "other",
      toConfirm: toConfirmFixture({ groups: [], fallback: [], disputed: [], own: [], count: 0 }),
    });
    expect(result.current.rows).toHaveLength(0);
    rerender({ garden: "first", toConfirm: full });
    expect(result.current.rows[0]?.state.status).toBe(status);
    // Once the read no longer lists it, a send still on its way has landed after all; one made
    // here keeps saying so, and one only queued here keeps saying that.
    rerender({
      garden: "first",
      toConfirm: toConfirmFixture({ ...full, groups: [], fallback: [] }),
    });
    const settled = status === "safe-signers" || status === "still-confirming" ? "gone" : status;
    expect(result.current.rows[0]?.state.status).toBe(settled);
  });

  it("confirms the waiting ordinary and own rows together, and holds each outcome in place", async () => {
    const own = commitmentFixture({ commitmentId: 1004n, onchainState: "READY_FOR_CONFIRMATION" });
    const toConfirm = {
      ...confirmationInput(),
      // The same promise waits on a second garden the reader stewards.
      groups: [
        ...confirmationInput().groups,
        {
          garden: MARIA,
          gardenName: "Hill Garden",
          rows: [{ commitment: ordinary, seat: "confirmer" as const, needsYou: true }],
        },
      ],
      own: [{ commitment: own, garden: TUNDE, gardenName: "River Garden" }],
    };
    mocks.sendConfirmations.mockImplementation(async (input) =>
      input.commitments.map(({ commitmentId }) =>
        commitmentId === own.commitmentId
          ? { commitmentId, status: "later", txHash: "0xabc", jobId: "job-own" }
          : { commitmentId, status: "confirmed", txHash: "0xabc", jobId: "job-ordinary" }
      )
    );
    const { result } = renderHook(() =>
      useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" })
    );
    const all = result.current.rows;
    expect(all.filter(result.current.canConfirmTogether).map((row) => row.eligibility)).toEqual([
      "ORDINARY",
      "ORDINARY",
      "OWN",
    ]);

    await act(async () => {
      // Fallback and disputed rows keep their own flows, so they are left out.
      await result.current.acts.confirmMany(all);
    });

    expect(mocks.sendConfirmations).toHaveBeenCalledTimes(1);
    expect(mocks.sendConfirmations.mock.calls[0]![0]).toMatchObject({
      owner: TUNDE,
      chainId: DEMO_CHAIN_ID,
      oneByOne: false,
      commitments: [
        { commitmentId: ordinary.commitmentId, gardenAddress: TUNDE },
        { commitmentId: ordinary.commitmentId, gardenAddress: MARIA },
        { commitmentId: own.commitmentId, gardenAddress: TUNDE, membershipNotRequired: true },
      ],
    });
    expect(
      result.current.rows.map((row) => [row.commitment.commitmentId, row.garden, row.state.status])
    ).toEqual([
      [1001n, TUNDE, "confirmed"],
      [1001n, MARIA, "confirmed"],
      [1004n, TUNDE, "still-confirming"],
      [1002n, MARIA, "waiting"],
      [1003n, DEMO_GARDEN, "waiting"],
    ]);
    expect(result.current.rows.some(result.current.canConfirmTogether)).toBe(false);
  });

  it("says how many signatures several take, and asks once per promise after a refused bundle", async () => {
    const toConfirm = confirmationInput();
    mocks.sendMode = "bundle";
    mocks.sendConfirmations.mockImplementation(async (input) =>
      input.commitments.map(({ commitmentId }) => ({
        commitmentId,
        status: "not-sent",
        miss: "refused",
        txHash: null,
        jobId: null,
        // The bundle itself was refused, not a promise the queue turned down first.
        bundled: true,
      }))
    );
    const { result } = renderHook(() =>
      useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" })
    );
    await waitFor(() => expect(result.current.signaturesFor(12)).toBe(2));

    await act(async () => {
      await result.current.acts.confirmMany([result.current.rows[0]!]);
    });

    // Nothing went, so the row still waits, and the next try asks once for each.
    expect(result.current.rows[0]?.state.status).toBe("waiting");
    expect(result.current.signaturesFor(12)).toBe(12);
    await act(async () => {
      await result.current.acts.confirmMany([result.current.rows[0]!]);
    });
    expect(mocks.sendConfirmations.mock.calls[1]![0].oneByOne).toBe(true);
  });

  it("says which signature the wallet is on, and lands each promise as it confirms", async () => {
    mocks.sendMode = "one-by-one";
    const own = commitmentFixture({ commitmentId: 1004n, onchainState: "READY_FOR_CONFIRMATION" });
    const toConfirm = {
      ...confirmationInput(),
      own: [{ commitment: own, garden: TUNDE, gardenName: "River Garden" }],
    };
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.sendConfirmations.mockImplementation(async (input) => {
      const [first, second] = input.commitments.map(({ commitmentId }) => commitmentId);
      const row = (commitmentId: bigint, status: ConfirmationProgress["status"]) => ({
        commitmentId,
        status,
        txHash: status === "confirmed" ? "0xabc" : null,
        jobId: `job-${commitmentId}`,
      });
      input.onRow?.(row(first!, "preparing"));
      input.onRow?.(row(first!, "confirmed"));
      input.onRow?.(row(second!, "preparing"));
      await held;
      return [row(first!, "confirmed"), row(second!, "confirmed")];
    });
    const { result, rerender } = renderHook(
      ({ garden }) =>
        useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, garden, toConfirm, search: "" }),
      { initialProps: { garden: "first" } }
    );
    await waitFor(() => expect(result.current.signaturesFor(2)).toBe(2));
    const statusOf = (id: bigint) =>
      result.current.rows.find((row) => row.commitment.commitmentId === id)?.state.status;

    let run: Promise<unknown> = Promise.resolve();
    act(() => {
      run = result.current.acts.confirmMany(result.current.rows);
    });

    await waitFor(() => expect(result.current.severalProgress).toEqual({ step: 2, total: 2 }));
    expect(statusOf(1001n)).toBe("confirmed");
    expect(statusOf(1004n)).toBe("waiting");
    rerender({ garden: "other" });
    expect(result.current.isConfirmingSeveral).toBe(true);
    expect(result.current.severalProgress).toEqual({ step: 2, total: 2 });
    rerender({ garden: "first" });
    await act(async () => {
      release();
      await run;
    });
    expect(result.current.isConfirmingSeveral).toBe(false);
    expect(statusOf(1004n)).toBe("confirmed");
  });

  it("names each copy from a group by its group's size, one row per copy", async () => {
    const copies = [1001n, 1011n, 1012n].map((commitmentId) =>
      commitmentFixture({ commitmentId, metadataCID: "bafy-set" })
    );
    const setRows = [copies[0]!, copies[1]!].map((copy) => ({
      commitment: { ...copy, onchainState: "READY_FOR_CONFIRMATION" as const },
      seat: "confirmer" as const,
      needsYou: true,
      poolGarden: MARIA,
      canDispute: false,
    }));
    mocks.metadata.mockReturnValue({
      byCID: new Map([
        [
          "bafy-set",
          { version: 1, title: "Water survey", displayGroup: { version: 1, id: "set-1" } },
        ],
      ]),
      isLoading: false,
    });
    mocks.poolCommitments.mockResolvedValue(copies);
    const toConfirm = toConfirmFixture({
      groups: [{ garden: TUNDE, gardenName: "River Garden", rows: setRows }],
      fallback: [],
      disputed: [],
    });
    const { result } = renderHook(() =>
      useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" })
    );

    await waitFor(() => expect(result.current.rows.map((row) => row.groupSize)).toEqual([3, 3]));
    expect(mocks.poolCommitments).toHaveBeenCalledWith({
      chainId: DEMO_CHAIN_ID,
      poolId: copies[0]!.poolId,
    });
  });

  it("raises a reasoned dispute with the row authority garden", async () => {
    const toConfirm = confirmationInput();
    const { result } = renderHook(() =>
      useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" })
    );
    const row = result.current.rows[1]!;

    await act(async () => {
      await result.current.acts.notYet(row, "The evidence is incomplete");
    });

    expect(mocks.mutate).toHaveBeenCalledWith({
      action: "raiseDispute",
      commitmentId: fallback.commitmentId,
      reason: "The evidence is incomplete",
      gardenAddress: MARIA,
    });
  });

  it("combines loading and pending state and tolerates missing disputed rows", () => {
    mocks.isOnline = false;
    mocks.jobsPending = true;
    mocks.mutationPending = true;
    mocks.metadata.mockReturnValue({ byCID: new Map(), isLoading: true });
    const toConfirm = toConfirmFixture({
      disputed: undefined,
      isLoading: false,
      isError: true,
    });
    const { result } = renderHook(() =>
      useReviewConfirmQueueController({ chainId: DEMO_CHAIN_ID, toConfirm, search: "" })
    );

    expect(result.current.rows).toHaveLength(2);
    expect(result.current).toMatchObject({
      isOnline: false,
      isLoading: true,
      isError: true,
      isConfirming: true,
      isDisputing: true,
    });
  });
});
