# Start: one ontology and knowledge graph for Green Goods

**State as of 12 December 2026:** planned, not started. A planning session with the maintainer
agreed the shape, wrote this hub, and settled every open item in a round of questions. No code,
sidecar or private record has changed.

## Objective

Build the first walkable version: the vocabulary the seed needs (phase 1a), a private seed graph
(phase 2) and a generated explorer (phase 3). It is done when one pilot garden can be walked
through all five team lenses in the explorer and every answer shows its source.

## Start here

1. Read [spec.md](../spec.md) first. It holds the model and the one decision log: decisions D1 to
   D39, proposals P1 to P12, one assumption, open questions O1 to O4 and constraints C1 to C7.
2. Read [plan.todo.md](../plan.todo.md) for the steps and [eval.md](../eval.md) for what counts as
   done.
3. Read the root guide, [the ontology context](../../../../.claude/context/ontology.md) and the
   Shared package guide before touching the sidecar.
4. For the private half, open the note `ontology-knowledge-graph-sources.md` in the Green Goods
   project folder of the maintainer's private knowledge folder. It lists where the private sources
   live and the folder's own rules. The maintainer gives the folder's location in the session
   prompt.

## Tracking

Linear project `P-PRD-40` holds one issue per phase; the table is in
[plan.todo.md](../plan.todo.md#tracking). The phase 1a pull request names PRD-1742. All four
issues sit in Backlog with no cycle and no assignee: moving one is the maintainer's call.

## Before any edit

Ask the maintainer, and wait for answers:

- May this hub move to `active`?
- Where is the private knowledge folder on this machine, and where in it do the graph's records
  go?

Then follow the start gate in [plan.todo.md](../plan.todo.md#start-gate), including the check that
generators can write into the checkout.

## Boundaries

- This repository is public. Put no personal name, relationship status, private path or private
  document link in any tracked file, commit message or pull request. This repository never reads
  the private folder; the private checker reads this repository's generated manifest.
- Stay on the current branch unless the maintainer asks for another. Commit, push, open a pull
  request or merge only when asked. A merge to `develop` also deploys the Agent, so say so before
  any merge.
- No new dependencies in this repository, no contract changes, no RDF store or reasoner. The
  explorer may inline one small graph layout library (D37): propose it with its licence and size,
  and use it only after the maintainer approves (O3).
- No writes to Linear or Weave beyond what the maintainer approves. Read Weave's catalog from its
  public repository; leave any local Weave checkout as you find it.
- A decision is the option the maintainer chose, no more. The proposals table in the spec lists
  what was written under each choice but never confirmed. Anything you add to make a step testable
  is also a proposal: flag it as yours.
- The maintainer approves every new declared term and every changed definition (D17), and sets
  every relationship status (D20). Never infer a status.
- Do not edit the knowledge agent's guide. Draft the section and show it (plan step 2.6).
- Do not claim conformance with any outside ontology (C7).

## Method

- Phase 1a is one pull request in this repository, on the `state_api` lane. Work the steps in
  order. Step 1a.1 is a design check with no code: record its outcome in the plan's decision log
  before editing.
- Checker changes are proof-gated. Write the failing fixture, see it fail, then change the
  checker.
- Phases 2 and 3 happen outside this repository. They need phase 1a's regenerated manifest, which
  can be read from the branch before it merges.
- Relationship statuses go to the maintainer in short batches (plan step 2.4).
- Record results in [plan.todo.md](../plan.todo.md#results) without private names. Do not add
  report files to this hub.

## Evidence

- `node --test scripts/quality/check-ontology.test.mjs`
- `bun run check --only ontology`
- The checks `bun run check --plan -- --intent push` selects, before any push
- The private checker's own tests, and its pass over the whole seed
- Captures of the explorer at 375 and 1280 wide, labelled as a local static page and kept in the
  private folder

Fill the Validation Receipt in the [state lane handoff](codex-state-api.md) before calling the
lane passed.

## Stop and report when

- A generator cannot write into the checkout.
- A step would loosen a check on a chain-backed term or need a new drift baseline entry.
- A private name or path would have to enter this repository for a step to work.
- Any acceptance check in [eval.md](../eval.md) fails twice for the same reason.

## Known facts worth carrying

- The sidecar held 24 entities, 5 personas and 49 vocabularies on 11 December 2026, all canonical
  or implemented, with no outside vocabulary named.
- `OntologySemanticStatus` already has a `proposed` value. Step 1a.1 decides how a declared term
  relates to it.
- The Grove hub already defines roles for local builds, the evidence mapping and pinned ontology
  packs. Follow it where they meet: [role map](../../../ideas/green-goods-local/identity-role-mapping.md),
  [evidence mapping](../../../ideas/green-goods-local/mesh-alignment.md), [spec](../../../ideas/green-goods-local/spec.md).
- On 12 December 2026 Node could write files into existing folders of this checkout but could not
  create a folder (`EACCES`). `plan-hub.mjs scaffold` and `record-linear` both failed for that
  reason (the second needs a lock folder), so this hub's files and its Linear ids were written by
  hand in the shapes those commands write. Any `plan-hub.mjs` command that changes state may fail
  the same way.
