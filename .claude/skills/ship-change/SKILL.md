---
name: ship-change
description: Check readiness, verify a local commit, push changes, or open a pull request and carry it to merged on the integration branch. Use for explicit commit, publication, readiness, dry-run, merge or release requests, and to address failing checks or review comments on an open pull request. Stop at the requested stage.
user-invocable: false
argument-hint: "[--dry-run] [--no-commit] [--pr] [--full-local]"
---

# Ship

## Adapter

Read `.agents/adapter.md` at the repository root: section `## ship`, plus `## checks` for commands. If the file, a section, or a field is missing, say so in one line and use the defaults written as "(default: ...)". Adapter fields are the bold names that follow `## checks` or carry a "(default: ...)". Without `## checks`, take commands from the repository's package scripts, Makefile, or CI config, name the ones you used, and treat auth, payment, and deploy code as critical.

Read the merge policy too, as it stands on the base branch (`git show origin/<base>:.agents/merge-policy.json`), never from your checkout: a pull request cannot grant itself authority by editing it. It names the integration branch (`integrationBranch`; default: the repository's default branch) and what each tier may do. Release branches always wait for the person: `main`, `master`, `release/*` and `production`, plus any the policy adds in `release.approvalAt`. A release branch is never the integration branch, so a repository whose default branch is `main` has no integration branch: there, open the pull request, carry it to ready and stop.

## Requested stage

Finish only the stage the user authorized. Use existing authorization without asking again. If "ship" is ambiguous, run checks and clarify the destination before writing.

"QA mode", "quick fix", "get this to staging" and ordinary coding or validation requests never authorize publication. Use targeted checks unless the user or the risk tier requires more proof.

| Request | Flow |
|---|---|
| `--dry-run` | Describe the checks and stop before running them. |
| Readiness question, `--full-local` alone or `--no-commit` | Checks only. Leave working files, Git and external records unchanged. Inspect existing CI when relevant. |
| Commit | Prove the change, verify the local commit and stop. |
| Push | Run the push gate, push the approved commits, verify the remote head and stop. |
| Open or update a PR, or explicit `--pr` | Publish the requested changes as needed, then open or update only the requested PR. Into the integration branch, carry it through to merged (steps 6 to 8). Into a release branch, check its head and CI and stop at ready. |
| Address the review comments on a PR | Confirm the PR is open and your checkout is at its head, then fix, push and answer the threads (step 7). When you or the person who asked you opened it into the integration branch, carry on to merged (steps 6 and 8). Into a release branch, carry it to green (step 6) and stop at ready. On a PR someone else opened, or one an unattended run or a bot opened, stop once the threads are answered. The author does not settle it, because agents open PRs through the person's account: look for the run in the PR body, labels and branch name, and ask when you cannot tell. Asked for the fixes only, stop after the push and leave the threads to the person. |

Use existing commits when possible. Only include a new commit when the requested stage covers those changes. Check-only flags take precedence over publication flags. `--full-local`, critical paths and release checks change the proof required, never the authorized stage.

A pull request into the integration branch is authorized through to its merge: that is the repository's standing policy, so do not ask again and do not stop at "CI pending". Two kinds are the exception, whatever their tier. A pull request that changes `.agents/merge-policy.json` or `.agents/policy.json` changes what agents may do, so it stops at ready and waits for the person. So does one an unattended run or a bot opened, until the person says to merge that pull request or **Unattended** allows it. Everything past the merge stays separate. A merge into a release branch, a release or tag, a deployment, a remote schema change, a tracker write beyond **After merge** and a message each need their own authorization.

## 1. Resolve branch and base

Confirm the branch, worktree, staging area, and remote before validation:

```bash
git rev-parse --abbrev-ref HEAD
git status --short
git remote -v
```

Run **Branch check** too (default: none). Use the live PR base when one exists, otherwise `## checks` **Base** (default: the integration branch). Fetch the resolved base before publication. For checks only, use read-only queries or available refs and report stale or unavailable evidence. Inspect the actual diff and commits.

Stop before writing on a detached HEAD, a branch in **Protected branches** (default: the integration and release branches), an invalid branch name, credential-like files, a staged file over 5 MB without confirmation, unrelated staged work or overlapping changes. Skip stages with nothing to write.

Settle whose code this is before you run any of it. Steps 2 and 4 run the checkout's own scripts, tests and hooks. When the head is not your own work, such as a pull request from a fork or a branch someone else pushed, read its changes to dependency manifests, lockfiles, hooks, workflows, agent instructions and validation scripts first, and run its code only in an environment that holds no credentials and has no network it could misuse. If you have no such environment, stop and report the validation as blocked.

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

Push normally to the verified branch and remote. Never force-push or publish directly to a protected branch. Verify the remote head matches the intended SHA. Run `gh pr create` and `gh pr merge` inside the repository and without `--repo`: with it the guard cannot read that repository's default branch or policy, so it blocks opening a PR into a default `main` and misses release branches the policy adds. Stop here for a push-only request. Create or edit a PR only when asked, following **PR** (default: the repository PR template, opened ready for review into the default or integration branch so the reviewers run, and as a draft anywhere else), with validation evidence and any required issue line.

After publication, fetch the live PR metadata again and record its current head SHA. A local commit or a successful push message alone is not proof that the PR contains the change.

## 6. Carry the PR to green

Wait for every required workflow selected for the changed paths at the PR's current head SHA (`## checks` **CI**), except the checks in **Review-gated checks** (default: none). Such a check stays pending until review proof names the current head, so waiting on it here would never end: supply its proof in step 7 and wait for it in step 8.

1. Wait in the shell, not in the conversation: `gh pr checks <number> --watch --fail-fast` under a time limit you state. No checks reported is unknown, never green.
2. On a failure, read the failing job's log (`gh run view <run> --log-failed`) before changing anything. Rerun without a change only for an infrastructure failure you can name, such as a deploy rate limit or a runner error, and at most once. Otherwise fix the cause with focused proof (step 2), run the push gate (step 4) and push.
3. Update the branch only when GitHub reports a conflict or the base requires it. New commits on the base that touch none of your files are no reason to merge it in again.
4. After three rounds of fixes that still leave a required check red, stop with `BLOCKED` and the evidence.

Do not turn on auto-merge yet. GitHub merges as soon as its own requirements are met, checks finish in a minute or two, and a review takes several: the merge would land before the review exists.

A local full suite never stands in for pending CI. Critical surfaces need both the mandatory override and current-head CI.

## 7. Answer every review thread

A pull request is not ready while a review thread is unanswered. Wait for the reviews before you read them: green checks do not mean the review is in. For each reviewer in **Reviewers** that looks at every pull request, wait for its review of the head it was asked to look at (the one the pull request opened with, or the one you last asked it about), under a time limit you state. If it has not arrived, say so and stop at `BLOCKED`; never merge past a review that is still coming. Then treat each comment as evidence of a possible failure class, not a line to edit.

1. Read the live state: submitted reviews, inline threads (resolved, outdated, every reply) and top-level comments, every page of them, from the reviewers named in **Reviewers** (default: people with write access and the review bots the repository has installed). Read them against the PR's current head, not your checkout.
2. Check each claim against the code, and reproduce a reported defect where you can, before you act on it. Then classify each item: actionable, stale (the concern is absent at the head), unsupported (the claim does not hold), duplicate, informational, or ambiguous. Keep every item in the report so the outcome stays traceable.
3. Fix actionable items by root cause, following the `review` skill's Finding closure: sweep the changed scope for siblings, add the failing test first, rerun the proof at the new head.
4. Keep the fix inside the PR's intent. An ambiguous or conflicting request, or one that would widen the change, goes to the person.
5. Before pushing, fetch the feedback again: a new or edited comment changes the scope.
6. Reply to each thread with the cause, the commit and the proof. Resolve a thread only when its own manifestation is fixed and proven at the live head, or proven stale there. A thread you answered with an explanation resolves when the reviewer accepts it or the person says so. Never resolve a thread to hide a deferred finding.

The review of an earlier head stands for what it covered. Ask for a second look, the way **Reviewers** names, only when a fix changed behavior beyond the finding, and at most twice.

When the threads are settled, record the proof each of the **Review-gated checks** waits for, on the final head and in the way the adapter names. Do it last: a fix pushed afterwards moves the head and the proof with it.

## 8. Merge, then close out

Into the integration branch, merge only when all three hold at the current head: the required checks are green, **Review-gated checks** included now that step 7 has supplied their proof, the expected reviews are in, and every thread is resolved. Then turn on auto-merge when the change's tier allows it (`gh pr merge <number> --auto` with the **Merge** method; default: the one the merge policy names), or merge directly where GitHub has no auto-merge, as on a private repository on a free plan. Then confirm it: the PR reads `MERGED` and its merge commit is on the base (`gh pr view <number> --json state,mergeCommit`, then fetch and check the base contains that commit). A reported merge is not proof.

Into a release branch, which includes `main` where it is the default branch, report `READY`, `BLOCKED` or `FAILED` once steps 6 and 7 hold, and stop. Merge only when the person asks for that release; the guards hold `gh pr merge` there until they do. For `main` or production, name it in your question and in the answer you suggest, such as "Merge into main": a short yes does not count, and the request holds for one turn. Ask for it as a message the person sends, because a choice made inside a question tool may not count. For any other release branch, tell the person what the guard's own message says they can type.

After a confirmed merge, consult **After merge** (default: none) and remove the worktree you created, as the shared guidance says. A merge grants no further write access: carry out only the follow-up **After merge** names or the person authorized.

## Output

Report the requested stage and its result. Include applicable proof, branch, base, SHA, push gate timing, remote head, PR URL, CI, the review threads you answered and **Report line** (default: none). A verified local commit or push completes that request. An unrequested stage never blocks it.
- Use `MERGED` only after the merge commit is confirmed on the base.
- Use `READY` for PR readiness only after fresh local proof and required CI pass on the current head.
- Use `BLOCKED` when a prerequisite for the requested result is pending, stale or unavailable.
- Use `FAILED` when a required check fails.

## Anti-patterns

- Turning on auto-merge before the reviews are in and the threads are resolved.
- Ending the turn at "CI pending" for an integration-branch PR while step 6 can still run.
- Reading the merge policy from the checkout of the pull request it is about to authorize.
- Running consumer suites locally for an ordinary change when CI owns that fanout (`## checks` **CI**).
- Treating a PR, commit, or push alone as a reason for the `full` tier.
- Approving a PR from local evidence while required CI is pending or stale.
- Bypassing focused-proof requirements, push deadlines, critical overrides, hooks, or receipt freshness.
- Assuming a base branch instead of resolving the live PR base or `## checks` **Base**.

## Unattended runs

Unattended maintenance PRs stay within **Unattended** (default: draft PRs only, with no changes to deploy scripts, environment files, dependencies, or agent guidance unless the task asks). The standing merge policy above is for work a person asked for: an unattended run opens its PR and stops unless **Unattended** says it may merge.
