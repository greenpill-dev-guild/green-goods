# Contributing to Green Goods

Green Goods is open source infrastructure built and maintained by its contributors. We welcome contributions. This file is the repo-level quick reference; the full contributor guide lives at [docs.greengoods.app/builders/how-to-contribute](https://docs.greengoods.app/builders/how-to-contribute).

## First setup

Follow [ONBOARDING.md](ONBOARDING.md). Public contributors can run the browser apps
without credentials, and add their own indexer for live data; team members can run the
connected local stack with shared credentials and Docker.
Both modes use live Arbitrum; transaction confirmations can affect production.

## Contribution Flow

1. Pick a scoped task from the Linear backlog (or discuss the change with maintainers first through the [Contact page](https://greengoods.app/contact)). Green Goods tracks all work in Linear — GitHub is for PRs and code review only.
2. Create a focused branch from `develop`, or from `alpha` for work on the v3 build (see [Branch Model](#branch-model) below).
3. Keep the change inside the smallest sensible package boundary.
4. Add or update tests when behavior changes.
5. Open a pull request into `develop` with what changed, why it changed, and how you validated it. Work on the v3 build goes into `alpha` instead.

## Branch Model

Green Goods runs a **staging → production** flow:

- **`develop`** is the integration/staging branch. Open your PRs here. A merge to `develop` deploys the Agent straight to production. It also deploys the QA app to production and the website, app and admin to staging for validation, unless Vercel's ignore step finds that nothing a site is built from changed since its last deployment.
- **`main`** is production for the website, app and admin. Maintainers promote `develop → main` once changes are validated on staging.
- **`alpha`** serves work in progress at `alpha.greengoods.app` (App) and `alpha.hub.greengoods.app` (Hub) for a few testers before it reaches beta. It runs against the same chain, indexer and Agent as beta, so its writes are real. Its pages send no PostHog analytics, though events the shared Agent records for its requests still count. It is also where v3, the [local garden build](.plans/ideas/green-goods-local/plan.todo.md), is built: a v3 pull request names `alpha` as its base, never `develop`, so beta users see nothing until the build is stable. The build then returns to `develop` all at once. See [Working on `alpha`](#working-on-alpha).

Only `main`, `develop` and `alpha` create Vercel deployments for the App and the Hub: the `git.deploymentEnabled` rule in their `vercel.json` turns every other branch off, which keeps preview builds from running for each feature branch.

Branch from `develop` and PR into `develop`, except for v3 work, which branches from `alpha` and goes back into `alpha`. Don't target `main` directly except for a documented hotfix.

### Working on `alpha`

- **It is protected.** Its rules block deletion and force pushes, and changes arrive by pull request with the CI Gate green. Organization admins can bypass the rules.
- **`develop` flows into it by plain merges.** Cut a short-lived branch from `develop`, such as `chore/develop-into-alpha-<date>`, open it into `alpha` and use a merge commit. GitHub also offers a squash there: do not use it, since later merges from `develop` would then conflict. Never bring `alpha` up to date by replacing its files with those on `develop`: that erases the build.
- **Never use `alpha` or `develop` as the head branch of a pull request.** GitHub deletes a merged pull request's head branch. The build's return to `develop` comes from a copy of `alpha`.
- **Everything on `alpha` returns with the build.** Keep an experiment that is not part of v3 off `alpha`, or it ships with v3. It reaches `develop` through its own pull request.
- **Keep large shifts off `develop` while the build runs,** since each one becomes a conflict on `alpha`.

### Releases and hotfixes

Green Goods ships a **monthly release** at the start of each month (minor bump: `1.1.0` → `1.2.0`; patch for hotfixes; major for breaking). Releases are cut from a `release/<ship-month>-<version>` branch off `develop`, versioned with `node scripts/ops/bump-version.mjs <x.y.z>`, checked with `node scripts/ops/bump-version.mjs --check <x.y.z>`, PR'd into `main`, and tagged `vX.Y.0` after merge. Pushing the tag triggers `.github/workflows/release.yml`, which creates the GitHub Release from the merged production history.

After every release or hotfix, fetch the merged `main` branch and merge it back into `develop`. Never open a back-merge PR with `main` as the head branch: GitHub is configured to delete merged PR head branches. If direct back-merge is unavailable, push `origin/main` to a temporary `chore/backmerge-main-<date>` branch and use that branch as the PR head.

Hotfixes branch from `main`, use a patch version, follow the same tag workflow, and are also back-merged to `develop`. Release source-map upload jobs run on the trusted `main` push and must be checked separately because they are not part of the PR CI Gate.

### PR gate

`main`, `develop` and `alpha` are protected: the **CI Gate** is the required aggregate check for a pull request to merge, and it passes only after every CI check triggered for that PR succeeds. Maintainers keep an admin fast-path for docs/trivial/hotfix changes only. (Required reviewer approval turns on as the contributor base grows; until then, CI Gate is the required check — it already applies to every PR, including maintainers'.)

## Funding and Bounties

Green Goods does not run open-ended bounties. Paid implementation work is grant-dependent and must be clearly scoped with maintainers before work begins.

If compensation is part of the work, confirm the scope, budget, acceptance criteria, and review path in writing before implementing. Unlabeled issues and general roadmap items should not be treated as funded tasks.

## Validate your change

From the root, select the checks for your change:

```bash
bun run check --plan -- --intent qa
```

Start with the focused behavior test and add the selected package checks. Before an
ordinary push, use the targeted ready-for-CI gate:

```bash
node scripts/dev/ci-local.js --intent push --reuse-passing-receipts --test-path client:src/example.test.tsx
```

Replace the example with the package and test that prove your change. CI owns broad
regression coverage; a critical Shared change also runs the selector's mandatory override (owner
typecheck and focused suite plus consumer typechecks), a critical contracts change keeps its full
local gate (`abi-artifacts`, `contracts-build`, `contracts-test`, `contracts-verify-fast` plus every
consumer's suites and builds), and release changes retain their complete local gate.
See the [validation contract](.claude/context/validation-pipeline.md) for exact gates.
Formatting changes use `bun run format`; `bun run format --check` is read-only.

## Repo Rules

- Use `bun run test`, never `bun test`.
- Use root `.env` only; do not add package-level env files.
- Keep React hooks in `@green-goods/shared`.
- Use the `Address` type for Ethereum addresses.
- Use shared `logger`, not `console.log`.
- Add new user-facing app strings to `en`, `es`, and `pt`.
- Read the nearest `AGENTS.md` before editing a package.
- Read the relevant workflow guidance in [`.claude/skills/`](.claude/skills/) before cross-cutting work.

## Stay in touch

- Write to the team through the [Contact page](https://greengoods.app/contact).
- The [Code of Conduct](./CODE_OF_CONDUCT.md) applies everywhere. Report security issues through the [Security Policy](./SECURITY.md), not public issues.
