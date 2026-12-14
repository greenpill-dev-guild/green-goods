# One Ontology and Knowledge Graph for Green Goods

**Slug**: `ontology-knowledge-graph`
**Stage**: `ideas`
**Priority**: `p2`
**Created**: `2026-12-12T02:40:41.000Z`

## Problem

Green Goods already has a checked ontology, but it describes only the inside of the protocol and
was built so coding agents build correctly. Partners, funders, methodologies, stories and the
team's own questions live elsewhere: in Linear, in shared drives, in a private knowledge folder
and in Weave. Each place uses its own words, so Product, Research, Growth, Community and Marketing
cannot follow one garden, one funder or one term across their work.

## Desired Outcome

- One ontology with one identifier per thing, read through five team lenses.
- Each fact stays where it is true: chain facts in the indexer, definitions in this repository,
  private facts in the private knowledge folder.
- A private seed graph and a visual explorer the team can walk and query.
- Each lens's current question gets an answer with sources, or a named gap.
- Unchanged: on-chain names stay canonical for chain-backed terms, the ontology gate stays as
  strict for them as it is today, and nothing private enters this repository.

## Scope Notes

- In scope: vocabulary added to the existing sidecar and its checker (phase 1a); the record
  format, checker and seed for the private graph (phase 2); a generated explorer (phase 3).
- Out of scope: an RDF store or reasoner, new dependencies in this repository, contract changes,
  private data in this repository, and writes to Linear or Weave the maintainer has not approved.
- Later, each with its own plan: the rest of the vocabulary (phase 1b), a story template, a
  funding shortlist, AT Protocol and ontology-pack mapping, and links from capabilities to tests.

## Success Signal

On a team call, one pilot garden is walked through all five lenses in the explorer, and every
answer shows its source.

## Where to read next

- [spec.md](spec.md): the model, the decision log and the evidence behind it.
- [plan.todo.md](plan.todo.md): the phases and steps.
- [eval.md](eval.md): what counts as done.
- [The next-session handoff](handoffs/next-session.md): instructions for the implementing session.
