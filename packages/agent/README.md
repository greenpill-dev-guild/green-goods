# @green-goods/agent

Platform-agnostic bot for Green Goods. Currently supports Telegram, with architecture designed for Discord and WhatsApp.

📖 **[Agent Documentation](https://docs.greengoods.app/builders/packages/agent)** — Bot architecture and deployment guide

## Local development

Follow [repository onboarding](../../ONBOARDING.md) for tools and the root environment.
The default `bun run dev` starts the local API with Telegram disabled alongside the browser
apps and indexer. To start only that API surface, use `bun run dev -- agent`; dependencies
must already be available. All commands in this guide run from the repository root.

Use the package-native command only when intentionally testing the messaging runtime with
its required credentials: `bun run --cwd packages/agent dev`.
Select focused tests with `bun run check --plan -- --intent qa`.

## Deploy to Fly.io (recommended)

> Production deployment. Webhook mode. Routines consume the deployed URL as `BOT_API_URL`.
> The active Fly config is the repo-root `fly.toml`, not a package-local config file.

**Prereqs**
- Telegram token (`TELEGRAM_BOT_TOKEN`) from BotFather
- 32+ char `ENCRYPTION_SECRET`
- 32-byte hex or base64 `SAVED_OFFERS_ENCRYPTION_KEY`
- 32-byte hex or base64 `JOIN_REQUESTS_ENCRYPTION_KEY` when the join-request queue is enabled
- Canonical production audience in `SAVED_OFFERS_AUDIENCE`
- Trusted reverse-proxy hop count in `AGENT_TRUSTED_PROXY_HOPS`
- 32+ char `BOT_API_TOKEN` (bearer token that routines use to call `/api/messages` and its attachments proxy)
- Pinata JWT (`PINATA_JWT`) when the deployed agent should sign browser upload URLs
- [`flyctl`](https://fly.io/docs/flyctl/install/) installed and authenticated
- Config file: `fly.toml` at the repo root. Keep it there so the Docker build context includes the workspace root `package.json`, `bun.lock`, `packages/`, `docs/`, and `scripts/`.

**One-time setup**

Run from the repo root:

```bash
# Create the app without deploying (allows secrets + volume first)
flyctl launch --no-deploy --config fly.toml --dockerfile packages/agent/Dockerfile

# Persistent volume for the SQLite database
flyctl volumes create agent_data --config fly.toml --region jnb --size 1

# Plain settings such as the chain and feature flags live in fly.toml. Browser
# origins, trusted-proxy policy, and the saved-offer audience are secrets. A secret
# silently overrides an [env] value of the same name, so never set one in both places.
flyctl secrets set --config fly.toml \
  TELEGRAM_BOT_TOKEN=<botfather-token> \
  ENCRYPTION_SECRET=<32+-char-secret> \
  SAVED_OFFERS_ENCRYPTION_KEY=<32-byte-hex-or-base64-key> \
  BOT_API_TOKEN=<routine-auth-bearer-token> \
  PINATA_JWT=<pinata-jwt-for-upload-signing> \
  POSTHOG_AGENT_KEY=<optional> \
  TELEGRAM_WEBHOOK_SECRET=<random-string> \
  AGENT_ALLOWED_ORIGINS=<comma-separated-browser-origins> \
  AGENT_TRUSTED_PROXY_CIDRS=<fly-proxy-cidr> \
  AGENT_TRUSTED_PROXY_HOPS=<proxy-hop-count> \
  SAVED_OFFERS_AUDIENCE=<agent-host>

# First deploy
flyctl deploy --config fly.toml
```

**After first deploy**

```bash
# Confirm the URL
flyctl status --config fly.toml

# Custom domain is configured in fly.toml:
# WEBHOOK_URL=https://agent.greengoods.app

# Re-deploy after changing fly.toml env or Docker build inputs
flyctl deploy --config fly.toml

# Verify health
curl https://agent.greengoods.app/health

# Talk to the bot in Telegram (/start, /status)
```

**Health contract**

- `/health` is the Fly machine health endpoint. It should return HTTP 200 with `status: "ok"`.
- `/ready` is stricter and currently includes the optional voice transcription model. It can return HTTP 503 with `AI model is still loading` while the bot, webhook, and routine API are still usable.
- Fly checks must use `/health`, not `/ready`, until voice processing is required for launch readiness.

When reporting is enabled, use `GET /reporting/ops/health` with the operator bearer token.
The `worker` field is `stopped` before the scheduler starts, `ready` while it runs and
`draining` once shutdown stops new claims. Check `controls` separately for operator pauses.
If HTTP has already closed, look for `Reporting worker draining` in the Agent log.

A planned restart can interrupt intake on the single writer. On `SIGTERM`, the worker tries
to finish its current unit within the shared 25-second shutdown budget. Fly allows 30 seconds.
The next process resumes durable work. A crash after Telegram accepts a reply but before
SQLite records the result can still cause a duplicate reply.

**Prevent suspended or crashed state**

The production config intentionally keeps one machine warm:

- `auto_stop_machines = 'off'`
- `auto_start_machines = true`
- `min_machines_running = 1`

Do not change those values unless intentionally scaling the agent down. After every deploy or secret change, wait for this exact shape before calling the deployment healthy:

```bash
flyctl status --config fly.toml
flyctl checks list --app green-goods
curl -fsS https://agent.greengoods.app/health
```

Expected result: one `app` machine in `started`, checks `1 total, 1 passing`, and `/health` returning HTTP 200. If the Fly UI shows a gray icon, confirm whether the machine is briefly `starting` or `replacing` during deploy:

```bash
flyctl machines list --app green-goods
flyctl releases --app green-goods --image
flyctl logs --app green-goods --no-tail
```

If the state stays `stopped`, `crashed`, `replacing`, or `0/1` checks after the deploy window, treat it as degraded. Inspect logs before restarting or rolling back so the failure reason is not lost.

**Telegram webhook check**

Run from inside the Fly machine when you need to verify Telegram delivery without printing the bot token:

```bash
flyctl ssh console --app green-goods -C 'bun -e "const token=process.env.TELEGRAM_BOT_TOKEN;if(!token)throw new Error(\"missing token\");const res=await fetch(\"https://api.telegram.org/bot\"+token+\"/getWebhookInfo\");const body=await res.json();const info=body.result||{};console.log(JSON.stringify({ok:body.ok,url:info.url,pending_update_count:info.pending_update_count,last_error_date:info.last_error_date,last_error_message:info.last_error_message,max_connections:info.max_connections},null,2));"'
```

Expected result: `ok: true`, `url: "https://agent.greengoods.app/webhook/telegram"`, and `pending_update_count: 0`.

**Plug into routines**

In `claude.ai/code/routines` under the `green-goods` environment, the `bug-intake` routine already has `BOT_API_URL`, `BOT_API_TOKEN`, and `DISCORD_BUGS_CHANNEL_ID` wired. No new env vars are needed for the topic-capture flow.

On the Fly.io secret store (deployed agent), set one secret per topic type:

```
TELEGRAM_BUGS_TOPIC = <chat_id>_<thread_id>      # e.g. -1002847752257_311
TELEGRAM_IDEAS_TOPIC = <chat_id>_<thread_id>     # e.g. -1002847752257_312
```

The agent's mapping from env-var name to `inferredType` lives in `CAPTURE_TYPE_ENV_VARS` in [`config.ts`](src/config.ts). The routine reads `/api/messages?inferred_type=bug|idea`, claims each row with `PATCH { "status": "processing" }`, then marks it `triaged` or `rejected` — it never hardcodes chat or thread ids. Adding a new topic type later is a one-line code change in the agent + a new Fly secret.

The Green Goods `bug-intake` routine consumes captured topic messages from `/api/messages`, creates Linear Customer Needs for validated signals (with attachments uploaded to Linear via the `/api/messages/:id/attachments/:ordinal` proxy), and acknowledges each accepted record by posting in Discord — `#bug-report` for bug-source captures, `#product` for idea-source captures. The bot stays silent in the Green Goods chat itself: no DMs, no group replies, no reactions on capture.

Deploys: pushing to `main` ships the agent via Fly's GitHub integration. The `flyctl deploy` command above is for the cold-start / disconnected setup path, not the day-to-day flow.

Deploy the Agent's commitment metadata backup route before rolling out App or Hub builds that
require its receipt. If a browser cannot reach the route during rollout, affected promises stay
queued without spending retries until the Agent can confirm their backup. The Agent verifies the
original bytes served by the dedicated Pinata gateway, including metadata reused by Hub group
additions, and stores them by CID in `commitment_metadata_backups` on the existing SQLite volume.
For recovery, read the `bytes` BLOB for the CID from `DB_PATH` and write it to a file byte-for-byte
before uploading it. Keep the Agent volume snapshots available independently of Pinata.

## Deploy to Railway (legacy)

> Alternate path. Use Fly.io for new deployments; this section is retained for existing Railway-hosted instances. Cheapest/quickest path on Railway: start in polling mode so you don't need HTTPS/Webhook yet.

**Prereqs**
- Telegram token (`TELEGRAM_BOT_TOKEN`) from BotFather
- 32+ char `ENCRYPTION_SECRET`
- Railway project + a volume (e.g., `/data`)

**Build artifact**
- Dockerfile: `packages/agent/Dockerfile`

**Railway setup**
1) Create a new Service from this repo and select `packages/agent/Dockerfile`.
2) Add a Volume (e.g., name `agent-data`, mount path `/data`).
3) Set environment:
   - `TELEGRAM_BOT_TOKEN=...`
   - `ENCRYPTION_SECRET=...`
   - `BOT_MODE=polling` (recommended to start; switch to `webhook` later)
   - `DB_PATH=/data/agent.db`
   - Optional for webhook: `WEBHOOK_URL=https://your-domain.com/telegram/webhook`, `PORT=3000`, `TELEGRAM_WEBHOOK_SECRET=...`
4) Deploy: Railway will run `bun run --cwd packages/agent start` from `packages/agent` (see Dockerfile).
5) Verify health: `curl https://<railway-url>/health` (or `/ready` if voice-model readiness matters).
6) Talk to the bot in Telegram (`/start`, `/status`) to confirm.

Notes:
- The bot pulls chain config from the shared `getDefaultChain()` (VITE_CHAIN_ID); ensure root `.env` matches your target chain.
- SQLite lives on the mounted volume; no DB = fresh state each deploy.

## Environment Variables

Create a `.env` file in the repo root:

```bash
# Required
TELEGRAM_BOT_TOKEN=your-bot-token-from-botfather
ENCRYPTION_SECRET=your-32-character-secret-key
SAVED_OFFERS_ENCRYPTION_KEY=your-32-byte-hex-or-base64-key
SAVED_OFFERS_AUDIENCE=agent.greengoods.app
AGENT_TRUSTED_PROXY_HOPS=1
AGENT_TRUSTED_PROXY_CIDRS=172.16.0.0/16

# Optional
JOIN_REQUESTS_ENABLED=false  # Keep false until every activation gate is complete
JOIN_REQUESTS_ENCRYPTION_KEY= # Keep installed for retention after deactivation
JOIN_REQUESTS_PRODUCTION_READY=false # Set true only after the activation record is complete
# The passkey directory is always served. Its legacy-name check reuses the existing
# PIMLICO_API_KEY (or the root VITE_PIMLICO_API_KEY); no dedicated rollout secret is needed.
BOT_MODE=polling              # or "webhook" (default: polling in dev)
PORT=3000                     # HTTP server port
WEBHOOK_URL=https://...       # Required for webhook mode
DB_PATH=data/agent.db         # SQLite database path

# Analytics (optional, enabled in production)
POSTHOG_AGENT_KEY=phc_...     # PostHog API key from https://posthog.com
ANALYTICS_ENABLED=true        # Enable/disable analytics
PINATA_JWT=...                # Required for POST /api/uploads/sign
AGENT_ALLOWED_ORIGINS=...     # Comma-separated browser origins allowed to request upload signatures
```

Use `POSTHOG_AGENT_KEY` for Fly secrets. `VITE_POSTHOG_AGENT_KEY` is a browser-style name and is ignored by the Node agent runtime.

## Commands

| Command | Description |
|:--------|:------------|
| `/start` | Create wallet and get started |
| `/join <address>` | Join a garden by contract address |
| `/status` | View your current status and wallet |
| `/pending` | (Operators) View pending work submissions |
| `/approve <id>` | (Operators) Approve a work submission |
| `/reject <id>` | (Operators) Reject a work submission |
| `/help` | Show available commands |

## Work Submission

Users can submit work via:
- **Text message**: "I planted 5 oak trees today"
- **Voice message**: Transcribed automatically using Whisper

The bot parses natural language to extract tasks, then prompts for confirmation.

## Scripts

```bash
bun run dev          # Start in polling mode with hot reload
bun run --cwd packages/agent build        # TypeScript compilation
bun run --cwd packages/agent start        # Run production build
bun run --cwd packages/agent test         # Run tests
bun run --cwd packages/agent test --scope unit --watch   # Watch mode
bun run --cwd packages/agent test --scope unit --coverage # Coverage report
bun run --cwd packages/agent lint         # Lint with oxlint
bun run --cwd packages/agent format       # Format with Biome
bun run --cwd packages/agent typecheck    # TypeScript type check
```

## Security Features

- **Private Key Encryption**: AES-256-GCM with PBKDF2 key derivation (100k iterations)
- **Rate Limiting**: Sliding window per action type
- **Upload Signing**: Browser uploads receive short-lived Pinata signed upload URLs; the Pinata JWT stays server-side
- **On-Chain Verification**: Operator roles verified against smart contracts
- **Input Validation**: Address and key format validation
- **Analytics Privacy**: User IDs are hashed before sending to PostHog (no raw Telegram IDs stored)

### Rate Limits

| Action | Limit | Window |
|:-------|:------|:-------|
| Messages | 10 | 1 min |
| Voice | 3 | 1 min |
| Submissions | 5 | 5 min |
| Commands | 20 | 1 min |
| Approvals | 30 | 1 min |

## Beta Gas Sponsorship

`POST /api/beta/sponsorship` asks Pimlico to cover network fees for one test wallet on
`beta.greengoods.app`. It runs on the staging Agent only. Every other account and site, the Hub
included, still asks Pimlico from the browser, where only Pimlico's own policy can enforce a limit.

| Check | Rule |
|:------|:-----|
| Caller | The operator token, or the beta site with a five-minute signature from the test wallet |
| Network | Arbitrum and EntryPoint 0.7 |
| First operation | Kernel 0.3.1 and 0.3.3 factories, which covers older passkeys, newer passkeys and email accounts |
| Calls | One to eight: join the root garden, or `transfer` USDC or DAI. No ETH, and one disallowed call refuses the batch |
| Gas | At most 6.5 million for the operation and 6 million for the paymaster, at up to 1 gwei: 0.0125 ETH in all |
| Rate | 30 requests a minute for the operator and 30 for the beta site, counted in memory, so a restart resets them |

The Agent reads its settings at startup, so a change needs a restart.

- **Pause the beta site:** clear `BETA_SPONSORSHIP_WALLET`. The operator token still works.
- **Pause everything:** clear `PIMLICO_BETA_API_KEY`, `BETA_SPONSORSHIP_POLICY_ID` or
  `BETA_SPONSORSHIP_TOKEN`. The route then answers 404.

While the route is paused, the test wallet cannot send on Arbitrum from the beta site. The site does
not fall back to the browser key until it is built without `VITE_BETA_SPONSORSHIP_WALLET`.

The Agent logs an error only when it cannot check the wallet's signature. It does not track spending,
or raise an alert on refusals or failed sponsor requests. Total spend is capped only in Pimlico's
dashboard, which this repository cannot check.

## Testing

Uses **Vitest** for unit tests with an in-memory SQLite mock for database operations.

```bash
# Run all tests
bun run --cwd packages/agent test

# Watch mode
bun run --cwd packages/agent test --scope unit --watch

# Coverage report
bun run --cwd packages/agent test --scope unit --coverage

# Interactive UI
bun run --cwd packages/agent test --scope unit --ui
```

### Test Structure

```
src/__tests__/
├── setup.ts              # Test setup, mocks for bun:sqlite, pino, etc.
├── crypto.test.ts        # Encryption, key generation, validation
├── handlers.test.ts      # Command handlers (start, join, submit)
├── rate-limiter.test.ts  # Sliding window rate limiting
├── storage.test.ts       # Database operations (users, sessions, works)
└── utils/
    ├── mocks.ts          # Mock factories for Telegram, blockchain, etc.
    └── factories.ts      # Test data factories
```

### Coverage Targets

- **Unit tests**: 70% branches/functions/lines/statements
- **Critical paths** (crypto, auth): 80%+

## Architecture

See [agent.md](/.claude/context/agent.md) for detailed architecture documentation including:
- Ports & Adapters pattern
- Message contracts
- Handler patterns
- Adding new platforms

## Known Limitations

- **Voice**: Requires ffmpeg installed; Whisper model downloads on first use
- **Blockchain**: Currently uses environment chain only
- **Media**: Photo attachments not yet implemented

## Production Checklist

- [ ] Set `ENCRYPTION_SECRET` (32+ characters)
- [ ] Set `SAVED_OFFERS_ENCRYPTION_KEY`
- [ ] Set `AGENT_ALLOWED_ORIGINS`, `SAVED_OFFERS_AUDIENCE`, `AGENT_TRUSTED_PROXY_HOPS`, and
      `AGENT_TRUSTED_PROXY_CIDRS` as Fly secrets, and confirm `VITE_CHAIN_ID` in `fly.toml`
- [ ] After each deploy or allowlist change, run `bun run dev:smoke -- prod` and confirm
      `production-agent-browser-origins` passes (the expected origins live in `scripts/dev/smoke-prod.js`)
- [ ] Before setting `JOIN_REQUESTS_ENABLED=true`, set `JOIN_REQUESTS_ENCRYPTION_KEY`, name a backup operator, rehearse recovery, record authenticated Brave proof, update [the authoritative community interface status](/.plans/backlog/community-interface/status.json), then set `JOIN_REQUESTS_PRODUCTION_READY=true`.
- [ ] Confirm the existing Pimlico API key is available to the agent (startup requires it in production), every Green Goods site is in `AGENT_ALLOWED_ORIGINS`, and the `/data` volume has snapshots: the passkey directory's records are the only place a name maps to its passkey.
- [ ] Configure webhook URL with TLS
- [ ] Consider HSM/KMS for key storage
- [ ] Set up monitoring for `/health` endpoint
- [ ] Configure `POSTHOG_AGENT_KEY` for analytics (`VITE_POSTHOG_AGENT_KEY` is ignored)
- [ ] Review analytics events in PostHog dashboard
