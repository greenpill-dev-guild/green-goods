/**
 * Types for the machine-readable Green Goods ontology sidecar
 * (green-goods-ontology.json). The sidecar is the canonical, drift-gated
 * specification of entities, controlled vocabularies, EAS schemas,
 * constraints, and lifecycle state machines across every layer of the stack.
 *
 * Consumed today by scripts/quality/check-ontology.mjs (CI drift gate) and
 * the generated docs pages; typed here so later phases (read-seam validation,
 * agent domain validator) can import one canonical shape.
 */

/** Whether a term is accepted Green Goods language, independent of release maturity. */
export type OntologySemanticStatus = "canonical" | "proposed";

/** Whether a vocabulary, schema, constraint, or machine has an executable source. */
export type OntologySourceStatus = "implemented" | "specified";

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
}

export interface OntologyOutsideMatch {
  /** An `OntologyOutsideVocabulary` id. */
  vocabulary: string;
  term: string;
  match: OntologyOutsideMatchKind;
}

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
  /** A member of the `audience` declared term; never `private` in this repository. */
  audience: "team" | "public";
  members?: OntologyDeclaredValue[];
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

export type OntologyImplementationStatus =
  | "implemented"
  | "partial"
  | "not-implemented"
  | "not-applicable";

export type OntologyDeploymentStatus = "deployed" | "not-deployed" | "not-applicable";
export type OntologyActivationStatus = "active" | "inactive" | "not-applicable";
export type OntologyIntegrationStatus =
  | "integrated"
  | "partial"
  | "not-integrated"
  | "not-applicable";
export type OntologyAvailability =
  | "available"
  | "deployed-not-available"
  | "in-build"
  | "planned"
  | "vision";

export type OntologyLayer = "solidity" | "indexer" | "shared" | "docs";

/**
 * Product surfaces a term is allowed to appear on. Mirrors the glossary's
 "Allowed surfaces" column, which the docs-glossary guard locks to the sidecar.
 * Community experiences use their hosting surface, such as `client` for the App.
 */
export type OntologySurface = "admin" | "client" | "agent" | "public" | "docs";

export type VocabularyExtract =
  | "solidity-enum"
  | "graphql-enum"
  | "ts-numeric-enum"
  | "ts-string-enum"
  | "ts-union"
  | "ts-interface-keys"
  | "ts-object-keys"
  | "ts-object-values"
  | "ts-readonly-array"
  | "ts-property-union";

export interface OntologyAnchor {
  file: string;
  /** Stable source identifier checked when present. Prefer this over a line hint. */
  symbol?: string;
  /** Optional human line hint, e.g. "28-34" or "107,373". Never parsed. */
  lines?: string;
}

export interface OntologyPlannedAnchor {
  file: string;
  symbol: string;
}

export interface OntologyEntityAnchor extends OntologyAnchor {
  symbol: string;
  /** Defaults to a type declaration; explicit value anchors name an implementation function or constant. */
  kind?: "type" | "value";
}

export interface EntityLayerAnchors {
  solidity?: OntologyEntityAnchor[];
  indexer?: { file: string; type: string };
  shared?: OntologyEntityAnchor[];
  docs?: string;
}

export interface EntityRelationship {
  to: string;
  kind: string;
  note?: string;
}

export interface OntologyEntity {
  id: string;
  display: string;
  semantic_status: OntologySemanticStatus;
  definition: string;
  layers?: EntityLayerAnchors;
  spec_source?: string;
  indexer_note?: string;
  note?: string;
  relationships?: EntityRelationship[];
  surfaces: OntologySurface[];
}

export interface OntologyPersona {
  id: string;
  display: string;
  /** GardenRole hat this persona wears, lowercase id from GARDEN_ROLE_IDS. */
  hat: string;
  definition: string;
  surfaces: OntologySurface[];
}

export interface VocabularyCanonical {
  ordered: boolean;
  value_scheme: "index" | "explicit" | "none" | "string";
  members: string[];
  /**
   * Human label for a canonical member whose wire name differs from what people read.
   * Keyed by canonical member; every key must be a member of this vocabulary.
   */
  display_labels?: Record<string, string>;
  /** Why the wire name and the display label diverge. Required when display_labels is set. */
  display_labels_note?: string;
}

export interface VocabularyRepresentation {
  id: string;
  layer: OntologyLayer;
  file: string;
  symbol: string;
  extract: VocabularyExtract;
  /** Required for extract "ts-property-union": the containing interface. */
  property?: string;
  ordered: boolean;
  /** The expected (desired) member list for this layer — drift is file ≠ this. */
  members: string[];
  /** Expected numeric values for numeric-enum representations. */
  values?: number[];
  note?: string;
}

export interface VocabularyMapping {
  id: string;
  /** A representation id, or "canonical" for an explicit bridge from conceptual spelling. */
  from: string;
  to: string;
  kind: "explicit" | "identity";
  total_from: boolean;
  bijective?: boolean;
  pairs?: Record<string, string>;
  unmapped_from?: string[];
  unmapped_to?: string[];
  code_anchor?: string | null;
  note?: string;
}

export interface OntologyVocabulary {
  id: string;
  source_status: OntologySourceStatus;
  definition: string;
  spec_source?: string;
  canonical: VocabularyCanonical;
  derived_members?: string[];
  planned_anchor?: OntologyPlannedAnchor;
  representations: VocabularyRepresentation[];
  mappings: VocabularyMapping[];
}

export interface OntologySchemaField {
  name: string;
  type: string;
}

export interface OntologySchema {
  source_status: OntologySourceStatus;
  source?: string;
  spec_source?: string;
  check?: "existence-only";
  /** Constant name holding the registration schema string (existence-only). */
  source_symbol?: string;
  registration?: {
    name_symbol: string;
    revocable_symbol: string;
    resolver_argument: string;
  };
  name: string;
  /** Canonical entity this schema records. Absent when no entity covers it yet — see `note`. */
  entity?: string;
  revocable: boolean;
  resolver?: string | null;
  /** Planned resolver contract name for spec-only schemas whose source file does not exist yet. */
  planned_resolver?: string | null;
  note?: string;
  fields: OntologySchemaField[];
}

export type ConstraintKind =
  | "functional"
  | "disjoint"
  | "domain-range"
  | "closed-set"
  | "sum"
  | "non-transferable"
  | "existence";

export interface ConstraintHole {
  statement: string;
  anchors: OntologyAnchor[];
}

export interface OntologyConstraint {
  id: string;
  kind: ConstraintKind;
  source_status: OntologySourceStatus;
  spec_source?: string;
  planned_anchor?: OntologyPlannedAnchor;
  statement: string;
  enforced_at: OntologyAnchor[];
  holes: ConstraintHole[];
}

export interface StateMachineState {
  name: string;
  storage: "protocol" | "on-chain" | "off-chain" | "derived" | "client-derived";
}

export interface StateMachineTransition {
  from: string[];
  to: string[];
  layer: "on-chain" | "derived" | "off-chain";
  mechanism: string;
}

export interface OntologyStateMachine {
  id: string;
  source_status: OntologySourceStatus;
  kind: "executable" | "narrative";
  vocabulary: string;
  spec_source?: string;
  planned_anchor?: OntologyPlannedAnchor;
  enforced_at?: OntologyAnchor[];
  note?: string;
  states: StateMachineState[];
  transitions: StateMachineTransition[];
}

export interface IntegrationMatrixRow {
  /** entity:<id>, persona:<id>, schema:<key>, or concept:<free-form>. */
  ref: string;
  label: string;
  note?: string;
  cells: Record<string, string>;
}

export interface OntologyIntegrationMatrix {
  protocols: string[];
  rows: IntegrationMatrixRow[];
}

/**
 * A glossary Term Reference entry that is deliberately not a canonical entity or persona.
 * Declaring it here is what lets the docs-term-reference guard fail on an undeclared term.
 */
export interface OntologySupportingTerm {
  id: string;
  display: string;
  reason: string;
}

export interface OntologyPatternWatch {
  id: string;
  file: string;
  pattern: string;
  expect: "absent" | "present";
  note: string;
}

export interface OntologyKnownIssue {
  id: string;
  statement: string;
  anchors: string[];
}

export interface OntologyEvidence {
  file: string;
  note: string;
}

export interface OntologyCapability {
  ref: `entity:${string}`;
  implementation: OntologyImplementationStatus;
  deployment: OntologyDeploymentStatus;
  activation: OntologyActivationStatus;
  integration: OntologyIntegrationStatus;
  availability: OntologyAvailability;
  evidence: OntologyEvidence[];
  verified_at: string;
  note?: string;
  chains?: Readonly<Record<string, OntologyChainCapability>>;
}

export type OntologyChainCapability = Pick<
  OntologyCapability,
  "deployment" | "activation" | "integration" | "availability" | "evidence" | "verified_at"
> & { note?: string };

export interface OntologyHumanConceptSource {
  ref: `entity:${string}` | `persona:${string}`;
  plain_name: string;
  why_it_matters: string;
  who_touches_it: string[];
  example: string;
  aliases: string[];
  not_confused_with: string[];
}

export interface OntologyMarketingClaim {
  id: string;
  claim: string;
  audience: string[];
  maturity: OntologyAvailability;
  term_refs: Array<`entity:${string}` | `persona:${string}`>;
  evidence: OntologyEvidence[];
  safe_wording: string;
  verified_at: string;
}

/** One thing a persona does in the product: when, what, and on which surfaces. */
export interface OntologyPersonaEngagement {
  when: string;
  what: string;
  /** Product surfaces where it happens. Empty only while a term it relies on is still planned. */
  where: string[];
  /** Terms the interaction relies on; the docs mark it while one of them is not yet available. */
  term_refs?: Array<`entity:${string}`>;
  /** Docs route of the guide that walks through it. */
  guide?: string;
  /** Repository paths that implement it: pointers for readers, not capability evidence. */
  code: string[];
}

export interface OntologyPersonaJourney {
  ref: `persona:${string}`;
  /** Who this persona usually is and what they need, in plain language. */
  context: string;
  engagements: OntologyPersonaEngagement[];
}

export interface GreenGoodsOntologyProjections {
  version: number;
  capabilities: OntologyCapability[];
  human_concepts: OntologyHumanConceptSource[];
  /** Source-backed explanations of UI terms; these do not declare domain entities. */
  community_terms?: Array<{
    id: string;
    label: string;
    status?: Pick<AgentOntologyStatus, "label" | "record">;
    meaning: string;
    example: string;
    guide: string;
    source_of_truth: string[];
  }>;
  marketing_claims: OntologyMarketingClaim[];
  persona_journeys: OntologyPersonaJourney[];
}

export type AgentOntologyClaim = Pick<
  OntologyMarketingClaim,
  "id" | "maturity" | "safe_wording" | "evidence" | "verified_at"
>;

export interface AgentOntologyStatus {
  label: string;
  record: string;
  meaning: string;
  example: string;
  glossary: string;
  guide: string;
  source_of_truth: string[];
}

export type OntologyStatusResult =
  | { kind: "matched"; status: AgentOntologyStatus }
  | { kind: "needs-record"; records: string[] }
  | { kind: "unknown" };

export interface AgentOntologyTerm {
  ref: `entity:${string}` | `persona:${string}` | `declared:${string}`;
  id: string;
  kind: "entity" | "persona" | "declared";
  canonical: string;
  definition: string;
  semantic_status: OntologySemanticStatus;
  surfaces: OntologySurface[];
  aliases: string[];
  example?: string;
  not_confused_with: string[];
  relationships: EntityRelationship[];
  maturity: OntologyCapability | null;
  safe_claims: AgentOntologyClaim[];
  /** Declared terms only: they name lenses and an audience instead of product surfaces. */
  family?: OntologyFamily;
  owner?: string;
  lenses?: string[];
  audience?: OntologyDeclaredTerm["audience"];
  members?: OntologyDeclaredValue[];
  role?: OntologyDeclaredRole;
  outside_matches?: OntologyOutsideMatch[];
}

export interface AgentOntologyManifest {
  version: number;
  verified_at: string;
  terms: AgentOntologyTerm[];
  statuses: AgentOntologyStatus[];
  outside_vocabularies?: OntologyOutsideVocabulary[];
  integrations?: AgentOntologyIntegration[];
  relation_kinds?: OntologyRelationKind[];
  loop?: OntologyLoop;
}

export interface GreenGoodsOntology {
  version: number;
  description: string;
  meta: {
    last_verified: string;
    excluded_from_v1: string[];
  };
  consumers: Array<{ path: string; reads: string }>;
  entities: OntologyEntity[];
  personas: OntologyPersona[];
  personas_note: string;
  supporting_terms_note: string;
  supporting_terms: OntologySupportingTerm[];
  outside_vocabularies: OntologyOutsideVocabulary[];
  declared_terms_note: string;
  declared_terms: OntologyDeclaredTerm[];
  loop: OntologyLoop;
  relation_kinds_note: string;
  relation_kinds: OntologyRelationKind[];
  vocabularies: OntologyVocabulary[];
  schemas: Record<string, OntologySchema>;
  constraints: OntologyConstraint[];
  state_machines: OntologyStateMachine[];
  integration_matrix: OntologyIntegrationMatrix;
  pattern_watches: OntologyPatternWatch[];
  known_issues: OntologyKnownIssue[];
}
