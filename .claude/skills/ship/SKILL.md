---
name: ship
description: Check readiness, verify a local commit, push changes or prepare a pull request. Use for explicit commit, publication, readiness, dry-run or release requests. Stop at the requested stage.
user-invocable: false
argument-hint: "[--dry-run] [--no-commit] [--pr] [--full-local]"
---

# Ship

## Adapter

Read `.agents/adapter.md` at the repository root: section `## ship`, plus `## checks` for commands. If the file, a section, or a field is missing, say so in one line and use the defaults written as "(default: ...)". Adapter fields are the bold names that follow `## checks` or carry a "(default: ...)". Without `## checks`, take commands from the repository's package scripts, Makefile, or CI config, name the ones you used, and treat auth, payment, and deploy code as critical.

## Requested stage

Finish only the stage the user authorized. Use existing authorization without asking again. If "ship" is ambiguous, run checks and clarify the destination before writing.

"QA mode", "quick fix", "get this to staging" and ordinary coding or validation requests never authorize publication. Use targeted checks unless the user or the risk tier requires more proof.

| Request | Flow |
|---|---|
| `--dry-run` | Describe the checks and stop before running them. |
| Readiness question, `--full-local` alone or `--no-commit` | Checks only. Leave working files, Git and external records unchanged. Inspect existing CI when relevant. |
| Commit | Prove the change, verify the local commit and stop. |
| Push | Run the push gate, push the approved commits, verify the remote head and stop. |
| Open or update a PR, or explicit `--pr` | Publish the requested changes as needed, then open or update only the requested PR and check its head and CI. |

Use existing commits when possible. Only include a new commit when the requested stage covers those changes. Check-only flags take precedence over publication flags. `--full-local`, critical paths and release checks change the proof required, never the authorized stage. Merges, auto-merge, releases, deployments, remote schema changes, tracker writes and messages each need their own authorization.

## 1. Resolve branch and base

Confirm the branch, worktree, staging area, and remote before validation:

```bash
git rev-parse --abbrev-ref HEAD
git status --short
git remote -v
```

Run **Branch check** too (default: none). Use the live PR base when one exists, otherwise `## checks` **Base** (default: the remote default branch). Fetch the resolved base before publication. For checks only, use read-only queries or available refs and report stale or unavailable evidence. Inspect the actual diff and commits.

Stop before writing on a detached HEAD, a branch in **Protected branches** (default: the default branch), an invalid branch name, credential-like files, a staged file over 5 MB without confirmation, unrelated staged work or overlapping changes. Skip stages with nothing to write.

Before a requested PR, check **PR issue line** (default: no requirement). Look up the issue directly. Never infer it from the branch or file one without authorization. Report any missing required issue before opening the PR.

## 2. Prove the changed behavior

Use `## checks` **Selector** when available, otherwise **Tiers**. Run the smallest direct acceptance check for the changed behavior. Add the owner package's typecheck or build when an interface, route, generated artifact or runtime composition moved. When the selector needs focused proof, provide a focused test, narrow the change or choose an explicit acceptance check.

For a release use `release`, for `--full-local` use `full`, and for readiness use `readiness`. Keep mandatory overrides from **Criticality**. Check-only requests always use non-mutating equivalents, including when combined with `--full-local`. If a required check would write, report the gap. For these requests, stop after validation and any applicable read-only CI checks.

## 3. Commit only when authorized

Stage only the approved paths, by name, and read the complete cached diff. Commit hooks (**Hooks**; default: whatever the repository installs) are not a readiness gate. Write the subject in **Commit format** (default: the style of recent commits), then verify the resulting commit tree and the working tree before continuing. Never commit secrets, environment files, or unrelated work.

For a commit-only request, stop here. If the requested PR finishes a plan, follow the repository's **Closeout** in `## plan` within the authorized scope.

## 4. Run the push gate before publication

Run the `push` tier against the committed tree (`## checks` **Tiers**) under **Push gate** rules (default: none). The push gate is a thin pre-check; its plan names what it leaves to PR CI, and CI runs those (step 6). A budget overrun or missing focused proof blocks publication. Reuse a passing receipt only when the commit, working-tree state, command, policy, toolchain, validated paths, and environment all match exactly.

## 5. Push and open or update the PR

Push normally to the verified branch and remote. Never force-push or publish directly to a protected branch. Verify the remote head matches the intended SHA. Stop here for a push-only request. Create or edit a PR only when asked, following **PR** (default: the repository PR template, opened as a draft), with validation evidence and any required issue line.

After publication, fetch the live PR metadata again and record its current head SHA. A local commit or a successful push message alone is not proof that the PR contains the change.

## 6. Require current-head CI for PR readiness

Wait for every required workflow selected for the changed paths to finish at the PR's current head SHA (`## checks` **CI**). A failure blocks readiness. Pending, missing, or unavailable CI yields a `BLOCKED` report; never run a broad local fallback and call the PR approved. Critical surfaces need both the mandatory override and current-head CI; ordinary work needs the targeted local checks and current-head CI.

## 7. Merge, then close out

Only merge when authorized, using **Merge** (default: follow `.agents/merge-policy.json` or ask which method). Respect the reviewed head, required checks and risk tier. Never enable auto-merge for a critical path. After a merge, consult **After merge** (default: none). A reported merge grants no write access. Carry out only separately authorized follow-up actions.

## Output

Report the requested stage and its result. Include applicable proof, branch, base, SHA, push gate timing, remote head, PR URL, CI and **Report line** (default: none). A verified local commit or push completes that request. An unrequested stage never blocks it.
- Use `READY` for PR readiness only after fresh local proof and required CI pass on the current head.
- Use `BLOCKED` when a prerequisite for the requested result is pending, stale or unavailable.
- Use `FAILED` when a required check fails.

## Anti-patterns

- Running consumer suites locally for an ordinary change when CI owns that fanout (`## checks` **CI**).
- Treating a PR, commit, or push alone as a reason for the `full` tier.
- Approving a PR from local evidence while required CI is pending or stale.
- Bypassing focused-proof requirements, push deadlines, critical overrides, hooks, or receipt freshness.
- Assuming a base branch instead of resolving the live PR base or `## checks` **Base**.

## Unattended runs

Unattended maintenance PRs stay within **Unattended** (default: draft PRs only, with no changes to deploy scripts, environment files, dependencies, or agent guidance unless the task asks). These limits never authorize publication or merging.
