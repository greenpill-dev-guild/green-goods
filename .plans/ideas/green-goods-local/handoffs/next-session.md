# Continue: Green Goods, fully local, with Grove

**Continuing the showcase design work?** Open the [MAR-59 visual handoff](showcase-design.md) for paired website and Explore captures. Start with the solar workshop comparison. The choice of direction remains open.

**25 December 2026.** Start with decisions D64 to D211 in [the decision log](../spec.md#decision-log), then [scarce things offline](../spec.md#scarce-things-offline), then [the order of the plan](../plan.todo.md#mvp-order). This copy of the hub was assembled from the committed hub, the 16 December working draft, checkpoint J6 from the Codex draft and the 4 December device plan. The owner's rulings were then added, and on 25 December the documents below were rewritten as the specification for a local garden. In short: the Hub holds the garden's records and decides. The extension holds the link to phones, the models and a carried copy. Nothing unshared leaves the phone. A phone pairs once, and a scan per visit is the fallback. A garden may have several computers, and each scarce thing has a home on the one it was made on. Local operation is tested at the alpha addresses and lives at the main ones. A garden can bring its past public and onchain, and both of those are outlines.

Written as the specification for a local garden, in line with D64 to D84:

- [The spec](../spec.md), whole, with its new section on [scarce things offline](../spec.md#scarce-things-offline).
- [The flows](../architecture-flows.md): every sequence, with phone to computer and unlock and recovery redrawn and a new sequence for something scarce.
- [Community sharing](../community-sharing.md): terms, the member list, the ways in, recovery, pairing, carriers and publishing. Its dated notes are folded into the text.
- [Identity and roles](../identity-role-mapping.md) and [the brief](../brief.md).
- [The gates](../eval.md): the pilot cases, the member-list gate without a written code, local operation at the main addresses (E30) and a new gate for scarce things (E45). E27 and E28 wait for the release of the extension that reads pages.
- [The implementation plan](../plan.todo.md), written on 25 December in the shape the owner set (D85): seven slices, a lane alongside for local AI and one for the first credential, three rehearsals, going live and the pilot. The owner walked it on 25 December, and rulings D86 to D112 followed on 26 December, and D113 to D147 on 27 December. The last five (D143 to D147) are answers he gave on the design side, two of them on earlier days, except that cash needs no chain, which he answered here. D148 to D204 followed between 27 and 30 December, and D205 and D206 on 31 December. D207 to D211 were recorded on 1 January, from rulings of 25 and 30 December. Its step reference keeps the earlier checkpoints by id, corrected where a ruling changed them. Its 3 December section is kept for its procedures and says what is overtaken.
- [The gates](../eval.md) are sorted by the plan's slices.

Not rewritten, and why:

- Everything below the dated paragraphs in this file is history, kept as written.
- [Private processing](../community-sharing.md#private-processing) and the [later public snapshot import](../spec.md#later-public-snapshot-import) are kept as designs for later lanes and say so.
- The research and experiment files, the prototype files and the [interactive architecture demo](../artifacts/demos/grove-architecture.html) describe earlier scopes. The two spikes that used a recovery export carry a note.
- The older text called the pilot's computer by another word. That word was replaced on 26 December, outside the decision rows, quoted words, the reports, the demo page and the status history.

**Read the November lists below as history.** Three things in them have ended: certificates and open joining are left out of the first version (D139, D142), no Coop code is copied, so O5 is answered (D139), and no single issue tracks the build (D193).

Nothing here has run on a device. The rule for scarce things has run in a simulation only. Going public (D81) was read against Certified's and AT Protocol's documents and code on 25 December, with no flow run: it can work with three changes, which D81's standing lists. The seven choices that were open are answered in D94 and D124 to D127, and no flow has been run.

**The ordering rules failed their replay.** A replay of every order of arrival ran on 24 December. The rules as written let two people into one place, and paid twice, in some orders. They passed with ten changes, the main one being that a phone is told yes only once a second steward's device holds the record. The owner ruled the same day (D78): a yes needs a second copy on a steward's device, and a second controller named at the start may sign a move when the hub's steward is gone. The second half was replayed later that day and fails as worded: if the steward's phone holds the only second copy and is lost with the hub's computer, the second controller gives the same place to someone else. It passed once the second copy sits on the second controller's own device, with four more rules. D78's text is unchanged until the owner rules on that change and on three questions it raises: whether a yes may wait for that device, how long before a second controller may act, and what happens when one is replaced and a member's phone never comes back. The owner then chose the simple rule over that change (D79): each scarce thing has one home computer, a yes needs a copy on a steward's device, another steward may reopen a silent home's book after the garden's wait, and a double promise is shown as a clash for people to settle. The rule set that passed replay is kept as evidence and is not the plan. The simple rule was replayed on 25 December: it works without the strict parts and takes no yes back, at the price of double promises in gardens where a computer is lost, away or restored. One can stay unseen while a phone that holds one of the two yeses stays away. D79's reason carries the counts and the details settled from the replay.

**The address changed twice on 24 December.** D76 first made the local App and Hub a separate address kept forever. D82 then replaced that: the alpha addresses are for building and testing only, and real gardens start at the main addresses. Passages that speak of a separate permanent address, or of today's members moving in later, predate D82; they remain only in the implementation sequence and in the history below. What must be true at the main addresses was ruled on 25 December (D84): analytics stays on with every journal and garden screen blocked from screen recording and capture, the promise of no analytics and no hosted calls for local operation is dropped, and the pilot is real data at the main addresses. Passages that say a local build has no analytics or makes no hosted calls predate D84, and gate E30 now tests the blocks instead. Before a real journal lives there, each release needs a check that no journal or garden screen is recorded or captured.

**Tests, as the owner set them on 26 December (D97, D99).** All testing runs in a QA environment on a QA computer, with an Android emulator in place of a phone, and no test needs a real phone. Offline cases come first (D101). Clearing browser data on purpose stays approved, after the 14-day readings. The iPhone cases run in the computer's iPhone simulator. The nearly full phone case is not approved. A phone's hotspot, which AI model a phone can run and a phone's speed cannot be shown on a computer, so they stay unproven until a rehearsal. No router, 3 GB Android phone or Windows computer is covered. Passages below that name the Galaxy, a physical phone or the 7 December setup predate D97.

Approved on 24 December, and nothing else: a replay of the ordering rules as a disposable script, which has run, and throwaway pages and checklists for the storage, link, pairing and sound tests, which are built and have not run on any device. The C0b setup planned for 7 December did not happen.

**16 December 2026.** Start with [the two-device pilot](../spec.md#two-device-pilot) and decisions D58 to D63. Grove spans the journal PWA, extension and existing Hub. The extension owns computer keys, processing and storage. The Hub shows authorized research and review. Direct WebRTC joins encrypted files in the pilot. The November decisions below are history where superseded.

## Start here

Use the [pilot sequence](../plan.todo.md#two-device-pilot), [private processing and connection rules](../community-sharing.md#private-processing), [walkthrough](../architecture-flows.md#from-a-shared-phone-to-the-hub) and [acceptance cases](../eval.md#two-device-pilot). Physical-device evidence is still owed.

**Architecture discussion paused 16 December.** The [subject and observation model](../ontology-alignment.md#subjects-and-observations) links private source revisions, one event across accounts and the same subject across visits. The [two examples](../ontology-alignment.md#worked-examples) and [Commons compatibility limits](../ontology-alignment.md#knowledge-commons-compatibility) are recorded. No implementation, activation or external release follows from this decision.

Remain on the current checkout and branch unless explicitly authorized otherwise. Inspect current instructions and status before editing. Do not create a second hub, install dependencies, change runtime code or publish externally from a planning request.

## November decisions for reference

- The project makes Green Goods work in a fully local environment, with just a phone, a browser and an extension. All current Green Goods functionality works there in essence (D31).
- Grove is the extension, and only the extension: knowledge capture and agentic flows that give insights and structure data, on the device and across a mesh of devices (D32).
- Locally a community is its Garden, with Green Goods' own roles, Actions, work reports, approvals, assessments and promises (D33). This supersedes D23.
- Work and promises can be reported free-form or through the existing screens (D34).
- An agent structures a free-form report or promise at any review on a computer (D35), into the existing report contract and promise fields (D36).
- The gardener app and the Green Goods Hub gain local operation together, so every current function is available locally from the first version (D37).
- A new garden starts fully locally; an existing garden is brought local with one connected read of its public roles, Actions and current assessment (D38).
- The plan follows the Green Goods chain: Actions and assessment, work, approval, the report; then promises, joining and roles, and money and certificates (D39).
- Money and certificates are recorded now and settled when connected (D40).
- On a computer, Grove works beside the app's screens through a bridge limited to the Green Goods pages, and keeps its own page for the graph (D41).
- Carried files come first; direct sync between open devices is the next lane, ahead of the hosted mailbox (D42).
- The garden's current assessment is the agent's focus, with extra topics a steward may add (D43).
- Local operation lives in separate local builds of the app and the Hub, with no analytics and no hosted calls (D44).
- A steward can include an approved work report, in a revision its author shared or approved, in a report to a funder or partner on the steward's approval alone (D45).
- D46 recorded `alpha.greengoods.app` for the App and `alpha.admin.greengoods.app` for the Hub on 14 November, since replaced by `alpha.hub.greengoods.app`. For the C0b experiment, follow the [current origin confirmation](#november-sequencing-for-reference).
- When an existing garden is brought local, the first import records the local garden's identifier onchain, so a second steward finds it and joins instead of making a copy (D47).
- Running a pool's seasons, support allocations and editing an Action are in the first version, as part of every current function working locally (D37).
- Each function block starts with an inventory of every action its screens and contracts offer today, and its gate covers that list (D48).
- A free-form report can be a voice note with photos and documents. On a computer the local agent transcribes it and structures it to the Green Goods schema, as one record or several, and only a structured record can be approved (D49).
- From a voice note the agent also proposes knowledge, such as a lesson or the questions people asked, and the reviewer can discard it (D50).
- An owner of the garden can replace an imported garden's onchain record, so a first importer who pairs nobody cannot lock the garden out (D51).
- Leaving a current function out of the first version takes the owner's recorded decision (D48).
- When an owner replaces an imported garden's onchain record, the garden is carried over: the owner's device takes over as signer, and its members, roles and records stay as they are (D52).
- A device the steward adds for a member who has lost every device and their recovery code approves sharing only for records made after it was added (D53).
- A time-based rule uses when the work happened, as the report says. Work done inside an Action's window counts even when it is reported, approved or brought onchain after the window (D54).
- The record of a local garden's identifier lives in one new attestation schema with no resolver, registered once on each chain, and each device checks the writer's Hat itself (D55).
- Direct sync runs in the browser alone over WebRTC: on one Wi-Fi, two devices swap setup codes by QR code, with no server or relay (D56). Members' devices carry files they cannot open and offer them to every member they meet (D57). The [G0 rig](../plan.todo.md#g0-direct-sync-validation) reported 11 of 11 cases passing on one machine; two computers, a phone and iPhone Safari are still to prove (O23).
- The phone and the extension ship together (D2). The phone runs Green Goods itself.
- The author approves every share of their own capture, and again if a corrected version leaves the community. A steward approves partner summaries and public releases (D17).
- One steward signs member and device changes, with a recovery code at setup and a second controller before real data (D18).
- The existing passkey unlocks the vault where its provider supports it; a passphrase does otherwise. C0a is a gate (D19).
- "The operator cannot decrypt" covers storage and relay hosts. Green Goods is trusted as publisher of the client code (D20).
- Encrypted files carry records in the MVP; a hosted mailbox with Solid preferred is a later lane (D21).
- The MVP graph shows the records held on the device; the Hub snapshot and KOI exchange are next lanes (D22).
- A device stops sharing when its member list is older than the garden's limit, thirty days by default (D24, D77).
- The graph, Gemma suggestions and Pi investigations stay in the MVP (D14, D25).
- The agent captures relevant knowledge and resources as a person uses their browser, and brings them in for that person to review and then share (D26).
- It may read every page visited, except private windows and a block list of sensitive sites (D27).
- A person reviews everything it brings in and can discard it. The agent brings in only what it judges relevant, never something it would recommend discarding (D28).
- Its assessment first covers why an item was brought in, its source, author and date, and whether it is safe to share (D29).
- The steward writes the garden's focus locally (D30).

## November sequencing for reference

The research brief was finished. Separate tracker issues follow the device experiments, the Evidence Envelope version pins with their recommendations and open owner decisions, the isolated alpha App and Hub work needed for C0b, and the encoder rig changes that the encoder measurement needs for its rerun and report.

**C0b devices and origins.** Use the Samsung Galaxy for the installed App and ordinary Android Chrome tab at `https://alpha.greengoods.app`. Use the M4 MacBook Air for the desktop Hub at the confirmed `https://alpha.hub.greengoods.app` origin and for the fixed-ID extension. At setup, check whether the phone entry points share storage, record the persistence request outcome and verify the synthetic key and three capture digests after an offline restart. Setup is scheduled for 7 December 2026 and the offline reading for 21 December 2026. Log each primary store’s last close. If 14 full days (336 hours) have not elapsed for a store at the scheduled reading, leave it closed and read it later. Keep the primary stores closed on day 8. [C0b procedure](../plan.todo.md#1-c0b--e26--fourteen-days-of-device-storage)

**C0b approval, 4 December 2026.** The owner approved the synthetic fixture, packaging, test installs and Dec 7 setup on the Galaxy and M4, followed by the offline reading on Dec 21 or later after each store has been closed for 336 hours. The [fixture source](../../../../packages/shared/fixtures/grove-c0b) has been packaged. Before starting the idle interval, confirm the offline test App shell can open the in-scope fixture from its Home Screen icon and the Hub can open its own fixture URL. Availability at the confirmed alpha origins, test installs, last-close times and readings are **not recorded**. Site-data clearing and extension uninstall/reinstall are on hold. The iPhone/Safari controls, including the independent day-8 reading and sibling-site visit, remain pending. Keep E26 open. [C0b procedure](../plan.todo.md#1-c0b--e26--fourteen-days-of-device-storage)

1. One owner decision unblocks the build: whether any Coop code may be copied (O5). The addresses are named (D46). Whether real gardens first install from them is confirmed before a pilot with real data (O2).
2. Three questions from the reframing stay open. Design settles how local records map onto the onchain ones when published (O16) and which side holds a garden's keys on a computer (O17, in C9). E29 answers whether local models can transcribe a voice note and structure a report well enough (O18). Review raised a fourth, on joining an open garden when its signer's device cannot be reached (O19), which the owner answered on 27 December by removing open joining (D139). The owner raised a fifth on 14 November: once work is done offline and brought onchain later, the attestation's time is no longer when it was done or approved. D54 settles which time the rules use. What makes a device's time believable, and the contract change publication needs, stay open (O20).
3. **C0b**, then **C0a**. Both are experiments on a physical phone and computer and need no protocol code. C0b decides which phones may hold keys. C0a decides who gets passkey unlock and who gets the passphrase.
4. **P0 is on hold. Its slot is reserved for Wednesday, 9 December 2026, 1–3 pm Pacific on the M4 MacBook Air.** Use a separate Brave instance with its own disposable user data directory. Verify the P0 profile path, target only that instance for termination and relaunch, and leave the C0b Hub and fixed-ID extension closed. Defer P0 if isolation is uncertain. Keep P0 fixture preparation, packaging and the browser run on hold until the owner separately approves them. The persistent tab-close result is **not recorded**. [P0 procedure](../plan.todo.md#2-p0--e12--a-task-survives-closing-its-tab)
5. Then C7, C1, C0, recovery, C11 with C8, and the function blocks F1 to F7 with C2, in the [MVP order](../plan.todo.md#mvp-order).
6. The agent's checkpoints, S13 to S16, and the bridge, C9, belong to Grove's lane. S14 asks for access to all sites, a manifest change that needs its own review (O12).

The recommendations R1 to R19 in the decision log are advice from the review. R20 and R21, added on 20 November at the owner's request, propose a claim flow for reviewers outside the garden. R22, added on 28 November, pins each device's WebRTC certificate in the member list. None is decided. R2 (no identifier scheme in the MVP) and R3 (the member list's shape) change what C0 builds and should be confirmed or rejected before C0 starts. O8, what limits code updates to the Green Goods app, must be answered before any sensitive record is admitted.

## Validation and phase record, 14 November

Checked on the working copy, develop `3ee6594ef` plus this hub:

- `node scripts/harness/plan-hub.mjs validate`: 31 hubs validated.
- A local link and anchor checker over the hub's 26 Markdown files: every local link resolves. `check-guidance-links.mjs` and `check-immutable-plan-reports.mjs` pass. Before the edits, one link pointed into an uninitialized submodule; it now points upstream at the pinned commit.
- All 26 Mermaid diagrams parse with Mermaid 11.4.1, and the new or changed ones were rendered and looked at. Two diagrams in `prototype-architecture.md` failed to parse before; a semicolon in each was the cause and both are fixed.
- The architecture page was rendered in a browser pane from a local static server (isolated profile, not authenticated): desktop in light and dark, and 360 px wide. Stepping by button, by menu and by keyboard works; the nine steps, including the agent's, highlight the right parts; the later-work toggle shows and hides seven items; there are no console messages, no request beyond the page itself and no stored state. Computed contrast is at least 5.4:1 for text and 3.6:1 for control borders in both themes.
- Draft PR #1601's checks were green at `175d3051f` when read; they do not cover these edits.
- After the reframing later on 14 November: all 27 Mermaid diagrams parse, and the seven changed or new ones were rendered and looked at. The architecture page was rendered again in the same pane: its ten steps highlight the right parts, at desktop width in dark and 360 px wide in light, with no console messages.

Not checked: a screen reader, forced-colors mode, a real phone, GitHub's own Mermaid rendering, Linear, and any gate in [eval.md](../eval.md). No experiment was run. The outside facts in [dependencies](../dependencies.md#versions-maturity-and-licenses) were read by a reviewer on 13 November except where a row says it was verified on 14 November.

Task record: Grove architecture review (PR #1601) | Type: review and guidance | Outcome: complete (documentation aligned; no gate run)
Agent/model: Claude Code / claude-fable-5-2, with reviewer subagents claude-opus-5-5 and claude-fable-5-2 | Coverage: this session

| Phase | Start → end (UTC) | Result / evidence or blocker |
|---|---|---|
| Investigate | 2026-11-14 02:17 → 03:48 | Hub and code read; two independent reviews; code and source re-checks |
| Wait | 03:48 → about 04:58 | Ten owner decisions, in two rounds of five |
| Implement plan and visual | about 04:58 → 05:21 | Documents aligned; architecture page rebuilt as one self-contained file |
| Verify | 05:13 → 05:23 | Hub validator, links, diagrams and rendered page, as listed above |
| Wait | 05:27 → 06:15 | Commit signing locked until the owner unlocked it; five agent decisions settled meanwhile |
| Implement plan and visual | 06:17 → 06:22 | Agent decisions written into the hub and the architecture page |
| Verify | 06:20 → 06:22 | Validators, links, diagrams and rendered page; the push gate runs after the commit |

Human corrections: 1 observed, on scope: the first alignment left passive capture out of the MVP and defined no assessment step, and the owner restored both. Three recommended defaults were also declined in favor of the fuller plan. Attention: unknown.

## Earlier records, 13 November

These records are kept as written, with one dead link removed. Where they differ from the sections above, the sections above govern.

### What exists and what remains unbuilt

The immutable [24 October G0 report](../reports/2026-10-24-g0-feasibility.md) records synthetic desktop graph/model feasibility, in-memory Pi recovery and a WebMCP fixture. It does not establish phone performance, actual Hub integration, persistent Pi tab-close recovery, local vault protection or private community sharing. Product lanes and all 18 S/P/K checkpoints remain unchanged; C0–C6 and E15–E21 are newly planned and unrun.

The five existing Linear A0–A4 milestones and parent-only RESR-103 metadata remain historical coordination state. No Linear query/write or sync confirmation was performed for this revision. Reconcile externally only under an accepted coordination/execution scope; do not advance lastSyncedAt from local edits.

### Follow-up accepted in this session

C1a/E22 specify the [two-device storage spike](../storage-comparison-spike.md), now validating preferred optional Solid first and retaining EDV as research. Independent local keys, recovery, scoped permissions and host privacy remain hard gates. Record actual library reuse, Grove-owned code, services, licences and bundle cost. No experiment or installation ran.

The [identity/role mapping](../identity-role-mapping.md) distinguishes community versus member accounts, scoped roles, private associations and explicit key grants; E23 adds deny-by-default bridge cases. Existing six protocol roles remain authoritative; student/learner is proposed local context only.

The [local-first shortlist](../local-first-options.md) keeps Dexie/encrypted records as the baseline and now names Yjs as preferred for optional co-editing. Automerge + Keyhive remains an experimental research alternative, with its own recovery/security limits. Loro and Classic/current Jazz observations remain research only. No candidate was installed or proven ready.

The [Pi refresh](../durable-execution.md#research-refresh-13-november-2026) inspected a 1.5.2 upstream source manifest, not a release/install pin. Capture saving and human review do not depend on Pi. Pi resumes enrichment/review preparation using references and idempotent domain receipts. Deferred progress is not an acknowledgment of a durable save.

Interactive companion: synthetic identity/role map shown in this chat. DOM-simulated interaction and 320/520/736 geometry checks pass; browser rendering remains unverified. The preview helper could not bind a sandboxed loopback server; browser security then rejected file-protocol navigation. No workaround or additional browser surface was used. The local modern-web-guidance command also hit a network allowlist block; semantic/native controls and repository guidance were used without a package refresh.

### Latest accepted comparison scope

[The comparison contract](../collaboration-passkey-spike.md) owns two independent passes. **C0a/E24** tests the actual existing credential/RP/account recipe, PRF availability, blocked-network lock/reopen, unsupported/canceled unlock, device and credential loss, protected export and revoked-device readmission. A synced passkey is not a device identity; local recovery does not prove Ethereum account recovery. Keep an independently proven local unlock/recovery path when existing-passkey reuse fails.

**C5/E20** proves preferred optional Yjs co-editing only when needed; **E25** retains the same two-device synthetic comparison with Automerge + Keyhive as independent research. Test recipient-side writers/admins, offline edits/restarts, revocation, history/presence, recovery and host migration. A successful merge cannot satisfy confidentiality or authorization. Alternative research does not block a passing Yjs slice.

Keyhive's inspected core warns against production use and records unresolved revocation gaps; the integration guide describes no recovery and full history for new readers. Exact packaged-version applicability is unverified. Keep it experimental and synthetic-data-only even if the happy path succeeds. No package was installed or experiment run. Prior observations below remain historical evidence, not completion of the new gates.

### Next bounded work

Scope **C0 identity/pairing/recovery** and **C1 envelope/key custody** before private use. C0a proves existing-passkey/offline unlock/recovery. For hosted storage, validate preferred Solid in C1a/C3; EDV remains research. For optional co-editing, validate Yjs in C5/E20; retain experimental Automerge + Keyhive comparison under E25. Start with synthetic fixtures and keep local/direct capture → review → share complete without either optional feature.

The first complete experience needs no wallet, provider login or model to capture and review. Pair a phone companion and desktop extension, share one selected encrypted capture with an authorized reviewer, and produce a separately approved partner summary. Prove unauthorized-device and operator views. C3 adds Solid/EDV storage only if justified and selected; C4 proves actual networking/device support. C5 compares Yjs/Automerge + Keyhive as research; production co-editing and MLS remain conditional. External associations and public release are optional C6 work, with no public upload or chain transaction authorized here.

### Evidence that affects implementation

- Coop source pin is `901f57871ec578b0a31bb38c1eacdd0a85eed83a`. Local encrypted payloads/redacted records are useful patterns, but the wrapping secret is in the same DB. Its server-side Y.Doc sees ordinary synced content. HMAC receiver frames authenticate without encrypting. Do not import these as proof of Grove E2EE.
- Solid runs as a client in the extension; a conventional Pod runs separately. Local DIDs need explicit service-principal associations. Pod ACLs never confer decryption grants.
- WebRTC needs authenticated signaling and may need STUN/TURN. Prove LAN-only operation separately. Web Bluetooth is for supported GATT peripherals, not a general phone/browser mesh. Encrypted files remain the offline fallback.
- No Yjs document is shared more broadly by filtering its current visible state: historical text may remain. Create fresh audience-scoped projections/documents. Keep governance and signed writer authority outside CRDT state.
- Existing Green Goods uploads data before its onchain Work submission. Public-release review belongs before the first upload. Verify contract accounts through ERC-1271 and actual garden roles; Certified's inspected EVM-link schema is EOA-only.
- Exact source licensing, trusted phone app/update delivery, crypto-library maturity and browser support remain prerequisites. The source note distinguishes established behavior from inferred design and unresolved proof.

### Validation and phase record

Validation passed: `node scripts/harness/plan-hub.mjs validate` validated 32 hubs; the QA selector selected formatting only for the 16 Grove paths; its local Biome formatting command passed after formatting status.json. Focused checks resolved 142 local links/anchors, preserved lane/Linear values and found unique unchecked C0–C6 and E15–E21 entries. Installed Mermaid 11.17.2 parsed all eight diagrams in architecture-flows.md/spec.md. `git diff --check -- .plans/ideas/grove` passed. Initial formatter and sequence-syntax failures were corrected before these final passes. No dependencies were installed. No application UI changed; rendered Grove runtime proof for this revision: **none**. The Mermaid diagrams describe a proposal, not a working network.

Task record: Grove community sharing | Type: guidance/investigation | Outcome: complete (plan revision)
Agent/model: Codex / unknown | Coverage: this plan revision

| Phase | Start → end (UTC) | Result / evidence |
|---|---|---|
| Investigate | 2026-11-13 09:08:37 → 09:15:00 | Existing hub, current Green Goods boundary, pinned Coop source and primary standards research. |
| Implement plan | 2026-11-13 09:15:00 → 09:30:00 | Current contract, diagrams, research, checkpoints and historical scope boundaries; no runtime edits. |
| Verify | unknown → 2026-11-13 09:30:00 | Hub, links, scope/state, format, diff and Mermaid syntax checks above passed; runtime gates remain unrun. |

#### Follow-up verification record

Task: Grove storage spike, identity/roles and local-first/Pi research | Type: planning/research | Outcome: plan and interactive explanation complete; runtime experiments unrun.
Agent/model: Codex / unknown. Coverage: this follow-up. Working-copy evidence, base HEAD `a0d503abc`, with prior Grove edits and unrelated checkout changes present; no commit-attributed implementation receipt.

| Phase | Observed interval (UTC) | Evidence / limit |
|---|---|---|
| Investigate | 2026-11-13 09:56:24 → 10:00:00 | Current role implementation, primary sync-library sources and Pi upstream source; detailed edits followed as research narrowed. |
| Implement plan/visual | 2026-11-13 10:00:00 → 10:15:23 | C1a/E22/E23, identity-role mapping, package shortlist, Pi phase contract and synthetic interactive map. No runtime/dependency changes. |
| Verify | start unknown → 2026-11-13 10:15:23 | `node scripts/harness/plan-hub.mjs validate`: 32 hubs; focused local-link/anchor script: 181; installed Mermaid 11.17.2: 10 diagrams; QA selector for 19 Grove paths selected formatting only (`automatic-hygiene`); local Biome format passed; diff check passed. Interactive DOM simulations cover role combinations, independent key grants, account/protocol-proof gating, public association state, state saving and 320/520/736 widths with 14/20 font sizes. Browser rendering blocked as described above; no authenticated or product runtime proof. |

All C/E experiment checkpoints remain unchecked/unrun. No Linear write or sync confirmation, branch switch, dependency install, deployment or public identity binding was performed.

#### Passkey and collaboration planning verification

Task record: Grove two-device collaboration and passkey comparison | Type: planning | Outcome: complete (plan only)
Agent/model: Codex / gpt-6.1-sol | Coverage: this follow-up, existing dirty checkout at base HEAD `a0d503abc`; no commit-attributed runtime receipt.

| Phase | Observed interval (UTC) | Evidence / limit |
|---|---|---|
| Investigate | 2026-11-13 21:54:04 → 21:55:24 | Existing hub/role contracts, current WebAuthn/Kernel construction and prior source-backed Keyhive/Yjs research. |
| Implement plan | 2026-11-13 21:55:24 → 22:00:09 | Added comparison contract, C0a/E24, revised C5/E25, optional storage boundaries and consistent plan links. No runtime/account/dependency changes. |
| Verify | 2026-11-13 22:00:09 → 22:01:41 | `node scripts/harness/plan-hub.mjs validate`: 32 hubs. Focused checker: 233 local links/anchors across 26 Markdown files, balanced fences, unique pending C0a/C5/E24/E25 and unchanged lane/Linear metadata. Installed Mermaid 11.17.2 parsed 10 diagrams in the four touched diagram files; syntax proof only. QA selector for the 13 explicit Grove paths selected formatting only (`automatic-hygiene`); local Biome formatting passed after formatting status.json (Markdown is not supported by that formatter). Initial selector argument syntax was corrected to comma-separated paths. Final diff/link consistency checks follow this record; no browser or product experiment proof. |

Human corrections: 0 observed in this segment; attention: unknown. All experiment gates remain unrun. No dependency installation, public identity binding, account migration, chain transaction, external tracker write or branch change occurred. Grove runtime rendered proof: **none**, as this revision changes plan documents only. Keyhive remains experimental and synthetic-data-only; Solid/EDVs remain optional.

#### Preferred adapters: plan and visual verification

Task record: Grove preferred Solid/Yjs adapters | Type: planning/visual | Outcome: complete (design update)
Agent/model: Codex / gpt-6.1-sol | Coverage: this follow-up; dirty working copy at base HEAD `a0d503abc`, no commit-attributed implementation receipt.

| Phase | Observed interval (UTC) | Evidence / limit |
|---|---|---|
| Investigate | 2026-11-14 00:38:04 → end unknown | Current hub, prior accepted research and scoped worktree state; preference is the user's decision. |
| Implement plan/visual | start/end unknown | Solid preferred optional storage, Yjs preferred optional co-editing, local identity/keys and research alternatives reflected across 12 plan paths and the architecture view. Old view state clears example approvals when migrating to version 2. No dependency/runtime changes. |
| Verify | start unknown → 2026-11-14 00:50:56 | `node scripts/harness/plan-hub.mjs validate`: 33 hubs. QA selector for 12 explicit Grove paths selected only `format` via `automatic-hygiene`; selected Biome command passed (one supported JSON file; Markdown unsupported). Focused checker: 229 local links/anchors, balanced fences, pending gate IDs, unchanged lanes/Linear. Installed Mermaid 11.17.2 parsed nine diagrams in architecture-flows/spec/comparison. Eight DOM viewport/font simulations plus legacy/current state cases passed. Clean-room Brave rendered desktop light and 360px dark views; native controls verified preferred Solid default, preferred Yjs selection, EDV research label and approval reset. Browser reconnects required fresh isolated pages; this is explanatory-view proof, not authenticated Grove runtime or actual phone proof. |

Human corrections: 0 observed in this segment; attention: unknown. Solid/Yjs preferences do not complete any privacy, recovery, phone or production gate. EDV and Automerge + Keyhive remain research alternatives, Keyhive experimental/synthetic only. No installation, account migration, branch change, chain/public upload or Linear sync occurred. Final diff/state/format checks follow this record.

#### Publication preparation

The user authorized commit and push of the Grove updates on 13 November 2026. The [standalone architecture page](../artifacts/demos/grove-architecture.html) and an editable fragment (removed on 14 November, when the page was rebuilt as one file) are now included in the hub, with the demo index updated. They contain synthetic display state only, no live keys or private account bindings. The exported copy uses only widget-state APIs from its host integration.

Publication scope is the Grove hub only; unrelated application and infrastructure edits in the shared checkout are excluded. Current branch: `fix/work-approval-feedback`. No open PR exists for that branch. The live GitHub connector reports develop at `3ee6594ef3e5a7259881119e5c6a9fa3f4e2833b`, matching the existing local remote-tracking ref. Git network fetches over SSH and HTTPS were blocked by the execution environment; the connected GitHub integration is the publication fallback. Commit, exact-tree push-gate evidence and remote verification will be reported in chat after execution. This preparation record does not claim a successful push or CI readiness.
