# AT Protocol and ontology-pack mapping

**Slug**: `atproto-ontology-pack-mapping`
**Stage**: `ideas`
**Priority**: `p2`
**Created**: `2026-12-19`

## The question

How do the shared layer on AT Protocol and the fully local flow fit together, and which protocols,
integrations and methodologies does Green Goods build on?

## The answer this hub proposes

A garden's devices hold its records. The chain settles what needs public agreement: roles, signed
work and money. AT Protocol carries approved public copies, so other platforms can read a garden's
work without joining Green Goods. Nothing reaches it on its own, and nothing local waits for it.

One small file keeps the three layers speaking the same words: the **ontology pack**. It is the
agent manifest Green Goods already generates, with a content version added. Each local build carries
one pack, and each record names the pack it was written with. A device that has been offline for
months can still read a newer record and say which words it does not know yet.

## Problem

- Local builds need a pinned vocabulary, and the local-first plan already reserves a store for it.
  Nothing defines what a pack is, how it changes, or how a newer one arrives.
- The agent manifest cannot be pinned today. Its `version` is a constant in the generator and its
  `verified_at` still reads 22 August 2026, although 45 terms and 20 relation kinds came later.
- The AT Protocol research maps nine user actions. It does not say what happens to the knowledge
  terms, the declared terms or a record that has never been onchain.
- Both inputs have aged. The Hypercerts lexicons moved from v1.5.1 to v2.1.0, and AT Protocol's
  access-controlled spaces went live on 1 December 2026.

## Desired outcome

- Every ontology entity and declared term has a stated home: devices, chain, AT Protocol, or never
  shared.
- A local build can pin one vocabulary version and prove which one it has.
- The limits on what may leave a device are rules with tests, not habits.
- Green Goods keeps one ontology and one generated manifest.

## Scope notes

- In scope: the mapping, the pack definition, the privacy rules, the decisions and the build order.
- Out of scope: any ontology edit, code, lexicon, AT Protocol account, publication, or change to
  contracts. The story consent vocabulary has its own plan. Publishing approved work to Certified
  stays with [certified-approval-publishing](../../backlog/certified-approval-publishing/spec.md).

## Success signal

Two devices holding different pack versions exchange one signed record. The older device keeps it
intact, shows the words it knows, and names the one it does not.

## Read next

[spec.md](spec.md) holds the mapping, the pack, the rules and the decision log.
[plan.todo.md](plan.todo.md) holds the steps. [eval.md](eval.md) holds the tests.
