#!/usr/bin/env node
// Pure renderers for the ontology drift gate. No filesystem access here —
// check-ontology.mjs reads the sidecar and writes/compares the artifacts.

import { createHash } from "node:crypto";

import { generatedFrontmatter } from "../docs/generator-core.mjs";

export function escapeMdxTableCode(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("|", "\\|")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("`", "&#96;")
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;");
}

const esc = escapeMdxTableCode;

// Prose slots (definitions, statements, notes) are sidecar-authored free text
// rendered outside table cells: escape only the MDX expression/JSX openers so
// a brace or angle bracket in a statement can never break the docs build.
export function escapeMdxProse(value) {
  return String(value)
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

const prose = escapeMdxProse;

function ruleProof({ tested_by: tests, applies_to: appliesTo }) {
  if (!tests) return "no test named yet";
  return `tested by: ${tests.map(({ file, test }) => `\`${file}#${test}\``).join(", ")}; applies to: ${appliesTo.join(", ")}`;
}

function anchorList(anchors) {
  return anchors
    .map((a) => {
      if (a.symbol) return `\`${a.file}#${a.symbol}\``;
      return a.lines ? `\`${a.file}:${a.lines}\`` : `\`${a.file}\``;
    })
    .join(", ");
}

function membersWithValues(vocabulary) {
  const { canonical } = vocabulary;
  if (canonical.value_scheme === "none") return canonical.members.join(" · ");
  return canonical.members
    .map((name, index) => {
      const value = canonical.value_scheme === "index" ? index : undefined;
      return value === undefined ? name : `${name} (${value})`;
    })
    .join(" · ");
}

function renderVocabulary(vocabulary) {
  const lines = [];
  lines.push(`### \`${vocabulary.id}\``);
  lines.push("");
  if (vocabulary.id === "signal-pool-type" || vocabulary.id === "commitment-pool-type") {
    lines.push(":::warning Name collision");
    lines.push(
      "Solidity carries two unrelated `PoolType` enums: the live Gardens V2 signal-pool vocabulary (`signal-pool-type`, ActionSignal/HypercertSignal) and the commitment-pooling anchor vocabulary (`commitment-pool-type`, Garden/Protocol). They are separate vocabularies in this ontology — never merge or cross-map them."
    );
    lines.push(":::");
    lines.push("");
  }
  lines.push(prose(vocabulary.definition));
  lines.push("");
  lines.push(`**Canonical members:** ${membersWithValues(vocabulary)}`);
  if (vocabulary.canonical.display_labels) {
    const labels = Object.entries(vocabulary.canonical.display_labels)
      .map(([member, label]) => `\`${member}\` reads as **${label}**`)
      .join(" · ");
    lines.push("");
    lines.push(`**Display labels:** ${labels}`);
    lines.push("");
    lines.push(prose(vocabulary.canonical.display_labels_note));
  }
  if (vocabulary.canonical.value_scheme === "explicit") {
    lines.push("");
    lines.push("_Values are explicit (not index-derived) for this vocabulary._");
  }
  if (vocabulary.derived_members?.length) {
    lines.push("");
    lines.push(`**Derived states (never stored):** ${vocabulary.derived_members.join(" · ")}`);
  }
  if (vocabulary.source_status === "specified" && vocabulary.planned_anchor) {
    lines.push("");
    lines.push(
      `_Specified source — planned anchor \`${vocabulary.planned_anchor.file}\` · \`${vocabulary.planned_anchor.symbol}\`. The drift gate flags arrival so the source status becomes implemented with declared representations._`
    );
  }
  if (vocabulary.representations.length > 0) {
    lines.push("");
    lines.push("| Representation | Layer | Source | Expected members | Note |");
    lines.push("|---|---|---|---|---|");
    for (const rep of vocabulary.representations) {
      const source = `${rep.file} · ${rep.symbol}${rep.property ? `.${rep.property}` : ""}`;
      const members = rep.values
        ? rep.members.map((m, i) => `${m}=${rep.values[i]}`).join(", ")
        : rep.members.join(", ");
      lines.push(
        `| ${esc(rep.id)} | ${esc(rep.layer)} | <code>${esc(source)}</code> | <code>${esc(members)}</code> | ${esc(rep.note ?? "")} |`
      );
    }
  }
  for (const mapping of vocabulary.mappings ?? []) {
    lines.push("");
    const pairs = mapping.pairs
      ? Object.entries(mapping.pairs)
          .map(([from, to]) => `${from} → ${to}`)
          .join(", ")
      : "identity (same spelling on both sides)";
    const qualifiers = [
      mapping.kind,
      mapping.total_from ? "total" : "partial",
      mapping.bijective ? "bijective" : null,
      mapping.unmapped_to?.length ? `unmapped on the right: ${mapping.unmapped_to.join(", ")}` : null,
      mapping.unmapped_from?.length ? `unmapped on the left: ${mapping.unmapped_from.join(", ")}` : null,
    ]
      .filter(Boolean)
      .join("; ");
    lines.push(`- **Mapping \`${mapping.id}\`** (${mapping.from} → ${mapping.to}; ${qualifiers}): ${pairs}.`);
    if (mapping.code_anchor) {
      lines.push(`  - Code anchor: \`${mapping.code_anchor}\``);
    } else {
      lines.push("  - Code anchor: none — no runtime mapping function exists yet.");
    }
    if (mapping.note) lines.push(`  - ${prose(mapping.note)}`);
  }
  lines.push("");
  return lines.join("\n");
}

function renderStateMachine(machine, headingLevel) {
  const h = "#".repeat(headingLevel);
  const lines = [];
  lines.push(`${h} \`${machine.id}\``);
  lines.push("");
  if (machine.note) {
    lines.push(prose(machine.note));
    lines.push("");
  }
  if (machine.source_status === "specified" && machine.planned_anchor) {
    lines.push(
      `_Specified in \`${machine.spec_source}\`; the gate watches \`${machine.planned_anchor.file}#${machine.planned_anchor.symbol}\` for implementation arrival._`
    );
    lines.push("");
  } else if (machine.enforced_at?.length) {
    lines.push(`_Implementation evidence: ${anchorList(machine.enforced_at)}._`);
    lines.push("");
  }
  lines.push("| State | Storage |");
  lines.push("|---|---|");
  for (const state of machine.states) {
    lines.push(`| ${esc(state.name)} | ${esc(state.storage)} |`);
  }
  if (machine.transitions.length > 0) {
    lines.push("");
    lines.push("| From | To | Layer | Mechanism |");
    lines.push("|---|---|---|---|");
    for (const t of machine.transitions) {
      lines.push(
        `| ${esc(t.from.join(" · "))} | ${esc(t.to.join(" · "))} | ${esc(t.layer)} | ${esc(t.mechanism)} |`
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

// Display names for a declared term's value list, such as the five lenses.
function declaredValueNames(ontology, termId) {
  const term = (ontology.declared_terms ?? []).find((entry) => entry.id === termId);
  return new Map((term?.members ?? []).map((member) => [member.id, member.display]));
}

function roleDisplayNames(ontology) {
  return new Map([
    ...ontology.personas.map((persona) => [`persona:${persona.id}`, persona.display]),
    ...(ontology.declared_terms ?? []).map((term) => [`declared:${term.id}`, term.display]),
  ]);
}

// A versioned vocabulary changes under its name, so a match says which version it was read at.
function outsideVocabularyNames(ontology) {
  return new Map(
    (ontology.outside_vocabularies ?? []).map(({ id, display, version }) => [id, version ? `${display} ${version}` : display])
  );
}

function renderDeclaredTerms(ontology) {
  const declared = ontology.declared_terms ?? [];
  if (declared.length === 0) return [];
  const lensNames = declaredValueNames(ontology, "lens");
  const audienceNames = declaredValueNames(ontology, "audience");
  const vocabularyNames = outsideVocabularyNames(ontology);
  const lines = ["## Declared terms", ""];
  if (ontology.declared_terms_note) lines.push(prose(ontology.declared_terms_note), "");
  lines.push("| Term | Family | Status | Owner | Lenses | Audience | Definition | Outside matches |");
  lines.push("|---|---|---|---|---|---|---|---|");
  for (const term of declared) {
    const matches = (term.outside_matches ?? [])
      .map((match) => `${vocabularyNames.get(match.vocabulary) ?? match.vocabulary} ${match.term} (${match.match})`)
      .join(" · ");
    const cells = [
      `<TermAnchor id="${term.id}" />**${esc(term.display)}**`,
      esc(term.family),
      esc(term.semantic_status),
      esc(lensNames.get(term.owner) ?? term.owner),
      esc(term.lenses.map((lens) => lensNames.get(lens) ?? lens).join(" · ")),
      esc(audienceNames.get(term.audience) ?? term.audience),
      esc(term.definition),
      esc(matches),
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  lines.push("");
  // Lists, not tables: the term-reference check reads every table row in this section as a term.
  const valued = declared.filter((term) => term.members?.length);
  if (valued.length > 0) {
    lines.push("### Value lists", "");
    for (const term of valued) {
      lines.push(`- **${esc(term.display)}**: ${term.members.map((member) => esc(member.display)).join(", ")}`);
    }
    lines.push("");
  }
  const roles = declared.filter((term) => term.role);
  if (roles.length > 0) {
    lines.push("### Roles", "");
    for (const term of roles) {
      const where = term.role.scope === "garden"
        ? `in a garden, holding any of these hats: ${term.role.hats.join(", ")}`
        : "outside a garden";
      lines.push(`- **${esc(term.display)}**: ${where}`);
    }
    lines.push("");
  }
  return lines;
}

function renderLoop(ontology) {
  const loop = ontology.loop;
  if (!loop?.steps?.length) return [];
  const entityNames = new Map(ontology.entities.map((entity) => [entity.id, entity.display]));
  const roleNames = roleDisplayNames(ontology);
  const lines = ["## The loop", ""];
  if (loop.note) lines.push(prose(loop.note), "");
  lines.push("| Step | Season steps | Who acts | Entities |");
  lines.push("|---|---|---|---|");
  const stepsByRole = new Map();
  for (const step of loop.steps) {
    const who = [];
    for (const season of step.season_steps) {
      for (const role of season.roles) {
        who.push(`${roleNames.get(role.ref) ?? role.ref} ${role.does}`);
        if (!stepsByRole.has(role.ref)) stepsByRole.set(role.ref, []);
        if (!stepsByRole.get(role.ref).includes(season.display)) stepsByRole.get(role.ref).push(season.display);
      }
    }
    const cells = [
      `**${esc(step.display)}**`,
      esc(step.season_steps.map((season) => season.display).join(" · ")),
      esc(who.join("; ")),
      esc(step.entities.map((entity) => entityNames.get(entity) ?? entity).join(" · ")),
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  lines.push("", "### Season steps by role", "");
  for (const [ref, seasons] of stepsByRole) {
    lines.push(`- **${esc(roleNames.get(ref) ?? ref)}**: ${esc(seasons.join(", "))}`);
  }
  lines.push("");
  return lines;
}

function renderEntityOutsideMatches(ontology) {
  const matched = ontology.entities.filter((entity) => entity.outside_matches?.length);
  if (matched.length === 0) return [];
  const vocabularyNames = outsideVocabularyNames(ontology);
  const lines = ["## Outside matches for entities", ""];
  lines.push(
    prose("Pointers from protocol entities to terms in other vocabularies. A match is never a claim of conformance."),
    ""
  );
  lines.push("| Entity | Outside matches |", "|---|---|");
  for (const entity of matched) {
    const matches = entity.outside_matches
      .map((match) => `${vocabularyNames.get(match.vocabulary) ?? match.vocabulary} ${match.term} (${match.match})`)
      .join(" · ");
    lines.push(`| **${esc(entity.display)}** | ${esc(matches)} |`);
  }
  lines.push("");
  return lines;
}

function renderRelationshipFamilies(ontology) {
  const families = ontology.relationship_families ?? [];
  if (families.length === 0) return [];
  const lines = ["## Relationship families", ""];
  if (ontology.relationship_families_note) lines.push(prose(ontology.relationship_families_note), "");
  lines.push("| Family | Definition | Kinds |", "|---|---|---|");
  for (const family of families) {
    const kinds = family.kinds.map((kind) => `\`${kind}\``).join(", ");
    lines.push(`| **${esc(family.display)}** | ${esc(family.definition)} | ${kinds} |`);
  }
  lines.push("");
  return lines;
}

function renderRelationKinds(ontology) {
  const kinds = ontology.relation_kinds ?? [];
  if (kinds.length === 0) return [];
  const typeNames = new Map([
    ...ontology.entities.map((entity) => [entity.id, entity.display]),
    ...(ontology.declared_terms ?? []).map((term) => [term.id, term.display]),
  ]);
  const names = (types) => esc(types.map((type) => typeNames.get(type) ?? type).join(" · "));
  const lines = ["## Relation kinds", ""];
  if (ontology.relation_kinds_note) lines.push(prose(ontology.relation_kinds_note), "");
  lines.push("| Kind | From | To | Definition |", "|---|---|---|---|");
  for (const kind of kinds) {
    lines.push(`| **${esc(kind.display)}** | ${names(kind.from)} | ${names(kind.to)} | ${esc(kind.definition)} |`);
  }
  lines.push("");
  return lines;
}

export function renderOntologyMdx(ontology, projections) {
  const schemas = Object.entries(ontology.schemas).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  const digestOntology = { ...ontology, schemas: Object.fromEntries(schemas) };
  const capabilityByRef = new Map(
    projections.capabilities.map((capability) => [capability.ref, capability])
  );
  const lines = [];
  lines.push("---");
  lines.push("title: Green Goods Ontology");
  lines.push("sidebar_label: Ontology");
  lines.push("slug: /reference/ontology");
  lines.push("audience: developer");
  lines.push("owner: docs");
  lines.push("feature_status: Live");
  lines.push("generated: true");
  lines.push("generator: scripts/quality/check-ontology.mjs");
  lines.push("generated_from:");
  lines.push("  - packages/shared/src/ontology/green-goods-ontology.json");
  lines.push("  - packages/shared/src/ontology/green-goods-projections.json");
  lines.push(
    `source_digest: "${semanticSourceDigest([
      ["packages/shared/src/ontology/green-goods-ontology.json", digestOntology],
      ["packages/shared/src/ontology/green-goods-projections.json", projections],
    ])}"`,
  );
  lines.push("source_of_truth:");
  lines.push("  - packages/shared/src/ontology/green-goods-ontology.json");
  lines.push("  - packages/shared/src/ontology/green-goods-projections.json");
  lines.push("keywords:");
  lines.push("  - ontology");
  lines.push("  - vocabulary");
  lines.push("  - entities");
  lines.push("  - schemas");
  lines.push("  - state machines");
  lines.push("---");
  lines.push("");
  lines.push(
    "<!-- AUTO-GENERATED by scripts/quality/check-ontology.mjs --generate from packages/shared/src/ontology/green-goods-ontology.json. Run `bun ./scripts/docs/generate.mjs`, then `bun ./scripts/quality/check-ontology.mjs --generate`. -->"
  );
  lines.push("");
  lines.push('import TermAnchor from "@site/src/components/docs/TermAnchor";');
  lines.push("");
  lines.push("# Green Goods Ontology");
  lines.push("");
  lines.push(
    "The formal specification of the Green Goods shared vocabulary: the entities the protocol tracks, the controlled vocabularies each layer spells its own way, the EAS schemas, the constraints the contracts enforce, and the lifecycle state machines. The source of truth is the machine-readable sidecar `packages/shared/src/ontology/green-goods-ontology.json`; this page is generated from it and CI fails when either drifts from the code."
  );
  lines.push("");

  lines.push(`The ontology currently declares ${ontology.entities.filter(entity => entity.semantic_status === "canonical").length} canonical concepts. Availability does not change a term's meaning.`);
  lines.push("");
  lines.push("## Entities");
  lines.push("");
  lines.push("| Entity | Semantic status | Availability | Checked | Capability | Surfaces | Definition | Layers |");
  lines.push("|---|---|---|---|---|---|---|---|");
  for (const entity of ontology.entities) {
    const capability = capabilityByRef.get(`entity:${entity.id}`);
    const layers = [];
    if (entity.layers?.solidity?.length) layers.push("contracts");
    if (entity.layers?.indexer) layers.push(`indexer (${entity.layers.indexer.type})`);
    if (entity.layers?.shared?.length) layers.push("shared");
    if (entity.layers?.docs) layers.push("docs");
    if (entity.spec_source) layers.push("spec");
    lines.push(
      `| <TermAnchor id="${entity.id}" />**${esc(entity.display)}** | ${esc(entity.semantic_status)} | ${esc(capability.availability)} | ${esc(capability.verified_at)} | ${esc(`${capability.implementation} · ${capability.deployment} · ${capability.activation} · ${capability.integration}`)} | ${esc(entity.surfaces.join(" · "))} | ${esc(entity.definition)} | ${esc(layers.join(" · "))} |`
    );
  }
  lines.push("");

  lines.push("## Personas");
  lines.push("");
  lines.push("| Persona | Hat | Surfaces | Definition |");
  lines.push("|---|---|---|---|");
  for (const persona of ontology.personas) {
    lines.push(
      `| <TermAnchor id="${persona.id}" />**${esc(persona.display)}** | ${esc(persona.hat)} | ${esc(persona.surfaces.join(" · "))} | ${esc(persona.definition)} |`
    );
  }
  lines.push("");
  lines.push(prose(ontology.personas_note));
  lines.push("");

  lines.push("## Supporting terms");
  lines.push("");
  lines.push(prose(ontology.supporting_terms_note));
  lines.push("");
  lines.push("| Term | Why it is not an entity |");
  lines.push("|---|---|");
  for (const term of ontology.supporting_terms) {
    lines.push(`| <TermAnchor id="${term.id}" />**${esc(term.display)}** | ${esc(term.reason)} |`);
  }
  lines.push("");

  const implementedVocabularies = ontology.vocabularies.filter(
    (v) => v.source_status === "implemented"
  );
  const specifiedVocabularies = ontology.vocabularies.filter(
    (v) => v.source_status === "specified"
  );

  const capital = ontology.vocabularies.find(vocabulary => vocabulary.id === "capital");
  if (capital) {
    const ordering = capital.canonical.members.map((member, index) => `${member[0]}${member.slice(1).toLowerCase()} (${index})`).join(", ");
    lines.push(`The canonical machine ordering is the \`Capital\` enum: ${ordering}.`);
    lines.push("");
  }
  lines.push(...renderDeclaredTerms(ontology));
  lines.push(...renderLoop(ontology));
  lines.push(...renderEntityOutsideMatches(ontology));
  lines.push(...renderRelationshipFamilies(ontology));
  lines.push(...renderRelationKinds(ontology));
  lines.push("## Language policy");
  lines.push("");
  lines.push("Product copy uses the declared terms and aliases. The [vocabulary policy](https://github.com/greenpill-dev-guild/green-goods/blob/develop/scripts/data/banned-vocabulary.json) owns lint rules and admin/client prompt vocabulary; consult that source for the current lists.");
  lines.push("");
  lines.push("## Vocabularies");
  lines.push("");
  lines.push(
    "Each vocabulary has one canonical member list and a declared expected spelling per layer. The drift gate compares every representation against its source file; deviations are either declared here (layer conventions like the indexer's `UNKNOWN` sentinel) or recorded in the burn-down baseline."
  );
  lines.push("");
  for (const vocabulary of implementedVocabularies) {
    lines.push(renderVocabulary(vocabulary));
  }

  lines.push("## Specified vocabularies without an implemented source");
  lines.push("");
  lines.push(
    "These vocabularies are canonical specifications whose declared implementation anchor has not arrived. The gate watches each anchor and requires the source status and representations to be updated when it lands."
  );
  lines.push("");
  for (const vocabulary of specifiedVocabularies) {
    lines.push(renderVocabulary(vocabulary));
  }

  lines.push("## EAS Schemas");
  lines.push("");
  for (const [key, schema] of schemas) {
    lines.push(`### \`${key}\` — ${schema.name}`);
    lines.push("");
    const meta = [
      `source: ${schema.source_status}`,
      `revocable: ${schema.revocable}`,
      schema.resolver
        ? `resolver: \`${schema.resolver}\``
        : schema.source_status === "specified" && schema.planned_resolver
          ? `planned resolver: \`${schema.planned_resolver}\``
          : "resolver: none",
    ].join(" · ");
    lines.push(meta);
    lines.push("");
    if (schema.note) {
      lines.push(prose(schema.note));
      lines.push("");
    }
    lines.push("| Field | Type |");
    lines.push("|---|---|");
    for (const field of schema.fields) {
      lines.push(`| ${esc(field.name)} | <code>${esc(field.type)}</code> |`);
    }
    lines.push("");
  }

  lines.push("## Constraints");
  lines.push("");
  lines.push(
    "Cross-layer invariants and where they are enforced. This catalog is documentation-grade: the drift gate verifies that the anchors and the named tests exist, not the semantics — the contracts and their tests own the semantics. A rule with no test named yet has not been confirmed against the code."
  );
  lines.push("");
  for (const constraint of ontology.constraints) {
    const evidence =
      constraint.source_status === "specified" && constraint.planned_anchor
        ? `specified in \`${constraint.spec_source}\`; watches \`${constraint.planned_anchor.file}#${constraint.planned_anchor.symbol}\``
        : `enforced at: ${anchorList(constraint.enforced_at)}; ${ruleProof(constraint)}`;
    lines.push(
      `- **\`${constraint.id}\`** · ${constraint.kind} · ${constraint.source_status} — ${prose(constraint.statement)} _(${evidence})_`
    );
    for (const hole of constraint.holes) {
      lines.push(`  - ⚠️ Hole: ${prose(hole.statement)} _(${anchorList(hole.anchors)})_`);
    }
  }
  lines.push("");

  lines.push("## State Machines");
  lines.push("");
  for (const machine of ontology.state_machines.filter((m) => m.source_status === "implemented")) {
    lines.push(renderStateMachine(machine, 3));
  }
  const specifiedMachines = ontology.state_machines.filter((m) => m.source_status === "specified");
  if (specifiedMachines.length > 0) {
    lines.push("### Specified machines without an implemented source");
    lines.push("");
    lines.push(
      '"On-chain" means a named function performs the transition; "derived" means a reader computes it. These machines remain specified until their declared runtime source arrives.'
    );
    lines.push("");
    for (const machine of specifiedMachines) {
      lines.push(renderStateMachine(machine, 4));
    }
  }

  lines.push("## Agent query seam");
  lines.push("");
  lines.push(
    "Agents can import the read-only query API from `@green-goods/shared/ontology/query`. It reads the generated manifest and works without wallet or indexer configuration. Term lookups accept canonical ids, typed refs, display names and declared aliases."
  );
  lines.push("");
  lines.push("```ts");
  lines.push("import {");
  lines.push("  getOntologyMaturity,");
  lines.push("  getOntologyRelationships,");
  lines.push("  getOntologySafeClaims,");
  lines.push("  getOntologyStatus,");
  lines.push("  getOntologyTerm,");
  lines.push("} from \"@green-goods/shared/ontology/query\";");
  lines.push("");
  lines.push('const term = getOntologyTerm("Commitment");');
  lines.push('const maturity = getOntologyMaturity("entity:commitment");');
  lines.push('const relationships = getOntologyRelationships("Commitment");');
  lines.push('const claims = getOntologySafeClaims("Commitment");');
  lines.push('const work = getOntologyStatus("Approved", "work submission");');
  lines.push("```");
  lines.push("");
  lines.push(
    "Use `maturity.availability` and the returned evidence before making a release claim. A canonical term can still be planned or deployed without being available to users."
  );
  lines.push("");
  lines.push("Term results include examples and `not_confused_with` where documented. Each safe claim includes its supporting files, notes and verification date.");
  lines.push("");
  lines.push("For a label on screen, pass the label and the kind of record that displays it. A `matched` result includes the meaning, example, glossary link, guide and source files. With a known label alone, `needs-record` lists the record types the lookup covers. Ask which record the reader saw. An unsupported label or combination returns `unknown`.");
  lines.push("");
  for (const status of projectStatuses(projections)) {
    const sources = status.source_of_truth.map((file) => `\`${esc(file)}\``).join(", ");
    lines.push(`- **${esc(status.label)}** on a ${esc(status.record)}. See the [glossary](${status.glossary}) and [guide](${status.guide}). Supporting files include ${sources}.`);
  }
  lines.push("");

  if (ontology.known_issues.length > 0) {
    lines.push("## Known Issues");
    lines.push("");
    for (const issue of ontology.known_issues) {
      lines.push(`- **\`${issue.id}\`** — ${prose(issue.statement)} _(${issue.anchors.map((a) => `\`${a}\``).join(", ")})_`);
    }
    lines.push("");
  }

  if (ontology.meta.excluded_from_v1.length > 0) {
    lines.push("## Deliberately excluded from v1");
    lines.push("");
    for (const exclusion of ontology.meta.excluded_from_v1) {
      lines.push(`- ${prose(exclusion)}`);
    }
    lines.push("");
  }

  lines.push("## How this page stays honest");
  lines.push("");
  lines.push(
    "`bun run check --only ontology` cross-checks declared representations, evidence paths, stable implementation symbols, state-machine structure, Solidity and GraphQL enums, shared TypeScript vocabularies, EAS schemas, formal definition tables, and public glossary links. Constraint prose and transition behavior remain test-owned rather than inferred by this gate. Known drift stays bidirectional in `scripts/data/ontology-drift-baseline.json`. To change the ontology, edit its semantic or projection source and run `bun ./scripts/docs/generate.mjs`, then `bun ./scripts/quality/check-ontology.mjs --generate`."
  );
  lines.push("");

  return lines.join("\n");
}

export function renderEntityMatrixMdx(
  ontology,
  {
    sources = [
      "packages/shared/src/ontology/green-goods-ontology.json",
      "scripts/quality/check-ontology.mjs",
      "scripts/quality/ontology-render.mjs",
    ],
    digest = "sha256:unavailable",
    integrations = null,
  } = {}
) {
  const { protocols, rows } = ontology.integration_matrix;
  const KIND_LABELS = { entity: "Entity", schema: "Schema", persona: "Persona", concept: "Concept" };
  // Mapping counts and first-mapping sections derive from integration_matrix. A nonempty
  // mapping never implies an active integration: the catalog owns code status.
  // Status is data: the catalog says which columns have code, the artifacts say where it is
  // recorded, and the sidecar's column notes explain every column without code.
  const byColumn = new Map(
    (ontology.integrations ?? []).filter((integration) => integration.matrix_column).map((integration) => [integration.matrix_column, integration])
  );
  const columnNotes = ontology.integration_matrix.column_notes ?? {};
  const mappedRows = (protocol) => rows.filter((row) => row.cells[protocol]);
  const networksFor = (integration) => {
    const record = integrations?.[integration.id];
    if (!record) return "deployment data not supplied";
    if (record.networks.length === 0) return "none recorded";
    return record.networks.map((network) => `${esc(network.name)} (${esc(network.status)})`).join(", ");
  };
  const integrationLink = (integration) => `[${esc(integration.display)}](/builders/integrations/${integration.id})`;
  const lines = [];
  lines.push(
    generatedFrontmatter({
      title: "Entity Matrix",
      slug: "/builders/architecture/entity-matrix",
      featureStatus: "Live",
      sources,
      digest,
      extra: ["sidebar_position: 2"],
    }).trimEnd()
  );
  lines.push("");
  lines.push('import {NextBestAction} from "@site/src/components/docs";');
  lines.push("");
  lines.push("# Entity Matrix");
  lines.push("");
  lines.push(
    "Every partner protocol has its own name for the things Green Goods records. This page is the translation table, one section per protocol: what that protocol calls a garden, a piece of work, an approval, or a role. A mapping is vocabulary, not a shipped integration; each section says whether code stands behind it and where its components are recorded. It is generated from the tracked ontology sidecar (`packages/shared/src/ontology/green-goods-ontology.json`, `integration_matrix` section)."
  );
  lines.push("");
  lines.push("## Protocols at a glance");
  lines.push("");
  lines.push(
    "The integration catalog (`integrations` in the sidecar) names the protocols Green Goods has built against, and the checked-in deployment artifacts say on which networks their components are recorded. A protocol without a catalog entry is a vocabulary mapping only."
  );
  lines.push("");
  lines.push("| Protocol | Code integration | Networks with recorded components | Mapped terms |");
  lines.push("|---|---|---|---|");
  for (const protocol of protocols) {
    const integration = byColumn.get(protocol);
    if (!integration) {
      lines.push(`| ${esc(protocol)} | Vocabulary mapping only, no code integration | — | ${mappedRows(protocol).length} |`);
      continue;
    }
    lines.push(`| ${esc(protocol)} | ${integrationLink(integration)} | ${networksFor(integration)} | ${mappedRows(protocol).length} |`);
  }
  lines.push("");
  const noted = protocols.filter((protocol) => columnNotes[protocol]);
  if (noted.length > 0) {
    lines.push("Columns without a code integration:");
    lines.push("");
    for (const protocol of noted) lines.push(`- **${esc(protocol)}**: ${esc(columnNotes[protocol])}`);
    lines.push("");
  }
  lines.push("## Mappings by protocol");
  lines.push("");
  lines.push(
    "Each table lists only the Green Goods terms that have an equivalent in that protocol; a term that is absent has none there. The kind says whether the Green Goods side is an entity, an attestation schema, a persona, or an integration-facing concept."
  );
  lines.push("");
  for (const protocol of protocols) {
    const mapped = mappedRows(protocol);
    if (mapped.length === 0) continue;
    const integration = byColumn.get(protocol);
    lines.push(`### ${esc(protocol)}`);
    lines.push("");
    lines.push(
      integration
        ? `Code integration: ${integrationLink(integration)}. Recorded on: ${networksFor(integration)}.`
        : `Vocabulary mapping only, no code integration.${columnNotes[protocol] ? ` ${esc(columnNotes[protocol])}` : ""}`
    );
    lines.push("");
    lines.push(`| Green Goods | ${esc(protocol)} | Kind |`);
    lines.push("|---|---|---|");
    for (const row of mapped) {
      const kind = row.ref.split(":")[0];
      lines.push(`| ${esc(row.label)} | ${esc(row.cells[protocol])} | ${KIND_LABELS[kind] ?? esc(kind)} |`);
    }
    lines.push("");
  }
  const unmapped = protocols.filter((protocol) => mappedRows(protocol).length === 0);
  if (unmapped.length > 0) {
    lines.push(`Protocols in the matrix with no mapped terms yet: ${unmapped.map(esc).join(", ")}.`);
    lines.push("");
  }
  lines.push("## Using the matrix");
  lines.push("");
  lines.push(
    "When you build against a partner protocol, read its section first so the names at the API boundary match the mapping the team already settled on. When a task or an issue speaks the partner's language (a Karma GAP \"Project Milestone\", for instance), translate it back through the same section: that one is a Green Goods Assessment."
  );
  lines.push("");
  lines.push("### Maintenance");
  lines.push("");
  lines.push(
    "The mapping data lives in the ontology sidecar's `integration_matrix` section, and each catalog integration names its column through `matrix_column`. Add a column only after its source-backed implementation or specification exists, give it a catalog entry or a column note (the ontology check refuses a column with neither), then run `node scripts/docs/generate.mjs` for the documentation projections, then `node scripts/quality/check-ontology.mjs --generate` for the reference pages. `bun run check --only docs-generated` fails CI whenever this page drifts from its sources."
  );
  lines.push("");
  lines.push("<NextBestAction");
  lines.push('  title="Next best action"');
  lines.push('  why="See the full integrations overview with surface-level status for each protocol connection."');
  lines.push('  actionLabel="Integrations overview"');
  lines.push('  actionHref="/builders/integrations"');
  lines.push("  alternatives={[");
  lines.push('    {label: "EAS integration", href: "/builders/integrations/eas"},');
  lines.push("  ]}");
  lines.push("/>");
  lines.push("");

  return lines.join("\n");
}

function renderEvidenceList(evidence) {
  return evidence.map((item) => `\`${esc(item.file)}\` — ${prose(item.note)}`).join("<br />");
}

export function renderMarketingClaimsMdx(projections) {
  const lines = [
    "---",
    "title: Capability and claims evidence",
    "audience: all",
    "owner: docs",
    "feature_status: Live",
    "generated: true",
    "generator: scripts/quality/check-ontology.mjs",
    "generated_from:",
    "  - packages/shared/src/ontology/green-goods-projections.json",
    `source_digest: "${semanticSourceDigest([
      ["packages/shared/src/ontology/green-goods-projections.json", projections],
    ])}"`,
    "source_of_truth:",
    "  - packages/shared/src/ontology/green-goods-projections.json",
    "---",
    "",
    "<!-- AUTO-GENERATED by node scripts/quality/check-ontology.mjs --generate. Do not edit directly. -->",
    "",
    "# What Green Goods Can Honestly Claim",
    "",
    "This ledger separates what people can use now from deployed protocol capability, work in progress, plans, and longer-term vision. Marketing and partnership language should reuse the safe wording below.",
    "",
  ];
  for (const maturity of ["available", "deployed-not-available", "in-build", "planned", "vision"]) {
    const claims = projections.marketing_claims.filter((claim) => claim.maturity === maturity);
    if (!claims.length) continue;
    lines.push(`## ${maturity}`);
    lines.push("");
    for (const claim of claims) {
      lines.push(`### ${prose(claim.safe_wording)}`);
      lines.push("");
      lines.push(`**Internal claim:** ${prose(claim.claim)}`);
      lines.push("");
      lines.push(`**Audience:** ${claim.audience.map(prose).join(" · ")}`);
      lines.push("");
      lines.push(`**Evidence:** ${renderEvidenceList(claim.evidence)} (verified ${claim.verified_at})`);
      lines.push("");
    }
  }
  return lines.join("\n");
}

export function statusGlossaryLink(id) {
  return `/glossary#${id}`;
}

function projectStatuses(projections) {
  return (projections.community_terms ?? [])
    .filter((term) => term.status)
    .map(({ id, status, meaning, example, guide, source_of_truth }) => ({
      ...status, meaning, example, glossary: statusGlossaryLink(id), guide, source_of_truth,
    }));
}

export function renderAgentManifest(ontology, projections) {
  const capabilityByRef = new Map(projections.capabilities.map((item) => [item.ref, item]));
  const humanByRef = new Map(projections.human_concepts.map((item) => [item.ref, item]));
  const claimsByRef = new Map();
  for (const claim of projections.marketing_claims) {
    for (const ref of claim.term_refs) {
      if (!claimsByRef.has(ref)) claimsByRef.set(ref, []);
      claimsByRef.get(ref).push({
        id: claim.id,
        maturity: claim.maturity,
        safe_wording: claim.safe_wording,
        verified_at: claim.verified_at,
        evidence: claim.evidence,
      });
    }
  }
  function humanFields(ref) {
    const concept = humanByRef.get(ref);
    return {
      aliases: concept?.aliases ?? [],
      example: concept?.example,
      not_confused_with: concept?.not_confused_with ?? [],
    };
  }
  const valueLists = ({ members, retired_members }) => ({
    ...(members ? { members } : {}),
    ...(retired_members ? { retired_members } : {}),
  });
  const terms = [];
  for (const entity of ontology.entities) {
    const ref = `entity:${entity.id}`;
    terms.push({
      ref,
      id: entity.id,
      kind: "entity",
      canonical: entity.display,
      definition: entity.definition,
      semantic_status: entity.semantic_status,
      surfaces: entity.surfaces,
      ...humanFields(ref),
      relationships: entity.relationships ?? [],
      ...(entity.outside_matches ? { outside_matches: entity.outside_matches } : {}),
      // Kept from the declared term this entity was, for records that used its values.
      ...(entity.audience ? { audience: entity.audience } : {}),
      publication: entity.publication,
      ...valueLists(entity),
      maturity: capabilityByRef.get(ref),
      safe_claims: claimsByRef.get(ref) ?? [],
    });
  }
  for (const persona of ontology.personas) {
    const ref = `persona:${persona.id}`;
    terms.push({
      ref,
      id: persona.id,
      kind: "persona",
      canonical: persona.display,
      definition: persona.definition,
      semantic_status: "canonical",
      surfaces: persona.surfaces,
      ...humanFields(ref),
      relationships: [],
      publication: persona.publication,
      maturity: null,
      safe_claims: claimsByRef.get(ref) ?? [],
    });
  }
  // Declared terms name lenses and an audience instead of product surfaces.
  for (const term of ontology.declared_terms ?? []) {
    const ref = `declared:${term.id}`;
    terms.push({
      ref,
      id: term.id,
      kind: "declared",
      canonical: term.display,
      definition: term.definition,
      semantic_status: term.semantic_status,
      surfaces: [],
      ...humanFields(ref),
      relationships: [],
      maturity: null,
      safe_claims: claimsByRef.get(ref) ?? [],
      family: term.family,
      owner: term.owner,
      lenses: term.lenses,
      audience: term.audience,
      publication: term.publication,
      ...valueLists(term),
      ...(term.role ? { role: term.role } : {}),
      ...(term.outside_matches ? { outside_matches: term.outside_matches } : {}),
    });
  }
  const statuses = projectStatuses(projections);
  // version is the file format; pack names the content, so a local build can pin it. The sidecar's
  // meaning_changes stay out: they explain a raise and are not vocabulary.
  const { pack } = ontology;
  const manifest = {
    version: 1,
    verified_at: ontology.meta.last_verified,
    ...(pack ? { pack: { id: pack.id, version: pack.version, released_at: pack.released_at } } : {}),
    terms,
    // Apart from `terms`, where an outside checker takes every entry for a usable record type or role.
    ...(ontology.retired_terms
      ? {
          retired_terms: ontology.retired_terms.map((term) => ({
            id: term.id,
            canonical: term.canonical,
            definition: term.definition,
            ...valueLists(term),
            retired_in: term.retired_in,
            replaced_by: term.replaced_by,
          })),
        }
      : {}),
    statuses,
  };
  if (ontology.outside_vocabularies?.length) manifest.outside_vocabularies = ontology.outside_vocabularies;
  // Private graph records point at integrations and link through these kinds.
  if (ontology.relation_kinds?.length) {
    manifest.integrations = (ontology.integrations ?? []).map(({ id, display, definition }) => ({ id, display, definition }));
    manifest.relation_kinds = ontology.relation_kinds;
  }
  if (ontology.relationship_families?.length) manifest.relationship_families = ontology.relationship_families;
  if (ontology.loop) manifest.loop = ontology.loop;
  const pretty = JSON.stringify(manifest, null, 2);
  const lines = pretty.split("\n");
  const compact = [];
  for (let index = 0; index < lines.length; index += 1) {
    const opening = /^(\s*)("[^"]+": )\[$/.exec(lines[index]);
    if (!opening) {
      compact.push(lines[index]);
      continue;
    }
    const values = [];
    let cursor = index + 1;
    while (/^\s+"(?:[^"\\]|\\.)*",?$/.test(lines[cursor] ?? "")) {
      values.push(lines[cursor].trim().replace(/,$/, ""));
      cursor += 1;
    }
    const closing = /^(\s*)\](,?)$/.exec(lines[cursor] ?? "");
    const candidate = `${opening[1]}${opening[2]}[${values.join(", ")}]${closing?.[2] ?? ""}`;
    if (values.length > 0 && closing && candidate.length <= 100) {
      compact.push(candidate);
      index = cursor;
    } else {
      compact.push(lines[index]);
    }
  }
  return `${compact.join("\n")}\n`;
}
function semanticSourceDigest(sources) {
  const hash = createHash("sha256");
  for (const [label, value] of sources) {
    hash.update(`${label}\n${JSON.stringify(value)}\n`);
  }
  return `sha256:${hash.digest("hex")}`;
}
