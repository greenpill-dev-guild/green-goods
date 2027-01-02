# Certified and Ma Earth approval publishing plan

**Feature Slug**: `certified-approval-publishing`  
**Status**: BACKLOG: provider research done, no checkpoint built; runtime execution waits for the [start gate](#checkpoint-readiness-2-january-2027) and the phase 0 decisions  
**Roadmap**: [PRD-1240](https://linear.app/greenpill-dev-guild/issue/PRD-1240), In Progress  
**Created / Last Updated**: 2026-10-15 / 2027-01-02 Pacific
**PR**: [#640](https://github.com/greenpill-dev-guild/green-goods/pull/640)  
**Related research**: [RESR-69](https://linear.app/greenpill-dev-guild/issue/RESR-69), Done; [verdict recorded 1 January 2027](./spec.md#conformance-verdict-1-january-2027) from read-only research. Live provider tests moved to [PRD-1244](https://linear.app/greenpill-dev-guild/issue/PRD-1244), [PRD-1248](https://linear.app/greenpill-dev-guild/issue/PRD-1248) and [PRD-1251](https://linear.app/greenpill-dev-guild/issue/PRD-1251); none has run

The [public architecture](../../../docs/docs/builders/reference/certified-atproto-integration-spec-2026-07.md)
owns diagrams and dependency IDs. This hub owns execution order and evidence. No runtime code,
external account, provider record, or live publishing policy is changed by the planning PR.

## Decision log

| Decision | Rationale and status |
|---|---|
| Start with Certified/Ma Earth linking and approval publication | Selected product direction from the user; other platforms follow |
| Add a publication module to the existing Agent runtime | Proposed; covers every approval path and browser closure without a new deployment |
| Separate personal link, Garden binding, grant and policy | Proposed; each has different authority and revocation rules |
| Preview each report before enabling standing automation | Proposed rollout default; bounds initial attribution/privacy/correction risk |
| Create or connect a Certified group/project in the Hub | Accepted direction December 31; native creation gated by provider conformance, recovery ownership and readback; provider redirect/reconnect fallback. |
| Read canonical EAS sources; keep existing approval mutation paths intact | Proposed; client completion events cannot cover all confirmed decisions |
| Use v2.1.0 as the candidate schema until conformance evidence selects a pin | Accepted 19 December 2026, replacing v1.5.1. Research baseline, not dependency-install authorization |
| Proceed with Certified linking and build the publisher on staging; block Ma Earth visibility for projects created elsewhere | Recorded 1 January 2027. [Evidence, limits and design corrections](./spec.md#conformance-verdict-1-january-2027) |

## Requirements coverage

| Requirement | Steps | Completion evidence |
|---|---|---|
| Architecture first, with all requested diagram types | Planning PR | Component, DFD, ERD, three sequences, two state machines, activity and class diagrams |
| Steward connects or creates a Certified identity | 3–5 | Verified account/DID, first-time and returning sign-in, replay rejection and authenticated browser proof |
| Garden selects or creates the correct external project | 4–5 | Both authorities checked; exact URI/CID, safe retry, duplicate prevention and disconnect |
| Work approvals cross-post under native provider structure | 6–10 | Activity/evaluation/evidence/project receipts with exact source provenance |
| Delivery survives offline submission, browser exit and retry | 6–10 | Chain scanner, durable intent, replay and recovery controls |
| Historical work can be synced and compared | 6–10 | Bounded manifest, adoption preview, current consent, three-way comparison and gaps visible |
| Assessments can contain evaluations without turning targets into measurements | 2, extension A1 | Accepted examples and exact source/subject/evaluator/version mapping |
| Every provider has a native architecture | Planning PR, 14 | Individual components, sequence, ERD, review lifecycle, transport and recovery |
| Simple social sharing and impact exports | Extension H | Public page, X/LinkedIn/Facebook/native or fallback, versioned cards/PDF/text, honest handoff status |
| Future providers remain modular | 8–9, extension G2 | Capabilities and two-adapter conformance; no changes to core Work behavior |
| Ma Earth displays the result with correct attribution | 11–12 | Actual provider-visible project report and correction test |
| Automatic publication follows user consent | 13 | Versioned standing policy, pause/revoke and stale-source checks |
| GainForest, Bloom, Silvi, Regen can follow | 14 | GainForest monitoring pilot and independent native provider mappings without speculative adapter code |
| All nine actions map to the ontology | Planning PR, 2, 14 | Crosswalk names authoritative sources, valid triggers, native representations and deferred gates |
| Shared AT records do not duplicate across apps | 8–11, 14 | Stable semantic record identity; per-application visibility and explicit distinct-repository copies |
| Unresolved dependencies remain visible in PR | Every checkpoint | Core D gates plus G/A, S/M/H, SI/B/R extension gates with observed evidence |

## Checkpoint readiness, 2 January 2027

**The provider research is complete. No checkpoint is built or proven live, and no Certified or Ma
Earth integration exists in `packages/`** (read at `2fbb4806dc`).

- **Research:** RESR-69 is Done. It delivered the read-only
  [verdict](./spec.md#conformance-verdict-1-january-2027), which does not prove provider conformance.
- **Live proof:** none of the [provider tests](./eval.md#evidence-still-required) has run. They moved
  to PRD-1244, PRD-1248 and PRD-1251 (checkpoints 4, 8 and 11) and still block those checkpoints'
  completion.
- **Implementation:** checkpoints 2 to 13 have not started. PRD-1240 being In Progress describes the
  roadmap; it does not open the start gate.
- **Provider contact:** [GROW-112](https://linear.app/greenpill-dev-guild/issue/GROW-112) is in Todo. Its drafts are unsent and
  only the owner acts on them. Nothing in this plan schedules or sends them.

The states of RESR-69, PRD-1240 and GROW-112 are a reviewer's live Linear reading, supplied on
2 January 2027. Other blockers come from the [Linear map](./linear-map.md) and were not reread.

**Start gate.** The project starts once v2.2.0 is verified in production, without waiting for Green
Goods v3 ([recorded 23 December](../linear-workspace-cleanup/plan.todo.md)). RESR-69, the required
first step, is Done. The latest release is v2.1.3, so the gate is still closed. The verdict permits
staging work; it does not lift this gate or add to the seven local v3 slices.

"Reusable" names code built and tested for other features. It is not evidence about Certified.

| Checkpoint | Status | Reusable today | Still needed | Next to validate |
|---|---|---|---|---|
| 1 · [RESR-69](https://linear.app/greenpill-dev-guild/issue/RESR-69) | Research done; live proof moved to 4, 8 and 11 | Ontology terms checked against lexicon v2.1.0 record type names, without its schemas | No further research. Before live proof, a **provider fixture:** an authorized staging identity, group and project, and Ma Earth's agreement to a test environment | Integration engineer with Certified; product lead with Ma Earth |
| 2 · [PRD-1242](https://linear.app/greenpill-dev-guild/issue/PRD-1242) | Not started, no blocker in Linear | None | Decisions on D2, D6 to D8, S1 and S2. **Community consent:** none for Certified publication is recorded in this repository | Product lead with a Garden steward |
| 3 · [PRD-1243](https://linear.app/greenpill-dev-guild/issue/PRD-1243) | Blocked by 2 | Wallet and smart-account signature checks; single-use proofs in join requests | Certified sign-in, its own proof message, and the wallet, passkey and embedded matrix | Auth maintainer with Certified |
| 4 · [PRD-1244](https://linear.app/greenpill-dev-guild/issue/PRD-1244) | Blocked by 3; live proof not run | Encrypted records and key rotation in the Agent | **Provider fixture:** group key limits, revocation and a refused write (D3). Custody decision (D7) | Agent maintainer with Certified |
| 5 · [PRD-1245](https://linear.app/greenpill-dev-guild/issue/PRD-1245) | Blocked by 4 | None | **Provider fixture:** create, read back and recover a project in a group whose email the garden controls (D9). The redirect and reconnect fallback is also unproven | Garden owner with Certified |
| 6 · [PRD-1246](https://linear.app/greenpill-dev-guild/issue/PRD-1246) | Blocked by 2 only | EAS work and decision readers; an event search for one known report | A scanner with a cursor, finality, reorg handling and recorded gaps. No provider needed | Agent maintainer |
| 7 · [PRD-1247](https://linear.app/greenpill-dev-guild/issue/PRD-1247) | Blocked by 5 and 6 | Work visibility policy, which refuses to guess when a read fails | A declared Shared export for that policy, schema fixtures, reviewer and report consent (D5, D8) | Product lead with a Garden steward |
| 8 · [PRD-1248](https://linear.app/greenpill-dev-guild/issue/PRD-1248) | Blocked by 7; live proof not run | None | **Provider fixture:** the six staging tests in `eval.md` | Integration engineer with Certified |
| 9 · [PRD-1249](https://linear.app/greenpill-dev-guild/issue/PRD-1249) | Blocked by 8 | Fenced leases, restart recovery and uncertain-send handling in chat reporting | A publication worker, fault tests after each external write, and S2 | Agent maintainer |
| 10 · [PRD-1250](https://linear.app/greenpill-dev-guild/issue/PRD-1250) | Blocked by 9 | None | Preview, status and repair controls | Hub owner, to be assigned |
| 11 · [PRD-1251](https://linear.app/greenpill-dev-guild/issue/PRD-1251) | Blocked by 10; live proof not run. Ma Earth discovery failed for the one project checked (D4) | None | **Provider fixture:** the five Ma Earth tests in `eval.md`, with the partner's consent | Product lead with Ma Earth |
| 12 · [PRD-1252](https://linear.app/greenpill-dev-guild/issue/PRD-1252) | Blocked by 11 | A persistent volume configured for the Agent database | Restore, revoke and disconnect drills, then both QA passes | Agent maintainer, then QA |
| 13 · [PRD-1253](https://linear.app/greenpill-dev-guild/issue/PRD-1253) | Blocked by 12 | None | A proven correction on Ma Earth (D6) and each garden's own opt-in | Product lead with each garden |
| 14 · [RESR-102](https://linear.app/greenpill-dev-guild/issue/RESR-102) | Research only | None | A separate decision before any pilot | Research owner of each provider |

**Next, once the start gate opens.** The policy decisions in checkpoint 2 need neither a provider nor earlier work, and they
open checkpoint 6. The staging tests can run alongside once an identity is authorized. Before
checkpoint 8 starts, finish the open architecture step in checkpoint 1: the public page still
suggests `createRecord`, which the verdict replaced.

## Scope and implementation boundaries

Runtime changes are expected in Shared public types/mapping/hooks, Agent persistence/API/worker,
and Admin settings/status. Contracts and Envio changes are not planned. Existing auth, Work and
JobQueue code is critical if touched; retain the validation selector's full critical override.
The public ontology is updated only when the domain mapping is accepted, not to make a proposed
integration appear live. Root-only environment configuration and declared Shared exports apply.

The nearest existing implementations are the signed Garden-join request verifier, Agent database
migrations and reporting outbox, existing EAS source readers, and Shared approval submission.
Their gaps are integration-specific account binding, provider grants, durable external record
checkpoints and source reconciliation. Reuse primitives, not conversation or join-request domain
payloads. Removing the Certified adapter should leave onchain approval behavior unchanged.

Each numbered step is a session-sized checkpoint, normally up to four implementation/test files.
Paths below are proposed file targets, not existing APIs. If a step needs more files, split it
before execution and keep a runnable checkpoint. Backend and UI steps follow their actual data
dependencies; do not start several incomplete lanes in the shared checkout.

## Phase 0 — conformance and scope decisions

### 1. Verify the provider contract

- [x] Record D1–D6 and D9 evidence in `spec.md` (1 January 2027).
- [ ] Carry the same evidence and design corrections into the public architecture's dependency table and create-only rule.
- [ ] Use an authorized test identity/project to prove scopes, group role, schema keys, conditional
  writes, attribution and Ma Earth discovery; obtain dependency approval before installing anything.
- [ ] With Certified and Ma Earth, agree a test environment and verify new identity/group/project creation, community-controlled recovery, current collection schema and same-project discovery/reuse in Ma Earth for an application. If any part fails, record provider redirect/reconnect fallback; publication alone does not prove platform listing or funding eligibility. No real application or transaction.
- [x] Produce a pass/block decision for the chosen topology, including correction display semantics (1 January 2027).

RESR-69 closed on the two ticked research steps. The unticked live tests are now proof owed by
PRD-1244, PRD-1248 and PRD-1251, not unfinished research, and they stay unticked until they run.
The public architecture update is still open in this plan.

**Verify:** every claimed capability has a versioned source or observed test receipt; unsupported
capabilities remain blocked. No live mutation is authorized by this planning step alone.

### 2. Set the Green Goods authority and operating policy

- [ ] Resolve D2, D6, D7 and D8 plus S1/S2: integration-manager role, proof matrix, effective approval
  semantics, history ranges/consent, comparison/remote deletion policy, public fields and persistence.
- [ ] Record choices in `spec.md`, `eval.md`, and the architecture; accept the implementation scope.
- [ ] Review the nine-action ontology crosswalk. Keep approval publishing as the first public trigger;
  assign later assessment, commitment and certificate gates without silently expanding phase 1.

**Verify:** concrete accepted/rejected examples exist for linking, publication and correction.
Phase 1 can begin once its subset of gates passes; later unresolved gates stay visible.

## Phase 1 — account linking and Garden configuration

### 3. Define account-link commands and verification

**Proposed files:** Shared `public-contracts/impact-publication.ts` and its behavioral test,
Shared `package.json` export, Agent `api/routes/integration-proof.ts`.

- [ ] Support returning or first-time provider-hosted Certified sign-in without needing a Ma Earth project or exposing credentials in Green Goods; offline setup remains independent.
- [ ] Define nonce-bound account/DID/chain/audience/action/expiry claims and sanitized status types.
- [ ] Verify replay, account switching, and supported wallet/passkey/embedded proofs using reviewed primitives.

**Verify:** valid control proofs link exactly one pair; substituted DID/account/audience and reused
nonce fail. Manifest/export changes are sensitive and require reporting.

### 4. Persist OAuth links and grants

**Proposed files:** Agent integration migration, `services/impact-publication/store.ts`,
`api/routes/integration-oauth.ts`, and the owning integration test.

- [ ] Implement bounded BFF OAuth callbacks and encrypted credential references with account-link epochs.
- [ ] Add tested CGS capability discovery, role checks and revocation through the selected provider flow. The background grant is a group key tied to the steward who issued it; handle that steward leaving or changing role.

**Verify:** expired callbacks and missing capabilities fail closed; secrets do not appear in logs,
API responses, browser storage or public snapshots. D2/D3/D7 must pass first.

### 5. Create or connect a Certified project and expose account controls

**Proposed files:** Agent `api/routes/integration-destinations.ts`, Shared integration hook,
Admin existing settings entry, Admin connection panel/test boundary (split if more than four files).

- [ ] Show linked identity, repository publisher and existing projects; validate Garden-management and external project/group authority.
- [ ] Offer native group/project creation after D1–D4/D8–D9. Prefill only approved public garden details, confirm publication, verify recovery ownership and stable project URI/CID, reconcile lost responses without duplication. Where provisioning or reuse is unsupported, redirect to the correct provider and reconnect the existing project.
- [ ] Keep assisted Community-Owned Server and Blockchain setup in [PRD-1823](https://linear.app/green-goods/issue/PRD-1823); one form triggers support, not provisioning or transactions. No Green Goods-hosted private Space; later work, not a Jan 3 local slice.
- [ ] Save explicit destination/policy and implement disconnect with epoch invalidation.

**Verify:** linking alone enables no writes; unauthorized Garden/project selections fail; authenticated
browser evidence covers signing, switching accounts, reconnect and disconnect. D8/D9 gate activation.

## Phase 2 — explicit preview and Certified publication

### 6. Discover current and historical approval sources

**Proposed files:** Agent `approval-source-reader.ts`, `source-reconciler.ts`, store transaction
extension and behavioral scanner test in `services/impact-publication`.

- [ ] Scan configured Gardens with finality, overlap and activation bounds; capture immutable historical
  selection manifests and coverage gaps without changing the live cursor.
- [ ] Atomically store source pages/checkpoints and deduplicated candidate intents; preserve current
  effective decisions and batch-aware source extraction. Discovery alone authorizes no send.

**Verify:** direct, queued and batched approvals are each discovered once; replay, crash before
cursor commit, range overlap, current rejection of old approvals, gaps and reorgs produce the
expected source state. A completed discovery cursor never means delivery is complete.

### 7. Project and consent to public evidence

**Proposed files:** Shared `modules/impact-publication/projection.ts`, its tests,
Agent `api/routes/integration-publications.ts`, and projection snapshot store extension.

- [ ] Apply Shared’s public work visibility policy to live and historical previews and recheck it before sending. Record incomplete classification as a gap.
- [ ] Map allowed Work/Approval fields to pinned lexicons and verified reviewer attribution.
- [ ] Persist exact payload hashes and versioned consent, rejecting indirect private metadata links.

**Verify:** malformed/unconsented media, stale source, unknown evaluator and changed payload cannot
be published; confidence is preserved as review evidence, not an invented impact score.

### 8. Build the Certified write adapter

**Proposed files:** Agent `certified-adapter.ts`, `record-keys.ts`, protocol fixtures and adapter tests
under `services/impact-publication`.

- [ ] Implement tested write/readback and project merge with correct record key rules and strong references.
- [ ] Prove create-only writes (`putRecord` with `swapRecord: null`) at reserved keys and CID-conditional updates for every record type. A concurrent create or remote edit must preserve the other writer’s content.

**Verify:** exact deployed API fixtures prove unknown-outcome recovery and CAS behavior; a missing
remote capability blocks the operation instead of falling back to blind overwrite.

### 9. Add durable worker and destination reconciliation

**Proposed files:** Agent `publication-worker.ts`, repository lease/checkpoint extension,
existing runtime lifecycle registration, worker recovery test.

- [ ] Reserve keys/payloads, lease intents, checkpoint each stage, and retry known transient failures within a budget.
- [ ] Recheck source/grant epochs; compare desired, last acknowledged and fresh remote versions.
  Classify current/missing/stale/conflict/deleted/uncertain and resume only eligible missing stages.

**Verify:** fault injection after every external write creates no duplicate logical records; concurrent
workers, partial success, lease expiry, process restart, remote edits/deletions, restore and same-identity
reconnect preserve actual outcomes. Split persistence/worker wiring if this exceeds four files.

### 10. Expose history preview, comparison and repair controls

**Proposed files:** Shared publication-status hook, Admin preview component, Admin work-detail
integration and its UI test (split as needed).

- [ ] Present the exact public payload, destination and reviewer; require explicit consent in the pilot.
- [ ] Show approval, publication, native acceptance and visibility separately; add Sync history, Check sync,
  retry-eligible, conflict review and pause in the existing integration controls. Expose range/freshness
  and issue counts; manual read-only comparison must work without granting new write consent.

**Verify:** provider failure never changes Green Goods approval success; browser closure loses no
intent; UI reflects partial/blocked/uncertain results without claiming Ma Earth visibility.

## Phase 3 — supervised Ma Earth pilot

### 11. Prove visibility and correction semantics

**Targets:** provider conformance fixtures, focused integration test, sanitized evidence in `eval.md`.

- [ ] Publish approved synthetic test evidence to the selected project. Verify the same Green Goods-created project URI appears in Certified and can be selected/reused in Ma Earth without duplication; actual Ma Earth visibility and correction evidence are distinct. Confirm funding application handoff and receipt linkage with partners; never submit an actual application or move funds in this test.
- [ ] Exercise later contradictory decisions, multiple reviewers, activity versions and stale positive reports.

**Verify:** D4–D6 pass with actual result links and observed semantics. If correction is unsupported,
keep automatic rollout blocked and record the precise product limitation. Keep private identities out of Git.

### 12. Prove operations and complete sequential QA

**Targets:** operational runbook, `eval.md`, QA lane handoffs.

- [ ] Demonstrate pause/revoke, disconnect during send, rate-limit recovery, encrypted backup/restore and alerting.
- [ ] Complete product/UX QA followed by regression/security review on the tested implementation SHA.

**Verify:** D7–D9 satisfied, no unresolved critical defect, and all required local/CI/browser evidence
is fresh. Runtime lanes remain pending until their RED/GREEN evidence exists.

## Phase 4 — standing automatic publication

### 13. Roll out a bounded automatic policy

**Targets:** Shared policy contract, Agent eligibility policy, Admin consent controls and policy test
(split into separate package checkpoints if needed).

- [ ] Offer explicit opt-in for defined fields/actions and future eligible approvals; keep preview as a fallback.
- [ ] Require renewed consent for broader fields, mapping revisions or changed destinations; roll out per Garden.

**Verify:** current consent and both authorities are checked at send time; unsupported correction,
stale source, unknown authorship, and exhausted retries stop automatic delivery with visible reasons.

## Phase 5 — independent provider and source extensions

### 14. Scope the GainForest pilot and later provider/action plans

**Targets:** the provider architectures, action crosswalk and separately accepted track briefs in
[extensions.todo.md](./extensions.todo.md). Those checkpoints own provider/social decomposition;
no runtime extension is authorized by completing this planning checkpoint.

- [ ] GainForest: resolve G1–G5 with one existing project, baseline visit, approved Work,
  follow-up and corrected observation. Start with explicit evidence links; prove shared record
  identity, native organization/site references, units, licensing and independent AppView visibility.
- [ ] Route assessment, cycle/commitment and certificate triggers through A1–A3 with their owning
  teams. Preserve source lifecycle and actual product readiness; do not treat all actions as activities.
- [ ] Select independent Silvi (SI), Bloom (B) and Regen (R) tracks when partner contracts are known.
  Silvi AT reuse is conditional; native API/export alternatives remain explicit.
- [ ] Scope social track H independently. H1 governs public pages and versioned report exports.
  Each dedicated share control also needs H2. Preserve semantic labels, coverage, unique counts and correction policy.

**Verify:** each proposal has confirmed account authority, native object mapping, trigger, evidence,
delivery semantics and acceptance criteria. GainForest can progress independently of the other
providers. A4 gates adoption into canonical ontology/projection sources after mappings are accepted.
No generic adapter framework is required in phase 1.

## Validation and current status

Planning artifacts need Plan Hub validation, document authority/link checks, Mermaid parse proof,
Docs production build, formatting/lint and the selected post-commit push gate. Runtime tests are
specified in [eval.md](./eval.md), not reported as run. The implementation lanes stay blocked;
contracts are not applicable. Planning validation and phase timing are recorded in the chat
handoff and [planning handoff](./handoffs/planning.md); future QA records must identify the exact
tested implementation SHA and a clean path-scoped worktree.


## Linear visibility and independent tracks

The [Linear map](./linear-map.md) records the project, roadmap, checkpoint issues and native
blockers. This is a thin checkpoint mirror: `.plans` owns scope, execution state and proof; Linear
owns scheduling, assignees and cross-team visibility. `preserve_existing` prevents a later manifest
from resetting independently owned live records. No canonical lane issue is duplicated.

The four social checkpoints now have their own [plan hub](../impact-sharing-report-exports/plan.todo.md)
and project, with no dependency on Certified linking. Certified's research is done and its live
conformance tests belong to PRD-1244, PRD-1248 and PRD-1251. The other providers remain in research;
GainForest, Silvi, Bloom and Regen do not block the first Certified slice. Runtime implementation,
partner writes and deployment are not authorized by tracker synchronization.
