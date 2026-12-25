---
name: green-goods-dev-surface
description: Use when working in Green Goods and needing the local client, admin, docs, Storybook, agent, indexer, or Anvil Arbitrum fork.
---

# Green Goods Dev Surface

Follow [ONBOARDING.md](../../../ONBOARDING.md) for setup and environment selection.
The default `bun run dev` targets live Arbitrum; confirmed transactions are real.
Use `bun run dev -- web` without team credentials. `bun run dev -- prod` is team only: it needs
`VITE_ENVIO_INDEXER_URL` set in the shell to the hosted indexer URL.

`bun run dev` runs `node scripts/dev/stack.js` with local as its default mode. It starts client, admin, agent and indexer under PM2 against live Arbitrum One, prints local URLs, streams logs in the foreground, and cleans up owned services on Ctrl-C. Start OrbStack or Docker Desktop first; Docker readiness is checked before services launch, and a missing local Docker socket is redirected to a running OrbStack socket.

Docs and Storybook are optional: `bun run dev -- full` includes them and opens browser tabs. Tunnels are explicit through `node scripts/dev/tunnel.js`.

Client and admin listen on `127.0.0.1` only. `GREEN_GOODS_DEV_LAN=true bun run dev` opens them to the local network for device testing; the tunnel does not need it. The launcher refuses to reuse a running server that was started with the other setting. See [Test on a phone or tablet](../../../ONBOARDING.md#test-on-a-phone-or-tablet).

Default ports (docs and Storybook require `bun run dev -- full`):

- `3001`: client PWA and editorial website
- `3002`: admin UI
- `3003`: docs
- `3004`: Storybook
- `3005`: agent/API
- `3006`: indexer GraphQL/Hasura
- `3007`: indexer service
- `3008`: indexer Postgres
- `3009`: Anvil Arbitrum fork, started only by explicit `bun run dev -- fork`

The default clears fork settings, keeps the browser API on the local agent, and permits production wallet and passkey transactions. For explicit fork transaction QA, stop the owning launcher, run `bun run dev -- fork`, and add RPC `http://127.0.0.1:3009` with chain id `42161` to a dedicated dev browser wallet and use an Anvil-funded private key from `packages/contracts/.generated/runtime/arbitrum-fork.json`. The launcher silences Anvil startup output and redacts the fork endpoint in that generated file so provider credentials do not appear in logs. Mock-auth URLs do not sign transactions.

After `bun run dev` is up, run `bun run dev:smoke` for a current
local proof. It checks both client presentations and admin,
local agent `/health`, live Arbitrum chain id `42161`, deployed contract bytecode,
local Envio/Hasura GraphQL, local indexer service
health, and the Postgres TCP listener. The Docker indexer is local
infrastructure, but it mirrors the configured live networks; set
`ENVIO_API_TOKEN` in the root `.env` when you need fresh catch-up and a passing
indexer-lag proof. Without it, HyperSync can return `429 Too Many Requests` and
the smoke should fail on lag instead of claiming the local mirror is current. It
never submits transactions. `bun run dev:smoke -- fork` selects Anvil checks. The
indexer continues to mirror live networks in fork mode and does not ingest
Anvil-only writes. Restart the owning launcher before switching profiles; never
reuse a fork process as a live one.

For production-backed local review, team members use
`VITE_ENVIO_INDEXER_URL=<hosted indexer URL> bun run dev -- prod` from the repo root.
It starts the local client, admin, docs, and Storybook against Arbitrum One, the
hosted production indexer, and `https://agent.greengoods.app`. It does not start
local Anvil, the local indexer, the local agent, or a tunnel. Wallet-confirmed
transactions are real Arbitrum writes in this mode; the automatic smoke is
read-only. Expected ports are `3001`-`3004` only; `3005`-`3009` should stay
free. From the shared workbench, inspect this mode with
`dev status green-goods:prod` or `dev health green-goods:prod`. Use
`dev launch green-goods:prod` only when you want the workbench to start and open
that explicit mode.

For indexer work against live Arbitrum, use `bun run dev -- prod-mirror`. It starts
the same browser surfaces plus local Postgres/Hasura/Envio on ports `3006`-`3008`
while keeping the chain target at Arbitrum One. Expected ports are `3001`-`3004`
plus `3006`-`3008`; Anvil on `3009` should stay stopped. From the shared
workbench, inspect this mode with `dev status green-goods:prod-mirror` or
`dev health green-goods:prod-mirror`. Use `dev launch green-goods:prod-mirror`
only when you want the workbench to start and open that explicit mode.
`bun run dev:health -- prod-mirror` requires `ENVIO_API_TOKEN`; without it, the
containers can start but HyperSync may rate-limit and the smoke should fail on
mirror lag.

`dev health all` checks the default local Green Goods surfaces; docs and Storybook are opt-in. When
production-backed Green Goods is the intentional active mode, use
`dev health green-goods:prod coop portfolio greenpill-network wefa`.

`bun run dev:smoke -- prod` verifies local browser ports, Arbitrum RPC chain id
`42161`, deployed Arbitrum contract bytecode, production agent `/health`, indexer
GraphQL metadata, and indexer lag against Arbitrum head. It never submits
transactions. Use `--max-indexer-lag-blocks <blocks>` only when intentionally
debugging a stale indexer mirror.

Useful native commands:

```sh
bun run dev
bun run dev -- web
bun run dev:smoke
bun run dev -- full
bun run dev -- fork
bun run dev:smoke -- fork
bun run dev:smoke -- full
bun run dev -- prod
bun run dev:health -- prod
bun run dev -- prod-mirror
bun run dev:health -- prod-mirror
bun run dev:smoke -- prod
bun run dev:smoke -- prod-mirror
bun run dev:health
bun run dev -- stop
bun run --cwd packages/contracts dev:arbitrum-fork
```

For cross-repo orchestration from anywhere, use the global workbench:

```sh
dev launch green-goods
dev launch green-goods:client
dev launch green-goods:prod
dev launch green-goods:prod-mirror
dev status green-goods:prod
dev health green-goods:prod
dev status green-goods
dev health green-goods
dev stop green-goods
```

Do not call `.dev-surfaces/run.mjs`; this repo should not have that wrapper.
