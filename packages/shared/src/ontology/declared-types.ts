/**
 * Types for the vocabulary the team declares with no code behind it, and for the private
 * knowledge graph that links records through it: declared terms, outside matches, the loop,
 * and relation kinds. Kept apart from types.ts, which holds the code-backed ontology shapes.
 */

import type { OntologyRetiredValue } from "./pack-types";
import type { OntologySemanticStatus } from "./types";

/**
 * Marks a term the team defines with no code behind it. Only declared terms carry it;
 * it is deliberately not an `OntologySourceStatus`, so no chain-backed record can.
 */
export type OntologyDeclaredSourceStatus = "declared";

/** The ten families every term belongs to. */
export type OntologyFamily =
  | "actors"
  | "places"
  | "concepts"
  | "loop"
  | "methods"
  | "outputs"
  | "support"
  | "tools"
  | "knowledge"
  | "quality";

/** SKOS mapping strengths. An outside match is a pointer, never a claim of conformance. */
export type OntologyOutsideMatchKind = "exact" | "close" | "broad" | "narrow" | "related";

export interface OntologyOutsideVocabulary {
  id: string;
  display: string;
  url: string;
  /** The release its terms were read at, for a vocabulary that changes under one name. */
  version?: string;
}

export interface OntologyOutsideMatch {
  /** An `OntologyOutsideVocabulary` id. */
  vocabulary: string;
  term: string;
  match: OntologyOutsideMatchKind;
}

/**
 * Whether a record of this type may be published on its own: after its approvals, not settled yet, or
 * not at all. Until it is settled, `undecided` means do not publish. Being named inside another
 * published record is a separate matter.
 */
export type OntologyPublication = "with-approval" | "undecided" | "never";

/** One value in a declared term's closed list, such as one lens. */
export interface OntologyDeclaredValue {
  id: string;
  display: string;
}

/**
 * A role held by a person or an organization. Inside a garden it is a group of the
 * chain hats (`garden-role` shared ids); outside a garden it holds none.
 */
export type OntologyDeclaredRole =
  | { scope: "garden"; hats: string[] }
  | { scope: "outside-garden" };

export interface OntologyDeclaredTerm {
  id: string;
  display: string;
  family: OntologyFamily;
  source_status: OntologyDeclaredSourceStatus;
  /** `proposed` until the maintainer approves the wording, then `canonical`. */
  semantic_status: OntologySemanticStatus;
  definition: string;
  /** The lens whose team owns the definition. */
  owner: string;
  /** Members of the `lens` declared term. */
  lenses: string[];
  /** Who the term is written for. The other `audience` values are for records, never for a term. */
  audience: "team" | "public";
  /** Always `never` for a term whose audience is the team. */
  publication: OntologyPublication;
  members?: OntologyDeclaredValue[];
  retired_members?: OntologyRetiredValue[];
  role?: OntologyDeclaredRole;
  outside_matches?: OntologyOutsideMatch[];
  note?: string;
}

/**
 * A kind of link between private knowledge-graph records. Each end names record types:
 * an entity or declared term id, `role` (a persona or declared role), `integration`, or `*`.
 */
export interface OntologyRelationKind {
  id: string;
  display: string;
  semantic_status: OntologySemanticStatus;
  definition: string;
  from: string[];
  to: string[];
}

/** A group of entity relationship kinds; each kind keeps its name and sits in one family. */
export interface OntologyRelationshipFamily {
  id: string;
  display: string;
  semantic_status: OntologySemanticStatus;
  definition: string;
  kinds: string[];
}

/** An integration as the agent manifest lists it, for graph records that point at one. */
export interface AgentOntologyIntegration {
  id: string;
  display: string;
  definition: string;
}

/** Who acts in a season step: a persona or a declared role, and what they do. */
export interface OntologyLoopRole {
  ref: `persona:${string}` | `declared:${string}`;
  does: string;
}

export interface OntologySeasonStep {
  id: string;
  display: string;
  roles: OntologyLoopRole[];
}

export interface OntologyLoopStep {
  id: string;
  display: string;
  /** Existing entity ids this step touches. */
  entities: string[];
  season_steps: OntologySeasonStep[];
}

/** The loop every lens shares, in the words of the public brief. */
export interface OntologyLoop {
  source: string;
  note?: string;
  steps: OntologyLoopStep[];
}
