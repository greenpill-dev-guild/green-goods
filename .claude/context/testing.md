# Testing Context

Loaded when writing, wiring, or diagnosing tests (Vitest unit/integration; Playwright E2E). Use [the validation pipeline](validation-pipeline.md) to select commands and the nearest package `AGENTS.md` for its test entrypoints.

## Test-utils barrel — `@green-goods/shared/testing`

Alias → `packages/shared/src/__tests__/test-utils/`. Admin and Client import test helpers from
the declared leaf subpaths (`@green-goods/shared/testing/query-client`), never the bare
`@green-goods/shared/testing` barrel, which `check-source-structure` refuses in every Admin and
Client file, tests and stories included, and never deep paths. Shared tests import the leaf module instead
(`test-utils/render-helpers`, `query-client`, `query-client-render`, `mock-factories`,
`transaction-fakes`, …). The barrel loads every fixture into each file that
imports it, so `test-quality` rejects it in Shared tests. Because Admin and Client tests import
these helpers and `setupTests.base.ts`, a change to them selects the Admin and Client suites in
checkpoint plans and starts their CI workflows (`sharedConsumerTestSupport` in the validation
policy).

- `renderHookWithProviders` / `renderWithProviders` (= `renderWithQuery`) in `render-helpers.tsx` — wrap in QueryClient + `IntlProvider` (react-intl `MISSING_TRANSLATION` silenced).
- `createTestQueryClient` (retry off, `gcTime`/`staleTime` 0); call `resetTestQueryClient()` in `afterEach`.
- Mock factories (`mock-factories.ts`) include `createMockGarden`, `createMockWork`, `createMockAction`, `createMockAuthContext`, `createMockSmartAccountClient`, and `createMockFile`.
- `createSharedBarrelMock(actual, overrides)` — mock the shared barrel via `vi.importActual`, overriding only hooks (real exports auto-inherit; new hooks fail loud).
- Re-exports `@testing-library/react`. Import `userEvent` from
  `@testing-library/user-event` only in DOM tests so Node projects do not load browser globals.

## Repo-tuned Vitest config (per-package `vitest.config.ts`)

- Shared, client, and admin use inherited `node` and `dom` projects: DOM-free `.test.ts`
  suites run in Node, while `.test.tsx` and documented DOM exceptions run in a DOM: happy-dom
  in all three. Keep coverage at the root config, never inside a project.
- A DOM test that depends on jsdom behavior pins it with `@vitest-environment jsdom` and a
  comment saying which behavior, such as authored inline style values, `Storage.prototype` spies,
  `MessagePort` identity, or an accessible name joined from adjacent inline elements (happy-dom
  gives a span no computed display, so Testing Library adds a space between them).
- Shared's Node tests that mock and stub nothing share one module graph in
  `node-shared-graph` (`isolate: false`; mocks, globals and env restored after each test).
  A file that mocks, stubs, assigns globals directly, resets modules, uses IndexedDB, or
  carries a `// @shared-graph isolate: <reason>` marker stays isolated in `node`, and so does
  a file whose test helpers under `__tests__/` or `__mocks__/` do any of that
  (`scripts/lib/vitest-shared-graph.mjs` decides; `test-quality` checks the result). In the
  shared graph each file loads fresh copies of the Shared and test modules it imports, and
  leaked fake timers, a changed built-in, or a global or `navigator` property a test left
  changed fail the file that caused them. Mark a file whose dependency patches a built-in when
  it loads.
- `globals: true`, `pool: "threads"`, `isolate: true` (except Shared's shared graph), `testTimeout: 10000`.
- React deduped + aliased to the workspace-root runtime so hooks share one dispatcher — never add a second React instance.
- Heavy SDKs alias-mocked to skip dep chains: EAS SDK → `src/__mocks__/eas-sdk.ts`, WalletConnect utils → `src/__mocks__/walletconnect-utils.ts`, and Reown AppKit's React entry and wagmi adapter → `src/__mocks__/reown-appkit-*.ts` in Shared, Client and Admin, because Shared's `config/appkit` imports both at load. Stand in a dependency that Shared imports with an alias, not a setup-file `vi.mock`: only Shared resolves the AppKit adapter, so a Client or Admin setup's mock of it never matched.
- `server.deps.inline`: Shared and Admin inline `zod`, `wagmi` and `multiformats`; Client inlines `zod` and leaves the web3 libraries to Node. Keep `viem` external everywhere: inlining it measured slower in all three packages (the numbers are in each config).
- Setup files: shared/client `setupTests.ts`, admin/agent `setup.ts` — all extend `packages/shared/src/__tests__/setupTests.base.ts`. Shared's Node projects load only its Node-safe core (`setupTests.node.ts`), without Testing Library or jest-dom.
- `agent` package differs: `node` env, lower thresholds (37/45/46/44, two points under measured),
  and `fileParallelism: false` only for the SQLite lane, which owns one on-disk database at a time.

## GG mock / DOM conventions (`setupTests.base.ts` + per-package setup)

- Strict `fetch`: any unmocked call throws ("Mock this endpoint explicitly") — mock via `mockFetch` or the test's own module mock.
- Reown AppKit is aliased to stubs in every package (see above), so no test loads or contacts it; a test that needs its behavior mocks `config/appkit` or `AppKitProvider`. `react-hot-toast` mocked in admin.
- DOM polyfills so Radix / floating-ui primitives render: `HTMLDialogElement.showModal/close`, `matchMedia`, `ResizeObserver`, `IntersectionObserver`, `scrollIntoView` (admin); `fake-indexeddb/auto` for IndexedDB. Drive dialogs/menus with `fireEvent` (neither test DOM does layout or pointer hit-testing). These live in setup — don't re-stub per test.

## Coverage

Enforced global thresholds live in each `vitest.config.ts` (branches/functions/lines/statements): **shared** 52/59/62/61 · **client** 56/62/64/63 · **admin** 47/44/53/51. Client and Admin pull request Test jobs run `bun run test --coverage`, so their floors fail the pull request. Shared's two PR shards run `bun run test --scope all-configured --coverage --shard <n>/2`: a shard sees part of the suite, so it writes a Vitest blob report with the floors switched off, and Shared's Coverage Floors job merges both with `--mergeReports` and checks every floor. `.github/workflows/coverage-nightly.yml` now holds only the contract floors. Local coverage commands still generate `coverage/index.html`; CI omits HTML.

The September 22 two-point ratchet is closed (Afo, 2026-09-28): the global floors above stay as they are, and eleven measured critical-path floors replace the ratchet. Seven are in Shared (`modules/work`, `modules/job-queue`, `hooks/auth`, `hooks/vault`, and three exact files), two in Client, two in Admin; `scripts/quality/workflow-performance-parity.test.mjs` pins them with the global floors. Raise a floor only from measured coverage, with the matching parity array in the same change. Policy targets remain critical paths ≥80% and auth/crypto 100%. Contracts use Foundry, not Vitest — see `.claude/context/contracts.md` and `docs/docs/builders/testing/index.mdx`.

## Test budget

Prove a decision at the lowest layer that owns it. Add another layer when wiring, composition, recovery, or user interaction can fail independently. Use tables for pure decisions and existing `@green-goods/shared/testing` helpers for common setup. Keep test isolation enabled.

For each new or retained test, name the failure it would catch and assert an observable result. A result supplied by a mock of that behavior proves only the mock; execute the owning behavior and control its external edges instead. Source assertions earn their place when the source contract itself is the requirement and no cheaper faithful signal exists. Spend more proof on money, identity, and data paths, including cleanup and failure behavior, without repeating every assertion across layers solely because a path is critical.

When maintenance cost grows, review duplicate layers, repeated setup, class-only assertions, uncalled exports, and unexplained test/source growth. Counts and ratios identify candidates for inspection, not deletion targets. Before removing a test, identify surviving proof for the same failure or establish that its subject has no callers. Move tests with the code they protect, and remove exclusive tests only after verified-unused code is removed.

Five habits keep the suite small and its proof honest:

- Add cases to the file that already covers the subject. Open a new test file only for a new
  subject or a different environment, and give it at least four cases or a
  `// TEST-QUALITY: allow-small-test-file - <reason>` comment saying why, in words on the same
  line. `test-quality` fails a new file below four cases without one, and treats an empty reason, a
  template or a TODO as none. Use the exception for a valuable isolated regression; never add filler cases to reach four.
- When a change adds more test lines than source lines, say so in one line of the pull request body
  or commit message, with the reason.
- Assert what the user sees or can do, not class names. `test-quality` fails a case in a new test
  file whose every assertion is `toHaveClass`, unless a
  `// TEST-QUALITY: allow-class-only - <reason>` comment inside the case gives a reason in words
  (a template or a TODO is none). It also fails any test that mocks the `cn` class-merge helper:
  a mocked `cn` joins classes the real one merges, so class assertions behind it can pass on
  markup nobody sees.
- A conditional skip must not drop a test on a CI runner unseen. Where a test needs a tool or a
  runtime feature, AND the skip with a runner flag, as in
  `describe.skipIf(!hasFfmpeg && !requireFfmpeg)` with
  `const requireFfmpeg = process.env.GITHUB_ACTIONS === "true"`: a runner then runs the test, and a
  missing tool fails it. `runIf` has the opposite sense, so it ORs the flag in:
  `it.runIf(hasFfmpeg || requireFfmpeg)`. The flag counts only as a whole term of the outermost
  chain, not nested in brackets or compared, and only when the file declares that name once, with
  `const`, and uses it nowhere else but in a skip's condition or an `if`, `while` or `switch`
  condition. A parameter, a function or a destructured binding of the same name means the skip
  must give a reason. A test that is meant to stay off in CI (a live RPC, a model download, a
  local stack) says so with `// TEST-QUALITY: allow-ci-skip - <reason>` in a comment on the skip's
  line or the line above it. A skip used as a value, as in `cond ? describe : describe.skip`, may
  carry it on the first line of its statement or the line above, and a condition that reads one
  name and nothing else may carry it above that name's declaration, when the file binds that name
  once with `const` and reads it only in conditions. `test-quality` fails any other
  `skipIf`, `runIf` or `describe.skip` used as a value. A direct `.skip(` still needs its issue,
  owner and expiry.
- Run the focused file while you work (`bun run test <path>` in the package). Package-wide runs take
  the machine-wide test lease, so a second one waits for the first. A local `CI=true` run, such as a
  hand-run Coverage Nightly, takes it too; only a GitHub runner skips it. A checkout whose branch
  predates the lease (`d1bc5d86e`), or on the dev machine predates its move to a folder that
  machine can write (`7b3392298`), runs suites without it, so merge develop into an old worktree
  branch before running package-wide suites there. A leased run waits up to five minutes for such
  runs, naming each, then starts on half the machine.

## What to write for each change

Pick the row for the change, write that proof, and leave the last column out. A change that spans
rows takes each row once, at the layer that owns the decision.

| Change | Prove it with | Leave out |
|---|---|---|
| Pure rule or derivation | A table of cases on the module that owns it, and one wiring case where a view or hook calls it | The rule worked out again in a view or hook test |
| Read-only hook | What the hook itself decides: its loading, error and cancelled states, and the failure it logs | The module's logic run again through `renderHook` |
| Signing, sending or queue work (critical tier) | At the owner: success, revert, receipt unavailable, and a duplicate or retry. At the hook and the view: the error reaches the handler and the toast | A happy path alone |
| UI component | A component test that drives it as a user would, a story where its states matter (axe runs on stories and fails on a violation), and captures at 375 and 1280 in the pull request | Class-only assertions and a mocked `cn` |
| Contract | A revert for each caller that must be refused, an invariant for a state machine, a layout test for storage, a fork test for an external dependency | A happy path with no refused caller |
| Agent endpoint | A request through the app in `packages/agent/src/api`, with the refused cases: a wrong or missing secret, a stale or oversized body | A handler in `src/index.ts`. Coverage leaves the entry file out, and `source-structure` fails a route registered or a request read there |
| Indexer handler | Real event shapes through the handler, and the `contract-events` scope when ABIs, deployments or `config.yaml` move | A mocked context as the only proof of an ABI change |
| Bug fix | A negative test for the original trigger and a bounded sibling search (see Regression and tooling closure) | A test that passes with the bug still in place |
| Browser journey (Playwright) | Only what a lower layer cannot show: sign-in, offline and sync, an app update, wiring across surfaces | A rule already proven lower down |

## Ephemeral proof

A permanent test names a failure that can recur, is the cheapest faithful signal for it, and runs
somewhere on its own: a pull request lane, a scheduled lane or a named manual lane. Everything else
is ephemeral: a reproduction script, an exploratory probe, a one-off migration check, a rendered
capture. Record ephemeral proof where the change is reviewed (the pull request's Verification
section, the owning Plan Hub's `plan.todo.md` or validation receipt, or a Linear comment; private
QA evidence stays out of Git) and do not commit it as a test. Plan Hubs take no new report files.

A probe that has to live in the tree for a while is a diagnostic spec, named
`*.diagnostic.spec.ts`, with a `// EXPIRES: YYYY-MM-DD - <reason>` line no more than 90 days
ahead. `test-quality` fails a diagnostic spec with no such line or a later date, and fails it again
once the date passes: delete it, or renew the date with the reason it is still needed. No project
is set aside for diagnostic specs: one named after its app falls in that app's full project, so it
also runs in a full run. Run it alone by path through that project, as in
`bunx playwright test tests/specs/client.<topic>.diagnostic.spec.ts --project=client-full`, or `--project=chromium` for an `admin.<topic>.diagnostic.spec.ts`. Every
project in `playwright.config.ts` needs a caller, a preset in `scripts/dev/test-e2e.js` or a
workflow step that passes `--project=<name>`, and a commented-out one does not count;
`workflow-performance-parity.test.mjs` fails a project nothing runs.

## Critical paths (deepest coverage in `packages/shared/src/`)

Auth / work / job-queue / vault / blockchain surfaces are the `critical` tier in **AGENTS.md § Change Criticality** — follow it, don't restate. Coverage-specific additions:

- Contract errors — `utils/errors/{contract-errors,mutation-error-handler}.ts`
- Garden ops — `hooks/garden/**`; Role mgmt — `hooks/roles/**`
- Query keys — `config/query-keys/**` (cache correctness across all queries)
- Offline sync — `hooks/app/useOffline.ts` + `modules/job-queue/**`

## Test-type conventions

### Direct-tested seams

A module counts as directly tested only when a test that names it as its subject imports the
module through its own specifier outside every `vi.mock` factory. That subject-naming test must
not mock the same specifier. Importing a barrel that re-exports the module, importing the real
module only from a mock factory, or testing a mocked copy does not prove the seam.

`bun run check --only test-quality` enforces this rule for conventionally named tests. Existing audited
violations live in `scripts/data/direct-tested-seam-baseline.json`; the baseline is exact and must
shrink when a violation is fixed, while every new or stale entry fails the check.

- Mutation hooks: assert the error path at both hook level (`isError` + handler/`logger.error` called) and component level (error toast surfaced). Errors are never swallowed.
- Hook cleanup: verify timers cleared, listeners removed, `isMounted` guards on unmount — i.e. `.claude/rules/react-patterns.md` Rules 1-3.
- Offline: `fake-indexeddb/auto` + `navigator.onLine` spy; assert job-queue jobs transition pending → completed.
- E2E (Playwright): critical journeys only, client PWA + admin with platform-specific auth (passkey / wallet-injection / mock-auth). Scope, helpers, runner: `tests/README.md`. Config + fixtures: `docs/docs/builders/testing/index.mdx`.

## Risk-triggered state and invariant matrix

Use a written matrix before implementing tests when behavior depends on a financial state machine,
mutable dependency, retry/grace window, cross-chain acknowledgment, asynchronous projection, or
upgradeable storage. Select the relevant axes from:

`action × lifecycle state × actor/role overlap × rail/denomination × pause/pool state × time boundary × dependency generation`

Each material row names the expected effect or revert, cleanup of active indexes/reservations,
history that must remain immutable, external calls, and proof. Include dual-role actors, terminal
states, duplicates/retries, and before/after time boundaries when applicable. The contracts-specific
invariants live in `.claude/context/contracts.md`.

## Regression and tooling closure

- A behavior defect gets a negative test for the original trigger plus a bounded sibling search for
  the same root-cause class. Record checked-unaffected paths instead of claiming the whole repo is
  safe.
- An intentionally unsupported capability gets an explicit rejection test; do not fabricate the
  missing authority, receipt, secret, or deployment state in order to make a happy path pass.
- Validation and migration tools need failure-path tests for unknown arguments, malformed input,
  path confinement, idempotency, atomic updates, partial failure, and accurate summaries where those
  concerns apply.

## CI authentication seam

Set up auth **before navigation**: `setupAuthenticatedClient` for client CI and the spec-local `setupAuthenticatedAdmin` pattern for admin CI. Both use the dev `mockAuth` seam read by `AuthGate` and `DevAuthProvider`; the client setup also installs the schema-correct `mock-backend` fixtures for the indexer, EAS, and RPC boundaries. Treat these helpers and fixtures as the canonical CI auth boundary.

Do not use `injectWalletAuth` for CI authentication — it is a legacy wallet-storage fallback that depends on wagmi accepting a real connector and is unreliable in headless CI. Keep it only for its narrow platform/auth-path coverage. Matching Playwright CI projects: `PLAYWRIGHT_APP=client APP_ENV=test bunx playwright test --project=client-ci` / `PLAYWRIGHT_APP=admin … --project=admin-ci`.

## QA-speed proof substitutes

Under QA Speed Mode (.claude/context/validation-pipeline.md), a fix may record instead of a new test:

- `not_applicable` — behavior unchanged (copy, docs, static config, visual token/class with no logic path).
- `proof_limit` — a targeted test would be brittler/slower than direct proof (one-off visual layout, staging-only, authenticated-browser-only state).

Always record the substitute evidence (file re-read, existing targeted test, package-local typecheck/build, or rendered proof labeled per `AGENTS.md § Browser Evidence`). Never for auth/crypto/job-queue/mutation behavior, shared public-API changes, or release readiness — those need tests + the appropriate gate.
