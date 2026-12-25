# Contracts Package Context

Loaded when working in `packages/contracts/`. Extends `packages/contracts/AGENTS.md`.

## Quick Reference

| Command | Purpose |
|---------|---------|
| `bun run test` | Run unit tests (skips E2E) |
| `bun run --cwd packages/contracts test --suite solidity --profile gas` | Tests with gas report |
| `bun run build` | Adaptive build (changed Solidity targets with shared-file fallback to `src`) |
| `bun run --cwd packages/contracts build --mode changed` | Build changed Solidity under `src/test/script` only |
| `bun run --cwd packages/contracts build --mode target <path...>` | Build explicit Solidity target(s) only |
| `bun run --cwd packages/contracts build --mode fast` | Explicit fast mode (`src` only, skips Foundry test/script) |
| `bun run --cwd packages/contracts build --mode full` | Full compilation including tests (>180s cold) |
| `bun run --cwd packages/contracts test --suite solidity --profile lite` | ~35 fast tests, excludes heavy/account suites |
| `bun lint` | Format & lint with forge fmt + solhint |
| `bun run contracts -- deploy core --network sepolia --mode simulate` | Simulate Sepolia deployment |
| `bun run contracts -- upgrade all --network sepolia --mode preflight` | Check upgrade prerequisites (named targets + gates: see § Upgrade CLI below) |

> **Build modes:** Use `build`, `build --mode changed`, or `build --mode target <path...>` for local iteration. Use `build --mode full` for deployment and CI.
> **Steward defaults:** Use the package-owned contracts CLI. Applicable Arbitrum operations
> set `FOUNDRY_KEYSTORE_ACCOUNT=green-goods-deployer`, and upgrades that need the
> current proxy owner use sender `0xFBAf2A9734eAe75497e1695706CC45ddfA346ad6`.
> Release-boundary operations blank `PINATA_JWT` and `PINATA_GATEWAY`; they must not depend on media
> upload credentials.
> For signal-pool/yield wiring, simulate and then broadcast the explicit upgrade target, simulate and
> then broadcast vault migration, and finish with `bun run contracts -- verify --network arbitrum`.
> Broadcasting remains subject to release authorization; see `packages/contracts/AGENTS.md`.

## Contents
- [Architecture](#architecture)
- [Critical Patterns](#critical-patterns)
- [Testing](#testing)
- [Anti-Patterns](#anti-patterns)
- [Upgrade Safety Checklist](#upgrade-safety-checklist)
- [Deployment Pre-Flight](#deployment-pre-flight)
- [Reference Files](#reference-files)

## Architecture

```
packages/contracts/
├── src/
│   ├── accounts/          # Garden token-bound account contracts
│   ├── interfaces/        # Integration + protocol interfaces
│   ├── lib/               # Shared Solidity libs (Karma, Hats, TBA, JsonBuilder)
│   ├── markets/           # Marketplace adapters (e.g., Hypercert)
│   ├── modules/           # Integrations (Hats, Karma, Octant, Gardens, CookieJar, Hypercerts)
│   ├── registries/        # Deployment, action, ENS, power registries
│   ├── resolvers/         # Work, approval, assessment, and yield resolvers
│   ├── strategies/        # Yield and external strategy contracts
│   ├── tokens/            # Garden + goods token contracts
│   └── Schemas.sol        # EAS schema constants + helpers
├── script/                # TypeScript deploy/upgrade orchestration
├── test/                  # Unit, integration, E2E, fork, fuzz, upgrade tests
├── config/                # schemas.json (READ ONLY in normal workflow)
└── deployments/           # chainId-latest artifacts + network config
```

## Critical Patterns

### MANDATORY: Use the contracts CLI

**NEVER use direct forge commands for deployment:**

```bash
# ✅ ALWAYS
bun run contracts -- deploy core --network sepolia --mode simulate

# ❌ NEVER
forge script script/Deploy.s.sol --broadcast --rpc-url $RPC
```

**Why:**
- Loads root `.env` correctly
- Uses Foundry keystore (not raw private keys)
- Auto-updates Envio indexer config
- Handles verification automatically

### Schema Management — CRITICAL

**⛔ NEVER MODIFY `config/schemas.json`**

This file defines **production EAS schemas** deployed on-chain. Modifying it:
- Creates duplicate schemas with wrong metadata
- Breaks EAS GraphQL queries (assessments, work approvals queried via easscan.org)
- Makes historical attestations unfindable

**For test schemas:** Create `schemas.test.json` instead.

```bash
# Deploy contracts + schemas
bun run contracts -- deploy core --network sepolia --mode broadcast

# Approved schema additions use standalone registration paths.
# Bulk --update-schemas is retired and must not be used.
```

### UUPS Upgrades (MANDATORY)

**All upgradeable contracts must have storage gaps:**

```solidity
contract GreenGoodsResolver is OwnableUpgradeable, UUPSUpgradeable {
    mapping(bytes32 => bool) private _enabledModules;      // slot 1
    mapping(address => bool) public authorizedCallers;     // slot 2
    OctantModule public octantModule;                       // slot 3
    UnlockModule public unlockModule;                       // slot 4

    uint256[46] private __gap;  // 50 - 4 = 46 slots reserved
}
```

**Gap size formula:** `50 - (number of state variables)`

| Contract | Storage Slots | Gap |
|----------|---------------|-----|
| GardenToken | 2 | 48 |
| GreenGoodsResolver | 4 | 46 |
| OctantModule | 5 | 45 |
| WorkResolver | 1 | 49 |

### Custom Errors (MANDATORY)

```solidity
// ✅ Define at contract top
error ZeroAddress(string paramName);
error UnauthorizedCaller(address caller);

// ✅ Use instead of require
if (addr == address(0)) revert ZeroAddress("tokenAddress");

// ❌ Don't use require with strings (higher gas)
require(addr != address(0), "Zero address");
```

### Visibility (MANDATORY)

**Explicitly label ALL functions and state variables:**

```solidity
// ✅ Explicit
uint256 private _totalSupply;
mapping(address => uint256) public balances;
function mint(address to) external onlyOwner { }
function _internal() internal { }

// ❌ Implicit (dangerous defaults)
uint256 totalSupply;  // internal by default
function mint() { }   // public by default!
```

### Events with Indexing

```solidity
// ✅ Index addresses and IDs for filtering
event WorkSubmitted(uint256 indexed actionUID, address indexed gardener, string ipfsHash);
event ModuleExecutionSuccess(bytes32 indexed moduleId, address indexed garden, bytes32 indexed uid);
```

### Module Isolation

Non-blocking module calls prevent cascade failures:

```solidity
try octantModule.onWorkApproved(garden, name) returns (address vault) {
    emit ModuleExecutionSuccess(MODULE_OCTANT, garden, workUID);
} catch {
    emit ModuleExecutionFailed(MODULE_OCTANT, garden, workUID);
}
```

### Stateful and Financial Change Matrix (MANDATORY when triggered)

Before implementing or approving a financial state machine, mutable dependency, retry or grace
window, cross-chain acknowledgment, asynchronous projection, or upgradeable storage change, write an
explicit matrix. Use the axes that can change the result:

`action × lifecycle state × actor/role overlap × payment rail × pause/pool state × time boundary × dependency generation`

For every material row, record the expected effect or revert, accounting/reservation cleanup,
immutable history that must survive, external calls, and the test or other proof. Include terminal
states, cancellation, retry, expiry, duplicate delivery, self-dealing/dual-role actors, and the
boundary immediately before and after a grace window when those axes apply. Stateless or purely
mechanical changes do not need a ritual matrix.

### Dependency Identity and Rotation

- Before storing a dependency, validate facts available independently: nonzero/code checks, chain or
  domain identity, and the exact interface surface the consumer relies on. Mutually referencing
  contracts may use explicit staged wiring only while paused, accepting the documented unbound or
  self-bound bootstrap state; require exact reciprocal configuration before activation or unpause.
- Treat identity as more than an address. A route includes its peer, selector/domain, generation,
  and any grace promise made to in-flight work.
- Define the rotation policy before adding a setter. If live state cannot migrate safely, block
  rotation while that state exists or freeze the dependency until deployment/reinitialization.
- Test consecutive rotations and acknowledgments or retries from every still-valid generation; a
  single previous-peer slot is insufficient when overlapping grace windows are permitted.

### Accounting Completeness

- Keep denomination or rail identity explicit when aggregating principal, reservations, repayments,
  or outstanding balances. Do not add unlike units into one scalar total.
- Test overlapping roles, including contributor=funder, beneficiary=source, owner=operator, and
  caller=recipient where the model permits them.
- On every terminal transition, clear active reverse indexes and reservations without erasing the
  immutable historical record needed for audit or replay protection.

### Validation Tooling Is Critical Code

Deployment, upgrade, migration, storage-layout, size, release, and validation scripts can approve or
mutate protected state. Cover unknown arguments, malformed inputs, path confinement, idempotency,
atomic update behavior, partial failures, and accurate error summaries. Validate before writing
baselines or artifacts; stage updates and publish them only after all checks pass.

### Contract Size — EIP-170 (MANDATORY)

Deployed bytecode is capped at 24,576 bytes on Arbitrum and every Ethereum-equivalent chain.
**Foundry tests do NOT enforce this** — a green suite says nothing about deployability. The
gate is `bun run check:sizes` (contracts package; CI runs it in the Lint And Build job): it
builds the production profile and fails any deployable over the limit, warning above 90%.

- `CommitmentPoolingModule` behavior lives in **deployed external libraries**
  (`src/lib/CommitmentPooling/`, DELEGATECALLed; each has its own 24,576-byte budget). The module
  side is a six-link shell chain in `src/modules/CommitmentPooling/` (Storage → Base → Admin →
  Lifecycle → Operations → Extensions). New pooling selectors MUST land their bodies in a library, with
  only a thin shell in the chain — the binding pattern rules (Env snapshot, storage-ref
  threading, counter shells, raw-forwarded struct views, "no struct-of-mappings handles") are
  in `docs/docs/builders/reference/commitment-pooling-contract-spec.md` §6.1 "Deployed-library architecture".
- `OctantModule` sits at **90 bytes of margin** (production profile). Any edit to it will
  trip the WARN band; plan a library extraction before growing it.
- Measurement gotcha: `forge build <path> --skip test --skip script` can silently skip
  emitting the named concrete target's artifact. Size measurements must build with no path
  argument (the gate does this correctly).

### Gas Optimization

```solidity
// ✅ Storage packing — both fit in 1 slot
uint128 public startTime;
uint128 public endTime;

// ❌ Wastes 2 slots
uint256 public startTime;
uint256 public endTime;

// ✅ Bounded loops
function process(uint256 start, uint256 count) external {
    uint256 end = min(start + count, items.length);
    for (uint256 i = start; i < end; i++) { }
}

// ❌ Unbounded (gas limit risk)
for (uint256 i = 0; i < items.length; i++) { }
```

### Gas Benchmarks

| Function | Target |
|----------|--------|
| mintGarden | <500k |
| registerAction | <200k |
| Work attest | <150k |
| Work approval | <100k |

## Testing

### Naming Convention

```solidity
// Pattern: test[Contract]_[scenario]
function testGardenToken_mintsNewGarden() public {}
function testGardenToken_revertsWhenCallerUnauthorized() public {}

// Categories
testContract_scenario
testFuzz_Contract_property
testIntegration_Contract_scenario
testUpgrade_Contract_scenario
testE2E_Contract_scenario
invariant_Contract_property
```

Describe expected reverts in the scenario (`revertsWhen...`); do not create a separate
`testRevert_` category. Enforce this for newly added or renamed tests; existing legacy names are
grandfathered until their behavior is materially edited.

### Fuzz Testing (MANDATORY for mainnet)

```solidity
function testFuzz_GardenToken_mintsForValidRecipient(address to, string calldata uri) public {
    vm.assume(to != address(0));
    vm.assume(bytes(uri).length > 0 && bytes(uri).length < 1000);

    uint256 tokenId = gardenToken.mintGarden(to, uri);
    assertEq(gardenToken.ownerOf(tokenId), to);
}
```

### Coverage Targets

| Network | Pass Rate |
|---------|-----------|
| Testnet | ≥80% |
| Mainnet | 100% |

## Anti-Patterns

### Never Hardcode Schema UIDs

```typescript
// ❌ Never hardcode UIDs
const WORK_SCHEMA_UID = '0x123...';

// ✅ Load from deployment
import deployment from '../deployments/11155111-latest.json';
const WORK_SCHEMA_UID = deployment.schemas.workSchemaUID;
```

### Never Direct forge script

```bash
# ❌ Bypasses environment loading
forge script script/Deploy.s.sol --broadcast

# ✅ Proper deployment
bun run contracts -- deploy core --network sepolia --mode simulate
```

### Never Skip Storage Gap

```solidity
// ❌ No gap — breaks upgrades
contract MyModule is UUPSUpgradeable {
    uint256 public value;
    // Missing __gap!
}

// ✅ With gap
contract MyModule is UUPSUpgradeable {
    uint256 public value;
    uint256[49] private __gap;  // 50 - 1 = 49
}
```

## Upgrade Safety Checklist

Before upgrading:
- [ ] Storage gap present and correctly sized
- [ ] Every first-party ERC-7201 namespace slot and ordered member layout is protected by a committed baseline
- [ ] Vendored ERC-7201 namespaces are either baseline-protected or explicitly excluded with their
      upstream ownership and invalidation rule documented. `octant.tokenized.strategy.storage` in
      `packages/contracts/src/vendor/octant/core/TokenizedStrategy.sol` is excluded while that file
      remains an unmodified upstream-vendored surface; any local edit to the vendor source requires
      a first-party namespace baseline or an explicit upstream storage-compatibility review.
- [ ] No storage variable reordering
- [ ] No storage variable type changes
- [ ] New variables added at end only
- [ ] Upgrade test passes
- [ ] No breaking changes to public API

## Deployment Pre-Flight

Use phase-aware artifact checks. Before broadcast, zero or missing addresses for a new module are
**pending broadcast** unless the deploy, initialization, artifact persistence, or dependent config
update path is missing. After broadcast, required zero/missing deployment addresses, schema UIDs, or
indexer addresses are blockers until fixed and re-verified.

```bash
# Tests passing
bun run test

# Full build
bun run --cwd packages/contracts build --mode full

# Dry run
bun run contracts -- deploy core --network sepolia --mode simulate

# Deploy
bun run contracts -- deploy core --network sepolia --mode broadcast
```

## Contracts CLI — operations, networks, modes

Use `bun run contracts -- help` from root or the contracts package. Both entrypoints use the same
package-owned operation policy. Deployment, upgrade, migration, and repair require explicit
`--network` and `--mode`; use command-specific help for supported targets and flags.

- `preflight`: compile/artifact checks without RPC.
- `simulate`: RPC simulation without broadcasting.
- `plan`: produce the operation's transaction-plan artifacts.
- `broadcast`: execute transactions after release authorization.
- `upload`: upload-only behavior where supported.

Use `--explain --json` to inspect resolution and safeguards without credentials or network access.
Unsupported combinations fail before execution. The generated
`docs/docs/builders/packages/contract-operations.mdx` reference and migration table derive from
these definitions. Do not add network/mode combinations back as manifest aliases.

Production-readiness gates remain `bun run check --only contracts-verify` and the selector's required critical
checks. Fork shard selection uses `bun run test:shard run <shard>` from the contracts package;
environment loading, fork profiles, and block pinning remain runner-owned.

## Upgrade CLI — UUPS

Use `bun run contracts -- upgrade <target> --network <network> --mode <mode>`. Do not use forced
deployment as an upgrade or rollback, or invoke raw Foundry deployment commands.

Sequence: compile-only `preflight`, reviewed `plan` artifacts with the required sender, then
`broadcast` only after authorization and release gates. `simulate` performs RPC simulation.
The aggregate `all` target excludes funds-adjacent GreenWill; use its explicit target and reviewed
transaction plan. Operation policy retains required storage-layout and fork checks.

Arbitrum and Celo broadcasts enforce the Sepolia deployment gate. Do not use
`--override-sepolia-gate` without release-owner approval. Release sessions use the existing release
operator through the CLI and retain its allowlisted stages, exact-commit checks, transaction
boundaries, nonce/receipt checks, and checkpoint/resume behavior. Release sequencing is covered in
`CONTRIBUTING.md` under releases and hotfixes.

## Access Control (Hats Protocol)

Access is gated via Hats, checked with `IHats.isWearerOfHat` (see `registries/Power`, `registries/GreenWill`, `registries/ENS`).

- **Per-garden hats** — from `HatsModule.getGardenHatIds(garden)` (`src/modules/Hats.sol`): `admin`, `operator`, `gardener`, `community`.
- **Protocol-level hats** — `communityHatId` / `gardensHatId` / `protocolGardenersHatId`; `ENS` registry gates protocol ops on `protocolHatId` (reverts `NotProtocolMember`).
- Garden TBA (`src/accounts/Garden.sol`) config setters use `onlyOperator`; `mintGarden` (`src/tokens/Garden.sol`) uses `onlyAuthorizedMinter`, not a hat.
- **UUPS `_authorizeUpgrade` is `onlyOwner`** (proxy owner `0xFBAf2A9734eAe75497e1695706CC45ddfA346ad6`) across all upgradeable contracts — **not** hat-gated.

## Reference Files

- Deploy CLI: `script/deploy.ts`
- Core deployer: `script/deploy/core.ts`
- Schemas: `config/schemas.json` (READ ONLY)
- Deployments: `deployments/{chainId}-latest.json`

## Documentation References (on-demand)

Read these docs pages when you need deployment context or protocol details:

- Deployment runbook: `packages/contracts/deployments/README.md`
- System architecture and contract relationships: `docs/docs/builders/architecture.mdx`
- Cross-protocol entity matrix: `docs/docs/builders/architecture/entity-matrix.mdx`
- EAS integration reference: `docs/docs/builders/integrations/eas.mdx`
