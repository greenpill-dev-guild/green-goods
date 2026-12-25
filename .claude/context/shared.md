# Shared Package Context

Loaded when working in `packages/shared/`. Extends `packages/shared/AGENTS.md`.

## Quick Reference

| Command | Purpose |
|---------|---------|
| `bun run test` | Run tests |
| `bun lint` | Lint with oxlint |
| `bun run storybook` | Start Storybook (port 3004) |
| `bun run build-storybook` | Build static Storybook |

## Contents
- [Architecture](#architecture)
- [Critical Patterns](#critical-patterns)
- [Anti-Patterns](#anti-patterns)
- [Common Mistakes](#common-mistakes)
- [Creating New Hooks](#creating-new-hooks)
- [Storybook Component Development](#storybook-component-development)
- [Reference Files](#reference-files)

## Architecture

```
packages/shared/src/
├── hooks/        # ALL React hooks (domain-organized)
├── providers/    # Auth, JobQueue, Work, App contexts
├── stores/       # Zustand state management
├── modules/      # Core business logic
├── workflows/    # XState state machines
├── types/        # TypeScript definitions
├── config/       # App, chains, pimlico configuration
├── utils/        # Utility functions
├── i18n/         # Translations (en, es, pt)
└── components/   # Toast, Spinner, StatusBadge
```

## Critical Patterns

### Hook Architecture (MANDATORY)

**ALL hooks live in shared. Client/admin have ZERO hook definitions.**

```typescript
// ✅ Correct — import from shared
import { useAuth } from "@green-goods/shared/hooks/auth/useAuth";
import { useWorks } from "@green-goods/shared/hooks/work/useWorks";
import { useRole } from "@green-goods/shared/hooks/gardener/useRole";

// ❌ Wrong — never create hooks in client/admin
// packages/client/src/hooks/useLocalHook.ts
export function useLocalHook() { ... }  // DON'T DO THIS
```

### Hook Categories

| Category | Location | Examples |
|----------|----------|----------|
| Authentication | `hooks/auth/` | `useAuth`, `useUser` |
| Garden | `hooks/garden/` | `useGardens`, `useGardenOperations`, `useGardenPermissions` |
| Work | `hooks/work/` | `useWorks`, `useWorkMutation`, `useWorkApproval` |
| Blockchain | `hooks/blockchain/` | `useCurrentChain`, `useNetworkConfig`, `useEnsName` |
| App | `hooks/app/` | `useOffline`, `useToastAction`, `useTheme` |
| Role | `hooks/gardener/` | `useRole`, `useGardenerProfile` |

### EAS Data Layer

EAS attestation data (assessments, work approvals, work submissions) is queried from EAS's own GraphQL indexer — **NOT** from the Envio indexer.

| Module | Purpose | Source |
|--------|---------|--------|
| `modules/data/eas.ts` | Query assessments, work, work approvals | EAS GraphQL (`easscan.org`) |
| `config/blockchain.ts` | Schema UIDs and EAS addresses | Deployment JSONs |
| `utils/eas/encoders.ts` | Encode attestation data for EAS SDK | Local encoding |
| `utils/eas/transaction-builder.ts` | Build batch attestation transactions | Local building |

```typescript
// Schema UIDs come from deployment artifacts, not hardcoded
import { getEASConfig } from "@green-goods/shared/config/blockchain";
const easConfig = getEASConfig(chainId);
const assessmentSchemaUID = easConfig.ASSESSMENT.uid;

// EAS GraphQL endpoint per chain
import { getEasGraphqlUrl } from "@green-goods/shared/config/blockchain";
const url = getEasGraphqlUrl(chainId); // e.g., "https://arbitrum.easscan.org/graphql"
```

### Query Key Pattern (MANDATORY)

Use the owning domain's centralized key factory instead of an ad-hoc array. Shared production
imports the domain leaf under `config/query-keys/`; the source-structure checker rejects importing
the combined registry there. App consumers use declared package entrypoints.

| Owner | Examples |
|---|---|
| [`garden.ts`](../../packages/shared/src/config/query-keys/garden.ts) | `gardensKeys.byChain(chainId)` for a chain's gardens; `gardensKeys.detail(gardenId, chainId)` for one garden |
| [`work.ts`](../../packages/shared/src/config/query-keys/work.ts) | `worksKeys.online(gardenId, chainId)` for remote work; `worksKeys.offline(gardenId, chainId, userAddress)` for the account's local work |

`gardensKeys.all` is a tuple prefix, not a callable factory. Read the domain leaf and the consuming
hook before changing a key or its invalidation scope; preserve chain and account partitioning.

### Provider Nesting Order (MANDATORY)

Read the owning composition before changing provider order. Client public routes, the installed
app, and admin have different boot paths:

| Surface | Composition owners |
|---|---|
| Client entry selection | [`config/bootstrap.ts`](../../packages/client/src/config/bootstrap.ts) selects the public or PWA bootstrap |
| Client public shell | [`bootstrapPublic.tsx`](../../packages/client/src/bootstrapPublic.tsx) owns recovery, Helmet, App and service-worker update providers; the public shell does not eagerly load wallet/auth providers |
| Client installed app | [`bootstrapPwa.tsx`](../../packages/client/src/bootstrapPwa.tsx) owns the outer providers; [`PwaApp.tsx`](../../packages/client/src/PwaApp.tsx) adds query persistence; [`PwaRuntime.tsx`](../../packages/client/src/routes/PwaRuntime.tsx) loads the wallet runtime |
| Client wallet/auth runtime | [`WalletRuntimeProviders.tsx`](../../packages/client/src/routes/WalletRuntimeProviders.tsx) mounts `WalletProvider` with its auth gate; authenticated [`AppShell.tsx`](../../packages/client/src/routes/AppShell.tsx) owns `JobQueueProvider` and `WorkProvider` |
| Admin | [`AdminRoot.tsx`](../../packages/admin/src/components/Boot/AdminRoot.tsx) owns query persistence, the error boundary, WalletProvider and `AuthGate`; its lazy [`AdminWorkspace.tsx`](../../packages/admin/src/components/Boot/AdminWorkspace.tsx) owns `AppProvider` and the app |

Auth consumers require the wallet/auth runtime, and work-flow consumers require their queue and
work contexts. Preserve each surface's loading and recovery boundaries when moving providers;
`main.tsx` delegates startup rather than owning these complete trees.

### State Tool Selection

| Concern | Tool | Notes |
|---------|------|-------|
| Server state | TanStack Query | Remote data, caching |
| UI state | Zustand | Stores in `shared/stores/` |
| Form state | React Hook Form | Local to component |
| Global context | React Context | Providers in shared |
| Complex workflows | XState | Multi-step state machines |

### Event-Driven Updates (MANDATORY)

Use the shared queue event bus to refresh work queries instead of polling. The
[`useWorks`](../../packages/shared/src/hooks/work/useWorks.ts) implementation shows the current
subscription, cleanup, and centralized-key invalidation. Queue subscriptions belong in the
owning shared hook so client and admin consumers use the same refresh behavior.

### TypeScript Strictness

**Never use `any` — use `unknown` for untrusted data:**

```typescript
// ✅ Forces type narrowing
function processApiResponse(data: unknown): Garden | null {
  if (isGarden(data)) return data;
  return null;
}

// ❌ Disables type safety
function processApiResponse(data: any): Garden {
  return data;  // No validation!
}
```

**Use discriminated unions for state:**

```typescript
// ✅ Type-safe
type JobState =
  | { status: 'pending' }
  | { status: 'processing'; progress: number }
  | { status: 'completed'; result: Work }
  | { status: 'failed'; error: string };
```

### Chain from Environment Only

```typescript
// ✅ Correct — environment chain
import { DEFAULT_CHAIN_ID, useCurrentChain } from '@green-goods/shared';
const chainId = useCurrentChain();

// ❌ Wrong — wallet chain can differ
const { chainId } = useAccount();
```

### i18n (MANDATORY for User-Facing Strings)

All new user-facing strings MUST be added to ALL THREE language files:

```typescript
// ✅ Correct
intl.formatMessage({ id: "app.update.title", defaultMessage: "Refresh app" })

// ❌ Wrong — hardcoded
<button>Refresh app</button>
```

**Files to update simultaneously:**
- `src/i18n/en.json`
- `src/i18n/es.json`
- `src/i18n/pt.json`

### Zustand Store Inventory

All stores live in `packages/shared/src/stores/` (exported via `stores/index.ts`):

| Store | Purpose |
|-------|---------|
| `useAdminStore` | Hub state + tx status (`TransactionInfo`/`TransactionStatus`) |
| `useCreateGardenStore` | Multi-step garden-creation flow (`persist`) |
| `useCreateAssessmentStore` | Multi-step assessment-creation flow (`persist` + `partialize`) |
| `useHypercertWizardStore` | Hypercert minting wizard |
| `useWorkFlowStore` | Work-submission flow + draft/object-URL state |
| `useGardenStateStore` | Garden view state |
| `useSheetOrchestratorStore` | Sheet/overlay orchestration |
| `useUIStore` | Global UI state |

**Multi-step wizard shape**: `useCreateGardenStore` + `useCreateAssessmentStore` use `persist` and share `currentStep` / `setField` / `nextStep` / `previousStep` / computed `isStepValid(stepId)` / `reset()`. Exceptions — `useHypercertWizardStore` persists in-progress minting to **sessionStorage** (custom, not `persist`; no `isStepValid`) and loads drafts from IndexedDB; `useWorkFlowStore` is non-persisted and its `reset()` revokes tracked object URLs.

### Offline Job Queue + IndexedDB

`jobQueue` singleton (`modules/job-queue/index.ts`, barrel-exported) — the write path for all offline ops; every method is scoped by `userAddress` (`addJob` throws without it):

- `addJob(kind, payload, userAddress, meta?) → jobId` · `processJob(jobId, ctx)` · `flush(ctx)` (ctx carries `transactionSender`; `explicit: true` marks a person's own tap; `flush` also takes `userAddress` and optional `kinds`)
- `getStats` · `getJobs(userAddress, filter?)` · `getPendingCount` · `hasPendingJobs` · `subscribe(listener) → unsub` · `cleanup()`
- `JobKind` = `keyof JobKindMap` (`types/job-queue.ts`): `work`, `approval`, and the commitment kinds. Work and decisions are the upload kinds (`modules/work/upload-kinds.ts`); they wait for Upload all, and every send goes through `modules/work/send-with-checkpoint.ts`
- Job states `pending → processing → synced` / `failed`; retry `MAX_RETRIES = 5`, backoff `min(1000 · 2^attempts, 60_000)` ms
- React access: `useJobQueue()` (`providers/JobQueue.tsx`)

**Two IndexedDB databases** (not one), both typed Dexie databases whose version history is the
schema (`modules/job-queue/db-schema.ts`, `modules/job-queue/draft-connection.ts`). Dexie stores a
declared version ×10, so these open the `idb`-era databases in place. `jobQueueDB.observeJobs` /
`observeStats` and `useLiveQuery` expose live views (`usePendingWorksCount`, `useQueueStats`).

| DB | Dexie version | Object stores |
|----|---------------|---------------|
| `green-goods-job-queue` | 8 | `jobs`, `job_images`, `cached_work`, `client_work_id_mappings`, `client_commitment_id_mappings`, `client_series_id_mappings`, `work_completions`, `execution_claims` |
| `green-goods-drafts` | 4 | `drafts`, `draft_images`, `active_drafts`, `draft_migrations` (`draftDB`, `modules/job-queue/draft-db.ts`) |

### Error Utilities

Beyond `parseContractError` / `createMutationErrorHandler` (the mutation error helpers in this package), `utils/errors/` (barrel) provides:

- `categorizeError(error) → ErrorCategory` = `network | validation | auth | permission | blockchain | storage | unknown` (`categorize-error.ts`, message pattern-matched)
- `extractErrorMessage(error)` / `extractErrorMessageOr(error, fallback)` (`extract-message.ts`)
- `ValidationError` — throw for precondition/programming-error checks (`validation-error.ts`)
- `createMutationErrorHandler` config: `{ source, toastContext, toastId?, trackError?, getFallbackMessage?, getFallbackDescription?, formatMessage? }`; returned handler takes `(error, { authMode, gardenAddress, metadata?, showToast? })`. Pass a hook's `formatMessage` and a known error whose parser names its copy (`titleKey`, `messageKey`, `messageValues`) shows in the reader's language: a wallet on another network, an earlier version still queued, and offline (`unsent-failures.ts`). Every other known error still shows the parser's English.
- `parseContractError` and its toast formatters (`formatErrorForToast`, `parseAndFormatError`) live in `contract-errors.ts`; blockchain/tx specifics in `blockchain-errors.ts` + `tx-error-classifier.ts`

### React Compiler

`client` and `admin` enable `babel-plugin-react-compiler` in `vite.config.ts`, so components/hooks in those apps are auto-memoized. `packages/shared` is compiled by each consuming app — so `.claude/rules/react-patterns.md` Rules 9/10 (manual `useMemo`, memoized context-provider values) still apply to shared hooks and providers.

### Contract ABIs

ABIs are public exports of `@green-goods/shared` (sources: `utils/blockchain/contracts.ts` for whole contracts, e.g. `GardenAccountABI`, `GardenTokenABI`; `utils/blockchain/abis/index.ts` for the function subsets, e.g. `OCTANT_VAULT_ABI`). Never import ABI JSON from `contracts/out/*.json`.

### Feature Availability (undeployed contracts)

Use `isGreenWillDeployed(chainId?)` from `@green-goods/shared` to detect when a feature contract is undeployed (zero-address) on the active chain. Render a "not available on this network" branch instead of a generic empty state — masking deployment gaps as data gaps wastes debugging cycles.

### Optimistic-UI Memos over localStorage

When a memo depends on a value written to localStorage in the same tab (e.g. pending-join membership), include `usePendingJoinsVersion()` from `@green-goods/shared` in its `useMemo` deps. The hook returns an incrementing counter that ticks on every in-tab pending-join change, a join lapsing at its 15-minute limit included. Standard `storage` events only fire across tabs, so without this same-tab consumers go stale until an unrelated re-render. The pattern is generalizable — propose a sibling `use<Thing>Version()` hook when introducing new localStorage-backed optimistic state.

Give that deps line the `eslint-disable-next-line react-hooks/exhaustive-deps` comment `useMyGardens` carries: the comment is what makes the counter work in a built app. The memo never reads the counter, so the React Compiler would leave it out of the memo's key, and `void version` inside the memo changes nothing because the compiler removes it as dead code. The disable line makes the compiler skip the hook and honor the deps as written. Tests and stories run uncompiled, so they pass either way.

## Anti-Patterns

### Never Mix State Concerns

```typescript
// ❌ Wrong — server state in Zustand
const useStore = create((set) => ({
  gardens: [],  // Server data in Zustand!
  fetchGardens: async () => { ... },
}));

// ✅ Correct — TanStack Query for server state
const { data: gardens } = useQuery({
  queryKey: queryKeys.gardens.all(chainId),
  queryFn: fetchGardens,
});
```

### Never Create Stores Outside Shared

```typescript
// ❌ Wrong — store in client/admin
// packages/client/src/stores/useLocalStore.ts

// ✅ Correct — store in shared
// packages/shared/src/stores/useStore.ts
```

### Never Skip Hook Index Export

```typescript
// ❌ Missing from index (hook exists but not exported)
// packages/shared/src/hooks/domain/useNewHook.ts exists
// but not exported from hooks/index.ts

// ✅ Always export from index
// hooks/index.ts
export { useNewHook } from "./domain/useNewHook";
// Then re-export from packages/shared/src/index.ts
```

## Common Mistakes

| Mistake | Why It Fails | Solution |
|---------|--------------|----------|
| Deep/internal imports from shared | Bypasses the declared public surface | Import only from paths declared in `packages/shared/package.json#exports`; never `@green-goods/shared/src/**` |
| Using wallet chainId | Wallet may be on wrong chain | Use `useCurrentChain()` |
| Polling for updates | Wastes resources, stale data | Use event-driven updates |
| Creating hooks in client | Violates hook boundary | Move to shared |
| Ad-hoc query keys | Cache misses, stale data | Use `queryKeys` factory |

## Creating New Hooks

1. **Choose domain folder:** `hooks/{auth,garden,work,blockchain,app}/`
2. **Follow naming:** `useEntityVerb` (operations), `useEntity` (data), `useAdjective` (state)
3. **Export from index:** `hooks/index.ts` → `src/index.ts`
4. **Use centralized query keys**

```typescript
// hooks/{domain}/useNewHook.ts
import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "../../config/query-keys";

export function useNewHook(param: string) {
  return useQuery({
    queryKey: queryKeys.domain.key(param),
    queryFn: ({ signal }) => fetchData(param, signal),  // Support cancellation
  });
}
```

## Storybook Component Development

### When to Use Storybook

| Use Case | Storybook Role |
|----------|----------------|
| **New Component** | Develop in isolation first, then integrate |
| **Debugging UI** | Isolate component from app context |
| **Testing Variants** | See all states (loading, error, empty) at once |
| **Prototyping** | Quickly iterate on designs |
| **Documentation** | Auto-generated docs from props |

### Creating Stories (MANDATORY for New Components)

When adding components to `src/components/`, include a story file:

```
src/components/
├── MyComponent/
│   ├── MyComponent.tsx
│   └── MyComponent.stories.tsx  ← Required
```

**Story template:**

```typescript
import type { Meta, StoryObj } from "@storybook/react";
import { MyComponent } from "./MyComponent";

const meta: Meta<typeof MyComponent> = {
  title: "Components/Category/MyComponent",
  component: MyComponent,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof MyComponent>;

export const Default: Story = {
  args: { /* default props */ },
};

// Show all variants
export const AllVariants: Story = {
  render: () => (
    <div className="flex gap-2">
      <MyComponent variant="primary" />
      <MyComponent variant="secondary" />
    </div>
  ),
};
```

### Storybook Theming

- Uses same CSS tokens as apps (`--bg-*`, `--text-*`, `--stroke-*`)
- Tailwind v4 utilities work in stories
- Theme toggle in toolbar (🎨 icon) switches light/dark

### Accessibility Testing

The a11y addon runs automatically:
1. Open story in Storybook
2. Check "Accessibility" tab in addon panel
3. Fix any violations before merging

### Configuration Files

| File | Purpose |
|------|---------|
| `packages/shared/.storybook/main.ts` | Addons, Vite config |
| `packages/shared/.storybook/preview.tsx` | Global decorators |
| `packages/shared/.storybook/storybook.css` | Tailwind + tokens |
| `packages/shared/.storybook/theme.ts` | Green Goods branding |

### Story Gates & Determinism

- Coverage + quality gates run from this package: `bun run check:stories` (`scripts/quality/check-story-coverage.ts`) and `bun run check:story-quality` (`scripts/quality/check-story-quality.ts`). Run both when a story changes.
- Use deterministic fixtures/decorators from `.storybook/` (`fixtures.ts`, `adminFixtures.ts`, `decorators.tsx`). Never `Date.now()`, zero-arg `new Date()`, `picsum.photos`, live IPFS, or placeholder CIDs — use `STORYBOOK_NOW_SECONDS`, `hoursAgo`/`daysAgo`, and `FIXTURE_*` data URLs.
- Tag a story `visual-harness` only when a real component can't render deterministically (wallet/contract/live-service seams); `storybook-ci` only for stable high-value `play()` behavior. Story authoring/tagging conventions: `.claude/skills/design/implementation.md § Storybook`.

## Reference Files

- Hook exports: `src/hooks/index.ts`
- Query keys: `src/config/query-keys/`
- Package exports: `src/index.ts`
- Providers: `src/providers/`
- Stores: `src/stores/`
- Storybook config: `packages/shared/.storybook/`

## Documentation References (on-demand)

Read these docs pages when you need domain context beyond code patterns:

- System architecture with Mermaid diagrams: `docs/docs/builders/architecture.mdx`
- Domain authority: `packages/shared/src/ontology/green-goods-ontology.json`; public projection: `docs/docs/reference/glossary.generated.mdx`
- Impact model & Eight Forms of Capital: `docs/docs/builders/architecture/design.mdx`
- Cross-protocol entity matrix (draft/vocab aid): `docs/docs/builders/architecture/entity-matrix.mdx`
