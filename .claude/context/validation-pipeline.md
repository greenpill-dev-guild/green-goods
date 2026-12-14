# Validation Pipeline (shared core)

Single definition of the repo's validation intent ladder and commands. Skills and agent guides
reference this file instead of restating the pipeline, so routing or command changes happen in
exactly one place.

## Fast honest development loop

1. Run the targeted test or observable proof for the behavior being changed.
2. Add package typecheck or build only when types, routing, rendering, generated output, or a
   runtime contract moved.
3. Run the Repo Quick Gate after a coherent cross-package batch or shared public-interface change.
4. Before an ordinary push, run the targeted ready-for-CI gate. Let GitHub CI own broad regression
   coverage and merge readiness.
5. Run the full local Ship Gate only for an explicit offline/full-readiness request or a release.
   A critical surface runs the selector's mandatory override instead (see the Ready-for-CI Push
   Gate below).

Coverage stays an outer-loop regression floor. It does not replace direct behavior, consumer
wiring, production composition, or a fresh readiness gate.

## Select before executing

Render the repository-owned plan first:

```bash
bun run check --plan -- --intent <intent>
```

The selector combines intent, changed paths, dependency impact, and criticality. Agents execute the
returned plan instead of inventing a broader command set. Shared criticality follows
`AGENTS.md § Change Criticality`: the policy lists the critical Shared paths, the selector also
escalates any changed Shared file whose code reaches a signing, sending, queue or session primitive,
and CI Gate fails when that list and the code disagree. A plan that escalates such a file also
runs `validation-system-test`, which holds that completeness test, so a file missing from the list
fails before the push. If the selector command is unavailable or
fails, fall back to the intent ladder and commands below and report the selector problem. A missing
or failed selector never authorizes omitting a required check or critical override.

For QA and checkpoint intent, inspect each check's `selectedBy` reasons before execution. A plan is
invalid when routine test, story, or workspace-importer changes select an unrelated package suite,
or when it omits the direct acceptance check for the changed artifact. Run the targeted acceptance
proof, report the selector defect, and do not start the unrelated suite. This guard never downgrades
a critical override or readiness, push, ship, merge, or release intent.

Every selected check states:

- **Risk** — the concrete regression, invariant, or acceptance criterion it covers.
- **Expected signal** — the observable pass/fail evidence the command provides.
- **Freshness** — the source inputs, validated paths, validation entrypoint, policy, toolchain,
  environment profile, the variables the check inherits, and the git-ignored root `.env` files that
  must remain identical before a passing receipt can be reused.
- **Stop** — which dependent checks stop after a deterministic failure and which explicitly
  independent diagnostics may continue.

Push plans also report `budget.estimatedWallSeconds`, `budget.hardLimitSeconds`, and
`budget.enforced`. Checks run one at a time, so the estimate is the sum of their budgets, which are
cold measurements on a quiet machine; package suites get the whole machine through the test lease.
Gates run one at a time too: a local plan with 30 or more budgeted seconds of checks to run fresh
(exact reused receipts and blocked checks do not count) waits for the machine's gate slot before its
first check, naming the gate that holds it, so parallel sessions take turns, in no fixed order,
instead of overloading a shared dev machine. The wait does not count against the hard limit, and a
gate that waited plans again before it starts.
Routine pushes have a 90-second hard limit; sensitive pushes have 180 seconds. Critical checks are
uncapped and cannot be suppressed by a budget or compatibility flag. The hard limit assumes a host
with room to run the plan: when the 1-minute load average exceeds one and a half times the host's
CPU count, sampled when the plan starts and again when the limit fires, the runner suspends the
limit and says so in its Budget line or a closing note. A suspended limit stops no check and skips
none; failures and cancellation end the run as they always do. Where the host CPU count is unknown
the limit stays in force. The manual `browser-proof`
check is advisory: it is reported separately, never blocks a local plan, and is not part of the
automated deadline.

If a push plan lacks direct behavior proof, or its estimate exceeds the limit while a package
suite is still unfocused, the selector returns `needs-focus` and executes nothing. A deleted package
test counts as missing proof unless its whole suite costs no more than a focused run; name the test
that still proves the same failure. A changed helper, fixture or setup file under a test directory
is judged the same way, because no runner can execute it: name a test that exercises it. Notes
kept beside tests (Markdown) select no test run. A plan whose
selected suites are all focused runs even when its static estimate exceeds the limit; the hard
deadline then decides. Supply a focused test with
`--test-path <surface>:<path>`, narrow the change, or select an existing explicit acceptance check.
If execution reaches the deadline on a host with room, the runner terminates the active
noncritical process group, returns `budget-exceeded`, preserves receipts for checks that already
passed, and starts no further checks.

Receipt reuse is opt-in and off by default. Pass `--reuse-passing-receipts` to
`node scripts/dev/ci-local.js` to skip checks whose exact fingerprint already passed. The store
lives in `.cache/validation`, holds passes only, and any change to the command, policy, toolchain,
validated paths, environment profile, root `.env` files, or a variable the check inherits
invalidates the fingerprint. The store keeps only a digest of the environment. Each pass also
records its duration, its budget and the host's load and CPU count, outside the fingerprint, so
budget drift can be read from the store. `PATH`, `NODE`,
git's exec path, nvm's variables and `MANPATH`, the re-exec markers and shell bookkeeping are left
out, because the hook and Husky's `~/.config/husky/init.sh` change them without changing a check,
and the toolchain versions already cover what `PATH` resolves. A host tool shim's per-process loop
guard (`DEV_MACHINE_SHIM_TRIED`) is left out for the same reason; the variables that say where such
a shim runs a command are not. So are the hook's focus variables, `GREEN_GOODS_PUSH_TEST_PATHS` and
`GG_PUSH_GATE_ARGS`: the hook turns them into the `--test-path` and `--check` flags the plan records.
Turbo hashes an explicit `VITEST_MAX_WORKERS` too. A tampered store is rejected
rather than trusted. A critical push may reuse exact passes too, so a pre-push hook right after a
passing manual run finishes in seconds. Readiness, ship, merge, and release run every check fresh
at any risk: they reuse no receipt, and their package suites run with Turbo's `--force`.

`node scripts/dev/ci-local.js` renders and executes Ship intent by default. Prefer an explicit
intent in agent workflows: `--intent push` for the ready-for-CI contract and `--intent ship` only
for a requested full local gate. Use `bun run test --cache` for a cache-aware full-scope iteration
loop; keep the exact uncached `bun run test` for gates that name it.

Never reuse failures. User cancellation is terminal: stop active validation, schedule nothing else,
and report only evidence already collected. An unavailable browser, RPC, secret, service, or other
capability produces `BLOCKED`, not passing; do not retry the identical check until that capability
changes. Enforced push budgets never skip contract, deployment/release, signing, sending,
money-moving, authentication, session, JobQueue, Work-provider, security, ontology, supply-chain,
or release gates. Contracts use Bun
wrappers only, never raw Forge.

## Diagnosis and evidence review (non-mutating)

Inspect existing evidence first, then run only the check needed to prove or disprove each material
finding. Keep commands non-mutating and stop dependent work on the first deterministic failure. This
rung supports diagnosis, audit, and ordinary evidence review; it does not certify production
readiness. When the user explicitly asks for production quality, approval, PR/merge readiness, or a
readiness verdict, use the full Production Review Readiness Gate below.

## Production Review Readiness Gate (non-mutating)

The strict local evidence gate for an explicit production-readiness review. It proves bounded local
readiness without editing tracked files:

```bash
bun run format --check && bun run lint && bun run test && VITE_CHAIN_ID=11155111 bun run build
```

Run every selected stage fresh; the readiness gate reuses no receipt and no Turbo cache entry. A
required failure means `REQUEST_CHANGES`. A required check that cannot run means
`COMMENT_ONLY`; do not downgrade or replace the proof silently.

For a PR readiness verdict, local evidence is necessary but not sufficient. Required GitHub CI
workflows must also be green for the PR's current head SHA. Pending, missing, stale-SHA, or
unavailable CI produces `COMMENT_ONLY`/`BLOCKED`; never substitute a local full-suite run and call
the PR approved.

Conditional additions when the change touches the relevant surface:

- Design/tokens/CSS: `bun run check --only design-md`, `bun run check --only design-generated`,
  `bun run check --only design-tokens`
- i18n / user-visible copy: `bun run check --only vocabulary` (locale parity runs inside
  `bun run test` via `packages/shared/src/__tests__/i18n/locale-coverage.test.ts`)
- i18n catalogs, `docs/docs` pages, or design guides (each `DESIGN*.md` and `.claude/skills/design`):
  `bun run check --only em-dashes` (the `DESIGN.md` § Voice & Copy rule; pages generated from the
  ontology keep its punctuation and are skipped)
- The brand voice page, `DESIGN.md` § Voice & Copy, the prompt contracts, or a surface that restates
  them (the files `scripts/design/check-brand-voice-parity.mjs` lists as its inputs):
  `bun run check --only brand-voice-parity`
- Stories / Storybook-covered surfaces:
  `bun run --filter @green-goods/shared check:stories` and
  `bun run --filter @green-goods/shared check:story-quality`
- Changed non-test source under `packages/*/src/**`: `bun run check --only source-structure`

- Contract-touching changes: `bun run check --only contracts-verify-fast`; when protocol behavior changed,
  also run `bun run --filter @green-goods/contracts test:fork`
- Frontend, UI, CSS, accessibility, or web-design changes: retrieve current guidance with
  `DISABLE_TELEMETRY=1 bun --bun modern-web-guidance search "agentic frontend CSS accessibility browser validation DevTools MCP" && DISABLE_TELEMETRY=1 bun --bun modern-web-guidance retrieve accessibility`, then run `bun run check --only agentic-readiness`
- Changed E2E specs or CI auth paths (`AuthGate`, `DevAuthProvider`, CI auth helpers): run the
  matching Playwright CI project — client: `PLAYWRIGHT_APP=client APP_ENV=test bunx playwright
  test --project=client-ci`; admin: `PLAYWRIGHT_APP=admin APP_ENV=test bunx playwright test
  --project=admin-ci`
- Agent runtime changes: `bun run --cwd packages/agent build`
- Docs runtime, navigation, or build configuration changes: `bun run --cwd docs build`

When explicitly auditing a main release diff, source structure keeps that complete comparison
scope. A file introduced since main counts as existing source only if `origin/develop` is an
ancestor of the candidate and the file's working-tree blob exactly matches that accepted commit.
It retains the existing 500-line cap; changed or newly authored files retain the 350-line cap,
and frozen ceilings and shrinking debt baselines remain binding. A diverged develop ref or a
different comparison base cannot supply this classification.

The root `bun run build` covers Contracts, Shared, Indexer, Client, and Admin. It does not build
Agent or Docs; the conditional commands above close those scopes.

Visible UI additionally needs rendered proof labeled per `AGENTS.md § Browser Evidence`. Surfaces
in the authenticated class need proof through the authenticated Brave profile; every other surface
accepts labeled mock-auth localhost, Storybook, or CI Playwright proof, as captures at 375 and 1280
wide (the selector's `rendered-proof` check). The `browser-proof` and `rendered-proof` checks are
advisory: record the proof, or that it is pending and why, in the review, and never present
clean-room evidence as authenticated proof.

## Ready-for-CI Push Gate

The ordinary local publication contract is “safe to send to CI”:

```bash
node scripts/dev/ci-local.js --intent push --reuse-passing-receipts \
  --test-path <surface>:<focused-test-path>
```

The focused path may be inferred when the changed file is itself a direct test (`*.test.*`,
`*.spec.*` or a Solidity `*.t.sol`), never from a helper or note beside one. The push is a thin
pre-check (D16): the selector chooses changed-path format/lint, focused behavior proof, and the
owner's typecheck when an interface, route, generated artifact, or runtime composition moved (the
Indexer's build is its typecheck, so it stands in there). It also runs the cheap repository checks
CI applies to those paths: `react-patterns` for package source and manifests; `test-quality` for tests, test helpers and files a certified seam
fingerprints; `docs-generated` for every input of `scripts/docs/generate.mjs` and `docs/`;
`docs-authority` for any script, configuration or guide outside Plan Hubs; and
`immutable-plan-reports` for Plan Hub reports, over the plan's own commits and working tree, because
CI rejects any edit, deletion or rename of a dated report. Ordinary Shared
implementation changes do not run complete Client, Admin, or Agent suites locally; those remain CI
responsibilities.

Production builds, the Storybook build, the browser presets (`browser-passkey`,
`browser-work-exploration`, `browser-pwa-preview`) and whole package suites belong to PR CI. A
push leaves each to the workflow that runs it (Client, Admin, Agent, Design, Shared, Indexer or
Docs) when that workflow is expected for the change, and the plan lists it as left to CI; where the
workflow does not run for the path, the check stays local. A push runs no suite whole, so a changed
test helper or a deleted test names the test that still proves it, however cheap its suite. An
explicit `--check` always runs. A critical contracts change is the exception: it keeps its full
local gate, builds and whole suites included.

A critical Shared push (`AGENTS.md § Change Criticality`) keeps that shape. Its mandatory, uncapped
override is the owner's typecheck and focused suite plus every consumer's source and test typecheck;
a consumer suite runs only when `--test-path` names one of its tests, and the consumer suites and
production builds stay with CI's Shared, Client, Admin and Agent workflows, which must be green on
the current head. The critical owner names a test even for a barrel change, since its mandatory
suite runs focused rather than whole, and format and lint stay scoped to the changed paths as in
every push. A critical qa run keeps the same consumer rule. An explicit `--risk critical` with no
matched override makes every changed owner critical. A critical contracts change keeps the full
local gate it had before D15, unchanged: the contracts gate (`abi-artifacts`, `contracts-build`,
`contracts-test`, `contracts-verify-fast`) plus every consumer's whole suites and builds, because
the contracts verify step has no pull-request CI equivalent.

Comparison scope comes from the live PR base when available, otherwise `origin/develop`. A
release promotion (a `release/*` head into `main`) compares against `origin/develop`, in CI and
locally, because its history was already judged as it entered develop. A successful exact
post-commit receipt is reusable by the pre-push hook. Commit, working-tree, command, policy,
toolchain, or environment drift invalidates it.

When direct proof needs explicit paths, pass the same whitespace-separated `surface:path` entries
to the hook through `GREEN_GOODS_PUSH_TEST_PATHS`, for example:
`GREEN_GOODS_PUSH_TEST_PATHS="client:src/__tests__/views/PublicGardenDetail.test.tsx shared:src/__tests__/i18n/locale-coverage.test.ts" git push origin <branch>`.
The hook forwards each entry as `--test-path` and retains every selected gate, so a manual run
given the same entries as `--test-path` flags leaves receipts the hook can reuse.

Pre-commit runs `lint-staged` only. Pre-push runs this ready-for-CI gate. Per-file formatting and
critical-surface warnings may run during editing, but package-wide validation is owned by the
coordinating agent rather than edit or task-completion hooks.

Where a plan selects them, it lists the manual `browser-proof` and `rendered-proof` checks as
advisory pending evidence. The pre-push hook succeeds when every selected automated check passes; an unavailable
automated capability, failed check, or missing focused proof still stops it. The hook runs the gate
through `scripts/dev/node-cli.js`, so a shell whose Node differs from the pinned toolchain no longer
blocks every check. Only the release gate requires the manual proof, through
`--attest browser-proof="<evidence>"`; no other gate accepts or requires manual receipts.

## Ship Gate (explicit full local pipeline)

For an explicit offline or full-local check, run the uncached gate without changing files.

```bash
bun run format --check && bun run lint && bun run test && bun run build
```

Ship uses the same conditional additions listed in the Production Review Readiness Gate.
Readiness and check-only requests leave working files, Git and external records unchanged.
Report any required check that lacks a non-mutating form. A dry run only describes the checks.
A commit request ends after targeted proof and verification of the local commit. Before an
authorized push, run the Ready-for-CI Push Gate. PR readiness also requires current-head GitHub CI.
Critical surfaces still require their selector-mandated override before push and CI afterward: owner typecheck and
focused suite plus consumer typechecks for Shared, the full local gate for contracts.

Release runs `node scripts/dev/ci-local.js --intent release`. When the change touches the
authenticated surface class, that gate requires `--attest browser-proof="<engine, session, date,
what was observed>"`; it is the only gate that accepts or requires manual proof.

## Repo Quick Gate

Cross-package checkpoint (shared exports, hook signatures, provider contracts,
data shapes, mutation flows):

```bash
node scripts/dev/ci-local.js --quick
```

## Partial rungs (QA Speed Mode)

Targeted proof for an isolated fix — the package-local test file or command
that proves the touched behavior (see the intent ladder). Common shapes:

- Style only: `bunx @biomejs/biome format --no-errors-on-unmatched <changed-files...>` and, for changed JavaScript or
  TypeScript, `bunx oxlint <changed-source-files...> --deny-warnings`. Both commands are
  path-scoped and non-mutating. Do not use workspace-mutating `bun format` or broad `bun lint` for
  isolated style-only QA.
- One behavior: `bun run --filter <pkg> test <path/to/file>`
- Baseline capture before a sweep: non-mutating `bun run format --check && bun lint`, then the
  selector-chosen tests. Use the mutating `bun format` only in explicit fix/Ship intent.
  (build intentionally omitted until the sweep lands)

Failing tests are never cached and never skipped around — fix the test, not
the cache (`bun run test --cache --force` for a suspicious cache hit).
