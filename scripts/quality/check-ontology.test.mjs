import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  BASELINE_MAX_DAYS,
  CHECKER_INPUT_PATHS,
  checkEntityAnchorSymbols,
  checkRuleTests,
  runGuards,
  checkPackVersion,
  checkStandaloneSchemaRegistration,
  checkProjectionIntegrity,
  checkDeclaredRoleMirrors,
  checkDomainDocumentation,
  checkLexiconMatches,
  checkQaCatalogRoles,
  checkSidecarIntegrity,
  collectAnchorFiles,
  collectPlannedAnchors,
  collectProjectionFiles,
  collectStatusGuideFiles,
  compareMembers,
  evalNumericToken,
  extractQuotedConstant,
  generateOntologyArtifacts,
  normalizeDocText,
  packRaise,
  parseCapitalsNote,
  parseCanonicalEntityCounts,
  parseClientGlossaryTerms,
  parseGlossaryAnchors,
  parseGlossaryTermHeadings,
  parseGlossaryTable,
  parseGraphqlEnum,
  parseSolidityEnum,
  parseTsInterfaceKeys,
  parseTsNumericEnum,
  parseTsObjectKeys,
  parseTsObjectValues,
  parseTsPropertyUnion,
  parseTsReadonlyArray,
  parseTsStringEnum,
  parseTsUnion,
  reconcileBaseline,
  slugifyHeading,
  parseTermReferenceHeadings,
  splitTableRow,
  sourceContainsSymbol,
  titleCase,
  describeOldEvidence,
  listOldEvidence,
} from "./check-ontology.mjs";
import { expectedWorkflowNames } from "./ci-gate.mjs";
import {
  escapeMdxTableCode,
  renderAgentManifest,
  renderEntityMatrixMdx,
  renderMarketingClaimsMdx,
  renderOntologyMdx,
} from "./ontology-render.mjs";

test("parseSolidityEnum handles trailing member comments and a blank line before the brace", () => {
  const source = `
/// @notice Domain categories for actions
enum Domain {
    SOLAR, // 0
    AGRO, // 1
    EDU, // 2
    WASTE // 3

}
`;
  assert.deepEqual(parseSolidityEnum(source, "Domain"), ["SOLAR", "AGRO", "EDU", "WASTE"]);
});

test("parseSolidityEnum returns null for a missing symbol", () => {
  assert.equal(parseSolidityEnum("enum Other { A }", "Domain"), null);
});

test("parseSolidityEnum ignores a commented-out legacy declaration", () => {
  const source = `
/* legacy:
enum Domain { OLD_SOLAR, OLD_AGRO }
*/
enum Domain { SOLAR, AGRO, EDU, WASTE }
`;
  assert.deepEqual(parseSolidityEnum(source, "Domain"), ["SOLAR", "AGRO", "EDU", "WASTE"]);
});

test("parseGraphqlEnum ignores # comment lines around and inside the block", () => {
  const source = `
# Retained for compatibility with existing helper mappings.
enum WeightScheme {
  LINEAR
  # legacy comment
  EXPONENTIAL
  POWER
}
`;
  assert.deepEqual(parseGraphqlEnum(source, "WeightScheme"), ["LINEAR", "EXPONENTIAL", "POWER"]);
});

test("parseTsNumericEnum reads explicit values", () => {
  const source = `
export enum Capital {
  SOCIAL = 0,
  MATERIAL = 1,
  FINANCIAL = 2,
}
`;
  assert.deepEqual(parseTsNumericEnum(source, "Capital"), {
    members: ["SOCIAL", "MATERIAL", "FINANCIAL"],
    values: [0, 1, 2],
  });
});

test("parseTsStringEnum reads identity-valued members and rejects renamed values", () => {
  const source = `
export enum FundingState {
  UNKNOWN = "UNKNOWN",
  PLEDGED = "PLEDGED",
}
`;
  assert.deepEqual(parseTsStringEnum(source, "FundingState"), {
    members: ["UNKNOWN", "PLEDGED"],
  });
  assert.deepEqual(parseTsStringEnum('enum Broken { FOO = "bar" }', "Broken"), {
    members: null,
    unparseable: 'FOO = "bar"',
  });
});

test("parseTsNumericEnum strips JSDoc block comments between members", () => {
  const source = `
export enum PoolType {
  /** Hypercert curation pool -- members signal support for registered hypercerts */
  Hypercert = 0,
  /** Action signaling pool -- members signal priority on registered Actions */
  Action = 1,
}
`;
  assert.deepEqual(parseTsNumericEnum(source, "PoolType"), {
    members: ["Hypercert", "Action"],
    values: [0, 1],
  });
});

test("parseTsNumericEnum evaluates bit-shift values with trailing comments", () => {
  const source = `
export enum VerificationMethod {
  HUMAN = 1 << 0, // 1
  IOT = 1 << 1, // 2
  ONCHAIN = 1 << 2, // 4
  AGENT = 1 << 3, // 8
}
`;
  assert.deepEqual(parseTsNumericEnum(source, "VerificationMethod"), {
    members: ["HUMAN", "IOT", "ONCHAIN", "AGENT"],
    values: [1, 2, 4, 8],
  });
});

test("evalNumericToken rejects arbitrary expressions", () => {
  assert.equal(evalNumericToken("1 << 3"), 8);
  assert.equal(evalNumericToken("42"), 42);
  assert.equal(evalNumericToken("Number.MAX_SAFE_INTEGER"), null);
});

test("parseTsUnion collects literals across a multi-line union", () => {
  const source = `
export type WorkDisplayStatus =
  | "approved"
  | "rejected"
  | "pending"
  | "syncing"
  | "uploading"
  | "sync_failed"
  | "offline";
`;
  assert.deepEqual(parseTsUnion(source, "WorkDisplayStatus"), [
    "approved",
    "rejected",
    "pending",
    "syncing",
    "uploading",
    "sync_failed",
    "offline",
  ]);
});

test("parseTsUnion survives a comment containing a semicolon inside the union", () => {
  const source = `
export type WorkDisplayStatus =
  | "approved"
  | "rejected"
  // deprecated; use rejected
  | "archived";
`;
  assert.deepEqual(parseTsUnion(source, "WorkDisplayStatus"), ["approved", "rejected", "archived"]);
});

test("parseTsInterfaceKeys collects top-level keys", () => {
  const source = `
export interface JobKindMap {
  work: WorkJobPayload;
  approval: ApprovalJobPayload;
}
`;
  assert.deepEqual(parseTsInterfaceKeys(source, "JobKindMap"), ["work", "approval"]);
});

test("parseTsObjectKeys reads keys and numeric values", () => {
  const source = `
export const GARDEN_ROLE_IDS = {
  gardener: 0,
  evaluator: 1,
  operator: 2,
} as const;
`;
  assert.deepEqual(parseTsObjectKeys(source, "GARDEN_ROLE_IDS"), {
    keys: ["gardener", "evaluator", "operator"],
    values: [0, 1, 2],
  });
});

test("parseTsObjectValues reads string values from numeric-keyed records", () => {
  const source = `
const DOMAIN_SLUG_PREFIX: Record<ActionDomainValue, string> = {
  0: "solar",
  1: "agro",
  2: "edu",
  3: "waste",
};
`;
  assert.deepEqual(parseTsObjectValues(source, "DOMAIN_SLUG_PREFIX"), ["solar", "agro", "edu", "waste"]);
});

test("parseTsReadonlyArray reads string literals", () => {
  const source = `
export const ACTION_DOMAINS: readonly ActionDomain[] = [
  "solar",
  "waste",
] as const;
`;
  assert.deepEqual(parseTsReadonlyArray(source, "ACTION_DOMAINS"), ["solar", "waste"]);
});

test("extractQuotedConstant reads a multi-line Solidity constant in full", () => {
  const source = `
contract DeployBadgeSchema {
    string internal constant GREEN_GOODS_BADGE_SCHEMA =
        "string badgeType, address recipient, uint40 earnedAt, string evidenceUri, uint8 tier";
}
`;
  assert.equal(
    extractQuotedConstant(source, "GREEN_GOODS_BADGE_SCHEMA"),
    "string badgeType, address recipient, uint40 earnedAt, string evidenceUri, uint8 tier"
  );
  assert.equal(extractQuotedConstant(source, "MISSING_CONSTANT"), null);
});

test("parseTsPropertyUnion is line-anchored so substatus cannot satisfy status", () => {
  const source = `
export interface Thing {
  substatus: "wrong" | "target";
  status: "approved" | "rejected";
}
`;
  assert.deepEqual(parseTsPropertyUnion(source, "Thing", "status"), ["approved", "rejected"]);
});

test("parseTsPropertyUnion scopes to the named container", () => {
  const source = `
export interface OtherThing {
  status: "wrong" | "container";
}

export interface EnhancedWorkApproval extends WorkApproval {
  type: "work_approval";
  status: "approved" | "rejected" | "pending" | "syncing" | "failed";
  size: number;
}
`;
  assert.deepEqual(parseTsPropertyUnion(source, "EnhancedWorkApproval", "status"), [
    "approved",
    "rejected",
    "pending",
    "syncing",
    "failed",
  ]);
});

test("parseGlossaryTable strips bold names and captures definitions", () => {
  const source = `
## Domain Entities

Intro text.

| Term | Type | Allowed surfaces | Definition |
|------|------|------------------|------------|
| **Garden** | entity | admin · client | A community of gardeners. |
| **Action** | entity | admin | The unit of work template. |

---

## Personas
`;
  assert.deepEqual(parseGlossaryTable(source, "Domain Entities"), [
    { name: "Garden", surfaces: "admin · client", definition: "A community of gardeners." },
    { name: "Action", surfaces: "admin", definition: "The unit of work template." },
  ]);
});

test("parseGlossaryTable includes unbolded rows so they surface as drift", () => {
  const source = `
## Domain Entities

| Term | Type | Allowed surfaces | Definition |
|------|------|------------------|------------|
| **Garden** | entity | admin | A community of gardeners. |
| Ghost | entity | admin | An undeclared row. |

---
`;
  assert.deepEqual(parseGlossaryTable(source, "Domain Entities"), [
    { name: "Garden", surfaces: "admin", definition: "A community of gardeners." },
    { name: "Ghost", surfaces: "admin", definition: "An undeclared row." },
  ]);
});

test("parseGlossaryTable stops at the next level-two section", () => {
  const source = `## Domain Entities

| Term | Type | Availability | Allowed surfaces | Definition |
|---|---|---|---|---|
| **Garden** | entity | available | docs | A garden. |

## Personas

| Term | Type | Allowed surfaces | Definition |
|---|---|---|---|
| **Gardener** | persona | docs | A gardener. |
`;
  assert.deepEqual(parseGlossaryTable(source, "Domain Entities").map((row) => row.name), ["Garden"]);
});

test("parseCanonicalEntityCounts finds every prose count", () => {
  assert.deepEqual(
    parseCanonicalEntityCounts(
      "Domain entities — 17 canonical concepts.\nThe 17 canonical concepts are below."
    ),
    [17, 17]
  );
});

test("slugifyHeading matches the anchors the docs already link to", () => {
  assert.equal(slugifyHeading("Smart Account (Account Abstraction)"), "smart-account-account-abstraction");
  assert.equal(slugifyHeading("MDR (Media-Details-Review)"), "mdr-media-details-review");
  assert.equal(slugifyHeading("PWA (Progressive Web App)"), "pwa-progressive-web-app");
  assert.equal(slugifyHeading("**Cookie Jar**"), "cookie-jar");
});

test("parseTermReferenceHeadings prefers an explicit anchor over the slug", () => {
  const source = [
    "## Term Reference (Community-Facing Definitions)",
    "",
    "### Garden Operator {#operator}",
    "Trusted coordinators.",
    "",
    "### Work Approval",
    "The review decision.",
  ].join("\n");
  assert.deepEqual(parseTermReferenceHeadings(source), [
    { display: "Garden Operator", anchor: "operator" },
    { display: "Work Approval", anchor: "work-approval" },
  ]);
});

test("parseTermReferenceHeadings returns null when the section is absent", () => {
  assert.equal(parseTermReferenceHeadings("## Personas\n\n### Gardener\n"), null);
});

test("parseGlossaryTermHeadings reads the everyday section too, so both are held to declared terms", () => {
  const source = [
    "## Everyday terms",
    "",
    "### Impact Certificate {#impact-certificate}",
    "### Made-Up Noun",
    "",
    "## Domain Entities",
    "",
    "### Not A Term Heading",
    "",
    "## Term Reference",
    "",
    "### Hat {#hat}",
  ].join("\n");
  assert.deepEqual(parseGlossaryTermHeadings(source), [
    { display: "Impact Certificate", anchor: "impact-certificate" },
    { display: "Made-Up Noun", anchor: "made-up-noun" },
    { display: "Hat", anchor: "hat" },
  ]);
  // The community section can stand alone once formal terms move to Builders.
  assert.deepEqual(parseGlossaryTermHeadings("## Everyday terms\n\n### Garden\n"), [{display: "Garden", anchor: "garden"}]);
  assert.deepEqual(parseGlossaryTermHeadings("## Term Reference\n\n### Hat {#hat}\n"), [{ display: "Hat", anchor: "hat" }]);
});

test("parseGlossaryAnchors follows Docusaurus headings and does not invent a title target", () => {
  const anchors = parseGlossaryAnchors("# Glossary\n## Domain Entities\n### Garden Operator {#operator}\n");
  assert.ok(!anchors.has("glossary"));
  assert.ok(anchors.has("domain-entities"));
  assert.ok(anchors.has("operator"));
  assert.ok(!anchors.has("garden-operator"));
});

test("parseGlossaryAnchors includes explicit HTML compatibility anchors", () => {
  assert.deepEqual([...parseGlossaryAnchors('<a id="impact-certificate"></a>\n### Hypercert {#hypercert}\n<TermAnchor id="garden" />')], [
    "hypercert",
    "impact-certificate",
    "garden",
  ]);
});

test("parseClientGlossaryTerms reads ids and docs anchors from the TERMS array", () => {
  const source = [
    "const TERMS: readonly GlossaryTerm[] = [",
    "  {",
    '    id: "cookieJar",',
    '    defaultLabel: "Cookie Jar",',
    '    docsPath: "/glossary#cookie-jar",',
    "  },",
    "  {",
    '    id: "work",',
    '    docsPath: "/glossary#work",',
    "  },",
    "] as const;",
    "",
    'const DOCS_BASE = "https://docs.greengoods.app";',
  ].join("\n");
  assert.deepEqual(parseClientGlossaryTerms(source), [
    { id: "cookieJar", docsPath: "/glossary#cookie-jar" },
    { id: "work", docsPath: "/glossary#work" },
  ]);
});

test("parseClientGlossaryTerms returns null when the array is not found", () => {
  assert.equal(parseClientGlossaryTerms("const OTHER = [];"), null);
});

test("splitTableRow honors escaped pipes", () => {
  assert.deepEqual(splitTableRow('| **Work** | entity | a \\| b | A "p" \\| "q" status. |'), [
    "",
    "**Work**",
    "entity",
    "a | b",
    'A "p" | "q" status.',
    "",
  ]);
});

test("parseCapitalsNote extracts name/index pairs", () => {
  const source =
    "> The numbering above is presentational. The canonical machine ordering is the `Capital` enum: Social (0), Material (1), Financial (2).";
  assert.deepEqual(parseCapitalsNote(source), [
    { name: "Social", value: 0 },
    { name: "Material", value: 1 },
    { name: "Financial", value: 2 },
  ]);
});

test("normalizeDocText strips markup and collapses whitespace", () => {
  assert.equal(
    normalizeDocText("A **bold** and *italic* `code` [link](https://x) \n  sentence."),
    "A bold and italic code link sentence."
  );
});

test("normalizeDocText decodes entities once while removing encoded backtick markup", () => {
  for (const [input, expected] of [
    ["&#96;Garden&#96;", "Garden"],
    ["Garden &amp; Work", "Garden & Work"],
    ["&amp;#96;", "&#96;"],
    ["&amp;amp;", "&amp;"],
    ["A &amp;#96;Garden&amp;#96; B", "A &#96;Garden&#96; B"],
  ]) {
    assert.equal(normalizeDocText(input), expected, input);
  }
});

test("titleCase converts SCREAMING members", () => {
  assert.equal(titleCase("SOCIAL"), "Social");
});

// Comparison + baseline

test("compareMembers reports missing, unexpected, order, and value diffs", () => {
  assert.deepEqual(compareMembers(["a", "b"], ["a", "b"], { ordered: true }), []);
  assert.deepEqual(compareMembers(["a", "b"], ["a"], {}), ["missing [b]"]);
  assert.deepEqual(compareMembers(["a"], ["a", "c"], {}), ["unexpected [c]"]);
  assert.deepEqual(compareMembers(["a", "b"], ["b", "a"], { ordered: true }), [
    "order expected [a, b] found [b, a]",
  ]);
  assert.deepEqual(compareMembers(["a", "b"], ["b", "a"], { ordered: false }), []);
  assert.deepEqual(
    compareMembers(["a", "b"], ["a", "b"], { expectedValues: [0, 1], actualValues: [0, 2] }),
    ["value b expected 1 found 2"]
  );
});

test("compareMembers reports duplicates even when unordered", () => {
  assert.deepEqual(compareMembers(["a", "b"], ["a", "b", "b"], { ordered: false }), [
    "duplicate members [b]",
  ]);
});

test("compareMembers fails loudly when declared values are not extractable", () => {
  assert.deepEqual(compareMembers(["a", "b"], ["a", "b"], { expectedValues: [0, 1], actualValues: null }), [
    "values declared in the sidecar but not statically extractable from the source",
  ]);
});

test("compareMembers order check is safe for members containing spaces", () => {
  assert.deepEqual(compareMembers(["X", "X X"], ["X X", "X"], { ordered: true }), [
    "order expected [X, X X] found [X X, X]",
  ]);
});

const today = new Date("2026-07-25T00:00:00Z");
const finding = {
  guard: "shared-ts-vocab",
  subject: "vocab:capital/rep:capital-type",
  file: "packages/shared/src/types/hypercerts.ts",
  detail: "order expected [a] found [b]",
  message: "deviates",
};
const entry = {
  id: "capital-type-order",
  guard: "shared-ts-vocab",
  subject: "vocab:capital/rep:capital-type",
  detail: "order expected [a] found [b]",
  owner: "shared",
  expires: "2027-03-01",
  note: "Reorder CapitalType to canonical machine order.",
};

test("reconcileBaseline matches a finding to its entry", () => {
  const result = reconcileBaseline([finding], { entries: [entry] }, today);
  assert.deepEqual(result.errors, []);
  assert.equal(result.matched, 1);
});

test("reconcileBaseline fails an unlisted finding", () => {
  const result = reconcileBaseline([finding], { entries: [] }, today);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /unlisted drift/);
});

test("reconcileBaseline fails a stale entry", () => {
  const result = reconcileBaseline([], { entries: [entry] }, today);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /stale baseline entry/);
});

test("reconcileBaseline fails when the detail changed", () => {
  const changed = { ...finding, detail: "order expected [a] found [c]" };
  const result = reconcileBaseline([changed], { entries: [entry] }, today);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /detail changed/);
});

test("reconcileBaseline enforces entry hygiene", () => {
  const past = { ...entry, id: "past", expires: "2026-01-01" };
  const farOut = { ...entry, id: "far", expires: "2028-01-01" };
  const shortNote = { ...entry, id: "short", note: "too short" };
  const duplicate = { ...entry };
  const result = reconcileBaseline([finding], { entries: [entry, duplicate, past, farOut, shortNote] }, today);
  assert.ok(result.errors.some((e) => e.includes("duplicate entry id")));
  assert.ok(result.errors.some((e) => e.includes("expired on 2026-01-01")));
  assert.ok(result.errors.some((e) => e.includes(`more than ${BASELINE_MAX_DAYS} days`)));
  assert.ok(result.errors.some((e) => e.includes("at least 12 characters")));
});

test("reconcileBaseline rejects duplicate guard+subject entries", () => {
  const shadow = { ...entry, id: "different-id" };
  const result = reconcileBaseline([finding], { entries: [entry, shadow] }, today);
  assert.ok(result.errors.some((e) => e.includes("duplicate guard+subject")));
});

test("reconcileBaseline warns inside the 30-day expiry window", () => {
  const soon = { ...entry, expires: "2026-08-10" };
  const result = reconcileBaseline([finding], { entries: [soon] }, today);
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /expires in \d+ day/);
});

test("escapeMdxTableCode escapes every MDX-breaking character", () => {
  assert.equal(escapeMdxTableCode("a & b | c < d > e ` f { g }"), "a &amp; b \\| c &lt; d &gt; e &#96; f &#123; g &#125;");
});

const miniOntology = {
  version: 1,
  meta: { last_verified: "2026-07-25", excluded_from_v1: [] },
  pack: { id: "green-goods", version: "1.0.0", released_at: "2026-07-25" },
  retired_terms: [],
  meaning_changes: [],
  entities: [
    {
      id: "garden",
      display: "Garden",
      semantic_status: "canonical",
      definition: "A community of gardeners.",
      layers: { solidity: [{ file: "a.sol", symbol: "Garden" }], docs: "g.md" },
      publication: "never",
      surfaces: ["admin", "client"],
    },
  ],
  personas: [
    {
      id: "gardener",
      display: "Gardener",
      hat: "gardener",
      definition: "Does work.",
      publication: "never",
      surfaces: ["client"],
    },
  ],
  personas_note: "Owner has no persona.",
  supporting_terms_note: "Glossary-only terms.",
  supporting_terms: [{ id: "outcome", display: "Outcome", reason: "Lives inside an Assessment." }],
  vocabularies: [
    {
      id: "domain",
      source_status: "implemented",
      definition: "Where work happens.",
      canonical: { ordered: true, value_scheme: "index", members: ["SOLAR", "AGRO"] },
      representations: [
        {
          id: "solidity",
          layer: "solidity",
          file: "a.sol",
          symbol: "Domain",
          extract: "solidity-enum",
          ordered: true,
          members: ["SOLAR", "AGRO"],
        },
      ],
      mappings: [],
    },
    {
      id: "pool-state",
      source_status: "specified",
      definition: "Pool lifecycle.",
      spec_source: "spec.md",
      canonical: { ordered: true, value_scheme: "index", members: ["None", "Ready"] },
      planned_anchor: { file: "b.sol", symbol: "PoolState" },
      representations: [],
      mappings: [],
    },
  ],
  schemas: {
    work: {
      source_status: "implemented",
      source: "schemas.json",
      name: "Work",
      entity: "garden",
      revocable: false,
      resolver: "w.sol",
      fields: [{ name: "actionUID", type: "uint256" }],
    },
  },
  constraints: [
    {
      id: "x",
      kind: "sum",
      source_status: "implemented",
      statement: "Sums to 10000.",
      enforced_at: [{ file: "y.sol", lines: "1-2" }],
      holes: [],
    },
  ],
  state_machines: [
    {
      id: "work-display-status",
      source_status: "implemented",
      kind: "executable",
      vocabulary: "domain",
      states: [{ name: "pending", storage: "protocol" }],
      transitions: [],
    },
    {
      id: "pool",
      source_status: "specified",
      kind: "executable",
      vocabulary: "pool-state",
      spec_source: "spec.md",
      planned_anchor: { file: "pool.sol", symbol: "PoolState" },
      states: [{ name: "Ready", storage: "on-chain" }],
      transitions: [{ from: ["Ready"], to: ["Ready"], layer: "on-chain", mechanism: "markPoolReady | guard" }],
    },
  ],
  integrations: [
    {
      id: "karma",
      display: "Karma GAP",
      definition: "Project reporting.",
      contract_source: "a.sol",
      deployment_fields: ["karmaGAPModule"],
      indexer_contracts: [],
      additional_sources: [],
      matrix_column: "Karma GAP",
    },
  ],
  integration_matrix: {
    protocols: ["Karma GAP", "Unlock"],
    column_notes: { Unlock: "Vocabulary mapping only." },
    rows: [{ ref: "entity:garden", label: "Garden", cells: { "Karma GAP": "Project" } }],
  },
  pattern_watches: [],
  known_issues: [{ id: "k", statement: "An issue.", anchors: ["a.sol"] }],
};

const miniProjections = {
  version: 1,
  capabilities: [
    {
      ref: "entity:garden",
      implementation: "implemented",
      deployment: "deployed",
      activation: "active",
      integration: "integrated",
      availability: "available",
      evidence: [{ file: "a.sol", note: "Deployed source." }],
      verified_at: "2026-07-25",
    },
  ],
  human_concepts: [
    {
      ref: "entity:garden",
      plain_name: "A community",
      why_it_matters: "It coordinates work.",
      who_touches_it: ["Gardener"],
      example: "A local garden.",
      aliases: ["community garden"],
      not_confused_with: ["wallet"],
    },
    {
      ref: "persona:gardener",
      plain_name: "A person doing work",
      why_it_matters: "The work starts here.",
      who_touches_it: ["Operator"],
      example: "A person plants a tree.",
      aliases: ["field worker"],
      not_confused_with: ["Operator"],
    },
  ],
  persona_journeys: [
    {
      ref: "persona:gardener",
      context: "People in the field.",
      engagements: [
        {
          when: "After doing the work",
          what: "Submit it.",
          where: ["client"],
          term_refs: ["entity:garden"],
          guide: "/community/gardener-guide/uploading-your-work",
          code: ["a.sol"],
        },
      ],
    },
  ],
  marketing_claims: [
    {
      id: "garden",
      claim: "Gardens coordinate work.",
      audience: ["community"],
      maturity: "available",
      term_refs: ["entity:garden"],
      evidence: [{ file: "a.sol", note: "Deployed source." }],
      safe_wording: "Communities can coordinate work in a Garden.",
      verified_at: "2026-07-25",
    },
  ],
};

test("every sidecar anchor file is covered by the Ontology ci-gate matcher", () => {
  const sidecar = JSON.parse(
    readFileSync(new URL("../../packages/shared/src/ontology/green-goods-ontology.json", import.meta.url), "utf8")
  );
  for (const file of collectAnchorFiles(sidecar)) {
    assert.ok(
      expectedWorkflowNames([file]).includes("Ontology"),
      `sidecar anchor is outside the Ontology workflow path filter: ${file}`
    );
  }
  // A planned anchor does not exist yet; the check flags its arrival, so creating it must run the check.
  for (const { anchor } of collectPlannedAnchors(sidecar)) {
    assert.ok(
      expectedWorkflowNames([anchor.file]).includes("Ontology"),
      `planned anchor is outside the Ontology workflow path filter: ${anchor.file}`
    );
  }
});

test("every projection evidence file is covered by the Ontology ci-gate matcher", () => {
  const projections = JSON.parse(
    readFileSync("packages/shared/src/ontology/green-goods-projections.json", "utf8")
  );
  for (const file of collectProjectionFiles(projections)) {
    // A folder (a journey step's code) is covered when a file inside it starts the workflow.
    const probe = statSync(file, { throwIfNoEntry: false })?.isDirectory() ? `${file}/__ontology_probe__.tsx` : file;
    assert.ok(
      expectedWorkflowNames([probe]).includes("Ontology"),
      `projection evidence is outside the Ontology workflow path filter: ${file}`
    );
  }
});

test("every record status's guide page is covered by the Ontology ci-gate matcher", () => {
  const projections = JSON.parse(readFileSync("packages/shared/src/ontology/green-goods-projections.json", "utf8"));
  const pages = collectStatusGuideFiles(process.cwd(), projections);
  assert.ok(pages.size > 0, "no status guide page resolved");
  for (const file of pages) {
    assert.ok(expectedWorkflowNames([file]).includes("Ontology"), `status guide page is outside the Ontology workflow path filter: ${file}`);
  }
});

test("every file the checker reads directly is covered by the Ontology ci-gate matcher", () => {
  for (const file of CHECKER_INPUT_PATHS) {
    assert.ok(expectedWorkflowNames([file]).includes("Ontology"), `checker input is outside the Ontology workflow path filter: ${file}`);
  }
});

test("renderers are deterministic", () => {
  assert.equal(
    renderOntologyMdx(miniOntology, miniProjections),
    renderOntologyMdx(miniOntology, miniProjections)
  );
  assert.equal(renderEntityMatrixMdx(miniOntology), renderEntityMatrixMdx(miniOntology));
  assert.equal(renderMarketingClaimsMdx(miniProjections), renderMarketingClaimsMdx(miniProjections));
  assert.equal(renderAgentManifest(miniOntology, miniProjections), renderAgentManifest(miniOntology, miniProjections));
});

test("ontology renderer omits an empty specified-machines section", () => {
  const implemented = structuredClone(miniOntology);
  implemented.state_machines = implemented.state_machines.map((machine) => ({
    ...machine,
    source_status: "implemented",
    planned_anchor: undefined,
  }));

  const rendered = renderOntologyMdx(implemented, miniProjections);
  assert.equal(rendered.includes("Specified machines without an implemented source"), false);
});

test("matrix columns must be claimed by one integration or carry a note", () => {
  assert.deepEqual(checkSidecarIntegrity(miniOntology, () => true).filter((error) => /matrix/.test(error)), []);
  const unmapped = structuredClone(miniOntology);
  delete unmapped.integration_matrix.column_notes.Unlock;
  assert.ok(checkSidecarIntegrity(unmapped, () => true).some((error) => error.includes('matrix column "Unlock": no integration claims it')));
  const duplicate = structuredClone(miniOntology);
  duplicate.integrations.push({ ...duplicate.integrations[0], id: "karma-two" });
  assert.ok(checkSidecarIntegrity(duplicate, () => true).some((error) => error.includes('"Karma GAP" is already claimed by karma')));
  const conflicting = structuredClone(miniOntology);
  conflicting.integration_matrix.column_notes["Karma GAP"] = "Also noted.";
  assert.ok(checkSidecarIntegrity(conflicting, () => true).some((error) => error.includes("notes describe unclaimed columns only")));
  const missing = structuredClone(miniOntology);
  delete missing.integrations[0].matrix_column;
  assert.ok(checkSidecarIntegrity(missing, () => true).some((error) => error.includes("matrix_column is required")));
  const undeclared = structuredClone(miniOntology);
  undeclared.integrations[0].matrix_column = "Nope";
  assert.ok(checkSidecarIntegrity(undeclared, () => true).some((error) => error.includes('"Nope" is not a declared integration_matrix protocol')));
});

test("matrix renderer reports code integrations and recorded networks per column", () => {
  const integrations = {
    karma: {
      display: "Karma GAP",
      networks: [{ chainId: 42161, name: "Arbitrum One", status: "Deployed", recorded: ["karmaGAPModule"] }],
      totalNetworks: 4,
      indexedContracts: [],
    },
  };
  const matrix = renderEntityMatrixMdx(miniOntology, { integrations });
  assert.ok(matrix.includes("| Karma GAP | [Karma GAP](/builders/integrations/karma) | Arbitrum One (Deployed) | 1 |"), matrix);
  assert.ok(matrix.includes("| Unlock | Vocabulary mapping only, no code integration | — | 0 |"), matrix);
  assert.ok(matrix.includes("- **Unlock**: Vocabulary mapping only."), matrix);
  assert.equal(matrix.includes("Active integrations"), false);
  assert.ok(renderEntityMatrixMdx(miniOntology).includes("deployment data not supplied"));
});

test("matrix renderer lists mapped terms per protocol and escapes pipes in mechanisms", () => {
  const matrix = renderEntityMatrixMdx(miniOntology);
  assert.ok(matrix.includes("| Garden | Project | Entity |"), matrix);
  const reference = renderOntologyMdx(miniOntology, miniProjections);
  assert.ok(reference.includes("markPoolReady \\| guard"));
  assert.ok(matrix.includes("### Karma GAP"));
  assert.equal(matrix.includes("### Unlock"), false, "a column with no mapped terms gets no section");
  assert.ok(matrix.includes("Protocols in the matrix with no mapped terms yet: Unlock."), matrix);
});

test("integrity rejects undeclared executable transition endpoints and relationship targets", () => {
  const broken = structuredClone(miniOntology);
  broken.entities[0].relationships = [{ to: "missing", kind: "points-to" }];
  broken.state_machines[0].transitions = [
    { from: ["pending"], to: ["missing"], layer: "derived", mechanism: "bad" },
  ];
  const errors = checkSidecarIntegrity(broken, () => true);
  assert.ok(errors.some((error) => error.includes('undeclared state "missing"')));
  assert.ok(errors.some((error) => error.includes('unknown entity "missing"')));
});

test("integration metadata requires unique deployment fields and existing sources", () => {
  const broken = structuredClone(miniOntology);
  broken.integrations = [
    {
      id: "Bad Integration",
      display: "Bad",
      definition: "Broken fixture.",
      contract_source: "missing.sol",
      deployment_fields: ["module", "module"],
      remote_deployment_fields: { receiver: { 2: 1 }, module: { 2: 2 } },
      indexer_contracts: [],
      additional_sources: ["missing.ts"],
    },
  ];

  const errors = checkSidecarIntegrity(broken, () => false);
  assert.ok(errors.includes("integration Bad Integration: id must be kebab-case"));
  assert.ok(errors.includes("integration Bad Integration: deployment_fields contains duplicates"));
  assert.ok(errors.includes("integration Bad Integration: source does not exist: missing.sol"));
  assert.ok(errors.includes("integration Bad Integration: source does not exist: missing.ts"));
  assert.ok(errors.includes("integration Bad Integration: remote_deployment_fields names receiver, which is not a deployment field"));
  assert.ok(errors.includes("integration Bad Integration: remote_deployment_fields.module must map a chain id to a different chain id"));
});

test("specified constraints and state machines require specs and planned anchors", () => {
  const broken = structuredClone(miniOntology);
  broken.constraints[0] = {
    ...broken.constraints[0],
    source_status: "specified",
    enforced_at: [],
  };
  delete broken.state_machines[1].planned_anchor;

  const errors = checkSidecarIntegrity(broken, () => true);
  assert.ok(errors.includes("constraint x: specified source requires spec_source"));
  assert.ok(errors.includes("constraint x: specified source requires planned_anchor"));
  assert.ok(errors.includes("state machine pool: specified source requires planned_anchor"));
});

test("planned arrival covers vocabularies, constraints, and state machines", () => {
  const ontology = structuredClone(miniOntology);
  ontology.constraints.push({
    id: "planned-constraint",
    kind: "functional",
    source_status: "specified",
    spec_source: "spec.md",
    planned_anchor: { file: "needs.sol", symbol: "NeedsResolver" },
    statement: "Needs stay scoped to their garden.",
    enforced_at: [],
    holes: [],
  });

  assert.deepEqual(collectPlannedAnchors(ontology), [
    {
      kind: "vocabulary",
      id: "pool-state",
      anchor: { file: "b.sol", symbol: "PoolState" },
    },
    {
      kind: "constraint",
      id: "planned-constraint",
      anchor: { file: "needs.sol", symbol: "NeedsResolver" },
    },
    {
      kind: "state machine",
      id: "pool",
      anchor: { file: "pool.sol", symbol: "PoolState" },
    },
  ]);
  assert.equal(sourceContainsSymbol("// NeedsResolver\ncontract Other {}", "NeedsResolver"), false);
  assert.equal(sourceContainsSymbol("contract NeedsResolver {}", "NeedsResolver"), true);
});

test("integrity rejects missing, unknown, and duplicated surfaces", () => {
  const broken = structuredClone(miniOntology);
  broken.entities[0].surfaces = ["admin", "dashboard", "admin"];
  delete broken.personas[0].surfaces;

  const errors = checkSidecarIntegrity(broken, () => true);
  assert.ok(errors.includes('entity garden: unknown surface "dashboard"'));
  assert.ok(errors.includes('entity garden: duplicate surface "admin"'));
  assert.ok(
    errors.includes("persona gardener: surfaces is required and must list at least one surface")
  );
});

test("integrity rejects display labels that are not canonical members or carry no reason", () => {
  const broken = structuredClone(miniOntology);
  broken.vocabularies[0].canonical.display_labels = { WATER: "Water", SOLAR: "SOLAR" };

  const errors = checkSidecarIntegrity(broken, () => true);
  assert.ok(errors.includes('vocabulary domain: display_labels key "WATER" is not a canonical member'));
  assert.ok(
    errors.includes('vocabulary domain: display_labels["SOLAR"] repeats the wire name — drop the entry')
  );
  assert.ok(
    errors.includes("vocabulary domain: display_labels requires display_labels_note explaining the divergence")
  );
});

test("integrity accepts a documented display label and rejects an orphan note", () => {
  const labelled = structuredClone(miniOntology);
  labelled.vocabularies[0].canonical.display_labels = { SOLAR: "Solar Infrastructure" };
  labelled.vocabularies[0].canonical.display_labels_note = "Deployed enum keeps the short name.";
  assert.deepEqual(
    checkSidecarIntegrity(labelled, () => true).filter((error) => error.includes("display_labels")),
    []
  );

  const orphan = structuredClone(miniOntology);
  orphan.vocabularies[0].canonical.display_labels_note = "Explains nothing.";
  assert.ok(
    checkSidecarIntegrity(orphan, () => true).includes(
      "vocabulary domain: display_labels_note declared without display_labels"
    )
  );
});

test("integrity rejects an unknown schema entity and an unexplained missing one", () => {
  const broken = structuredClone(miniOntology);
  broken.schemas.work.entity = "nowhere";
  broken.schemas.orphan = {
    source_status: "implemented",
    source: "schemas.json",
    name: "Orphan",
    revocable: false,
    resolver: null,
    fields: [],
  };

  const errors = checkSidecarIntegrity(broken, () => true);
  assert.ok(errors.includes('schema work: entity "nowhere" is not a canonical entity'));
  assert.ok(
    errors.includes(
      'schema orphan: no entity back-reference — declare "entity" or explain the gap in "note"'
    )
  );
});

test("integrity rejects incomplete and duplicated supporting terms", () => {
  const broken = structuredClone(miniOntology);
  broken.supporting_terms = [
    { id: "outcome", display: "Outcome", reason: "Lives inside an Assessment." },
    { id: "outcome", display: "Outcome", reason: "" },
  ];

  const errors = checkSidecarIntegrity(broken, () => true);
  assert.ok(errors.includes('supporting_terms: duplicate id "outcome"'));
  assert.ok(errors.includes("supporting term outcome: reason is required"));
});

// A declared term is defined by the team with no code behind it. The two tag terms
// (lens, audience) carry the value lists every other declared term draws from.
const declaredTerms = [
  {
    id: "lens",
    display: "Lens",
    family: "concepts",
    source_status: "declared",
    semantic_status: "proposed",
    definition: "A team view.",
    owner: "product",
    lenses: ["product", "research"],
    audience: "team",
    publication: "never",
    members: [{ id: "product", display: "Product" }, { id: "research", display: "Research" }],
  },
  {
    id: "audience",
    display: "Audience",
    family: "concepts",
    source_status: "declared",
    semantic_status: "proposed",
    definition: "Who may read a record.",
    owner: "product",
    lenses: ["product"],
    audience: "team",
    publication: "never",
    members: [
      { id: "private", display: "Private" },
      { id: "team", display: "Team" },
      { id: "public", display: "Public" },
    ],
  },
  {
    id: "story",
    display: "Story",
    family: "outputs",
    source_status: "declared",
    semantic_status: "proposed",
    definition: "An account a garden publishes.",
    owner: "research",
    lenses: ["product", "research"],
    audience: "public",
    publication: "undecided",
    outside_matches: [{ vocabulary: "schema-org", term: "CreativeWork", match: "close" }],
  },
];

function withDeclaredTerms(mutate = () => {}) {
  const ontology = structuredClone(miniOntology);
  ontology.outside_vocabularies = [{ id: "schema-org", display: "schema.org", url: "https://schema.org/" }];
  ontology.declared_terms = structuredClone(declaredTerms);
  mutate(ontology, (id) => ontology.declared_terms.find((term) => term.id === id));
  return ontology;
}

const declaredErrors = (ontology) =>
  checkSidecarIntegrity(ontology, () => true).filter((error) => error.includes("declared") || error.startsWith("outside vocabular"));

test("garden and partner are audiences for records, never for a term", () => {
  const audienceErrors = (audience) => declaredErrors(withDeclaredTerms((_, term) => {
    term("audience").members.push({ id: "garden", display: "Garden" }, { id: "partner", display: "Partner" });
    Object.assign(term("story"), { audience, publication: "never" });
  }));
  for (const audience of ["garden", "partner"]) {
    assert.deepEqual(audienceErrors(audience), [
      `declared term story: audience "${audience}" is for records; a term in this public repository is team or public`,
    ]);
  }
  for (const audience of ["team", "public"]) assert.deepEqual(audienceErrors(audience), []);
});

test("every term says whether it may be published, and a team term never is", () => {
  const publicationErrors = (mutate) =>
    checkSidecarIntegrity(withDeclaredTerms(mutate), () => true).filter((error) => error.includes("publication"));
  assert.deepEqual(publicationErrors(), []);
  for (const value of ["with-approval", "undecided", "never"]) {
    assert.deepEqual(publicationErrors((_, term) => { term("story").publication = value; }), []);
  }
  const oneOf = "publication must be one of with-approval, undecided, never";
  for (const value of [undefined, "public", ["with-approval"]]) {
    assert.deepEqual(
      publicationErrors((ontology, term) => {
        for (const entry of [ontology.entities[0], ontology.personas[0], term("story")]) entry.publication = value;
      }),
      [`declared term story: ${oneOf}`, `entity garden: ${oneOf}`, `persona gardener: ${oneOf}`],
      String(value)
    );
  }
  // Undecided could still turn into a yes, so a team term may not be that either.
  for (const value of ["with-approval", "undecided"]) {
    assert.deepEqual(
      publicationErrors((ontology, term) => {
        term("audience").publication = value;
        Object.assign(ontology.entities[0], { audience: "team", publication: value });
      }),
      ["declared term audience", "entity garden"].map((label) => `${label}: audience "team" is never published, so publication must be never`)
    );
  }
});

const lexicon = { vocabulary: "example-lexicon", version: "2.1.0", record_types: ["org.example.claim.activity"] };
const withLexicon = (mutate = () => {}) =>
  withDeclaredTerms((ontology, term) => {
    ontology.outside_vocabularies.push({ id: "example-lexicon", display: "Example lexicon", url: "https://example.org/", version: "2.1.0" });
    for (const entry of [ontology.entities[0], term("story")]) {
      entry.outside_matches = [{ vocabulary: "example-lexicon", term: "org.example.claim.activity", match: "close" }];
    }
    mutate(ontology, term);
  });

test("a match to the lexicon names a record type that the pinned version defines", () => {
  const errorsFor = (mutate) => checkLexiconMatches(withLexicon(mutate), lexicon);
  assert.deepEqual(errorsFor(), []);
  assert.deepEqual(
    errorsFor((ontology, term) => {
      for (const entry of [ontology.entities[0], term("story")]) entry.outside_matches[0].term = "org.example.claim.promise";
    }),
    ["entity garden", "declared term story"].map(
      (label) => `${label}: outside match "org.example.claim.promise" is not a record type in example-lexicon 2.1.0`
    )
  );
  // The list answers for one version only, and a renamed vocabulary would leave its matches unchecked.
  for (const version of ["2.2.0", undefined]) {
    assert.match(errorsFor((ontology) => { ontology.outside_vocabularies[1].version = version; }).join("\n"), /example-lexicon: version .* is not the 2\.1\.0 that/);
  }
  assert.match(errorsFor((ontology) => { ontology.outside_vocabularies.pop(); }).join("\n"), /"example-lexicon" is not declared/);
  // Another vocabulary's terms are not record types, and a malformed list is the integrity check's to report.
  assert.deepEqual(errorsFor((_, term) => { term("story").outside_matches = [{ vocabulary: "schema-org", term: "CreativeWork", match: "close" }]; }), []);
  assert.deepEqual(errorsFor((_, term) => { term("story").outside_matches = { term: "x" }; }), []);
});

test("the manifest carries each term's publication value and the version a vocabulary was read at", () => {
  const ontology = withLexicon();
  const manifest = JSON.parse(renderAgentManifest(ontology, miniProjections));
  assert.deepEqual(
    Object.fromEntries(manifest.terms.map((term) => [term.id, term.publication])),
    { garden: "never", gardener: "never", lens: "never", audience: "never", story: "undecided" }
  );
  assert.equal(manifest.outside_vocabularies.find((vocabulary) => vocabulary.id === "example-lexicon").version, "2.1.0");
  const reference = renderOntologyMdx(ontology, miniProjections);
  assert.equal(reference.split("Example lexicon 2.1.0 org.example.claim.activity (close)").length - 1, 2);
});

test("a complete declared term passes, and each required field is enforced", () => {
  assert.deepEqual(declaredErrors(withDeclaredTerms()), []);

  for (const field of ["definition", "owner", "lenses", "audience"]) {
    const errors = declaredErrors(withDeclaredTerms((_, term) => delete term("story")[field]));
    assert.ok(errors.includes(`declared term story: ${field} is required`), `${field}: ${errors.join("; ")}`);
  }
  const wrongTags = withDeclaredTerms((_, term) => {
    Object.assign(term("story"), { owner: "finance", lenses: ["product", "finance"], audience: "private" });
  });
  assert.deepEqual(declaredErrors(wrongTags), [
    'declared term story: owner "finance" is not a lens',
    'declared term story: lens "finance" is not a lens',
    'declared term story: audience "private" cannot be declared in this public repository',
  ]);
  const unknownMatch = withDeclaredTerms((_, term) => {
    term("story").outside_matches = [{ vocabulary: "foaf", term: "Document", match: "same" }];
  });
  assert.deepEqual(declaredErrors(unknownMatch), [
    'declared term story: outside match vocabulary "foaf" is not a declared outside vocabulary',
    'declared term story: outside match "same" must be one of exact, close, broad, narrow, related',
  ]);
});

test("a declared term that names a code anchor fails", () => {
  const anchored = withDeclaredTerms((_, term) => {
    term("story").layers = { shared: [{ file: "packages/shared/src/types/domain.ts", symbol: "Story" }] };
  });
  assert.deepEqual(declaredErrors(anchored), [
    "declared term story: names a code anchor (layers); a declared term has no code behind it",
  ]);
});

test("a chain-backed term cannot be relabelled as declared", () => {
  const relabelled = withDeclaredTerms((ontology) => {
    ontology.vocabularies.find((vocabulary) => vocabulary.id === "domain").source_status = "declared";
    ontology.entities.find((entity) => entity.id === "garden").source_status = "declared";
    ontology.declared_terms.push({ ...structuredClone(declaredTerms[2]), id: "garden", display: "Garden" });
  });
  assert.deepEqual(declaredErrors(relabelled), [
    'vocabulary domain: source_status "declared" belongs to declared terms; this record stays implemented or specified',
    'entity garden: source_status "declared" belongs to declared terms; this record stays implemented or specified',
    "declared term garden: reuses the id of entity garden",
  ]);
});

test("every chain-backed record kind refuses the declared status and an unknown or missing one", () => {
  const relabelMessage = 'source_status "declared" belongs to declared terms; this record stays implemented or specified';
  const cases = [
    ["vocabulary", "domain", (ontology) => ontology.vocabularies.find((vocabulary) => vocabulary.id === "domain"), true],
    ["constraint", "x", (ontology) => ontology.constraints[0], true],
    ["state machine", "work-display-status", (ontology) => ontology.state_machines[0], true],
    ["schema", "work", (ontology) => ontology.schemas.work, true],
    ["entity", "garden", (ontology) => ontology.entities[0], false],
    ["persona", "gardener", (ontology) => ontology.personas[0], false],
  ];
  for (const [kind, id, pick, codeBacked] of cases) {
    const withStatus = (status) =>
      checkSidecarIntegrity(
        withDeclaredTerms((ontology) => {
          if (status === undefined) delete pick(ontology).source_status;
          else pick(ontology).source_status = status;
        }),
        () => true
      );
    assert.ok(withStatus("declared").includes(`${kind} ${id}: ${relabelMessage}`), `${kind} relabelled`);
    if (codeBacked) {
      assert.ok(withStatus("deprecated").includes(`${kind} ${id}: unknown source_status "deprecated"`), `${kind} unknown`);
      assert.ok(withStatus(undefined).includes(`${kind} ${id}: unknown source_status "undefined"`), `${kind} missing`);
    } else {
      assert.ok(withStatus("implemented").includes(`${kind} ${id}: carries no source_status`), `${kind} carries one`);
    }
  }
});

test("a declared term's fields have the types the reference and manifest render", () => {
  const errorsWith = (fields) =>
    checkSidecarIntegrity(withDeclaredTerms((_, term) => Object.assign(term("story"), fields)), () => true).filter(
      (error) => error.startsWith("declared term story:")
    );
  assert.deepEqual(errorsWith({ audience: ["private"] }), ["declared term story: audience must be text, not a list or object"]);
  assert.deepEqual(errorsWith({ owner: ["finance"], display: [""] }), [
    "declared term story: display must be text, not a list or object",
    "declared term story: owner must be text, not a list or object",
  ]);
  assert.deepEqual(errorsWith({ definition: [" "] }), ["declared term story: definition must be text, not a list or object"]);
  assert.deepEqual(errorsWith({ lenses: "research" }), ["declared term story: lenses must be a list of lenses"]);
  assert.deepEqual(errorsWith({ outside_matches: { vocabulary: "schema-org" } }), [
    "declared term story: outside_matches must be a list",
  ]);
  assert.deepEqual(errorsWith({ outside_matches: [null] }), [
    'declared term story: outside match vocabulary "undefined" is not a declared outside vocabulary',
    "declared term story: outside match needs a term",
    'declared term story: outside match "undefined" must be one of exact, close, broad, narrow, related',
  ]);
});

test("a declared term cannot take a constraint, state machine or schema id, or a relation-kind end type", () => {
  const reused = withDeclaredTerms((ontology) => {
    for (const id of ["x", "work-display-status", "work", "role", "integration"]) {
      ontology.declared_terms.push({ ...structuredClone(declaredTerms[2]), id, display: `Term ${id}` });
    }
  });
  assert.deepEqual(
    checkSidecarIntegrity(reused, () => true).filter((error) => error.includes("reuses the id") || error.includes("reserved")),
    [
      "declared term x: reuses the id of constraint x",
      "declared term work-display-status: reuses the id of state machine work-display-status",
      "declared term work: reuses the id of schema work",
      'declared term role: id "role" is reserved for relation-kind ends',
      'declared term integration: id "integration" is reserved for relation-kind ends',
    ]
  );
});

test("the declared role groups that mirror code match it", () => {
  const ontology = {
    declared_terms: [
      { id: "garden-member", role: { scope: "garden", hats: ["gardener", "evaluator", "steward", "owner", "funder", "community"] } },
      { id: "app-member-roles", role: { scope: "garden", hats: ["owner", "steward", "evaluator", "gardener"] } },
    ],
  };
  const guard = `function isGardenMember(IHatsModule hats, address garden, address account) internal view returns (bool) {
        return hats.isGardenerOf(garden, account) || hats.isEvaluatorOf(garden, account)
            || hats.isStewardOf(garden, account) || hats.isOwnerOf(garden, account) || hats.isFunderOf(garden, account)
            || hats.isCommunityOf(garden, account);
    }`;
  const membership = 'export type MemberRole = Extract<GardenRole, "owner" | "steward" | "evaluator" | "gardener">;';
  const sources = (overrides = {}) => (file) =>
    overrides[file] ?? (file.endsWith("GuardLib.sol") ? guard : file.endsWith("membership.ts") ? membership : null);
  assert.deepEqual(checkDeclaredRoleMirrors(ontology, sources()), []);

  const drifted = checkDeclaredRoleMirrors(
    ontology,
    sources({
      "packages/contracts/src/lib/CommitmentPooling/GuardLib.sol": guard.replace(" || hats.isFunderOf(garden, account)", ""),
      "packages/shared/src/modules/garden/membership.ts": membership.replace('"gardener"', '"gardener" | "funder"'),
    })
  );
  assert.deepEqual(drifted, [
    "declared term garden-member: its hats differ from isGardenMember in packages/contracts/src/lib/CommitmentPooling/GuardLib.sol (only in the term: [funder])",
    "declared term app-member-roles: its hats differ from MemberRole in packages/shared/src/modules/garden/membership.ts (only in the code: [funder])",
  ]);
  assert.deepEqual(checkDeclaredRoleMirrors({ declared_terms: [] }, sources()), [
    'declared role mirror: no declared term "garden-member"',
    'declared role mirror: no declared term "app-member-roles"',
  ]);
  assert.deepEqual(checkDeclaredRoleMirrors(ontology, sources({ "packages/shared/src/modules/garden/membership.ts": "" })), [
    "declared term app-member-roles: could not find MemberRole in packages/shared/src/modules/garden/membership.ts",
  ]);
});

test("a declared role names its scope, and a garden role group names real hats", () => {
  const roles = withDeclaredTerms((ontology, term) => {
    ontology.vocabularies.push({
      id: "garden-role",
      source_status: "implemented",
      definition: "Garden roles.",
      canonical: { ordered: true, value_scheme: "index", members: ["Gardener", "Owner"] },
      representations: [
        { id: "shared-ids", layer: "shared", file: "r.ts", symbol: "ROLES", extract: "ts-readonly-array", ordered: true, members: ["gardener", "owner"] },
      ],
      mappings: [],
    });
    const role = (id, family, value) => ({ ...structuredClone(declaredTerms[2]), id, display: id, family, role: value });
    ontology.declared_terms.push(
      role("garden-member", "actors", { scope: "garden", hats: ["gardener", "owner"] }),
      role("partner", "actors", { scope: "outside-garden" }),
    );
    term("story").role = { scope: "outside-garden" };
  });
  assert.deepEqual(declaredErrors(roles), ["declared term story: a role belongs to the actors family"]);

  const broken = structuredClone(roles);
  broken.declared_terms.find((entry) => entry.id === "garden-member").role.hats = ["gardener", "gardener", "operator"];
  broken.declared_terms.find((entry) => entry.id === "partner").role = { scope: "outside-garden", hats: ["owner"] };
  broken.declared_terms.find((entry) => entry.id === "story").role = { scope: "everywhere" };
  assert.deepEqual(declaredErrors(broken), [
    "declared term story: a role belongs to the actors family",
    "declared term story: role scope must be garden or outside-garden",
    'declared term garden-member: duplicate hat "gardener"',
    'declared term garden-member: hat "operator" is not a garden-role member',
    "declared term partner: a role outside a garden holds no hats",
  ]);
});

const loopFixture = {
  source: "The brief.",
  steps: [
    {
      id: "needs",
      display: "Needs",
      entities: ["garden"],
      season_steps: [{ id: "assess", display: "Assess", roles: [{ ref: "persona:gardener", does: "names needs" }] }],
    },
  ],
};

test("the loop names existing entities, and each season step names its roles", () => {
  const loopErrors = (ontology) => checkSidecarIntegrity(ontology, () => true).filter((error) => error.startsWith("loop"));
  assert.deepEqual(loopErrors(withDeclaredTerms((ontology) => { ontology.loop = structuredClone(loopFixture); })), []);

  const broken = withDeclaredTerms((ontology) => {
    ontology.loop = structuredClone(loopFixture);
    const [step] = ontology.loop.steps;
    step.entities.push("nope");
    step.season_steps.push(
      { id: "open", display: "Open", roles: [] },
      { id: "assess", display: "Assess again", roles: [{ ref: "persona:nobody", does: "x" }, { ref: "declared:story", does: "x" }] },
    );
  });
  assert.deepEqual(loopErrors(broken), [
    'loop step needs: entity "nope" does not exist',
    "loop season step open: names no role",
    'loop: duplicate season step id "assess"',
    'loop season step assess: role "persona:nobody" is not a persona or a declared role',
    'loop season step assess: role "declared:story" is not a persona or a declared role',
  ]);
});

test("the reference and agent manifest carry declared terms and the loop", () => {
  const ontology = withDeclaredTerms((value) => { value.loop = structuredClone(loopFixture); });
  const reference = renderOntologyMdx(ontology, miniProjections);
  assert.match(reference, /^## Declared terms$/m);
  assert.match(reference, /<TermAnchor id="story" \/>\*\*Story\*\* \| outputs \| proposed \| Research \| Product · Research \| Public \| An account a garden publishes\. \| schema\.org CreativeWork \(close\) \|/);
  assert.match(reference, /^## The loop$/m);
  assert.match(reference, /\| \*\*Needs\*\* \| Assess \| Gardener names needs \| Garden \|/);
  assert.equal(renderOntologyMdx(miniOntology, miniProjections).includes("## Declared terms"), false);

  const manifest = JSON.parse(renderAgentManifest(ontology, miniProjections));
  const story = manifest.terms.find((term) => term.ref === "declared:story");
  assert.deepEqual(
    { kind: story.kind, family: story.family, owner: story.owner, lenses: story.lenses, audience: story.audience },
    { kind: "declared", family: "outputs", owner: "research", lenses: ["product", "research"], audience: "public" }
  );
  assert.deepEqual(manifest.loop, ontology.loop);
});

const familyFixture = (ontology) => {
  ontology.entities[0].relationships = [
    { to: "garden", kind: "anchored-to" },
    { to: "garden", kind: "records", note: "a second kind" },
  ];
  ontology.relationship_families = [
    { id: "structure", display: "Structure", semantic_status: "canonical", definition: "How records sit inside one another.", kinds: ["anchored-to"] },
    { id: "record", display: "Record", semantic_status: "canonical", definition: "What the signed record holds.", kinds: ["records"] },
  ];
};
const familyErrors = (mutate) =>
  checkSidecarIntegrity(
    withDeclaredTerms((ontology) => {
      familyFixture(ontology);
      mutate(ontology);
    }),
    () => true
  ).filter((error) => error.includes("famil"));

test("every entity relationship kind belongs to exactly one relationship family", () => {
  assert.deepEqual(familyErrors(() => {}), []);
  assert.deepEqual(
    familyErrors((ontology) => {
      ontology.entities[0].relationships.push({ to: "garden", kind: "funds" });
      ontology.relationship_families[1].kinds.push("anchored-to", "no-such-kind");
    }),
    [
      'relationship family record: kind "anchored-to" is already in family structure',
      'relationship family record: kind "no-such-kind" is not an entity relationship kind',
      'relationship kind "funds" belongs to no family',
    ]
  );
  assert.deepEqual(
    familyErrors((ontology) => {
      Object.assign(ontology.relationship_families[0], { id: "Structure", display: "", definition: ["x"], semantic_status: "draft" });
      ontology.relationship_families[1].kinds = [];
      ontology.relationship_families.push({ ...structuredClone(ontology.relationship_families[1]), kinds: ["records"] });
    }),
    [
      "relationship family Structure: id must be kebab-case",
      "relationship family Structure: display must be text",
      "relationship family Structure: definition must be text",
      "relationship family Structure: semantic_status must be canonical or proposed",
      "relationship family record: kinds must list at least one kind",
      'relationship families: duplicate id "record"',
    ]
  );
  assert.deepEqual(
    familyErrors((ontology) => delete ontology.relationship_families),
    ["entity relationships need relationship_families"]
  );
});

test("the reference and agent manifest carry the relationship families", () => {
  const ontology = withDeclaredTerms(familyFixture);
  const reference = renderOntologyMdx(ontology, miniProjections);
  assert.match(reference, /^## Relationship families$/m);
  assert.match(reference, /\| \*\*Structure\*\* \| How records sit inside one another\. \| `anchored-to` \|/);
  assert.equal(renderOntologyMdx(miniOntology, miniProjections).includes("## Relationship families"), false);
  const manifest = JSON.parse(renderAgentManifest(ontology, miniProjections));
  assert.deepEqual(manifest.relationship_families, ontology.relationship_families);
});

test("an entity's outside matches are pointers checked like a declared term's, and change no other check", () => {
  const withMatches = (matches) =>
    withDeclaredTerms((ontology) => {
      ontology.entities[0].outside_matches = matches;
    });
  const valid = withMatches([{ vocabulary: "schema-org", term: "Organization", match: "close" }]);
  assert.deepEqual(checkSidecarIntegrity(valid, () => true), checkSidecarIntegrity(withDeclaredTerms(), () => true));
  assert.deepEqual(
    checkSidecarIntegrity(withMatches([{ vocabulary: "foaf", term: "", match: "same" }]), () => true).filter((error) =>
      error.startsWith("entity garden:")
    ),
    [
      'entity garden: outside match vocabulary "foaf" is not a declared outside vocabulary',
      "entity garden: outside match needs a term",
      'entity garden: outside match "same" must be one of exact, close, broad, narrow, related',
    ]
  );
  assert.deepEqual(
    checkSidecarIntegrity(withMatches({ term: "Organization" }), () => true).filter((error) => error.startsWith("entity garden:")),
    ["entity garden: outside_matches must be a list"]
  );
  const organization = { vocabulary: "schema-org", term: "Organization", match: "close" };
  assert.deepEqual(
    checkSidecarIntegrity(withMatches([organization, { ...organization }, { ...organization, term: "Place", conforms: true }]), () => true).filter(
      (error) => error.startsWith("entity garden:")
    ),
    [
      'entity garden: duplicate outside match "schema-org Organization"',
      'entity garden: outside match has unknown field "conforms"',
    ]
  );
  // A match changes no chain-backed check: a missing anchor file fails the same way with or without one.
  const missingFiles = (ontology) => checkSidecarIntegrity(ontology, () => false);
  assert.deepEqual(missingFiles(valid), missingFiles(withDeclaredTerms()));
  assert.ok(missingFiles(valid).some((error) => error.includes("a.sol")), "the broken anchor is still reported");

  const reference = renderOntologyMdx(valid, miniProjections);
  assert.match(reference, /^## Outside matches for entities$/m);
  assert.match(reference, /\| \*\*Garden\*\* \| schema\.org Organization \(close\) \|/);
  assert.equal(renderOntologyMdx(withDeclaredTerms(), miniProjections).includes("## Outside matches for entities"), false);
  const garden = JSON.parse(renderAgentManifest(valid, miniProjections)).terms.find((term) => term.ref === "entity:garden");
  assert.deepEqual(garden.outside_matches, [{ vocabulary: "schema-org", term: "Organization", match: "close" }]);
});

test("relation kinds name the record types they link, and the manifest carries them with the integrations", () => {
  const kind = (id, from, to) => ({ id, display: id, semantic_status: "proposed", definition: `${id} link.`, from, to });
  const valid = withDeclaredTerms((ontology) => {
    ontology.relation_kinds = [kind("based-in", ["story", "garden"], ["story"]), kind("uses", ["garden"], ["integration"]), kind("holds-role", ["*"], ["role"])];
  });
  const kindErrors = (ontology) => checkSidecarIntegrity(ontology, () => true).filter((error) => error.startsWith("relation kind"));
  assert.deepEqual(kindErrors(valid), []);

  const broken = structuredClone(valid);
  broken.relation_kinds.push(kind("based-in", ["nope"], []), { ...kind("x", ["garden"], ["garden"]), definition: "" });
  assert.deepEqual(kindErrors(broken), [
    'relation kinds: duplicate id "based-in"',
    'relation kind based-in: type "nope" is not an entity, a declared term, role, integration or *',
    "relation kind based-in: to must name at least one type",
    "relation kind x: definition is required",
  ]);

  const manifest = JSON.parse(renderAgentManifest(valid, miniProjections));
  assert.deepEqual(manifest.relation_kinds, valid.relation_kinds);
  assert.deepEqual(manifest.integrations, [{ id: "karma", display: "Karma GAP", definition: "Project reporting." }]);
  assert.match(renderOntologyMdx(valid, miniProjections), /^\| \*\*uses\*\* \| Garden \| integration \| uses link\. \|$/m);
});

test("every label an agent can look up resolves to one term", () => {
  const ontology = withDeclaredTerms();
  assert.deepEqual(checkProjectionIntegrity(ontology, miniProjections, () => true).filter((error) => error.startsWith("lookup")), []);
  const clashing = structuredClone(miniProjections);
  clashing.human_concepts[0].aliases.push("Story", "Gardener");
  assert.deepEqual(checkProjectionIntegrity(ontology, clashing, () => true).filter((error) => error.startsWith("lookup")), [
    'lookup "gardener" resolves to both entity:garden and persona:gardener',
    'lookup "story" resolves to both entity:garden and declared:story',
  ]);
});

test("projection integrity requires capability and human coverage", () => {
  const broken = structuredClone(miniProjections);
  broken.capabilities = [];
  broken.human_concepts = broken.human_concepts.slice(0, 1);
  const errors = checkProjectionIntegrity(miniOntology, broken, () => true);
  assert.ok(errors.includes("capabilities: missing entity:garden"));
  assert.ok(errors.includes("human concepts: missing persona:gardener"));
});

test("generation requires a note on every marketing claim evidence entry", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "ontology-claim-evidence-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = "packages/shared/src/ontology";
  for (const dir of ["scripts/quality", "scripts/docs", "scripts/data", source, "docs/docs/reference"]) {
    mkdirSync(path.join(root, dir), { recursive: true });
  }
  for (const name of ["check-ontology.mjs", "ontology-render.mjs"]) {
    copyFileSync(new URL(name, import.meta.url), path.join(root, "scripts/quality", name));
  }
  copyFileSync(new URL("../docs/generator-core.mjs", import.meta.url), path.join(root, "scripts/docs/generator-core.mjs"));
  const { vocabulary: id, version } = lexicon;
  const ontology = { ...miniOntology, personas: [], outside_vocabularies: [{ id, display: "Example lexicon", url: "https://example.org/", version }] };
  const projections = structuredClone(miniProjections);
  projections.persona_journeys = [];
  projections.human_concepts.pop();
  for (const file of ["a.sol", "g.md", "spec.md", "schemas.json", "w.sol", "y.sol", "second.sol"]) {
    writeFileSync(path.join(root, file), "");
  }
  writeFileSync(path.join(root, "scripts/data/qa-test-catalog.json"), JSON.stringify({ cases: [] }));
  writeFileSync(path.join(root, "scripts/data/hypercerts-lexicon-records.json"), JSON.stringify(lexicon));
  writeFileSync(path.join(root, source, "green-goods-ontology.json"), JSON.stringify(ontology));
  const manifest = path.join(root, source, "agent-manifest.generated.json");
  writeFileSync(manifest, "previous manifest");
  const claim = projections.marketing_claims[0];
  const second = { file: "second.sol", note: "" };
  claim.evidence.push(second);
  const generate = () => {
    writeFileSync(path.join(root, source, "green-goods-projections.json"), JSON.stringify(projections));
    return execFileSync(process.execPath, [path.join(root, "scripts/quality/check-ontology.mjs"), "--generate"], {
      stdio: "pipe",
    });
  };
  for (const note of [undefined, "  ", 42]) {
    second.note = note;
    assert.throws(generate, /marketing claim garden: evidence entry 2 \(second\.sol\) needs a nonblank note/);
    assert.equal(readFileSync(manifest, "utf8"), "previous manifest");
  }
  second.note = "Confirms the garden coordinates work.";
  generate();
  const { safe_claims: claims } = JSON.parse(readFileSync(manifest, "utf8")).terms[0];
  assert.deepEqual(claims[0].evidence, claim.evidence);
});

test("status labels may repeat on different records but each lookup must have one meaning", () => {
  const source = structuredClone(miniProjections);
  const entry = {
    meaning: "The steward accepted it.", example: "Your request was approved.",
    guide: "/community/gardener-guide/make-a-promise", source_of_truth: ["scripts/quality/check-ontology.mjs"],
  };
  source.community_terms = [
    { ...entry, id: "approved-work", status: { label: "Approved", record: "work submission" } },
    { ...entry, id: "approved-participation", status: { label: "Approved", record: "participation request" } },
  ];
  assert.deepEqual(checkProjectionIntegrity(miniOntology, source, () => true), []);
  source.community_terms.push(
    { id: "second-approval", status: { label: "approved", record: "Work Submission" } },
    { id: "unscoped", status: { label: "Kept" } },
  );
  const errors = checkProjectionIntegrity(miniOntology, source, () => true);
  assert.ok(errors.some((error) => error.startsWith("record statuses: duplicate")));
  assert.ok(errors.some((error) => error.startsWith("status unscoped:")));
});

test("status definitions validate every field exposed to agents", async (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), "ontology-status-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = path.join(temp, "repo");
  const docs = path.join(root, "docs/docs");
  mkdirSync(docs, { recursive: true });
  writeFileSync(path.join(docs, "old-name.mdx"), "---\nslug: '/guide/current'\n---\n");
  writeFileSync(path.join(docs, "draft.md"), "---\nslug: /guide/draft\ndraft: true\n---\n");
  writeFileSync(path.join(temp, "outside.md"), "outside the repository");
  symlinkSync(path.join(temp, "outside.md"), path.join(root, "outside-link.md"));
  const term = {
    id: "approved", status: { label: "Approved", record: "submission" },
    meaning: "A steward accepted this work.", example: "Your submission reads Approved.",
    guide: "/guide/current", source_of_truth: ["docs/docs/old-name.mdx"],
  };
  const validate = (overrides) => checkProjectionIntegrity(miniOntology, {
    ...miniProjections, community_terms: [{ ...term, ...overrides }, { id: "ordinary-glossary-term" }],
  }, () => true, root);

  await t.test("meaning and example must each contain text", () => {
    for (const field of ["meaning", "example"]) {
      for (const value of [undefined, "  ", 42]) {
        assert.ok(validate({ [field]: value }).some((error) => error.includes(`status approved: ${field}`)));
      }
    }
  });
  await t.test("guide URLs must use a published slug and a well-formed fragment", () => {
    assert.deepEqual(validate({}), []);
    assert.deepEqual(validate({ guide: "/guide/current#review" }), []);
    for (const guide of [
      undefined, 42, " ", "//elsewhere.test/guide", "guide/current", "/old-name", "/guide/draft",
      "/guide/current#", "/guide/current#bad%2", "/guide/current#a#b", "/guide/../guide/current",
    ]) {
      assert.ok(validate({ guide }).some((error) => error.includes("status approved: guide")), String(guide));
    }
  });
  await t.test("every evidence entry must resolve to a file inside the repository", () => {
    for (const evidence of [
      undefined, [], "docs/docs/old-name.mdx", [" "], [null], ["docs"], ["../outside.md"],
      ["/outside.md"], ["outside-link.md"], [...term.source_of_truth, "missing.ts"],
    ]) {
      assert.ok(validate({ source_of_truth: evidence }).some((error) => error.includes("status approved: source_of_truth")), JSON.stringify(evidence));
    }
  });
});

test("generating an anchored status rebuilds the current guides before replacing the agent manifest", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "ontology-generate-status-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const reference = path.join(root, "docs/docs/reference/ontology.generated.mdx");
  const claims = path.join(root, "docs/claims.generated.md");
  const agent = path.join(root, "packages/shared/src/ontology/agent-manifest.generated.json");
  const guide = path.join(root, "docs/docs/guide.mdx");
  const page = path.join(root, "docs/build/site/guide.html");
  for (const file of [reference, agent, page]) mkdirSync(path.dirname(file), { recursive: true });
  for (const file of [reference, claims, agent]) writeFileSync(file, "previous contents");
  writeFileSync(page, '<h2 id="old">Old</h2>');
  writeFileSync(guide, '<h2 id="new">New</h2>');
  const status = {
    id: "approved", status: { label: "Approved", record: "work" }, guide: "/guide#old",
    meaning: "A steward accepted this work.", example: "This submission reads Approved.", source_of_truth: ["a.sol"],
  };
  const projections = { ...miniProjections, community_terms: [status] };
  let builds = 0;
  function build() {
    builds++;
    assert.equal(readFileSync(reference, "utf8"), renderOntologyMdx(miniOntology, projections));
    assert.equal(readFileSync(agent, "utf8"), "previous contents");
    copyFileSync(guide, page);
    const id = status.guide.split("#")[1];
    if (!readFileSync(page, "utf8").includes(`id="${id}"`)) throw new Error("Missing guide fragment");
  }
  assert.throws(() => generateOntologyArtifacts(root, miniOntology, projections, build), /Missing guide fragment/);
  for (const file of [reference, claims, agent]) assert.equal(readFileSync(file, "utf8"), "previous contents");
  status.guide = "/guide#new";
  generateOntologyArtifacts(root, miniOntology, projections, build);
  assert.equal(builds, 2);
  assert.equal(readFileSync(agent, "utf8"), renderAgentManifest(miniOntology, projections));

});

test("projection integrity requires a journey per persona and a built interaction to say where and show its code", () => {
  const missing = structuredClone(miniProjections);
  missing.persona_journeys = [];
  assert.ok(checkProjectionIntegrity(miniOntology, missing, () => true).includes("persona journeys: missing persona:gardener"));

  const broken = structuredClone(miniProjections);
  Object.assign(broken.persona_journeys[0].engagements[0], { where: ["kiosk"], code: [], guide: "joining a garden" });
  broken.persona_journeys[0].engagements.push({ when: "Later", what: "", where: [], term_refs: ["entity:nothing"], code: [] });
  const errors = checkProjectionIntegrity(miniOntology, broken, () => true);
  const first = "persona journey persona:gardener engagement 1";
  assert.ok(errors.includes(`${first}: unknown surface "kiosk"`));
  assert.ok(errors.includes(`${first}: code is required once the interaction is built`));
  assert.ok(errors.some((error) => error.startsWith(`${first}: guide must be a docs route`)));
  const second = "persona journey persona:gardener engagement 2";
  assert.ok(errors.includes(`${second}: what is required`));
  assert.ok(errors.includes(`${second}: unknown term entity:nothing`));
  assert.ok(errors.includes(`${second}: where is required once the interaction is built`));

  // While a term it relies on is only planned, an interaction may name no surface and no code yet.
  const planned = structuredClone(miniProjections);
  Object.assign(planned.capabilities[0], { implementation: "not-implemented", deployment: "not-deployed", activation: "inactive", integration: "not-integrated", availability: "planned" });
  planned.marketing_claims = [];
  Object.assign(planned.persona_journeys[0].engagements[0], { where: [], code: [] });
  assert.deepEqual(checkProjectionIntegrity(miniOntology, planned, () => true), []);

  // A code path a journey points at must exist.
  const gone = checkProjectionIntegrity(miniOntology, miniProjections, (file) => file !== "a.sol");
  assert.ok(gone.includes("persona journey persona:gardener engagement 1: code path does not exist: a.sol"));
});
test("projection integrity rejects unsupported availability", () => {
  const broken = structuredClone(miniProjections);
  broken.capabilities[0].activation = "inactive";
  broken.capabilities[0].integration = "not-integrated";
  const errors = checkProjectionIntegrity(miniOntology, broken, () => true);
  assert.ok(
    errors.includes("capability entity:garden: available requires deployed, active, and integrated")
  );
});

test("QA catalog roles resolve to ontology personas or sentinels", () => {
  const catalog = {cases: [{id: "A", role: "gardener"}, {id: "B", role: "any"}, {id: "C", role: "none"}]};
  assert.deepEqual(checkQaCatalogRoles(miniOntology, catalog), []);

  const errors = checkQaCatalogRoles(miniOntology, {cases: [{id: "D", role: "deployer"}]});
  assert.ok(errors.some((error) => error.includes('role "deployer"')));
});

test("projection integrity validates chain-scoped availability and evidence", () => {
  const broken = structuredClone(miniProjections);
  broken.capabilities[0].chains = {
    "42161": {
      deployment: "deployed",
      activation: "inactive",
      integration: "not-integrated",
      availability: "available",
      evidence: [],
      verified_at: "16-08-2026",
    },
  };
  const errors = checkProjectionIntegrity(miniOntology, broken, () => true);
  assert.ok(
    errors.includes(
      "capability entity:garden chain 42161: available requires deployed, active, and integrated"
    )
  );
  assert.ok(errors.includes("capability entity:garden chain 42161: evidence is required"));
  assert.ok(
    errors.includes("capability entity:garden chain 42161: verified_at must be YYYY-MM-DD")
  );
});

test("projection integrity rejects available capabilities without deployment", () => {
  const broken = structuredClone(miniProjections);
  broken.capabilities[0].deployment = "not-deployed";
  broken.capabilities[0].chains = {
    "42161": {
      deployment: "not-deployed",
      activation: "active",
      integration: "integrated",
      availability: "available",
      evidence: [{ file: "chain-readback.json", note: "Hosted read-back." }],
      verified_at: "2026-08-16",
    },
  };
  const errors = checkProjectionIntegrity(miniOntology, broken, () => true);
  assert.ok(
    errors.includes("capability entity:garden: available requires deployed, active, and integrated")
  );
  assert.ok(
    errors.includes(
      "capability entity:garden chain 42161: available requires deployed, active, and integrated"
    )
  );
});

test("projection evidence collection includes chain-scoped records", () => {
  const projections = structuredClone(miniProjections);
  projections.capabilities[0].chains = {
    "42161": {
      deployment: "deployed",
      activation: "active",
      integration: "integrated",
      availability: "available",
      evidence: [{ file: "chain-readback.json", note: "Hosted read-back." }],
      verified_at: "2026-08-16",
    },
  };
  assert.ok(collectProjectionFiles(projections).has("chain-readback.json"));
});


test("formal documentation owns definition locks and all glossary pointers have a destination", () => {
  const ontology = JSON.parse(readFileSync("packages/shared/src/ontology/green-goods-ontology.json", "utf8"));
  const projections = JSON.parse(readFileSync("packages/shared/src/ontology/green-goods-projections.json", "utf8"));
  const glossary = readFileSync("docs/docs/reference/glossary.generated.mdx", "utf8");
  const formal = renderOntologyMdx(ontology, projections);
  const checked = checkDomainDocumentation(ontology, projections, glossary, formal);
  assert.deepEqual(checked.fatal, []);
  assert.deepEqual(checked.findings, []);
  for (const term of [...ontology.entities, ...ontology.personas, ...ontology.supporting_terms, ...ontology.declared_terms]) {
    assert.ok(parseGlossaryAnchors(formal).has(term.id), term.id);
  }
  assert.ok(checkDomainDocumentation(ontology, projections, glossary, formal.replace('id="story"', 'id="lost-story"')).findings.some(f => f.subject === "docs:anchor:story"));
  const garden = ontology.entities.find(term => term.id === "garden");
  const tampered = formal.replace(garden.definition, "A stale meaning from another version.");
  assert.ok(checkDomainDocumentation(ontology, projections, glossary, tampered).findings.some(f => f.subject === "docs:definition:garden"));
  assert.ok(checkDomainDocumentation(ontology, projections, glossary, formal.replace('id="garden"', 'id="lost-garden"')).findings.some(f => f.guard === "docs-formal-anchor"));
  assert.ok(checkDomainDocumentation(ontology, projections, glossary, formal.replace("## Entities", "## Removed Entities")).fatal.length > 0);
  assert.ok(checkDomainDocumentation(ontology, projections, glossary, formal.replace('id="attestation"', 'id="removed-attestation"')).findings.some(f => f.guard === "docs-glossary-link"));
});

test("a canonical definition change updates formal content without copying it to community prose", () => {
  const ontology = JSON.parse(readFileSync("packages/shared/src/ontology/green-goods-ontology.json", "utf8"));
  const projections = JSON.parse(readFileSync("packages/shared/src/ontology/green-goods-projections.json", "utf8"));
  const before = renderOntologyMdx(ontology, projections);
  ontology.entities.find(term => term.id === "garden").definition = "A deliberately changed canonical definition.";
  const after = renderOntologyMdx(ontology, projections);
  assert.notEqual(before, after);
  assert.ok(after.includes("A deliberately changed canonical definition."));
  const glossary = readFileSync("docs/docs/reference/glossary.generated.mdx", "utf8");
  assert.ok(checkDomainDocumentation(ontology, projections, glossary, before).findings.some(f => f.subject === "docs:definition:garden"));
});


test("regenerated formal definitions with MDX-sensitive text remain equal to their canonical source", () => {
  const changed = JSON.parse(readFileSync("packages/shared/src/ontology/green-goods-ontology.json", "utf8"));
  const projections = JSON.parse(readFileSync("packages/shared/src/ontology/green-goods-projections.json", "utf8"));
  const glossary = readFileSync("docs/docs/reference/glossary.generated.mdx", "utf8");
  changed.entities.find(term => term.id === "garden").definition += " Compare <value> & {target} | \`count\`.";
  changed.personas.find(term => term.id === "gardener").definition += " Keep {role} & <scope>.";
  const formal = renderOntologyMdx(changed, projections);
  assert.deepEqual(checkDomainDocumentation(changed, projections, glossary, formal).findings, []);
  const tampered = formal.replace("&lt;value&gt;", "&lt;different&gt;");
  assert.ok(checkDomainDocumentation(changed, projections, glossary, tampered).findings.some(f => f.subject === "docs:definition:garden"));
});


test("canonical-only additions, removals and reorderings cannot diverge from every live representation", () => {
  for (const members of [["SOLAR", "AGRO", "WATER"], ["SOLAR"], ["AGRO", "SOLAR"]]) {
    const changed = structuredClone(miniOntology);
    changed.vocabularies[0].canonical.members = members;
    assert.ok(checkSidecarIntegrity(changed, () => true).some((error) => /vocabulary domain:.*canonical/.test(error)), members.join(", "));
  }
});

test("canonical vocabulary words may map explicitly and totally to a differently spelled representation", () => {
  const changed = structuredClone(miniOntology);
  changed.vocabularies[0].representations[0].members = ["solar", "agro", "unknown"];
  changed.vocabularies[0].mappings = [{
    id: "canonical-to-solidity", from: "canonical", to: "solidity", kind: "explicit",
    total_from: true, bijective: true, pairs: { SOLAR: "solar", AGRO: "agro" }, unmapped_to: ["unknown"],
  }];
  assert.deepEqual(checkSidecarIntegrity(changed, () => true).filter((error) => /vocabulary/.test(error)), []);
  changed.vocabularies[0].canonical.members.push("WATER");
  assert.ok(checkSidecarIntegrity(changed, () => true).some((error) => /vocabulary domain:.*canonical/.test(error)));
});

test("object vocabulary extractors skip brace-bearing type annotations and quoted assignment signs", () => {
  const source = `const ROLES: { [key: string]: number; marker?: "=" } = {
    gardener: 0,
    evaluator: 1,
  } as const;`;
  assert.deepEqual(parseTsObjectKeys(source, "ROLES"), { keys: ["gardener", "evaluator"], values: [0, 1] });
  assert.deepEqual(parseTsObjectValues(`const TOKENS: { [key: number]: string } = {
    [Domain.SOLAR]: "solar", [Domain.AGRO]: "agro",
  };`, "TOKENS"), ["solar", "agro"]);
});

test("object vocabulary extractors do not end the initializer at a quoted brace", () => {
  assert.deepEqual(parseTsObjectValues('const TOKENS: Record<string, string> = { token: "right } side" };', "TOKENS"), ["right } side"]);
  assert.equal(parseTsObjectValues("const TOKENS: { x: string } = buildTokens();", "TOKENS"), null);
});

test("schema documentation is independent of JSON schema key insertion order", () => {
  const changed = structuredClone(miniOntology);
  changed.schemas.badge = { ...changed.schemas.work, name: "Badge" };
  const reversed = structuredClone(changed);
  reversed.schemas = Object.fromEntries(Object.entries(reversed.schemas).reverse());
  assert.equal(renderOntologyMdx(changed, miniProjections), renderOntologyMdx(reversed, miniProjections));
});

test("a protocol's first mapping updates matrix sections and counts without claiming a code integration", () => {
  const changed = structuredClone(miniOntology);
  changed.integration_matrix.rows[0].cells.Unlock = "Lock";
  const rendered = renderEntityMatrixMdx(changed);
  assert.ok(rendered.includes("| Unlock | Vocabulary mapping only, no code integration | — | 1 |"));
  assert.ok(rendered.includes("### Unlock"));
  assert.ok(rendered.includes("| Garden | Lock | Entity |"));
  assert.equal(rendered.includes("Protocols in the matrix with no mapped terms yet: Unlock."), false);
  assert.equal(rendered.includes("Active integrations"), false);
});


function entityAnchorFixture() {
  const ontology = structuredClone(miniOntology);
  ontology.entities[0].layers = {
    solidity: [{ file: "a.sol", symbol: "Garden" }],
    shared: [{ file: "a.ts", symbol: "Garden" }],
    indexer: { file: "a.graphql", type: "Garden" },
  };
  const sources = new Map([
    ["a.sol", "// A gardener's account.\ncontract Garden {}"],
    ["a.ts", "// A gardener's record.\nexport interface Garden { id: string }"],
    ["a.graphql", "# The garden's record.\ntype Garden @entity { id: ID! }"],
  ]);
  return { ontology, sources, check: () => checkEntityAnchorSymbols(ontology, (file) => sources.get(file) ?? null) };
}

test("entity anchors verify declarations across Solidity, shared and indexer sources", () => {
  const fixture = entityAnchorFixture();
  assert.deepEqual(fixture.check(), { checked: 3, errors: [] });
  assert.deepEqual(checkSidecarIntegrity(fixture.ontology, () => true).filter((error) => /entity garden/.test(error)), []);
});

test("an entity rename fails even when its file survives and imports or references keep the old name", () => {
  for (const file of ["a.sol", "a.ts", "a.graphql"]) {
    const fixture = entityAnchorFixture();
    fixture.sources.set(file, fixture.sources.get(file).replace(/(contract|interface|type) Garden\b/, "$1 OldGarden") + "\n// Garden remains a reference.\n");
    const errors = fixture.check().errors;
    assert.equal(errors.length, 1);
    assert.ok(errors[0].includes(`no longer declares Garden in ${file}`));
  }
});

test("entity comments, strings, GraphQL descriptions and imported names never stand in for declarations", () => {
  const fixture = entityAnchorFixture();
  fixture.sources.set("a.sol", '/* contract Garden {} */ string constant NOTE = "contract Garden {}";');
  fixture.sources.set("a.ts", 'import type { Garden } from "elsewhere"; const note = `interface Garden {}`;');
  fixture.sources.set("a.graphql", '# type Garden { id: ID! }\n"""\ntype Garden { id: ID! }\n"""\ntype Other { garden: Garden }');
  assert.equal(fixture.check().errors.length, 3);
});

test("type-only imports cannot satisfy an entity's local declaration anchor", () => {
  for (const imported of [
    'import type Garden from "elsewhere";',
    'import\n type Garden from "elsewhere";',
    'import type Garden = require("elsewhere");',
    'import { type Garden } from "elsewhere";',
    'import { type Garden as ImportedGarden } from "elsewhere";',
  ]) {
    const fixture = entityAnchorFixture();
    fixture.sources.set("a.ts", `${imported}\nexport interface RenamedGarden {}`);
    assert.equal(fixture.check().errors.length, 1, imported);
    fixture.sources.set("a.ts", `${imported.replace(/Garden/g, "OtherGarden")}\nexport interface Garden {}`);
    assert.equal(fixture.check().errors.length, 0, imported);
  }
  const fixture = entityAnchorFixture();
  fixture.sources.set("a.ts", 'import "./setup"\ntype Garden = { id: string };');
  assert.equal(fixture.check().errors.length, 0);
});

test("entity anchors require declared symbols rather than bare surviving paths", () => {
  const fixture = entityAnchorFixture();
  fixture.ontology.entities[0].layers.shared = ["a.ts"];
  delete fixture.ontology.entities[0].layers.indexer.type;
  const errors = checkSidecarIntegrity(fixture.ontology, () => true);
  assert.ok(errors.includes("entity garden: shared anchor requires a file and symbol identifier"));
  assert.ok(errors.includes("entity garden: indexer anchor requires a file and type identifier"));
});

const standaloneSchema = {
  source_symbol: "BADGE_SCHEMA", name: "GreenGoodsBadge", revocable: true, resolver: null,
  registration: { name_symbol: "BADGE_NAME", revocable_symbol: "REVOCABLE", resolver_argument: "address(0)" },
  fields: [{ name: "badgeType", type: "string" }, { name: "recipient", type: "address" }],
};
const standaloneRegistration = `contract Registrar {
  string internal constant BADGE_SCHEMA = "string badgeType, address recipient";
  string internal constant BADGE_NAME = "GreenGoodsBadge";
  bool internal constant REVOCABLE = true;
  function run() external {
    ISchemaRegistry(registry).register(BADGE_SCHEMA, address(0), REVOCABLE);
  }
}`;

test("standalone schema registration pins fields, name, revocability and the actual register call", () => {
  assert.deepEqual(checkStandaloneSchemaRegistration(standaloneSchema, standaloneRegistration), { fatal: [], diffs: [] });
  const formatted = standaloneRegistration.replace('address(0), REVOCABLE', 'address( /* no resolver */ 0 ),\n REVOCABLE');
  assert.deepEqual(checkStandaloneSchemaRegistration(standaloneSchema, formatted), { fatal: [], diffs: [] });
});

test("standalone schema checking preserves comment markers inside constant values", () => {
  for (const marker of ["/*changed*/", "//changed"]) {
    for (const [original, diagnostic] of [
      ["string badgeType, address recipient", "registration string"],
      ["GreenGoodsBadge", "name expected"],
    ]) {
      const changed = standaloneRegistration.replace(`"${original}"`, `"${original}${marker}"`);
      const checked = checkStandaloneSchemaRegistration(standaloneSchema, changed);
      assert.deepEqual(checked.fatal, [], `${original}${marker}`);
      assert.ok(checked.diffs.some((diff) => diff.includes(diagnostic)), `${original}${marker}`);
    }
  }
  assert.equal(extractQuotedConstant('string constant URL = "https://example.test/*path*/";', "URL"), "https://example.test/*path*/");
});

test("object vocabulary extraction preserves quoted comment markers and strips real comments", () => {
  assert.deepEqual(parseTsObjectValues('const TOKENS: { value: string } = { value: "solar/*panel*/ // roof" /* comment */ };', "TOKENS"), ["solar/*panel*/ // roof"]);
});

test("standalone schema metadata and actual registration arguments cannot drift independently", () => {
  for (const [from, to, diagnostic] of [
    ['"string badgeType, address recipient"', '"uint256 extra, string badgeType, address recipient"', 'registration string'],
    ['"string badgeType, address recipient"', '"string badgeType,address recipient"', 'registration string'],
    ['"GreenGoodsBadge"', '"AnotherBadge"', 'name expected'],
    ['REVOCABLE = true', 'REVOCABLE = false', 'revocable expected'],
    ['address(0), REVOCABLE', 'address(resolver), REVOCABLE', 'registration resolver argument'],
    ['address(0), REVOCABLE', 'address(0), false', 'registration revocable argument'],
    ['register(BADGE_SCHEMA', 'register(OTHER_SCHEMA', 'registration schema argument'],
  ]) {
    const checked = checkStandaloneSchemaRegistration(standaloneSchema, standaloneRegistration.replace(from, to));
    assert.deepEqual(checked.fatal, [], diagnostic);
    assert.ok(checked.diffs.some((diff) => diff.includes(diagnostic)), diagnostic);
  }
});

test("standalone schema checking fails closed for missing constants, ambiguous calls and malformed arguments", () => {
  for (const [source, diagnostic] of [
    [standaloneRegistration.replace("REVOCABLE = true", "REVOCABLE = enabled"), "boolean constant REVOCABLE"],
    [standaloneRegistration.replace("BADGE_NAME =", "RENAMED ="), "quoted constant BADGE_NAME"],
    [standaloneRegistration.replace(".register(", ".other("), "expected one register call; found 0"],
    [standaloneRegistration + " x.register(OTHER, address(0), false);", "expected one register call; found 2"],
    [standaloneRegistration.replace("address(0), REVOCABLE", "address(0)"), "requires three arguments"],
  ]) {
    assert.ok(checkStandaloneSchemaRegistration(standaloneSchema, source).fatal.some((error) => error.includes(diagnostic)), diagnostic);
  }
});

test("standalone schema checking rejects composed constant initializers", () => {
  for (const [from, to, symbol] of [
    ['"string badgeType, address recipient";', '"string badgeType, address recipient" "uint256 extra";', "BADGE_SCHEMA"],
    ['"GreenGoodsBadge";', '"GreenGoodsBadge" "Other";', "BADGE_NAME"],
  ]) {
    const checked = checkStandaloneSchemaRegistration(standaloneSchema, standaloneRegistration.replace(from, to));
    assert.ok(checked.fatal.some((error) => error.includes(`quoted constant ${symbol}`)), symbol);
  }
});

test("a null schema resolver cannot be paired with a nonzero registration declaration", () => {
  const changed = structuredClone(miniOntology);
  changed.schemas.badge = { ...standaloneSchema, check: "existence-only", source_status: "implemented", source: "badge.sol", note: "A standalone badge." };
  changed.schemas.badge.registration = { ...standaloneSchema.registration, resolver_argument: "address(resolver)" };
  assert.ok(checkSidecarIntegrity(changed, () => true).includes("schema badge: a null resolver requires registration resolver_argument address(0)"));
});


test("entity type anchors cannot be satisfied by same-named values; implementation anchors are explicit", () => {
  const fixture = entityAnchorFixture();
  fixture.sources.set("a.ts", "export const Garden = {}; ");
  assert.equal(fixture.check().errors.length, 1);
  fixture.ontology.entities[0].layers.shared[0].kind = "value";
  assert.deepEqual(fixture.check(), { checked: 3, errors: [] });
});


test("standalone registration constants must be declarations, not quoted examples or longer identifiers", () => {
  const source = `string constant NOTE = 'string constant BADGE_NAME = "GreenGoodsBadge";';
    string constant OTHER_BADGE_NAME = "Other";
    string constant BADGE$NAME = "Actual";`;
  assert.equal(extractQuotedConstant(source, "BADGE_NAME"), null);
  assert.equal(extractQuotedConstant(source, "BADGE$NAME"), "Actual");
});


test("the real sidecar rejects a canonical-only Domain addition from the completion-review probe", () => {
  const ontology = JSON.parse(readFileSync(new URL("../../packages/shared/src/ontology/green-goods-ontology.json", import.meta.url), "utf8"));
  assert.deepEqual(checkSidecarIntegrity(ontology, () => true), []);
  ontology.vocabularies.find((vocabulary) => vocabulary.id === "domain").canonical.members.push("UNREPRESENTED");
  const errors = checkSidecarIntegrity(ontology, () => true);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /vocabulary domain: canonical members must match/);
});


test("object vocabulary extraction requires a real declaration and standalone constants must be unambiguous", () => {
  assert.equal(parseTsObjectValues(`const EXAMPLE = 'const TOKENS = { token: "ghost" }';`, "TOKENS"), null);
  assert.equal(extractQuotedConstant(standaloneRegistration + ' contract Other { string constant BADGE_NAME = "Other"; }', "BADGE_NAME"), null);
  const ambiguous = standaloneRegistration + " contract Other { bool constant REVOCABLE = false; }";
  assert.ok(checkStandaloneSchemaRegistration(standaloneSchema, ambiguous).fatal.some((error) => error.includes("boolean constant REVOCABLE; found 2")));
});


test("the ontology gate and its extractors load without installing packages", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "green-goods-ontology-no-deps-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of ["scripts/quality/check-ontology.mjs", "scripts/quality/ontology-render.mjs", "scripts/docs/generator-core.mjs"]) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(new URL(`../../${file}`, import.meta.url), target);
  }
  execFileSync(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { parseTsObjectValues } from "./scripts/quality/check-ontology.mjs";
    assert.deepEqual(parseTsObjectValues('const TOKENS: { [key: number]: string } = { 0: "solar" };', "TOKENS"), ["solar"]);
  `], { cwd: root, timeout: 10_000 });
});

// Pack version: the manifest's content version, measured against develop's own history.

const SIDECAR = "packages/shared/src/ontology/green-goods-ontology.json";
const PROJECTIONS = "packages/shared/src/ontology/green-goods-projections.json";
const MANIFEST = "packages/shared/src/ontology/agent-manifest.generated.json";

const packOntology = withDeclaredTerms((ontology) => {
  familyFixture(ontology);
  ontology.loop = structuredClone(loopFixture);
  ontology.relation_kinds = [
    { id: "cites", display: "Cites", semantic_status: "canonical", definition: "One record names another.", from: ["story"], to: ["garden", "story"] },
  ];
  ontology.integrations = [{ id: "eas", display: "EAS", definition: "Signed records." }];
  ontology.declared_terms.find((term) => term.id === "audience").members.push({ id: "spare", display: "Spare" });
  ontology.pack = { id: "green-goods", version: "1.0.0", released_at: "2027-01-01" };
  ontology.meaning_changes = [];
});
const packProjections = {
  ...miniProjections,
  community_terms: [{
    id: "approved", status: { label: "Approved", record: "work" }, guide: "/guide#approved",
    meaning: "A steward accepted this work.", example: "This submission reads Approved.", source_of_truth: ["a.sol"],
  }],
};

// A throwaway repository whose `develop` is also its origin/develop, as a CI checkout has it.
function packRepository(t) {
  const root = mkdtempSync(path.join(tmpdir(), "ontology-pack-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
        GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      },
    }).trim();
  mkdirSync(path.join(root, path.dirname(SIDECAR)), { recursive: true });
  git("init", "-q", "-b", "develop");
  let state = { ontology: packOntology, projections: packProjections };
  const publish = () => git("update-ref", "refs/remotes/origin/develop", "refs/heads/develop");
  const repository = {
    root,
    git,
    // Writes the next content without committing it.
    write(version, mutate = () => {}) {
      state = structuredClone(state);
      if (version) state.ontology.pack.version = version;
      mutate(state.ontology, state.projections);
      writeFileSync(path.join(root, SIDECAR), JSON.stringify(state.ontology));
      writeFileSync(path.join(root, PROJECTIONS), JSON.stringify(state.projections));
      writeFileSync(path.join(root, MANIFEST), renderAgentManifest(state.ontology, state.projections));
    },
    commit(version, mutate) {
      repository.write(version, mutate);
      git("add", "packages");
      git("commit", "-q", "--allow-empty", "-m", `pack ${version}`);
    },
    // A new branch off develop, with the content develop holds.
    branch(name) {
      git("checkout", "-q", "-b", name, "develop");
      repository.reload();
    },
    // Drops uncommitted edits and returns to develop.
    reset() {
      git("checkout", "-q", "-f", "develop");
      repository.reload();
    },
    reload() {
      const read = (file) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
      state = { ontology: read(SIDECAR), projections: read(PROJECTIONS) };
    },
    // A merge commit on develop. `resolve` settles the files when both sides moved the same lines.
    merge(name, resolve) {
      git("checkout", "-q", "develop");
      if (resolve) {
        git("merge", "-q", "--no-ff", "--no-commit", "-s", "ours", name);
        repository.reload();
        repository.commit(...resolve);
      } else {
        git("merge", "-q", "--no-ff", "-m", `merge ${name}`, name);
        repository.reload();
      }
      publish();
    },
    check(env = {}) {
      return checkPackVersion({ root, ontology: state.ontology, env });
    },
  };
  repository.commit("1.0.0");
  publish();
  return repository;
}
const term = (ontology, id) => [...ontology.entities, ...ontology.declared_terms].find((entry) => entry.id === id);
const answer = (item, version, change) => (ontology) => ontology.meaning_changes.push({ item, version, change });
// Moves a declared term or one of its values to the retired list that keeps it readable.
const retire = (ontology, id, version, replacedBy = null) => {
  const { display, definition, members, retired_members } = term(ontology, id);
  ontology.declared_terms = ontology.declared_terms.filter((entry) => entry.id !== id);
  const entry = {
    id, canonical: display, definition, ...(members ? { members } : {}), ...(retired_members ? { retired_members } : {}),
    retired_in: version, replaced_by: replacedBy,
  };
  ontology.retired_terms.push(entry);
  return entry;
};
const retireValue = (ontology, id, value, version, replacedBy = null) => {
  const owner = term(ontology, id);
  const { display } = owner.members.find((entry) => entry.id === value);
  owner.members = owner.members.filter((entry) => entry.id !== value);
  const entry = { id: value, display, retired_in: version, replaced_by: replacedBy };
  (owner.retired_members ??= []).push(entry);
  return entry;
};
// A pack with a term that has every kind of value, retired by the second ontology.
const retirement = () => {
  const before = structuredClone(packOntology);
  before.declared_terms.push({
    ...term(before, "story"), id: "tone", display: "Tone",
    members: [{ id: "calm", display: "Calm" }, { id: "warm", display: "Warm" }, { id: "dry", display: "Dry" }],
  });
  retireValue(before, "tone", "dry", "1.0.0", "calm");
  const after = structuredClone(before);
  after.pack.version = "1.1.0";
  return { before, after, retired: retire(after, "tone", "1.1.0", "story") };
};

test("the pack check fails each kind of change below its smallest raise and passes it at that raise", (t) => {
  const repository = packRepository(t);
  const cases = [
    ["1.0.1", "pack.released_at, list order or formatting", (o) => { o.pack.released_at = "2027-02-01"; }],
    ["1.0.1", "pack.released_at, list order or formatting", (o) => { o.declared_terms.reverse(); }],
    ["1.0.1", "verified_at", (o) => { o.meta.last_verified = "2027-01-02"; }],
    ["1.0.1", "term:story owner", (o) => { term(o, "story").owner = "product"; }],
    ["1.0.1", "loop step needs season step assess roles gardener does", (o) => { o.loop.steps[0].season_steps[0].roles[0].does = "lists needs"; }],
    ["1.0.1", "status:Approved/work guide", (_o, p) => { p.community_terms[0].guide = "/other"; }],
    ["1.1.0", "term:record added", (o) => { o.declared_terms.push({ ...term(o, "story"), id: "record", display: "Record" }); }],
    ["1.1.0", "value:audience/garden added", (o) => { term(o, "audience").members.push({ id: "garden", display: "Garden" }); }],
    ["1.1.0", "term:story semantic_status", (o) => { term(o, "story").semantic_status = "canonical"; }],
    ["1.1.0", "relation-kind:cites from garden added", (o) => { o.relation_kinds[0].from.push("garden"); }],
    ["2.0.0", "term:audience members order", (o) => { term(o, "audience").members.reverse(); }],
    ["1.1.0", "term:story retired", (o) => { retire(o, "story", "1.1.0"); }],
    ["1.1.0", "value:audience/spare retired", (o) => { retireValue(o, "audience", "spare", "1.1.0"); }],
    ["2.0.0", "term:story canonical", (o) => { retire(o, "story", "1.1.0").canonical = "Account"; }],
    ["2.0.0", "term:story canonical", (o) => { term(o, "story").display = "Account"; }],
    ["2.0.0", "term:story audience", (o) => { term(o, "story").audience = "team"; }],
    ["2.0.0", "term:story outside_matches schema-org CreativeWork match", (o) => { term(o, "story").outside_matches[0].match = "exact"; }],
    ["2.0.0", "relation-kind:cites to garden removed", (o) => { o.relation_kinds[0].to.shift(); }],
    ["2.0.0", "status:Approved/work removed", (_o, p) => { p.community_terms[0].status.record = "promise"; }],
    ["2.0.0", "pack id", (o) => { o.pack.id = "other"; }],
    ["2.0.0", "loop motto", (o) => { o.loop.motto = "A field nobody sized."; }],
  ];
  const below = { "1.0.1": "1.0.0", "1.1.0": "1.0.1", "2.0.0": "1.1.0" };
  for (const [needed, named, mutate] of cases) {
    repository.reset();
    repository.write(below[needed], mutate);
    const { errors } = repository.check();
    assert.equal(errors.length, 1, named);
    assert.ok(errors[0].includes(`needs at least ${needed}`) && errors[0].includes(named), `${named}: ${errors[0]}`);
    repository.write(needed);
    assert.deepEqual(repository.check().errors, [], named);
  }
});

test("a first publication value is minor and a later change to it is major", () => {
  const manifest = JSON.parse(renderAgentManifest(packOntology, packProjections));
  for (const entry of manifest.terms) delete entry.publication;
  const published = structuredClone(manifest);
  published.terms[0].publication = "with-approval";
  assert.equal(packRaise(manifest, published).level, "minor");
  const withdrawn = structuredClone(published);
  withdrawn.terms[0].publication = "never";
  assert.equal(packRaise(published, withdrawn).level, "major");
});

test("a retired term or value needs its name, and its successor must exist or be an explicit null", () => {
  const errorsFor = (mutate = () => {}) => {
    const { after } = retirement();
    mutate(after, after.retired_terms[0]);
    return checkSidecarIntegrity(after, () => true).filter((error) => /retired/.test(error));
  };
  assert.deepEqual(errorsFor(), []);
  assert.deepEqual(errorsFor((_, entry) => { entry.replaced_by = null; }), []);
  assert.deepEqual(errorsFor((o) => { o.retired_terms = []; }), []);
  const other = { id: "voice", canonical: "Voice", definition: "How it sounds.", retired_in: "1.1.0", replaced_by: null };
  // A successor may itself be retired later; the pointer still leads to it.
  assert.deepEqual(errorsFor((o, entry) => { o.retired_terms.push(other); entry.replaced_by = "voice"; }), []);

  for (const [expected, mutate] of [
    [/retired_terms: must be a list/, (o) => { delete o.retired_terms; }],
    [/retired_terms entry 1: must be a record/, (o) => { o.retired_terms = [null]; }],
    [/retired term tone: canonical is required/, (_, entry) => { delete entry.canonical; }],
    [/retired term tone: definition is required/, (_, entry) => { entry.definition = " "; }],
    [/retired term tone: definition is required/, (_, entry) => { entry.definition = ["A list."]; }],
    [/retired term tone: replaced_by "nobody" names no term/, (_, entry) => { entry.replaced_by = "nobody"; }],
    [/retired term tone: replaced_by is required/, (_, entry) => { delete entry.replaced_by; }],
    [/retired term tone: replaced_by leads back to itself/, (_, entry) => { entry.replaced_by = "tone"; }],
    [/retired term tone: replaced_by leads back to itself/, (o, entry) => { o.retired_terms.push({ ...other, replaced_by: "tone" }); entry.replaced_by = "voice"; }],
    [/retired term tone: retired_in must read major\.minor\.patch/, (_, entry) => { entry.retired_in = "soon"; }],
    [/retired term tone: retired_in 1\.2\.0 is after this pack's 1\.1\.0/, (_, entry) => { entry.retired_in = "1.2.0"; }],
    [/retired term tone: unknown field "owner"/, (_, entry) => { entry.owner = "product"; }],
    [/retired term Tone: id must be kebab-case/, (_, entry) => { entry.id = "Tone"; }],
    [/retired term tone: id must be kebab-case/, (_, entry) => { entry.id = ["tone"]; }],
    [/retired value dry: id must be kebab-case/, (_, entry) => { entry.retired_members[0].id = ["dry"]; }],
    [/retired value \?: id must be kebab-case/, (_, entry) => { entry.retired_members = [null, null]; }],
    [/retired_terms: duplicate id "tone"/, (o, entry) => { o.retired_terms.push(structuredClone(entry)); }],
    [/retired term garden: the id is in use by an entity/, (_, entry) => { entry.id = "garden"; }],
    [/retired term gardener: the id is in use by a persona/, (_, entry) => { entry.id = "gardener"; }],
    [/retired term story: the id is in use by a declared term/, (_, entry) => { entry.id = "story"; }],
    [/retired term tone: member calm needs a display/, (_, entry) => { entry.members[0].display = ""; }],
    // Without a live value the list would read as a kind of record.
    [/retired term tone: retired_members needs members beside it/, (_, entry) => { delete entry.members; }],
    [/retired term tone: retired_members must list at least one value/, (_, entry) => { entry.retired_members = []; }],
    [/retired term tone: retired value dry needs a display/, (_, entry) => { delete entry.retired_members[0].display; }],
    [/retired term tone: retired value dry: replaced_by "cold" names no value/, (_, entry) => { entry.retired_members[0].replaced_by = "cold"; }],
    [/retired term tone: retired value dry: replaced_by is required/, (_, entry) => { delete entry.retired_members[0].replaced_by; }],
    [/retired term tone: retired value dry: retired_in must read/, (_, entry) => { delete entry.retired_members[0].retired_in; }],
    [/retired term tone: retired value dry: unknown field "note"/, (_, entry) => { entry.retired_members[0].note = "x"; }],
    [/retired term tone: retired value calm is still in members/, (_, entry) => { entry.retired_members[0].id = "calm"; }],
    [/retired term tone: duplicate retired value "dry"/, (_, entry) => { entry.retired_members.push(structuredClone(entry.retired_members[0])); }],
  ]) {
    assert.match(errorsFor(mutate).join("\n"), expected);
  }

  // A malformed pack version is reported by its own check, not by a crash here.
  const { after: listed } = retirement();
  listed.pack.version = ["1.1.0"];
  assert.match(checkSidecarIntegrity(listed, () => true).join("\n"), /pack: version/);

  // A live term's retired values, and those of an entity that was a declared term, follow the same rules.
  const onDeclared = structuredClone(packOntology);
  retireValue(onDeclared, "audience", "spare", "1.0.0");
  const valueErrors = (ontology) => checkSidecarIntegrity(ontology, () => true).filter((error) => /retired|audience/.test(error));
  assert.deepEqual(valueErrors(onDeclared), []);
  term(onDeclared, "audience").retired_members[0].replaced_by = "nobody";
  assert.match(valueErrors(onDeclared).join("\n"), /declared term audience: retired value spare: replaced_by "nobody" names no value/);
  const onEntity = structuredClone(packOntology);
  Object.assign(onEntity.entities[0], {
    audience: "garden", members: [{ id: "one", display: "" }], retired_members: [{ id: "two", display: "Two", retired_in: "1.0.0", replaced_by: "three" }],
  });
  assert.deepEqual(valueErrors(onEntity), [
    'entity garden: audience "garden" must be team or public',
    'entity garden: retired value two: replaced_by "three" names no value',
  ]);
  assert.ok(checkSidecarIntegrity(onEntity, () => true).includes("entity garden: member one needs a display"));
});

test("a deleted term or value is refused at any raise until it is retired, and a retired id never returns", (t) => {
  const repository = packRepository(t);
  const refused = (expected, version, mutate) => {
    repository.reset();
    repository.write(version, mutate);
    assert.match(repository.check().errors.join("\n"), expected);
  };
  const drop = (id) => (o) => { o.declared_terms = o.declared_terms.filter((entry) => entry.id !== id); };
  refused(/term:story is gone.*retired_terms/, "9.0.0", drop("story"));
  refused(/term:garden is gone.*retired_terms/, "9.0.0", (o) => { o.entities = o.entities.filter((entry) => entry.id !== "garden"); });
  refused(/value:audience\/spare is gone.*retired_members/, "9.0.0", (o) => { term(o, "audience").members.pop(); });
  // A term retired with its values keeps them.
  refused(/value:audience\/spare is gone.*retired_members/, "9.0.0", (o) => { retire(o, "audience", "9.0.0").members.pop(); });
  // So does one that became an entity.
  refused(/value:audience\/spare is gone.*retired_members/, "9.0.0", (o) => {
    const { id, display, definition, audience, members } = term(o, "audience");
    drop("audience")(o);
    o.entities.push({ ...o.entities[0], id, display, definition, audience, members: members.slice(0, -1) });
  });
  // The version that retires something is the one this change ships.
  refused(/term:story names 1\.0\.0 as its retired_in.*name this pack's 1\.1\.0/, "1.1.0", (o) => { retire(o, "story", "1.0.0"); });
  refused(/value:audience\/spare names 1\.0\.0 as its retired_in.*name this pack's 1\.1\.0/, "1.1.0", (o) => { retireValue(o, "audience", "spare", "1.0.0"); });

  repository.reset();
  repository.branch("retire");
  repository.commit("1.1.0", (o) => { retire(o, "story", "1.1.0", "garden"); retireValue(o, "audience", "spare", "1.1.0"); });
  assert.deepEqual(repository.check().errors, []);
  repository.merge("retire");
  const onDevelop = { GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/develop" };
  assert.deepEqual(repository.check(onDevelop).errors, []);
  const story = packOntology.declared_terms.find((entry) => entry.id === "story");
  const bringBack = (o) => { o.retired_terms = []; o.declared_terms.push(structuredClone(story)); };
  refused(/term:story is retired.*new id/, "9.0.0", bringBack);
  refused(/value:audience\/spare is retired.*new id/, "9.0.0", (o) => {
    const audience = term(o, "audience");
    delete audience.retired_members;
    audience.members.push({ id: "spare", display: "Spare" });
  });
  refused(/term:story is gone/, "9.0.0", (o) => { o.retired_terms = []; });
  refused(/value:audience\/spare is gone/, "9.0.0", (o) => { delete term(o, "audience").retired_members; });
  // Later changes leave earlier retirements as they were.
  repository.reset();
  repository.write("1.2.0", (o) => { retire(o, "audience", "1.2.0"); });
  assert.deepEqual(repository.check().errors, []);

  // A deletion that slipped onto develop is still refused there later, and so is reusing its id.
  repository.reset();
  repository.branch("slipped");
  repository.commit("9.0.0", (o) => { o.retired_terms = []; });
  repository.merge("slipped");
  assert.match(repository.check(onDevelop).errors.join("\n"), /term:story is gone/);
  repository.branch("later");
  repository.write("9.1.0", (o) => { term(o, "lens").owner = "research"; });
  assert.match(repository.check().errors.join("\n"), /term:story is gone/);
  repository.write("9.1.0", bringBack);
  assert.match(repository.check().errors.join("\n"), /term:story is retired/);
  // Putting the entry back keeps the version that really retired it.
  repository.reset();
  repository.write("9.1.0", (o) => { retire({ ...packOntology, retired_terms: o.retired_terms }, "story", "1.1.0", "garden"); });
  assert.deepEqual(repository.check().errors, []);
  repository.write("9.1.0", (o) => { o.retired_terms[0].retired_in = "1.0.0"; });
  assert.match(repository.check().errors.join("\n"), /term:story names 1\.0\.0 as its retired_in/);
});

test("only words the base or an earlier pack held can be missed", (t) => {
  const add = (id) => (o) => { o.declared_terms.push({ ...term(o, "lens"), id, display: id }); };
  // A stacked pull request cannot drop a word the branch below it added.
  const stacked = packRepository(t);
  stacked.branch("parent");
  stacked.commit("1.1.0", add("tone"));
  stacked.git("update-ref", "refs/remotes/origin/parent", "HEAD");
  stacked.git("checkout", "-q", "-b", "child");
  stacked.commit("9.0.0", (o) => { o.declared_terms = o.declared_terms.filter((entry) => entry.id !== "tone"); });
  assert.match(stacked.check({ GITHUB_ACTIONS: "true", GITHUB_BASE_REF: "parent" }).errors.join("\n"), /term:tone is gone/);

  // A branch behind develop has not lost what landed after it was cut.
  const behind = packRepository(t);
  behind.branch("behind");
  behind.commit("1.1.0", (o) => { retire(o, "story", "1.1.0"); });
  behind.branch("ahead");
  behind.commit("1.1.0", add("tone"));
  behind.merge("ahead");
  behind.git("checkout", "-q", "behind");
  behind.reload();
  assert.deepEqual(behind.check().errors, []);

  // Once it catches up, both hold 1.1.0: the raise comes first, then the version that retired the word.
  const retireStory = (o) => { retire(o, "story", "1.1.0"); };
  behind.reset();
  behind.write(null, retireStory);
  assert.match(behind.check().errors.join("\n"), /^\[pack-version\] pack\.version is 1\.1\.0, but.*needs at least 1\.2\.0/);
  behind.write("1.2.0");
  assert.match(behind.check().errors.join("\n"), /term:story names 1\.1\.0 as its retired_in.*name this pack's 1\.2\.0/);
  behind.write("1.2.0", (o) => { o.retired_terms[0].retired_in = "1.2.0"; });
  assert.deepEqual(behind.check().errors, []);
});

test("retiring is a minor change that keeps what an old record needs, and deleting stays major", () => {
  const { before, after, retired } = retirement();
  const rendered = (ontology) => JSON.parse(renderAgentManifest(ontology, packProjections));
  const [old, current] = [rendered(before), rendered(after)];
  assert.equal(packRaise(old, current).level, "minor");
  // An outside checker treats every entry in `terms` as usable, so a retired one is never there.
  assert.equal(current.terms.some((entry) => entry.id === "tone"), false);
  assert.deepEqual(current.retired_terms, [{
    id: "tone", canonical: "Tone", definition: "An account a garden publishes.",
    members: [{ id: "calm", display: "Calm" }, { id: "warm", display: "Warm" }],
    retired_members: [{ id: "dry", display: "Dry", retired_in: "1.0.0", replaced_by: "calm" }],
    retired_in: "1.1.0", replaced_by: "story",
  }]);
  assert.deepEqual(current.retired_terms[0], retired);

  const change = (mutate) => {
    const next = structuredClone(current);
    mutate(next.retired_terms[0], next);
    return packRaise(current, next);
  };
  assert.equal(change((_, next) => { next.retired_terms = []; }).level, "major");
  assert.equal(change((entry) => { entry.canonical = "Mood"; }).level, "major");
  assert.equal(change((entry) => { entry.replaced_by = null; }).level, "major");
  assert.equal(change((entry) => { entry.retired_in = "1.0.0"; }).level, "major");
  assert.equal(change((entry) => { entry.retired_members[0].retired_in = "1.1.0"; }).level, "major");
  assert.equal(change((entry) => { entry.retired_members[0].replaced_by = null; }).level, "major");
  assert.equal(change((entry) => { entry.members.pop(); }).level, "major");
  assert.deepEqual(change((entry) => { entry.definition = "Edited."; }).changes.map(({ item }) => item), ["term:tone"]);
  assert.deepEqual(change((entry) => { entry.retired_members[0].display = "Arid"; }).changes.map(({ item }) => item), ["value:tone/dry"]);
  // A second retired term without values takes no field away from the first.
  assert.equal(change((entry, next) => {
    const { members: _members, retired_members: _retired, ...plain } = entry;
    next.retired_terms.push({ ...plain, id: "voice" });
  }).level, "minor");

  // The definition a retired term keeps is the one it had, so rewording it on the way out needs an answer.
  const reworded = structuredClone(current);
  reworded.retired_terms[0].definition = "Something else.";
  assert.ok(packRaise(old, reworded).changes.some(({ item }) => item === "term:tone"));
  const dropped = structuredClone(old);
  dropped.terms = dropped.terms.filter((entry) => entry.id !== "tone");
  assert.equal(packRaise(old, dropped).level, "major");

  // The first pack with the list announces it, even while nothing is retired.
  const { retired_terms: _list, ...without } = rendered(packOntology);
  assert.equal(packRaise(without, rendered(packOntology)).level, "minor");
});

test("a declared term that becomes an entity is a minor change only while it keeps its audience, publication and values", () => {
  const source = structuredClone(packOntology);
  retireValue(source, "audience", "spare", "1.0.0", "public");
  const before = JSON.parse(renderAgentManifest(source, packProjections));
  const promote = (mutate = () => {}) => {
    const ontology = structuredClone(source);
    const { id, display, definition, audience, publication, members, retired_members } = term(ontology, "audience");
    ontology.declared_terms = ontology.declared_terms.filter((entry) => entry.id !== id);
    const entity = {
      id, display, definition, audience, publication, members, retired_members,
      semantic_status: "proposed", relationships: [], surfaces: ["docs"],
    };
    mutate(entity);
    ontology.entities.push(entity);
    const projections = structuredClone(packProjections);
    projections.capabilities.push({ ...projections.capabilities[0], ref: "entity:audience" });
    return JSON.parse(renderAgentManifest(ontology, projections));
  };
  const kept = ({ id, audience, members, retired_members }) => ({ id, audience, members, retired_members });
  const promoted = promote().terms.find((entry) => entry.ref === "entity:audience");
  assert.deepEqual(kept(promoted), kept(before.terms.find((entry) => entry.id === "audience")));
  assert.equal(promoted.retired_members.length, 1);
  assert.equal(packRaise(before, promote()).level, "minor");
  for (const field of ["members", "retired_members", "audience", "publication"]) {
    assert.equal(packRaise(before, promote((entity) => { delete entity[field]; })).level, "major", field);
  }

  // The loop names a role by its ref, which changes when code arrives. The role does not.
  const acting = structuredClone(before);
  acting.loop.steps[0].season_steps[0].roles[0].ref = "declared:audience";
  const acted = structuredClone(acting);
  acted.loop.steps[0].season_steps[0].roles[0].ref = "entity:audience";
  assert.equal(packRaise(acting, acted).level, "patch");
});

test("a field every reader could rely on is major to lose, even one whose edits are patches", () => {
  const before = JSON.parse(renderAgentManifest(packOntology, packProjections));
  for (const field of ["surfaces", "safe_claims", "aliases", "example"]) {
    const after = structuredClone(before);
    for (const entry of after.terms) delete entry[field];
    const { level, changes } = packRaise(before, after);
    assert.equal(level, "major", field);
    assert.ok(changes.some((change) => change.label === `terms lost the field ${field}`), field);
  }
  for (const drop of [
    (manifest) => { delete manifest.terms[0].surfaces; },
    (manifest) => { delete manifest.verified_at; },
    (manifest) => { delete manifest.loop.source; },
  ]) {
    const partly = structuredClone(before);
    drop(partly);
    assert.equal(packRaise(before, partly).level, "major", String(drop));
  }
});

test("a new entry is minor only while the gate sizes every field it brings", () => {
  const before = JSON.parse(renderAgentManifest(packOntology, packProjections));
  const adding = (collection, entry) => {
    const after = structuredClone(before);
    after[collection].push(entry);
    return packRaise(before, after);
  };
  // Every kind of entry the manifest holds, nested lists included, arrives as a minor change.
  const { retired } = retirement();
  before.retired_terms = [retired];
  for (const collection of ["terms", "retired_terms", "statuses", "outside_vocabularies", "integrations", "relation_kinds", "relationship_families"]) {
    for (const entry of before[collection]) {
      const renamed = { ...structuredClone(entry), ...(entry.id ? { id: `new-${entry.id}` } : { label: "New" }) };
      assert.equal(adding(collection, renamed).level, "minor", `${collection} ${entry.id ?? entry.label}`);
    }
  }
  const kind = { ...before.relation_kinds[0], id: "doubts" };
  assert.equal(adding("relation_kinds", { ...kind, confidence: "high" }).level, "major");
  const nested = structuredClone(before.terms.find((entry) => entry.members));
  nested.id = "new-list";
  nested.members[0].color = "green";
  assert.match(JSON.stringify(adding("terms", nested).changes), /color \(a field the gate does not size\)/);
});

test("two answers about one item count as the larger", () => {
  const before = JSON.parse(renderAgentManifest(packOntology, packProjections));
  const after = structuredClone(before);
  after.terms[0].definition = "Another wording.";
  const answers = ["same", "widened"].map((change) => ({ item: "term:garden", version: "1.0.1", change }));
  assert.equal(packRaise(before, after, answers.slice(0, 1)).level, "patch");
  assert.equal(packRaise(before, after, answers).level, "major");
});

test("an edited meaning needs its own new answer, and a widened one needs a major raise", (t) => {
  const repository = packRepository(t);
  const edits = [
    ["term:garden", (o) => { o.entities[0].definition = "A community that tends a place."; }],
    ["term:garden", (_o, p) => { p.human_concepts[0].not_confused_with.push("a park"); }],
    ["value:audience/spare", (o) => { term(o, "audience").members.at(-1).display = "Extra"; }],
    ["status:Approved/work", (_o, p) => { p.community_terms[0].meaning = "A steward said yes."; }],
    ["relation-kind:cites", (o) => { o.relation_kinds[0].definition = "One record points at another."; }],
    ["family:structure", (o) => { o.relationship_families[0].definition = "How records nest."; }],
    ["integration:eas", (o) => { o.integrations[0].definition = "Attestations."; }],
  ];
  for (const [item, edit] of edits) {
    repository.reset();
    repository.write("1.0.1", edit);
    assert.match(repository.check().errors.join("\n"), new RegExp(`${item}.*has no new meaning_changes entry`), item);
    repository.write("1.0.1", answer(item, "1.0.1", "same"));
    assert.deepEqual(repository.check().errors, [], item);
    repository.write("1.0.1", (o) => { o.meaning_changes[0].change = "widened"; });
    assert.match(repository.check().errors.join("\n"), new RegExp(`needs at least 2\\.0\\.0.*${item}`), item);
    repository.write("2.0.0", (o) => { o.meaning_changes[0].version = "2.0.0"; });
    assert.deepEqual(repository.check().errors, [], item);
  }
  repository.reset();

  // An answer the base already has never covers a later edit to the same item.
  repository.branch("first-answer");
  repository.commit("1.0.1", (o) => { o.entities[0].definition = "First wording."; answer("term:garden", "1.0.1", "same")(o); });
  repository.merge("first-answer");
  repository.branch("second-edit");
  repository.write("1.0.2", (o) => { o.entities[0].definition = "Second wording."; });
  assert.match(repository.check().errors.join("\n"), /term:garden.*has no new meaning_changes entry/);
  repository.write("1.0.2", answer("term:garden", "1.0.1", "narrowed"));
  assert.match(repository.check().errors.join("\n"), /entry for term:garden names 1\.0\.1.*after 1\.0\.1.*1\.0\.2/);
  repository.write("1.0.2", (o) => { o.meaning_changes.at(-1).version = "1.0.3"; });
  assert.match(repository.check().errors.join("\n"), /entry for term:garden names 1\.0\.3/);
  repository.write("1.0.2", (o) => { o.meaning_changes = [{ item: "term:garden", version: "1.0.2", change: "same" }]; });
  assert.match(repository.check().errors.join("\n"), /entry for term:garden at 1\.0\.1 is gone/);

  // The list is not in the manifest, so an edit to it alone leaves the manifest as it was.
  repository.reset();
  repository.branch("rewritten-answer");
  repository.commit("1.0.1", (o) => { o.meaning_changes = []; });
  assert.match(repository.check().errors.join("\n"), /entry for term:garden at 1\.0\.1 is gone/);
  repository.merge("rewritten-answer");
  assert.match(repository.check().errors.join("\n"), /entry for term:garden at 1\.0\.1 is gone/);
});

test("a stacked pull request is sized against its own base, and develop sizes each push", (t) => {
  const widen = (o) => { o.entities[0].definition = "Any group that tends a place."; answer("term:garden", "2.0.0", "widened")(o); };
  const stack = (childEdit) => {
    const repository = packRepository(t);
    repository.branch("parent");
    repository.commit("2.0.0", widen);
    repository.git("update-ref", "refs/remotes/origin/parent", "HEAD");
    repository.git("checkout", "-q", "-b", "child");
    repository.commit("2.0.1", childEdit);
    return repository;
  };
  const onParent = { GITHUB_ACTIONS: "true", GITHUB_BASE_REF: "parent" };
  const land = (repository) => {
    repository.merge("parent");
    assert.deepEqual(repository.check().errors, []);
    repository.merge("child");
    return repository.check({ GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/develop" }).errors.join("\n");
  };

  // The parent's answers are not the child's to repeat, on GitHub or on the author's machine.
  const honest = stack((o) => { term(o, "story").owner = "product"; });
  assert.deepEqual(honest.check().errors, []);
  assert.deepEqual(honest.check(onParent).errors, []);
  assert.equal(land(honest), "");

  // The parent's raise does not pay for the child's change.
  const small = stack((o) => { term(o, "audience").members.reverse(); });
  assert.match(small.check(onParent).errors.join("\n"), /needs at least 3\.0\.0.*term:audience members order/);
  assert.match(land(small), /needs at least 3\.0\.0.*term:audience members order/);

  // The parent's answer does not cover the child's edit.
  const unanswered = stack((o) => { o.entities[0].definition = "Anyone at all."; });
  assert.match(unanswered.check(onParent).errors.join("\n"), /term:garden has no new meaning_changes entry/);
  assert.match(land(unanswered), /term:garden has no new meaning_changes entry/);

  const missing = honest.check({ GITHUB_ACTIONS: "true", GITHUB_BASE_REF: "nowhere" });
  assert.match(missing.fatal.join("\n"), /origin\/nowhere/);
});

test("several commits at one new version pass before and after their merge commit", (t) => {
  const repository = packRepository(t);
  repository.branch("work");
  repository.commit("1.1.0", (o) => { term(o, "audience").members.push({ id: "garden", display: "Garden" }); });
  repository.commit("1.1.0", (o) => { term(o, "audience").members.push({ id: "partner", display: "Partner" }); });
  assert.deepEqual(repository.check().errors, []);
  repository.merge("work");
  const result = repository.check({ GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/develop" });
  assert.deepEqual([result.fatal, result.errors], [[], []]);
});

test("two pull requests at one version fail on develop until a raise measured from the first of them", (t) => {
  const clash = (firstEdit, secondEdit, version) => {
    const repository = packRepository(t);
    repository.branch("first");
    repository.commit(version, firstEdit);
    repository.branch("second");
    repository.commit(version, secondEdit);
    assert.deepEqual(repository.check().errors, [], "each passes alone");
    repository.merge("first");
    assert.deepEqual(repository.check().errors, []);
    repository.merge("second", [version, secondEdit]);
    assert.match(repository.check().errors.join("\n"), new RegExp(`${version.replaceAll(".", "\\.")} already named different content`));
    // CI runs on the pushed commit, which develop may already have moved past.
    repository.commit("9.0.0");
    repository.git("update-ref", "refs/remotes/origin/develop", "HEAD");
    repository.git("checkout", "-q", "HEAD~1");
    repository.reload();
    const pushed = repository.check({ GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/develop" });
    assert.match(pushed.errors.join("\n"), /already named different content/);
    repository.git("checkout", "-q", "develop");
    repository.git("update-ref", "refs/heads/develop", "HEAD~1");
    repository.git("update-ref", "refs/remotes/origin/develop", "HEAD");
    repository.reset();
    // Unrelated work branched during the clash is not held up by it.
    repository.branch("unrelated");
    repository.git("commit", "-q", "--allow-empty", "-m", "unrelated");
    assert.deepEqual(repository.check().errors, []);
    return repository;
  };
  const widen = (id) => (o) => {
    term(o, id).definition += " And more.";
    answer(`term:${id}`, "2.0.0", "widened")(o);
  };

  const small = clash((o) => { term(o, "story").owner = "product"; }, (o) => { term(o, "audience").owner = "research"; }, "1.0.1");
  small.write("1.0.2");
  assert.deepEqual(small.check().errors, []);

  // The later widening shared 2.0.0 with the first, so it still needs a major raise.
  const laterWidened = clash(widen("garden"), widen("story"), "2.0.0");
  laterWidened.write("2.0.1");
  const [error] = laterWidened.check().errors;
  assert.match(error, /needs at least 3\.0\.0.*term:story/s);
  assert.doesNotMatch(error, /term:garden/);
  laterWidened.write("3.0.0");
  assert.deepEqual(laterWidened.check().errors, []);
  // An answer that landed in the clash does not cover the repair's own edit to the same item.
  laterWidened.write("3.0.0", (o) => { term(o, "story").definition = "Reworded in the repair."; });
  assert.match(laterWidened.check().errors.join("\n"), /term:story has no new meaning_changes entry/);

  // Undoing the later widening changes nothing since the first state, but narrows what landed last.
  laterWidened.write("2.0.1", (o) => {
    term(o, "story").definition = "An account a garden publishes.";
    o.meaning_changes = o.meaning_changes.filter((entry) => entry.version === "2.0.0");
    answer("term:story", "2.0.1", "narrowed")(o);
  });
  assert.match(laterWidened.check().errors.join("\n"), /needs at least 3\.0\.0.*term:story/);

  // The first state already held this widening, so 2.0.0 announced it.
  const firstWidened = clash(widen("garden"), (o) => { term(o, "story").owner = "product"; }, "2.0.0");
  firstWidened.write("2.0.1");
  assert.deepEqual(firstWidened.check().errors, []);

  // Both gave the same answer about one item, so the list holds it once and the later edit has none.
  const sameAnswer = clash(
    (o) => { o.entities[0].definition = "Another wording."; answer("term:garden", "1.0.1", "same")(o); },
    (o, p) => { p.human_concepts[0].not_confused_with = ["wallet", "park"]; o.meaning_changes = [{ item: "term:garden", version: "1.0.1", change: "same" }]; },
    "1.0.1"
  );
  sameAnswer.write("1.0.2");
  assert.match(sameAnswer.check().errors.join("\n"), /^\[pack-version\] term:garden not_confused_with.*has no new meaning_changes entry/);
  sameAnswer.write("1.0.2", answer("term:garden", "1.0.2", "same"));
  assert.deepEqual(sameAnswer.check().errors, []);
});

test("a checkout that converts line endings holds the same content", (t) => {
  const repository = packRepository(t);
  repository.git("commit", "-q", "--allow-empty", "-m", "unrelated");
  const manifest = path.join(repository.root, MANIFEST);
  writeFileSync(manifest, readFileSync(manifest, "utf8").replaceAll("\n", "\r\n"));
  assert.deepEqual(repository.check().errors, []);
});

test("the pack check says what it could not measure, and only CI treats missing history as a fault", (t) => {
  const repository = packRepository(t);
  const clone = mkdtempSync(path.join(tmpdir(), "ontology-pack-shallow-"));
  t.after(() => rmSync(clone, { recursive: true, force: true }));
  repository.commit("1.0.1", (o) => { o.meta.last_verified = "2027-01-02"; });
  repository.git("clone", "-q", "--depth", "1", `file://${repository.root}`, clone);
  const ontology = JSON.parse(readFileSync(path.join(clone, SIDECAR), "utf8"));
  const local = checkPackVersion({ root: clone, ontology, env: {} });
  assert.deepEqual([local.fatal, local.errors], [[], []]);
  assert.match(local.summary, /not measured/);
  const hosted = checkPackVersion({ root: clone, ontology, env: { GITHUB_ACTIONS: "true" } });
  assert.match(hosted.fatal.join("\n"), /fetch-depth: 0/);
});

test("the first versioned pack has no earlier version to measure against", (t) => {
  const repository = packRepository(t);
  const manifest = JSON.parse(readFileSync(path.join(repository.root, MANIFEST), "utf8"));
  delete manifest.pack;
  writeFileSync(path.join(repository.root, MANIFEST), JSON.stringify(manifest));
  repository.git("commit", "-q", "-a", "--amend", "-m", "before the pack");
  repository.git("update-ref", "refs/remotes/origin/develop", "refs/heads/develop");
  repository.branch("introduce");
  repository.write("1.0.0");
  const result = repository.check();
  assert.deepEqual(result.errors, []);
  assert.match(result.summary, /first versioned pack/);
});

test("integrity requires a well-formed pack and refuses a meaning that became different", () => {
  const errorsFor = (mutate) => {
    const ontology = structuredClone(packOntology);
    mutate(ontology);
    return checkSidecarIntegrity(ontology, () => true).filter((error) => /^(pack|meaning_changes)/.test(error)).join("\n");
  };
  assert.equal(errorsFor((o) => answer("term:story", "1.0.0", "same")(o)), "");
  assert.match(errorsFor((o) => { delete o.pack; }), /pack: required/);
  assert.match(errorsFor((o) => { o.pack.version = "1.0"; }), /pack: version/);
  assert.match(errorsFor((o) => { o.pack.released_at = "January"; }), /pack: released_at/);
  assert.match(errorsFor((o) => { o.pack.digest = "sha256:0"; }), /pack: unknown field "digest"/);
  assert.match(errorsFor((o) => { o.pack = ["green-goods"]; }), /pack: required/);
  assert.match(errorsFor((o) => { o.pack.id = 123; }), /pack: id/);
  assert.match(errorsFor((o) => { o.pack.version = ["1.0.0"]; }), /pack: version/);
  assert.match(errorsFor((o) => { o.pack.version = "1.0.9007199254740992"; }), /pack: version/);
  assert.match(errorsFor((o) => { o.meaning_changes = [null]; }), /meaning_changes entry 1: must be a record/);
  assert.match(errorsFor(answer("term:story", ["1.0.0"], "same")), /meaning_changes term:story: version/);
  assert.match(errorsFor((o) => { delete o.meaning_changes; }), /meaning_changes: must be a list/);
  assert.match(errorsFor(answer("term:story", "1.0.0", "different")), /meaning_changes term:story: .*new id/);
  assert.match(errorsFor(answer("term:story", "1.0.0", "bigger")), /meaning_changes term:story: change/);
  assert.match(errorsFor(answer("term:story", "next", "same")), /meaning_changes term:story: version/);
});

test("today's manifest readers see the same file apart from the pack, and the meaning entries stay out", () => {
  const ontology = structuredClone(packOntology);
  answer("term:story", "1.0.0", "same")(ontology);
  const rendered = renderAgentManifest(ontology, packProjections);
  assert.equal(renderAgentManifest(ontology, packProjections), rendered);
  const { pack, ...rest } = JSON.parse(rendered);
  assert.deepEqual(pack, ontology.pack);
  assert.equal(rendered.includes("meaning_changes"), false);
  const { pack: _pack, ...before } = ontology;
  assert.deepEqual(rest, JSON.parse(renderAgentManifest(before, packProjections)));
  assert.deepEqual([rest.version, rest.verified_at], [1, ontology.meta.last_verified]);
});

test("evidence nobody has checked in 90 days is listed oldest first, and nothing else is", () => {
  const today = "2026-12-27";
  const projections = {
    capabilities: [
      { ref: "entity:garden", verified_at: "2026-09-28" }, // 90 days: still current
      {
        ref: "entity:pool",
        verified_at: today,
        chains: { 42161: { verified_at: "2026-09-27" }, 11155111: { verified_at: today } }, // 91 days
      },
    ],
    marketing_claims: [
      { id: "funding", verified_at: "2026-08-15" },
      { id: "further-east", verified_at: "2026-12-28" }, // already tomorrow there
      { id: "typo", verified_at: "2027-12-27" }, // a wrong year would hide the claim for good
    ],
  };
  const old = listOldEvidence(projections, today);
  assert.deepEqual(old.map(({ name, ageDays }) => [name, ageDays]), [
    ["claim:funding", 134],
    ["entity:pool on chain 42161", 91],
    ["claim:typo", -365],
  ]);
  assert.equal(
    describeOldEvidence(old),
    [
      "ontology-evidence: 3 record(s) need a fresh check, oldest first.",
      "- claim:funding: last checked 2026-08-15, 134 days ago",
      "- entity:pool on chain 42161: last checked 2026-09-27, 91 days ago",
      "- claim:typo: dated 2027-12-27, which has not happened yet",
    ].join("\n")
  );
  assert.equal(describeOldEvidence([]), "ontology-evidence: every record was checked in the last 90 days.");
});

test("an evidence date must be a day that exists", () => {
  for (const verified_at of ["2026-13-01", "2026-02-30"]) {
    const projections = structuredClone(miniProjections);
    projections.capabilities[0].verified_at = verified_at;
    const errors = checkProjectionIntegrity(miniOntology, projections, () => true);
    assert.ok(errors.includes("capability entity:garden: verified_at must be YYYY-MM-DD"), verified_at);
  }
});

// One live rule that names its test, in an ontology that declares where a rule can apply.
function ontologyWithCheckedRule(change = {}) {
  const ontology = structuredClone(miniOntology);
  ontology.declared_terms = [{ id: "layer", members: [{ id: "community-devices" }, { id: "public-chain" }] }];
  ontology.constraints[0] = {
    ...ontology.constraints[0],
    enforced_at: [{ file: "y.sol", symbol: "_check" }],
    tested_by: [{ file: "y.t.sol", test: "test_revertsWhenOff" }],
    applies_to: ["public-chain"],
    ...change,
  };
  return ontology;
}

test("the gate fails when a rule names a test that does not exist or would not run", () => {
  // Joined, so the test-quality check does not read this sample as a skipped test of ours.
  const skip = ["it", "skip"].join(".");
  const files = new Map([
    ["y.t.sol", `
      function test_revertsWhenOff() public {}
      function helper_revertsWhenOff() public {}
      // function test_onlyInAComment() public {}
    `],
    ["y.test.tsx", `
      it("sums to 10000", () => {});
      test('uses single quotes', () => {});
      ${skip}("is switched off", () => {});
      // it("only in a comment", () => {});
      it('doesn\\'t approve its own work', () => {});
      const page = <p>It's fine</p>; // reads as an opening quote, and must not hide the next test
      it("comes after an apostrophe", () => {});
      it("splits a\\\\b", () => {});
      const fixture = 'it("only in a sample", () => {});';
      it("runs a sample: test('nested in a title')", () => {});
      it('can\\'t' + ' approve', () => {});
      ${skip}("can't", () => {});
      test(
        "complete title" /* the full first argument */,
        () => {}
      );
    `],
    ["sample.t.sol", 'string constant SAMPLE = "function test_onlyInASample() public {}";'],
  ]);
  const missing = (file, name) =>
    checkRuleTests(ontologyWithCheckedRule({ tested_by: [{ file, test: name }] }), (path) => files.get(path) ?? null).errors;

  assert.deepEqual(missing("y.t.sol", "test_revertsWhenOff"), []);
  assert.deepEqual(missing("y.test.tsx", "sums to 10000"), []);
  assert.deepEqual(missing("y.test.tsx", "uses single quotes"), []);
  // An escaped quote or backslash in a title is compared as the runner reports it.
  assert.deepEqual(missing("y.test.tsx", "doesn't approve its own work"), []);
  assert.deepEqual(missing("y.test.tsx", "splits a\\b"), []);
  assert.deepEqual(missing("y.test.tsx", "comes after an apostrophe"), []);
  assert.deepEqual(missing("y.test.tsx", "complete title"), []);
  assert.deepEqual(missing("y.t.sol", "test_renamed"), ['[rule-test] constraint "x" names a test the gate cannot find in y.t.sol: test_renamed']);
  // Foundry runs neither a helper nor a comment, and a skipped test proves nothing.
  for (const [file, name] of [
    ["y.t.sol", "helper_revertsWhenOff"],
    ["y.t.sol", "test_onlyInAComment"],
    ["y.t.sol", "test_reverts"],
    ["y.test.tsx", "is switched off"],
    ["y.test.tsx", "only in a comment"],
    ["y.test.tsx", "sums to"],
    ["y.test.tsx", "doesn\\'t approve its own work"],
    // Text that only looks like a test is a sample.
    ["y.test.tsx", "only in a sample"],
    ["y.test.tsx", "nested in a title"],
    ["y.test.tsx", "can't"],
    ["sample.t.sol", "test_onlyInASample"],
  ]) {
    assert.equal(missing(file, name).length, 1, `${file}: ${name}`);
  }
});

const ruleTestErrors = (file, source, name) =>
  checkRuleTests(ontologyWithCheckedRule({ tested_by: [{ file, test: name }] }), () => source).errors;
const findsTest = (file, source, name) => ruleTestErrors(file, source, name).length === 0;

// The titles JavaScript itself registers when it runs the source.
function registeredTitles(source) {
  const titles = [];
  new Function("it", "ok", source)((title) => titles.push(title), false);
  return titles;
}

test("a sample laid out over several lines is not a test, and hides none of the real ones after it", () => {
  const page = [
    "const fixture = `",
    '  it("in a template", () => {});',
    "  ${names.map((name) => `",
    '    it("in a nested template", () => {});',
    "  `)}",
    "`;",
    'it("after a template", () => {});',
    "const continued = '\\",
    '  it("in a continued string", () => {});\';',
    "const page = <p>It's fine</p>;",
    "/*",
    '  it("in a comment after an apostrophe", () => {});',
    "*/",
    "const quotes = /[/`'\"]/;",
    'it("after a pattern", () => {});',
    "const label = `${total / 2}`; const half = total / 2;",
    'it("after a division", () => {});',
  ].join("\n");
  for (const name of ["after a template", "after a pattern", "after a division"]) assert.ok(findsTest("y.test.tsx", page, name), name);
  for (const name of ["in a template", "in a nested template", "in a continued string", "in a comment after an apostrophe"]) {
    assert.ok(!findsTest("y.test.tsx", page, name), name);
  }

  const contract = 'string constant SAMPLE = "\\\nfunction test_inAString() public {}";\nfunction test_afterAString() public {}';
  assert.ok(findsTest("y.t.sol", contract, "test_afterAString"));
  assert.ok(!findsTest("y.t.sol", contract, "test_inAString"));
});

// Read as a division, the slash before this pattern lets it close the function, its parentheses and the
// substitution. The template then ends where the one inside begins, and the sample comes out as code.
const CLOSES = String.raw`/}\)}/`;
const quotedBehind = (code) => [
  "const fixture = `${(() => {",
  code,
  "  return `",
  '    it("false sample inside nested template", () => {});',
  "  `;",
  "})()}`;",
  'it("real", () => {});',
].join("\n");

test("what comes before a slash decides whether it opens a pattern, so no sample comes out of a nested template", () => {
  for (const code of [
    'if (ok) /}}/.test("x");',
    `if (ok) ${CLOSES}.test("x");`,
    `if (((ok))) /* why */ ${CLOSES}.test("x");`,
    `while (ok) ${CLOSES}.test("x");`,
    `for (; ok; ) ${CLOSES}.test("x");`,
    `for (const part of ${CLOSES}[Symbol.split]("x")) part;`,
    `for (const of of ${CLOSES}[Symbol.split]("x")) of;`,
    `if (ok) ok; else ${CLOSES}.test("x");`,
    `if (ok) 1.\nelse ${CLOSES}.test("x");`,
    `do ${CLOSES}.test("x"); while (ok)`,
    `do ok; while (ok) ${CLOSES}.test("x");`,
    `if (ok) {} ${CLOSES}.test("x");`,
    `if (ok) !${CLOSES}.test("x");`,
    `switch (ok) {} ${CLOSES}.test("x");`,
    `const arrow = () => {}\n${CLOSES}.test("x");`,
    '/[/}}`]/.test("x");',
    // These divide. Read as a pattern, each would end in the string and leave a quote open.
    'const o = { if: (n) => n }; o.if (4) / 2; "/";',
    'class A { #if(n) { return this.#if (n) / 2 + "/"; } }',
    'let n = 4; n++ / 2; "/";',
    'ok; !{} / 2; "/";',
    'const of = 4; of / 2; "/";',
    'const n = {} / 2; "/";',
    'const list = [4]; list[0] / 2; "/";',
  ]) {
    const source = quotedBehind(code);
    assert.deepEqual(registeredTitles(source), ["real"], code);
    assert.ok(findsTest("y.test.ts", source, "real"), code);
    assert.ok(!findsTest("y.test.ts", source, "false sample inside nested template"), code);
  }
});

test("a file with a slash that could be read both ways proves nothing, and the error says where", () => {
  for (const code of [
    `function f() {} ${CLOSES}.test("x");`,
    `class A {} ${CLOSES}.test("x");`,
    `ok: {} ${CLOSES}.test("x");`,
    `void ${CLOSES}.test("x");`,
    // TypeScript ends a type at the line, and JavaScript reads on.
    `type A = string[]\n${CLOSES}.test("x");`,
    `type A = { b: 1 }\n${CLOSES}.test("x");`,
    `let f: () => void\n${CLOSES}.test("x");`,
    "const n = b as A<1> / 2; 4 / 2;",
    "const n = b as { c: 1 } / 2; 4 / 2;",
  ]) {
    const line = 2 + code.split("\n").length - 1;
    for (const name of ["real", "false sample inside nested template"]) {
      assert.deepEqual(ruleTestErrors("y.test.ts", quotedBehind(code), name), [
        `[rule-test] constraint "x" names a test in y.test.ts, but the gate cannot tell code from text at line ${line}: ${name}`,
      ], code);
    }
  }
  // So does a quote or a bracket that never closes, and a comment only an old script allows.
  for (const code of ["const a = 'b;", "const a = (1;", "const a = `b;", "<!-- b", "ok\n--> b"]) {
    assert.match(ruleTestErrors("y.test.ts", `it("real", () => {});\n${code}`, "real")[0] ?? "", /cannot tell code from text/, code);
  }
});

test("page text and attributes are text, and a type parameter is not a page", () => {
  const sample = 'it("false sample", 1);';
  const templated = ["const fixture = `", sample, "`;"];
  for (const lines of [
    ["const page = <p>", sample, "</p>;"],
    ["const page = <p title='", sample, "' />;"],
    ["const page = <p>`</p>;", ...templated],
    ["const page = <p title='\\' lang='`'>// it's `</p>;", ...templated],
    ["const page = <>{ok && <b>`</b>}{/* ` */}</>;", ...templated],
    ["const page = <p // `", "  /* ` */ lang=<b>`</b>></p>;", ...templated],
    ["const page = <p><List<Map<'>', { a: () => void }>> lang={ok}>`</List></p>;", ...templated],
    ["const page = <p>`</ /* ` */ p // `", ">;", ...templated],
    ["const page = <a . b>`< /* ` */ /a.b>;", ...templated],
    ["const n = 4 <<b> `</b>`.length;", ...templated],
    ["const f = <T,>(a: T) => a;", "type F = <T>(a: T) => T;", "const end = '</T>';", ...templated],
    ["const f = <T extends 1>(a: T, b: '{') => a;", ...templated],
  ]) {
    const source = [...lines, 'it("real", () => {});'].join("\n");
    assert.ok(findsTest("y.test.tsx", source, "real"), lines[0]);
    assert.ok(!findsTest("y.test.tsx", source, "false sample"), lines[0]);
  }
  // Here the tag could compare the line before it, Babel and TypeScript read `<//` differently, and these do not match.
  for (const code of ["let a: A\n<b>it</b> // c", "const page = <b>it<//* c */\n/b>;", "const page = <b>it</p> // c"]) {
    assert.match(ruleTestErrors("y.test.tsx", `${code}\nit("real", () => {});`, "real")[0] ?? "", /cannot tell code from text/, code);
  }
  assert.ok(findsTest("y.test.tsx", "const few = total\n  < 5;\nit('real', () => {});", "real"));
  // A .ts file has no pages, so this is a type and then a template.
  const cast = ["const a = <any>b, c = `</any>`;", "const d = <any>b, e = `</any>`;", ...templated, 'it("real", () => {});'].join("\n");
  assert.ok(findsTest("y.test.ts", cast, "real"));
  assert.ok(!findsTest("y.test.ts", cast, "false sample"));
});

test("a declaration starts its own line, however the lines end and whatever opens the file", () => {
  for (const source of [
    "#!/usr/bin/env `node`'\nit('real', () => {});",
    "\uFEFFit('real', () => {});",
    "// don't\rit('real', () => {});",
    "// don't\u2028it('real', () => {});",
    "// don't\r\nit('real', () => {});\r\n",
  ]) {
    assert.ok(findsTest("y.test.ts", source, "real"), JSON.stringify(source));
  }
  // This one belongs to another object, and this one may never be registered.
  assert.ok(!findsTest("y.test.ts", "runner.\nit('real', () => {});", "real"));
  assert.ok(!findsTest("y.test.ts", "ok && it('real', () => {});", "real"));
  // A slash only ever divides in Solidity, whatever the name before it.
  assert.ok(findsTest("y.t.sol", "function half() { yield / 2; } // it's / 2\nfunction test_real() public {}", "test_real"));
});

test("a title is compared as the runner reports it, and one the source does not settle matches nothing", () => {
  const finds = (literal, name) => findsTest("y.test.ts", `it(${literal}, () => {});`, name);
  for (const [literal, title] of [
    [String.raw`"doesn\'t\u0020approve"`, "doesn't approve"],
    [String.raw`'\x41 \u{1F331} \uD83C\uDF31'`, "A 🌱 🌱"],
    [String.raw`"one\ntwo\\three"`, "one\ntwo\\three"],
    ["'split \\\nover lines'", "split over lines"],
    ["`keeps \\${this}`", "keeps ${this}"],
    ["'keeps ${this}'", "keeps ${this}"],
    // A template ends its lines with \n, whatever the file uses. An escaped \r stays one.
    ["`one\r\ntwo`", "one\ntwo"],
    ["`one\rtwo\r\n\r\n`", "one\ntwo\n\n"],
    ["`one\\\r\ntwo\\\rthree`", "onetwothree"],
    ["'one\\\r\ntwo'", "onetwo"],
    ["`one\\r\\ntwo`", "one\r\ntwo"],
    ["`one\u2028two`", "one\u2028two"],
  ]) {
    assert.deepEqual(registeredTitles(`it(${literal})`), [title], literal);
    assert.ok(finds(literal, title), literal);
  }
  assert.ok(!finds("`one\r\ntwo`", "one\r\ntwo"));
  assert.ok(!finds("`one\rtwo`", "one\rtwo"));
  // Half-decoded text is not a title.
  assert.ok(!finds(String.raw`"doesn\'t\u0020approve"`, String.raw`doesn't\u0020approve`));
  // A template with a value in it, and escapes JavaScript refuses.
  for (const body of ["handles ${kind}", String.raw`\u00zz`, String.raw`\u{110000}`, String.raw`\1`]) {
    assert.ok(!finds(`\`${body}\``, body), body);
  }
});

test("a rule that names its test also says where it applies and which symbol enforces it", () => {
  const errorsFor = (change) => checkSidecarIntegrity(ontologyWithCheckedRule(change), () => true).filter((error) => error.startsWith("constraint x:"));
  assert.deepEqual(errorsFor({}), []);
  // A rule nobody has checked yet carries neither field.
  assert.deepEqual(errorsFor({ tested_by: undefined, applies_to: undefined, enforced_at: [{ file: "y.sol", lines: "1-2" }] }), []);

  assert.deepEqual(errorsFor({ applies_to: undefined }), ["constraint x: tested_by and applies_to go together"]);
  assert.deepEqual(errorsFor({ tested_by: undefined }), ["constraint x: tested_by and applies_to go together"]);
  assert.deepEqual(errorsFor({ tested_by: [] }), ["constraint x: tested_by must name at least one test, each with a file and a test name"]);
  assert.deepEqual(errorsFor({ tested_by: [{ file: "y.t.sol" }] }), ["constraint x: tested_by must name at least one test, each with a file and a test name"]);
  assert.deepEqual(errorsFor({ applies_to: ["the-moon", "public-chain"] }), ['constraint x: applies_to "the-moon" is not a value of the layer term']);
  assert.deepEqual(errorsFor({ applies_to: ["community-devices"] }), ["constraint x: a rule proved by a contract test applies to the public-chain layer"]);
  assert.deepEqual(errorsFor({ enforced_at: [{ file: "y.sol", lines: "1-2" }] }), ["constraint x: a rule that names its test needs a symbol for y.sol, not line numbers"]);
  assert.deepEqual(errorsFor({ enforced_at: [] }), ["constraint x: a rule that names its test must say which symbol enforces it"]);
  // A malformed list is explained, not a crash.
  for (const tested_by of [{ file: "y.t.sol" }, [null]]) {
    assert.deepEqual(errorsFor({ tested_by }), ["constraint x: tested_by must name at least one test, each with a file and a test name"]);
    assert.ok(!collectAnchorFiles(ontologyWithCheckedRule({ tested_by })).has("y.t.sol"));
  }
  assert.ok(errorsFor({ source_status: "specified" }).includes("constraint x: a rule nobody has built cannot name a test"));
});

test("a wrong test name fails the gate itself, on the real ontology", () => {
  const read = (file) => JSON.parse(readFileSync(`packages/shared/src/ontology/${file}`, "utf8"));
  const sidecar = read("green-goods-ontology.json");
  const projections = read("green-goods-projections.json");
  const ruleErrors = () => runGuards(sidecar, projections).errors.filter((error) => error.startsWith("[rule-test]"));
  assert.deepEqual(ruleErrors(), []);
  const rule = sidecar.constraints.find((constraint) => constraint.tested_by);
  rule.tested_by[0].test = "test_nobodyWroteThis";
  assert.deepEqual(ruleErrors(), [`[rule-test] constraint "${rule.id}" names a test the gate cannot find in ${rule.tested_by[0].file}: test_nobodyWroteThis`]);
});

test("the files a rule's tests live in are anchors, so the workflow and the missing-file check cover them", () => {
  assert.ok(collectAnchorFiles(ontologyWithCheckedRule()).has("y.t.sol"));
});

test("the reference says which test proves a rule, and which rules name none yet", () => {
  const ontology = ontologyWithCheckedRule();
  delete ontology.declared_terms; // the page renders these in full, and this test is not about them
  const checked = renderOntologyMdx(ontology, miniProjections);
  assert.match(checked, /`y\.sol#_check`; tested by: `y\.t\.sol#test_revertsWhenOff`; applies to: public-chain\)_/);
  assert.match(renderOntologyMdx(miniOntology, miniProjections), /enforced at: `y\.sol:1-2`; no test named yet\)_/);
});
