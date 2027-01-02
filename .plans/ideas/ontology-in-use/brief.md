# Ontology in use: rules, briefs and local AI

**Slug**: `ontology-in-use`
**Stage**: `ideas`
**Priority**: `p2`
**Created**: `2026-12-25`

## The idea

The ontology already says what Green Goods means. This plan puts it to work. An agent, an in-app model
or a teammate gets the few concepts, rules and permitted acts that matter to the task in front of them,
at the moment they need them.

## Problem

- **The rules are left out.** The full ontology holds 23 rules and 6 lifecycles. The agent manifest,
  the version agents and local builds read, holds neither.
- **The flow is not connected.** Needs, Promise, Work and Support are documented, and so is what each
  role does. Neither is linked to the rules.
- **Some rules were incomplete.** Until step 3, the ontology did not say that garden owners can approve
  work, or that work can no longer be approved or sent back once its action has ended. The contracts
  enforce both.
- **Agents often skip it.** In the last 30 days on one machine, 8 Claude sessions changed domain code.
  Two opened the ontology before their first edit. The sample is small and leaves out Codex.
- **It is too large for a small model.** The manifest is about 88 KB with whitespace removed. Eight core
  concepts, with only their definitions and relationships, fit in about 4 KB.
- **Upkeep is thin.** Until step 1, 20 of 34 dated evidence checks were from August 2026, and five of them
  were out of date. The 29 entities and personas have no owner, and until step 2 no rule could name a test.
- **Engineering has no view.** The five team views leave it out.

## What the test changed

In a small test (four rules, one model, and tasks that all said "v3"), agents did not break v3 rules because
the rules were missing. They broke them because nothing said which plan was v3. With one line in
`AGENTS.md`, the same design tasks went from two right of eight to all eight. The plan is now smaller. The
[results](eval.md#results) have the numbers and their limits.

## Desired outcome

- A coding agent asked to work on v3 finds the right plan and its rules without being told where to look.
- Every rule for built behavior is correct, and a test proves it.
- The in-app and local models planned for Green Goods v3 can use a small, checked slice when v3's AI work
  starts. v3 decides what AI does with it.
- Each of the six functions can start from one concept and follow it to rules, tests, findings,
  feedback, stories and funding.

## Scope

**In:** the ontology package and its gate, fresh evidence, a spec for the slices v3 will need, the private
graph's link kinds, and a test that can run again.

**Parked:** an automatic brief for coding agents.

**Out:** a graph database, a reasoner, automatic drafting of the ontology, new contract behavior, any
new screen, and what AI does in the App and Hub, which the
[local-first hub](../green-goods-local/spec.md) owns.

## Success signal

- Agents asked to plan v3 work follow its rules, and still do when the test runs again.
- No live rule in the ontology disagrees with the contracts.
- Each of the six functions gets an answer to its question, with records behind it.

## Read next

The [spec](spec.md) holds the decisions and the design. The [plan](plan.todo.md) holds the steps. The
[evaluation](eval.md) holds the 20 questions, the results and when to test again.
