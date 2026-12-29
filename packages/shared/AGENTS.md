# Shared Package — Agent Guide

Use this guide when editing `packages/shared/**`.

## Role

`@green-goods/shared` is the single home for cross-app hooks, providers, stores, modules,
types, i18n, and Storybook-backed shared UI building blocks.

## UI Foundations

Read `.claude/skills/design/implementation.md` before frontend work.

- `packages/admin/AGENTS.md`, `packages/admin/DESIGN.md`, exported admin primitives, and executable guards own the admin consumer boundary. Public docs only explain it.
- Reusable admin UI foundations belong here before they become package-local copies.
- Prefer extending shared `GardenChip`, `Alert`, the card shapes (`ItemRow`, `MediaCard`, and the `EmptyState` state block), `DialogShell`, `FormField`, and `StatusBadge`. (The Canvas `LeftSheet`/`RightSheet`/`BottomSheet` renderers are deleted — admin overlays are centered `AdminDialog`s owned by the admin package. So are the Hub's `AppBar`, `NavigationBar` and `MainSheet`, in its `components/Shell/`.)
- New shared primitives and major variants need barrel exports, tests, and Storybook coverage in the same change.

## Commands

- `bun run test`
- `bun run typecheck`
- `bun run test --scope all-configured --coverage`
- `bun run check:stories`

## Non-Negotiables

- All reusable hooks live here. Do not create parallel hooks in `client`, `admin`, or `agent`.
- Shared UI primitives should be consumed through `@green-goods/shared`, not recreated in app packages.
- Declared subpaths in `package.json#exports` are public API; deep `src/**` paths are not. Prefer the narrowest declared public subpath when it avoids unrelated runtime coupling.
- Use centralized query keys from `queryKeys`; do not invent ad-hoc query arrays.
- Use `useCurrentChain()` or `DEFAULT_CHAIN_ID`, not wallet chain state, for application defaults.
- Prefer event-driven invalidation over polling.
- Add every new user-facing string to `src/i18n/en.json`, `src/i18n/es.json`, and `src/i18n/pt.json`.
- Use `logger` and typed domain models (`Address`, discriminated unions, `unknown` for untrusted data).
- Stores: a persisted store either keys its records by `chainId:address` or is cleared by
  `useIdentityChangeReset` (`hooks/auth`) when a different account signs in on the device.
  Add a new store to that hook's list, or say beside the list why it stays.

## Package Notes

- Shared changes frequently fan out into `client`, `admin`, and `agent`. If you change a hook
  signature, data shape, or exported utility, run repo-level quick verification from the root.
- In QA Speed Mode for an internal shared fix, run the targeted shared test plus `bun run typecheck`
  when types/contracts are touched. Escalate to root quick verification only when exports, hook
  signatures, provider contracts, shared data shapes, or mutation flows can affect consumers.
- When changing test helpers or hook contracts, keep tests aligned before downstream package fixes.
- Storybook is the source of truth for shared UI foundations; keep stories aligned when primitives change.
- Visible consumer changes follow root [`AGENTS.md` § Browser Evidence](../../AGENTS.md#browser-evidence):
  label the engine and session behind the proof, and if the authenticated Brave path is
  unavailable, record that proof as pending and continue with labeled evidence.
- **Tailwind scanning**: the client and admin entry stylesheets declare `@source` for shared
  TypeScript source, without tests, mocks or stories, so utility classes written in shared
  components generate in both apps. A class that appears only in a story, test or mock does
  not ship. Storybook scans more than either app (every story, plus admin and client source),
  so verify layout in the consuming app as well as Storybook.

## Validation

- QA Speed Mode: targeted `bun run test -- src/...`; add `bun run typecheck` when shared types or contracts move.
- Package loop: `bun run test && bun run typecheck`.
- Conditional proof: run `bun run check:stories` for shared UI or story changes.
- Story play tests: `bun run test:stories:ci` runs every `storybook-ci` story in headless Chromium, on the dev
  machine as in CI. For some files, run `node .storybook/prepare-design-assets.mjs && node ../../scripts/dev/node-cli.js
  vitest run --config vitest.storybook.config.ts --project=storybook <story files>` (admin and client stories as
  `../admin/src/...`); the first step makes the images stories load, as `test:stories:ci` does.
  A first run on the dev machine takes a few minutes while Vite builds its cache, and `test:stories:ci` stops after
  10 minutes; set `STORYBOOK_VITEST_CI_TIMEOUT_MS` (milliseconds) to give the whole suite longer there.
- Broader impact: run the root Repo Quick Gate when public exports, hooks, providers, data shapes, or mutation flows affect consumers.

## Browser Evidence

Rendered proof for this package follows [AGENTS.md § Browser Evidence](../../AGENTS.md#browser-evidence):
label the engine and session, use the authenticated Brave profile only for the authenticated surface
class, and treat the `browser-proof` check as advisory locally.
Providers, auth, wallet, job-queue, workflows, and `hooks/auth` are in the authenticated surface
class; components and the remaining hooks render under Storybook or mock auth.
