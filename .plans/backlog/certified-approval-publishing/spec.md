# Certified and Ma Earth approval publishing specification

## Architecture authority

The [public architecture specification](../../../docs/docs/builders/reference/certified-atproto-integration-spec-2026-07.md)
owns the Certified first-slice component boundaries, sequence diagrams, ERD, state machines,
DFD, activity and class diagrams, mapping rules and gates D1–D9. The
[topology memo](../../../docs/docs/builders/reference/certified-atproto-topology-memo-2026-07.md)
records the recommended delegated Agent topology and rejected alternatives. This hub does not
duplicate those models. The [ontology and user-action crosswalk](../../../docs/docs/builders/reference/impact-integration-action-map.md)
owns the nine-action/provider mapping, GainForest evidence contract, shared-record/AppView model
and gates G1–G5/A1–A4. The [sync/sharing architecture](../../../docs/docs/builders/reference/impact-sync-and-sharing-architecture.md)
owns historical selection, comparison, recovery and capability boundaries (S1/S2/M1/H1/H2).
The [provider architectures](../../../docs/docs/builders/reference/impact-provider-architectures.md)
own each later provider topology and SI1–SI3/B1–B3/R1–R3. The initial source trigger remains Work
Approval; safe historical sync/reconciliation is part of that publishing slice. Later source and
provider activation remains separately gated in [extensions.todo.md](./extensions.todo.md).

## Users and behavior

- Steward: prove account control, select or create a permitted project after conformance, consent to public reports and inspect outcomes.
- Garden integration manager: authorize or revoke the destination/grant under the role selected in phase 0.
- Gardener/reviewer: retain proper attribution and evidence/privacy boundaries.
- Operator: recover uncertain deliveries, inspect sanitized errors and pause publishing.

Linking must be distinct from publishing permission. The service must discover confirmed
approvals across direct, queued and batch paths, validate source authority, persist intent,
project only permitted fields, and deliver native activity/evaluation/evidence/project records.
Readback receipts establish Certified publication; actual Ma Earth display establishes visibility.
Conflicting later reviews and public corrections need explicit semantics before broad automation.

## December 31 setup boundary

The local garden does not need an external identity. With Certified is intended to be self-service: first-time or returning sign-in, organization/group account chosen or created with community-controlled recovery, then native Create or Connect Project. A project is an organization-published `org.hypercerts.collection` of type `project`; a new project can contain no Work yet and is not certified impact or a grant application. Preview public details and confirm, write once, read back, save URI/CID and handle interrupted creation without duplication. D1–D4/D8–D9 gate these operations. Ma Earth reuse/discovery is explicitly unknown; prove the same project is listed/reusable with the partner, not just queryable through ATProto. Redirect to the provider and reconnect if necessary. Community-Owned Server and Blockchain are assisted through one Hub form ([PRD-1823](https://linear.app/green-goods/issue/PRD-1823)), not part of the first local build or automatic deployment. Green Goods does not host a private Space.

## Evidence and assumptions

Repository evidence was reviewed at `b9176994beddb74c1f32240a1829a7e2c3805896`. The architecture
lists exact source paths and upstream references checked on 2026-10-15. Candidate lexicons are
v2.1.0, read on 2026-12-19 in place of v1.5.1; reference-page version drift, deployed OAuth
scopes, CGS conditional writes, group custody, evaluation attribution and Ma Earth indexing remain gates. No live provider conformance test was
performed for this planning update. GainForest research is pinned to lexicons commit
`6c27c30211d5815458120ae7e2dac69aca2469ad` and documentation commit
`2cb3c43adb447b6e776a01484c9d86a10bcf674f`. Earlier browser-only publishing advice is reconciled
in the topology memo; this plan keeps the durable Agent recommendation pending conformance.

## Conformance verdict, 1 January 2027

**Certified linking can proceed, and the publisher can be built on Certified's staging services.
Ma Earth visibility stays blocked for projects created outside Ma Earth.** Recorded at the
maintainer's request from read-only research: source, documentation and public service responses.
No account, record or key was created. Runtime lanes stay blocked until their own gates pass.

| Gate | Verdict | Evidence and limit |
|---|---|---|
| D1 schemas | Ready to build | [v2.1.0](https://github.com/hypercerts-org/hypercerts-lexicon/releases/tag/v2.1.0) is the current release and its evaluation schema matches v1.5.1. Activity accepts `any` key; collection, evaluation and attachment need a `tid`. A server can store an invalid record that the API then leaves out, so check both after a write. Not done: validating our own fixtures against the deployed service. |
| D2 sign-in and account proof | Sign-in ready; proof open | Certified documents [third-party sign-in](https://github.com/hypercerts-org/documentation/blob/029ea463af418d2e8cd4a11943c3e50c9cd40391/pages/client-integration/sign-in-with-certified.md) with no registration step. [Weave](https://github.com/regen-commons/weave/blob/develop/packages/api/src/certified-project-auth.ts) requests one permission per method in production. `packages/agent/src/services/account-signatures.ts` checks EOA, ERC-1271 and ERC-6492 signatures. Not done: the wallet, passkey and embedded proof matrix, replay and account switching for a Certified link. |
| D3 background publishing | One live test left | Production, staging and test report group service 0.8.1. Production build `6ebd31b8` has the same `src` and `lexicons` as the [source read](https://github.com/hypercerts-org/certified-group-service/blob/f5a51e32cc1e9d31f85283db1992a6af598aa543/docs/api-reference.md). It supports scoped keys, revocation, caller-chosen record keys and conditional writes. Not done: a live refused write. |
| D4 Ma Earth discovery | Blocked for projects created elsewhere | The [Green Goods project](https://certified.app/did:plc:ih6mfa5tdrmojy62rbnq54j6/project/3n25s3idfzszo) created through Weave on 13 November 2026 (UTC) has the same URI and CID on its server and in the production API. Ma Earth's project search does not list it seven weeks later. It has no profile or organization record, so the cause is not established. |
| D5 reviewer attribution | Allowed, with a limit | The schema lets a group publish an evaluation that names a reviewer. That is [the publisher's statement](https://github.com/hypercerts-org/documentation/blob/029ea463af418d2e8cd4a11943c3e50c9cd40391/pages/lexicons/hypercerts-lexicons/evaluation.md) unless the reviewer also signs. Ma Earth's position is unknown. |
| D6 corrections | Protocol rule known; display unknown | A later evaluation does not replace an earlier one. Correct the original record and say so in its summary. Ma Earth's [help page](https://help.maearth.com/ma-earth/our-technology/hypercerts) says a record cannot be altered, which conflicts with the protocol. |
| D9 custody and recovery | Passes if the garden controls the account email | Certified documents a [full handover](https://github.com/hypercerts-org/documentation/blob/029ea463af418d2e8cd4a11943c3e50c9cd40391/pages/reference/services/certified-group-service.md) (added 21 December 2026), while the group service's own [integration guide](https://github.com/hypercerts-org/certified-group-service/blob/f5a51e32cc1e9d31f85283db1992a6af598aa543/docs/integration-guide.md) still says it is unsupported. The operator of the group's server holds the key that controls its DID. |

### What can proceed

- **Proceed:** connect a Certified identity, create or connect a project on Certified, and build
  the publishing adapter on staging. The authority and consent decisions in
  [PRD-1242](https://linear.app/green-goods/issue/PRD-1242) (D7, D8) still come first.
- **Blocked:** any promise of Ma Earth visibility for a project created in the Hub; production
  background publishing until the D3 refusal test passes; automatic publishing until D6 passes.
- **Alternative for Ma Earth:** the steward creates the project there, then connects it. An
  organization already listed on Ma Earth names the production group service in its DID document,
  so the same publishing route should apply (inferred, not run).

### Design corrections

- **The background grant is a group key.** A steward issues it for one group. Its scopes and the
  steward's current role both limit it, and it stays valid until revoked. A member's key can change
  only records that member created, so adding Work to a project someone else created needs an
  admin's or owner's key.
- **Use `putRecord` with `swapRecord: null` to create.** A taken key then returns `InvalidSwap`.
  Use the last known CID in `swapRecord` to update. `applyWrites` has no check per record.
- **An approval may need a project update to appear on Ma Earth.** The Ma Earth pages read on
  1 January 2027 show updates stored as `org.hypercerts.context.attachment` with content type
  `update`. They showed no evaluations, and the production API held 13 evaluations in total. An
  activity plus an evaluation would probably not appear there (inferred).
- **Staging is public.** The production relay also follows the staging server, so tests need
  clearly labeled public data. New group accounts on staging still go to `dev.certified.app`,
  which Certified plans to retire.
- **Self-hosting is a separate track.** Hypercerts' relay follows approved servers only. Importing
  an existing account into the group service needs an HTTPS server and an app password.

The pilot evidence still required is in [eval.md](./eval.md#evidence-still-required).

## Phase 0 decision register

| Decision | Recommended starting point | Current status |
|---|---|---|
| Integration-manager authority | Explicit authorized Garden management role, verified separately from review attribution | Needs product/domain acceptance |
| Personal link topology | BFF OAuth plus exact Green Goods account proof | Sign-in contract confirmed 1 January 2027; the account proof matrix is open |
| External destination | Create or connect a CGS group repository and project collection in the Hub; fallback provider redirect/reconnect | Creation on Certified can proceed on staging, with a garden-controlled account email; Ma Earth reuse blocked (D4) |
| Reviewer model | Verified consenting reviewer DID; explicit Green Goods relationship | Allowed by the schema; needs D5 acceptance and Ma Earth's position |
| Report consent | Per-report preview first, versioned standing policy later | Needs D8 policy acceptance |
| Effective decisions | Preserve current latest-timestamp semantics and conflicting-decision uncertainty; retain each source reviewer | Needs D6 fixtures |
| Source confirmation | Chain-specific finality, bounded scanner, explicit activation/backfill block | Needs operational selection |
| Credential and DB custody | Existing Agent runtime with encrypted grants, durable database and tested restore | Needs D7 deployment proof |
| Correction display | Explicit correction of stale external positive reports, with retained source/CID audit | Protocol rule confirmed: edit the original. Needs D6 demonstration on Ma Earth |

## Additional decisions from the architecture expansion

| Decision | Recommendation | Status |
|---|---|---|
| Assessment projection | Separate observations/measurements, evaluator interpretation and recommended work/targets; only interpretation becomes an evaluation, with Work Approval its own review type | Accepted working direction on 2026-10-15 (America/Los_Angeles); A1 source/subject/validity details and provider conformance remain open |
| Historical publication | Immutable bounded manifest, current effective approval and consent, explicit preview | Required product capability; S1 policy/conformance pending |
| Reconciliation | Compare desired, last acknowledged and fresh remote versions; preserve edits/deletions/uncertain outcomes | Required product capability; S2 native contract pending |
| Shared transport | Capability-based coordinator; extract AT mechanics when Certified and GainForest conformance prove reuse | Proposed; M1 |
| Silvi AT path | Conditional on actual NSIDs/deployed API; support native/export alternative | Unresolved; SI1 |
| Social delivery | Native share/composers plus public page and downloadable cards/report; no initial social OAuth | Proposed track; H1/H2 |

## Lane mapping and constraints

| Lane | Scope | State |
|---|---|---|
| `state_api` | Shared public contracts/projection, Agent identity/source/publisher module | Blocked pending phase 0 and runtime scope acceptance |
| `ui` | Shared hooks and Admin account/Garden/approval controls | Blocked pending accepted contracts and phase 0 |
| `contracts` | No source changes planned | Not applicable |
| `qa_pass_1` | Product workflow, attribution, privacy and recovery evidence | Blocked on implementation |
| `qa_pass_2` | Independent regression/security review | Blocked on first QA |

Hooks belong in Shared, consumed through declared exports; new UI copy uses i18n. Secrets stay
server-side and root configuration rules apply. The existing browser queue continues to own
pending onchain work; a separate durable Agent outbox owns external reports. Preserve critical
validation overrides if implementation touches auth/work/queue mutation surfaces. No dependencies
may be installed or upgraded without explicit task approval.

## Failure examples that must remain explicit

- A linked person without external project rights can view connection state but cannot activate publishing.
- A confirmed EAS transaction containing three approvals creates three source identities, not one hash-based report.
- A timed-out external write is read back at the saved record key before retrying the same payload.
- A different remote payload at that key blocks for review; it is never silently overwritten.
- An approved public preview becomes stale when source, destination, policy or grant epoch changes.
- A later rejection cannot leave an old positive report presented as current without a visible correction state.
- A disconnected grant can still have an already committed in-flight result; status must report the real outcome.
- Ma Earth visibility and Bumicerts visibility can differ for the same record; a delayed view never causes a duplicate activity.
- A new visit to existing trees is another observation round, not new planting work.
- A delta export with an invalid or incomparable baseline is blocked even if the EAS transaction succeeded.
- Fulfillment through dispute resolution must be discovered without inventing payout or ecological verification.
- Registration of an existing Hypercert cannot be presented as a new mint.
- Imported external evidence retains its origin and cannot re-enter the export queue as new GG work.

- Historical sync never re-submits source Work or automatically republishes an old positive decision.
- Remote edits/deletions and unknown reads cannot be treated as missing uploads.
- Manual exports and social handoffs remain unverified until independent evidence exists.
- Regen data anchoring, semantic attestation, registry acceptance and issuance remain distinct.
