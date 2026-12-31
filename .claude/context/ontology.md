# Ontology Context

Read this when changing controlled vocabularies, EAS schemas, glossary entities or personas,
ontology constraints or state machines, capability evidence, or the ontology sidecar itself.

## Quick reference

```bash
bun ./scripts/docs/generate.mjs                    # Refresh generated guides and their data
bun ./scripts/quality/check-ontology.mjs --generate # Formal reference, claims, agent manifest
bun run check --only ontology       # Verify declarations, anchors, generated output, and accepted drift
node --test scripts/quality/check-ontology.test.mjs   # Run the checker fixtures directly
```

## Source of truth

`packages/shared/src/ontology/green-goods-ontology.json` is the canonical machine-readable
specification for entities, personas, vocabularies, EAS schemas, constraints, lifecycle state
machines, integration mappings, and known issues. Capability maturity, human-language concepts,
and safe claims live in `packages/shared/src/ontology/green-goods-projections.json`.

The full typed accessor in `packages/shared/src/ontology/index.ts` remains internal. Application
code and agents should use the compact read-only query API exported by `@green-goods/shared`, which
loads `agent-manifest.generated.json`.

## What the gate proves

`bun run check --only ontology` performs exact checks for declared Solidity, GraphQL, and TypeScript
vocabularies; EAS schema shapes; mappings; formal definitions and public glossary links; stable source symbols; generated
artifacts; the tests that rules name; the pack version and the words it retired; every term's publication value; record types named in the
Hypercerts lexicon; and the bidirectional drift baseline. It validates state-machine
structure, planned implementation arrival, and evidence-file presence.

Constraint prose, transition behavior, capability evidence, and marketing claims still require
their named implementation tests or human verification. An existing evidence file is not proof
that its contents still support a claim.

## Canon rules

- **On-chain wins for chain-backed vocabularies.** When a Solidity enum exists, its member names,
  order, and values are canonical. TypeScript and GraphQL representations declare their spelling
  in the sidecar; unexplained deviation is drift.
- **The ontology owns entity and persona meaning.** Its generated Builders reference projects
  the sidecar definitions, surfaces, and supporting terms. The Community glossary projects selected
  human concepts and retains old public links. The drift gate locks formal tables to their source
  and checks both destinations; neither authored prose nor a copied glossary definition overrides it.
- **Each layer's spelling is explicit.** GraphQL sentinels, numeric enums, lowercase slugs, and
  other layer-specific forms belong in declared representations or mappings, not assumptions.
- **Community is an audience and area of the product.** Use the hosting surface, such as `client`
  for the Green Goods App. Use `public` for terms that also belong on public pages.

## Change protocol

1. Edit the implementation, sidecar, and projection data together.
2. Run `bun ./scripts/docs/generate.mjs`, then `bun ./scripts/quality/check-ontology.mjs --generate`.
   When the manifest includes statuses, the second command checks that the generated docs are
   current and rebuilds the Docs site to verify every guide and glossary link before writing it.
3. Run `bun run check --only ontology` and fix every unlisted or stale finding. When the manifest
   changed, raise `pack.version` as the next section says, then regenerate.
4. If temporary drift is intentional, add one bounded baseline entry with an owner, expiry, and
   concrete burn-down direction.

## Rules and their tests

A live rule in `constraints` is confirmed once it names the test that proves it. Compare the rule with the
code first, then give it:

- `tested_by`: the file, and the Foundry function or the exact title of a plain `it` or `test`. The gate
  fails when it can't find that test, or finds it only as `it.skip`. It does not find an `it.each` title,
  or a test that doesn't start its own line.
  Never name a test that needs a flag or an RPC to run: the gate can't tell, so it would pass unproven.
- `applies_to`: values of the `layer` term. A rule proved by a contract test applies to `public-chain`.
- A `symbol` for each place that enforces it. Line numbers move, and nothing notices.

A rule about who may act needs a test on the real garden account. The resolver unit tests use a stand-in
garden where one role never brings another's permissions, so they refuse people a real garden lets through.

List the test's file in the Ontology workflow and in `scripts/data/validation-policy.json`, so a change to
it starts the check. A fixture test names any file you miss. A rule with neither field shows as "no test
named yet".

## Old evidence

Every capability and safe claim carries `verified_at`, the day someone last checked it. The agent manifest
holds every date, and each generated page that shows a status or a claim shows its date beside it.

`node scripts/quality/drift-check.mjs --scope ontology` lists each one nobody has checked in 90 days,
and any dated in the future.
The list is advisory: age alone never fails a run. To re-check one:

1. Read the claim, its evidence files and today's code. Where it says something is live, look at the live
   thing too, with read-only contract calls and the public site.
2. If it still holds, set `verified_at` to today and reword any note that has aged.
3. If it changed, bring the maintainer what changed and the wording you propose before you edit the claim.
4. Follow the [change protocol](#change-protocol). A new date is a patch raise.

Never move a date without checking. An old date is honest, and a wrong one hides the problem for 90 days.

## The pack version

The agent manifest is also the ontology pack: the vocabulary a local build on a garden's own devices
pins. Its `version` is the file format and `verified_at` is the last full check, so neither names the
content. `pack.version` does, and a build pins it together with the SHA-256 digest of the manifest's
raw bytes. `getOntologyPackVersion()` returns the `pack` fields.

Every merged change to the manifest raises `pack.version` and updates `pack.released_at`, both in the
sidecar. The gate compares the manifest with `develop`, names what moved and the smallest raise it
allows, and fails a smaller one. It checks that `released_at` is a date, not that you moved it:

| Raise | For |
|---|---|
| Patch | Examples, evidence, links, notes, maturity, safe claims, surfaces, owner, lenses, family, what a loop step says a role does, most labels, the order of most lists, and an edited meaning answered `same` |
| Minor | Something new, a term or value retired, a changed `semantic_status`, a first `publication` value, and a declared term that becomes an entity with its audience, publication and values intact |
| Major | Something removed (a term or value must be [retired](#retiring-a-term-or-value) instead), a field the manifest no longer carries, a renamed term, a changed audience, publication, role or match strength, a reordered value list or loop, an edited meaning answered `widened` or `narrowed`, and any field `PACK_RULES` in `check-ontology.mjs` does not size |

Give a new manifest field its size in `PACK_RULES` in the same change.

**Edited meanings.** The gate cannot judge an edit to a term's `definition` or `not_confused_with`, a
value's name, a status's `meaning`, or the definition of an integration, relation kind or family. Add
one entry to `meaning_changes` in the sidecar, at the new pack version:

```json
{ "item": "term:garden", "version": "2.0.0", "change": "widened" }
```

`change` is `same`, `widened` or `narrowed`. A different meaning needs a new id, so the gate refuses
it. Items read `term:<id>`, `value:<term id>/<value id>`, `status:<label>/<record>`,
`integration:<id>`, `relation-kind:<id>` or `family:<id>`; the failure message prints the one it
wants. The list only grows, never enters the manifest, and each entry is approved with its edit.

**Where it is measured.** Only states `develop` itself has had count, so a branch may hold several
commits at its new version. The check needs the full history of `origin/develop`. Without it, a local
run or a docs deployment says it did not measure, and GitHub Actions fails.

**Stacked pull requests.** GitHub Actions measures one against the branch below it, whose raise and
answers do not cover the child's changes. A local run only knows `develop`, so it can pass a child
that Actions refuses. Every push to `develop` is also sized against the state before it, because a
pull request is not re-tested when another lands first. If that run fails, open a follow-up pull
request with the version or the answer it asks for. Unlike a clash, this failure does not repeat on
the next push, so act on it when it appears.

**Two pull requests at one version.** Both can pass and then clash, because `develop` does not re-test
the second after the first merges. The gate then fails on `develop` until a follow-up pull request
raises the version. That raise covers everything that landed after the first of the two, and anything
the follow-up undoes. Pull requests that leave the manifest alone are not held up. Nothing checks a
promotion to `main` for a clash, so repair one on `develop` before releasing.

## Baseline discipline

`scripts/data/ontology-drift-baseline.json` entries carry `guard`, `subject`, the checker's exact
`detail`, `owner`, `expires` (at most 250 days away), and a meaningful `note`. The gate is
bidirectional: new drift fails, changed drift fails, and fixed drift fails until its stale baseline
entry is removed. Renewing an expiry requires a fresh decision and note.

## Specified-source semantics

A `source_status: "specified"` vocabulary, constraint, or state machine must name its governing
specification and a planned source anchor. The gate watches the comment-stripped source for that
symbol and fails when implementation arrives, forcing the entry to become `implemented` with
declared representations or implementation evidence. Specified EAS schemas are similarly watched
through `packages/contracts/config/schemas.json`.

## Declared terms

A declared term is vocabulary the team defines with no code behind it: a person, a place, a
methodology, a story. Declared terms live in the sidecar's `declared_terms` collection with
`source_status: "declared"`. Only that collection may use the value; the gate rejects it on a
vocabulary, schema, constraint, state machine, entity or persona, so a chain-backed record never
borrows the looser rules.

- **Approval.** The maintainer approves every new declared term and every changed definition. A
  term stays `semantic_status: "proposed"` until then and becomes `canonical` after.
- **Required.** A definition, one of the ten families, an `owner` (the lens whose team owns the
  definition), its `lenses`, an `audience` and a [`publication`](#publication-and-at-protocol-matches) value. Lenses and audiences are the value lists of the
  `lens` and `audience` declared terms. A term in this public repository is only `team` or
  `public`. A record, which lives outside it, may use any audience value.
- **Optional.** A closed value list (`members`), a `role` (`garden` with the hats it groups, or
  `outside-garden` with none) and `outside_matches` that point at a declared outside vocabulary
  with a SKOS strength. An outside match is a pointer, never a claim of conformance.
- **Rejected.** A code anchor (`layers`, `enforced_at`, `planned_anchor` and the like), an id
  another entity, persona, vocabulary, supporting term, integration, constraint, state machine or
  schema already uses, the relation-kind end types `role`, `integration` and `*`, text fields given
  as lists, and any field the collection does not define.
- **Role groups that restate code.** Garden member mirrors the contracts' `isGardenMember` and My
  garden roles mirrors Shared's `MemberRole`. They stay declared terms, and the gate fails when
  their hats stop matching that code.
- **Skipped checks.** Anchors, symbols, spec arrival, capabilities and human concepts. A declared
  term keeps its unique id, its formal anchor and its row in the generated reference.

**When code arrives for a declared term**, it becomes an entity with anchors and a capability record.
The entity keeps the term's `id`, `audience`, `publication`, `members` and `retired_members`, and the
declared entry goes in the same change. Records name a term by its `id`, so they still resolve. A value dropped on
the way fails the gate. Losing the audience needs a major raise, and so does losing a `role`, which
an entity does not carry.

Relationship families (`relationship_families`) group the kinds entities use to link one another:
structure, record, work and promises, and value and recognition. Every entity relationship kind sits
in exactly one family and keeps its own name; the gate fails on a kind with no family, a kind in two,
or a family naming a kind no entity uses. The knowledge graph's relation kinds keep their own list.

An entity may carry `outside_matches` in the shape declared terms use, checked by the same rules.
A match is a pointer to another vocabulary and changes no other check on the entity.

The impact canon is the RESR-6 impact-claim domain taxonomy, adopted on 14 December 2026 after a
re-check against the 2026 brief and the code: four action domains (Agroforestry, Waste Management,
Solar (Hub Development) and Education), the eight forms of capital as the outcome axis in the enum's
order, and its definitions of domain, outcome and indicator. Metric definitions stay with the impact
framework research; the `metric-definition` declared term only points at them. The `evidence`
declared term lists the Community Evidence Mesh's five states and does not redefine them.

The `loop` section holds the four steps and seven season steps in the words of the public brief.
Each step names the entities it touches and each season step names the personas or declared roles
that act in it; the gate checks every id. Every label the query seam resolves (ref, id, display
name or alias) must name one term.

The `relation_kinds` section names the links between private knowledge-graph records, with the
record types at each end. The agent manifest carries them with the integrations, so a checker
outside this repository can validate private records against the manifest alone; this repository
never reads private records.

## Publication and AT Protocol matches

Every entity, persona and declared term carries `publication`. It says whether a record of that type
may be published on its own:

| Value | Meaning |
|---|---|
| `with-approval` | It may be, once every approval it needs is given |
| `undecided` | Nobody has settled it. Treat it as `never` until the maintainer does |
| `never` | It may not be. Every term whose audience is `team` is `never`, and the gate refuses anything else |

The value is not permission. Publishing code keeps its own list, and the stricter of the two applies.
Read it with `getOntologyPublication(id)` and go ahead only on `with-approval`. It returns `undecided`
as it is, and answers `never` for a missing or unknown value and for a term the pack does not hold or
has retired. The maintainer decides each change of value, which is a
major raise.

A match to the `hypercerts-lexicon` outside vocabulary names an AT Protocol record type from the
Hypercerts and Certified lexicons. The vocabulary's `version` says which release the names were read
at, and `scripts/data/hypercerts-lexicon-records.json` lists that release's record types with its tag
and commit. The gate refuses a name outside the list and a version the list does not cover, with no
package or network. To move to a newer release, read its lexicon files, replace the list, and raise
the vocabulary's `version` in the same change. Never add a record type from memory.

A match and a publication value are separate. `garden` and `organization` have matches and are
`never`: Green Goods links to those records and does not create them.

## Retiring a term or value

Records outlive words. A device that never connects, or a record signed years ago, still names the
old one, so a term or value is retired and never deleted. The gate refuses a deletion at any raise,
and compares with every pack `develop` has held, so a word that slips out is still missed later.

To retire a term of any kind, remove its entry and add one to `retired_terms`:

```json
{
  "id": "example-old-term",
  "canonical": "Example old term",
  "definition": "The last definition it had.",
  "members": [{ "id": "its-value", "display": "Its value" }],
  "retired_in": "2.1.0",
  "replaced_by": "example-new-term"
}
```

To retire one value, move it from its term's `members` to `retired_members` and keep its `id` and
`display`. A term needs at least one value left in `members`, because an outside checker reads a term
without values as a kind of record. When none is left, retire the term.

- `retired_in` is the pack version that ships the retirement, which is at least a minor raise. The
  gate checks only that it comes after `develop`'s version and not after this pack's, so a stacked
  pull request may name the version below it. Set it right: correcting it later is a major change.
- `replaced_by` names another term, or another value of the same term, and may name one that was
  retired. Write `null` when nothing follows. It is a pointer and never supplies the old meaning.
- A retired id never returns, even for the same concept. The new term may reuse the old name.
- Rewording the definition, or a value's name, on the way out needs a `meaning_changes` answer.
- Anything else that named the word must change too. A relation kind that loses an end, for example,
  still needs a major raise.

The maintainer approves every retirement. Retired terms stay out of the manifest's `terms`, where
every entry is in use. Read a stored record with `getOntologyRecordTerm(id)`, which returns a retired
term's own last definition. `getOntologyTerm()` also matches names, so it can return the replacement.

## PoolType name collision

Solidity has two unrelated `PoolType` enums:

- `IGardensModule.PoolType { ActionSignal, HypercertSignal }` describes Gardens V2 signal pools
  (`signal-pool-type`). Shared's `PoolType` follows the contract's index order; the indexer declares
  no pool type because it indexes no signal pool.
- `ICommitmentPoolingModule.PoolType { Garden, Protocol }` describes commitment-pooling anchors
  (`commitment-pool-type`) and is implemented across contracts, shared, and the indexer.

Never merge or cross-map these vocabularies because they share only an identifier.

## Generated projections

The quality generator owns the formal ontology, claims, and agent manifest. The docs generator
owns the community glossary and entity matrix (and other documentation views):

- `docs/docs/reference/ontology.generated.mdx`
- `docs/docs/builders/architecture/entity-matrix.mdx`
- `docs/docs/reference/glossary.generated.mdx`
- `docs/claims.generated.md`
- `packages/shared/src/ontology/agent-manifest.generated.json`

Every output carries a generated-file notice and must remain deterministic.

<!-- shared-engineering:begin -->
## Domain modeling

For semantic changes, use the shared `domain-driven-design` skill through root
`AGENTS.md`. Ground terms, identities, and lifecycle rules in the canonical sidecar,
projection data, governing specification, and named implementation evidence above.
Treat a declared state machine as a model to verify, not proof of runtime behavior.

Preserve context-specific meaning and declared representation mappings, including
the two unrelated `PoolType` vocabularies. Check a changed rule against concrete
allowed and rejected scenarios; verify relevant transaction, retry, and concurrency
behavior in its owner. Update the existing sources and regenerate projections
through the Change protocol. Do not create a competing glossary or infer new
business rules from names alone.
<!-- shared-engineering:end -->
