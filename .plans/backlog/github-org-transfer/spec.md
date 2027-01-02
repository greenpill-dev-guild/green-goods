# GitHub Organization Transfer Spec

## Summary

Move the repository from `greenpill-dev-guild/green-goods` to `green-goods/platform` with GitHub's
repository transfer, renaming it in the same step. Prepare the new organization first, so that
access, GitHub Apps and settings are in place when the repository arrives. Then reconnect each
integration, verify it, and update living references in one pull request. History and immutable
records keep their old links, which resolve through GitHub's redirects.

## Users

- Primary: maintainers and coding agents, who depend on CI, deploys, review bots, tracker links and
  routines working the day after the move.
- Secondary: contributors with forks and local clones, and readers who follow old links from
  documents, grant records, issues and external profiles.

## Functional Requirements

1. The repository moves by transfer, not by re-creation or a mirror push, and is renamed to
   `platform` in the same step.
2. Old web, git and API URLs for `greenpill-dev-guild/green-goods` keep resolving. Nothing is ever
   created at the old path.
3. Every integration bound to the owning organization is installed on `green-goods` before the
   transfer and verified after it.
4. Everyone with write, triage or maintain access keeps it, through teams in the new
   organization. The read-only team is retired.
5. Living references (docs, config, scripts, tests, routine specs, CODEOWNERS) point at the new
   location. History and immutable records are left as written.
6. Cloud routines keep running from the new repository URL.
7. No integration fails silently: each one has a named check in `eval.md`.

## Research Evidence

Observed on 2026-11-14 unless marked otherwise; the facts marked 2027-01-02 come from a read-only
recheck against `develop` at `bb06b7517f`. Labels: Established (stated by a primary source or
observed directly), Inferred (reasoned from established facts), Unresolved.

### How a transfer behaves (GitHub Docs, read 2026-11-14)

- Established: issues, pull requests, wiki, stars and watchers move. Webhooks, services, secrets
  and deploy keys stay attached. Git LFS objects move. Forks stay attached, and a repository that is
  itself a fork stays linked to its upstream.
- Established: old web links and git clone, fetch and push redirect. API redirects were observed
  working for another repository that made the same move.
- Established: creating a new repository or fork at the old location ends the redirects.
- Established: when a repository had more than 100 clones or GitHub Actions uses in the seven days
  before a transfer, GitHub permanently retires the old owner and name. Inferred: weekly clone
  volume here is far above that threshold, so the old name will be retired and the redirect cannot
  be broken by accident.
- Established: GitHub Pages sites are not redirected. References to actions or reusable workflows
  by the old owner or name stop working.
- Established: an owner of the target organization can rename the repository during the transfer.
- Unresolved (not covered by the docs): rulesets, environments, Actions variables, CodeQL default
  setup and team access. Teams belong to an organization, so access through the old organization's
  teams is expected to end (Inferred).
- Established: the self-serve "Leave fork network" option needs a public fork under 1 GB with no
  child forks. It is permanent and deletes issues, pull requests, stars and watchers. GitHub
  Support can detach a fork and keep its history.

### Repository facts

- The repository is public. It is a fork of the archived `greenpill-dev-guild/camp-green` and has
  child forks of its own, so the self-serve leave option is not available.
- GitHub Pages is still configured, but the site returns 404.
- All rulesets are repository-scoped. Their bypass actors are the organization-admin role and the
  Dependabot app, which resolve in any owning organization. `CI Gate` is required on `main`,
  `develop` and `alpha`, and `develop` also requires `Merge Gate` (2027-01-02).
- Workflows read `github.repository` instead of a fixed name. There is no OIDC trust, runners are
  GitHub-hosted, and actions must be pinned by SHA. Two workflows depend on the guild's public
  `.github` repository at a pinned commit (2027-01-02): `supply-chain-guardrails.yml` checks it out,
  and `agents-doctor.yml` calls its reusable workflow, which checks the same repository out again.
  That repository is not moving, so both keep working after the transfer if the `green-goods`
  Actions policy allows them. `scripts/quality/workflow-performance-parity.test.mjs` asserts the
  guild path of the second one.
- CI Gate runs only on pull request events, so checks that passed before the move can still
  satisfy branch protection after it. Chromatic publishing and the Lighthouse jobs in `app.yml` and
  `hub.yml` run only on manual dispatch. `lighthouse-weekly.yml` is one of nine workflows that also
  run on a schedule (2027-01-02).
- `Merge Gate` counts a proof comment only from an account with write access, which it looks up on
  the repository. Until the new teams have access, no proof counts and `develop` cannot take a
  sensitive or critical merge (2027-01-02, read from `scripts/quality/merge-gate.mjs`).
- All non-owner access comes through guild teams, and CODEOWNERS names a guild team. There are no
  direct collaborators. GitHub applies the target organization's base repository permission and
  member privileges to a transferred repository; both organizations' base permission was `read`.
- The repository has its own CONTRIBUTING, SECURITY, CODE_OF_CONDUCT and LICENSE files. It inherits
  SUPPORT and FUNDING from the guild's `.github` repository.
- One organization-level secret and one variable reach the repository from the guild. No workflow
  reads them.
- The guild's `cookie-jar` repository already moved to `green-goods`, and its old web and API URLs
  redirect. It is now the best evidence of what a move does (2027-01-02). CodeRabbit and Vercel
  appear on its pull requests up to #49 (2026-10-10) and on none of #50 to #57 (from 2026-11-17),
  and its last Vercel deployment dates from 2026-10-10. Actions and scheduled workflows kept
  running, and three rulesets created in 2025 are still there, disabled and unedited since 2025.
  Observed: the integrations are missing. Inferred: they stopped with the move; whether anyone chose
  that is an owner question.
- The target is free (2027-01-02): `green-goods/platform`, `green-goods/green-goods` and
  `green-goods/.github` all return 404. The organization's six public repositories are forks of
  other upstreams, none in this repository's network. Private repositories there are not visible
  from outside, so an owner has to confirm them.

### Integrations bound to the owning organization

Re-derive the live list at cutover. Do not rely on a copied inventory:
`gh api orgs/greenpill-dev-guild/installations`, the routine list from the remote-trigger API, and
the Vercel project search by repository URL. Vendor behavior below comes from vendor docs read on
2026-11-14.

| Category | What matters for a transfer | Confidence |
|---|---|---|
| Web deploys (Vercel) | Five sites build from this repository: App, Hub, QA, design and docs. `vercel.json` limits App and Hub to `main`, `develop` and `alpha`. GitHub's deployment records show QA building from `develop`, design and docs from `main`, and no recent feature-branch build for any of the five, although `docs/README.md` still promises docs previews (2027-01-02). The app must be installed on the organization that owns the repository; missing app access is a documented reason commits stop deploying. Whether the project link survives is undocumented. The documented repair, disconnect and reconnect, may drop deploy hooks. | Established, link survival Unresolved |
| Agent deploys (Fly GitHub app) | Relinking after a transfer is undocumented. A GitHub Actions deploy with a deploy token is the documented fallback. A Fly community notice from 12 to 13 Nov 2026 (not official docs) says GitHub tokens were revoked and auto-deploy resumes only after the person who linked the repository signs in again. Observed on 2026-11-14 and again on 2027-01-02: Fly deploys production from `develop` pushes, although `packages/agent/README.md` and the 2.0.0 deployment runbook still say `main`. | Unresolved |
| Indexer (Envio Cloud) | Envio identifies organizations by their GitHub name and says pushes stop deploying after an organization rename; contact them first. There is no self-serve way to change an indexer's repository. Each deployment has its own endpoint URL, and deleting an indexer deletes its deployments. | Established |
| Review bots (CodeRabbit, Codex) | CodeRabbit learnings belong to the Git organization and move by export and import; organization UI settings stay behind, and this repository has no `.coderabbit.yaml`. Codex review is switched on per repository. | Established |
| Tracker (Linear) | The issue reference in a pull request body is the only repo-declared link. Several GitHub organizations can be connected for pull request automation; commit linking works for one organization through a webhook. Attachment continuity after a transfer is undocumented. | Established, continuity Unresolved |
| Cloud agents (Claude GitHub App) | Sessions can clone any public repository. GitHub triggers and Auto-fix need the app on the repository. Each routine stores its own repository sources. | Established |
| Content editor (TinaCloud) | Install the app per organization, then use Change Repository in the project configuration and Refresh Webhooks. | Established |
| Observability (Sentry, PostHog) | Both install per GitHub organization, and Sentry accepts several. What happens to existing code mappings is undocumented. PostHog marks a lost connection "Removed from GitHub". | Established, mappings Unresolved |
| Visual tests (Chromatic) | Unlinking and relinking the same project keeps its baselines. Publishing here is manual. | Established |
| Performance checks (Lighthouse CI) | Authorize the app for the new owner and expect a new token. The checks are advisory here. | Inferred |
| Dependency updates (Dependabot) | Built into GitHub; unaffected. | Established |

### Adjacent renames already done

- Linear: the workspace URL changed. Old `linear.app/greenpill-dev-guild/...` links redirect
  (observed signed in; Linear's changelog documents the redirect).
- Vercel: the team slug changed, so preview hostnames changed. The Agent no longer has a
  preview-origin rule; it answers only configured origins (2027-01-02). `scripts/dev/openfort-keys.mjs`
  still names the old team slug and the old App and Hub project names. That is a separate fix.
- Drive: the shared drive was renamed in place.
- The local checkout moved. `.dev-surfaces/surfaces.json` still names the old path.

### Reference scale

Counted on 2027-01-02 at `bb06b7517f` with `git grep greenpill-dev-guild`: 788 occurrences on 556
lines in 103 files. `.plans` holds 523 of them in 40 files and stays as written. The other 265, in 63
files, sort into groups that do not overlap:

| Group | Files | Lines | Occurrences | At the sweep |
|---|---|---|---|---|
| CODEOWNERS team | 1 | 53 | 53 | Name the new maintain team |
| Guild `.github` used by CI, with its test | 3 | 3 | 3 | Guardrail: decision 11. Agents Doctor: owner decision |
| Generated docs | 4 | 43 | 43 | Regenerate, never hand-edit |
| Their generators | 2 | 4 | 4 | Update |
| Authored docs and guidance | 23 | 53 | 58 | Update |
| Site config, code, scripts and tests | 9 | 23 | 23 | Update; delete `packages/app/.npmrc` |
| Old Linear workspace name, living files | 2 | 2 | 2 | Update |
| Envio project link (`packages/indexer/voucher-rollout.md`) | 1 | 1 | 2 | Update at step 14 |
| Release records and the design decision log | 5 | 37 | 41 | Leave |
| Published specs with commit-pinned or pull request links | 6 | 18 | 29 | Leave |
| Other pinned links and comments | 5 | 5 | 5 | Leave |
| Benchmark pilot records | 2 | 2 | 2 | Leave |

- No tracked environment file holds the old organization name.
- A search for the organization misses two kinds of reference: `cd green-goods` after cloning, and
  the old checkout path in `.dev-surfaces/surfaces.json`.
- Renaming to `platform` adds the README and getting-started steps that `cd green-goods` after
  cloning, and new forks default to the name `platform`.
- Linear issues and Drive documents hold many old links. All resolve through redirects; only living
  drafts need edits.
- No contract source, deployment config or on-chain metadata contains the repository URL.
- Inferred from code: the commit-pinned terms permalink in
  `packages/shared/src/modules/commitment-pooling/service-issuer-live-config.ts` is part of the
  issuer-terms data that approvals are checked against. It must not change.

### What redirects and what does not

| Reference | After the move | Why |
|---|---|---|
| Web, git and REST API links to the old path | Redirect | GitHub's transfer behavior, seen on `cookie-jar` |
| Commit-pinned permalinks, pull request and release links | Redirect | Same paths under the new name |
| `GITHUB_REPOSITORY`, `github.repository`, Vercel's repository variables | Resolve to the new name | Supplied at run time |
| `@greenpill-dev-guild/...` in CODEOWNERS | Breaks | Teams belong to an organization |
| Access through guild teams | Expected to end | Same reason (Inferred) |
| GitHub App installations: Vercel, Fly, CodeRabbit, Codex, Linear, TinaCloud, Claude | Do not follow the repository | Installed per organization; `cookie-jar` shows the silent version |
| Envio project | Does not follow | Identified by organization name |
| SUPPORT and FUNDING | Lost until `green-goods/.github` exists | Inherited from the owner's `.github` |

### Open inferences to settle during execution

- Environments, CodeQL default setup and Actions settings survive the transfer. Rulesets did on
  `cookie-jar`; compare them anyway.
- An app installed for all repositories covers the repository the moment it arrives. This is
  documented for CodeRabbit only.
- Vercel project links, Linear attachments, Sentry code mappings and Tina's project configuration
  survive or need a reconnect.
- Whether a retired name could be reused, even by this repository, if it were ever transferred back.

## Human Judgment Points

- Decided on 2026-11-14 (the decision log in `plan.todo.md` has the rationale):
  - Target `green-goods/platform`, renamed in the transfer step. Not scheduled until the 2.1.0
    release ships.
  - Keep the "forked from `camp-green`" label; no request to GitHub Support.
  - Ask Envio to move the existing indexer; recreate it only if they cannot.
  - The new organization requires sign-off on web commits and lets only owners create public
    repositories.
  - The supply-chain guardrail script moves to a new `green-goods/.github` repository.
  - Three teams (maintain, triage, write); the guild's read-only team is not recreated.
  - Ruleset bypass stays with organization owners, accepting that the new organization has one
    more owner than the guild.
  - Old Linear workspace links change in living files only.
- Open: the owner decisions listed in `plan.todo.md`.
- Not a decision: the hosted projects and apps already carry Green Goods names. Only the indexer's
  organization in Envio still carries the guild name, and the Envio decision covers it.
- Protected surfaces: organization and repository settings, rulesets, CODEOWNERS, workflows,
  routine configuration and deploy integrations. AGENTS.md treats these as sensitive; report every
  change.

## Non-Functional Constraints

- Security: 2FA, SHA pinning, the read-only default token and the rulesets stay at least as strict.
  No gate is weakened to ease the move. Agents never handle secret values.
- Public repository: this hub, the sweep pull request and generated docs contain no personal names,
  handles, private document titles or live inventories.
- Signing: commits stay SSH-signed through the maintainer's signing agent.
- Package boundaries, product URLs and package names are unchanged.

## Package / Lane Mapping

| Area | Lane | Notes |
|---|---|---|
| Organization setup, integrations, transfer | ops (maintainer) | Dashboard and settings work; agents assist with reads and checks |
| Reference sweep | docs and config pull request | Docs, generated docs, config, tests, CODEOWNERS |
| Routine specs and stored prompts | ops | Spec edits in the sweep, then full stored-prompt updates |
| UI, state, contracts, QA lanes | `n/a` | No product behavior changes |

## Risks

| Risk | Mitigation |
|---|---|
| Deploys stop silently after the move (Vercel, Fly) | Install apps on `green-goods` first; verify the first push deploys |
| The indexer cannot deploy from the moved repository | Settle the path with Envio before the move; keep the current deployment serving; never delete the indexer |
| Review knowledge is lost | Export CodeRabbit learnings before the move; import after |
| People lose access | Recreate teams and invitations first; grant access right after the transfer |
| Routines stop without an error | Update sources and prompts; confirm each next run creates a session |
| A pinned or immutable reference breaks | Leave history, submitted records and pinned permalinks unchanged |
| The old name gets reused | Never create a repository or fork at the old path; name retirement is expected |
| Merges collide with the cutover | Freeze merges during the window. Since 2026-12-18 agents merge into `develop` without asking, so a freeze has to reach every agent session and unattended job, not only people |
| The owner bypass covers one more person than today | Accepted (decision 13); revisit whenever organization ownership changes |
