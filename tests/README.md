# Green Goods E2E Tests

The root Playwright suite covers the app PWA and Hub. The source of truth is
[`playwright.config.ts`](../playwright.config.ts); the root scripts in [`package.json`](../package.json)
are the supported entrypoints. `scripts/dev/test-e2e.js` owns E2E preset dispatch and qualification.

## Quick start

```bash
# Starts owned test servers, runs the selected desktop projects, then cleans up
bun run browser e2e --preset all

# App and hub smoke projects only
bun run browser e2e --preset smoke

# Playwright UI against services you have already started
bun run browser e2e --preset ui
```

`bun run browser e2e --preset all` and `--preset smoke` use Playwright-owned App/Hub
servers with the CI test profile (`APP_ENV=test`, `NODE_ENV=test`, Sepolia). Playwright refuses
occupied app ports and cleans up only its own server process groups, including after failure or
cancellation. These presets do not start the live PM2 stack or local indexer. Use `--preset ui`
when you deliberately want interactive checks against services you already started.

## Test structure

```text
tests/
  fixtures/                 # Anvil, contract, and Playwright service helpers
  helpers/                  # Shared browser helpers and test configuration
  specs/                    # App, hub, fork, passkey, and diagnostic specs
  global-setup.ts           # Optional health checks and environment setup
  global-teardown.ts        # Test cleanup
```

Useful references:

- `tests/fixtures/playwright-services.ts` controls which app servers and indexer are required.
- `tests/fixtures/anvil-fork.ts` owns the local fork lifecycle.
- `tests/fixtures/contract-helpers.ts` loads deployment artifacts for browser tests.
- `tests/helpers/test-utils.ts` exports `ClientTestHelper` and `AdminTestHelper`, and owns app/indexer URLs.
- `tests/helpers/reporting-ceremony.ts` stands in for the chat, the passkey directory, the hosted
  passkey server and the chain behind the reporting ceremony's Account step.
- `tests/specs/app.passkey.spec.ts` owns its strict rejection server substitute and virtual
  authenticator; the reporting ceremony owns its own fixture.

## Projects and focused runs

The config keeps CI lanes and optional manual projects separate:

- `app-ci` runs deterministic smoke, mock-auth session, navigation and CI specs.
- `hub-ci` runs deterministic authentication, smoke and production-flow specs.
- `app-full`, `chromium`, and `performance` are the default desktop wrapper projects.
- `mobile-safari` is an explicit device project, run on WebKit.
- `anvil-fork` and `passkey-mock` are explicit integration projects.

Use Bun to launch the checked-in Playwright CLI:

```bash
bun x playwright test --project=app-ci
bun x playwright test --project=hub-ci
bun x playwright test tests/specs/app.session-navigation.ci.spec.ts

bun run browser e2e --preset fork
bun run browser e2e --preset passkey
```

The fork project has a 120-second test timeout. The default config uses one local retry,
two CI retries, four local workers, two CI workers, traces on the first retry, screenshots on
failure, and local failure video.

## Qualified verification

```bash
bun run browser e2e --preset passkey
bun run browser e2e --preset explore --seed 42
bun run browser e2e --preset pwa-preview
```

These presets own their local server and Chromium contexts, pin CI mode and the Chromium binary checked by the capability probe, allow no retries, and
stop at the first failure within a five-minute run budget. Only complete fresh JSON reports count
as passing: three passkey cases, two work-inspection cases, or one production PWA case. Skips,
missing cases, retries and old reports fail qualification. `--list` is discovery only. Filters,
shards and timeout overrides are rejected; diagnostic output and worker options remain available.
The default report lives in `.cache/validation/browser-<preset>/results.json`; set
`PLAYWRIGHT_JSON_OUTPUT_FILE` to preserve a run elsewhere. Playwright attachments include screenshots
and, for exploration, the seed, role, viewport, data and attempted action sequence.

The passkey cases use a real Chromium virtual authenticator and run one at a time. A dependency
the dev server has not pre-bundled is found when a route first asks for it, and the server then
reloads every open page, which breaks a case running beside it. The App's `optimizeDeps` list
covers today's dependencies; the one-at-a-time rule covers the next one that is missed. One requires a server rejection to leave the user signed out after reload. Two walk the chat link's Account step
(`/agent/reporting/:link`) against the Agent's loopback reporting driver. A newcomer on a phone
that last saw another account gets past a taken name and a closed prompt, and the page returns to
the step by itself once the account exists. Someone with an account gets back in after a closed
prompt, then from a browser that has forgotten the account, by its name and at the same address.
The passkey directory, the hosted passkey server and the one chain read are local stand-ins, fonts
and vendor telemetry get empty substitutes, and any other request that leaves the App fails the
case. Both journeys stop at Sign to Continue, because the driver verifies wallet signatures only.
None of this proves real-device biometrics, a synced passkey, a working remote passkey directory or
server, an account on a chain, or font fidelity.

The seeded work pilot reads synthetic work and recovers an injected EAS outage, then reloads the
same record. Each case has a fresh context and an allowlist of route actions and network
substitutes; it never signs or submits a decision. External font and telemetry requests receive
local substitutes, so this is not font-fidelity proof.

The PWA preset builds production assets before previewing them. It verifies an anonymous login
shell, blocks page and worker network requests offline, decodes fresh font responses supplied by
the worker, and removes font and navigation entries to prove they are required. It also blocks the
homepage's built evidence chunk and checks that the local fallback retains the page. Production
auth restrictions remain active. This does not certify
an installed or authenticated Brave session, queued uploads, or the worker-update lifecycle.

The named browser checks in `scripts/data/validation-policy.json` select these proofs for relevant
changes. Missing pinned Chromium is reported as blocked. Existing critical gates and authenticated
browser-proof requirements still apply. Source, fixtures, profile, environment, toolchain and seed
changes invalidate existing runner receipts. CI runs qualified checks in the existing required
App browser job and retains their reports with its test artifacts.

The `fork` preset preserves a caller-managed App surface and starts no app or indexer
servers. The fork fixture owns Anvil on chain 31337. Run that project separately from
owned Sepolia test-server projects; mixed profiles are rejected. Its legacy App smoke
cases do not prove browser-to-fork-to-indexer integration or authenticated-session behavior.

## Authentication

- App CI, navigation and deterministic mobile smoke use `setupAuthenticatedClient` with dev
  mock auth and the mocked backend. The legacy-wallet smoke case verifies that an explicitly
  disconnected mock session stays signed out despite stored wallet data. It does not prove real
  connector restoration. The `passkey-mock` project owns real
  virtual-WebAuthn ceremonies against strict local substitutes. Mock logout proves the profile
  control and test-session transition, not a real wallet disconnect.
- Hub specs use deterministic `sessionStorage` mock auth plus GraphQL route interception.
  Mock both `**/api/graphql` and `**/v1/graphql` when the test can traverse the Vite proxy.
- Browser automation here is clean-room test evidence. Label it as such; root
  `AGENTS.md § Browser Evidence` names the wallet, passkey, session, and installed-PWA surfaces that
  still need the authenticated Brave path.

## Servers and environment

When Playwright owns server startup, `PLAYWRIGHT_APP=app` selects the app, `hub` selects the
hub, and an unset value selects both. The indexer starts on port 3006 only when the selected specs
need it; `SKIP_INDEXER=true` disables it. `SKIP_WEBSERVER=true` tells Playwright to reuse externally
managed services.

The `passkey-mock` project also starts the Agent's loopback reporting driver on port 3016
(`packages/agent/src/__tests__/reporting/driver`) and points the App's `/api/messaging` proxy at
it. The driver serves the App's origin only, and the test profile ignores a
`REPORTING_AGENT_URL` from the root `.env`, so a running Agent is never behind a test. Agent source
changes also select the passkey browser check and start the App workflow. This includes the
driver's transitive runtime and API dependencies, so an Agent-only change gets browser integration
proof on its own pull request.

The deterministic browser-test chain is Sepolia (`VITE_CHAIN_ID=11155111`). Local URLs are HTTPS
outside CI and HTTP in CI.

The shared `mockClientBackend` fixture parses named GraphQL queries and validates the scenario's
chain, garden, schema and pagination inputs. Unsupported operations and RPC calls throw from the
route handler. Empty results are declared responses, not a catch-all success. A scenario can list
required requests, inject a read outage with `setUnavailable`, and call `assertSatisfied()` after
its UI outcome. Exact `rpcReads` permit preparation simulations; transaction sends remain
unsupported. The approval and Hub production-flow specs use this fixture. Older standalone
Hub smoke mocks are separate and are not covered by this contract.

App startup warms the PWA login graph before the first test's interaction budget, matching
the existing Hub boot warm-up. A failed warm-up does not waive a spec's readiness assertions.

## Cold-load performance

Two checks cover how fast a page first loads. Neither measures warm in-app interactions.

The `performance` project's App load test reads paint and layout-shift entries through
`tests/helpers/load-metrics.ts`. Its observers replay the entries recorded since navigation
started, so a paint that lands before the test reads the page still counts, and a Chromium page
with no Largest Contentful Paint (LCP) sample fails instead of passing with zero. Run it with
`bun x playwright test tests/specs/performance.spec.ts --project=performance -g "load metrics|client app loads"`.
The project starts only the App, so the spec's Hub and indexer cases need those services
running too. No CI lane runs this project yet.

Lighthouse Weekly audits the production builds every Monday on two profiles. Desktop keeps the
configuration of the manual `lighthouse` operation. Mobile loads three routes cold, three runs
each, on the profile pinned in `scripts/data/lighthouse-mobile-profile.json`: a 412 by 823 phone
screen and simulated slow 4G (150 ms round trip, 1.6 Mbps, CPU slowed 4x).

| Route | Path |
| --- | --- |
| Website | App `/?presentation=website` |
| App, signed out | App `/home/login?presentation=pwa` |
| Hub, signed out | Hub `/` |

The App routes name their presentation because on localhost a phone's user agent opens the App.

`scripts/quality/lighthouse-report.mjs` writes each job's summary and a `cold-runs.json` artifact.
They list every run with its commit, Chrome version, benchmark index, CPU and network settings,
and each route's median and range for LCP, total blocking time and layout shift beside
`scripts/data/lighthouse-mobile-baseline.json`. A median above its warning line, or a run with no
LCP sample, raises a warning annotation; the run stays green.

### Rerun the comparison

Dispatch the workflow on the branch or commit you want to compare, then read the two mobile job
summaries. Runs on one ref cancel each other, so start the next one after the last finishes.

```bash
gh workflow run lighthouse-weekly.yml --repo greenpill-dev-guild/green-goods --ref <branch>
gh run download <run-id> --repo greenpill-dev-guild/green-goods --pattern 'lighthouse-*-mobile-weekly' --dir /tmp/lighthouse-runs/<run-id>
```

Locally, `bun run browser lighthouse --app app --profile mobile` builds and collects, and
`node scripts/quality/lighthouse-report.mjs --app app --profile mobile` prints the comparison.
A local machine is not the runner the baseline came from, so compare local runs with each other.

### Reset the baseline

The warning lines come from repeated runs on GitHub's runners. Dispatch the workflow three times
on one commit without a slowdown, download each run's mobile artifacts as above, and build the
baseline from every record:

```bash
node scripts/quality/lighthouse-report.mjs baseline /tmp/lighthouse-runs/*/*/cold-runs.json --out scripts/data/lighthouse-mobile-baseline.json
```

The command refuses runs with mixed settings or a missing sample. Each week is judged on a
route's median of three runs, so the warning line comes from the medians of the baseline's
dispatches: a route warns when its median passes the slowest of them by 20%, or by a floor of
250 ms for LCP, 100 ms for total blocking time or 0.02 for layout shift, whichever is larger.
One slow run in a dispatch moves neither that median nor the line.

### Check that a slowdown warns

A controlled slowdown replaces the mobile profile's CPU multiplier for one dispatch:

```bash
gh workflow run lighthouse-weekly.yml --repo greenpill-dev-guild/green-goods --ref <branch> -f cpu_slowdown_multiplier=8
```

A route warns when its median passes its line, and the summary says the runs used other
settings than the baseline. A CPU slowdown moves total blocking time most. Lighthouse simulates
LCP mostly from the network, so a route can stay under its LCP line, and a route whose blocking
time is near zero, like the signed-out Hub, may not warn at all. The report's tests cover every
line, including the ones a CPU slowdown does not reach.

## Controlled release rehearsals

From the repository root, run the Agent API, issuer, voucher award and Hats jar cases by catalog ID.

```sh
bun --no-env-file run playwright test --config tests/production-qa/playwright.controlled.config.ts
```

Use `--grep ROLL-007` to select an individual case. The Agent cases use a loopback API and disposable SQLite data. Record these results as controlled evidence. Live results come from the corresponding environment's suite.

For the controlled ROLL-005 through ROLL-007 checks, set `GREEN_GOODS_QA_COOKIE_JAR_CHECKOUT` to the cookie-jar checkout containing the revision in `jar-migration.controlled.ts`, with its Foundry dependencies installed. ROLL-007 also needs the reviewed `GARDEN_FLEET_PACKET` readable by Foundry and the matching Arbitrum archive endpoint in `TAS_HATS_RPC_URL`. Supply the reviewed role candidates in `GARDEN_HATS_ACTORS` to verify each garden’s administration and yield routing. The fleet rehearsal executes on an in-memory fork. A missing packet leaves the case Blocked after the pair rollback and retry check. ROLL-007 compiles the contracts package first, so run `git submodule update --init --recursive` in a fresh worktree. Without the submodules the case fails to compile instead of stopping Blocked.

### Read-only QA follow-up

Run the fifteen controlled checks for the remaining App, Hub, website, Docs and QA recorder cases:

```sh
bun --no-env-file run playwright test --config tests/production-qa/playwright.controlled.config.ts --grep '\b(ADM-012|ADM-218|ADM-220|PWA-077|PWA-103|PWA-163|PWA-026|PWA-143|PUB-012|PUB-042|PUB-050|QA-004|DOCS-011|DOCS-034|DOCS-035) '
```

The runner uses isolated component, API and tooling tests. A pass confirms those checks only.
Keep live verdicts separate. These cases still need the following evidence:

| Cases | Remaining verification |
| --- | --- |
| ADM-012 | Approve or decline one pending work, then read the decision as the gardener after a reload. Check Approve and Reject are on screen without scrolling at 1084x637; no local check covers that. |
| PWA-077 | Submit one work with a real photo and a recorded audio note. Find it pending in the garden's Work tab, in Your Work and in the Hub. The Lane B case attaches no media. |
| PWA-103 | Decline a waiting ask with a reason, after seeing an empty reason refused. Read the reason as the requester, and as another gardener see the promise still open. The Lane B case checks none of these three. |
| ADM-218, ADM-220 | Compare protocol and non-team accounts, missing factory behavior and gardens with and without a paying Safe. Discard drafts before creation. |
| PWA-163 | Switch gardens in the installed App, compare member and steward tabs and check the outstanding booking against History. |
| PWA-026, PWA-143 | Use a controlled wallet and test service with separate approvals for any write. Verify network refusal, reconnect, changed terms and recovery. |
| PUB-012 | Verify the actual wallet prompt on the wrong network and cancellation without a payment. The component and network guard run separately here. |
| PUB-042 | Confirm a real signup on an approved test list. The controlled provider never contacts a mailing list. |
| PUB-050 | Try a phone browser, Brave and an installed app. Verify the OS opens the intended destination. |
| DOCS-011 | Record both [onboarding paths](../docs/docs/builders/getting-started.mdx) on fresh checkouts. The connected stack needs Docker, indexer access and the team vault. |
| DOCS-034, DOCS-035 | Confirm the review branch with an authorized editor. Reopen, preview and restore a disposable edit. Check signed-out denial and recovery after an interrupted save. |
| QA-004 | Use an allowlisted reader and a named private run to verify the recorded revision, builds, rollout separation and retired history. |

## Write cases

Lane B's live write cases are the `*.writes.ts` files in `tests/production-qa`, run with `playwright.writes.config.ts`. A write case sets `test.use({ writes: true })` and calls `qa.authorizeWrite` before its first upload or broadcast. Without Afo's approval file, the claim ledger and a job id, it is Blocked. Approvals are single-use, so a case must fail on the product, never on its own timing, its cleanup or a path nobody had walked. Every new write case uses the helpers in `tests/fixtures/qa-write-safety.ts`. A step that makes a record a case needs is a fixture step, titled with its `QA-FIXTURE-<ID>`. The writes config runs every selected fixture step before any selected case, whatever the files' names, so a case and its fixture can share one run and its job. Select both with `--grep`; a run selects nothing it does not name.

**Walk the read-only preview first.** Each live case has a read-only preview in the same file: a `QA-*` case that walks the same screens without writing. Before `qa.authorizeWrite`, the live case asks whether that preview passed in this job, and is Blocked if it did not:

```ts
const preview = previewVerdict("QA-BADGE-FEEDBACK", profile.evidenceDir);
if (!preview.passed) blocked(preview.reason ?? "its preview did not pass");
```

The gate reads the preview's receipt for the run's `GREEN_GOODS_QA_JOB`, so the preview's final verdict counts, including its teardown checks; pass `{ environment }` to require the same environment as well. Run the previews before the live cases, in the same job and evidence folder. The write config runs one worker in file order, so previews placed first run first; otherwise run `--grep '^QA-'` before the live pass.

**Wait for the indexer instead of looking once.** After a write, check what the indexer shows with `untilIndexed`. It reloads the page and looks again until the check passes or five minutes pass, then fails with what the last look saw:

```ts
await untilIndexed(
  app,
  async (page) => {
    await expect(page.getByText("Taken up", { exact: true })).toBeVisible({ timeout: 5_000 });
  },
  { label: "the taken-up promise" }
);
```

Keep the check short: one look at the page as it stands. The App and the Hub can show a saved reading again after a reload until it goes stale. When the case needs a fresh read, pass `beforeReload` to drop it (`forgetQueueReading` in `qa-injection-device.ts` does this for the commitment queue).

**Restore what the case changes.** A case that changes a setting in order to test it wraps the change in `withRestore`:

```ts
await withRestore({
  name: "open joining",
  read: () => readOpenJoining(garden),
  change: () => toggleOpenJoining(hub),
  restore: (original) => setOpenJoining(hub, original),
  verify: async (changed) => {
    // the case's checks on the changed setting
  },
});
```

It reads the setting first, makes the change and runs the checks. Whenever the change landed it then restores the original, even when a check failed or the change threw after it reached the chain. Whether the change landed is read again, not assumed, so a change that never landed costs no restore. The restore is a write too, so the case's approval must cover it. A restore that fails or leaves another value fails the case, and the case's own failure is kept in the message.

The QA signer (`tests/fixtures/qa-signer.ts`) keeps each account's next nonce and sends from one account in turn, so a second send right after a first never reuses the nonce a lagging node still reports.

The case's receipt carries what the helpers did as `writeSafety`: each wait for the indexer, each restore with its original, changed and restored values, and the preview decision. It also names the job.

## Injected state for deployed reads

A deployed read case that is Blocked only because the indexer holds no record in the state it needs can run against that state. Set `GREEN_GOODS_QA_INJECT=1` with the usual private profile and select a case that has a scenario by ID. A read case without one runs against the deployed indexer as usual, and its test report notes that no scenario applied.

```sh
GREEN_GOODS_QA_INJECT=1 bun --no-env-file run playwright test --config tests/production-qa/playwright.config.ts --grep 'ADM-141'
```

The case's scenario changes named fields on real QA records, or copies a real record with a new key. Scenarios live in registries: each `tests/production-qa/qa-scenarios*.ts` file exports one or more records of scenario builders keyed by case ID, each named `<NAME>_SCENARIOS`. Scenarios whose missing state lives in EAS attestations or contract reads go in `qa-scenarios-eas.ts` or `qa-scenarios-chain.ts`, and the matching handler in `tests/fixtures/qa-injection-eas.ts` or `qa-injection-chain.ts` answers those requests from the scenario's `extensions`.

To add scenarios, add a `tests/production-qa/qa-scenarios-<name>.ts` that exports `<NAME>_SCENARIOS`. No other file changes: `qa-test.ts` finds every `qa-scenarios*.ts` file and merges its `_SCENARIOS` exports (`tests/fixtures/qa-registries.ts`). A case ID that two registries claim stops the suite, and the error names both. A handler for a new kind of request is found the same way: a `tests/fixtures/qa-injection-<name>.ts` that exports it under a name ending in `Handler`.

`tests/fixtures/qa-injection.ts` applies the scenario to every indexer query the page and the test send. Each query's filters, ordering and limit are re-applied, so the answer is the one the indexer would give if it held that state. The deployed build, chain reads and all other records stay real. A query the injector cannot answer faithfully, or a scenario it cannot build, fails the case rather than guessing. The receipt carries `injectedState`, and a pass needs the page itself to have received injected answers, or rows written to the device that the case then saw it show. Record the verdict as proof of the build's behaviour on that state, separately from the live-data verdict. Write cases never use injected state.

Some cases need state that lives only on the device, such as work queued for upload, a creation queued offline or an act that gave up. Their specs write that state into the page's own job queue with `tests/fixtures/qa-injection-device.ts`, once the app has created its database. The rows use the queue's own types, and none can send: work carries no upload consent, a creation waits for Send Now, and an act that gave up is skipped by the background send. The App and the Hub keep their last reading of the queue across a reload, so the spec also clears that saved reading before it reloads. Their scenarios are in `qa-scenarios-device.ts`, or in `qa-scenarios.ts` when the case also needs indexer records.

## Deployed Hats rollout checks

Set `GREEN_GOODS_QA_CONFIG` to the absolute path of the private beta or production QA profile for the environment you want to check. Use its designated garden, steward and gardener. Run the following command from the repository root.

```sh
bun --no-env-file run playwright test --config tests/production-qa/playwright.lane-c.config.ts --grep 'ROLL-00[56]'
```

For the deployed ROLL-005 and ROLL-006 unsigned checks, set `GREEN_GOODS_QA_HATS_REVIEW_BLOCK` to the reviewed Arbitrum block. Set `TAS_HATS_RPC_URL` to an Arbitrum archive endpoint that retains state at that block and supports `eth_simulateV1`. The tests use the public Arbitrum endpoint by default. Unavailable historical state or simulation support leaves the case Blocked. ROLL-006 also needs the separate owner address in `GREEN_GOODS_QA_HATS_OWNER`.

## Further reading

- [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- [`E2E_TEST_GUIDE.md`](./E2E_TEST_GUIDE.md)
- [`TESTING_GUIDE.md`](./TESTING_GUIDE.md)
- [Builder guide: Testing](../docs/docs/builders/testing/index.mdx)
