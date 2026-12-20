import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getOntologyManifestVersion,
  getOntologyChainMaturity,
  getOntologyMaturity,
  getOntologyPackVersion,
  getOntologyPublication,
  getOntologyRecordTerm,
  getOntologyRelationships,
  getOntologySafeClaims,
  getOntologyStatus,
  getOntologySurfaces,
  getOntologyTerm,
  listOntologyTerms,
} from "@green-goods/shared/ontology/query";
import manifest from "../../ontology/agent-manifest.generated.json";

const MANIFEST = "../../ontology/agent-manifest.generated.json";

describe("ontology query seam", () => {
  afterEach(() => {
    vi.doUnmock(MANIFEST);
    vi.resetModules();
  });

  it("reads a record's term by its exact id, whatever kind the term is now", () => {
    expect(getOntologyRecordTerm("work")).toMatchObject({
      kind: "current",
      term: { ref: "entity:work" },
    });
    expect(getOntologyRecordTerm("audience")).toMatchObject({
      kind: "current",
      term: { ref: "declared:audience" },
    });
    // A name, an alias or a ref is not what a record stores.
    for (const id of ["Work", "Impact Certificate", "entity:work", "never-a-term"]) {
      expect(getOntologyRecordTerm(id)).toEqual({ kind: "unknown" });
    }
  });

  it("reads an old record with its retired term's own meaning, never its replacement's", async () => {
    const replacement = {
      ...manifest.terms.find((term) => term.id === "story"),
      ref: "declared:field-account",
      id: "field-account",
      canonical: "Testimony",
      definition: "What the new word means.",
    };
    const retired = {
      id: "testimony",
      canonical: "Testimony",
      definition: "What the old word meant.",
      members: [{ id: "spoken", display: "Spoken" }],
      retired_members: [
        { id: "sung", display: "Sung", retired_in: "2.0.0", replaced_by: "spoken" },
      ],
      retired_in: "2.1.0",
      replaced_by: "field-account",
    };
    vi.resetModules();
    vi.doMock(MANIFEST, () => ({
      default: {
        ...manifest,
        terms: [...manifest.terms, replacement],
        retired_terms: [retired],
      },
    }));
    const pack = await import("@green-goods/shared/ontology/query");
    expect(pack.getOntologyRecordTerm("testimony")).toEqual({ kind: "retired", term: retired });
    expect(pack.getOntologyRecordTerm("field-account")).toMatchObject({ kind: "current" });
    expect(pack.listOntologyTerms().map((term) => term.id)).not.toContain("testimony");
    // Someone asking about the word today gets the term in use.
    expect(pack.getOntologyTerm("Testimony")?.id).toBe("field-account");
  });

  it("says which records may be published, and reads a missing or unknown answer as never", async () => {
    // Adding a term here opens its records to publication, so the maintainer decides it.
    expect(
      listOntologyTerms()
        .map((term) => term.id)
        .filter((id) => getOntologyPublication(id) === "with-approval")
        .sort()
    ).toEqual(["assessment", "evidence", "place", "region", "report", "work", "work-approval"]);
    expect(getOntologyPublication("impact-claim")).toBe("undecided");
    for (const id of ["story-consent", "consent-scope", "reuse-status", "attribution"]) {
      expect(getOntologyTerm(id)?.publication).toBe("never");
    }
    // A record stores an exact id, so a name is as unknown as a made-up word.
    for (const id of ["Work", "entity:work", "never-a-term"]) {
      expect(getOntologyPublication(id)).toBe("never");
    }

    const { publication: _publication, ...unmarked } = manifest.terms[0];
    vi.resetModules();
    vi.doMock(MANIFEST, () => ({
      default: {
        ...manifest,
        terms: [
          { ...unmarked, id: "unmarked" },
          { ...unmarked, id: "newer", publication: "with-a-vote" },
        ],
        retired_terms: [{ id: "old", canonical: "Old", definition: "An old word." }],
      },
    }));
    const pack = await import("@green-goods/shared/ontology/query");
    for (const id of ["unmarked", "newer", "old"]) {
      expect(pack.getOntologyPublication(id)).toBe("never");
    }
  });

  it("points each publishable term at a record type in the pinned Hypercerts lexicon", () => {
    expect(manifest.outside_vocabularies).toContainEqual(
      expect.objectContaining({ id: "hypercerts-lexicon", version: "2.1.0" })
    );
    const unmapped = listOntologyTerms().filter(
      (term) =>
        getOntologyPublication(term.id) === "with-approval" &&
        !term.outside_matches?.some((match) => match.vocabulary === "hypercerts-lexicon")
    );
    expect(unmapped).toEqual([]);
  });

  it("resolves canonical ids, refs, display names, and aliases", () => {
    expect(getOntologyTerm("work")?.ref).toBe("entity:work");
    expect(getOntologyTerm("entity:work")?.canonical).toBe("Work");
    expect(getOntologyTerm("Impact Certificate")?.id).toBe("hypercert");
    expect(getOntologyTerm("not-a-term")).toBeUndefined();
    expect(getOntologyTerm("My garden roles")?.ref).toBe("declared:app-member-roles");
  });

  it("tells an agent which surfaces a term belongs on", () => {
    expect(getOntologySurfaces("Work")).toContain("agent");
    expect(getOntologySurfaces("Commitment Payout Plan")).not.toContain("agent");
    expect(getOntologySurfaces("Work Approval")).toEqual(["admin", "client", "public", "docs"]);
    expect(getOntologySurfaces("Need")).toEqual(["admin", "client", "public", "docs"]);
    expect(getOntologySurfaces("Commitment")).toEqual(["admin", "client", "docs"]);
    expect(getOntologySurfaces("Commitment Contributor")).toEqual(["admin", "client", "docs"]);
    expect(getOntologySurfaces("not-a-term")).toEqual([]);
    expect(getOntologySurfaces("Story")).toEqual([]);
  });

  it("keeps protocol deployment separate from product availability", () => {
    expect(getOntologyMaturity("entity:commitment-series")?.deployment).toBe("deployed");
    expect(getOntologyMaturity("entity:commitment-series")?.availability).toBe(
      "deployed-not-available"
    );
  });

  it("reports released coordination and G$ rewards with their limit", () => {
    expect(getOntologyMaturity("Commitment")?.deployment).toBe("deployed");
    expect(getOntologyMaturity("Commitment")?.availability).toBe("available");
    expect(getOntologySafeClaims("Commitment")[0]?.safe_wording).toContain(
      "a promise can carry a G$ reward"
    );
    expect(getOntologySafeClaims("Commitment")[0]?.safe_wording).toContain(
      "No member payout has been sent yet"
    );
    expect(getOntologyMaturity("Commitment Payout Plan")?.availability).toBe("available");
    expect(getOntologyMaturity("entity:commitment-series")?.availability).toBe(
      "deployed-not-available"
    );
    expect(getOntologyChainMaturity("entity:commitment-pool", 42161)?.availability).toBe(
      "available"
    );
    expect(getOntologyChainMaturity("entity:commitment-pool", 11155111)?.deployment).toBe(
      "not-deployed"
    );
  });

  it("returns declared relationships and manifest metadata", () => {
    expect(getOntologyRelationships("Need")).toEqual(
      expect.arrayContaining([expect.objectContaining({ to: "garden", kind: "raised-in" })])
    );
    expect(listOntologyTerms().length).toBeGreaterThan(20);
    // The exact date is owned by the sidecar and locked byte-for-byte by
    // `bun run check --only ontology`; pinning the literal here only churns the test.
    expect(getOntologyManifestVersion()).toEqual({
      version: 1,
      verified_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
  });

  it("names the vocabulary content a build carries, apart from the file format", () => {
    const pack = getOntologyPackVersion();
    expect(pack).toEqual({
      id: "green-goods",
      version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      released_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    // A caller's copy cannot change what the next caller reads.
    const { version } = pack;
    pack.version = "0.0.0";
    expect(getOntologyPackVersion().version).toBe(version);
  });

  it("carries story consent as a record type, with its answers as value lists", () => {
    // An outside checker reads a term with values as a list, never as a kind of record.
    expect(getOntologyTerm("story-consent")).toMatchObject({ ref: "declared:story-consent" });
    expect(getOntologyTerm("story-consent")).not.toHaveProperty("members");
    const values = (id: string) => getOntologyTerm(id)?.members?.map((member) => member.id);
    expect(values("consent-scope")).toEqual(["words", "voice", "photo", "name"]);
    expect(values("reuse-status")).toEqual(["unknown", "permission-required", "permitted"]);
    expect(values("attribution")).toEqual(["by-name", "by-role", "anonymous"]);
    // A consent is private and a story may be public, so no link may point at a consent.
    expect(manifest.relation_kinds.filter((kind) => kind.to.includes("story-consent"))).toEqual([]);
    expect(manifest.relation_kinds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "given-by",
          from: ["story-consent"],
          to: ["person", "organization"],
        }),
        expect.objectContaining({ id: "covers", from: ["story-consent"], to: ["story"] }),
      ])
    );
  });

  it("offers garden and partner as audiences for records, and gives neither to a term", () => {
    const audiences = getOntologyTerm("audience")?.members?.map((member) => member.id);
    expect(audiences).toEqual(["private", "team", "public", "garden", "partner"]);
    const used = manifest.terms.flatMap((term) => ("audience" in term ? [term.audience] : []));
    expect(new Set(used)).toEqual(new Set(["team", "public"]));
  });

  it("asks which record says Approved and never guesses across records", () => {
    expect(getOntologyStatus("Approved")).toEqual({
      kind: "needs-record",
      records: expect.arrayContaining(["work submission", "participation request"]),
    });
    expect(getOntologyStatus("Approved", "promise")).toEqual({ kind: "unknown" });
    expect(getOntologyStatus("unrecognized")).toEqual({ kind: "unknown" });
    const participation = getOntologyStatus("Approved", "participation request");
    expect(participation).toMatchObject({
      kind: "matched",
      status: {
        meaning: expect.stringMatching(/take up/i),
        guide: "/community/steward-guide/review-promises",
      },
    });
  });

  it("distinguishes approval from counting and tells a gardener what to do when counting is pending", () => {
    const result = getOntologyStatus(" APPROVED ", " Work Submission ");
    expect(result.kind).toBe("matched");
    if (result.kind !== "matched") return;
    expect(result.status.meaning).toMatch(/steward.*accepted/i);
    expect(result.status.meaning).toMatch(/automatically/);
    expect(result.status.meaning).toMatch(/work can stand on its own/i);
    expect(result.status.example).toContain("Approved · waiting for a steward to count it");
    expect(result.status.example).toMatch(/same submission|again|duplicate/);
    expect(result.status.source_of_truth).toContain(
      "packages/contracts/src/resolvers/WorkApproval.sol"
    );
  });

  it("distinguishes ordinary confirmation from a dispute resolved as Kept", () => {
    const result = getOntologyStatus("Kept", "promise");
    expect(result.kind).toBe("matched");
    if (result.kind !== "matched") return;
    expect(result.status.meaning).toMatch(/steward.*resolves.*dispute/);
    expect(result.status.meaning).toMatch(/reason.*no confirmer/);
    expect(result.status.meaning).toMatch(/ordinary.*required.*valid confirmations/i);
    expect(result.status.example).toMatch(/one ordinary confirmation.*waiting for the second/i);
    expect(result.status.guide).toBe("/community/gardener-guide/confirm-a-promise");
    expect(result.status.source_of_truth).toContain(
      "packages/contracts/src/lib/CommitmentPooling/TerminalLib.sol"
    );
  });

  it("explains how a promise can already be Kept below its ordinary threshold", () => {
    const result = getOntologyStatus("Kept", "promise");
    expect(result.kind).toBe("matched");
    if (result.kind !== "matched") return;
    expect(result.status.example).toMatch(/two confirmations.*only one.*eligible/i);
    expect(result.status.example).toMatch(/fallback.*Kept.*below two/i);
    expect(result.status.meaning).toMatch(/rules.*ordinary total is unreachable/i);
    expect(result.status.meaning).toMatch(/authorized steward outside the contributing team/i);
    expect(result.status.meaning).toMatch(/Kept status band.*who confirmed.*reason/i);
  });

  it("directs an offer with an unavailable default receiving garden to a dispute", () => {
    const result = getOntologyStatus("Kept", "promise");
    expect(result.kind).toBe("matched");
    if (result.kind !== "matched") return;
    expect(result.status.meaning).toMatch(
      /receiving garden as its default confirmer keeps ordinary confirmation open/i
    );
    expect(result.status.meaning).toMatch(/nobody eligible.*garden.*dispute/i);
  });

  it("identifies receipt of G$ only in the recipient's wallet history", () => {
    expect(getOntologyStatus("Arrived", "promise").kind).toBe("unknown");
    const result = getOntologyStatus("Arrived", "wallet receipt");
    expect(result.kind).toBe("matched");
    if (result.kind !== "matched") return;
    expect(result.status.meaning).toMatch(/Recent support/);
    expect(result.status.meaning).toContain("G$");
    expect(result.status.meaning).toMatch(/accepted terms.*active settlement account/);
    expect(result.status.example).toContain("Support on its way");
  });

  it("returns the source and limits of what an agent can say about Work Approval", () => {
    const term = getOntologyTerm("Work Approval");
    expect(term?.example).toEqual(expect.any(String));
    expect(term?.not_confused_with).toEqual(
      expect.arrayContaining(["Work", "a kept promise", "a payment receipt"])
    );
    expect(getOntologySafeClaims("Work Approval")).toContainEqual(
      expect.objectContaining({
        id: "steward-review",
        maturity: "available",
        evidence: [
          {
            file: "packages/contracts/src/resolvers/WorkApproval.sol",
            note: "Work Approval is steward-only and separate from Work submission.",
          },
        ],
      })
    );
    expect(getOntologySafeClaims("Work")).toContainEqual(
      expect.objectContaining({ id: "impact-certificates", maturity: "in-build" })
    );
  });
});
