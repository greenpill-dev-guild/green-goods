# One Grove language, with traceable meaning

**16 December 2026.** [D62 and D63](spec.md#decision-log) set the direction for the pilot. Keep the gardener's original account, identify the occasion once and follow what people observe over time. The structures and mappings below are proposals for the Grove application profile. No protocol, ontology registry or publication approval changes here.

## What the sources establish

- **Green Goods** owns the meaning of [Garden, Action, Work and Work Approval](../../../packages/shared/src/ontology/green-goods-ontology.json). An Action defines a repeatable activity. Work records an instance submitted under that Action. Its steward decision is separate. A local draft can exist before any of those protocol records.
- **Declared Green Goods terms** already cover Person, Organization, Place, Contribution, Source, Observation, Evidence, Question, Decision, Meeting, Practice, Playbook, Pattern, Knowledge claim, Impact claim and Report. Reuse their definitions. The [ontology workflow](../../../.claude/context/ontology.md#declared-terms) distinguishes these terms from implemented records. Existing relationships include `member-of`, `based-in`, `part-of`, `stands-behind` and `answers`.
- **Regen Coordination Knowledge Commons** has a [v0 brief](https://docs.google.com/document/d/1-1kuPml2Dz6W8E5Ib8ruigJwK6FvqRgjtyhvJ_TUCgw/edit), an [eleven-class candidate](https://github.com/regen-coordination/knowledge-commons/blob/affd1901f2ae8d5db34a45b9a049d452d912b69c/docs/ontology/v1-candidate.md) and a narrower [executable draft](https://github.com/regen-coordination/knowledge-commons/blob/affd1901f2ae8d5db34a45b9a049d452d912b69c/packages/ontology/src/index.ts#L212-L228). Use the last for compatibility tests. Keep Regen Commons and the local Claims Engine integration separate from this mapping.

## The composed profile

The [Community Evidence Mesh](mesh-alignment.md) defines evidence states and authority. Keep field observations, personal review, community review, protocol records and methodology-bound claims distinct. Review never expands an audience by itself.

```mermaid
flowchart TB
  GG["Green Goods<br/>Garden · Action · Work · Work Approval"] --> P["Grove application profile<br/>Versioned schemas and mappings"]
  KC["Commons 0.1.0-draft.2<br/>Source · Article · Claim with evidence"] --> P
  M["Proposed local records<br/>Journal revision · Event · observation links"] --> P
  P --> V["Search, graph and AI<br/>Source IDs and versions stay inspectable"]
```

The profile imports only the types the slice uses. A shared envelope carries canonical reference, type reference, schema version, provenance, source revision, recorded time and reuse boundary. A discriminated schema owns each type's actual fields. A small mapping registry owns cross-source relationships. A generated model manifest exposes allowed types, predicates, endpoints and examples from those same definitions; prompt prose is not a second ontology.

| Meaning | Grove treatment | What stays distinct |
|---|---|---|
| Garden and Organization | Relate a Garden to its operating organization when evidence supports it | A contract address alone does not establish organization identity |
| Action and Playbook | A proposed `memory:informedBy` link can connect an Action to guidance | Planning or reading a playbook does not prove implementation |
| Work and CaseStudy | Work records can become cited inputs to a later case study | A work attestation is not a complete case study or an outcome evaluation |
| WorkApproval and review | Display protocol review beside the local relationship decision | Local acceptance never creates WorkApproval, Commons publication, or impact certification |
| Source and captured text | One knowledge Source can have several immutable local capture revisions | Source identity is not the URL title or a single content hash |
| Claim and evidence | Preserve supporting and contradicting evidence with source spans | A model score is not evidence strength or calibrated truth probability |
| Person and wallet/member | Keep explicit identity links only where established | A wallet, address or display-name match is not automatically a person match |
| Funding mechanism and resource | Classify the mechanism separately from an actual offer or funding record | A funding guide is not available money; a resource listing is not verified availability |

The proposed Grove link `memory:informedBy` can connect an Action to guidance. The broader Commons candidate's `implements` starts at an Organization. Reading a playbook proves neither adoption nor an outcome.

## Subjects and observations

Treat **subject** as a role a typed record plays in an observation. A person, place, individual organism, planting group, piece of equipment, program or other community resource can have a connected history. Reuse its scoped identity across events. A garden can track a planting group without registering every tree. An observed person and the author of the observation may differ.

| Record or link | Proposed meaning and minimum information |
|---|---|
| Journal entry and source revision | A private account with author, recording time, activity time if known, language and protected source material. Preserve parts of the transcript or media that support each field. Editing a draft never rewrites the original. |
| Event | One occasion with its own ID, time, host gardens and place where known. A gathering is the shared experience of that occasion. Link a Meeting only for a documented conversation. Keep participation and roles specific to the occasion. |
| Observation | Link a particular subject, observer and source revision to what was seen, measured or reported. Include event when known, observation time, value, unit, method, coverage and uncertainty where relevant. Keep plans and hypotheses distinct from completed activity. |
| Assertion | Record who proposed or confirmed a relationship, when, its supporting or conflicting evidence and its review state. A model can suggest identity matches. Require confirmation before combining accounts or counts. |
| Subject history | Derive it from permitted links. Apply access rules before search, traversal, counts and previews. A history of a person requires permission for attribution. Shared equipment history never opens the author's journal. |

```mermaid
flowchart LR
  A["Private source revision A"] -->|documents| E["One event"]
  B["Private source revision B"] -->|documents| E
  E --> W["Work draft per activity"]
  W -->|candidate for| T["Action definition"]
  O["Observation"] -->|observed during| E
  O -->|about| S["Subject with a stable ID"]
  O -->|derived from| A
  L["Later observation"] -->|about| S
  L -->|observed during| F["Follow-up event"]
  O -->|may support or challenge| C["Claim under review"]
```

The arrows describe lineage inside an authorized view. Use existing Green Goods relationships where their endpoint types fit. Proposed local links include `documents` (journal revision → event), `participatedIn` (person → event), `occurredAt` (event → place), `observedSubject` (observation → subject), `observedDuring` (observation → event) and `followUpTo` (later event → earlier event). Store one relationship once. Reverse views follow the same assertion.

**Count at the right level.** Count sessions by confirmed event, contributions by contributor and activity, and measurements by subject, method and observation time. Multiple reports of the same total remain separate accounts of one quantity. Reconcile differences before using a disputed figure. Keep independent contributions and dissent. Never infer the identities of unnamed participants from a headcount.

**Correct and share independently.** Keep review and release tied to the exact draft revision. Link a correction to its predecessor and recheck affected totals, claims and pending exports. An unrelated accepted teaching practice stays intact when attendance changes. Export only permitted excerpts and attribution. Keep private source references local when they would disclose identity or content. Where a destination requires evidence the author withheld, leave that export pending. The [sharing rules](community-sharing.md#who-approves) govern onward use and removal.

## Worked examples

These synthetic notes exercise the [configured Actions](../../../packages/contracts/config/actions.json). Confirm a matching Action available to the garden before filling its details. Use the [frozen Action definition](../../../packages/shared/src/modules/agent-reporting/action-snapshot.ts) and [field provenance and conflict rules](../../../packages/shared/src/modules/agent-reporting/report.ts). Keep unmatched facts in Grove. Missing required details or photos leave a work draft incomplete without blocking the journal.

### Solar workshop at Tech and Sun

> Two of us taught a 90-minute workshop on solar batteries. Twelve learners came. I compared the battery to a phone power bank. That seemed to help. Someone asked how the lights stay on after sunset. I promised a demonstration next Saturday.

| From the note | Proposed interpretation |
|---|---|
| Two facilitators, 90 minutes | One workshop in Awka. Suggest [`edu.deliver_session`](../../../packages/contracts/config/actions.json#L1217), `deliveredDurationMin = 90`, `facilitators = 2`. Confirm `trackTags = ["Other"]` if appropriate and preserve solar energy storage as the topic. A workshop photo is missing. Duration alone does not establish each person's total work time. |
| Twelve learners | Preserve a reported count. [`edu.verify_attendance`](../../../packages/contracts/config/actions.json#L1306) needs a verified count, method and proof. Leave verification open. A second facilitator's account does not create another workshop or another twelve attendees. |
| Phone power bank analogy | Offer a teaching practice and a separate, attributed knowledge claim about perceived understanding. Keep the learner's question. Only follow-up evidence can support a statement about later skill use. |
| Saturday demonstration | Suggest a promise for the gardener to confirm. Record delivery only after it happens. A solar topic alone also gives no evidence of a separate hub service shift. |

### Agroforestry in the eastern plot

> Five of us transplanted 16 mango and 8 avocado seedlings. We mulched them with dry leaves. The soil beneath older mulched trees felt damp after several dry days. Could we compare mulched and unmulched trees next month?

| From the note | Proposed interpretation |
|---|---|
| One session, two activities | [`agro.planting_event`](../../../packages/contracts/config/actions.json#L721) gets a computed `seedlingsPlanted = 24`, stated `participants = 5` and suggested `speciesTags = ["Fruit tree"]`. Keep the 16 and 8 separately with the planting group's ID. [`agro.maintenance_activity`](../../../packages/contracts/config/actions.json#L872) can propose `activityTags = ["Mulching"]`. The area band and both Actions' required photos are missing. |
| Damp soil under older trees | Link the observation to the soil under the older trees, separate from the new seedlings. Moisture retention is a hypothesis. Preserve the comparison as a question. The gardener can keep it as knowledge or choose to prepare [`agro.learning_reflection`](../../../packages/contracts/config/actions.json#L966). |
| One month later | A follow-up on the same planting group reports 18 alive among 20 checked. For [`agro.survival_check`](../../../packages/contracts/config/actions.json#L801), propose `aliveCount = 18`, `checkedCount = 20`, `checkpoint = "1 month"`. The check still needs photos. Report 90% **among the 20 checked**. Four of the original 24 remain unchecked. Survival of the whole group and the effect of mulch remain unknown. |

## Mapping and evolution rules

1. Pin `profileVersion`, upstream pack versions/digests and `mappingVersion`. Retain the version used for every imported record and derived assertion. Preserve the referenced packs for historical reconstruction.
2. Preserve supplied IDs. Until the Commons publishes or approves stable IDs, use conspicuously provisional local draft IDs and record their document/revision provenance. Never mint something that looks like an official Commons URI.
3. Map labels and aliases freely for discovery; map identity and meaning conservatively. Use exact/close/broader mappings only after reviewing definitions. [SKOS](https://www.w3.org/TR/skos-reference/) mapping properties concern concepts; they are not blanket equality rules for people, gardens or Work records.
4. Keep source provenance, extraction confidence, personal review, editorial maturity, Commons workflow and protocol status in separate fields. [PROV-O](https://www.w3.org/TR/prov-o/) informs provenance links; it supplies no universal numeric confidence scale.
5. An AI can propose a new term or mapping for review. It cannot expand the allowed vocabulary in place. Unknown types remain visible as unresolved intake and do not become generic accepted edges.
6. A changed pack creates an explicit migration/reinterpretation proposal. Historical views use the old interpretation; the current view changes only after the new mapping is validated. Deletion/erasure still follows the storage contract.

## KOI transports the profile

The partial node exchanges source objects and pinned profile assets using KOI RIDs, manifests and bundles. These identify versions and delivery participants; they do not replace domain entity IDs or authorize garden access. Preserve KOI publisher/RID/hash beside canonical entity references. Pin JSON-LD contexts locally; unknown or changed packs require explicit validation.

Keep protocol WorkApproval, Commons editorial state, local relationship review, activity class (`recorded`, `reported`, `planned`) and KOI subscription approval in separate fields. A signed resource can suggest a planned agroforestry trial; accepting its relevance never records a completed trial. See the [KOI integration contract](koi-integration.md).

## Smallest useful first alignment

Keep the work draft, the knowledge it yields and any later claim independently reviewable. Reuse Green Goods Question and Practice locally. A proposed explanation stays a hypothesis until people investigate it. A playbook needs repeatable steps, a case study needs an intervention and outcomes, and a pattern needs multiple examples and limits. Leave disabled classes out of Commons exports.

### Knowledge Commons compatibility

Use [`0.1.0-draft.2` at `affd1901`](https://github.com/regen-coordination/knowledge-commons/blob/affd1901f2ae8d5db34a45b9a049d452d912b69c/packages/ontology/src/index.ts) as a reproducible comparison. Its registry is unratified, has no active pin and enables **Article, Source and Claim** with no registered predicates. A source revision can support an account of a practice. A collection of activities alone cannot become a case study or general pattern.

| Grove material | Commons boundary |
|---|---|
| Permitted source | A Source captures origin and revision. The current capture expects an HTTP(S) URL, topic and post identifiers. A private voice note has no such fields. Preserve its real identity and wait for an agreed local-media adapter. |
| Statement and evidence | A Claim carries scope, attribution, mode (`planned`, `reported`, `observed` or `disputed`) and typed evidence. Evidence refers to the source capture digest and exact post text with UTF-16 offsets. Keep `supports`, `contradicts` or `context` and limitations. Audio time ranges are local selectors. A gardener's account remains reported when exported as a self-report. |
| An approved explanation | An Article needs permitted sources and evidence. The candidate describes Playbook, Pattern and CaseStudy, but the executable registry cannot emit those classes yet. Keep Event, subjects, concepts and local links in Grove. |

The draft restricts languages to `en` and `und`, and topics to `regenerative-finance` and `knowledge-commons`. Never relabel a known language as unknown or a farming topic as regenerative finance just to pass validation. Preserve access, intended use, attribution and reuse status. Unsupported material stays local until there is an agreed mapping and permission.

[Commons promotion](https://github.com/regen-coordination/knowledge-commons/blob/affd1901f2ae8d5db34a45b9a049d452d912b69c/README.md) requires two distinct affirmative human reviews of the exact revision and scope. A gardener's acceptance, steward's Work Approval, evaluator's finding and permission to publish each answer different questions. No Commons release or schema change is authorized here.

Check that the profile can answer which sources support or challenge a lesson, which event a contribution belongs to, and what changed for one subject between visits. See the [pilot checks](eval.md#two-device-pilot).
