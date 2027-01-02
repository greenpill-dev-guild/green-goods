/**
 * What the website's reads, the App's assessments and a hypercert's page answer on a slow or
 * failing network (PRD-1811). The hooks, the EAS and indexer readers, the GraphQL client's timeout
 * and the app's own query client are all real; only the network's answers and the indexer's garden
 * list are stand-ins. What the screens draw from these answers is the App's and Hub's view tests.
 *
 * @vitest-environment happy-dom
 */

import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEASConfig } from "../../config/blockchain";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { publicKeys } from "../../config/query-keys/public";
import { queryClient } from "../../config/react-query";
import { useGardenAssessmentRecords } from "../../hooks/assessment/useGardenAssessmentRecords";
import { useHypercerts } from "../../hooks/hypercerts/useHypercerts";
import { usePublicGardenDetail } from "../../hooks/public/usePublicGardenDetail";
import { usePublicGardens } from "../../hooks/public/usePublicGardens";
import { usePublicImpactEvidence } from "../../hooks/public/usePublicImpactEvidence";
import { usePublicStats } from "../../hooks/public/usePublicStats";
import { GRAPHQL_TIMEOUT_MS } from "../../modules/data/graphql-client";
import { createMockGarden } from "../test-utils/mock-factories";
import { renderHookWithQueryClient } from "../test-utils/query-client-render";

const GARDEN = "0x1111111111111111111111111111111111111111";
const OTHER_GARDEN = "0x2222222222222222222222222222222222222222";
const PERSON = "0x3333333333333333333333333333333333333333";
/** Slow but answered: between the 8.9 s and 10.4 s measured on 15 December 2026, under the timeout. */
const SLOW_MS = 10_000;
/** A read that never answers fails for good after two timeouts and the second between them. */
const GAVE_UP_MS = 2 * GRAPHQL_TIMEOUT_MS + 1_000;

const mocks = vi.hoisted(() => ({ getGardens: vi.fn() }));

vi.mock("../../modules/data/greengoods", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGardens: mocks.getGardens,
  getActions: async () => [],
}));

type Source =
  | "rehearsals"
  | "works"
  | "decisions"
  | "assessments"
  | "certificates"
  | "certificate"
  | "claims"
  | "evidence"
  | "registry";
type Answer = "fast" | "slow" | "never" | "refused";

/** How each service answers, until a test changes it. */
let answers: Record<Source, Answer>;
/** What the services hold, by garden. */
let works: Record<string, number>;
let assessments: Record<string, number>;
/** The certificate in the indexer, and the same one in the public hypercerts registry. */
let certificate: Record<string, unknown> | undefined;
let registered: Record<string, unknown>[];
let requests: Source[];

const CERTIFICATE = `${DEFAULT_CHAIN_ID}-340282366920938463463374607431768211456`;
const CLAIM = {
  id: "claim-1",
  claimant: PERSON,
  units: "40",
  claimedAt: 1_760_000_500,
  txHash: "0x1",
};
const indexedCertificate = {
  id: CERTIFICATE,
  tokenId: "340282366920938463463374607431768211456",
  metadataUri: "",
  totalUnits: "100",
  mintedBy: PERSON,
  mintedAt: 1_760_000_000,
  txHash: "0x2",
  claimedUnits: "40",
  attestationCount: 2,
  attestationUIDs: [`0x${"ab".repeat(32)}`],
  status: "active",
  garden: GARDEN,
};
const registeredCertificate = {
  hypercert_id: CERTIFICATE,
  units: "100",
  uri: "",
  creator_address: PERSON,
  creation_block_timestamp: "2026-10-09T08:53:20Z",
  token_id: indexedCertificate.tokenId,
  metadata: { name: "Ridge planting" },
};

const uid = (garden: string, index: number) =>
  `0x${garden.slice(2, 10)}${index.toString(16).padStart(56, "0")}`;
const field = (name: string, value: unknown) => ({ name, value: { value } });

function rows(garden: string, count: number, fields: (index: number) => unknown[]) {
  return Array.from({ length: count }, (_, index) => ({
    id: uid(garden, index + 1),
    attester: PERSON,
    recipient: garden,
    timeCreated: 1_760_000_000 + index,
    decodedDataJson: JSON.stringify(fields(index)),
  }));
}

interface RequestBody {
  query: string;
  variables: {
    where: {
      schemaId: { equals?: string };
      id?: { in: string[] };
      recipient?: { equals?: string; in?: string[] };
      OR?: { decodedDataJson: { contains: string } }[];
    };
  };
}

function readRequest({ query, variables }: RequestBody): { source: Source; data: object } {
  // The records the website leaves out, read before any work or assessment is published.
  if (query.includes("PublicCommitmentExclusions")) {
    return { source: "rehearsals", data: { Commitment: [] } };
  }
  if (query.includes("HypercertDetail")) {
    return { source: "certificate", data: { Hypercert: certificate ? [certificate] : [] } };
  }
  if (query.includes("HypercertClaims")) {
    return { source: "claims", data: { HypercertClaim: [CLAIM] } };
  }
  if (query.includes("GetHypercert(")) {
    return { source: "registry", data: { hypercerts: { data: registered } } };
  }
  if (query.includes("GardenHypercerts")) {
    return { source: "certificates", data: { Hypercert: [] } };
  }
  const { where } = variables;
  const gardens = where.recipient?.in ?? [where.recipient?.equals ?? ""];
  const asked = (held: Record<string, number>, fields: (index: number) => unknown[]) =>
    (gardens[0] ? gardens : Object.keys(held)).flatMap((garden) =>
      rows(garden, held[garden] ?? 0, fields)
    );
  if (query.includes("query Assessments")) {
    return {
      source: "assessments",
      data: { attestations: asked(assessments, (index) => [field("title", `Baseline ${index}`)]) },
    };
  }
  if (where.schemaId.equals === getEASConfig(DEFAULT_CHAIN_ID).WORK.uid) {
    return {
      source: "works",
      data: { attestations: asked(works, (index) => [field("title", `Planting ${index}`)]) },
    };
  }
  // A certificate asks for the decisions it bundles by id, and none of them is on record here.
  if (where.id) return { source: "evidence", data: { attestations: [] } };
  return {
    source: "decisions",
    data: {
      attestations: (where.OR ?? []).map(({ decodedDataJson: { contains } }, index) => ({
        ...rows(GARDEN, 1, () => [field("workUID", contains), field("approved", true)])[0],
        id: uid(PERSON, index + 1),
      })),
    },
  };
}

function answerFetch(_url: unknown, init?: RequestInit): Promise<Response> {
  const body = typeof init?.body === "string" ? init.body : "";
  // The connectivity check that follows a failed read: the device itself is online.
  if (!body.includes("query")) return Promise.resolve(new Response(null, { status: 204 }));
  const { source, data } = readRequest(JSON.parse(body) as RequestBody);
  requests.push(source);
  const answer = answers[source];
  if (answer === "never") return new Promise(() => {});
  if (answer === "refused") return Promise.reject(new TypeError("Failed to fetch"));
  return new Promise((resolve) => {
    setTimeout(
      () =>
        resolve(
          new Response(JSON.stringify({ data }), {
            headers: { "Content-Type": "application/json" },
          })
        ),
      answer === "slow" ? SLOW_MS : 0
    );
  });
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Reads every field, as TanStack re-renders only for the ones a caller reads. */
const open = <T extends object>(hook: () => T) =>
  renderHookWithQueryClient(() => ({ ...hook() }), { queryClient });
const sent = (source: Source) => requests.filter((request) => request === source).length;
const listed = (id: string, name: string) =>
  createMockGarden({ id, name, gardeners: [PERSON], stewards: [] });

/** What a page's own refresh does when a visitor comes back to it. */
const refresh = (queryKey: readonly unknown[]) =>
  act(async () => void queryClient.refetchQueries({ queryKey, exact: true }));
/** Lets everything the page read go stale, so the next read goes to the network. */
const leaveForAWhile = () => vi.setSystemTime(Date.now() + 10 * 60_000);

describe("reads on a slow network", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getGardens
      .mockReset()
      .mockResolvedValue([listed(GARDEN, "Ridge"), listed(OTHER_GARDEN, "Creek")]);
    answers = {
      rehearsals: "fast",
      works: "fast",
      decisions: "fast",
      assessments: "fast",
      certificates: "fast",
      certificate: "fast",
      claims: "fast",
      evidence: "fast",
      registry: "fast",
    };
    certificate = indexedCertificate;
    registered = [registeredCertificate];
    works = { [GARDEN]: 3, [OTHER_GARDEN]: 1 };
    assessments = { [GARDEN]: 2, [OTHER_GARDEN]: 1 };
    requests = [];
    vi.mocked(fetch).mockImplementation(answerFetch as typeof fetch);
  });

  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("a garden's page", () => {
    const detailKey = publicKeys.gardenDetail(GARDEN, DEFAULT_CHAIN_ID);

    it("waits out reads that take 10 s, and asks each once", async () => {
      answers.works = "slow";
      answers.assessments = "slow";
      const { result } = open(() => usePublicGardenDetail(GARDEN));

      await wait(SLOW_MS - 100);
      expect(result.current.isLoading).toBe(true);
      expect(result.current.isError).toBe(false);

      await wait(200);
      expect(result.current.data).toMatchObject({
        totalFieldNotes: 3,
        assessmentCount: 2,
        partialData: false,
      });
      await wait(60_000);
      expect([sent("works"), sent("assessments")]).toEqual([1, 1]);
    });

    it.each([
      "works",
      "decisions",
      "assessments",
    ] as const)("keeps what it holds when a refresh cannot read %s, and recovers on the next read", async (source) => {
      const { result } = open(() => usePublicGardenDetail(GARDEN));
      await wait(50);
      const held = result.current.data;
      expect(held).toMatchObject({ totalFieldNotes: 3, assessmentCount: 2, partialData: false });

      works[GARDEN] = 4;
      assessments[GARDEN] = 5;
      answers[source] = "never";
      requests = [];
      await refresh(detailKey);
      await wait(GRAPHQL_TIMEOUT_MS + 500);
      expect(result.current.data).toBe(held);

      await wait(60_000);
      expect(result.current.data).toBe(held);
      expect(result.current.isError).toBe(true);
      // Bounded: one read and its retries, then nothing more on its own.
      const spent = sent(source);
      expect(spent).toBeGreaterThan(1);
      expect(spent).toBeLessThanOrEqual(3);
      await wait(5 * 60_000);
      expect(sent(source)).toBe(spent);

      answers[source] = "slow";
      await act(async () => void result.current.refetch());
      await wait(SLOW_MS - 100);
      expect(result.current.data).toBe(held);
      await wait(200);
      expect(result.current.isError).toBe(false);
      expect(result.current.data).toMatchObject({
        totalFieldNotes: 4,
        assessmentCount: 5,
        partialData: false,
      });
    });

    it("shows what it could read with the rest unavailable, then reads once more by itself", async () => {
      answers.assessments = "never";
      const { result } = open(() => usePublicGardenDetail(GARDEN));
      await wait(GRAPHQL_TIMEOUT_MS + 100);
      expect(result.current.data).toMatchObject({
        totalFieldNotes: 3,
        unavailableSources: { works: false, assessments: true },
      });

      answers.assessments = "slow";
      await wait(1_000 + SLOW_MS);
      expect(result.current.data).toMatchObject({ assessmentCount: 2, partialData: false });
      await wait(5 * 60_000);
      expect(sent("assessments")).toBe(2);
    });

    it("stops after that one more read, still saying the source is unavailable", async () => {
      answers.assessments = "never";
      const { result } = open(() => usePublicGardenDetail(GARDEN));
      await wait(10 * 60_000);

      expect(sent("assessments")).toBe(2);
      expect(result.current.isError).toBe(false);
      expect(result.current.data).toMatchObject({
        totalFieldNotes: 3,
        unavailableSources: { works: false, assessments: true },
      });
    });

    it("stops when that one more read fails too, and keeps what it could read", async () => {
      answers.assessments = "never";
      const { result } = open(() => usePublicGardenDetail(GARDEN));
      await wait(GRAPHQL_TIMEOUT_MS + 100);
      mocks.getGardens.mockClear().mockRejectedValue(new TypeError("Failed to fetch"));

      await wait(10 * 60_000);
      // One read and its two retries.
      expect(mocks.getGardens).toHaveBeenCalledTimes(3);
      expect(result.current.isError).toBe(true);
      expect(result.current.data).toMatchObject({ totalFieldNotes: 3, partialData: true });
    });

    it("never keeps one garden's record under a name that now belongs to another", async () => {
      const { result } = open(() => usePublicGardenDetail("ridge"));
      await wait(50);
      expect(result.current.data?.garden?.id).toBe(GARDEN);

      mocks.getGardens.mockResolvedValue([listed(OTHER_GARDEN, "Ridge")]);
      answers.works = "refused";
      await refresh(publicKeys.gardenDetail("ridge", DEFAULT_CHAIN_ID));
      await wait(50);

      expect(result.current.data?.garden?.id).toBe(OTHER_GARDEN);
      expect(result.current.data).toMatchObject({
        totalFieldNotes: 0,
        assessmentCount: 1,
        unavailableSources: { works: true, assessments: false },
      });
    });
  });

  describe("the garden lists", () => {
    it("reads the work again on a retry, rather than the failure it just had", async () => {
      answers.works = "never";
      const { result } = open(() => usePublicGardens());
      await wait(GAVE_UP_MS - 100);
      expect(result.current.isLoading).toBe(true);
      await wait(200);
      expect(result.current.isError).toBe(true);
      expect(sent("works")).toBe(2);

      answers.works = "slow";
      await act(async () => void result.current.refetch());
      await wait(SLOW_MS + 100);
      expect(result.current.data?.map((garden) => garden.name)).toEqual(["Ridge", "Creek"]);
      expect(sent("works")).toBe(3);
    });

    it("reads undecided work again when asked, and not for each of its own retries", async () => {
      answers.decisions = "never";
      const { result } = open(() => usePublicGardens());
      await wait(GRAPHQL_TIMEOUT_MS + 3_100);
      expect(result.current.isError).toBe(true);
      expect(sent("decisions")).toBe(1);

      await wait(5_000);
      answers.decisions = "slow";
      await act(async () => void result.current.refetch());
      await wait(SLOW_MS + 100);
      expect(result.current.data).toHaveLength(2);
    });
  });

  describe("the public record's totals", () => {
    const statsKey = publicKeys.stats(DEFAULT_CHAIN_ID);
    const totals = { gardenCount: 2, contributorCount: 1, fieldNoteCount: 4, attestationCount: 3 };

    it.each([
      "works",
      "assessments",
    ] as const)("keeps the totals it holds when a refresh cannot read %s, and recovers", async (source) => {
      const { result } = open(() => usePublicStats());
      await wait(50);
      expect(result.current.data).toEqual(totals);

      leaveForAWhile();
      works[GARDEN] = 5;
      answers[source] = "never";
      requests = [];
      await refresh(statsKey);
      await wait(60_000);
      expect(result.current.data).toEqual(totals);
      expect(sent(source)).toBe(2);

      answers[source] = "slow";
      await act(async () => void result.current.refetch());
      await wait(SLOW_MS + 100);
      expect(result.current.data).toEqual({ ...totals, fieldNoteCount: 6 });
      expect(result.current.isError).toBe(false);
    });

    it("gives no total, and no zero, when nothing could be read", async () => {
      answers.works = "never";
      const { result } = open(() => usePublicStats());
      await wait(GAVE_UP_MS - 100);
      expect(result.current.isLoading).toBe(true);
      await wait(200);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.isError).toBe(true);
      expect(result.current.data).toBeUndefined();
    });
  });

  describe("the evidence ledger", () => {
    const evidenceKey = publicKeys.impactEvidence(DEFAULT_CHAIN_ID, 1, 50);
    const openLedger = () => open(() => usePublicImpactEvidence({ pageSize: 50 }));

    it.each([
      "works",
      "assessments",
      "certificates",
    ] as const)("keeps the records it holds when a refresh cannot read %s, and recovers", async (source) => {
      const { result } = openLedger();
      await wait(50);
      const held = result.current.data;
      expect(held).toMatchObject({ status: "ready", totalFetchedRecords: 7 });

      leaveForAWhile();
      works[GARDEN] = 5;
      answers[source] = "never";
      await refresh(evidenceKey);
      await wait(60_000);
      expect(result.current.data).toBe(held);
      expect(result.current.isError).toBe(true);

      answers[source] = "slow";
      await act(async () => void result.current.refetch());
      await wait(2 * SLOW_MS + 100);
      expect(result.current.data).toMatchObject({ status: "ready", totalFetchedRecords: 9 });
    });

    it("is a failed ledger, not an empty one, when no work could be read", async () => {
      answers.works = "never";
      const { result } = openLedger();
      await wait(GAVE_UP_MS + 100);
      expect(result.current.isError).toBe(true);
      expect(result.current.data).toBeUndefined();
    });
  });

  describe("a garden's assessments in the App", () => {
    const openAssessments = (garden = GARDEN) =>
      renderHookWithQueryClient(
        ({ id }: { id: string }) => ({ ...useGardenAssessmentRecords(id, DEFAULT_CHAIN_ID) }),
        { queryClient, initialProps: { id: garden } }
      );

    it("waits out a first read that takes 10 s, and asks once", async () => {
      answers.assessments = "slow";
      const { result } = openAssessments();
      await wait(SLOW_MS - 100);
      expect(result.current.status).toBe("pending");
      await wait(200);
      expect(result.current.status).toBe("success");
      expect(result.current.records).toHaveLength(2);
      expect(sent("assessments")).toBe(1);
    });

    it("says the list could not be read after one retry, and reads it again when asked", async () => {
      answers.assessments = "never";
      const { result } = openAssessments();
      await wait(GAVE_UP_MS - 100);
      expect(result.current.status).toBe("pending");
      await wait(200);
      expect(result.current.status).toBe("error");
      expect(sent("assessments")).toBe(2);

      answers.assessments = "slow";
      await act(async () => void result.current.refetch());
      await wait(50);
      expect(result.current.isFetching).toBe(true);
      await wait(SLOW_MS);
      expect(result.current.status).toBe("success");
      expect(result.current.records).toHaveLength(2);
    });

    it("keeps the last read through a failed refresh, says so, and clears it on the next", async () => {
      const { result } = openAssessments();
      await wait(50);
      const held = result.current.records;
      expect(held).toHaveLength(2);

      assessments[GARDEN] = 3;
      answers.assessments = "never";
      await act(async () => void result.current.refetch());
      await wait(GAVE_UP_MS + 100);
      expect(result.current.records).toBe(held);
      expect(result.current.status).toBe("success");
      expect(result.current.refreshFailed).toBe(true);

      answers.assessments = "slow";
      await act(async () => void result.current.refetch());
      await wait(SLOW_MS + 100);
      expect(result.current.refreshFailed).toBe(false);
      expect(result.current.records).toHaveLength(3);
    });

    it("never lists one garden's assessments while another's are slow", async () => {
      const { result, rerender } = openAssessments();
      await wait(50);
      answers.assessments = "slow";
      rerender({ id: OTHER_GARDEN });
      await wait(SLOW_MS - 100);
      expect(result.current.status).toBe("pending");
      expect(result.current.records).toEqual([]);
      await wait(200);
      expect(result.current.records).toHaveLength(1);
    });
  });

  describe("a hypercert's page", () => {
    const openCertificate = () => open(() => useHypercerts({ hypercertId: CERTIFICATE }));
    const again = (result: { current: ReturnType<typeof useHypercerts> }) =>
      act(async () => void result.current.refetch());

    it("waits out a first read that takes 10 s, and asks once", async () => {
      answers.certificate = "slow";
      const { result } = openCertificate();
      await wait(SLOW_MS - 100);
      expect(result.current.isLoading).toBe(true);
      await wait(200);
      expect(result.current.hypercert).toMatchObject({ attestationCount: 2, claimedUnits: 40n });
      expect(result.current.hypercert?.allowlistEntries).toHaveLength(1);
      expect(sent("certificate")).toBe(1);
    });

    it.each([
      "certificate",
      "claims",
      "evidence",
    ] as const)("keeps the certificate it holds when a refresh cannot read its %s, and recovers", async (source) => {
      const { result } = openCertificate();
      await wait(50);

      answers[source] = "never";
      requests = [];
      await again(result);
      await wait(2 * 60_000);
      expect(result.current.hypercert).toMatchObject({ attestationCount: 2, claimedUnits: 40n });
      expect(result.current.hypercert?.allowlistEntries).toHaveLength(1);
      expect(result.current.hasError).toBe(true);
      expect(sent(source)).toBe(2);

      certificate = { ...indexedCertificate, attestationCount: 3 };
      answers[source] = "slow";
      await again(result);
      await wait(SLOW_MS + 100);
      expect(result.current.hypercert?.attestationCount).toBe(3);
      expect(result.current.hasError).toBe(false);
    });

    it("shows what the registry knows when the indexer cannot be read, and fills in the rest later", async () => {
      answers.certificate = "never";
      const { result } = openCertificate();
      await wait(GRAPHQL_TIMEOUT_MS + 100);
      expect(result.current.hypercert).toMatchObject({ title: "Ridge planting", totalUnits: 100n });
      // Not zero and not none: nobody has answered for these.
      expect(result.current.hypercert?.attestationCount).toBeUndefined();
      expect(result.current.hypercert?.allowlistEntries).toBeUndefined();
      expect(result.current.evidenceUnread).toBe(true);

      answers.certificate = "slow";
      await again(result);
      await wait(SLOW_MS + 100);
      expect(result.current.hypercert).toMatchObject({ attestationCount: 2, claimedUnits: 40n });
      expect(result.current.hypercert?.allowlistEntries).toHaveLength(1);
      expect(result.current.evidenceUnread).toBe(false);
    });

    it("is a failed read, not a missing certificate, when neither service answers", async () => {
      answers.certificate = "refused";
      answers.registry = "refused";
      const { result } = openCertificate();
      await wait(60_000);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.hypercert).toBeNull();
      expect(result.current.hasError).toBe(true);
    });

    it("is a missing certificate when both services answer that they have none", async () => {
      certificate = undefined;
      registered = [];
      const { result } = openCertificate();
      await wait(60_000);
      expect(result.current.hypercert).toBeNull();
      expect(result.current.hasError).toBe(false);
    });
  });

  it("shares each attempt's work read between the reads on one page", async () => {
    answers.works = "never";
    open(() => [usePublicStats(), usePublicGardens(), usePublicImpactEvidence()]);
    await wait(60_000);
    expect(sent("works")).toBe(2);
  });
});
