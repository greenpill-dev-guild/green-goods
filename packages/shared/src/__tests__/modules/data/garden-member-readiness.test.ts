import { beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../../../modules/app/logger";
import type { GraphQLReader } from "../../../modules/data/graphql-client";

import { readWorkVisibility } from "../../../modules/work/work-visibility";

vi.mock("../../../modules/work/work-visibility", async (original) => ({
  ...(await original<typeof import("../../../modules/work/work-visibility")>()),
  readWorkVisibility: vi.fn(),
}));

const { getGardenMemberReadiness } = await import("../../../modules/data/garden-member-readiness");

const garden = "0x1111111111111111111111111111111111111111";
const sender = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const newcomer = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const chainId = 42161;
const uid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const workRow = (n: number, at: number, attester = sender) => ({
  id: uid(n),
  attester,
  recipient: garden,
  timeCreated: at,
  decodedDataJson: JSON.stringify([{ name: "title", value: { value: `Work ${n}` } }]),
});
const decisionRow = (n: number, work: number, at: number, approved: boolean) => ({
  id: uid(n),
  attester: "0xcccccccccccccccccccccccccccccccccccccccc",
  recipient: garden,
  timeCreated: at,
  decodedDataJson: JSON.stringify([
    { name: "workUID", value: { value: uid(work) } },
    { name: "approved", value: { value: approved } },
  ]),
});

type WorkRow = ReturnType<typeof workRow>;
type DecisionRow = ReturnType<typeof decisionRow>;

interface ReadVariables {
  where: {
    attester?: { equals: string };
    id?: { in?: string[]; notIn?: string[] };
    OR?: { decodedDataJson: { contains: string } }[];
  };
  skip: number;
  take: number;
}

/** Apply the filters the readiness and approval queries send to EAS before paging. */
function reader({
  works,
  decisions = [],
  worksFail = false,
  decisionsFail = false,
}: {
  works: Record<string, WorkRow[]>;
  decisions?: DecisionRow[];
  worksFail?: boolean;
  decisionsFail?: boolean;
}) {
  const query = vi.fn(
    async (_document: unknown, { where, skip, take }: ReadVariables, operation) => {
      if (operation === "getMemberReadinessWorks") {
        if (worksFail) return { error: new Error("provider limit") };
        const rows = works[where.attester?.equals.toLowerCase() ?? ""] ?? [];
        const filtered = rows.filter(
          ({ id }) =>
            (where.id?.in === undefined || where.id.in.includes(id)) &&
            !where.id?.notIn?.includes(id)
        );
        return { data: { attestations: filtered.slice(skip, skip + take) } };
      }
      if (decisionsFail) return { error: new Error("provider limit") };
      const filtered = decisions.filter(({ decodedDataJson }) =>
        where.OR?.some(({ decodedDataJson: { contains } }) => decodedDataJson.includes(contains))
      );
      return { data: { attestations: filtered.slice(skip, skip + take) } };
    }
  );
  return { query } as unknown as GraphQLReader;
}

const scope = { garden, accounts: [sender, newcomer], chainId } as const;

beforeEach(() => {
  vi.mocked(readWorkVisibility)
    .mockReset()
    .mockResolvedValue({ chainId, excludedWorkUIDs: [], excludedApprovalUIDs: [] });
  vi.spyOn(logger, "warn").mockImplementation(() => {});
});

describe("getGardenMemberReadiness", () => {
  it("reads joined only, work sent and work approved from the garden's own records", async () => {
    const readiness = await getGardenMemberReadiness(
      scope,
      reader({
        works: { [sender]: [workRow(1, 1_000), workRow(2, 2_000)] },
        // A rejection does not count; the first approval does.
        decisions: [decisionRow(10, 1, 1_500, false), decisionRow(11, 2, 2_500, true)],
      })
    );
    expect(readiness[sender]).toEqual({
      status: "read",
      stage: "contributing",
      firstSentAt: 1_000_000,
      firstApprovedAt: 2_500_000,
    });
    expect(readiness[newcomer]).toEqual({
      status: "read",
      stage: "registered",
      firstSentAt: null,
      firstApprovedAt: null,
    });
  });

  it.each([
    {
      count: 500,
      expected: {
        status: "read",
        stage: "gettingStarted",
        firstSentAt: 1_000_000,
        firstApprovedAt: null,
      },
    },
    { count: 501, expected: { status: "unavailable" } },
  ])("distinguishes a complete history from a cut read with $count works", async ({
    count,
    expected,
  }) => {
    const works = Array.from({ length: count }, (_, index) => workRow(index + 1, 1_000 + index));
    const readiness = await getGardenMemberReadiness(
      { ...scope, accounts: [sender] },
      reader({ works: { [sender]: works } })
    );
    expect(readiness[sender]).toEqual(expected);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("shows contributing without claiming the first approval date when the read is cut", async () => {
    const works = Array.from({ length: 501 }, (_, index) => workRow(index + 1, 1_000 + index));
    const readiness = await getGardenMemberReadiness(
      { ...scope, accounts: [sender] },
      reader({
        works: { [sender]: works },
        decisions: [decisionRow(600, 1, 2_000, true)],
      })
    );
    expect(readiness[sender]).toEqual({
      status: "read",
      stage: "contributing",
      firstSentAt: 1_000_000,
      firstApprovedAt: null,
    });
  });

  it("counts hidden work as sent but never as approved", async () => {
    // A work hidden from the garden's record, with its approval hidden alongside it (Afo, 23 Nov
    // 2026: a member whose only work is hidden has still sent work).
    vi.mocked(readWorkVisibility).mockResolvedValue({
      chainId,
      excludedWorkUIDs: [uid(1)],
      excludedApprovalUIDs: [uid(11)],
    });
    const read = reader({
      works: { [sender]: [workRow(1, 1_000)] },
      decisions: [decisionRow(11, 1, 1_200, true)],
    });
    const readiness = await getGardenMemberReadiness({ ...scope, accounts: [sender] }, read);

    expect(readiness[sender]).toEqual({
      status: "read",
      stage: "gettingStarted",
      firstSentAt: 1_000_000,
      firstApprovedAt: null,
    });
    // Hidden work is read, and only shown work has its decisions read.
    const calls = vi.mocked(read.query).mock.calls;
    expect(calls.map(([, , operation]) => operation)).toEqual(["getMemberReadinessWorks"]);
  });

  it.each([
    { shownApproved: false, stage: "gettingStarted", firstApprovedAt: null },
    { shownApproved: true, stage: "contributing", firstApprovedAt: 2_500_000 },
  ])("uses only the shown work's approval when its decision is $shownApproved", async ({
    shownApproved,
    stage,
    firstApprovedAt,
  }) => {
    vi.mocked(readWorkVisibility).mockResolvedValue({
      chainId,
      excludedWorkUIDs: [uid(1)],
      excludedApprovalUIDs: [uid(11)],
    });
    const readiness = await getGardenMemberReadiness(
      scope,
      reader({
        works: { [sender]: [workRow(1, 1_000), workRow(2, 2_000)] },
        decisions: [decisionRow(11, 1, 1_200, true), decisionRow(12, 2, 2_500, shownApproved)],
      })
    );
    expect(readiness[sender]).toEqual({
      status: "read",
      stage,
      firstSentAt: 1_000_000,
      firstApprovedAt,
    });
  });

  it("ignores a returned excluded approval even when its work appears visible", async () => {
    // Exercise the guard with disagreeing visibility inputs. Ordinarily the work is excluded too.
    vi.mocked(readWorkVisibility).mockResolvedValue({
      chainId,
      excludedWorkUIDs: [],
      excludedApprovalUIDs: [uid(11)],
    });
    const readiness = await getGardenMemberReadiness(
      scope,
      reader({
        works: { [sender]: [workRow(1, 1_000)] },
        decisions: [decisionRow(11, 1, 1_200, true)],
      })
    );
    expect(readiness[sender]).toEqual({
      status: "read",
      stage: "gettingStarted",
      firstSentAt: 1_000_000,
      firstApprovedAt: null,
    });
  });

  it("counts a work by the decision that stands, so a reversed approval does not count", async () => {
    const readiness = await getGardenMemberReadiness(
      { ...scope, accounts: [sender] },
      reader({
        works: { [sender]: [workRow(1, 1_000)] },
        decisions: [decisionRow(10, 1, 1_500, true), decisionRow(11, 1, 1_600, false)],
      })
    );
    expect(readiness[sender]).toMatchObject({ stage: "gettingStarted", firstApprovedAt: null });
  });

  it("reads a member as unavailable when a decision row on their work could not be read", async () => {
    // The unreadable row could reverse the approval that was read.
    const readiness = await getGardenMemberReadiness(
      { ...scope, accounts: [sender] },
      reader({
        works: { [sender]: [workRow(1, 1_000)] },
        decisions: [
          decisionRow(10, 1, 1_500, true),
          { ...decisionRow(12, 1, 1_600, false), attester: "invalid address" },
        ],
      })
    );
    expect(readiness[sender]).toEqual({ status: "unavailable" });
  });

  it.each([
    "works",
    "decisions",
  ] as const)("logs scoped context when reading %s fails", async (failure) => {
    const failed = await getGardenMemberReadiness(
      { ...scope, accounts: [sender] },
      reader({
        works: { [sender]: [workRow(1, 1_000)] },
        worksFail: failure === "works",
        decisionsFail: failure === "decisions",
      })
    );
    expect(failed[sender]).toEqual({ status: "unavailable" });
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith("Failed to read garden member readiness", {
      chainId,
      garden,
      account: sender,
    });
  });

  it("logs the affected accounts when the shared visibility read fails", async () => {
    const error = new Error("visibility unavailable");
    vi.mocked(readWorkVisibility).mockRejectedValueOnce(error);
    await expect(getGardenMemberReadiness(scope, reader({ works: {} }))).rejects.toBe(error);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      "Failed to read garden readiness visibility",
      {
        chainId,
        garden,
        accounts: [sender, newcomer],
      }
    );
  });

  it("does not log a failed read when the scope is canceled", async () => {
    const controller = new AbortController();
    vi.mocked(readWorkVisibility).mockImplementationOnce(async () => {
      controller.abort();
      throw controller.signal.reason;
    });
    await expect(
      getGardenMemberReadiness(scope, reader({ works: {} }), controller.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("reads a member as unavailable when a work has malformed media", async () => {
    const malformedMedia = {
      ...workRow(2, 2_000),
      decodedDataJson: JSON.stringify([{ name: "media", value: { value: "not an array" } }]),
    };
    const readiness = await getGardenMemberReadiness(
      scope,
      reader({ works: { [sender]: [workRow(1, 1_000), malformedMedia] } })
    );
    expect(readiness[sender]).toEqual({ status: "unavailable" });
    expect(readiness[newcomer]).toMatchObject({ stage: "registered" });
  });
});
