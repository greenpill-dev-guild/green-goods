# QA app

A deployed checklist where **two people record the same test case at the same time**, each keeping
their own verdict and their own notes.

It exists because the artifact-based checklist could only ever have one writer: the artifact
"editor" role is a Team/Enterprise feature, so a teammate on a shared link is a read-only viewer and
their taps never save. This is the same interface with a store behind it.

## How it stays correct with two writers

Each tester owns exactly one blob per run — `qa/runs/<runId>/entries/<lowercase-address>.json` —
and only ever writes that one. Two people recording the same case touch **different objects**, so
there is nothing to resolve between them and no way for one tester's work to overwrite another's.
`GET /api/state` reads every shard of one run and merges.

Within one tester there *is* a conflict to handle, because the workflow expects a phone on the PWA
and a laptop on admin at once. Three things make that safe:

- Saves send **field-level deltas**, not whole entries or shards. A status click sends only the
  status, and a note edit sends only the note, so either device can preserve the other's field.
- Each write is conditional on the ETag that was read (`ifMatch`); a losing write re-reads,
  re-merges and retries rather than overwriting blind. The first write is create-only, so two
  clients that both saw an absent shard cannot both replace it and report success.
- The poll adopts your own entries too, but rejects an own-entry snapshot that began before a local
  edit was confirmed. That lets the phone and laptop converge without allowing a slow GET to roll
  the UI back after `saved ✓`.
- Every save and run action runs under one **store lock** (`qa/lock.json`, a create-only
  object with an eight-second lease). A save validates its run and writes its shard under the same
  lease a run action takes to close that run, so a run cannot close between the check and the write,
  and one tester's two clients never interleave. A lease that outlives its holder is taken over
  conditionally, and a holder releases by expiring its own lease conditionally on the version that
  carries its token, so an old holder can never remove a successor's lease. Contention is a few
  polls, then a 503 the page answers by keeping its outbox and retrying.
- A run's roster is everyone who recorded into it plus everyone allowlisted now. Removing an
  address from `QA_ALLOWLIST` stops it making requests; it never rewrites a run's history or hides
  a former tester's verdicts from a comparison, because reads enumerate the run's shard prefix.

Ordering is by **arrival at the server**, which restamps every entry it stores. Client clocks are
never trusted: a device an hour fast would otherwise win every comparison forever, silently dropping
every later correction from the other device.

Two more details that look like bugs if you get them wrong:

- Private blob reads are CDN-cached for up to 60s, so every read passes `useCache: false` and goes
  to origin. Writes deliberately set no `cacheControlMaxAge` — the store's documented floor is 60s,
  and a rejected write is a lost verdict.
- Every keystroke lands in `localStorage` before any network call, so a reload, a crash, a closed
  tab, or a failed save never costs anyone their notes — a pending delta outlives the page session
  and goes out on the next open **against the run it was recorded in**, and is dropped only once
  the server confirms the write. The page says "not saved — kept locally, retrying" rather than
  claiming success. A queue whose run has closed in the meantime is not sent anywhere on its own;
  see **Work stranded by a closed run** below.

## Runs

A **run** is one team pass over the catalog. The store keeps a small index at `qa/runs.json`
(label, environment, who opened and closed it and when, the catalog revision and optional build
SHAs) beside the per-run shards. Production, beta, and local can each have one open run. An
environment can also have none. The page remembers each tester's selected environment on that
browser and starts at beta on a first visit.

- The first authenticated request after the runs deploy copied every pre-runs shard
  (`qa/entries/<address>.json`) byte for byte into **Run 1 · Baseline** and opened it in beta.
  The copies and index are create-only. Legacy shards remain available to the pull tool's
  fallback. Existing run indexes need no migration.
- Any allowlisted tester can **Open run**, **Close run**, or **Start new run** in the selected
  environment. Starting a new run closes that environment's open run, if any, and opens the
  successor in the same ETag-conditional index write. Run numbers increment across environments.
  Closed runs stay readable. The new run carries tester names in empty shards.
- A run action can include `expectedOpenRun`, the run ID the tester confirmed or `null` if the
  environment had none. A stale expectation or a concurrent change in that environment returns
  `409` with the fresh index. The server retries index conflicts caused by another environment.
- `GET /api/state` reads a named run with `?run=<id>`, or an open run with
  `?environment=<env>`. Without either, it reads beta, then the sole open run if beta has none.
  With no clear default, it returns `400` and lists the open runs.
- `POST /api/state` writes to any open run by ID. Closed and unknown runs are refused before
  writing, with a reason and the `openRuns` map. Pre-runs clients that omit the ID use the same
  default as a read. If a run closes mid-write, the server restores the shard only if the
  racing write still owns that exact version. This preserves any later acknowledged write.
  The server returns `409` if that environment has no successor, or reapplies the delta to
  its open run and returns the receiving run with `retargeted: true`.
- The page renders closed runs read-only and can compare the selected run with an earlier closed
  run. The tally shows fixed, still failing, regressed, and newly walked cases. **Re-QA** shows
  what the compared run left failing or blocked. Verdicts from retired cases appear on active
  successors named by the catalog's `replacedBy` chain and are labeled *inherited*.

### Work stranded by a closed run

A pending queue is keyed by tester and run (`qa-outbox:<address>:<runId>`). When a run closes, what
happens to it depends on who typed it, because the page cannot tell a verdict recorded a minute ago
from one recorded on another day:

- **Typed in this page session** follows a rollover in the active environment. If the run closes
  without a successor, the queue stays under the closed run and the page offers it when that
  environment has an open run again. Switching environments keeps unsent work under its original
  run and retries it when the tester returns to that environment.
- **Recovered from storage** stays under the run it was recorded in if that run closes. The
  page shows how many cases the queue holds and when the tester last edited them. The tester can
  send it to the open run in the same environment or keep it for later.
- **Saved before runs existed** waits for an open beta run. That queue has no run ID, and beta
  is where the recorder migrated the legacy baseline. When both queues exist, the beta queue
  keeps its edits and fills missing fields from the legacy queue.

This is not hypothetical tidiness. On 2026-09-22 a PWA walk from two days earlier — held locally
because every save had been refused since the shard passed a kilobyte — was adopted by a rollover
three seconds after the new run opened, and that run read as already walked while the run the
verdicts were taken against stayed empty.

`updatedAt` on a stored queue is when the **tester** last changed it, not when the page last wrote
it; stamping every write would reset the age each time a page re-persisted recovered work. A queue
an older page left carries no stamp, and the offer omits the age rather than inventing one. Ages
render through `Intl.RelativeTimeFormat`, so they follow the tester's language without a phrase per
unit in each locale file.

N/A means out of scope, and a skipped case has no entry. Record into the run for the environment
you tested. If you record a verdict in another environment's run, prefix the note with `[beta]`,
`[prod]`, `[local]`, or `[alpha]` for the environment you actually used. Alpha always needs a
prefix because it has no run of its own.

The deployed functions and local server share the run lifecycle and index validation in `runs.ts`.

### The trust boundary

The signing address is the identity. `QA_ALLOWLIST` contains addresses only, and the server accepts
state reads and writes only from a valid session for an address that is still on that allowlist. A
tester sets a display name after their first sign-in; the name is a label inside their address-owned
shard and never decides which shard a request may write. If two testers choose the same name, the app
adds shortened addresses to keep their entries distinct.

Sign-in uses an ERC-4361 Sign-In With Ethereum message. The server creates the exact message, binds it
to the request origin and URI, verifies the wallet signature, and stores a 12-hour HMAC-authenticated
session in an `HttpOnly; Secure; SameSite=Lax` cookie. The endpoint rechecks the allowlist on every
request, so removing an address revokes its existing session. Every state-changing request must also
carry the app's exact `Origin`; `SameSite` alone would still admit a compromised sibling subdomain.
Nonces carry an HMAC-authenticated five-minute expiry. After the signature and allowlist checks pass,
the server hashes the nonce and creates a private Blob marker with overwrite disabled. Only the first
request can create that marker, so the same signed challenge cannot mint a second session. If the
marker write fails and the server cannot prove another request already created it, sign-in returns
`503` and does not set a cookie. Markers contain only `used`; wallet addresses, messages, and
signatures are not written there.

This proves control of an allowlisted externally owned account at sign-in. It does not verify a
person's real-world name, support ERC-1271 contract-wallet signatures, protect a compromised wallet or
browser origin, or hide one tester's notes from another allowlisted tester. An allowlisted tester can
read the shared run and change only their own address-owned shard.

## Driving runs from an agent

Use the agent's own allowlisted wallet and keep its signing key and session cookie private.

1. Call `GET /api/auth?address=<wallet>` on the recorder origin. Sign the exact returned
   `message` with that wallet before the five-minute challenge expires.
2. Send `{ "message": "...", "signature": "..." }` to `POST /api/auth`. Keep the session
   cookie from `Set-Cookie` and send it with subsequent requests. Send the recorder's exact
   `Origin` on every state-changing request, including sign-in and run actions.
3. Read `GET /api/runs`. To open a run, send `POST /api/runs` with `action: "open"`, the
   `environment`, a `label`, and `expectedOpenRun: null`. To close a run, send `action: "close"`
   with the environment and its current run ID in `expectedOpenRun`. Use `action: "rollover"`
   with a label to close the inspected run and open its successor in one write. Opening and
   rollover also accept optional `builds` and `catalog`. On `409`, inspect the returned index
   before deciding whether to act again.
4. Batch changes for several cases in one `POST /api/state`. Set `run` to the exact run ID and
   key the `entries` delta by Test ID. A status uses `s`, a note uses `n`, and
   `{ "delete": true }` clears a case. Send only fields you changed. Check the receiving run in
   the response and read it back with `GET /api/state?run=<id>`.

Use labels that identify the pass, such as `Production weekly YYYY-Www`, `Release <version>`,
or `Beta YYYY-MM-DD`. Check the environment's history for the label before repeating an action
after an uncertain response.

## Layout

| Path | What it is |
|---|---|
| `index.html` | The whole UI — static, inline CSS/JS, no bundler |
| `auth.ts` | SIWE message, nonce, allowlist, cookie, session verification, and the caller resolver both endpoints share |
| `runs.ts` | Run selection, index validation, the legacy baseline, and run transitions shared by the functions and `dev.mjs` |
| `store.ts` | The Blob-facing half: shard shape, create-only and ETag-conditional writes, the run index, and the one-time migration |
| `api/auth.ts` | `GET` issues a challenge, `POST` consumes it once and creates a session, `DELETE` signs out |
| `api/state.ts` | Authenticated `GET` merges one run's shards. Authenticated `POST` merges the caller's delta into the named open run |
| `api/runs.ts` | Authenticated `GET` lists the runs and open IDs by environment. `POST` opens, closes, or rolls over one environment |
| `locales/{en,es,pt}.json` | Journey controls, roles, case instructions, handoffs, and gates in each supported language |
| `build.mjs` | Copies the page and Warm Earth radius tokens, then projects the active catalog (with the retired ids each case replaces and the catalog revision) and journey locales into `dist/catalog.json` |
| `dev.mjs` | Loopback-only rehearsal server with a local identity bypass and state in `tmp/qa/` (`runs.json` plus `runs/<runId>/<name>.json`; `QA_DEV_STATE_DIR` points it elsewhere) |
| `vercel.json` | Deployment settings. Its install is filtered to this package (`--filter @green-goods/qa`) because nothing here needs the other workspaces: `build.mjs` runs on node builtins alone, and the functions import only `@vercel/blob` and `viem`. Adding a dependency to `package.json` is enough for it to install; importing a sibling workspace is not, and would need the filter widened |

Case **definitions** come from `scripts/data/qa-test-catalog.json` at build time, so a deployment is
pinned to the catalog revision it shipped with and a case cannot change shape mid-session. Only
active cases ship; retired rows stay in the catalog as an audit trail. Catalog v3 also projects
top-level `journeys`: ordered choreography over active Test IDs, with lanes, phases, Act/Verify
roles, handoffs, and known gates. `case.kind: "journey"` remains the category of an individual
case; top-level journeys describe how multiple cases are walked together.
Journey copy lives in the three locale files beside the page. The build requires every locale to
cover the same journeys, lanes, phases, case instructions, handoffs, and gates, and requires English
to match the canonical catalog so the two sources cannot quietly drift.

### Regression and rollout scope

The Green Goods Website, Green Goods App, Green Goods Hub, Docs, Agent Reporting, and QA Operations tabs define
regression checks. Confirm the deployment and prerequisites before running them; an `active` case
means available to test, not deployed or passed.

**Rollout Readiness** is separate. Every `ROLL-` case carries an `in-progress` tag, an
`In progress:` scenario label, and an `Activation gate:` prerequisite. Its journeys use only
rollout cases and carry the same visible label. The catalog validator rejects mixed journeys or
missing gates. Select `--surface rollout` when preparing a rollout-only workbook. A release owner
must confirm activation and review the definitions before rollout coverage becomes part of the
shipped release's regression scope; preserve issued IDs and their histories.

The required CI Guidance integrity job runs `agent-tools-test` for QA application and tooling
changes, including the catalog, localization, authentication, concurrent recording, run rollover,
and reporting tests. It also checks the append-only ID ledger. These automated checks do not
replace the authenticated two-person recording journey (`QA-001` through `QA-004`).

## Journey mode

**Walk** remains the default order. **Priority** keeps its P0/P1/P2 bands. **Journey** can cross
Admin and PWA in the order two people experience a workflow, grouping rows by phase instead of area
or priority.

- **Journey** chooses the shared flow. **Part** narrows to steps where that lane acts or verifies,
  with the selected role requirements shown beside it.
- **View** remains independent: it chooses whose recorded results are shown, not which role the
  current browser is playing.
- Journey starts at **All surfaces** and can be narrowed to a participating surface.
- Journey language follows the tester's saved choice, then their browser language, with English as
  the fallback. It covers the controls, choreography, and case instructions; cases outside Journey
  mode retain the established English copy.
- Journey, Part, surface, and scroll position live only in `sessionStorage`. Tester names and role
  assignments do not enter the public catalog or shared store.
- A known gate is shown as context and never writes a verdict. The tester records Blocked only
  after they encounter that gate.

The first pair of journeys covers the service relay from the Green Goods protocol pool to a Garden
and then to its member, plus a separate discretionary Protocol treasury top-up. The relay uses two
commitment records: the protocol Request stays in the protocol pool with the Garden as provider,
then the Garden creates a separate local commitment for its member. The treasury top-up has no
commitment identity and does not substitute for earned compensation.

Two-person sessions use two allowlisted wallets throughout. The protocol reviewer and garden member
each select their own Part, wait for the other person to observe every named handoff, and may both
record a verdict on explicitly shared verification cases. Existing results remain keyed only by Test
ID and signing wallet, so Journey mode needs no state API, Blob, or migration change.

## Run it locally

```bash
node packages/qa/build.mjs && node packages/qa/dev.mjs
```

Serves <http://127.0.0.1:4610> with state in gitignored `tmp/qa/`. It binds only to `127.0.0.1` and
does not use a wallet or the production allowlist. Open `?as=Afo`, `?as=Nansel`, or `?as=Gui` to pin
that browser to a local test identity. A pre-runs `tmp/qa/<name>.json` store migrates into Run 1
on the first request exactly like the deployment, so the rollover, the closed-run refusal, and
the compare can be rehearsed locally before a session. The bypass is implemented only by `dev.mjs`; it is not imported
by either deployed function and `dist/` contains only the static page, catalog, and generated
radius-token stylesheet.

Loopback is a network boundary, not user authentication. Other processes or users on the same
machine can reach the rehearsal server. Keep only disposable local QA state there.

It is not a mid-session fallback. Its state is a separate store — it neither reads the deployed
shards nor pushes back to them — so a session split across both leaves results in two places and
`qa:pull` sees only one of them.

## Required environment

Set these in the Vercel QA project. The CLI reads `BLOB_READ_WRITE_TOKEN` from the process environment
or the repository root `.env`; do not add a package-level `.env`.

| Variable | Requirement |
|---|---|
| `QA_SESSION_SECRET` | A private random value of at least 32 characters. A missing or shorter value makes every auth and state request fail closed with `503`; there is no fallback secret. |
| `QA_ALLOWLIST` | A JSON array of unique Ethereum addresses, for example `["0x1111111111111111111111111111111111111111","0x2222222222222222222222222222222222222222"]`. Names do not belong here. Missing, empty, duplicate, or malformed values admit nobody. |
| `BLOB_READ_WRITE_TOKEN` | Token for the private QA Blob store. State reads/writes and one-shot nonce markers require it; if unavailable, no session is minted. Vercel injects it when the store is connected; `qa:pull` and `qa:status` need it locally. |

## Deploy (one-time setup)

1. **Create a private Blob store** — Vercel → Storage → Create → Blob → access **Private**. Private
   is required: results are internal QA notes and must never be reachable by URL.
2. **Create the project** — import this repo, set **Root Directory** to `packages/qa`, and
   connect the Blob store to it (that injects `BLOB_READ_WRITE_TOKEN` automatically — never set it
   by hand).
3. **Enable "Include source files outside of the Root Directory in the Build Step"** — required, not
   optional. `build.mjs` reads `scripts/data/qa-test-catalog.json` from the repository root, which
   the build sandbox excludes without this, and the deploy fails on a missing catalog. The
   Storybook project (`packages/shared/vercel.json`) needs the same setting for the same reason.
4. **Set wallet authentication environment** — add `QA_SESSION_SECRET` and `QA_ALLOWLIST` as described
   above. Confirm the connected Blob store supplied `BLOB_READ_WRITE_TOKEN`.
5. **Verify** before relying on it: use two allowlisted wallets in two browser profiles, sign in, and
   record a verdict **and** a note on the same case in both. Both marks and both notes must appear. A
   human performs the wallet signatures; automated QA must not sign on their behalf.

## Getting results back into the repo

```bash
bun run qa pull --slug <slug> --run open:production
```

The pull reads one run's shards from the Blob store and writes `results.csv` and `qa-state.json`
under `tmp/qa-session/<slug>/`. It needs `BLOB_READ_WRITE_TOKEN` in the process environment or
root `.env`. Select a run ID, `open:<environment>`, or `latest-closed:<environment>`. Plain
`open` and `latest-closed` prefer beta and otherwise require a single matching environment.

Pull an earlier closed run from the same environment into `tmp/qa-session/<slug>/previous` for
`qa report --previous`. The public projection from `bun run qa status` uses the same selection
as `--run open`. The tools read Blob directly and work even when the app deployment is down.
Keep the pulled artifacts under gitignored `tmp/`.

A pull that would land on an existing session **refuses**, because severity, redactions and rows
added by hand live only in the pulled files and never in the store. Pull the refresh somewhere new
with `--out`, or pass `--force` to say the local copy is expendable.

## Deliberately not here yet

Dev-stack/PM2 registration, ERC-1271 contract-wallet authentication, severity capture in the UI,
nonce-marker cleanup, and screenshot upload.
