/** Compact, read-only ontology seam for agents and application consumers. */

import manifestJson from "./agent-manifest.generated.json";
import type {
  AgentOntologyClaim,
  AgentOntologyManifest,
  AgentOntologyTerm,
  EntityRelationship,
  OntologyCapability,
  OntologyChainCapability,
  OntologyPack,
  OntologyPublication,
  OntologyRecordTermResult,
  OntologyStatusResult,
  OntologySurface,
} from "./types";

const manifest = manifestJson as unknown as AgentOntologyManifest;

const termByLookup = new Map<string, AgentOntologyTerm>();
for (const term of manifest.terms) {
  for (const lookup of [term.ref, term.id, term.canonical, ...term.aliases]) {
    termByLookup.set(lookup.trim().toLowerCase(), term);
  }
}

/**
 * Resolve a canonical id, typed ref, display name, or declared alias to a term in use. Read a stored
 * record with `getOntologyRecordTerm` instead: a retired id can match its replacement's name here.
 */
export function getOntologyTerm(query: string): AgentOntologyTerm | undefined {
  return termByLookup.get(query.trim().toLowerCase());
}

/**
 * What the term id stored in a record means. Only the exact id counts, so a retired term answers with
 * its own last definition and never with the term that replaced it. `replaced_by` is a pointer to
 * offer beside that definition, labelled as retired.
 */
export function getOntologyRecordTerm(id: string): OntologyRecordTermResult {
  const current = manifest.terms.find((term) => term.id === id);
  if (current) return { kind: "current", term: current };
  const retired = manifest.retired_terms?.find((term) => term.id === id);
  return retired ? { kind: "retired", term: retired } : { kind: "unknown" };
}

/**
 * Whether a record with this term id may be published on its own. Only `with-approval` may go ahead,
 * and it still needs every approval; `undecided` comes back as it is and means do not publish. A term
 * the pack does not hold or has retired, and a missing or unknown value, read as `never`. This is not
 * permission: publishing code keeps its own list, and the stricter of the two applies.
 */
export function getOntologyPublication(id: string): OntologyPublication {
  const publication = manifest.terms.find((term) => term.id === id)?.publication;
  return publication === "with-approval" || publication === "undecided" ? publication : "never";
}

/** A UI label describes the record displaying it. Ask for that record if it is missing. */
export function getOntologyStatus(label: string, record?: string): OntologyStatusResult {
  const normalizedLabel = label.trim().toLowerCase();
  const candidates = manifest.statuses.filter(
    (status) => status.label.toLowerCase() === normalizedLabel
  );
  if (!candidates.length) return { kind: "unknown" };

  const normalizedRecord = record?.trim().toLowerCase();
  if (!normalizedRecord) {
    return { kind: "needs-record", records: candidates.map((status) => status.record) };
  }
  const status = candidates.find(
    (candidate) => candidate.record.toLowerCase() === normalizedRecord
  );
  return status ? { kind: "matched", status } : { kind: "unknown" };
}

export function getOntologyRelationships(query: string): readonly EntityRelationship[] {
  return getOntologyTerm(query)?.relationships ?? [];
}

/** Product surfaces this term may appear on. Empty when the term is unknown or declared (no code behind it). */
export function getOntologySurfaces(query: string): readonly OntologySurface[] {
  return getOntologyTerm(query)?.surfaces ?? [];
}

export function getOntologyMaturity(query: string): OntologyCapability | null | undefined {
  return getOntologyTerm(query)?.maturity;
}

export function getOntologyChainMaturity(
  query: string,
  chainId: number
): OntologyChainCapability | undefined {
  return getOntologyMaturity(query)?.chains?.[String(chainId)];
}

export function getOntologySafeClaims(query: string): readonly AgentOntologyClaim[] {
  return getOntologyTerm(query)?.safe_claims ?? [];
}

export function listOntologyTerms(): readonly AgentOntologyTerm[] {
  return manifest.terms;
}

export function getOntologyManifestVersion(): Pick<
  AgentOntologyManifest,
  "version" | "verified_at"
> {
  return { version: manifest.version, verified_at: manifest.verified_at };
}

/**
 * Which vocabulary content this build carries. Two packs can share a version during a clash, so a
 * build that pins one also records the digest of the raw manifest file.
 */
export function getOntologyPackVersion(): OntologyPack {
  return { ...manifest.pack };
}
