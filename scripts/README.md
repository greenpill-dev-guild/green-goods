# `scripts/`

Repo-level scripts, organized by purpose. The inventory records executable callers, helpers reached through those callers, and retained manual tools whose ownership needs to remain explicit. New scripts must meet the durable-caller policy in [AGENTS.md](../AGENTS.md#scripts); a manual command in this inventory does not establish a durable caller.

## Layout

```text
scripts/
├── dev/            local dev workflow (setup, doctor, stack, smoke, e2e, seed)
├── mcp/            project-scoped MCP server launchers
├── quality/        CI gates / consistency checks
├── design/         design system enforcement
├── docs/           deterministic documentation projections
├── contracts/      contract audits + deploy verification
├── ops/            chain ops, release artifact uploads, Actions cache upkeep
├── agents/         durable agent query surfaces used by routines / skills
├── harness/        skill + planning helpers
├── postinstall/    bun/npm postinstall shims
├── lib/            shared helpers used by other scripts
└── data/           data files (baselines, fixtures) consumed by scripts
```

## Development interface

Follow [ONBOARDING.md](../ONBOARDING.md) for public or team setup. Run commands here from the
repository root. `bun run dev` starts local services on live Arbitrum. Mode arguments select
`local`, `full`, `fork`, `web`, `prod`, or `prod-mirror`; service arguments start only those services.
`bun run dev:health -- <mode>` checks prerequisites; `bun run dev:smoke -- <mode>` checks running
services. Both default to `local`. Use `--help` for diagnostic flags and advanced health profiles.
Ctrl-C releases this session's services. Explicit stop requires its existing owner identity;
indexed database volumes survive either shutdown path.

The [command inventory](../docs/docs/builders/packages/commands.mdx) is generated from all
workspace manifests by `node scripts/docs/generate.mjs`. The table below records callers and purpose.

## Command migration

Old names in this table are historical labels, not runnable examples.

| Retired command | Replacement from repository root |
|---|---|
| `setup:host`, `setup:isolated`, `setup:cloud` | `npm run setup -- --profile <profile>` |
| `setup:doctor`, `dev:doctor` | `bun run dev:health` |
| `dev:<mode>`, `dev:<service>`, `dev:stack` | `bun run dev -- <mode-or-services>` |
| `dev:prod:mirror` | `bun run dev -- prod-mirror` |
| Mode-specific health/smoke aliases | `bun run dev:health -- <mode>`, `bun run dev:smoke -- <mode>` |
| `dev:stop`, `dev:stack:stop` | `bun run dev -- stop` (existing owner identity required) |
| `dev:clean:dry` | `bun run dev:clean -- --dry-run` |
| `env:validate` | `bun run env:check` |
| `env:bootstrap` | `npm run setup -- --profile isolated` for a missing baseline |
| Indexer `dev:manual`, `test:full`, `stop` | Package `dev`, `test`, `db:down` |
| Hub `build:deploy`, `test:all`, `test:legacy`, `test:views:hub-detail` | Package `build`, `test` (optionally a test path) |
| Docs `start` | `bun run --cwd docs dev` |
| Root and contract-package operational aliases | `bun run contracts -- <command> <target> --network <network> --mode <mode>`; see the generated mapping for operation-specific arguments |
| Root package forwarding aliases (`build:client`, `test:admin`, etc.) | `bun run --cwd packages/<package> <command>` |
| Contract fork-shard aliases | `bun run --cwd packages/contracts test:shard run <shard>` |
| Contract E2E mode aliases | `bun run --cwd packages/contracts test:e2e <mode>` |
| `docs:audit:ci`, `docs:audit:readme` | `node docs/scripts/docs-audit.mjs --ci`, `node docs/scripts/docs-audit.mjs --strict-readme` |
| `upload:action-images:dry-run` | `APP_ENV=development bun scripts/ops/upload-action-images.ts --dry-run` |
| Root and contract-package steward-relabel dry/broadcast commands | Completed operation; execution evidence remains historical |

## Contract operations

`bun run contracts -- release hats-delegation --mode plan --safe-nonce <n> --output <private-directory>`
prepares the PRD-615 implementation deployment, governance schedule and execution as three
ordinary Safe calls. It requires a clean committed revision and matching production artifacts.
The command never signs or broadcasts. `--mode preflight` checks the production artifact;
`--mode verify --plan <private-plan>` checks activation state, with receipt verification separate.

`bun run contracts -- help` lists operations; command-specific help lists supported arguments.
The [operational reference and migration table](../docs/docs/builders/packages/contract-operations.mdx)
are generated from the package-owned CLI definitions. Network and execution mode are explicit for
deployments, upgrades, migrations, and repairs. Use `--explain --json` to inspect resolution without
loading credentials or contacting services. The operation retains its mandatory checks and signer
policy. Release sessions still use the existing release operator.

The passkey recovery executor uses `deploy passkey-recovery-executor` and
`verify passkey-recovery-executor` on Arbitrum. The standalone plan pins the Kernel 0.3.3
implementation and WebAuthn validator bytecode. Use `--mode plan --sender <public-address>
--expected-nonce <nonce>` and then `--mode simulate` against the same RPC (an isolated fork for
rehearsal). Verification checks the finalized CREATE, exact runtime and immutable account profile
before recording `deployments/42161-passkey-recovery-executor.json`. Deploying this module does
not install it on accounts or enroll recovery wallets.

The reward payer (`RewardPayer.sol`, PRD-1556) uses the same standalone flow:
`deploy reward-payer` and `verify reward-payer`, with the same modes, plan, simulation, broadcast
journal and reconciliation. On `localhost` the node signs (`--unlocked`), so no key material is
used. Verification persists `packages/contracts/deployments/<chainId>-reward-payer.json` after
checking the CREATE transaction, runtime hash and a `shareIdOf` probe. It also records
`rewardPayer` and `rewardPayerDeployBlock` in `<chainId>-latest.json`, which the app reads to offer
and pay USDC reward parts. It refuses to overwrite a different value there.

The standalone reporting guard uses `deploy single-attestation-policy` on `localhost`, `sepolia`,
or `arbitrum`. Run `--mode preflight` to compile production bytecode without RPC, then
`--mode plan --sender <public-address> --expected-nonce <nonce>` to write a reviewed plan under
`packages/contracts/.generated/runtime/`. Run `--mode simulate` against that plan. An authorized
operator may run `--mode broadcast --expected-nonce <same-nonce>` with the existing
`green-goods-deployer` keystore; deployment sources must be committed and unchanged. Broadcast
keeps a pending journal before sending, so an interrupted or uncertain result must be reconciled
with `verify single-attestation-policy --network <network> [--receipt <transaction-hash>]`.
Verification persists `packages/contracts/deployments/<chainId>-single-attestation-policy.json`
only after checking the CREATE transaction, successful receipt, production runtime hash, and policy
module ABI. It does not modify core deployment artifacts or enable delegated reporting. Add
`--publish-source` on `sepolia` or `arbitrum` to submit the source of the deployment it has just
verified to the network's explorer. That step needs `ETHERSCAN_API_KEY` from the root `.env`, uses
no signer, sends no transaction, and is safe to repeat. The separate
`verify reporting-kernel --network arbitrum --mode simulate` command owns the real-fork
compatibility gate.

The voucher endpoint preparation path is `bun run contracts -- release vouchers --mode preflight`.
Its handler is `packages/contracts/script/deploy/voucher-release.ts`, with public draft inputs in
`packages/contracts/config/voucher-pilot-release.json`. Preflight compiles exact production artifacts
and reports missing inputs without RPC. After the public inputs and sources are committed, `--mode plan`
writes eleven nonce-bound paused deployment boundaries to `.generated/voucher-release/`.
`--mode simulate --plan .generated/voucher-release/<release-id>.plan.json` rehearses them on owned
Arbitrum/Gnosis forks using configured RPCs; Gnosis requires explicit `GNOSIS_RPC_URL`. These modes
perform no live broadcasts, Safe creation, issuer approvals or activation, and do not promote
canonical deployment or dependent app/indexer configuration. The full live pilot also needs the
published CLC pool preparation and separate activation operations described below.

For the three Gnosis voucher go-live implementations, run
`bun run contracts -- release voucher-endpoints --mode simulate` from `packages/contracts`.
It checks the six canonical TAS receipts, builds the exact production runtimes, and rehearses
nonces 37 through 39 on a Gnosis fork. At the same commit, `--mode broadcast` uses the rehearsal
and the operator's `green-goods-deployer` keystore. `--mode verify` checks the receipts and writes
`deployments/100-voucher-endpoint-implementations.json`. Use `--receipt <hash>` in verify mode to
recover a pending CREATE whose submission hash was unavailable. Safe scheduling and execution
remain separate.

The steward Safe preparation path is
`bun run contracts -- release steward-safe --mode preflight`, handled by
`packages/contracts/script/deploy/steward-safe-release.ts`. Its public draft is
`packages/contracts/config/steward-safe-release.json`. Preflight reports missing inputs without RPC.
With committed sources and complete inputs, `--mode plan` binds two CREATE deployments and separate
HatsModule-owner observer-registration calldata; `--mode simulate --plan
.generated/steward-safe/<release-id>.plan.json` rehearses deployments on owned Arbitrum/Gnosis forks.
Version 1 retains the existing source publisher and Gnosis Safe. Version 2 also creates a native
Arbitrum Safe through `StewardSafePublisher`; its source root and salt are pinned in `sourceSafe`.
Both Safes use a locked Hats Signer Gate v2 and a dedicated endpoint-owned signer Hat. The threshold
is one signature with one reconciled steward, two with two or more. With zero valid stewards,
spending is blocked. Version 2 forbids a bootstrap signer. The family draft is
`config/aiyeloja-steward-safe-release.json`; it retains the existing Green Goods pool/reserve Safe.
These preparation modes do not broadcast, register an observer, deliver Hats or activate authority.
The source HatsModule must already support its observer hook before registration.

Run `bun run contracts -- release steward-safe-execution --help` for dual-Safe execution options. The handler is
`packages/contracts/script/deploy/steward-safe-execution.ts`. Every mode requires `--manifest`,
`--plan` and `--rehearsal` from the same committed source revision. Generated JSON belongs in
`.generated/steward-safe/`; no secrets or private roster evidence belongs in Git.

| Mode | Additional inputs and result |
|---|---|
| `prepare` | `--target-chain arbitrum\|gnosis --max-fee-wei N --max-cost-wei N --output <execution.json>`; estimates the exact CREATE and writes a one-hour gas/fee envelope |
| `broadcast` | `--envelope <execution.json>`; sends one zero-value CREATE through the fixed deployer keystore after live nonce, constructor, balance and budget checks |
| `adopt` | `--envelope <execution.json> --receipt <hash>`; verifies the canonical transaction and exact rehearsed runtime, guard, modules, locked gate, threshold and roster at the receipt block |
| `activation` | `--output <activation.json>` and optional `--roster <roster.json>`; verifies source authority and exports observer registration plus initial refresh calldata without sending |
| `verify` | `--output <readback.json>` and optional `--roster <roster.json>`; checks current owners, valid signers, thresholds, source/dispatched/destination revisions and fuel; exits nonzero while coordination is pending |

The private roster format is `{ "garden": "0x…", "stewardHat": "…", "accounts": ["0x…"] }`.
It refines readiness checks; canonical HatsModule authority still decides membership. Neither a
manifest roster nor a fork proves control of a signer account on either chain.
An exclusive journal is persisted before each send. If submission is ambiguous or its receipt is
pending, retain the envelope and use `adopt`; never delete the journal to retry. Expired envelopes
can still adopt their exact receipts. A changed nonce or next Hats root requires a refreshed,
committed manifest and new rehearsal. Deployment and coordination proof do not grant issuer,
earned-reward, reserve or booking authority; those remain separately reviewed activation calls.
Before either CREATE, execution rechecks both chains: an absent peer must retain its nonce, next
Hats root and successful constructor estimate; an existing peer must match the exact rehearsal.
Reserve both deployer nonces until the pair is verified. If one peer is already deployed, its
immutable address binding must be preserved; do not rewrite half of a deployed plan.

Role hooks refresh canonical changes and automatically dispatch when the publisher has enough native
transport fuel. Fund that Arbitrum address only for CCIP fees; it has no withdrawal or arbitrary
spending path. No fuel, quoting failure or send failure restores a revoked source role. Anyone can
retry with `syncSteward(account)`, or pay exactly `quoteSteward(account)` to
`dispatchSteward(account)`. Initial existing stewards need one refresh after observer registration.
The receiver reconciles owners after authenticated CCIP delivery; failed cleanup can be retried
with `reconcile(account)`.
The native publisher also reconciles its Safe during the same source hook. Native signatures read
current canonical authority and explicitly deny a revoked, remapped or unavailable role even if
cleanup fails; `reconcileSource(account)` retries cleanup. Gnosis revocation takes effect when
delivered. Source changes outside HatsModule hooks require refreshing the affected account.
Before granting value authority, verify the complete roster and two usable signers on both chains.

Published CLC preparation is `bun run contracts -- release clc --mode preflight`, handled by
`packages/contracts/script/deploy/clc-release.ts` with `config/clc-pilot-release.json`.
With committed inputs, `--mode plan` prepares two issuer-controlled upgrade timelocks and eight
atomically initialized factory proxies. Tokens start with zero supply; the shared pool starts
empty, with no registered tokens or allowances. Configuration and issuance are separate review
drafts. `--mode simulate --plan .generated/clc-release/<release-id>.plan.json` checks the pinned
Gnosis dependencies, Safes, exact deployments and empty post-state on an owned fork. It does not
mint, deposit, approve, configure assets or activate transport. The Green Goods Safe controls its
issuer reserve and the shared pool; Tech and Sun retains its separate issuer authority.

Existing source upgrades use `bun run contracts -- release source-upgrades --mode preflight`,
handled by `packages/contracts/script/deploy/source-upgrade-release.ts` with
`config/source-upgrade-release.json`. `--mode plan` prepares linked production libraries and
implementations plus separate owner-Safe pause/upgrade calls for the actual Pooling proxy and
optional Settlement proxy. `--mode simulate --plan
.generated/source-upgrades/<release-id>.plan.json` rehearses those calls on an owned Arbitrum
fork, preserving the checked state and ending paused. Local owner impersonation proves no Safe
signature. This operation does not replace `upgrade hats-module` or the existing integration-only
`upgrade commitment-pooling` operation.

Source execution adds `--mode prepare-execution` with the exact `--plan`, `--rehearsal`, committed
`--safe-pins` JSON and explicit `--other-reserved-wei`. It binds full compiler jobs, constructor
immutables, gas limits, canonical Safe/source state and the shared Arbitrum budget. Safe outer gas
limits are conservative maxima, not estimates containing real owner signatures. `--mode broadcast`
requires that plan, rehearsal and `--envelope`, plus one `--step` and `--expected-nonce`; it submits
only that CREATE through the fixed operator keystore. The signer must match the approved deployer.

For the four original owner-Safe calls, use `--mode export-safe` at the next boundary, obtain the
normal owner signatures externally, then `--mode adopt --receipt <transaction-hash>` with the same
execution inputs. Adoption never sends. The fixed chain journal preserves paid attempts and
pending intent; uncertain submission blocks automatic retry. Only explicit receipt adoption with
`--recover-lock` can recover a dead process's original lock. A surviving recovery guard requires
operator resolution. Do not delete or reset the shared journal to replan. These modes leave the
source proxies paused with their original owner and do not configure issuers or activate routes.

A manifest that pins `authority.accessManager`, such as
`config/source-upgrade-pooling-work-cap.json`, plans a Pooling-only upgrade through the AccessManager
that owns the proxy; pass it with `--manifest` on every mode. Its `pooling.libraries` pins the live
libraries, and the plan deploys only those whose exact runtime changed, then the implementation.
Nothing pauses. The deployer's CREATEs use `prepare-execution` and `broadcast-creates` as above, with
a journal named by release, so the shared paused journal neither blocks nor absorbs them. The
Safe then signs two direct calls to the AccessManager: `schedule(proxy, upgradeTo(new), 0)`, and once
the role's delay has passed and before the schedule expires, `execute(proxy, upgradeTo(new))`.
`--mode simulate` and `--mode simulate-safe-batch` rehearse both on an owned fork, the second through
`execTransaction` with on-fork owner approvals. `--mode export-safe-batch` reads the chain and
exports whichever boundary is due at the live Safe nonce, with a Transaction Builder file;
`--mode adopt-safe-batch --batch <export> --receipt <hash>` verifies the mined boundary, whoever
relayed it, and the state it must leave.

`bun run contracts -- release pilot --mode preflight` reports the combined public input inventory
offline. `--mode plan` requires `--source-upgrades-plan`, `--steward-safe-plan`, `--vouchers-plan`
and `--clc-plan`, each pointing into its component's generated directory. The handler
`packages/contracts/script/deploy/live-pilot-package.ts` validates all four plans, current committed
inputs and production artifacts, then writes `.generated/live-pilot/<release-id>.package.json`.
Every stage is review-only and the package reports `executionReady: false`. It has no compound
simulation or broadcast mode. The source Pooling upgrade and protocol readback must precede
VoucherRedemption initialization. Stop there and refreeze downstream nonces; owner transactions
can consume a deployment sender's nonce. Confirm all deployment-bound inputs before sending any
transaction, since changing them changes plan hashes and can change predicted addresses.

Tech and Sun signer identities can remain pending during preparation. Live issuer capacity,
terms references, source authorities, member signing/funding, transport delivery and explicit
activation authorization remain separate gates. A twenty-unit issuance ceiling is an operator
budget, not a hard cap enforced by the published token. Pool holding caps must leave incoming
swap headroom before activation. The 48-hour timelocks govern later upgrades; they impose no
waiting period on fresh construction or initial configuration.

## Inventory

### `dev/` — local dev workflow
| Script | Caller | Purpose |
|---|---|---|
| `browser.js` | `bun run browser` | Dispatch E2E presets, route proof, and Lighthouse commands through their existing runners |
| `test.js` | `bun run test` | Select the root test scope and forward package suites through Turbo, with explicit cache mode |
| `package-commands.mjs` | Root/package format, package typecheck/test, and Indexer dev/docker scripts | Resolve package commands and preserve their test leases, environment, and toolchain wrappers |
| `setup.js` | `npm run setup -- --profile host`, `npm run setup -- --profile isolated`, `npm run setup -- --profile cloud` | First-clone and workspace setup; checks deps, bootstraps Bun when allowed, installs dependencies, and handles host/isolated/cloud env posture |
| `clean.js` | `bun run dev:clean`, `bun run dev:clean -- --dry-run` | Remove disposable build/test/cache artifacts from the current checkout only; never stops services, removes dependencies, touches env files, or inspects sibling worktrees |
| `doctor.js` | `bun run dev:health -- <mode>` | Non-mutating readiness check (ports, tools, env, profiles), including warning-only personal skill availability and effective worktree pre-push chain diagnostics |
| `env-sync.js` | `bun run env:sync` | Run `op inject` against `env.schema` to materialize `.env`; refuses a schema the inject step would trip on |
| `env-check.js` | `bun run env:check`, called from `doctor.js` | Validate `.env` has every key `env.schema` marks `@required-in` the profile (`dev` by default), non-empty |
| `openfort-keys.mjs` | `bun run openfort:keys` (a person runs it in their own terminal) | Store the Openfort keys for email sign-in: hidden prompts, then the "Green Goods" 1Password vault, `env:sync` for the root `.env`, the two public keys on the App and Hub Vercel projects (production and staging), and all five staged on the Fly agent, the project secret key among them. Never prints a value; values travel only through stdin and request bodies |
| `node-cli.js` | `packages/app dev`, `packages/hub dev`, `packages/shared storybook`, `docs dev` | Run local JS dev CLIs under real system Node instead of Bun's injected `node` shim |
| `remove-public-sourcemaps.js` | `packages/app build`, `packages/hub build` | Remove emitted `.map` files after source-map processing so Vercel does not publish browser source maps |
| `stack.js` | `bun run dev -- <mode>`, `bun run dev -- stop` | Start/stop PM2 groups; default local services against live Arbitrum, explicit fork mode, optional full browser tools, Docker preflight, early exit detection, automatic QA smoke, polling-backed app HMR (`VITE_USE_POLLING=false` opts out), and loopback-only app and hub servers (`GREEN_GOODS_DEV_LAN=true` opens them to the local network). Refuses to reuse a running service started with different chain, API, network or service worker settings |
| `smoke.js` | `bun run dev:smoke` | Select the existing read-only smoke by shared launch mode and forward diagnostic arguments |
| `dev-modes.test.mjs`, `setup-env.test.mjs` | `bun run check --only validation-system-test` | Launcher argument, mode overlay, public baseline, and environment preservation regression fixtures |
| `smoke-web.js` | `bun run dev:smoke -- web` | Verify app/hub/docs/storybook respond on local ports |
| `smoke-full.js` | `smoke.js` local/full/fork modes | Verify local services (full adds docs and Storybook), completed Arbitrum replay with gardens and bounded lag, live Arbitrum chain id `42161`, deployed bytecode, and indexer lag against live head (fork smoke explicitly checks Anvil and funded wallets) |
| `smoke-prod.js` | `bun run dev:smoke -- prod`; auto-run by `bun run dev -- prod` and `bun run dev -- prod-mirror`; `--mode public` in `.github/workflows/deploy-smoke.yml` | Verify local browser surfaces plus read-only production agent health, the agent's browser-origin allowlist (every expected origin allowed, an unlisted one refused), Arbitrum RPC, contract bytecode, production/local indexer health, and indexer lag. `--mode public` checks the deployed App, Hub and Docs sites instead of local surfaces and probes nothing on the machine |
| `tunnel.js` | `node scripts/dev/tunnel.js`, `ecosystem.config.cjs` | Cloudflared tunnel(s) for app + hub device testing. Spawns one tunnel per `--port` arg (defaults to app 3001 + hub 3002); writes `.tunnel-url` (app) and `.tunnel-url-hub` (hub) |
| `open-urls.sh` | `ecosystem.config.cjs` (PM2 app) | Wait on dev ports, open Brave to localhost URLs |
| `test-e2e.js` | `bun run browser e2e --preset all` | Qualified `passkey`, `explore --seed <integer>`, and `pwa-preview` presets additionally require complete fresh JSON proof with no retries or skips. Run Playwright with owned App/Hub test servers on Sepolia; refuse occupied ports and let Playwright clean up its own processes. The `passkey` preset also owns the Agent's loopback reporting driver on port 3016. The `ui` and `fork` presets use explicitly started services; `fork` leaves Anvil lifecycle to its fixture and cannot mix with owned Sepolia projects. |
| `ci-local.js` | `bun run check` | Selector-driven local executor with change-aware plans, fail-fast stopping, explicit blocked/canceled results, and opt-in exact passing receipts. A push plan lists the builds, Storybook build, browser presets and whole suites it leaves to PR CI. Final diagnostics preserve the first failure, selected scope, unrun checks, manual proof and lease blocks. A saturated host (1-minute load above 1.5× the host CPU count, sampled at the start and again when the deadline fires) suspends the push deadline, so it stops no check. One gate runs at a time per machine: a plan with 30 or more budgeted seconds of checks to run fresh (exact reused receipts and blocked checks do not count) first takes the gate slot in the machine's lease folder (`~/.cache/green-goods/leases`), naming the holder while it waits (waiters take turns in no fixed order), plans again if it waited, and gives up with exit 75 after `GREEN_GOODS_GATE_LEASE_TIMEOUT_SECONDS` (3600 by default); GitHub runners and a gate started by another gate's check skip it. SIGINT, SIGTERM and SIGHUP all cancel the running check before the gate exits. Clears the repository binding a git hook exports before any check runs, fails when a check changes the git config shared by all worktrees, and refuses publication intents while that config carries a test-fixture identity |
| `ci-local.test.mjs` | `bun run check --only validation-system-test`, CI Gate | Fixture coverage for local fail-fast, cancellation, blocking, the load-suspended deadline, and exact passing-receipt behavior |
| `playwright-setup.test.mjs` | Design CI guardrail tests | Exercise privileged installer timeout ownership, bounded retry/recovery, and caller timeout budgets |
| `verify-control.ts` | `bun scripts/dev/verify-control.ts launch\|doctor\|drive\|cleanup`, the `verify-green-goods` skill | Launches the app or Hub in Vite test mode on ports 3101 and 3102, checks it, drives Chromium with the strict Playwright mock backend and dev mock auth through ARIA-role steps, and stops only the process groups it started; evidence (transcripts, ARIA snapshots, screenshots) stays in `.cache/verify/<run>/` |
| `stack.test.mjs` | `bun run check --only validation-system-test` | Default service selection and startup failure/readiness behavior |
| `surface-leases.mjs` | `stack.js`, `doctor.js` | Coordinate port/service ownership, compatible reuse, stale-claim cleanup, and owner-only release for concurrent development sessions |
| `surface-leases.test.mjs` | `bun run check --only validation-system-test`, CI Gate | Deterministic coverage for claims, reuse, conflicts, stale-owner handling, and owner-only release |
| `test-lease.mjs` | `package-commands.mjs` (every package `test` script, so `bun run test` and the local gate's Turbo suites) | Machine-wide test lease: a package-wide run takes a slot in the machine's lease folder that every worktree shares, `~/.cache/green-goods/leases` (the dev machine mounts `.git` read-only, so the git common directory could not hold one), with one slot by default (override with `GREEN_GOODS_TEST_LEASE_SLOTS`), waits with a status line naming the holder, gives up with exit 75 after `GREEN_GOODS_TEST_LEASE_TIMEOUT_SECONDS` (900 by default), recovers slots whose process is gone, and sets `VITEST_MAX_WORKERS` from the holder's share. Holding its slot, a run waits up to five minutes for Vitest runs that hold none (a checkout from before the lease, or a run started outside the wrapper), naming them, then starts on half the machine. GitHub runners and focused runs skip it, while a local `CI=true` run takes it; an unwritable directory warns once and caps workers at half the machine. Covered by `package-commands.test.mjs` |

App startup prints one `[vite-watch]` line with the checkout, app root, watcher mode, polling state, and interval. For a stale-module report, pair that line with Vite's nearest `hmr update`, the browser's `[vite] connected` or disconnect message, and the canonical module response. Those signals distinguish a wrong checkout, a missed watcher event, a disconnected HMR client, and browser-only caching without adding another diagnostics layer.

### `mcp/` — project-scoped MCP server launchers
| Script | Caller | Purpose |
|---|---|---|
| `brave-devtools.mjs` | `.mcp.json` (`brave-devtools`) | Start the upstream DevTools MCP package against Brave only, with the repo's Node 22 toolchain, isolated browser profile, stable viewport, page-id routing, structured output, redacted network headers, localhost HTTPS support, WebMCP debugging category, WebMCP testing flags, external telemetry/CrUX opt-outs, and explicit rejection of Google Chrome, Chrome for Testing, Chromium, or Edge executable paths |

### `quality/` — CI gates and consistency
| Script | Caller | Purpose |
|---|---|---|
| `branch-name-policy.mjs` | Plan Hub, Codex dispatcher, Ship preflight, GitHub branch ruleset parity | Validate structural and semantic `<type>/<work-description>` branch naming without worker, issue, or lane-only identity |
| `branch-name-policy.test.mjs` | Supply Chain Guardrails | Fixture coverage for accepted work names and rejected worker, Linear-ID, lane-only, and malformed names |
| `check-codex-docs.js` | `bun run check --only codex-guidance` | Verify `AGENTS.md` ↔ `.codex/` ↔ `package.json` ↔ `codex.mdx` parity |
| `drift-check.mjs` | `bun run check --only drift` | Read-only drift classifier across guidance, plans, design, docs, ontology, cleanup readiness, and quality guardrails |
| `drift-check.test.mjs` | `bun run check --only review-guardrails-test` | Fixture tests for drift checker warning normalization, routing, and dirty-tree context |
| `check-guidance-links.mjs` | `bun run check --only guidance-links`, Supply Chain Guardrails | Guidance drift guard: links/scripts resolve, a link's `#fragment` names an anchor GitHub gives the target Markdown file (custom anchors and limits: `collectGitHubAnchors`), deleted commands and guides have no live consumers, changed fences have language tags, and the command banner remains aligned |
| `check-guidance-links.test.mjs` | `bun run check --only review-guardrails-test` | Fixture tests for deleted command/guide consumers, retirement notices, renames, fenced-language checks, and GitHub heading anchors and dead link fragments |
| `check-skill-behavior-contracts.mjs` | `bun run check --only skill-behavior`, `bun run check --only agentic-readiness`, Supply Chain Guardrails | Deterministic scenarios for architecture routing, research source authority and branch stopping, fact/decision persistence, frontier-round planning, map escalation, registry freshness, critical audit, module-seams review, contract-review, browser-proof, evidence, plan-lifecycle, and Ship-activation guidance contracts |
| `check-skill-behavior-contracts.test.mjs` | `bun run check --only review-guardrails-test`, Supply Chain Guardrails | Positive live-source coverage and negative mutations proving each critical guidance scenario fails closed |
| `check-immutable-plan-reports.mjs` | `bun run check --only immutable-plan-reports`, the push gate for `.plans/**/reports/` changes, Supply Chain Guardrails | Reject edits, deletions, and renames of existing dated Plan Hub reports; a correction or closure goes in the hub's `plan.todo.md`, the pull request or Linear |
| `check-immutable-plan-reports.test.mjs` | `bun run check --only review-guardrails-test` | Fixture tests for immutable dated report diff classification |
| `check-qa-id-ledger.mjs` | `bun run check --only qa-id-ledger`, Supply Chain Guardrails, `agent-guidance` validation check | Cross-revision guard for permanent Test IDs: ledger ids cannot disappear or repeat, catalog rows cannot disappear, previously issued ids cannot be reintroduced, and retired ids cannot become active again |
| `check-qa-id-ledger.test.mjs` | `bun run check --only review-guardrails-test` | Fixture tests for ledger removal/duplication, catalog removal/reintroduction/reactivation, valid retirement and append flows, malformed inputs, and a self-run against `HEAD` |
| `lighthouse-report.mjs` | `.github/workflows/lighthouse-weekly.yml` | Cold-load report for one Lighthouse Weekly job: every run with its commit, Chrome version, benchmark index, CPU and network settings in the job summary and `cold-runs.json`, and each route's median and range for LCP, total blocking time and layout shift beside `scripts/data/lighthouse-mobile-baseline.json`. A median past its warning line or a run with no LCP sample prints a warning annotation; the exit code stays 0. `baseline` builds that file from the records of repeated runs and refuses mixed settings or a missing sample |
| `lighthouse-report.test.mjs` | `.github/workflows/lighthouse-weekly.yml`, Supply Chain Guardrails | Fixture tests for the report: run records and their settings, grouping by requested route, median and range, the warning line, a controlled slowdown, a missing LCP sample, the summary and the command |
| `lint-linear-issue.test.mjs` | `bun run check --only review-guardrails-test` | Fixture tests for the `.claude/scripts/lint-linear-issue.sh` PreToolUse gate: accepted shapes (including generated plan mirrors), every rejecting rule with its reason, and the property-only/patch calls it must ignore |
| `check-source-structure.js` | `bun run check --only source-structure` | Source placement, app naming, hook/shared-import layering, import seams (Hub and App reach Shared through declared leaves in every file, tests and stories included, and Shared avoids its own high-fanout barrels), changed-file dead exports, file-size limits, an Agent entry file (`packages/agent/src/index.ts`) that registers no route and reads no request, and shrinking baseline policy |
| `check-source-structure.test.mjs` | `bun run check --only validation-system-test` | Fixture coverage for placement, naming, layering, dead-export exclusions, staged modules, exact baseline shrinkage, and main promotion of unchanged accepted source without relaxing caps |
| `check-staged-modules.mjs` | `bun run check --only staged-modules`, validation selector | Keep deferred Card Endow modules marked and isolated from live App imports |
| `check-staged-modules.test.mjs` | `bun run check --only validation-system-test` | Positive and fail-closed fixtures for the staged-module boundary |
| `check-bundle-budget.mjs` | App and Hub `Lint And Build` jobs | Holds each app's total shipped JavaScript and CSS (raw and gzip) to `scripts/data/bundle-budget.json`, failing growth past the file's margin (5%); `--write` records a new measurement. Per-entry, per-route and offline-shell ceilings stay with the App's `check:pwa-precache` |
| `check-bundle-budget.test.mjs` | App and Hub `Lint And Build` jobs | Fixture tests for the bundle budget: what counts as shipped, the margin, a missing or roomy budget, `--write`, and bad arguments |
| `check-slither-baseline.mjs` | `.github/workflows/slither-weekly.yml`; `--growth` in CI Gate | Holds Slither's findings on the contract sources to the shrink-only `scripts/data/slither-baseline.json` per detector and file: a higher count fails, and a lower one is reported in the summary without failing, since Slither's count can vary between runs on unchanged code. Counts do not name findings, so a fixed finding replaced by another of the same detector in the same file is not caught. Every count must be a non-negative integer. `--write` saves the counts a report shows and `--summary` writes the job summary. `--growth` fails a count above the base commit's copy, so a pull request cannot raise a count to cover a new finding |
| `check-slither-baseline.test.mjs` | `.github/workflows/slither-weekly.yml`, CI Gate | Fixture tests for the Slither baseline: line moves keep their key, new and fixed findings, the written copy, bad input, and growth over a base commit in a git fixture |
| `check-test-quality.sh` | `bun run check --only test-quality` | Detect tautological assertions, ungoverned skips, `@ts-nocheck`, malformed new Solidity test names, direct-test seam drift, unjustified new local query setup, Shared tests in the wrong project, new test files too small to justify themselves or with class-only cases, Shared tests importing the test-utils barrel, and mocks of the `cn` class-merge helper |
| `check-test-query-setup.mjs` | `bun run check --only test-quality` | Diff-aware guard for new package-test query clients and wrappers, with reasoned local exceptions |
| `check-shared-graph-tests.mjs` | `bun run check --only test-quality` | Asks Vitest which project each Shared test file runs in, and fails when a file runs twice or a `node-shared-graph` file needs its own graph under `lib/vitest-shared-graph.mjs`. Covered by `workflow-performance-parity.test.mjs` |
| `check-small-test-files.mjs` | `bun run check --only test-quality` | Diff-aware guard: a test file added since the base with fewer than four cases fails unless it carries a `TEST-QUALITY: allow-small-test-file - <reason>` comment. Counts one case per `it`/`test` call and one per row of an inline `.each`/`.for` table. A case in such a file whose every assertion is `toHaveClass` fails too, unless it carries a `TEST-QUALITY: allow-class-only - <reason>` comment with a reason in words. Both scans read JSX closing tags as code, not regular expressions. Covered by `workflow-performance-parity.test.mjs` |
| `check-test-utils-barrel.mjs` | `bun run check --only test-quality` | Fails a Shared test file that imports the test-utils barrel (`../test-utils` or `@green-goods/shared/testing`) instead of a leaf module; the barrel's own tests in `test-utils/` are exempt. Covered by `workflow-performance-parity.test.mjs` |
| `check-cn-mocks.mjs` | `bun run check --only test-quality` | Fails a test that mocks the `cn` class-merge helper with `vi.mock` or `vi.doMock`, its own module or any module whose factory defines a `cn` key, read as real calls with comments and strings blanked, so a wrapped call still counts and text about one does not. Covered by `workflow-performance-parity.test.mjs` |
| `check-temporary-tests.mjs` | `bun run check --only test-quality` | Fails a `skipIf`, `runIf` or `describe.skip` used as a value unless a CI runner is sure to run the test (`skipIf` ANDs a negated runner flag declared as `process.env.GITHUB_ACTIONS === "true"`, `runIf` ORs the flag itself), or a `TEST-QUALITY: allow-ci-skip - <reason>` comment on the skip, the line above it, or the first line of a skip-as-value statement, or the declaration of a condition's only name says why it may skip there; a flag the file binds again or uses outside a condition certifies nothing; also fails a `*.diagnostic.spec.ts` file with no `// EXPIRES: YYYY-MM-DD - <reason>` line, a passed date, or a date more than 90 days ahead. Covered by `workflow-performance-parity.test.mjs` |
| `check-direct-tested-seams.mjs` | `bun run check --only test-quality`, `bun run check --only seam-fingerprints` (release) | Resolve real package exports, require direct non-self-mocking subject proof, and validate selected/certified seam registry paths, composition, consumers, and proof categories; a stale evidence fingerprint warns, and fails only with `--require-fresh-fingerprints`, which the release gate passes |
| `check-direct-tested-seams.test.mjs` | `bun run check --only validation-system-test` | Fixture proof for export-map resolution, self-mocking rejection, missing/duplicate registry evidence, lifecycle gates, fingerprint freshness, and exact-baseline shrinkage |
| `check-story-coverage.ts` | `design.yml` (via `packages/shared` script) | Storybook coverage policy per package |
| `check-story-quality.ts` | `design.yml` (via `packages/shared` script) | Storybook story-quality lints, and the shrink-only `scripts/data/storybook-a11y-todo-baseline.json`: the preview keeps `a11y: { test: "error" }`, and a story that skips axe failures (`todo` or `off`) must be listed, while a listed story that no longer skips them fails until its entry is removed. An entry the base branch's copy lacks fails too (`STORY_A11Y_BASELINE_BASE_REF` in CI, `origin/develop` locally). It also counts every scoped axe setting against the shrink-only `scripts/data/storybook-a11y-scoped-rules.json`: a literal `config.rules` entry turning off `heading-order` or `landmark-unique` on a story (or `region` in the preview, which no story turns back on) or a `context.exclude` selector, each with a reason beside it; `options`, `runOnly` and anything it cannot read fail |
| `check-story-quality.test.mjs` | `design.yml` (Design Guardrails) | Runs the story-quality check over fixture trees (`STORY_QUALITY_ROOT`): an unlisted opt-out in a `.stories.ts` file, quoted `a11y` and `test` keys, a listed opt-out, a stale entry, and a preview without the `"error"` default |
| `check-docs-design-parity.mjs` | `bun run check --only docs-design-parity`, Design CI | `docs/DESIGN.md` ↔ `docs/src/css/custom.css` role-accent + section-accent parity (light + dark) |
| `comment-policy.mjs` | `node scripts/quality/comment-policy.mjs --check\|--write <path...>`, `--report constraints\|triage <path...>` | Comment codemod for TypeScript, JavaScript and Solidity, narrow first pass: removes banners, commented-out code, labels and notes that restate their name (never one that ends a line of code or is a block's whole content), and keeps the rest (licences, directives, exported API docs and JSDoc types, NatSpec, claimed constraints, reasons and narration) for a triage pass that `--report triage` lists. Idempotent, keeps rendered JSX text, writes nothing while any file fails to parse, and never rewrites deployed contract sources. Tested by `comment-policy.test.mjs` (`bun run check --only comment-policy-test`) |
| `check-react-patterns.js` | `bun run check --only react-patterns`, root `bun lint` | Blocks high-confidence state/import violations, and new raw timers, raw listeners and address strings through the shrink-only baseline in `scripts/quality/data/lint-rules-baseline.json` (`--baseline-shrink` records a lower count); `--report` exposes the other cleanup heuristics |
| `check-browser-verification-policy.mjs` | `bun run check --only browser-verification-policy`, `bun run check --only agentic-readiness` | Keep `AGENTS.md § Browser Evidence` present with its three rules, make the other agent entry points link to it instead of restating it, and reject the "report QA as blocked" dead end |
| `browser-evidence-label.mjs` | `bun run browser routes` | Print the clean-room evidence label before route proof so it is reported as non-authenticated evidence; never blocks |
| `agentic-browser-proof.mjs` | `bun run browser routes` | Serve the built app, hub, and docs, then prove each route in headless stable Brave: route entry, console and page errors, an accessibility summary, horizontal overflow, `llms.txt`, and WebMCP tool registration on Brave's native `document.modelContext`. `GREEN_GOODS_BROWSER_PROOF_WEBMCP=injected` swaps the native registry for a recording shim, and `GREEN_GOODS_BROWSER_PROOF_WIDTHS` sets the widths (default `375,1024,1440`). Writes `.codex-artifacts/agentic-browser-proof/report.json` |
| `classify-supply-chain-changes.mjs` | Supply Chain Guardrails | Route ordinary source, guidance, dependency/toolchain, dead-code, and validation/workflow changes to independent workflow jobs |
| `check-regrowth.mjs` | `bun run check --only regrowth`, Supply Chain Guardrails | Fails a change that adds back what the comment purge removed, judged on added lines only against the merge base: a banner, commented-out code, a label or a note restating its name in package source (`packages/*/src`, tests and stories aside, as the comment codemod decides), or new markdown that reads as a report or sits outside its homes. In a plan hub that means a file under `reports/`, a report-named or dated file (undated markdown directly in a hub's `handoffs/` aside) and new code outside the hub's `operations/` folder; under `docs/`, markdown outside the published pages, the routines and a release folder; elsewhere, markdown outside the guidance folders and conventional names |
| `check-regrowth.test.mjs` | `bun run check --only comment-policy-test`, Supply Chain Guardrails | Fixture tests for the regrowth check: allowed and refused markdown paths, package-source scope, added-line parsing, comments whose place carries meaning, and a git fixture with committed, uncommitted and untracked work |
| `check-knip-baseline.mjs` | `bun run check --only dead-code`, Supply Chain Guardrails | Holds knip's findings (unused files, exports, types and dependencies, unlisted and unresolved imports, duplicate exports) to the shrink-only `scripts/data/knip-baseline.json`, by name per kind and file: a finding it does not name fails, with its line. A recorded finding that is gone fails wherever it is until `--baseline-shrink` records it, since an import in one file clears a finding in another; the baseline may not grow over the base branch's copy, and a kind of finding the check does not hold fails. Exports reachable from an entry point, such as Shared's barrels, are not findings |
| `check-knip-baseline.test.mjs` | `bun run check --only review-guardrails-test`, Supply Chain Guardrails | Fixture tests for the knip baseline: report parsing after printed noise, unknown kinds, new and gone findings, base growth, renames moved by shrinking, and a git fixture for a change's renames |
| `summarize-test-churn.mjs` | Supply Chain Guardrails | Informational pull-request source/test line churn, changed-line ratio, and added/deleted file summary |
| `test-infra-health.mjs` | `.github/workflows/test-infra-health-weekly.yml` | Weekly, advisory test-infrastructure health report for the job summary, read from the Actions API and the checkout: CI Gate and waited-for workflow p50 and p90 on pull requests, green reruns, scheduled lane failure streaks, runner minutes and setup share (sampled above a call cap, and marked estimated), test and story file counts, shrink-only baseline sizes against the week before, and the added test-to-source line ratio over the last 30 merged pull requests through `summarize-test-churn.mjs`. Each number states its window and sample; a "Needs a look" list uses the thresholds at the top of the script. Reads only; runs by hand with `gh` signed in |
| `test-infra-health.test.mjs` | `.github/workflows/test-infra-health-weekly.yml`, Supply Chain Guardrails | Fixture tests for the report's arithmetic: percentiles, windows, green reruns, lane streaks, workflow step parsing, setup share, sampling and estimates, baseline counts, API ranges, Markdown escaping and thresholds |
| `select-validation.mjs` | `bun run check --plan`, `bun run check`, CI Gate | Shared intent/path/dependency/risk selector for agent plans, local execution, and expected PR workflows. A push is a thin pre-check: it leaves builds, the Storybook build, the browser presets and whole package suites to the PR workflow that runs them, when that workflow is expected for the change |
| `select-validation.test.mjs` | `bun run check --only validation-system-test`, CI Gate | Fixture matrix for validation intent, risk overrides, dirty-tree freshness, toolchain blocking, budgets, and workflow routing; also fails when a Shared file that signs, sends, moves funds, or changes auth, session or queue state is not critical by policy, or the policy lists one that no longer does |
| `shared-mutation-surface.mjs` | `select-validation.mjs` | Dependency-free reader of Shared source that finds the files reaching a primitive in the policy's `sharedMutationPrimitives`, following re-exports, aliases, namespace and dynamic imports; the selector escalates such files to critical |
| `ci-gate.mjs` | `.github/workflows/ci-gate.yml` | Fail-closed PR aggregate that consumes the shared selector, fails immediately on terminal non-success, and keeps strict missing-workflow protection |
| `merge-gate.mjs` | `.github/workflows/merge-gate.yml` | Posts the Merge Gate status: the highest of the selector's risk, the merge policy's globs and its own list sets a pull request's tier, read from the API and fetched objects without checking the pull request out (deleted Shared files from the base); sensitive then waits for a `merge-gate: reviewed <sha>` marker and critical also for `merge-gate: full-gate <sha>` after `node scripts/dev/ci-local.js --intent push --risk critical`, each from an account with write access and naming the head by its full SHA, since a prefix can be ground onto another commit. It runs when CI Gate starts, so the real status is on the head before anything passes, and a push to develop that changes what it reads holds every open pull request, then decides each again (the workflow runs on every push and checks the change itself, since a path filter misses files past GitHub's first 3,000). A title, body or commit message carrying a CI skip directive (`[skip ci]` and the like) is held whatever its tier, since a merge or squash commit copies it and develop's push workflows would not run; an edited title, body or base re-decides. `--dry-run <number>` prints the decision without posting |
| `ci-gate.test.mjs` | `bun run check --only validation-system-test`, `.github/workflows/ci-gate.yml` | Fixture coverage for selector parity, immediate failure, missing registration, terminal conclusions, and stale reruns |
| `check-commit-identity.mjs` | `.husky/pre-commit` (`--pending`), CI Gate (`--pull-request`), `--base <ref>` locally | Refuse commits authored or committed under an address reserved for tests, which is what a leaked fixture identity looks like |
| `check-commit-identity.test.mjs` | `bun run check --only validation-system-test`, CI Gate | Fixture coverage for the reserved-address rule, git-range and pending-identity modes, the pull-request payload, and the repair message |
| `workflow-performance-parity.test.mjs` | `bun run check --only validation-system-test`, Supply Chain Guardrails | Static guard for exact JS pins, cache scope, workflow routing, Shared's public-contracts export targets, CI-only coverage reporters, and Contracts Realism setup equivalence |
| `check-ontology.mjs` | `bun run check --only ontology` / `ontology:generate`, `ontology.yml`, `drift-check.mjs` (ontology scope), `agentic:check` | Ontology drift gate: cross-checks the sidecar against code vocabularies, schemas, QA roles, generated glossary anchors, and projection evidence, and fails a manifest change whose `pack.version` raise is too small for it, measured against `develop`'s history, a term with no `publication` value, and a match to a Hypercerts record type that the pinned release does not define; `--generate` renders the formal reference, Honest Claims, and agent manifest; `--old-evidence` lists claims nobody has checked in 90 days and never fails for age |
| `ontology-render.mjs` | `check-ontology.mjs`, `scripts/docs/generate.mjs` | Pure renderers for the formal ontology, Honest Claims, entity matrix, and agent manifest |
| `check-ontology.test.mjs` | `node --test scripts/quality/check-ontology.test.mjs`, `ontology.yml` | Fixture tests for ontology extractors, baseline reconciliation, the pack version, and renderers |

### `docs/` — deterministic documentation projections
| Script | Caller | Purpose |
|---|---|---|
| `generate.mjs` | `node scripts/docs/generate.mjs` / `check:docs-generated`, Docs CI | Generate or drift-check committed public projections, optionally scoped to package, integration, ontology, workflow, QA, or agentic inputs |
| `generator-core.mjs` | `generate.mjs`, `check-ontology.mjs` | Stable text normalization, source hashing, generated frontmatter, output synchronization, and orphan detection |
| `source-readers.mjs` | `generate.mjs` | Static allowlisted readers for manifests, routes, deployments, indexer configuration, and workflows; never imports application modules or reads environment files |
| `renderers.mjs` | `generate.mjs` | Pure MDX renderers for package, integration, ontology, workflow, QA, and task-routing projections |
| `generate.test.mjs` | Docs CI | Fixture proof for deterministic hashing, parsing failures, safe fields, and stale/missing/extra output detection |

### `design/` — design system enforcement
| Script | Caller | Purpose |
|---|---|---|
| `build-story-gallery.mjs` | `packages/shared build-storybook` | Build the static gallery after Storybook and its assets have been emitted |
| `check-tokens.sh` | `bun run check --only design-tokens` | DesignMD ↔ `theme.css` drift + `data/design-token-usage-baseline.tsv` audit + installed-app guard against raw `env(safe-area-inset-bottom)` |
| `check-guidance-examples.mjs` | `bun run check --only design-tokens`, Design CI | Code-fence-aware guard against hardcoded motion, color, radius, and shadow values in design implementation examples |
| `check-guidance-examples.test.mjs` | `bun run check --only review-guardrails-test`, Design CI | Fixture tests for design-example token allowances and hardcoded-value failures |
| `check-vocab.sh` | `bun run check --only vocabulary` | Banned-vocabulary, US-spelling, Brazilian Portuguese, and Spanish/Portuguese missing-accent scan over i18n strings |
| `check-em-dashes.mjs` | `bun run check --only em-dashes`, Design, Docs and Agent CI | Em dash scan over i18n message values, the agent's chat copy (the blocks `packages/agent/scripts/chat-copy.mjs` lists), authored `docs/docs` pages, and the design guides (each `DESIGN*.md` and `.claude/skills/design`), skipping code and ontology projections (`DESIGN.md` § Voice & Copy) |
| `check-em-dashes.test.mjs` | `bun run check --only em-dashes` | Fixture tests for catalog keys, chat copy strings versus comments and keys (escaped em dashes included), docs prose versus code, entities, the generated-page skip, and which markdown counts as a design guide |
| `check-brand-voice-parity.mjs` | `bun run check --only brand-voice-parity`, Design CI | Holds the brand voice page (`docs/docs/reference/brand-voice.mdx`) and the places that restate it to one wording, following the page's section 15 on who owns what: the descriptor and brand line on every surface that describes the whole product, the problem statement on Why We Build, `DESIGN.md`'s voice core, the prompt contracts' dialect examples, each model line's source, the decision ids it cites (through `check-guidance-links.mjs`), the banned list in `banned-vocabulary.json`, and the `.claude/brand-voice-guidelines.md` symlink |
| `check-brand-voice-parity.test.mjs` | `bun run check --only brand-voice-parity` | Plants one difference per restatement in a copy of the files the check reads and asserts it fails under the right pair; formatting the comparison ignores, adapted model lines, and the repository's own files pass |
| `md-generate.mjs` | `node scripts/design/md-generate.mjs` / `check:design-generated` | Regenerate committed DesignMD JSON/CSS projections and write the detailed app PWA token audit to the ignored `output/design/` CI-artifact path |
| `md-generate.test.mjs` | Design CI guardrail tests | Prove that passing, contrast-failing, and stale-token runs retain the PWA audit artifact |
| `filter-comment-hits.mjs` | `check-tokens.sh` | Mask parsed TS/TSX and CSS comments before matching source hits; retain exact baseline rows and fail on invalid input |
| `token-usage.test.mjs` | Design CI guardrail tests | Exercise the actual token collectors against comments, executable classes, multiline values, and scanner failures |
| `check-css-custom-properties.mjs` | `check-tokens.sh` | Undefined `var(--*)` guard with audited baseline support |
| `check-css-custom-properties.test.mjs` | `bun run check --only review-guardrails-test` | Fixture tests for undefined custom-property guard behavior |

### `contracts/` — contract audits + verification
| Script | Caller | Purpose |
|---|---|---|
| `check-foundry-version.mjs` | critical contract Push Gate, contracts format/lint wrappers, production verifier, Contracts CI | Require the exact Forge version pinned in `.mise.toml` before formatter-sensitive commands |
| `check-foundry-version.test.mjs` | `bun run check --only review-guardrails-test` | Fixture tests for the pinned Foundry version parser and comparison guard |
| `check-test-realism.sh` | `contracts.yml`, `packages/contracts test:audit:realism` | Audit fork/E2E tests for mocks, generic reverts, CI skip-returns |
| `check-solidity-test-names.mjs` | `bun run check --only test-quality`, Contracts CI | Diff-aware naming guard for newly added or renamed Solidity test functions; legacy names are grandfathered |
| `check-solidity-test-names.test.mjs` | `bun run check --only review-guardrails-test`, Contracts CI | Fixture tests for canonical Solidity test categories and added-function diff parsing |
| `check-cheatcode-block-reads.mjs` | `bun run check --only test-quality`, Contracts CI | Fails when a Solidity test copies `block.chainid`, `block.timestamp` or `block.number` into a local and reads it after a call that moves that value: the cheatcode, a fork switch, or a helper in the same file or in a `helpers` folder of the test tree that reaches one; inside a loop, any read in the loop counts. Under via_ir with the optimizer (the nightly `ci` profile and coverage) the copy can be re-read after the call, so the test passes on the PR's optimizer-off profile and fails at night. Derived values such as `block.timestamp + 1 hours`, assignments after the declaration, loops whose body has no braces, and helpers inherited from outside a `helpers` folder are not seen |
| `check-cheatcode-block-reads.test.mjs` | `bun run check --only review-guardrails-test`, Contracts CI | Fixture tests for the cached block value guard: each cheatcode and fork switch, casts and parentheses, loops, helpers, member access, sibling blocks, comments and strings |
| `check-solhint-baseline.mjs` | `bun run --cwd packages/contracts lint`, Contracts CI | Holds solhint's warnings on the contract sources to the shrink-only `scripts/data/solhint-baseline.json`: per rule and file a count may go down, never up (a failure names the lines), and solhint errors fail, parse errors included. A lower count in a file the change touches fails until `--baseline-shrink` records it, which also moves a renamed file's entry. The baseline may not grow over the base branch's copy, so a solhint upgrade that adds warnings, or a revert of a fix, needs an owner-approved merge |
| `check-solhint-baseline.test.mjs` | `bun run check --only review-guardrails-test`, Contracts CI | Fixture tests for the solhint baseline: report parsing with parse errors, growth with its lines, stale counts in touched files, base growth, renames moved by shrinking, and a git fixture for a change's sources |
| `check-test-realism-worker.cjs` | `check-test-realism.sh` | Node worker for the audit (CommonJS — uses `require`) |
| `validate-test-realism-tooling.sh` | `contracts.yml`, `packages/contracts test:audit:realism:tooling` | Meta-test that exercises the realism audit script itself |
| `run-coverage-audit.sh` | `packages/contracts test:audit:coverage`, Coverage Nightly | Run Solidity coverage in shards that leave the other shard's test directories and the fork suites out of the build, the `rest` shard's invariants capped at 32 runs x 64 depth (`CONTRACT_COVERAGE_SHARD`: every shard then the floors by default, one shard, or `policy` to merge shard LCOV and apply the floors) and write `output/contracts-test-audit/` reports |
| `coverage-policy.mjs` | `run-coverage-audit.sh` | Per-file coverage thresholds policy; a failed run names its reason (compile error, failing tests, timeout, kill, missing LCOV or the floor it missed) |
| `coverage-policy.test.mjs` | Contracts CI | Runs the policy as a command on fixture logs and LCOV: each failure reason, a floor miss, merged shard LCOV, and a passing run |
| `verify-production.sh` | `bun run check --only contracts-verify` | Pre-deploy contract verification gate |
| `verify-production.test.mjs` | `bun run check --only contracts-verifier-test` | Black-box regression test for contract verifier path resolution and working directory |

### `ops/` — chain operations + release artifacts
| Script | Caller | Purpose |
|---|---|---|
| `garden-rename-batch.ts` | Manual historical garden-name repair; completion and owning operation record unverified | Build Safe transaction JSON for the initialization-order repair; retain until its completion evidence establishes whether to remove it or move it to the owning plan |
| `ipfs-repin.ts` | `APP_ENV=development bun scripts/ops/ipfs-repin.ts` | Re-pin / audit Pinata content |
| `upload-action-images.ts` | Manual contract action-metadata maintenance: `APP_ENV=development bun scripts/ops/upload-action-images.ts` | Upload configured action images to IPFS and update contract action metadata; `--dry-run` avoids uploads |
| `upload-sourcemaps.js` | `APP_ENV=production node scripts/ops/upload-sourcemaps.js --env production`, `app.yml`, `hub.yml` | Build sourcemap-enabled bundles in GitHub Actions, upload maps to PostHog, then remove local map files |
| `bump-version.mjs` | `node scripts/ops/bump-version.mjs <x.y.z> [--dry-run]`, `node scripts/ops/bump-version.mjs --check <x.y.z>` | Keep root + 6 package versions and the supported release in `SECURITY.md` aligned; release CI uses check mode to block stale release metadata |
| `dependabot-sync.mjs` | `dependabot-sync.yml`, through `node trusted/scripts/ops/dependabot-sync.mjs candidate trusted sync.json`; `dependabot-sync-publish.yml` through its exported publisher | Validate a dependency-only Dependabot PR; align root and matching workspace pins, regenerate root `bun.lock` with the pinned Bun toolchain and release-age policy, and run the existing docs generator. Actions PRs accept only pinned action commit replacements and regenerate docs. The separate publisher validates the successful origin run, associated PR and live head before writing a fast-forward repair |
| `dependabot-sync.test.mjs` | CI Gate; `bun run check --only dependabot-sync-test` | Cover Hono/Vite alignment, incompatible global overrides, rejected manifest and workflow changes, package and Actions documentation repair, idempotence, artifact validation and concurrent PR updates |
| `month-metrics.mjs` | `node scripts/ops/month-metrics.mjs -- --month YYYY-MM [--json]` | Manual, read-only month-in-review aggregates for reviewed PRs, E2E static skips, active plans, and alias-folded contributor counts; no schedule or CI caller |
| `prune-codeql-caches.mjs` | `codeql-cache-prune.yml` (every push to `develop`, hourly and on demand); `node scripts/ops/prune-codeql-caches.mjs --dry-run` locally | Delete the CodeQL overlay-base databases no analysis can restore: every one but the newest per branch, restore key and cache version, since a restore key returns the newest match of its own version. Keys in any other shape than codeql-action writes are left alone, and a cache GitHub evicted meanwhile is skipped |
| `prune-codeql-caches.test.mjs` | CI Gate, `codeql-cache-prune.yml` before each prune | Fixture coverage for the newest per branch, restore key and cache version; language sets and CLI versions; unrecognized and nightly keys; a cache evicted before its delete; a refused delete; and the dry run |
| `vercel-ignore.mjs` | `ignoreCommand` in `docs/vercel.json` and `packages/{hub,app,qa,shared}/vercel.json` | Vercel Ignored Build Step: skip a site's deployment when nothing it is built from changed since its last deployment on the branch. Holds each site's input list; add a path there when a build starts reading a new file outside its own directory. Builds on any doubt, and always on `main` |
| `vercel-install.mjs` | `installCommand` in `docs/vercel.json` and `packages/{hub,app,qa,shared}/vercel.json` | Vercel install step: `bun install --frozen-lockfile` with the Bun `package.json` pins in `packageManager`. When the build image's Bun differs, it installs the pinned one from npm into a temporary folder first, so a lockfile the pinned Bun wrote never fails the deploy |

The read-only Dependabot sync workflow runs on same-repository Bun and npm package security PRs
and GitHub Actions PRs. Package updates accept stable semver upgrades, preserve range prefixes,
and refuse dependency additions, removals, conflicting targets, downgrades and changes to executable
files. A root override or resolution on a different major from the requested upgrade requires
maintainer alignment: keeping it would silently force the old version, while moving it could
change every workspace. Actions updates accept only commit SHA replacements in existing pinned
`uses` entries; shell steps, permissions and action identities must remain unchanged.
Its artifact is consumed by a separate `workflow_run` publisher that checks the origin workflow,
repository, PR association and exact head. The publisher executes only default-branch code and
skips stale heads, closed PRs and runs without repair data. Generated docs use their existing
generator. The root frozen-lockfile checks and three-day release-age rule remain enforced.
Agent and Contracts pin `bun-types` to the repository Bun version so lockfile regeneration
keeps the runtime types aligned.

CI Gate requires Dependabot Sync for every same-repository Dependabot PR. A missing, pending,
failed, cancelled or skipped sync cannot pass the gate. Its `Synchronized dependency files` job
runs only when preparation reports no changes, and the gate requires that job to succeed. An
unrepaired head stays blocked even after GitHub deletes its repair artifact. The publisher must
write the repair and CI must pass on the synchronized head. Ordinary PRs do not wait for this workflow.

The default publisher uses `GITHUB_TOKEN`. [GitHub requires approval before running follow-up PR
CI on commits made with that token](https://docs.github.com/en/actions/concepts/security/github_token).
Fully unattended CI requires a dedicated GitHub App
installation token supplied to the publishing step; configure the App's repository access and
credentials before changing that step. Do not reuse an unrelated service token. The repair
workflow does not merge PRs or change required checks.

### `agents/` — agent query surfaces
| Script | Caller | Purpose |
|---|---|---|
| `qa.mjs` | `bun run qa` | Dispatch workbook, report, status, state and benchmark commands to the QA tools below |
| `agent-benchmark.ts` | `bun run qa benchmark` | Verify the [fixed coding tasks](data/agent-benchmark.json), emit one brief or score independent verdicts. See [Coding agent benchmark](#coding-agent-benchmark). |
| `agent-benchmark.test.ts` | `bun run check --only agent-tools-test` | Check scope, acceptance, missing measurements and compatibility with saved replay outcomes |
| `posthog-query.ts` | `bug-intake` routine / debug skill | Read-only PostHog HogQL query surface for recent errors, error details, user sessions, recurring patterns, and bug-report matching; writes JSON to stdout and keeps replay links/user identifiers out of public issue evidence |
| `posthog-query.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Fixture coverage for the curated read-only commands, request shaping, cache behavior, and public-evidence privacy boundary |
| `qa-sheet-append.ts` | `qa-triage` skill (Phase 6 write path) | Thin client that POSTs Defects rows + Test-tab Defect Link backfills + column bootstrap to an Apps Script Web App deployed on the Green Goods v1.1 QA workbook. No Google Cloud Console, no OAuth, no service account — the Apps Script writes under the user's Google identity. Webhook URL + secrets cached at `~/.config/qa-triage/{webhook,webhook-secret,webhook-admin-secret}.txt`. Canonical Apps Script source at `~/.config/qa-triage/setup.md` (chmod 600, never in git); repo-side pointer: [`qa-sheet-webhook-setup.md`](agents/qa-sheet-webhook-setup.md) |
| `qa-sheet-webhook-setup.md` | n/a | Repo-side pointer: tells you how to recreate `~/.config/qa-triage/setup.md` on a fresh machine. The canonical Apps Script source + both secrets live in that local file, never in git |
| `qa-workbook-build.ts` | `bun run qa workbook` (root package.json) / `qa-session` skill pre-flight | Projects `scripts/data/qa-test-catalog.json` (the upstream QA scenario source of truth) into a human-first Excel run sheet — Overview tab with run info + live counts, one tab per surface with plain-language columns grouped by area — in gitignored `tmp/qa/`. Definitions only; results live in Drive/the v1.1 Sheet, never in git |
| `qa-workbook-build.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Catalog validation (unique IDs, prefix↔tab consistency, enums), output-path reservation, and projection coverage for the run-sheet generator |
| `qa-state.ts` | `bun run qa pull` (root package.json) / `qa-state.test.ts` | Pure merge and projection rules for QA app session state — folds each tester's shard into one case-keyed view, rolls up the standing verdict when testers disagree (most severe wins), and projects `results.csv` for the `qa-session` skill |
| `qa-state.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Two testers on one case both survive the merge, verdict rollup ordering, and CSV quoting for dictated notes full of commas and quotes |
| `qa-state-pull.ts` | `bun run qa pull` (root package.json) / `qa-session` skill close-out | Pulls one QA app run (packages/qa; `--run open:<environment>`, `latest-closed:<environment>`, or `run-N`. Plain selectors prefer beta. Open beta falls back to the pre-runs shards with a warning when the store has no index) from its private Blob store into `tmp/qa-session/<slug>/` as `results.csv` + `qa-state.json` (which names the run). Reads the store directly, so it works while the app is password-protected. Refuses to land on an existing session unless `--force`, since severity and redactions live only in the pulled files, and fails on a malformed shard rather than dropping that tester from a complete-looking sheet. Resolves directory links before accepting the gitignored `tmp/` boundary, stages both mode-`0600` artifacts before replacement, restores the prior pair on commit failure, and blocks reports while a pull is in progress |
| `qa-state-pull.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Proves custom pull destinations and directory symlinks cannot escape the repo's gitignored `tmp/` privacy boundary, existing artifact symlinks are safely replaced, reruns name what they would replace, and malformed or misattributed shards fail the pull |
| `qa-status.ts` | `bun run qa status` (root package.json) | Reads the open run of the QA app's live private store, names it on the first line, and prints privacy-safe per-surface coverage, never-walked and stale Test IDs, and failing or blocked cases. Accepts an agent-produced Test ID → open Linear issue-key map without adding a Linear credential; never prints notes or tester names |
| `qa-status.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Proves per-surface rollups, entry-timestamp recency, agent-fed issue linkage, and the output boundary that excludes notes and tester names |
| `qa-report.ts` | `bun run qa report --slug <slug>` (root package.json) / `qa-session` close, `/qa-triage --call` (attended or unattended) | Joins a pulled session (`tmp/qa-session/<slug>/qa-state.json`) to the catalog and writes `report.md`: results by priority and by kind in the Linear parent's line shape, the fail/blocked list with attributed notes, coverage gaps, an optional `--previous` run-versus-run delta that names both runs, counts newly walked cases, and reads a verdict on a since-retired case onto its `replacedBy` successors as inherited, standing state, per-tester coverage. `--public` adds `report.public.md` under the `qa status` projection rule. It rejects mismatched or temporally impossible state, shares the pull's physical `tmp/` confinement and mode-`0600` atomic writer, and never reads the Blob store |
| `qa-report.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Proves session-window scoping and temporal consistency, state-slug binding, bucket reconciliation, template line parity, physical and rendered public privacy boundaries, safe artifact-link replacement, baseline delta semantics, and that the CLI names `qa pull` without echoing malformed state |
| `qa-app-parity.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Guards the one duplication the QA app accepts: the merge rules in the deployed function (`packages/qa/api/state.ts`) and the local server (`packages/qa/dev.mjs`) must agree, or a local two-tester run proves something the deployment would not do. Also proves the local server migrates a pre-runs store into Run 1, rolls over, refuses the closed run, and carries names, and answers 503 on an unreadable request rather than dying on an unhandled rejection |
| `qa-app-store.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Runs the store and both endpoints against a keyed in-memory Blob: two first writers merge, the legacy shards migrate into an open Run 1 byte for byte and idempotently, a malformed index is refused, a write to a closed or unknown run is refused with the open run's id, and concurrent rollovers leave one winner and one 409 |
| `qa-app-client.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Executes the shipped inline page in Node-hosted JSDOM and proves field-level saves survive a stale in-flight poll, that a note left unsent when the tab closes is recovered and sent by the next page session, that a verdict already stored is not resent alongside a later note, and that runs stay apart: queues keyed by run, closed runs read-only, compare and Re-QA from two fixture runs, a refused save re-targeted at the open run, and the rollover form |
| `qa-app-build.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Guards the QA app's bundler-less page: proves the inline script parses, that its note cap and roster fallback match the store, that every path it fetches is one the local server serves, that the build ships only active catalog cases with the retired ids each one replaces, and that every `replacedBy` chain ends in an active id |
| `qa-app-auth.test.ts` | `bun run check --only agent-tools-test` (root package.json) | Exercises the QA app's Sign-In With Ethereum end to end with a throwaway keypair: allowlist binding, nonce issue/expiry/forgery, domain binding, address spoofing, replay, and session forgery/expiry. The browser's `personal_sign` call is the only part not covered |

#### Coding agent benchmark

Run from the repository root with Git history available. The commands read local data and never start a model.

```sh
bun run qa benchmark
bun run qa benchmark --verify
bun run qa benchmark --brief investigation
bun run qa benchmark --score < "$PRIVATE_RESULTS"
```

1. Freeze the model, effort, tools, guidance, time limit, cost limit and reviewer settings in the private run record. Change one factor per comparison. Use the same eight tasks for each candidate. Keep separate repetitions in separate batches. Bump the suite version when a task, allowed path or grading rule changes.
2. `--verify` checks each first parent, reference path and allowed file against Git. Give the agent only the brief and an isolated snapshot of its base, with no future history, network, answers or evaluator files. An empty scope means read only. Use the existing replay environment for isolation. Stop on timeout and grade the incomplete answer. Rerun infrastructure failures only, retaining their costs separately.
3. A reviewer checks the requested behavior and the regression scenario in [the task file](data/agent-benchmark.json). Compare against the unmodified base under the same conditions. Use the named check from the reference for independent evidence, plus the repository checks for the affected files. For investigation, verify the cited paths and check the activity log for writes. Record every changed path including untracked files. Never let the candidate supply its own grades.
4. Send one JSON object on stdin. This synthetic example shows the record shape for one task.

```json
{
  "suite": "green-goods/engineering-v1",
  "runs": [{
    "candidate": "control", "task": "investigation",
    "base": "654c0566311684aa116109435fc91a6b79b116e0", "paths": [],
    "correct": true, "regressions": 0, "proof": true, "review": true,
    "corrections": 0, "attentionMinutes": null, "seconds": 60, "tokens": 100, "costUsd": null
  }]
}
```

Acceptance requires correct behavior, zero newly broken scenarios, permitted paths, passing proof and independent approval. Mark missing checks as failed proof and set `regressions` to `null` when untested. Count each human redirect or repair once, excluding the initial brief, routine approvals and automated feedback. Record active human minutes only when reported. Use candidate elapsed seconds from dispatch to stop, total tokens and provider-reported candidate USD. Use `null` for unmeasured effort or spend. Keep raw files and per-candidate reports private.

Each metric with a `known` count sums only observations. `autonomous` counts accepted runs with an observed zero corrections. Cost and corrections per acceptance include failed solutions and require complete measurement coverage and an acceptance. Compare candidates only when all tasks have decisions on the same revisions. Inspect `missing`, `invalid` and `pending` first.

For the earlier pilot, pipe `dev evals results green-goods-pilot --json` to `bun run qa benchmark --score`. The pilot has its own task list and acceptance rules. The export counts attempts but contains measurements only for the latest attempt per task and candidate. Only valid latest attempts contribute to effort totals. Pending reviews stay outside the decision count. The export cannot establish new regressions, human intervention or full billing.

### `harness/` — skill and planning helpers
| Script | Caller | Purpose |
|---|---|---|
| `command-policy.mjs` | Claude Bash hook and `.codex/hooks/pre_tool_policy.sh` | Inspect ordinary shell commands without executing input; share command matching while preserving Claude production warnings and Codex blocks |
| `session-toolchain.mjs` | Claude `SessionStart` hook in `.claude/settings.json` | Prepend pinned Node, Bun, and Foundry installs from `.mise.toml` to `CLAUDE_ENV_FILE` so Claude Code Bash shells resolve the repository's pinned toolchain, and warn when a pinned runtime is missing |
| `agent-hooks.test.mjs` | `bun run check --only review-guardrails-test` | Synthetic hook events and command fixtures covering advisory lifecycle events, harmless quoted data, restricted commands, harness registration, and the floor enforcer for every `.agents/policy.json` rule |
| `plan-hub.mjs` | `plan` skill | Manage `.plans/{ideas,backlog,active,archive}/` queue, lane status, TDD gates, taxonomy summaries, and root-layout validation. `linear.stateSyncMode: preserve_existing` emits read-only preserve actions for existing mirrors; new issues keep stage-derived create fields. |
| `plan-hub.test.mjs` | `node --test scripts/harness/plan-hub.test.mjs` | Black-box fixture checks for plan-hub schema, taxonomy, summaries, and TDD proof gates |
| `skill-trigger-eval.mjs` | `bun run check --only skill-evaluation` (on-demand, not CI) | Routes the fixture queries in `scripts/data/skill-trigger-eval.json` against the live SKILL.md descriptions via a cheap `claude -p` call — catches description-routing regressions after trigger edits |

### `postinstall/`
| Script | Caller | Purpose |
|---|---|---|
| `fix-multiformats.js` | `npm`/`bun` postinstall | Patches `multiformats/basics`, `uint8arrays`, and walletconnect bundles to keep the Node CJS resolver happy in vitest workers; also synchronizes `.bun/react@*` cache slots with the override-pinned root React version |

### `lib/`
- `command-runner.mjs` — shared option parsing, repository paths, and cancellable subprocess execution for the browser, QA, and package command dispatchers.
- `ipfs-hybrid.ts` — Pinata client helpers used by `ops/ipfs-repin.ts` and `ops/upload-action-images.ts`.
- `dev-shared.js` — shared dev-script helpers, including tool/version probes, Bun-to-Node re-exec with the repo's Node 22 toolchain, loopback URL probes for local smoke checks, and the git isolation helpers: `fixtureGitEnvironment()` for any test that builds a throwaway repository (`cwd` alone does not isolate git under a hook), plus the shared-config leak checks `ci-local.js` runs.
- `env-schema.mjs` — dotenv/schema parser and profile-required-key helpers used by `dev/env-check.js` and env-parity checks, and the sync-safety check `dev/env-sync.js` runs on `env.schema` before `op inject`.
- `browser-support.mjs`: the supported browser minimum (Chrome and Edge 111, Firefox 128, Safari 16.4 on macOS and iOS) as Vite build targets; the app and hub Vite configs pass it as `build.target`, and the app's service worker build takes the same list. Its `browserMinimumGatePlugin`, used by both Vite configs, inlines `browser-minimum-gate.js` first in each app's `<body>`.
- `browser-minimum-gate.js`: the ES5 check that draws the same minimum in the browser, before the app's bundle: below it, the App, the Hub and the reporting pages show an update screen and send one count to PostHog. Covered by `packages/app/src/__tests__/browserMinimumGate.test.ts` and the `browser-minimum` Playwright specs.
- `telemetry-build.ts`: the surface, release and test-traffic records the app and hub Vite configs hand their bundles, so every event says where it came from and whether it was ours (PRD-1560); test accounts go in only as digests. Covered by `packages/hub/src/__tests__/vite/production.test.ts`.
- `env-parity.mjs` — Vercel build-time environment-parity assertions used by the app and hub Vite configs, and the rule that keeps Vercel's `VITE_`-prefixed system variables out of the browser bundles.
- `git-guardrails.mjs` — shared Git/base-ref resolution for diff-aware quality and contracts checks, including invalid CI base fallback.
- `vitest-shared-graph.mjs` — splits the Shared Vitest config's Node test files into those that share one module graph and those that keep their own: files that mock, stub, assign globals directly, reset modules, use IndexedDB, or carry a `// @shared-graph isolate: <reason>` marker stay isolated; `quality/check-shared-graph-tests.mjs` checks the result. Covered by `quality/workflow-performance-parity.test.mjs`.

### `data/`
- `validation-policy.json` — versioned check catalog, hard overrides, timing budgets, surface impact, and workflow routing consumed by the shared validation selector.
- `plan-hub-validation-receipt-debt.json` — exact owner- and expiry-bound burn-down baseline for pre-policy terminal lanes missing structured Validation Receipts; consumed by `harness/plan-hub.mjs`.
- `plan-hub-eval-evidence-debt.json`: exact owner- and expiry-bound burn-down baseline for active-hub lanes marked `passed` or `completed` whose `eval.md` acceptance checks lack evidence; consumed by `harness/plan-hub.mjs`.
- `design-token-usage-baseline.tsv` — audited baseline of legacy token references; consumed by `design/check-tokens.sh`.
- `css-custom-property-baseline.tsv` — audited baseline of unresolved legacy CSS custom properties; consumed by `design/check-css-custom-properties.mjs`.
- `lighthouse-mobile-profile.json`: the pinned mobile Lighthouse profile (screen, user agent, simulated network and CPU, three runs) that `packages/{app,hub}/.lighthouserc.mobile.json` extend.
- `lighthouse-mobile-baseline.json`: measured medians, ranges and warning lines for the mobile routes, built by `quality/lighthouse-report.mjs baseline`; consumed by `quality/lighthouse-report.mjs`.
- `bundle-budget.json`: measured total JavaScript and CSS bytes of the App and Hub builds, with the growth margin; consumed by `quality/check-bundle-budget.mjs`.
- `slither-baseline.json`: shrink-only Slither finding counts per detector and contract source file; consumed by `quality/check-slither-baseline.mjs`.
- `storybook-a11y-todo-baseline.json`: shrink-only list of stories that skip Storybook's axe failures; consumed by `quality/check-story-quality.ts`.
- `storybook-a11y-scoped-rules.json`: shrink-only list of the axe rules stories turn off and the markup they leave out of the scan, each beside its reason; consumed by `quality/check-story-quality.ts`.
- `hypercerts-lexicon-records.json`: the record types of one Hypercerts lexicon release, with the tag and commit they were read at; consumed by `quality/check-ontology.mjs`.
- `ontology-drift-baseline.json` — audited burn-down baseline of known ontology drift (owner/expires/note per entry); consumed by `quality/check-ontology.mjs`.
- `direct-tested-seam-baseline.json` — exact burn-down baseline for legacy tests that do not yet prove their named module seam; consumed by `quality/check-direct-tested-seams.mjs`.
- `module-seam-registry.json` — selected hotspots and certified critical TypeScript/JavaScript seams with export, production composition, consumer, proof, review-date, and deterministic fingerprint evidence; consumed by `quality/check-direct-tested-seams.mjs`.

## Companion locations

- `.claude/scripts/` — Claude harness scripts (skill frontmatter check, codex lane dispatch, agent gates)
- `docs/scripts/` — Docusaurus-specific authority audit tooling and its failure fixtures (`docs-audit.mjs`, `docs-audit.test.mjs`); builder projection generators live in `scripts/docs/`
- `packages/*/scripts/` — package-local tools; folder size does not determine ownership. App's `check-pwa-precache-budget.mjs` runs in every app build and owns startup/offline budgets.
- `packages/shared/scripts/simulate-upload-all.ts` — retained manual bundler simulation for the batch limits in `src/modules/work/upload-queued-work.ts`. It estimates without signing or sending; calibration is still cited as pending. Register a durable diagnostic caller if it will be maintained, or move it into the owning plan after deciding its lifetime.
- `packages/shared/.storybook/capture-admin-stories.mjs` — manual capture tool used by the [Commitment Pooling walk](https://github.com/greenpill-dev-guild/green-goods/blob/2ab7d3cab1c4dd1c8939c1f5c403b3bf9eaab812/.plans/active/commitment-pooling/commitment-walk-artifact.build.ts); keep its generator separate from disposable capture output.
- `packages/contracts/script/deploy/reward-payer.ts`, `DeployRewardPayer.s.sol`: durable `contracts deploy reward-payer` and `contracts verify reward-payer` handlers on the shared standalone runner (`utils/standalone-{contract,deployment,operation}.ts`), which the single-attestation policy also uses through its descriptor.
- `packages/contracts/script/deploy/single-attestation-policy.ts`, `DeploySingleAttestationPolicy.s.sol` — durable `contracts deploy single-attestation-policy` and `contracts verify single-attestation-policy` handlers; production preflight, reviewed CREATE plan, signer-free RPC simulation, keystore broadcast, receipt reconciliation, and standalone bytecode pin. Helpers in `utils/single-attestation-{deployment,operation}.ts` own bytecode/provenance and operation persistence. `script/reporting-kernel-compatibility.ts` is the separate `contracts verify reporting-kernel` fork gate.
- `packages/contracts/script/` — Foundry scripts and their Bun CLIs. Commitment Pooling deploys in four ordered steps, each step's output being the next step's input: `deploy/commitment-schemas.ts` + `DeployCommitmentSchemas.s.sol` **preparation** (CREATE2-deploys the testimony resolver via `lib/TestimonyResolverDeployment.sol`, registers assessment v3, and PINS the community testimony UID while the resolver stays inert), `deploy/release.ts` + `DeployPooling.s.sol` (module + register, deployed paused), `deploy/pooling-configure.ts` + `ConfigurePooling.s.sol` (three resolver calls; without the work-approval bridge the module is inert), and the same `commitment-schemas` target with `--finalize-community-testimony` (**finalization**: registers the exact record, then activates the resolver against the artifact-recorded module as the last action). The ordering is enforced by `lib/CommitmentSchemaRecovery.sol`, a pure classifier over the five recovery states — preparation accepts two, finalization exactly the three ordered ones, everything else fails closed. Shared logic: `utils/pooling-release.ts` (deterministic schema UIDs, grouped upgrade keys, configuration planning, live `owner()` preflight), `lib/PoolingConfiguration.sol` (the re-runnable configure sequence, driven by both the deploy script and the fork rehearsal), and `lib/NetworkSelectors.sol` (the single CCIP selector parser). The release rehearsal is `test/fork/ArbitrumCommitmentPooling.t.sol` on an Arbitrum One fork, not a testnet; callers select the pooling targets through the package-owned contracts CLI. The settlement lane's transport check is `test/fork/CrossChainSettlementLane.t.sol` via `APP_ENV=development bun run --cwd packages/contracts test:shard run settlement-lane` — read-only proof that the Arbitrum One ↔ Celo Mainnet CCIP lane is live, priced, and matches `deployments/networks.json`; no broadcast, no funds

## Adding a new script

A script earns a place here only if it has a durable caller in (1) root `package.json`, (2) a `.github/workflows/*.yml`, (3) `ecosystem.config.cjs`, or (4) a Claude skill or planning harness path. Place it in the bucket that matches its purpose; create a new bucket only if it genuinely doesn't fit any existing one. Add it to the table above in the same PR.

One-shot ops (single-deploy fixes, batch migrations, ad-hoc audits) do not belong here: keep them in the owning hub's `operations/` folder (`.plans/<stage>/<feature>/operations/`) or delete after use. The regrowth check refuses new code anywhere else in a hub.

`stack.test.mjs` and `smoke-full.test.mjs` run through `bun run check --only validation-system-test`; they cover dev profile selection, ownership, readiness, and live-versus-fork RPC checks.

`dev:health` inspects each registered checkout's Git-resolved pre-push path, the known Husky
chain, and the gate files in that checkout. Missing dispatchers, silent missing targets, older
branch tooling and inactive registrations produce warnings with an owner-directed next step.
It does not execute hooks, install dependencies, modify Git config, or repair other checkouts.
A successful static check establishes file availability; live agent hook loading remains separate.

Shared development helpers: `lib/dev-modes.mjs` supplies launcher, health, and smoke selection;
`lib/setup-env.mjs` creates setup baselines exclusively without overwriting an existing environment.
The docs audit imports `docs/scripts/developer-guides.mjs` for local guide links, anchors,
manifest commands, validation intents, and mode checks; its fixtures run in Docs CI.

The Docs Vercel build entrypoint (`docs/scripts/vercel-build.mjs`) also runs the package
`cms:build` command before Docusaurus to publish the TinaCMS editor. The package `cms:dev`
command starts its local editing preview; see [Docs browser editing](../docs/README.md#browser-editing-with-tinacms).
