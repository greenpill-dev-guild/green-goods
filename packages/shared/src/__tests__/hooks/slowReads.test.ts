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
import { usePublicGardenHypercerts } from "../../hooks/public/usePublicGardenHypercerts";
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

const mocks = vi.hoisted(() => ({
  getGardens: vi.fn(),
  /** Gardens the curated lists hide: from everything, and from the public lists only. */
  hidden: new Set<string>(),
  unlisted: new Set<string>(),
}));

vi.mock("../../modules/data/greengoods", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGardens: mocks.getGardens,
  getActions: async () => [],
}));

vi.mock("../../config/garden-visibility", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/garden-visibility")>();
  type Garden = Parameters<typeof actual.isGardenPubliclyReachable>[0];
  const reachable = (garden: Garden) =>
    !mocks.hidden.has(garden.id) && actual.isGardenPubliclyReachable(garden);
  return {
    ...actual,
    isGardenPubliclyReachable: reachable,
    isGardenUnlisted: (garden: Garden) => mocks.unlisted.has(garden.id),
    isGardenPubliclyVisible: (garden: Garden) =>
      reachable(garden) && !mocks.unlisted.has(garden.id),
  };
});

// Production keeps its rehearsals on Arbitrum. One here makes each read ask what is excluded.
vi.mock("../../config/public-record-visibility", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  publicRehearsalCycles: () => [{ chainId: 11155111, poolId: 1n, cycleId: 1n }],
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
/** The certificates a garden lists in the evidence ledger. */
let certificates: Record<string, Record<string, unknown>[]>;
/** The records a rehearsal is linked to, which the website leaves out, and the works turned down. */
let excluded: { works: string[]; assessments: string[] };
let rejected: string[];
/** A work whose decision cannot be read, with the batch it is asked for in. */
let undecidable: string | undefined;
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
    gardenId?: string;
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
    const linked = [
      { id: "rehearsal-1", workUIDs: excluded.works, assessmentUID: null },
      ...excluded.assessments.map((assessmentUID, index) => ({
        id: `rehearsal-${index + 2}`,
        workUIDs: [],
        assessmentUID,
      })),
    ];
    const any = excluded.works.length + excluded.assessments.length > 0;
    return { source: "rehearsals", data: { Commitment: any ? linked : [] } };
  }
  if (query.includes("PublicRehearsalWorkHistory")) {
    return { source: "rehearsals", data: { CommitmentEvent: [] } };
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
    return {
      source: "certificates",
      data: { Hypercert: certificates[variables.gardenId ?? ""] ?? [] },
    };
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
      // A work turned down keeps its first approval; the later decision is the one that stands.
      attestations: (where.OR ?? []).flatMap(({ decodedDataJson: { contains } }, index) =>
        (rejected.includes(contains) ? [true, false] : [true]).map((approved, later) => ({
          ...rows(GARDEN, 1, () => [field("workUID", contains), field("approved", approved)])[0],
          id: uid(PERSON, 2 * index + later + 1),
          timeCreated: 1_760_001_000 + later,
        }))
      ),
    },
  };
}

function answerFetch(_url: unknown, init?: RequestInit): Promise<Response> {
  const body = typeof init?.body === "string" ? init.body : "";
  // The connectivity check that follows a failed read: the device itself is online.
  if (!body.includes("query")) return Promise.resolve(new Response(null, { status: 204 }));
  const { source, data } = readRequest(JSON.parse(body) as RequestBody);
  requests.push(source);
  const answer = undecidable && body.includes(undecidable) ? "refused" : answers[source];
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

/** The same certificate, as a garden lists it. */
const certified = {
  ...indexedCertificate,
  metadataUri: "ipfs://certificate",
  commitmentEntityIds: [] as string[] | undefined,
};
const BUNDLED_WORK = indexedCertificate.attestationUIDs[0]!;
const certificateCases: [string, string, string[], Partial<typeof certified>, number][] = [
  ["keeps", "only other work was excluded", [uid(OTHER_GARDEN, 9)], {}, 1],
  ["takes off", "work it bundles was excluded", [BUNDLED_WORK], {}, 0],
  [
    "takes off",
    "a promise it bundles was excluded",
    [uid(OTHER_GARDEN, 9)],
    { commitmentEntityIds: ["rehearsal-1"] },
    0,
  ],
  ["takes off", "it does not say what it bundles", [], { commitmentEntityIds: undefined }, 0],
];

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
    certificates = {};
    excluded = { works: [], assessments: [] };
    rejected = [];
    undecidable = undefined;
    mocks.hidden.clear();
    mocks.unlisted.clear();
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
      "assessments",
    ] as const)("keeps what it holds when a refresh cannot read %s, and recovers on the next read", async (source) => {
      const { result } = open(() => usePublicGardenDetail(GARDEN));
      await wait(50);
      const held = result.current.data;
      expect(held).toMatchObject({ totalFieldNotes: 3, assessmentCount: 2, partialData: false });

      works[GARDEN] = 4;
      assessments[GARDEN] = 5;
      // The source that did not answer keeps what it held; the one that did is shown as it is now.
      const kept = {
        ...(source === "works"
          ? { fieldNotes: held?.fieldNotes, totalFieldNotes: 3, assessmentCount: 5 }
          : { totalFieldNotes: 4, assessmentCount: 2 }),
        partialData: false,
      };
      answers[source] = "never";
      requests = [];
      await refresh(detailKey);
      await wait(GRAPHQL_TIMEOUT_MS + 500);
      expect(result.current.data).toMatchObject(kept);

      await wait(60_000);
      expect(result.current.data).toMatchObject(kept);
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
      expect(result.current.data).toMatchObject(kept);
      await wait(200);
      expect(result.current.isError).toBe(false);
      expect(result.current.data).toMatchObject({
        totalFieldNotes: 4,
        assessmentCount: 5,
        partialData: false,
      });
    });

    /** Opens the page, changes the world, and refreshes until the read has given up. */
    const refreshAfter = async (change: () => void) => {
      const page = open(() => usePublicGardenDetail(GARDEN));
      await wait(50);
      expect(page.result.current.data).toMatchObject({ totalFieldNotes: 3, assessmentCount: 2 });
      change();
      await refresh(detailKey);
      await wait(2 * 60_000);
      return page.result;
    };
    const noteIds = (result: { current: ReturnType<typeof usePublicGardenDetail> }) =>
      result.current.data?.fieldNotes.map((note) => note.id).sort();

    it.each([
      "works",
      "assessments",
    ] as const)("takes off what was excluded or turned down since, when a refresh cannot read %s", async (source) => {
      const result = await refreshAfter(() => {
        answers[source] = "refused";
        excluded = { works: [uid(GARDEN, 1)], assessments: [uid(GARDEN, 2)] };
        rejected = [uid(GARDEN, 2)];
      });

      expect(noteIds(result)).toEqual([uid(GARDEN, 3)]);
      expect(result.current.data).toMatchObject({
        totalFieldNotes: 1,
        assessmentCount: 1,
        partialData: false,
        unavailableSources: { works: false, assessments: false },
      });
      expect(result.current.isError).toBe(true);
    });

    it("keeps a turned-down work off the page when the retry cannot read the garden list", async () => {
      const { result } = open(() => usePublicGardenDetail(GARDEN));
      await wait(50);
      rejected = [uid(GARDEN, 2)];
      answers.assessments = "refused";
      await refresh(detailKey);
      await wait(50);
      expect(noteIds(result)).toEqual([uid(GARDEN, 1), uid(GARDEN, 3)]);

      mocks.getGardens.mockRejectedValue(new TypeError("Failed to fetch"));
      await wait(1_500);
      expect(mocks.getGardens).toHaveBeenCalledTimes(3);
      expect(result.current.isError).toBe(false);
      expect(noteIds(result)).toEqual([uid(GARDEN, 1), uid(GARDEN, 3)]);

      await wait(10_000);
      expect(result.current.isError).toBe(true);
      expect(result.current.data).toBeUndefined();
    });

    it("holds back entries whose approval cannot be read, and keeps the rest", async () => {
      const result = await refreshAfter(() => {
        answers.decisions = "never";
      });

      expect(result.current.data).toMatchObject({
        garden: { id: GARDEN },
        fieldNotes: [],
        assessmentCount: 2,
        partialData: true,
        unavailableSources: { works: true, assessments: false },
      });
      expect(result.current.isError).toBe(true);
    });

    it("holds back every record when what is excluded cannot be read, and brings them back", async () => {
      const result = await refreshAfter(() => {
        answers.rehearsals = "refused";
      });

      expect(result.current.data).toMatchObject({
        garden: { id: GARDEN },
        fieldNotes: [],
        assessmentCount: 0,
        unavailableSources: { works: true, assessments: true },
      });

      answers.rehearsals = "fast";
      await act(async () => void result.current.refetch());
      await wait(50);
      expect(result.current.isError).toBe(false);
      expect(result.current.data).toMatchObject({ totalFieldNotes: 3, assessmentCount: 2 });
    });

    it("says a garden has left the public lists, even when its refresh fails", async () => {
      const result = await refreshAfter(() => {
        mocks.unlisted.add(GARDEN);
        answers.assessments = "refused";
      });
      expect(result.current.data).toMatchObject({ unlisted: true, totalFieldNotes: 3 });
    });

    it("has no page for a garden hidden since, whatever else fails", async () => {
      const result = await refreshAfter(() => {
        mocks.hidden.add(GARDEN);
        answers.works = "refused";
        answers.assessments = "refused";
      });
      expect(result.current.data).toMatchObject({ garden: null, fieldNotes: [] });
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

    it("stops when the garden list cannot be read, and shows nothing it cannot confirm", async () => {
      answers.assessments = "never";
      const { result } = open(() => usePublicGardenDetail(GARDEN));
      await wait(GRAPHQL_TIMEOUT_MS + 100);
      mocks.getGardens.mockClear().mockRejectedValue(new TypeError("Failed to fetch"));

      await wait(10 * 60_000);
      // One read and its two retries.
      expect(mocks.getGardens).toHaveBeenCalledTimes(3);
      expect(result.current.isError).toBe(true);
      expect(result.current.data).toBeUndefined();

      mocks.getGardens.mockResolvedValue([listed(GARDEN, "Ridge")]);
      answers.assessments = "fast";
      await act(async () => void result.current.refetch());
      await wait(50);
      expect(result.current.data).toMatchObject({ totalFieldNotes: 3, assessmentCount: 2 });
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

  describe("a garden's certificates on its page", () => {
    const openCertificates = async () => {
      const { result } = open(() =>
        usePublicGardenHypercerts({ gardenId: GARDEN, chainId: DEFAULT_CHAIN_ID })
      );
      await wait(50);
      expect(result.current.hypercerts).toHaveLength(1);
      return result;
    };

    it.each(
      certificateCases
    )("%s a certificate it cannot read again when %s", async (_result, _case, excludedWorks, bundled, count) => {
      certificates = { [GARDEN]: [{ ...certified, ...bundled }] };
      const result = await openCertificates();
      excluded = { works: excludedWorks, assessments: [] };
      answers.certificates = "refused";
      await act(async () => void result.current.refetch());
      await wait(60_000);
      expect(result.current.hypercerts).toHaveLength(count);
      expect(result.current.hasError).toBe(true);
    });

    it("keeps an excluded one off the page when the retry cannot read what is excluded", async () => {
      certificates = { [GARDEN]: [certified] };
      const result = await openCertificates();
      excluded = { works: [BUNDLED_WORK], assessments: [] };
      answers.certificates = "refused";
      await act(async () => void result.current.refetch());
      await wait(50);
      expect(result.current.hypercerts).toEqual([]);

      answers.rehearsals = "refused";
      for (let waited = 0; waited < 10_000; waited += 250) {
        await wait(250);
        expect(result.current.hypercerts).toEqual([]);
      }
      expect(result.current.hasError).toBe(true);
    });

    it("keeps none when what is excluded cannot be read, and brings them back", async () => {
      certificates = { [GARDEN]: [certified] };
      const result = await openCertificates();
      answers.rehearsals = "refused";
      await act(async () => void result.current.refetch());
      await wait(60_000);
      expect(result.current.hypercerts).toEqual([]);
      expect(result.current.hasError).toBe(true);

      answers.rehearsals = "fast";
      await act(async () => void result.current.refetch());
      await wait(50);
      expect(result.current.hypercerts).toHaveLength(1);
      expect(result.current.hasError).toBe(false);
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
      expect(result.current.data).toMatchObject(totals);

      leaveForAWhile();
      works[GARDEN] = 5;
      answers[source] = "never";
      requests = [];
      await refresh(statsKey);
      await wait(60_000);
      // Each source that answered counts as it answered: two more works, when they could be read.
      expect(result.current.data).toMatchObject({
        ...totals,
        fieldNoteCount: source === "works" ? 4 : 6,
      });
      expect(result.current.isError).toBe(true);
      expect(sent(source)).toBe(2);

      answers[source] = "slow";
      await act(async () => void result.current.refetch());
      await wait(SLOW_MS + 100);
      expect(result.current.data).toMatchObject({ ...totals, fieldNoteCount: 6 });
      expect(result.current.isError).toBe(false);
    });

    /** Opens the totals, changes the world, and refreshes until the read has given up. */
    const refreshAfter = async (change: () => void) => {
      const { result } = open(() => usePublicStats());
      await wait(50);
      expect(result.current.data).toMatchObject(totals);
      leaveForAWhile();
      change();
      await refresh(statsKey);
      await wait(2 * 60_000);
      expect(result.current.isError).toBe(true);
      return result.current.data;
    };

    it.each([
      "works",
      "assessments",
    ] as const)("stops counting a garden hidden since, when a refresh cannot read %s", async (source) => {
      const data = await refreshAfter(() => {
        mocks.unlisted.add(OTHER_GARDEN);
        answers[source] = "refused";
      });
      expect(data).toMatchObject({ gardenCount: 1, fieldNoteCount: 3, attestationCount: 2 });
    });

    it.each([
      "works",
      "assessments",
    ] as const)("stops counting what was excluded or turned down since, when a refresh cannot read %s", async (source) => {
      const data = await refreshAfter(() => {
        excluded = { works: [uid(GARDEN, 1)], assessments: [uid(GARDEN, 1)] };
        rejected = [uid(OTHER_GARDEN, 1)];
        answers[source] = "refused";
      });
      // The other garden's only work was turned down, so the garden is no longer listed either.
      expect(data).toMatchObject({ gardenCount: 1, fieldNoteCount: 2, attestationCount: 1 });
    });

    it.each([
      ["the garden list", () => mocks.getGardens.mockRejectedValue(new TypeError("offline"))],
      ["an approval", () => void (answers.decisions = "refused")],
      ["what is excluded", () => void (answers.rehearsals = "refused")],
    ])("gives no total when a refresh cannot read %s", async (_read, change) => {
      expect(await refreshAfter(change)).toBeUndefined();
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
      expect(result.current.data).toEqual(held);
      expect(result.current.isError).toBe(true);

      answers[source] = "slow";
      await act(async () => void result.current.refetch());
      await wait(2 * SLOW_MS + 100);
      expect(result.current.data).toMatchObject({ status: "ready", totalFetchedRecords: 9 });
    });

    /** Opens the ledger, changes the world, and refreshes until the read has given up. */
    const refreshAfter = async (change: () => void) => {
      const { result } = openLedger();
      await wait(50);
      expect(result.current.data?.status).toBe("ready");
      leaveForAWhile();
      change();
      await refresh(evidenceKey);
      await wait(2 * 60_000);
      expect(result.current.isError).toBe(true);
      return result.current.data;
    };
    const ids = (data: Awaited<ReturnType<typeof refreshAfter>>) =>
      data?.records.map((record) => record.id).sort();
    it.each([
      "works",
      "assessments",
      "certificates",
    ] as const)("takes a garden's records off once it is hidden, when a refresh cannot read %s", async (source) => {
      certificates = { [GARDEN]: [certified], [OTHER_GARDEN]: [{ ...certified, id: "other" }] };
      const data = await refreshAfter(() => {
        mocks.unlisted.add(OTHER_GARDEN);
        answers[source] = "refused";
      });

      expect(new Set(data?.records.map((record) => record.gardenId))).toEqual(new Set([GARDEN]));
      expect(data).toMatchObject({ totalFetchedRecords: 6, certificateCount: 1 });
    });

    it.each([
      "works",
      "assessments",
      "certificates",
    ] as const)("takes off what was excluded or turned down since, when a refresh cannot read %s", async (source) => {
      const data = await refreshAfter(() => {
        excluded = { works: [uid(GARDEN, 1)], assessments: [uid(GARDEN, 2)] };
        rejected = [uid(GARDEN, 2), uid(OTHER_GARDEN, 1)];
        answers[source] = "refused";
      });
      // The other garden's only work was turned down, so nothing else of that garden is public.
      expect(ids(data)).toEqual([`assessment:${uid(GARDEN, 1)}`, `work:${uid(GARDEN, 3)}`]);
    });

    it.each(
      certificateCases
    )("%s a certificate it cannot read again when %s", async (_result, _case, excludedWorks, bundled, count) => {
      certificates = { [GARDEN]: [{ ...certified, ...bundled }] };
      const data = await refreshAfter(() => {
        excluded = { works: excludedWorks, assessments: [] };
        answers.certificates = "refused";
      });
      expect(data?.records.filter((record) => record.kind === "certificate")).toHaveLength(count);
      expect(data?.records.filter((record) => record.kind === "work")).toHaveLength(4);
    });

    it.each([
      ["the garden list", () => mocks.getGardens.mockRejectedValue(new TypeError("offline"))],
      ["an approval", () => void (answers.decisions = "refused")],
      ["what is excluded", () => void (answers.rehearsals = "refused")],
    ])("keeps no record when a refresh cannot read %s", async (_read, change) => {
      expect(await refreshAfter(change)).toBeUndefined();
    });

    it("does not bring a hidden garden back while another page of the ledger loads", async () => {
      const { result, rerender } = renderHookWithQueryClient(
        ({ page }: { page: number }) => ({ ...usePublicImpactEvidence({ page, pageSize: 50 }) }),
        { queryClient, initialProps: { page: 1 } }
      );
      await wait(50);
      leaveForAWhile();
      mocks.unlisted.add(OTHER_GARDEN);
      answers.assessments = "refused";
      await refresh(evidenceKey);
      await wait(60_000);

      answers.works = "slow";
      leaveForAWhile();
      rerender({ page: 2 });
      expect(result.current.isPlaceholderData).toBe(true);
      expect(new Set(result.current.data?.records.map((record) => record.gardenId))).toEqual(
        new Set([GARDEN])
      );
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

  // The approved work a page reads stays in the cache for minutes. These refreshes come while it is
  // still fresh there, so what each knows of an approval is what it asked for itself.
  describe("an approval that changed moments after the page read it", () => {
    const pages = {
      totals: {
        key: publicKeys.stats(DEFAULT_CHAIN_ID),
        use: () => usePublicStats(),
      },
      ledger: {
        key: publicKeys.impactEvidence(DEFAULT_CHAIN_ID, 1, 50),
        use: () => usePublicImpactEvidence({ pageSize: 50 }),
      },
    };
    type Page = keyof typeof pages;
    /** The public works a page shows: how many for the totals, which ones for the ledger. */
    const shownWork = (data: object | undefined) => {
      if (!data) return undefined;
      if ("fieldNoteCount" in data) return data.fieldNoteCount;
      const { records } = data as { records: { id: string; kind: string }[] };
      return records
        .filter((record) => record.kind === "work")
        .map((record) => record.id)
        .sort();
    };
    const everyWork = [uid(GARDEN, 1), uid(GARDEN, 2), uid(GARDEN, 3), uid(OTHER_GARDEN, 1)];
    const expected = (page: Page, ids: string[]) =>
      page === "totals" ? ids.length : ids.map((id) => `work:${id}`).sort();

    const openPage = async (page: Page) => {
      const { result } = open(pages[page].use as () => { data: object | undefined });
      await wait(50);
      expect(shownWork(result.current.data)).toEqual(expected(page, everyWork));
      requests = [];
      return result as { current: { data: object | undefined; isError: boolean } };
    };
    const refreshAtOnce = async (page: Page) => {
      await refresh(pages[page].key);
      await wait(60_000);
    };

    const lostSources: [Page, Source | "nothing"][] = [
      ["totals", "nothing"],
      ["totals", "assessments"],
      ["ledger", "nothing"],
      ["ledger", "assessments"],
      ["ledger", "certificates"],
    ];

    it.each(
      lostSources
    )("leaves the %s at the next refresh when a work is turned down, with %s refused", async (page, lost) => {
      const result = await openPage(page);
      rejected = [uid(GARDEN, 2)];
      if (lost !== "nothing") answers[lost] = "refused";
      await refresh(pages[page].key);
      // The first attempt is enough; it does not wait for the retries.
      await wait(50);
      const left = expected(
        page,
        everyWork.filter((id) => id !== uid(GARDEN, 2))
      );
      expect(shownWork(result.current.data)).toEqual(left);

      await wait(60_000);
      expect(shownWork(result.current.data)).toEqual(left);
      expect(result.current.isError).toBe(lost !== "nothing");
      // The works themselves cannot be withdrawn, so only their approvals are read again.
      expect(sent("works")).toBe(0);
    });

    it.each(
      lostSources
    )("keeps every work of the %s that is still approved, with %s refused", async (page, lost) => {
      const result = await openPage(page);
      const held = result.current.data;
      if (lost !== "nothing") answers[lost] = "refused";
      await refreshAtOnce(page);

      expect(result.current.data).toEqual(held);
      expect(result.current.isError).toBe(lost !== "nothing");
    });

    it.each([
      "totals",
      "ledger",
    ] as const)("brings a work back to the %s once it is approved again", async (page) => {
      const result = await openPage(page);
      rejected = [uid(GARDEN, 2)];
      await refreshAtOnce(page);
      expect(shownWork(result.current.data)).toEqual(
        expected(
          page,
          everyWork.filter((id) => id !== uid(GARDEN, 2))
        )
      );

      rejected = [];
      await refreshAtOnce(page);
      expect(shownWork(result.current.data)).toEqual(expected(page, everyWork));
      expect(result.current.isError).toBe(false);
    });

    it.each([
      "totals",
      "ledger",
    ] as const)("shows none of the %s when the approvals cannot be read again", async (page) => {
      const result = await openPage(page);
      answers.decisions = "refused";
      await refreshAtOnce(page);
      expect(result.current.data).toBeUndefined();
      expect(result.current.isError).toBe(true);

      answers.decisions = "fast";
      await refreshAtOnce(page);
      expect(shownWork(result.current.data)).toEqual(expected(page, everyWork));
      expect(result.current.isError).toBe(false);
    });

    it("holds back only the ledger's entries whose approval cannot be read again", async () => {
      // Approvals are asked for 50 works at a time, so these take two requests.
      works = { [GARDEN]: 50, [OTHER_GARDEN]: 1 };
      const { result } = open(() => usePublicImpactEvidence({ pageSize: 100 }));
      await wait(50);
      expect(shownWork(result.current.data)).toHaveLength(51);

      undecidable = uid(OTHER_GARDEN, 1);
      await refresh(publicKeys.impactEvidence(DEFAULT_CHAIN_ID, 1, 100));
      await wait(60_000);
      expect(shownWork(result.current.data)).toEqual(
        Array.from({ length: 50 }, (_, index) => `work:${uid(GARDEN, index + 1)}`)
      );
      expect(result.current.isError).toBe(true);
    });

    it.each([
      "totals",
      "ledger",
    ] as const)("keeps a turned-down work off the %s when the retry cannot read the approvals", async (page) => {
      const result = await openPage(page);
      rejected = [uid(GARDEN, 2)];
      answers.assessments = "refused";
      await refresh(pages[page].key);
      await wait(50);
      const left = everyWork.filter((id) => id !== uid(GARDEN, 2));
      expect(shownWork(result.current.data)).toEqual(expected(page, left));

      answers.decisions = "refused";
      const shown: unknown[] = [];
      for (let waited = 0; waited < 10_000; waited += 250) {
        await wait(250);
        shown.push(shownWork(result.current.data));
      }
      expect(shown).not.toContainEqual(expected(page, everyWork));
      expect(shown.at(-1)).toBeUndefined();
      expect(result.current.isError).toBe(true);
    });

    it("does not count, on a page opened next, a work turned down since the last page", async () => {
      const gardens = open(() => usePublicGardens());
      await wait(50);
      expect(gardens.result.current.data).toHaveLength(2);

      rejected = [uid(OTHER_GARDEN, 1)];
      const { result } = open(() => usePublicStats());
      await wait(50);
      expect(result.current.data).toMatchObject({ gardenCount: 1, fieldNoteCount: 3 });
    });

    it.each([
      ["the cached work", () => {}],
      ["the work it last read, when it cannot read it again", leaveForAWhile],
    ])("asks once for the approvals of %s, for every read on the page", async (_case, pass) => {
      await openPage("totals");
      await openPage("ledger");
      pass();
      answers.works = "refused";
      answers.decisions = "slow";
      requests = [];
      await refresh(pages.totals.key);
      await refresh(pages.ledger.key);
      await wait(SLOW_MS - 100);
      expect(sent("decisions")).toBe(1);
    });
  });

  it("shares each attempt's work read between the reads on one page", async () => {
    answers.works = "never";
    open(() => [usePublicStats(), usePublicGardens(), usePublicImpactEvidence()]);
    await wait(60_000);
    expect(sent("works")).toBe(2);
  });
});
