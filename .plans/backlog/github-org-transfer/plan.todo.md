# GitHub Organization Transfer Plan

**Feature Slug**: `github-org-transfer`
**Stage**: `backlog`
**Status**: `BACKLOG: scoped for 2.2.0 as PRD-1748; the cutover window is not chosen yet`
**Created**: `2026-11-15`
**Last Updated**: `2027-01-02`

## Decision Log

| # | Decision | Rationale |
|---|---|---|
| 1 | Move with GitHub's repository transfer, never by re-creating the repository or mirror-pushing | A transfer keeps pull requests, stars, secrets, webhooks and the repository ID, and it is what makes GitHub redirect the old location |
| 2 | Target `green-goods/platform`, renamed in the transfer step (decided 2026-11-14) | One redirect hop; matches the local checkout layout |
| 3 | Not scheduled; this hub records the plan for later (decided 2026-11-14) | The research is for understanding now; execution waits for a chosen window |
| 4 | Prepare the new organization (teams, apps, settings) before the transfer | Access and integrations are bound to the owning organization; preparing first avoids silent outages |
| 5 | Leave history and immutable records unchanged | `.plans` history, release notes, submitted documents, contract comments and commit-pinned permalinks resolve through redirects; the issuer-terms permalink is part of data that approvals are checked against |
| 6 | Never create a repository or fork at the old path, and never use the self-serve "Leave fork network" | Either would break redirects or delete pull request history |
| 7 | Settle the indexer with Envio before the move and never delete the existing indexer | Envio identifies organizations by GitHub name, has no self-serve repository change, and deleting an indexer deletes its deployments |
| 8 | Keep the "forked from `camp-green`" label; no request to GitHub Support (decided 2026-11-14) | The label is cosmetic; nothing functional depends on it |
| 9 | Ask Envio to move the existing indexer into `green-goods`, and recreate it only if they cannot; indexer deploys continue from today's setup until the move (decided 2026-11-14) | A move keeps the indexer's history and settings; recreating is the fallback |
| 10 | The new organization requires sign-off on web commits and lets only owners create public repositories (decided 2026-11-14) | Matches the guild's current rules |
| 11 | Move the supply-chain guardrail script into a new `green-goods/.github` repository and pin the workflow to a commit there (decided 2026-11-14) | Same pattern as today, without Green Goods CI depending on the guild |
| 12 | Recreate three teams (maintain, triage, write) and retire the read-only team; CODEOWNERS names the new maintain team (decided 2026-11-14) | Fewer teams to maintain; the read-only team grants little on a public repository |
| 13 | Ruleset bypass stays with organization owners, accepting that the new organization has one more owner than the guild (decided 2026-11-14) | Ownership in the new organization was set up deliberately |
| 14 | Update old Linear workspace links in living files only; `.plans` history and dated reports stay as written (decided 2026-11-14) | Removes the dependency on Linear's redirect where people read today, without rewriting history |
| 15 | Schedule the move for a quiet weekend after the 2.1.0 release ships (decided 2026-11-14) | Keeps the move out of a release cycle |

## Research / Plan Gate

- [x] Record research evidence in `spec.md` (observed 2026-11-14)
- [x] Identify the existing pattern to mirror: the guild's `cookie-jar` repository already moved to
      `green-goods`, and its old API URL redirects
- [x] List human judgment points before execution (`spec.md`)
- [x] Define what is out of scope (`brief.md`)
- [x] Choose the lightest honest validation (`eval.md`)
- [x] Record the maintainer's decisions (decisions 8 to 15, 2026-11-14)
- [x] Recheck the public facts and count the references (`spec.md`, 2027-01-02)
- [ ] Re-derive the integration and access inventory on the day of execution; this hub does not
      store one

## Owner Decisions Still Open

No one has authorized the move. These need an answer before a window is booked.

| # | Decision | Recommendation |
|---|---|---|
| O1 | Agents Doctor calls the guild's reusable workflow. Keep that pin, or copy the workflow to `green-goods/.github`? Decision 11 covers only the guardrail script | Keep it for the move and allow it in the Actions policy. Copying it means editing the workflow itself, which checks out the guild repository by name |
| O2 | How are merges frozen, now that agents merge into `develop` on their own? | Turn off auto-merge on open pull requests, pause unattended jobs, and tell running sessions before the window |
| O3 | Design and docs deploy only from `main`. Prove them by starting a `main` deployment from Vercel, or wait for the next release promotion? | Start one from Vercel in the window; waiting leaves a broken link unseen until release day |
| O4 | What does Envio answer? | Needed before the move (decision 7) |
| O5 | Which weekend? Decision 15's condition is met: 2.1.0 shipped on 2026-12-09 and 2.1.3 on 2026-12-14 | One clear of the 2.2.0 promotion |
| O6 | Builder docs link to the guild's Code of Conduct and Security Policy, and call the jars "Greenpill Dev Guild's Cookie Jar fork". Keep them? | Link this repository's own two files and the moved `cookie-jar`; keep the fork credit |
| O7 | Was `cookie-jar` meant to lose CodeRabbit and Vercel? | If not, reconnect it first. It is a rehearsal with little at stake |

## Sequence

### Phase A: Prepare (nothing changes for users)

1. **Settle the indexer with Envio.** Ask Envio to move the existing indexer into the
   `green-goods` organization, and recreate it only if they cannot (decision 9). Indexer deploys
   continue from today's setup until the move. Verify: Envio's answer and the chosen path are
   recorded in this hub.
2. **Prepare the organization.** Keep 2FA required, require sign-off on web commits, and let only
   owners create public repositories (decision 10). Match the Actions policy: SHA pinning and a
   read-only default token. GitHub applies the target organization's base repository permission
   and member privileges to a transferred repository, so match those to the guild's as well (both
   organizations read `read` on 2026-11-14). Create the three teams (maintain, triage, write;
   decision 12) and invite anyone missing; every invitation must be accepted before the move.
   Verify effective access, not only team attachment: list each person's role on the repository
   (`gh api 'repos/greenpill-dev-guild/green-goods/collaborators?affiliation=all' --jq '.[] | [.login, .role_name]'`)
   and check that everyone with write, triage or maintain access belongs to the matching new team.
   Keep that list outside this public repository.
3. **Create `green-goods/.github`** with the organization profile README, the SUPPORT and FUNDING
   files, and the supply-chain guardrail script (decision 11). Verify: the script runs against a
   checkout of this repository, and the commit to pin is recorded.
4. **Install integrations on `green-goods`.** Install every app from the re-derived list, with
   access to all repositories where the vendor allows it. If O7 agrees, reconnect `cookie-jar` first
   and confirm CodeRabbit and Vercel report on its next pull request. Before anything is
   reconnected, record what a reconnect could drop: Vercel deploy hooks, Sentry code mappings, and where the Linear
   commit webhook lives. Export the CodeRabbit learnings and organization settings. Verify:
   `gh api orgs/green-goods/installations` lists each app.
5. **Draft the reference sweep pull request** (contents below), so it moves with the repository.
   Verify: CI passes on the draft.
6. **Snapshot settings for comparison and remove dead config.** Record the repository's ID and
   node ID (`gh api repos/greenpill-dev-guild/green-goods --jq '.id, .node_id'`), rulesets, secret
   names, environments, webhooks, Actions permissions, CodeQL default setup, team access, each
   person's effective role, and both organizations' base repository permission. Keep the access
   lists outside this public repository. Turn off the GitHub Pages configuration, whose site
   already returns 404.

### Phase B: Cutover (a quiet window of about an hour)

7. **Pick the window, recheck the target and freeze merges.** Choose a quiet weekend after the
   2.1.0 release ships (decision 15). Before freezing, confirm the transfer can still succeed:
   `gh api repos/green-goods/platform` must return 404, and no repository in `green-goods` may be a
   fork in this repository's network (no fork whose `source` is `greenpill-dev-guild/camp-green`).
   Weekend hours in Pacific time are clear of routines: the weekday routines finish on Friday
   evening and resume early on Monday. Confirm with the routine list on the day.
8. **Transfer** the repository to `green-goods`, entering `platform` as the new name.
9. **Restore access and remotes.** Grant the three new teams access, add the repository to any app
   installed for selected repositories, and run `git remote set-url` once in the primary checkout,
   which covers all of its worktrees. Repeat it in the primary checkout on every other machine,
   including those that run unattended jobs. Nothing sensitive or critical can merge until the teams
   have access, because `Merge Gate` checks who wrote each proof.
10. **Compare settings** against the Phase A snapshot (`eval.md`, AC-3).
11. **Reconnect integrations**: Vercel projects, the Fly app, the TinaCloud repository, the Linear
    organization, CodeRabbit (import the learnings, reapply settings), Codex review, Sentry,
    PostHog, Chromatic and the Lighthouse token.
12. **Exercise the new installations, then merge the sweep pull request.** Push a commit to the
    sweep branch after the transfer, such as the final link updates. CI Gate runs only on pull
    request events, and checks that passed before the transfer can still satisfy branch
    protection, so merge only on fresh results from that push: CI Gate, Merge Gate and both review
    bots. The push also voids earlier `merge-gate:` comments, which name a commit. Merging into
    `develop` deploys the production Agent, and is the first real test of Fly and of the App, Hub
    and QA sites (`eval.md`, AC-6 and AC-7). Then promote the website and docs production builds,
    which do not promote themselves.
13. **Update the routines.** With the spec edits merged, send each stored prompt and source update
    with the full job configuration (a partial update resets the routine's session settings), then
    re-read each routine.

### Phase C: Follow-through (first week)

14. **Switch the indexer** at the next Envio deployment and point the apps at the new endpoint once
    it has synced.
15. **Update living references outside the repository**: living Drive drafts, the guild's `.github`
    files that mention this repository, Linear team pages, external project profiles and agent
    memory notes. Watch the first scheduled routine runs.

## Day-of Recheck

Run these before step 8. Any surprise stops the move. Steps 2 and 6 cover access and settings.

- [ ] The owner has authorized this window, and O1 to O7 have answers.
- [ ] `gh api repos/green-goods/platform` returns 404, and an owner has checked the organization's
      private repositories for a fork in this network.
- [ ] `git grep -n greenpill-dev-guild -- .github` shows no cross-organization dependency that
      `spec.md` does not list.
- [ ] The reference counts match `spec.md`, or the sweep covers the difference.
- [ ] Every app on the guild's installation list is installed on `green-goods`.
- [ ] No release promotion, deploy or contract broadcast is in progress, and the freeze (O2) holds.
- [ ] Each person the recovery table needs is reachable: owners of both organizations, and whoever
      linked Vercel, Fly, Envio and TinaCloud.

An owner has to supply what this repository cannot show: app installations and their repository
access, team membership, organization policies, Vercel, Fly, Envio and TinaCloud project links,
Linear's GitHub connection, CodeRabbit learnings, Sentry and PostHog connections, routine sources,
and the Drive documents that link here.

## Reference Sweep Contents

Find candidates with `git grep -n greenpill-dev-guild -- ':!.plans'` and compare them with the groups
in `spec.md`. Routine specs left this repository on 2026-11-29, so step 13 updates them where they
live now.

Update:
- `.github/CODEOWNERS`: the new maintain team (decision 12).
- `.github/workflows/supply-chain-guardrails.yml`: check out the guardrail script from
  `green-goods/.github` at the pinned commit (decision 11).
- `.github/workflows/agents-doctor.yml` with `scripts/quality/workflow-performance-parity.test.mjs`,
  only if O1 moves the workflow. The two change together.
- `docs/docusaurus.config.ts`: the edit URL, the navbar link and the redirect targets.
- `scripts/docs/renderers.mjs` and `scripts/quality/ontology-render.mjs`, then regenerate the
  generated docs and the ontology page.
- `packages/app/src/components/Public/PublicFooter.tsx` and its test.
- `README.md` and `docs/docs/builders/getting-started.mdx`: the clone URL and `cd platform`.
- Builder docs pages that link to the repository.
- `.claude/skills/qa-triage/references/intake.md`: the compare URL.
- The old Linear workspace URL in living files: guidance such as
  `.claude/context/linear-routing-rules.md` and `.github/ISSUE_TEMPLATE/config.yml` (decision 14).
- Fallbacks and fixtures: `scripts/ops/prune-codeql-caches.mjs`,
  `packages/shared/.storybook/prepare-design-assets.mjs`, `scripts/quality/ci-gate.test.mjs` and
  `docs/scripts/docs-audit.test.mjs`.
- Commands and live reads: `tests/README.md` and `tests/production-qa/docs-builder.spec.ts`.
- Remove `packages/app/.npmrc`; nothing uses its registry scope.
- `.dev-surfaces/surfaces.json`: the root path.
- The indexer runbooks' Envio project link, after step 14.

Leave unchanged:
- `.plans` history, dated reports and `docs/releases` notes, including their old Linear workspace
  links (decision 14).
- The commit-pinned issuer-terms permalink in the commitment-pooling live config.
- Contract comment links, the issue link in `normalizers.test.ts`, and the pinned link in
  `scripts/README.md`.
- The design decision log.
- Commit-pinned and pull request links in the six published specs under
  `docs/docs/builders/reference/`.
- `scripts/agents/agent-benchmark.ts` and its test, which match recorded pilot runs.
- Copyright and license holder lines, which wait on the operating-entity decision.
- Links to repositories that stay with the guild.

## Requirements Coverage

| Requirement (`spec.md`) | Planned Step | Status |
|---|---|---|
| 1. Transfer with rename | 8 | ⏳ |
| 2. Old URLs keep resolving | 6, 8, `eval.md` AC-2 | ⏳ |
| 3. Integrations installed and verified | 4, 11 | ⏳ |
| 4. Access preserved | 3, 9 | ⏳ |
| 5. Living references updated | 5, 12, 15 | ⏳ |
| 6. Routines keep running | 13 | ⏳ |
| 7. No silent failures | 10 to 14, `eval.md` | ⏳ |

## TDD / Proof Order

Not applicable: the move changes no product behavior. The sweep pull request updates links,
generated docs and test fixtures, and is proven by the checks the selector chooses for those paths.
Integration health is proven by the acceptance checks in `eval.md`.

## Rollback

Before step 8, stopping costs nothing: the new teams, apps and `.github` repository can stay unused.

After step 8, treat the move as one-way and fix forward. Transferring back is possible in principle
but untested, and whether a retired name can be reused, even by this repository, is unresolved.

| If this fails | What keeps working | Recovery | Proof |
|---|---|---|---|
| Access or CODEOWNERS | Owners can still act | Re-grant the three teams from the private snapshot | AC-4 |
| Rulesets or settings | Nothing merges during the freeze | Restore them from the snapshot before lifting the freeze | AC-3, AC-5 |
| Vercel | The last deployment keeps serving | Grant the app access, then disconnect and reconnect the project; recreate any deploy hook the snapshot lists | AC-6 |
| Fly | The running Agent keeps serving | Have the person who linked the repository sign in and relink; `flyctl deploy` from `packages/agent/README.md` is the manual path | AC-7 |
| CodeRabbit or Codex | CI Gate, and Merge Gate with an agent's review | Reinstall and import the learnings | AC-8 |
| Linear | Issues can be moved by hand | Reconnect the organization | AC-9 |
| TinaCloud | The published docs | Change Repository, then Refresh Webhooks | AC-10 |
| Envio | The current deployment keeps serving | Hold indexer deploys; never delete the indexer | AC-15 |
| Routines | Public clones through the redirect | Update each source, then re-read it | AC-14 |

## Validation

- [ ] `node scripts/harness/plan-hub.mjs validate` for hub changes
- [ ] `bun run check --plan -- --intent push` to select checks for the sweep pull request
- [ ] The cutover gates in `eval.md` during the window, and its follow-up checks within the first
      week
