/**
 * Types for the manifest as an ontology pack that local builds pin: which content it is, what moved
 * in it, and the words it retired but keeps readable. Kept apart from types.ts, which holds the
 * code-backed ontology shapes.
 */

import type { OntologyDeclaredValue } from "./declared-types";
import type { AgentOntologyTerm } from "./types";

/** Names the manifest's content, so a local build can pin it together with the file's digest. */
export interface OntologyPack {
  id: string;
  /** Major, minor and patch, raised by every merged change to the manifest's content. */
  version: string;
  released_at: string;
}

/** The author's answer about an edited meaning field, such as a definition. Sidecar only. */
export interface OntologyMeaningChange {
  /** What was edited, such as `term:work` or `value:audience/team`. */
  item: string;
  /** The pack version that carries the edit. */
  version: string;
  /** A meaning that became different needs a new id instead. */
  change: "same" | "widened" | "narrowed";
}

/**
 * A value withdrawn from a term's list. It keeps its name, so a record that used it stays readable.
 * Show the name labelled as retired.
 */
export interface OntologyRetiredValue extends OntologyDeclaredValue {
  /** The pack version that withdrew it. */
  retired_in: string;
  /** A value id on the same term, or null. A pointer only: it never says what this value meant. */
  replaced_by: string | null;
}

/** A term withdrawn from use, whatever its kind was. Its id is never used again. */
export interface OntologyRetiredTerm {
  id: string;
  canonical: string;
  /** The last definition it had. */
  definition: string;
  members?: OntologyDeclaredValue[];
  retired_members?: OntologyRetiredValue[];
  /** The pack version that withdrew it. */
  retired_in: string;
  /** A term id, perhaps itself retired, or null. A pointer only: it never says what this term meant. */
  replaced_by: string | null;
}

/** What a record's term id means in this pack. */
export type OntologyRecordTermResult =
  | { kind: "current"; term: AgentOntologyTerm }
  | { kind: "retired"; term: OntologyRetiredTerm }
  | { kind: "unknown" };
