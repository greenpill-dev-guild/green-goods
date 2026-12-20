# AT Protocol and ontology-pack mapping: spec

**Status:** direction accepted. The pack version (step T2), retirement (T3), the mapping with its
publication values (T4) and the two audience values (T5) are built, and nothing else. The maintainer accepted all 18 recommendations on
19 December 2026. **Checked:** 19 December 2026 against `develop` at `efad1ac79`, except where a row
names another version.

Every mapping row carries one of three marks:

- **Fact**: code or a cited primary source settles it today.
- **Proposed**: the direction we recommend, unbuilt and unconfirmed by any outside service. Accepting
  the decisions below settled the direction, not the provider gates a row names.
- **Open**: evidence or an owner is missing.

Decisions here are numbered OP1 to OP18, so they cannot be confused with D1 to D57 in the
[local-first hub](../green-goods-local/spec.md#decision-log) or gates D1 to D9 in the
[Certified spec](../../../docs/docs/builders/reference/certified-atproto-integration-spec-2026-07.md#13-dependencies-and-decision-gates).

## How the layers fit

The ontology already names the three places a record can live, in its `layer` term: community
devices, a shared protocol, and a public chain. This plan gives each one job.

| Layer | Job | Builds on | State |
|---|---|---|---|
| Community devices | Hold the garden's records; capture, review and share them | Encrypted files between devices, then WebRTC between open devices | Planned in the local-first hub |
| Public chain | Settle roles, signed work and approvals, promises and money | EAS, Hats, the Hypercerts contracts and the integrations listed in the ontology | In use, at the maturity each capability record states |
| Shared protocol | Carry approved public copies that other platforms can read | AT Protocol public repositories, with the Hypercerts and Certified lexicons first | Researched; no conformance test run |

```mermaid
flowchart LR
  D["Garden devices<br/>records and pinned pack"] -->|"author and steward approve<br/>one exact public copy"| A["AT Protocol<br/>public copy"]
  D -->|"a person connects<br/>and settles"| C["Public chain"]
  C -->|"cited as provenance"| A
  A -.->|"never a source of authority<br/>for local records"| D
```

Other integrations keep their own research owners. GainForest's lexicons are the candidate for field
observations. Silvi, Bloom and Regen Network do not depend on AT Protocol. KOI is the later route for
exchanging knowledge. Green Goods has bound no methodology to a record yet: the ontology says so in
the `methodology` definition, and this plan adds no exception.

## What the sources establish

| # | Finding | Source |
|---|---|---|
| E1 | The manifest's `version` is the literal `1` in the generator. `verified_at` copies the sidecar's `meta.last_verified`, which is `2026-08-22`. Neither changed when terms were added in December, so neither identifies the content | [ontology-render.mjs](../../../scripts/quality/ontology-render.mjs), `renderAgentManifest` |
| E2 | The manifest holds 74 terms: 24 entities, 45 declared terms and 5 personas. It also holds the relation kinds, outside vocabularies, integrations and loop. It is 110,267 bytes, or 19,112 compressed with gzip | [The manifest](../../../packages/shared/src/ontology/agent-manifest.generated.json) |
| E3 | Term ids are unique among the manifest's terms. A term's `ref` is not stable: when code arrives for a declared term, it becomes an entity and the declared entry is removed, so `declared:x` turns into `entity:x` | [Ontology workflow](../../../.claude/context/ontology.md#declared-terms) |
| E4 | The local-first hub reserves an `ontologyPacks` store for a pinned version, digest, publisher and draft status. It also requires every record to keep the version it used | [Knowledge contract](../green-goods-local/spec.md#knowledge-contract-and-time), [mapping rules](../green-goods-local/ontology-alignment.md#mapping-and-evolution-rules) |
| E5 | An AT Protocol repository is entirely public. A deleted record leaves no tombstone, and Hypercerts tells publishers to treat a record as potentially permanent because copies may remain | [Repository spec](https://atproto.com/specs/repository), [Hypercerts FAQ](https://docs.hypercerts.org/reference/faq) |
| E6 | Spaces entered public beta on 1 December 2026. They provide "access control, not confidentiality": hosts and authorized apps can read the data | [Spaces spec](https://atproto.com/specs/space), [proposal 0016](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data) |
| E7 | Data in a space is authenticated with a shared secret, not a signature, so it carries no proof of authorship outside the space. A garden decision stored there would still need its own signature inside the payload | Proposal 0016, "Commit authenticity" |
| E8 | A published lexicon may add optional fields. It may not rename or retype a field or remove a required one, and new data must stay valid under the old version. A breaking change needs a new name. Publishers do not always hold to this (E11), so the pinned version matters | [Lexicon spec](https://atproto.com/specs/lexicon) |
| E9 | A lexicon name is controlled through DNS. `app.greengoods.*` would need a `_lexicon.greengoods.app` record pointing at an account. None existed on 19 December 2026 | Lexicon spec; DNS lookup |
| E10 | Hypercerts now stores its records on AT Protocol and does not represent each hypercert as an onchain token | [Hypercerts FAQ](https://docs.hypercerts.org/reference/faq), [Why AT Protocol](https://docs.hypercerts.org/core-concepts/why-at-protocol) |
| E11 | The current lexicon release is v2.1.0, of 17 November 2026. The break in v2.0.0 is in the npm package's API, not the record schemas. One record change matters to readers: a funding receipt may now omit `amount` and `currency`, so a receipt valid today can fail a v1.5.1 check | [Releases](https://github.com/hypercerts-org/hypercerts-lexicon/releases) |
| E12 | `org.hypercerts.vocab.tag` is a published vocabulary term with a status and a replacement link. Its `sameAs` accepts exact matches only, and Hypercerts advises publishing a changed concept as a new term | [Vocabulary tag](https://docs.hypercerts.org/lexicons/hypercerts-lexicons/vocabulary-tag) |

**Not verified.** No record was written or read on any AT Protocol server, and the lexicons deployed
by Hypercerts were not compared with the v2.1.0 tag. Which schema versions Ma Earth and Bumicerts
accept is unknown. Provider gates D1 to D9, G1 to G5 and A1 to A4 all remain open.

## 1. Mapping table

Record types are read at `hypercerts-lexicon` v2.1.0. "None" means no AT Protocol record of its own.
A mapping is a pointer, never a claim that the two meanings are identical.

### Knowledge and evidence terms

| Term | Where it lives | AT Protocol record type | Why | Mark |
|---|---|---|---|---|
| `observation` | Devices only | None | It is evidence in its first, private state. A measured value that is later reviewed and approved becomes a measurement, as a new record | Proposed |
| `evidence` | Devices; some media is already public with onchain work | `org.hypercerts.context.attachment`, content type `evidence` | Only from the `community-reviewed-evidence` state onward, and only with a release approval. Review alone publishes nothing | Proposed (OP14) |
| `source` | Devices, as a field on every fact | None. A public source becomes a link inside the attachment | A source says where a fact came from. Publishing a private one would reveal a person, a file or a conversation | Proposed |
| `knowledge-claim` | Devices | None for now | No Hypercerts type means "a lesson". An activity or evaluation would turn it into an impact statement. The Commons drafts have the nearer class, and they are unratified | Open (OP15) |
| `impact-claim` | Nowhere yet | None until a methodology is recorded | The definition binds it to a methodology, and no onchain record carries one. An approved work record is not an impact claim | Fact for the gap; the later type is open |
| `report` | Devices; exports today | `org.hypercerts.context.attachment`, content type `report` | Same meaning: an account of results, linked to the project or the activities it covers | Proposed |

### Entities

| Entity | Where it lives | AT Protocol record type | Why | Mark |
|---|---|---|---|---|
| `garden` | Chain; devices in a local build | `org.hypercerts.collection`, type `project`, selected and never created | A garden and an outside project are different identities. The steward binds one to the other | Proposed |
| `action` | Chain | None. Named in the activity's work scope | A template for work is not work that happened | Proposed |
| `work` | Chain; devices before publication | `org.hypercerts.claim.activity` | The published copy of one approved work record: who, what, when and where, as far as each was approved | Proposed |
| `work-approval` | Chain; devices before publication | `org.hypercerts.context.evaluation`, naming the exact activity version | It is the garden's own review. It must never read as independent certification | Proposed; authorship is open (Certified gate D5) |
| `assessment` | Chain; devices in a local build | Split: interpretation to `context.evaluation`, observed values to `context.measurement`, plan and targets to `context.attachment` | A target is not a measurement. The split was accepted as a working direction on 15 October 2026 | Proposed; subject and validity are open (gate A1) |
| `attestation` | Chain | None. Its chain, schema and UID are cited as provenance | The signed original stays where it is | Proposed |
| `hypercert` | Chain | None. Linked by address if a garden chooses | Ours is an onchain certificate. The record Hypercerts now calls a hypercert is an activity on AT Protocol (E10) | Fact for the difference; OP16 for the words |
| `hat` | Chain | None | A role in a garden grants nothing on AT Protocol, and an account there grants no role here | Proposed |
| `vault`, `cookie-jar` | Chain | None | Balances and money rules belong to the contracts | Proposed |
| `commitment-payout-plan`, `service-voucher`, `voucher-exchange-pool`, `voucher-award` | Chain | None | Same reason. A confirmed payment could later become an `org.hypercerts.funding.receipt`, which names people and amounts in public | Proposed for now; receipts are open |
| `season`, `commitment-cycle` | Chain; devices in a local build | A nested collection or a season report, later | Both shapes are possible and no reader has been tested | Open (gate A2) |
| `commitment-pool`, `commitment` | Chain; devices in a local build | None now; a labelled report later | A promise is not work done. No Hypercerts type says "promised" | Open (gate A2) |
| `commitment-contributor` | Chain | A contributor entry inside the activity, with that person's yes | Naming a person is their choice, record by record | Proposed |
| `commitment-series`, `commitment-provider-exposure`, `commitment-unit-summary`, `commitment-series-cycle-summary` | Chain or index | None | Internal grouping and running totals; readers can compute them | Proposed |
| `need` | Not built | None | It has no data yet. Weave holds the nearer class | Open |

The five personas are roles people play, not records. None of them maps.

### Other declared terms

| Terms | AT Protocol record type | Why | Mark |
|---|---|---|---|
| `relationship`, `relationship-stage`, `closeness`, `match`, `question`, `decision`, `meeting`, `feedback`, `finding` | None, ever | Their audience in the ontology is `team`. They describe people and unfinished thinking | Fact for the audience; proposed for "ever" |
| `person` | None created by Green Goods. A person may link an account they control | A public profile is that person's own act | Proposed |
| `organization` | `app.certified.actor.profile` and `app.certified.actor.organization`, published by the organization | Green Goods links to it and never publishes on its behalf | Proposed |
| `place`, `region` | `app.certified.location`, at the precision the garden approved | Exact coordinates can expose a home or a vulnerable site | Proposed |
| `garden-member`, `app-member-roles`, `team-member`, `pilot-steward`, `partner`, `methodology-collaborator`, `partnership` | None | Memberships and ties identify people. The member list is never published | Proposed |
| `methodology`, `standard`, `metric-definition` | None of their own. A measurement names its method, metric and unit | A published `vocab.tag` may follow when a record needs to point at one (OP17) | Proposed |
| `practice`, `playbook`, `pattern` | None for now | Knowledge for a commons, with KOI as the planned route | Open (OP15) |
| `story` | Perhaps `context.attachment`, content type `update` | The story plan owns the template and its consent words | Open |
| `story-consent`, `consent-scope`, `reuse-status`, `attribution` (added after this plan) | None, ever for `story-consent`; none for its value lists | A consent names a person and can be withdrawn, so it stays private | From the [story consent plan](../../active/story-template-and-consent/spec.md#4-what-stays-private-and-what-can-be-public) |
| `grant`, `funding-mechanism`, `contribution` | None for now | `funding.receipt` covers a payment someone confirmed, not a promise of one | Open |
| `funding-opportunity` | None | Another organization's offer is theirs to publish | Proposed |
| `brand-asset`, `onboarding-stage`, `kpi`, `protocol`, `test`, `lens`, `audience`, `layer` | None | They organize our own work or describe other terms | Proposed |

**The relation kinds** link private graph records and have no AT Protocol form. Published records
link through strong references, which name a record and its exact version.

**How strong each match is.** The ontology records these rows as `outside_matches`, with a strength.
A row marked open has no match yet, and neither has a term that is only named inside another record.

| Term | Record type | Strength | Why |
|---|---|---|---|
| `work` | `org.hypercerts.claim.activity` | close | Both describe work that was done |
| `work-approval` | `org.hypercerts.context.evaluation` | broad | An evaluation may come from anyone. Ours is the garden's own review |
| `assessment` | `context.evaluation`, `context.measurement`, `context.attachment` | related | It splits across all three, so no single one stands for it |
| `evidence`, `report` | `org.hypercerts.context.attachment` | broad | One type holds evidence, reports, updates and comments, told apart by its content type |
| `garden` | `org.hypercerts.collection` | related | The garden selects a project; it is not one |
| `organization` | `app.certified.actor.organization` | close | It describes an organization |
| `organization` | `app.certified.actor.profile` | broad | A person may hold a profile too |
| `place` | `app.certified.location` | close | Both name where something is |
| `region` | `app.certified.location` | broad | A location may be a point, an area or a country |

A match names the record type only. The content type and the collection type stay in the tables above,
for the code that builds a public copy (step T8).

**Words the pack does not have yet.** The local-first hub uses member list, device, capture, share
approval, release approval, receipt and intention. None is in the ontology yet, and none of the
seven is ever published. Each enters through the ontology's change protocol when the code that uses it
arrives.

## 2. The ontology pack

### What it is

**The pack is the agent manifest, with a content version.** Extending the manifest works, so this
plan adds no second artifact. The pack's digest cannot sit inside the file it describes, so each
build records it beside the file. That is one value, not another format.

| In the pack | Not in the pack |
|---|---|
| Terms, definitions, aliases and value lists | Any record, name, address or place from a garden |
| Relation kinds, relationship families and the loop | Controlled vocabularies, contract schemas and state machines, which the build's own code holds |
| Outside vocabularies and matches, with the version each was read at (new) | Copies of outside lexicon files, which ship with the code that publishes |
| Whether a term may be published (new) | Permission to publish. The pack describes; code enforces |
| Retired terms and what replaced them (new) | Keys, accounts and network addresses to call |

The additions, shown with example values:

```json
{
  "version": 1,
  "verified_at": "2026-08-22",
  "pack": { "id": "green-goods", "version": "1.2.0", "released_at": "2027-01-15" },
  "outside_vocabularies": [{ "id": "hypercerts-lexicon", "version": "2.1.0" }],
  "terms": [{
    "id": "work",
    "outside_matches": [{ "vocabulary": "hypercerts-lexicon", "term": "org.hypercerts.claim.activity", "match": "close" }],
    "publication": "with-approval"
  }, {
    "id": "example-term",
    "members": [{ "id": "kept-value", "display": "Kept value" }],
    "retired_members": [{ "id": "old-value", "display": "Old value", "retired_in": "1.2.0", "replaced_by": null }]
  }],
  "retired_terms": [{
    "id": "example-old-term",
    "canonical": "Example old term",
    "definition": "The last definition it had.",
    "members": [{ "id": "its-value", "display": "Its value" }],
    "retired_in": "1.2.0",
    "replaced_by": "example-new-term"
  }]
}
```

`publication` answers one question: may a record of this type be published on its own? It has three
values, and a missing or unknown value means `never`.

| Value | Terms |
|---|---|
| `with-approval` | `work`, `work-approval`, `assessment`, `evidence`, `report`, `place`, `region` |
| `undecided`, treated as `never` until settled | `impact-claim`, `knowledge-claim`, `season`, `commitment-cycle`, `commitment-pool`, `commitment`, `need`, `practice`, `playbook`, `pattern`, `story`, `grant`, `funding-mechanism`, `contribution` |
| `never` | Every other term, the five personas included |

Being named inside a published record is a separate matter. An activity may name its action, cite its
attestation or credit a contributor although none of those is ever a record of its own. Each such
field must be part of the approved payload (V5) and on the publishing code's list of allowed fields.
Anything V7 lists also needs its own approval.

The mapping reuses `outside_matches`, which the gate already checks and which already means "a
pointer, never a claim of conformance".

### How it is versioned

The current `version` and `verified_at` keep their meaning, so today's readers keep working:
`version` is the file format, and `verified_at` is the last full check. The new `pack.version`
identifies the content.

| Change | Version part |
|---|---|
| Wording that keeps the meaning; a label other than a term's, a value's or a status's; examples, links, notes and evidence; what a loop step says a role does; maturity; safe claims; `verified_at`; a term's `surfaces`, `owner`, `lenses` or `family`; the order of any list except a value list or the loop's steps | Patch |
| Something new: a term, value, alias, relation kind, relation end, entity relationship, family, integration, status, loop step, match or optional field; a term's first `publication` value; a term or value retired; the `semantic_status` of a term, relation kind or family; a declared term becoming an entity (rule 5); an outside vocabulary's version | Minor |
| A meaning widened or narrowed; the hats a role groups; a match removed or given another strength; a relation end removed; a term's name, `audience` or `publication` changed; a status's label or the record it describes; the file format gaining a required field or losing any field; anything this table does not name | Major |

`pack.version` and `pack.released_at` move with every raise, so the comparison leaves them out. Adding
`publication` to a term that had none is minor, because a missing value already means `never` and the
publishing code keeps its own list. Changing a value that is already there is major.

**Meaning fields.** These say what a word means: a term's `definition` and `not_confused_with`, a
value's name (it has no definition of its own), a status's `meaning`, and the `definition` of an
integration, relation kind or family. The gate cannot judge an edit to one, so its author records the
answer in a `meaning_changes` list: the item, the version, and whether the meaning stayed the same,
widened, narrowed or became different. The list lives in the sidecar only and never enters the
manifest. An edited meaning field needs an entry that the pull request's base does not have, so an
older answer about the same item never counts. The gate fails an edit without one, and counts widened
or narrowed as major. Entries are never removed or rewritten.
"Different" is refused, because a different meaning needs a new id (rule 1). The maintainer approves the entry with the edit.

1. An id never moves to a different concept. A different concept gets a new id, and the old term is
   retired with a pointer to it, as Hypercerts advises (E12). Widening one concept keeps its id and is
   a major change. OP9 and OP10 are that case: a garden kept on devices is still that garden.
2. Every merged content change raises the version. The gate works out the smallest allowed raise from
   the fields that moved, and fails a smaller one.
3. **A pack's identity is its version and digest together.** Two pull requests can each raise 1.0.0 to
   1.0.1 and both pass, because `develop` does not re-test the second after the first merges. Two
   rules catch that. Both read only the states `develop` itself has had
   (`git log --first-parent`), so a pull request's own intermediate commits never count.
   - On `develop`, the gate fails when an earlier state held the same version with different bytes. It
     keeps failing until the version is raised. It also sizes each push against the state before it,
     because a pull request is not re-tested when another lands first.
   - On a pull request, the check runs only when the pull request changes the manifest, so a clash on
     `develop` never blocks unrelated work. The raise is measured from the first state of `develop`
     that held the base's version, not from the base itself. A follow-up to a clash is therefore
     measured against everything that landed later under the same number, so two widened definitions
     that both landed as 2.0.0 need 3.0.0. A stacked pull request is measured against the branch
     below it.
4. A retired term keeps its name, last definition, `members` and `retired_members` in `retired_terms`.
   A retired value keeps its id and name in `retired_members` on its term, because values have no
   definition of their own. `replaced_by` names the successor, or is `null` when there is none. A
   retired id is never used again.
5. A declared term that becomes an entity keeps its `id`, `audience`, `publication`, `members` and
   `retired_members` in the manifest. The move is minor only when those and the meaning are unchanged.
6. Git history keeps every earlier pack. No folder of old copies is added.

### How a local build pins one

1. The build includes the manifest as a raw file and records `id`, `version` and the SHA-256 digest
   of its exact bytes. The raw file matters: `query.ts` imports the manifest as JSON, and a bundler
   rewrites imported JSON, so a digest of the bundled form would prove nothing.
2. On first start the device checks the digest and stores the pack in `ontologyPacks`.
3. Each record revision keeps the term `id` and the pack's version and digest. It never stores `ref`,
   because that changes when a declared term becomes an entity (E3).
4. The device keeps every pack it has held that its records name, so those records can always be read
   as written. A pack it never held matters only across a major version or a repeated one, because
   nothing smaller may change a meaning.

The app, the Hub and Grove update on different schedules. One person may hold three pack versions
for weeks, so different versions are a normal state and not an error.

### How a newer pack reaches a device that is mostly offline

1. **With the app update.** The pack is one of the build's own files. A local build already loads
   and updates its own files when it has a connection, and D44 forbids any other background call, so
   a separate pack download would break that decision. This is the first version.
2. **Carried by another member's device.** A shared file could bring a newer pack to a device that
   never connects. A member is not the publisher, so the device would accept it only with a publisher
   signature checked against a key inside the build. That needs a key and someone to guard it. Build
   it only if a pilot shows devices stuck on old packs (OP5).

Until a newer pack arrives, the older device still works:

| What arrives | What the device does |
|---|---|
| A record from a pack the device holds | Reads it as written, with that pack |
| A record from a pack it does not hold, with the same major version | Reads it with its own pack and no warning, whether the record is older or newer. A retired term shows its last definition, labelled as retired. Its replacement is only a pointer and never supplies the meaning |
| A record from a pack it does not hold, with an older major version, or with the same version and another digest | Shows the term and says its meaning may differ from when the record was written. The note stays unless the device later receives that pack |
| A record using a term or value it does not know, whatever the versions | Keeps the record and its signature intact, shows what it can, names the unknown word and says an update will explain it. An unknown `audience` or `publication` value means do not share (V12) |
| A record using a retired value | Shows the value's name, labelled as retired |
| A record from a pack it does not hold, with a newer major version | Keeps and shows it the same way. It also says that familiar words may now cover more than this device knows, and it will not publish or restructure that record until it is updated |
| A pack with the same version and a different digest | From the app update: accepts it and keeps both, because the build comes from the publisher. Carried by a member: refuses it |
| A carried pack with no valid publisher signature | Refuses it. The on-device agent never reads it, because a definition is text the model would follow |

A pack change never rewrites a stored record. Records are signed, so a new reading is a new view or a
new revision. A newer pack can also never widen what a device may share: the code holds its own list
of what may be published, and the stricter of the two applies.

### How it relates to the other packs and to outside checkers

The local-first plan composes a profile from Green Goods, a pinned Commons draft and local words
(D6). In these terms, the **pack** is one publisher's vocabulary at one version, and the **profile**
is the set of packs a build pins plus the mapping between them. The Commons draft would be a second
row in `ontologyPacks` with draft status. This repository does not publish it.

A private checker outside the repository already reads the manifest. It needs no change to keep
working. It gains a version to name in its output, and it can refuse a graph checked against an older
pack.

## 3. What is public, and what never leaves

| # | Rule |
|---|---|
| V1 | The pack is public and holds vocabulary only. It never holds a record, a name, an address, a place or an example taken from a real garden |
| V2 | Nothing becomes public because it matured, synced, was reviewed or went onchain. Publication is its own decision, each time |
| V3 | **Never leaves the device:** usable private keys, the open vault, the recovery code, and any page text the agent read and did not bring in. **Never public, and never readable by a host:** raw notes, voice recordings and transcripts; unreviewed evidence; the member list and its devices; share and release approvals; agent proposals; page captures; and the link between a person and an outside account, unless that person publishes it. Encrypted sharing with named members and partners follows the [sharing contract](../green-goods-local/community-sharing.md#privacy-follows-the-audience), which this plan does not change |
| V4 | Private graph records never leave their private store: people, relationships, decisions, meetings, feedback, findings and matches |
| V5 | A record that began on a device needs the author's approval and a steward's release approval. Both cover the exact payload and destination, and both are checked again at every send |
| V6 | Everything on a public AT Protocol repository is treated as permanent. The person approving is told that before they approve, in those words |
| V7 | Names, images (including faces), exact locations and culturally sensitive knowledge are left out unless the person or garden concerned approved that field. Code cannot recognize the last one, so the author or steward marks it in the preview |
| V8 | Except for the exact payload approved for publication, plain text never goes to a host that can read it and is not a named recipient. This covers Spaces, whose hosts can read what they store (E6) |
| V9 | File names, content identifiers and counts are private too. A request that reveals one is a disclosure |
| V10 | A public copy says what it is: Green Goods reviewed work, with its source and review named. It never says verified impact, certified or independent |
| V11 | A record read from AT Protocol grants no role and no approval, and changes no local record |
| V12 | When a term, destination or pack value is unknown, the answer is do not publish |

## 4. Fit with earlier decisions

[Pull request 1604](https://github.com/greenpill-dev-guild/green-goods/pull/1604) merged on
21 November 2026, and its hub is now [green-goods-local](../green-goods-local/spec.md). The Certified
research merged on 30 November 2026 through
[pull request 640](https://github.com/greenpill-dev-guild/green-goods/pull/640), and its branch is
gone from the remote. Both are read here as they stand on `develop`.

**It fits** the local environment needing no server, chain or account (D31), hosts that cannot
decrypt (D20), author and steward approval (D17), the composed profile (D6), versions kept on every
record, and publication as a later lane (C6). It keeps the Certified record crosswalk, its separation
of account linking from publishing permission, and its first slice.

**Conflicts and gaps found:**

| # | Conflict | Handling |
|---|---|---|
| K1 | The Certified spec publishes only what a confirmed onchain approval proves. A local garden may have no chain (D31, D38), so its approved work could never qualify | OP11: a second, separately labelled source kind, after the first path is proved |
| K2 | The Certified topology publishes through the hosted Agent. Local builds make no calls to Green Goods' hosted services (D44) | OP12: the steward's own sign-in sends a local garden's release. D44, step C7 and gate E30 carry the same closed list of network uses, so all three are amended together |
| K3 | The Certified flow asks the steward to preview each report. The local hub also needs the author's approval for a public release (D17, C6) | OP13: the stricter rule covers records that began on a device. Gate D8 decides the hosted flow |
| K4 | The ontology's `audience` had only private, team and public. The local hub has four audiences: local, community, partner community and public. A record shared with one garden had no valid value, and "team" means the Green Goods team, which must never be a default reader | OP9, closed by step T5. The garden, the partners and the team are separate groups, and sharing with one does not cover the others. The private checker now treats both as shared: such a record may not name a private one, and a team or public record may not name one of them. The maintainer decided on 19 December 2026 that a `garden` or `partner` record may name only public records and records for its own garden or partner. It may not name a `team` record or one for another group. The private checker has refused those since 19 December 2026, and one that does not say which garden or partner it is for may point only at public records (AC-14). Consent is the exception, and only for a story's text: it may name a person or an organization it otherwise could not, when their consent passes the story plan's name rule, which also asks that it reach the story's audience (D19). The maintainer confirmed this for organizations on 20 December 2026. D19 in the story consent plan settles which audiences a person's consent reaches |
| K5 | The definitions of `garden` and `work` describe onchain things. Local gardens and work reports use the same words (D33), and how they map is still open (O16) | OP10 |
| K6 | The ontology workflow removed a declared term when its code arrived. Records pinned to the old `ref` would lose their meaning | OP3 and OP4, closed by step T3. The entity keeps the term's id, audience and values |
| K7 | The alignment note still proposes `memory:Question` and draft mappings for Source and Claim. `question`, `source`, `knowledge-claim` and `evidence` have since become canonical declared terms | The local hub's S2 compares definitions first, then uses the declared ids for `knowledge-claim` and `evidence` where they match. Two words only look the same. The ontology's `source` says where a fact comes from, while the local hub's Source is a knowledge item such as an article, so it stays mapped to the Commons draft. The ontology's `question` is a team's own, while a garden's questions stay `memory:Question` |
| K8 | The profile is called the Grove application profile. Grove is now only the extension (D32), while the app and the Hub need the same pack | Rename it when that note is next edited |
| K9 | The ontology's `bkc` vocabulary is the Bioregional Knowledge Commons ontology. The profile's Commons draft is a different document by another group | Never use a `bkc` match as a Commons mapping. Each gets its own entry and version |
| K10 | The local hub's dependency list called Spaces an August alpha. It went live on 1 December 2026 (E6) | Corrected by step T1. The conclusion holds: it still gives no confidentiality from hosts |
| K11 | The Certified spec's candidate was lexicon v1.5.1. The current release is v2.1.0 (E11) | Corrected by step T1, under OP7. No mapping changed. Gate D1 still needs a test against the deployed service |
| K12 | Publishing approved work creates what Hypercerts calls a hypercert. In Green Goods that word means an onchain certificate (E10) | OP16 |
| K13 | The local hub also recommends writing approved work as a claim in the shape Regen Network's engine uses (R20, R21), and leaves its form open (O21). That is a second outward form of the same record | O21 still has to settle whether a claim is a record type or a projection, and it stays with the local hub's owner. Either way, the AT Protocol copy and the claim each need their own approval, and neither is an `impact-claim` |

## 5. Decision log

**Accepted 19 December 2026:** the maintainer accepted the recommendation, option (a), on every row.
The other options stay as a record of what was weighed. Acceptance sets the direction. It authorizes
no ontology edit, account, key, publication or change to another hub's decisions. OP1, OP5, OP7, OP11
and OP12 shape the most work.

| # | Decision | Options | Recommendation and reason |
|---|---|---|---|
| OP1 | What a pack is | (a) The manifest, extended. (b) A new folder of files | (a). One file already carries what a device needs, and one generator and gate already protect it |
| OP2 | When the version moves | (a) On every merged content change. (b) At a separate release cut | (a). The version then follows the content, with the digest settling any clash, and nobody has to remember a cut. The cost is a version line in each ontology pull request |
| OP3 | How a record names a term | (a) `id` plus pack version and digest. (b) `ref` | (a). `ref` changes when code arrives |
| OP4 | What happens to a removed term | (a) Retire it in the pack and name its replacement. (b) Delete it, as today | (a). Offline devices and old records outlive the deletion |
| OP5 | How a newer pack arrives | (a) With the app update; add carried packs only on evidence. (b) Both from the start. (c) A separate download | (a). It adds no network call and no new key. (c) conflicts with D44 |
| OP6 | Who may sign a carried pack, if one is ever built | (a) A dedicated Green Goods publisher key, with its public half in the build. (b) Any steward | (a). A pack steers the on-device agent, so a member must not be able to change it |
| OP7 | Which record types to use | (a) Hypercerts and Certified lexicons, pinned at v2.1.0. (b) Mint `app.greengoods.*` now | (a). Other platforms already read them. A published lexicon is nearly frozen and needs DNS and an account to guard (E8, E9). Mint one only when an approved record has no fitting type and a second reader wants it |
| OP8 | Where the mapping lives | (a) `outside_matches`, plus one `publication` value on each term. (b) A new mapping section | (a). It reuses a checked shape and keeps the meaning beside the term |
| OP9 | Audience values | (a) Add `garden` and `partner` to `audience`. (b) A second term for local records. (c) Leave it | (a). One word keeps one list. Existing values and private records stay valid. Terms themselves stay `team` or `public` |
| OP10 | Local gardens and work in the ontology | (a) Keep one word, and widen each definition when its local code lands, so `layer` says where the record is. (b) Add separate local terms | (a). D33 says a community is its garden. Two words would split one thing. O16 still has to settle how identities match |
| OP11 | Publishing from a garden with no chain | (a) Allow it later, labelled as reviewed on devices with no onchain record. (b) Require an onchain approval first. (c) Never | (a), after the onchain path is proved. Requiring a chain would undo D31, and hiding the difference would mislead readers |
| OP12 | Who sends a local garden's release | (a) The steward's device, through the steward's own sign-in to the garden's account. (b) The hosted Agent. (c) An exported file that someone uploads | (a), with (c) as the fallback. It keeps records away from a Green Goods server. It needs an amendment to D44 and a proof that the sign-in works from a local build |
| OP13 | Whose approval a public copy needs | (a) Author and steward for anything that began on a device. (b) Steward alone | (a). This follows D17 and C6. D45's exception covers a report to a named funder, not a public upload |
| OP14 | Lowest evidence state that may be published | (a) `community-reviewed-evidence`. (b) `protocol-record`. (c) No floor | (a), with V5's approvals on top. (b) would shut out gardens with no chain |
| OP15 | Knowledge on AT Protocol | (a) Keep lessons and practices off it until a Commons schema is ratified; they may appear inside an approved report. (b) Publish them as attachments now | (a). A lesson published as a project attachment would read as impact evidence |
| OP16 | Words for the public copy | (a) "Public work record". (b) "Hypercert" | (a). Keep Hypercert for the onchain certificate, and say so wherever both appear |
| OP17 | Publishing our vocabulary as AT Protocol records | (a) Later, and only terms a published record must point at. (b) Publish the whole pack | (a). `vocab.tag` accepts only exact matches in `sameAs`, and most of ours are close or related. A public copy would also become a second home for definitions |
| OP18 | Spaces as a host for shared garden files | (a) Keep Solid as the preferred store (D12), and compare Spaces once when the hosted lane is scoped, for encrypted files only. (b) Adopt Spaces now. (c) Rule it out | (a). Spaces has wide hosting support, but every member would need an account, and hosts see who writes and when. Encryption would remain ours to add |

## 6. Verification and build order

The [evaluation plan](eval.md) holds the test strategy and acceptance checks. The
[implementation plan](plan.todo.md) holds the steps, each sized for one session, in dependency order.

## Human judgment points

- The maintainer approves every definition, audience value and term retirement, as the ontology
  workflow requires.
- OP11, OP12 and OP13 change who can publish and how. They belong with C6 and Certified gate D8.
- No step creates an AT Protocol account, a DNS record, a key or a publication. Each needs its own
  authorization.

## Risks

| Risk | Mitigation |
|---|---|
| A pack value is mistaken for permission to publish | Code keeps its own list, the stricter rule wins, and a test tries to widen it through a pack |
| The version becomes a chore and gets bumped without thought | The gate computes the smallest allowed raise and names what moved, and a changed meaning needs a recorded answer (AC-1) |
| Outside schemas move again before publication starts | Each match names the version it was read at; step T8 checks fixtures against that version |
| Readers take a public work record for verified impact | V10 and OP16, with the wording tested on people before a pilot |
