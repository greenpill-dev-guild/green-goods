# Green Goods Hub

The Green Goods Hub, at admin.greengoods.app, is where stewards and deployers run their gardens.

## Contract

- Hub UI authority: [`AGENTS.md`](./AGENTS.md), [`DESIGN.md`](./DESIGN.md), exported primitives, and guard tests. The [Hub Builder guide](https://docs.greengoods.app/builders/packages/hub) is the public navigation layer.
- Canonical shell: `CanvasLayout`
- Canonical routes: `/review`, `/garden`, `/community`, `/actions`, `/profile`
- Secondary hub flows stay under `/garden/create`, `/garden/impact/*`, and `/community/*`
- Public garden URLs (`/gardens`, `/gardens/:id`, `/gardens/:id/*`) redirect to the Green Goods Website

## Ownership

- `@green-goods/shared` owns reusable primitives, Storybook-backed foundations, and shared config helpers.
- `packages/hub` owns canvas shell composition and admin-only workflows.
- Do not add package-local `config/`, `utils/`, `hooks/`, or primitive UI shims when the behavior belongs in shared.

## Commands

```bash
bun run --cwd packages/hub dev
bun run --cwd packages/hub test
bun run --cwd packages/hub build
```

## Deployment

Hub is a static Vite SPA. Use the root environment only, select the target chain explicitly,
and build from the repository root so contract and shared dependencies resolve first:

```bash
VITE_CHAIN_ID=42161 bun run --cwd packages/hub build
```

Deploy `packages/hub/dist/` and preserve the SPA rewrite in `packages/hub/vercel.json` so
client-side routes serve `index.html`. The app enforces steward access through onchain Hats checks;
it has no separate authentication backend.

The Vercel project runs the ordinary production build. PostHog source maps are produced, uploaded,
and removed only by the trusted `hub.yml` workflow on `main`. Do not set
`GG_ENABLE_SOURCEMAPS` in Vercel, because that would publish browser source maps.
