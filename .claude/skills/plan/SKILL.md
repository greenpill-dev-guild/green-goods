---
name: plan
description: Create, check, execute, and close implementation plans, and coordinate agent teams when asked. Use when the user asks to plan or break down work, explore a fuzzy idea, check progress on a plan, close or archive one, sequence a breaking change, improve architecture (deepen modules, find seams, reduce coupling, improve testability), or run work as parallel agent lanes.
user-invocable: false
argument-hint: "[feature-name]"
---

# Plan

## Adapter

Read the repository guide and the `## plan` and `## checks` sections in `.agents/adapter.md`. **Context** names any additional guides. Honor explicit `none` values. For missing fields use the repository's documented practice. Without `## checks`, use package scripts, the Makefile or CI, name the commands used and treat auth, payment and deploy code as critical.

A planning question or progress check stays read-only. Return the plan in the session unless the user authorized writing it and the repository specifies a destination. Check the scope before editing files, creating branches, committing, archiving, deleting, updating PRs or writing to a tracker. A workflow step alone grants no permission. Report any required action outside scope and continue independent work.

## Modes

The planning lifecycle: shape fuzzy ideas, write plans, check progress, execute in batches, close plans, and coordinate agent teams. Weigh placement, boundary, and deletion questions inside the planning work instead of sending the user elsewhere.

| Mode | Signals | Go to |
|---|---|---|
| default | "plan this", "break down X", "write a plan for...", "how should we approach Y", a new feature with clear requirements, work too big for one session | Create a plan |
| brainstorm | no clear "done when"; "maybe we should...", "what if we...", "I'm thinking about..."; vision or exploration | [brainstorm.md](brainstorm.md) |
| architecture | "improve the architecture", "deepen modules", "find better seams", "reduce coupling", testability, locality, agent coding velocity, hotspots, what architecture work to do next | Architecture mode |
| audit | "check progress on X", "what's in flight?", "which plans are still relevant?" | Check progress |
| close | "close", "archive", or "clean up" a plan | Close a plan |
| migration | a breaking change, schema migration, or deployment-affecting work | Identify the owning plan and affected systems, then use **Dependency order** (default: dependencies before dependents) |
| teams | "orchestrate", "coordinate a team", "team of agents", "spawn teammates", "parallel lanes", "fire off agents", "multi-agent", "run this in parallel"; lanes split between interactive teammates and a dispatched agent CLI; work across 3+ packages; competing hypotheses; a new module with independently buildable pieces | [teams.md](teams.md) |

## Create a plan

### Understand
1. Extract every requirement from the issue or task, and map each one to planned steps.
2. Resolve factual prerequisites: read obvious local sources directly, and send bounded questions that need reconciled evidence to the `research` skill before asking the user.
3. Read **Quality bar** (default: the repository agent guide) and the rules in **Context**.

### Structure
Follow **Plan location** and **Plan files** together.

- For session-only planning, keep the plan in the conversation. Use a PR body only when the user authorized that update.
- Keep ignored working notes local and out of Git. When the repository uses a single task list, update the relevant entry in place.
- For a plan hub, use its existing files, stages and validation commands. Create only the files the repository requires within scope.

Cover the goal, decisions, affected behavior, steps and verification. Use the repository's **Templates** when provided. [templates.md](templates.md) offers optional examples.

Verify changed behavior with fresh evidence and distinguish a working-copy result from a tested commit. Where **Lanes and proof** requires implementation lanes, use its proof format and storage rules.
- For test-first lanes, record RED and GREEN proof before marking the lane complete. If test-first work does not apply or cannot be demonstrated, explain why and give the fallback evidence. Update handoffs and machine state only where required and authorized.
- Write validation status last. Every green, passed, completed, or merge-ready claim carries a **receipt** from a fresh run: tested commit SHA, UTC time, exact command, summarized output. Record a commit-attributed receipt only when `git status --porcelain=v1 --untracked-files=all -- <validated paths>` is empty; staged, unstaged, or untracked validated code is not represented by the SHA. Never copy an older lane's evidence forward as current proof.
- An evidence-only follow-up may keep its tested parent's proof only with a recorded, path-scoped `git diff --exit-code <tested>..HEAD -- <validated paths>` showing implementation, dependencies, configuration, and validation entrypoints unchanged, plus that empty status. Any change on those paths needs a fresh run.
- Treat missing or stale receipts as pending evidence, regardless of a lane's status.

### Decompose
- Give each step a clear before and after state and a way to verify it.
- Follow **Dependency order** and **Always-separate** boundaries. Split independent changes where each can be tested. Keep work together when a split would leave an untestable step.

## Architecture mode

1. **Scope the scan**: the subsystem the user named, else a bounded recent history where repeatedly changed paths, recurring test or mocking friction, and cross-file navigation cost mark the hotspots. State the search boundary.
2. **Read the decisions**: nearby package guides, **Architecture guide** (default: none), the owning plan, and existing decision records.
3. **Rank three to six candidate cards**, each with: concrete friction, current interface, deletion-test result, dependency category, before and after shape, locality or leverage effect, test migration, risk, confidence, and the overarchitecture you rejected.
4. **Stop for human selection.** Keep deferred options in the proposal, outside any registry.
5. **Design the selected interface.** Design it twice only for a protected, cross-package, or caller-facing interface with two materially different viable shapes; no report or subagent fan-out is required.
6. **Route the accepted work** according to the plan's storage rules. Include the chosen interface, migration, proof and risk. Follow **Seam registry** (default: none) only for authorized updates.

Architecture mode is discovery and design, not a license for blanket layering: prefer the smallest change that creates real locality or leverage, and reject candidates that fail the deletion test.

## Check progress

1. Read the plan in the session or at **Plan location**.
2. Gather `git status` and `git diff --stat`.
3. Report completed, partial and missing requirements with evidence in the response. Leave status records unchanged.
4. Use non-mutating checks from `## checks` **Tiers**. Report any required proof that is unavailable.

## Execute

Execution requires implementation authority. Before code changes or authorized delegation, apply **Start gate** (default: none). If a required step exceeds the user's authorization, report the missing permission and hold dependent work. Pass the same limits to any approved teammate.

Follow **Batching** when specified. Otherwise group work by dependency, risk and what can be verified together. Continue through authorized work unless a required checkpoint, unresolved decision or failure blocks it. Report the evidence and any remaining work.

## Tracker mirror

Use **Tracker mirror** only where the repository defines one and the user authorized the relevant writes. Otherwise leave the tracker unchanged. Check existing records first. Respect the repository's source of truth, privacy rules, sync order and review requirements. If a required tracker update lacks authorization, describe the proposed update and hold any closeout that depends on it.

## Close a plan

Compare the requirements with current evidence. Summarize the outcome, outstanding work and any missing proof. If **Closeout** is missing, set to `none` or outside the authorized scope, give that summary in the session and stop.

Follow **Closeout** in its stated order, including prerequisites and verification. A session summary, a task-list update, moving a hub to an archive and recording a deletion in Git history are different procedures. Use only the applicable one. Preserve ignored notes, immutable reports and referenced evidence. Check references before any authorized move or deletion. Verify the resulting state before claiming closure. A merged PR alone does not authorize closing, archiving or committing a plan.

### Lifecycle rules
Use **Lifecycle** for status changes, supersession, review cadence and immutable records. Keep point-in-time audit findings in the response. Record deviations only where the repository keeps them and the task authorizes the edit.

### Scope discipline
Keep the plan proportionate to the work. Explain consequential choices and separate independent decisions when the repository's format calls for it.

## When not to plan

Skip planning for a single-file bug with a clear root cause (describe, fix, test), a typo or copy change, a config change (edit, then verify the build), a test for existing behavior, or a format or lint fix (`## checks` **Tiers**). A plan is needed when work touches 3+ packages, changes a data model or deployed interface, adds a user-facing feature, breaks compatibility, or matches **Plan triggers** (default: none).

Before executing an older plan, recheck its assumptions against current code. Name the behavior and proof for each step.

Related: `research` before planning, `debug` before planning a fix, `review` after execution.
