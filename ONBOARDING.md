# Onboarding to Green Goods

Use this procedure with a coding agent or follow it yourself. The [README](README.md)
explains the product; [AGENTS.md](AGENTS.md) owns repository rules. Run commands from
the repository root unless a command specifies `--cwd`.

## Before setup

1. Read `AGENTS.md`, inspect the current branch and working-tree changes, and preserve
   work belonging to other sessions. Do not switch branches during shared-checkout work.
2. Check Node, Bun and Git against [.mise.toml](.mise.toml). Use WSL2 on Windows.
   In an existing checkout, run `bun run dev:health -- --profile web` before reinstalling
   anything. Check the reported dependency or service first. A missing personal skill
   in the Linux guest does not prevent the app from running.
3. Inspect existing services with `bun run dev -- status`. Reuse compatible services.
   Only the owning session may stop them. Check which checkout serves the browser before QA.
4. Choose the public-contributor path without shared credentials, or the team path
   with 1Password access and Docker. Do not print environment values or credentials.

Setup may install dependencies and missing tools. Agents must honor the installation
permissions in `AGENTS.md`; if installation is not authorized, report that dependency
before proceeding. An existing root `.env` is preserved on setup reruns.

## Public contributor path

The isolated profile works on a local machine as well as in a worktree or container.
It avoids host-tool installation and writes non-secret defaults only when `.env` is absent.

```bash
npm run setup -- --profile isolated
bun run dev:health -- web
bun run dev -- web
```

When Bun is already available, `bun run setup -- --profile isolated` uses the same setup.
The `web` mode starts local app, hub, docs, and Storybook. It needs neither team secrets
nor Docker. It starts no indexer and no agent, so gardens and other indexed data do not load: the
app and hub show messages such as "This public record is temporarily unavailable". That, and
missing credentials for passkeys, wallets, or uploads, are capability limits, not proof of a
broken public setup.
Public browsing alone cannot verify account switching or offline recovery.

Open the printed app URL. The hub sign-in/access gate is expected without steward
credentials. Do not claim privileged workflows are verified. **This mode uses live Arbitrum and
permits real wallet-confirmed transactions; browsing verification must not submit transactions.**

### Indexed data without team access

To load gardens, run your own indexer. Start OrbStack or Docker Desktop, create a token at
[envio.dev](https://envio.dev/app/api-tokens), and set `ENVIO_API_TOKEN` to it in the root `.env`.
Envio rejects indexing requests without a token, and its free tokens expire. Stop the `web`
stack, then run:

```bash
bun run --cwd packages/indexer codegen
bun run dev:health -- prod-mirror
bun run dev -- prod-mirror
```

Data appears as the indexer replays history. Green Goods does not offer a public hosted
indexer; the `prod` mode is for team members who have its URL.

## Team path

Start OrbStack or Docker Desktop before launching local indexer services.

Existing `.env` files are kept. Review readiness before explicitly replacing local credentials.
**Confirmed transactions affect live Arbitrum.**

```bash
npm run setup -- --profile host
test -f .env || bun run env:sync
bun run env:check
bun run dev:health
bun run dev
```

Host setup reports how to configure the environment; it does not fetch shared secrets.
The sync resolves the 1Password references in `env.schema`, the one checked-in environment file,
and writes the root `.env`. The [environment guide](https://docs.greengoods.app/builders/getting-started#environment)
explains 1Password access and personal credentials. Never create package-level env files.

The default stack starts local app, hub, agent, and Docker indexer against **live
Arbitrum One**. Confirmed wallet and passkey transactions are production transactions.
The indexer needs `ENVIO_API_TOKEN` to replay history; service health alone does not prove
that replay has caught up. Uploads and messaging require their own service credentials.

## Development modes

Use `bun run dev -- <mode>`, with the same mode for health and smoke:

| Mode | Local services | Chain and data |
|---|---|---|
| `local` | hub, app, agent, indexer | Default; live Arbitrum and local APIs |
| `full` | docs, hub, app, agent, indexer, storybook, browser | Live Arbitrum and local APIs |
| `fork` | anvil-arbitrum, hub, app, agent, indexer | Local Arbitrum fork; indexer still reads live networks |
| `web` | docs, hub, app, storybook, browser | Live chain; no indexer or agent, so indexed data loads only if they already run |
| `prod` | docs, hub, app, storybook, browser | Team only: live chain, hosted agent, and the hosted indexer from `VITE_ENVIO_INDEXER_URL` |
| `prod-mirror` | docs, hub, app, indexer, storybook, browser | Live chain, hosted agent, local live-data indexer |

Service names select a narrower launch: `bun run dev -- app hub` does not start
its agent or indexer dependencies. Stop the owning launcher before changing modes.

For fork testing, use a dedicated browser profile and a disposable Anvil-funded wallet.
Local account details are in `packages/contracts/.generated/runtime/arbitrum-fork.json`.
Configure RPC `http://127.0.0.1:3009`, chain `42161`. The file redacts the upstream fork
endpoint. Restarting Anvil resets local chain state; the indexer does not ingest these
local writes. Passkeys are blocked in fork mode. Mock authentication does not sign transactions.

### Test on a phone or tablet

The App (3001) and Hub (3002) dev servers listen on `127.0.0.1` only, so other devices cannot
reach them until you choose one of these:

- **Tunnel**, for the PWA, which needs a trusted HTTPS address: start the stack with
  `VITE_ENABLE_SW_DEV=true bun run dev`, since the App's dev server leaves out the web manifest and
  service worker otherwise. Then run `node scripts/dev/tunnel.js`. It needs `cloudflared` and prints a
  public address for each server. Anyone with the address can open your dev server until you press
  Ctrl-C.
- **Local network**, for layout and touch checks: start the stack with
  `GREEN_GOODS_DEV_LAN=true bun run dev`, then open `https://<your computer's IP>:3001` and accept
  the certificate warning. Use this only on a network you trust. In a VM or container, the host must
  also publish the ports.

Both need the servers to run on HTTPS. With `SKIP_MKCERT=true`, `DEVCONTAINER=true` or `CI=true` they
run on plain HTTP: the tunnel cannot connect to them, and the apps do not start on another device.

Stop a running stack before you change `VITE_ENABLE_SW_DEV` or `GREEN_GOODS_DEV_LAN`. The launcher
refuses to reuse a server that was started with a different value.

Expect missing data on the phone. The default stack gives the browser `http://localhost:3006` for
indexed data and `http://127.0.0.1:3005` for the Agent API, and on a phone both addresses mean the
phone itself. Gardens and other indexed records do not load, and uploads fail.

Without team access, check screens that need indexed data on the computer that runs the stack. A local
indexer does not help on the phone, because the apps ask for it at `localhost`.

Team members who have the hosted indexer URL can load indexed data on the phone. Stop the stack and
start it in `prod` mode, keeping the setting you chose above. On the local network, run
`GREEN_GOODS_DEV_LAN=true VITE_ENVIO_INDEXER_URL=<hosted indexer URL> bun run dev -- prod`. For the
tunnel, replace `GREEN_GOODS_DEV_LAN=true` with `VITE_ENABLE_SW_DEV=true`. Put the indexer URL in the
command, because `prod` mode does not read it from the root `.env`. Uploads still fail in this mode,
because the hosted Agent accepts only listed web addresses.

Test passkeys in a browser on the computer that runs the stack, because the dev servers accept them
only at `localhost`. To try one through a tunnel, keep the tunnel running, stop the stack, and start it
again with `VITE_PASSKEY_RP_ID` set to the tunnel's hostname. That passkey stops working when the
address is gone, so never keep funds in its account.

## Verify and hand off

Run `bun run dev:smoke -- <mode>` after startup. Automatic smoke checks reachability and,
for connected modes, chain/indexer readiness. It submits no transactions. If replay is
behind, leave the owning launcher running and rerun smoke after catch-up.

For browser checks, follow [Browser Evidence](AGENTS.md#browser-evidence) and label the
engine and session. Use the [dedicated QA workflow](docs/docs/builders/quality/automated-qa.mdx)
for wallet checks. Keep personal wallets out of QA. The keyless test wallet can exercise
account switching locally. If the dedicated Brave profile is unavailable, keep authenticated
proof pending. A local result applies only to the checkout you tested.

Keep the launcher in the foreground; Ctrl-C stops only its services. A detached stop uses
`GREEN_GOODS_DEV_OWNER=<same-owner> bun run dev -- stop`. Never stop an unknown listener.

Finish onboarding by reporting:

- The setup path, selected mode, and URLs that were actually verified.
- Missing credentials, services, or browser access and the workflows they block.
- The package that owns the contributor's first task and its nearest `AGENTS.md`.
- The next targeted check selected with `bun run check --plan -- --intent qa`.

Use [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution process and
[the command reference](scripts/README.md) for specialist tooling. Agent-specific harness
notes live in [the Claude harness guide](.claude/context/claude-code.md).
