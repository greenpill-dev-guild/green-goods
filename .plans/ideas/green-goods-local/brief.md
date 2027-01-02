# Green Goods, fully local, with Grove

**Slug:** `green-goods-local` · **Stage:** ideas · **Updated:** 2026-12-30

**Coordinate locally. Govern together. Share by context. Publish by choice.**

**Linear:** [Grove — Garden Knowledge](https://linear.app/green-goods/project/grove-garden-knowledge-8582c2970974), a focused project within [Community Evidence Mesh](https://linear.app/green-goods/initiative/community-evidence-mesh-f7bdee530343). The two research issues that tracked this plan are finished and closed: [RESR-103](https://linear.app/green-goods/issue/RESR-103/grove-by-green-goods-roadmap) delivered the research brief, and [RESR-131](https://linear.app/green-goods/issue/RESR-131/green-goods-works-fully-locally-with-grove) the plan. No single issue tracks the build: Product issues are created from this plan as each slice is worked (D193). This hub owns the implementation checkpoints. The project's five undated milestones still mirror the earlier A0–A4 sequence and have not been reconciled with the order below.

**Grove is the local knowledge and intelligence layer of Green Goods.** The [first pilot](spec.md#two-device-pilot) must work with one phone and one computer. After setup, turn off internet access. The journal runs as an installed web app on the phone. Green Goods Hub on the computer holds the garden's records and keys, and stewards use it to investigate questions, hold gatherings, review reports and decide. The browser extension runs local AI, holds the link to phones and keeps a carried copy, so phones keep syncing while the Hub is closed or locked (D66, D80, D188).

People can save a private note before joining a garden. A capable phone can also process it (D83). Nothing unshared leaves the phone: a phone that cannot run AI has a shared recording written down on the computer, and its author checks the reading (D72). The gardener decides what others can see, and sharing sends the whole entry as its own signed record. People who share a phone each open their own journal with a four-number code, which for now is a gate and does not protect a taken phone (D71). Nobody keeps a recovery code: a second device is the way back (D71, D80).

The two browsers connect directly over a reachable local network using WebRTC. A phone is paired once, and they exchange setup codes without a signaling server. A signed, encrypted file also works when a direct connection fails. No extra computer, native helper, hosted service, account, wallet or chain is required for the pilot. Optional infrastructure can improve availability later.

The [full local release](spec.md#mvp-contract) extends the pilot to the existing Green Goods functions, except the five the owner left out, certificates and open joining among them ([task 7.1](plan.todo.md#slice-7-todays-other-functions)). Local operation ships inside today's Green Goods App and Hub at their main addresses, so there is no second app to move to. It is built and tested at the alpha addresses, which hold no journal anyone needs to keep (D82). Publishing and financial settlement remain separate decisions, and going public is an outline for now (D81).

A garden may have several computers. Each scarce thing, such as a place at a workshop or a Voucher book, has a home on the computer it was made on, and [one simple rule](spec.md#scarce-things-offline) covers a yes, a lost home and a double promise (D79).

## Read this plan

**The current contract**

- [Two-device pilot](spec.md#two-device-pilot), [full release](spec.md#mvp-contract) and [decision log](spec.md#decision-log). D64 to D84 are the rulings of 24 and 25 December and govern where an earlier row differs.
- [Scarce things offline](spec.md#scarce-things-offline): three kinds of act, the six-part rule, what a clash is and what the rule does not promise.
- [Green Goods functions, working locally](spec.md#green-goods-functions-working-locally): each function's local form, what waits for a connection, and its block in the plan.
- [Community identity and encrypted sharing](community-sharing.md): terms, audiences, who approves, the member list, encryption, unlock, recovery and carriers.
- [Capture → review → share flows](architecture-flows.md): the four audiences and the sequences for capture, review, sharing, correction, removal, recovery, something scarce and later publication.
- [Identities and roles](identity-role-mapping.md): who controls which account and key, what the passkey does, and how the six Green Goods roles relate.
- [Implementation plan](plan.todo.md): seven slices in order, each with its scene, tasks, proof and stop rule (D85), then the earlier checkpoints by id.
- [Acceptance gates](eval.md): which gates the MVP needs and what passes each.
- [Interactive architecture](artifacts/demos/grove-architecture.html) illustrates the earlier release design. Use the pilot contract for the current scope.

**Experiments designed and not run**

- [Passkey unlock and recovery on two devices](collaboration-passkey-spike.md): an MVP gate. Its second half, a co-editing comparison, is backlog research.
- [Hosted mailbox and Solid](storage-comparison-spike.md): a later lane, after direct sync between open devices.
- [Migration acceptance](migration-acceptance.md): what moves from V2 and what stays, with a synthetic fixture and cases for E44 and E31.

**Grove processing and research**

- [Pi Durable execution contract](durable-execution.md): where Pi runs investigations, and what it never gates.
- [Dependencies by category](dependencies.md): roles, candidates, versions and licenses.
- [Subject histories](ontology-alignment.md#subjects-and-observations), [workshop and farming examples](ontology-alignment.md#worked-examples) and [Knowledge Commons compatibility](ontology-alignment.md#knowledge-commons-compatibility).
- [Visualizer references](visual-design.md) and the [design brief](prototype-design.md).

**Research and alignment**

- [Sharing research](sharing-research.md): standards, Coop patterns and browser limits, with sources.
- [Local-first package research](local-first-options.md): Yjs, Automerge + Keyhive, Loro, RxDB and Jazz.
- [Mesh alignment and evidence boundary](mesh-alignment.md): the relationship to Community Evidence Mesh.

**Earlier baselines, kept as history**

- [Prototype: four parts, one loop](prototype.md) and its [architecture](prototype-architecture.md): the October plan. Its investigation slice is the workspace lane; its Hub connection, KOI exchange and agent tools are next lanes.
- [Vida Verde and TAS spike](first-spike.md) and the [KOI contract](koi-integration.md).
- [G0 feasibility report](reports/2026-10-24-g0-feasibility.md), [encoder results](reports/2026-11-20-encoder-browser.md) and [direct sync results](plan.todo.md#g0-direct-sync-validation). These are desktop experiments with synthetic data.
- [Interactive design demos](artifacts/demos/README.md) and the [Claude Code design prompt](handoffs/claude-design-exploration.md).

**State**

- [Continue in another session](handoffs/next-session.md): current state and the next bounded step.
- [Execution state](status.json): idea stage; a disposable G0 experiment exists and nothing else is built.

## First success

At Tech and Sun, a gardener saves a voice note offline on a shared phone. One part describes a solar workshop. Another describes how comparing a battery to a phone power bank helped explain the lesson. Once the gardener shares the note with the garden, the extension proposes a work record and a teaching practice, each linked to the gardener's words. The gardener can correct either one, and a reviewer can discard one (D50). The whole note stays on the phone until the gardener shares it, and sharing gives all of it to the garden (D64, D91).

A learner offers one question about time to practice. A steward opens it in the Hub without seeing the journal. The gathering agrees to try afternoon reservations. A caretaker accepts a scheduling task. The learner gets the decision back and can say whether they got a turn. A named partner receives one approved report. The report distinguishes the trial from evidence that access improved.

## Boundaries

Use synthetic notes at the alpha addresses. The Tech and Sun pilot is real data, and it starts only once every current function works locally and is live at the main addresses (D84, D85), the [privacy and recovery gates](eval.md#community-sharing-gates) pass and the garden has a second controller. The owner has answered what else limits code updates: nothing more (O8, D117). Usage measurement stays on at the main addresses, and every journal and garden screen is blocked from screen recording and capture, so nothing may say that a local garden sends nothing anywhere (D84). The rule for scarce things has run in a simulation only. Check [pilot evidence](eval.md#two-device-pilot) separately from the full release. No field or device result is implied by this design.
