# Plan templates

Part of the [plan skill](SKILL.md). Use these examples only where they fit the repository's **Templates**, **Plan files** and **Lifecycle**. Adapt the fields to the existing record. Leave out sections that do not apply. These examples never require a new file.

## Plan

```markdown
# <Feature Name> Plan

**Feature Slug**: `feature-slug`
**Status**: ACTIVE | BLOCKED | IMPLEMENTED | SUPERSEDED
**Supersedes**: <old plan, if any>
**Created**: YYYY-MM-DD
**Last Updated**: YYYY-MM-DD
<header fields from Templates>

## Decision Log

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | <choice made> | <why this over the alternatives> |

## Requirements Coverage

| Requirement | Planned Step | Status |
|-------------|--------------|--------|
| User can X  | Step 3       | pending |

## Repository guidance compliance
- [ ] <each item from Templates>
- [ ] Quality bar applied; no speculative abstractions or mixed abstraction levels

## Impact Analysis
### Files to Modify
- `path/to/file` - what changes
### Files to Create
- `path/to/new-file`

## Test Strategy
- **Unit**: what gets tested, expected coverage change
- **Integration**: cross-package or workflow tests
- **End-to-end**: user-facing flows to verify

## Implementation Steps
### Step 1: <action>
**Files**: `path/to/file`
**Details**: the specific change

## Validation
- [ ] Types pass
- [ ] Tests pass
- [ ] Build succeeds

### Fresh Evidence Receipt
- **Tested implementation commit SHA**: `<full SHA>`
- **Run at (UTC)**: `YYYY-MM-DDTHH:MM:SSZ`
- **Command**: `<exact command>`
- **Result**: `<counts or a short output summary>`
- **Validated paths**: `<implementation, dependency, configuration, and validation paths>`
- **Worktree identity**: `git status --porcelain=v1 --untracked-files=all -- <validated paths>` → `<empty>`
- **Evidence-only diff (if applicable)**: `git diff --exit-code <tested>..HEAD -- <validated paths>` → `<result>`
- **Evidence-only worktree status (if applicable)**: `git status --porcelain=v1 --untracked-files=all -- <validated paths>` → `<empty>`
```

A filled decision log reads like this:

```markdown
| # | Decision | Rationale |
|---|----------|-----------|
| 1 | Call the storage service directly | Standard interface; a proxy layer adds latency and no capability |
| 2 | Manual retry only in phase 1 | Simpler to build and debug |
```

## Batch report

Use the repository's **Batching** and **Templates** rules for any required handoff. Keep validation receipts beside their proof.

```markdown
## Batch [N] Complete

### Tasks Completed
1. Step 1: <description>
   - Files: `path/to/file`

### Next steps
- <next work, evidence needed or decision blocking progress>
```

## Closeout section

Use this section only for repositories whose **Closeout** calls for a written record. Include a merge date only after verifying the merge.

```markdown
**Status**: `<repository status and result>`

## Closeout (YYYY-MM-DD)

Closed as `<resolution>`. <Evidence for this resolution, including any incomplete checks.>

Still open:
- <item> → <tracker issue | another plan | dropped because ...>
```
