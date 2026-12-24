# Linear workspace cleanup checklist

**Feature Slug** `linear-workspace-cleanup` · **Stage** backlog · **Created** 2026-12-18 · **Last Updated** 2026-12-23

The days below are a suggested ten-day review cadence. Work in batches as evidence permits. Do not reschedule the release or change issue dates to fit it. This hub tracks manual work outside the automated implementation queue.

## Stage one · Completed December 18, 2026

### Day 1 · Inventory

- [x] Read the live teams, issue states, labels and shared views. Page through all open issues, non-archived projects, initiatives and customers, and all returned needs. Count distinct IDs.
- [x] Read the full open issue descriptions, links, project briefs and active or proposed initiative cards. Separate missing fields from actual decisions.
- [x] Reconcile the final inventory against the initial read. Keep unrelated edits intact.

### Days 2 and 3 · Outcomes

- [x] Check the five active initiatives against their existing outcome cards and indicator registers. Clarify summaries and link the supporting evidence without changing success measures.
- [x] Preserve the three proposed initiatives as proposals. Record elapsed decision dates for joint review. Retain completed and canceled history.
- [x] Distinguish a planning target from an agreed pilot, award or delivery date.

### Days 3 and 4 · Portfolio

- [x] Review every open project. Address missing or unclear summaries and obsolete navigation. Preserve native milestones and independently owned work.
- [x] Identify projects lacking leads or outcome links and projects reporting progress with no open work. Escalate missing ownership without assigning someone on inference.
- [x] Review the prior release and the v2.2.0 handoff together. Leave both release states and the stabilization scope intact.

### Days 5 to 7 · Issues

- [x] Check active, overdue, high-priority and unassigned items first. Reconcile repeated grant work, time-bound delivery and unverified QA separately. Keep historical deadlines until an owner confirms the next commitment.
- [x] Apply missing activity labels and clear package or protocol labels using existing groups. Review ambiguous titles, empty descriptions and acceptance gaps. Preserve plan-owned decisions.
- [x] Link verified sibling or parent context without creating false blocking dependencies. Escalate any new ownership, cancellation, duplicate or scope decision.

### Days 7 and 8 · Customers and feedback

- [x] Inspect names, owners, aliases, domains, tiers, relationship state and links. Resolve only unambiguous editorial differences. A prospect can legitimately have no needs.
- [x] Review unattributed and project-only requests separately. Improve sourced needs that read as internal tasks. Keep the original evidence and separate customer perspectives.
- [x] Compare every changed customer and need with the prior owner, identifiers, links and status. Keep private exceptions out of Git.

### Days 9 and 10 · Verification

- [x] Reuse the [active projects](https://linear.app/green-goods/view/a3a4c33b-3eee-4e41-acdf-77bcb7d332a3), [due items](https://linear.app/green-goods/view/02231d73-7b7e-4bde-98cd-6276745b1c41), [funding](https://linear.app/green-goods/view/e9bd0996-b468-4c62-b7b6-bbceb458c0a3) and [research decision](https://linear.app/green-goods/view/73c97586-ff2c-4e03-a564-488d569efb0d) views for review. Report coverage gaps before proposing any new view.
- [x] Repeat [the checks](eval.md). Record the aggregate result and take exceptions to the maintainer.

## Stage one handoff

The live review covered 359 open issues across five teams. Editorial changes reached 137 issues, including 86 activity classifications, 44 revised titles and 37 description edits. These groups overlap. Ten project briefs and seven initiative cards changed. All open issues now have an activity label and a description. Remaining decisions are about ownership, evidence and scope.

- **Dates and ownership.** The initial inventory had 38 overdue issues, 26 of them in progress or review. Four started issues had no assignee. Ten started records had gone at least 30 days without an update. Editorial activity may reset the last-updated date. Use the original review handoff when deciding who should pick each one up.
- **Portfolio.** Four backlog projects lack a lead and three of those lack initiative links. Resolve ownership separately from strategic fit. The Q1 funding review now includes the existing monthly reconciliation task. Its completion percentage changed because the denominator grew.
- **Feedback.** Preserve 89 unattributed needs. Of these, 69 refer to completed issues, seven to canceled issues, twelve to backlog items and one to a project only. Do not infer adoption, satisfaction or identity from issue status.
- **Views.** Active shows the seven in-progress projects. Due & Overdue also showed four duplicates. Exclude those from the actionable total. Funding Pipeline includes finished work, so separate historical results from live opportunities. The research decision queue contained two reviews. No view settings changed.

## December 21 re-inventory and second pass

The hub moved into a Claude worktree on December 21 so the checks can run. The Codex copy is unchanged and now out of date. The live workspace was read again before any write.

| Measure | December 18 | December 21 |
|---|---|---|
| Open issues | 359 | 375 |
| In Progress or In Review | 61 | 66 |
| Started with no assignee | 4 | 4: PRD-1776, PRD-1591, PRD-1773, GROW-100 |
| Overdue | 38 | 38 |
| Open projects | 21 | 23, after Promises and Rewards Flow and Ontology and Knowledge Graph |
| Open issues without an activity label | 0 | 0, including all 16 issues filed since December 18 |
| Customers and needs | 31 and 174 | 31 and 174, no needs filed since December 18 |
| v2.2.0 open records | 116 | 115: the 27 phase issues are unchanged, with 74 reserve and 14 outside a milestone |

- [x] Six initiative cards corrected against live records, each read back with status, owner, target, health and project links unchanged. Product Health now lists the current releases and separates completed foundations. Season Two cites the current state of its records and points to the open cohort decision without changing the October scope decision. Impact Methodologies links its three canon documents at this workspace's address. GreenWill, Sustainability and Funding each gained a dated check line instead of a rewrite of their history.
- [x] Ontology Alignment records that the exception file on `develop` is empty and why its last milestone reads 0%.
- [x] Batch 1 of consequential decisions presented: v2.1.0 and Ontology Alignment closure, owners for unassigned active work, outcome checkpoints for four initiatives, the stalled Safe proposal chain, the October Growth parent, a stale Urgent priority, and leads and initiative links for six projects.
- [x] Apply the accepted Batch 1 decisions and verify them. The maintainer accepted all eleven recommendations on December 21. Three of them asked for a further answer before any change: PRD-978, the v2.1.0 closure and the Safe proposal chain, each settled below. Every write was read back, and the 27 v2.2.0 phase issues were checked again afterwards.
  - Owners and priority: PRD-1776, PRD-1591 and GROW-100 are assigned to the maintainer. MAR-9 is Low.
  - GROW-62 is Done with a closeout comment. GROW-63, GROW-66, GROW-67 and COM-40 stand alone. GROW-104 now records cash received and committed funding in the Funding register.
  - v2.1.0: RESR-83 moved to Promises and Rewards Flow, which now includes the Research team. PRD-1773 moved to User Account Management in Backlog. COM-58 moved to Season Two under Dignity Repeat Use.
  - Ontology Alignment is Completed.
  - Leads and links: the maintainer leads Q1 Funding, User Account Management and Garden Governance. Guardian links to Community Evidence Mesh. User Account Management and Promises and Rewards Flow link to Product Health.
  - Initiatives: Sustainability targets January 31, 2027. Impact Methodologies targets February 28, 2027, and Community Evidence Mesh follows that checkpoint. Season Two commits Muizenberg alongside Tech and Sun, with Brazil conditional.
  - The Product Health, Funding and Season Two registers each carry a draft December 31 reading from Linear records, marked as draft until the maintainer confirms it.
- [x] PRD-978 closed as Done after the maintainer confirmed the June QA coverage in its log was accepted. v2.1.0 is Completed with no open issues, and Product Health and its register say so. v2.2.0 started later the same day, so it is again the default project for new unowned Product issues.
- [x] The Safe proposal chain (RESR-78, GROW-56, GROW-44) waited for an answer; the maintainer chose to park it the same day (see below).
- [x] Batch 2 presented December 21: a proposed disposition for all 36 overdue issues, the stalled demo-video records, one customer attribution candidate and five view changes. Most overdue dates were internal checkpoints set on November 2 that lapsed without an update, not external deadlines.
- [x] Apply the accepted Batch 2 decisions and verify them. The maintainer accepted all of Batch 2 on December 21. Overdue issues fell from 36 to 5, and v2.2.0 still has its 27 phase issues and 115 open records.
  - Closed or settled: COM-55 is Done. MAR-57 is assigned with a January 15 date for the PDF. GROW-93 is parked until ProPGF reopens. RESR-104 left Triage for Backlog.
  - Re-dated: GROW-36 to January 20, 2027 and RESR-101 to January 15, 2027. COM-3, COM-15, COM-28 and COM-47 now fall at the December 31 cohort checkpoint.
  - Lapsed dates cleared: GROW-90, GROW-63, GROW-6, RESR-96, GROW-97, GROW-50, PRD-695, PRD-696, PRD-946, PRD-1008, PRD-1652, PRD-1653, PRD-1654 and MAR-38. Milestones, priorities and owners are unchanged.
  - Moved to Backlog with no date: GROW-38, GROW-47, GROW-54, GROW-59, GROW-66, GROW-67, GROW-85 and RESR-69. A comment on GROW-104 asks for them to be ranked. MAR-19 and MAR-50 are back in Todo.
  - The need on PRD-1477 is attached to Tech and Sun after the maintainer confirmed it. Its body still reads "Customer: unresolved", because rewriting the body would replace the screenshot's signed link.
  - Views: Due & Overdue now drops duplicates, and Funding Pipeline drops finished work. New shared views: [Release blockers](https://linear.app/green-goods/view/2d3a424a-846c-4471-ab7e-79bb2bab68f5), [Awaiting verification](https://linear.app/green-goods/view/1ed17472-0083-4c65-83b1-0cef59b97775) and [Stalled](https://linear.app/green-goods/view/ab01b912-2d01-48d5-8dea-140238175f5f). Editorial updates reset the last-updated time, so Stalled under-counts until early January.
- [x] Safe proposal chain parked on the maintainer's decision. RESR-78, GROW-56 and GROW-44 are in Backlog with no date, each with a note on how to restart, and their blocking links are kept.
- [x] The four follow-ups left after Batch 2 were settled the same day: GROW-48 (the Hypercerts call happened), MAR-49 (the install video is attached), RESR-104's November 6 date (cleared) and the retired `ai › claude` label (removed from open issues). Details are under "Resolved after the report".
- [x] Urgent and High reviewed: 87 open, 57 of them outside v2.2.0. The In Review ones sit in the Awaiting verification view. The gaps cluster in four places: unstarted Certified work marked ready, WhatsApp work that follows the Telegram pilot, Telegram pilot gates with no owner, and parked Growth items still marked High. PRD-1240's plan link pointed at a deleted research branch and now points at the hub on `develop`.
- [x] Batch 3 accepted and applied on December 21, and every record read back.
  - Certified: PRD-1240 and its twelve checkpoint issues are back in Backlog at High. The project records its start gate: RESR-69 plus partner confirmation.
  - WhatsApp: PRD-943, 944, 945, 946, 947, 970 and GROW-60 are now Medium.
  - Telegram pilot gates: PRD-1164, 1166, 1172, 1182, 1184, 1190, 1191, 1192 and 1373 are now assigned to the maintainer.
  - California: GROW-26 and GROW-29 are now Low.
  - The parked Safe chain is now Medium.
  - RESR-70 is now assigned to the maintainer.

## Health after the second pass

Read again on December 22, after the portfolio pass below.

| Measure | Start of December 21 | December 22 |
|---|---|---|
| Open issues | 375 | 370 |
| In Progress or In Review | 66 | 57 |
| Started with no assignee | 4 | 0 |
| Overdue | 38 | 0 |
| Open Urgent or High | 89 | 75 |
| Urgent or High with no assignee | 34 | 20. Thirteen Impact Publishing and Sharing issues wait on its start gate, five sit in the v2.2.0 reserve and two in phase 05. |
| Open projects | 23 | 16 |
| Open projects with no lead | 4 | 0 |
| Open projects with no initiative | 5 | 2 (Garden Governance and Ontology and Knowledge Graph, by decision) |
| Live initiatives (Active or Proposed) | 8 | 6 |
| v2.2.0 phase issues | 27 | 27, unchanged |

## Portfolio streamlining

A separate session reviewed every initiative and project on December 21, presented two decision batches and applied the approved items with every write read back. It edited no repository files.

- Closed: House of Alignment is Completed. Operator Yield Split, Guardian, Impact Sharing and Capital Off-Ramp merged into other projects and are marked Canceled, with the merge recorded on both sides. Their 18 open issues kept their state, priority, assignee, cycle and relations.
- Initiatives: Impact Methodologies merged into Community Evidence Mesh, because the workspace plan cannot nest initiatives. GreenWill is Canceled until RESR-4's mapping scope is accepted.
- Renamed: Certified and Ma Earth Approval Publishing is now Impact Publishing and Sharing, Garden Fiat Contributions is now Garden Endowments, and Impact Framework and Agent Messaging Channels have shorter names.
- Every open project sits under one initiative or records why it has none, and has a target date or a note saying why not. Each live initiative card lists its current projects.
- v2.2.0 kept its 11 milestones, 27 phase issues and 74 reserve issues.

| Initiative | Open projects |
|---|---|
| Product Health | v2.2.0 QA & Release, Promises and Rewards Flow, User Account Management, Protocol Custody |
| Accessible Participation | Agent Messaging Channels |
| Season Two | Season Two Cohort Onboarding & Support |
| Sustainability & Monetization | Cosmo-Local Integration, Garden Endowments |
| Funding & Partnerships | Q1 Funding & Partner Delivery, California (parked) |
| Community Evidence Mesh | Impact Framework, Impact Publishing and Sharing, Grove, Community Needs & Signals |
| None, by decision | Garden Governance and Voting, Ontology and Knowledge Graph |

## December 23 consolidation pass

A live re-sort of all 368 open issues proposed one outcome for each: Done, cancel, a cycle, Backlog, or stay where it is. The maintainer decided each consequential item in two question rounds, and every write was read back. A second read-only pass then read all 286 Backlog issues for cancel and Done candidates.

- Done after the maintainer's review: PRD-1595, PRD-1599, RESR-124, COM-53, RESR-21, PRD-979 and COM-52, each with a closing note naming its evidence.
- Duplicates: COM-59 of MAR-57, and PRD-1162 of PRD-1750. Canceled: MAR-41 (its editing moved into MAR-48), RESR-70 (superseded by the 1 December cash-out ruling) and PRD-818 (not going ahead).
- Moved to Backlog and out of their cycles: 30 idle Todo or started issues, including ten Garden Endowments issues that sat in future cycles (nine in Product, one in Research). Owners and priorities are unchanged. Three In Review issues on the list (GROW-90, GROW-94 and RESR-96) stayed In Review, because In Review issues move backwards only when the maintainer asks.
- Projects merged and closed as Canceled, with the merge recorded on both sides:
  - California Partnerships and Grants became the California (parked) milestone in Q1 Funding & Partner Delivery.
  - User Account Management's four issues moved to the v2.2.0 Reserve · Journey improvements milestone. No phase milestone changed.
  - Impact Framework was split by where each item is used. Its evaluator-fit studies and framework definitions went to Impact Publishing and Sharing as two milestones, its attestation schema and data standards to Ontology and Knowledge Graph, and two Growth items to Q1 Funding & Partner Delivery. The February 28 definition review stays on the Community Evidence Mesh card.
- The 24 Growth issues with no project joined Q1 Funding & Partner Delivery.
- Agent Messaging Channels has no target date, because the January 2027 target could not hold. Its project card and the Accessible Participation card say so.
- The Backlog pass found no further cancel or Done candidates beyond those the maintainer decided. It read the start of each description and filtered the comments, so it is not a line-by-line audit.

Read on December 23 after the pass: 356 open issues and 13 open projects.

| Initiative | Open projects |
|---|---|
| Product Health | v2.2.0 QA & Release, Promises and Rewards Flow, Protocol Custody |
| Accessible Participation | Agent Messaging Channels |
| Season Two | Season Two Cohort Onboarding & Support |
| Sustainability & Monetization | Cosmo-Local Integration, Garden Endowments |
| Funding & Partnerships | Q1 Funding & Partner Delivery |
| Community Evidence Mesh | Impact Publishing and Sharing, Grove, Community Needs & Signals |
| None, by decision | Garden Governance and Voting, Ontology and Knowledge Graph |

## 2027 initiatives and projects

Later on December 23 the maintainer set the 2027 structure in three question rounds, and every write was read back. Four initiatives replace the 2026 set when it closes; each is owned by the maintainer and stays Planned until then. Initiatives run two quarters to a year with checkpoints, and projects run months to a quarter.

| Initiative | Target and checkpoints | Projects |
|---|---|---|
| Green Goods, Fully Local | September 30, 2027; March 31 and June 30 | v3 Interface Revamp (new), Grove (Garden Browser Extension), Agent Messaging Channels, Promises and Rewards Flow, Garden Needs & Signals (parked), and Green Goods v2.2.0 QA & Release until it is verified in production |
| Strong Roots | December 31, 2027; quarterly | Protocol Refactor & Audit Readiness (new), Ontology and Knowledge Graph, Certified & AT Protocol Integration, and Cosmo-Local Integration until its pilot reviews close (it closed later on December 23 and no longer links to Strong Roots) |
| Share the Harvest | June 30, 2027; March 31 | Impact Sharing & Storytelling (new) |
| Grow Support | December 31, 2027; quarterly | Funder & Partner Outreach, Garden Endowments (parked) |

- New projects, each targeting March 31, 2027: v3 Interface Revamp, built from the v3 wireframes; Protocol Refactor & Audit Readiness, with milestones for custody and permissions, governance and voting fixes, voucher contract hardening, and audit scope and readiness; and Impact Sharing & Storytelling.
- Closed as Completed: Protocol Custody and Garden Governance and Voting. Their last open issues, with Cosmo-Local's three post-pilot hardening issues, moved to Protocol Refactor & Audit Readiness, which then held 10 issues. Three more joined when Cosmo-Local closed, so on December 24 it held 13 open issues.
- Impact Publishing and Sharing became Certified & AT Protocol Integration. Its sharing half and the framework definitions moved to Impact Sharing & Storytelling, together with Marketing's pilot story, year-end deck, demo videos and explainer diagrams and one Growth issue, GROW-16: this move brought 39 issues. Nine of the Marketing issues in the move came out of v2.2.0 QA & Release, none of them in a phase milestone, and one came from Cosmo-Local. Two more, PRD-1660 and COM-20, joined later, as two of the 15 issues without a project that were placed at the end of the pass, so on December 24 Impact Sharing & Storytelling held 41 open issues. Certified & AT Protocol Integration's four emptied milestones were deleted.
- Q1 Funding & Partner Delivery became Funder & Partner Outreach, still targeting March 31, 2027. Every open issue sits in one of its milestones: Target list, Outreach sent, Applications in, Agreements signed and California (parked). The Signed Funding Review milestone folded into Agreements signed.
- Community Needs & Signals was renamed Garden Needs & Signals the same day; the earlier tables above keep the old name as history.
- 33 issues that had no project now have one: 17 Marketing story and video issues, the v3 showcase issue MAR-59, and 15 more placed at the end of the pass. Six research questions stay without a project by decision.
- Projects that had a 2026 initiative carry both links until the 2026 initiatives close. The three new projects and Ontology and Knowledge Graph carry only their 2027 link, and Season Two Cohort Onboarding & Support only its 2026 one, since it closes. The four 2027 initiatives and every open project have an icon, except Season Two Cohort Onboarding & Support, which closes after December 31.
- No closed or canceled project holds an open issue. No v2.2.0 phase milestone changed.

## Open items for the maintainer

- Confirm the draft closing notes the scheduled December 31 run posts on the six 2026 initiatives, after it records the register readings. Then close those initiatives, remove their links from projects, set the four 2027 initiatives Active, and close Season Two Cohort Onboarding & Support with its pilot support becoming a milestone in Funder & Partner Outreach.
- Turn on two-week cycles for Growth and Marketing in each team's Linear settings, starting Thursday 31 December to line up with Product. The connector cannot change team settings.
- Place GROW-39 and GROW-103 in Growth's first cycle once Growth has cycles. They are the last two of the deferred placements from the December 23 re-sort.
- The January 31, 2027 Telegram pilot date is still named in three places: the Accessible Participation initiative (its target date and the matching line on its card), item 2 of the Community Evidence Mesh card's near-term sequence, and the description of the Pilot with Tech and Sun milestone, which still calls the date a provisional target although the milestone has no date. Clear them, or let the two initiative references close with their initiatives after December 31. Sustainability & Monetization's own January 31 checkpoint, set on December 21, also closes with that initiative unless it moves to a 2027 initiative.
- Many older bodies link to the former `greenpill-dev-guild` workspace address. Whether those links redirect is unverified, so they were only fixed where a record was already being edited.
- Rerun the PostHog rows in the three registers on December 31 and confirm the drafts.

Resolved after the report, all on 21 December:

- GROW-48 is Done with the November 25 call recorded. RESR-104 records that catalog listing is not needed for now, and its date is cleared.
- MAR-49 and MAR-19 are Done with the install video attached. MAR-20 and MAR-30 are assigned to the maintainer. No issue is overdue.
- The retired `ai › claude` label is gone from every open issue.
- Guardian had the maintainer as lead before it merged into Impact Framework.
- v2.2.0 QA & Release is In Progress from 21 December, so it is again the default project for unowned Product issues. Its description now says so.
- Certified and Ma Earth, now Impact Publishing and Sharing, starts after v2.2.0 stabilization and Green Goods v3, and RESR-69 stays the first step. Superseded on 23 December; see the list below.
- The Product Health, Funding and Season Two registers in Linear carry draft readings for the December 31 checkpoint. The figures stay in Linear.
- The portfolio streamlining finished the same evening; see the section above.

Resolved on 22 December:

- The six plan hubs that used project names from before the portfolio pass now name and link the current projects, in pull request 2139. Their folders and slugs are unchanged.
- The Due & Overdue description now matches its filter: open issues whose due date has passed.
- PRD-1768 and PRD-1759 are assigned to the maintainer and were started ahead of phase 05.
- PRD-801 and PRD-806 are canceled, because their hackathon deadline passed in September. The feature work stays in Community Needs & Signals.
- GROW-96 is canceled on the maintainer's decision; no Q4 report was sent.

Resolved on 23 December, after the 2027 structure, in one question round:

- Cosmo-Local Integration is Completed. Its three pilot issues in review (COM-28, COM-46 and COM-47) are Done. Its other open issues moved on: PRD-1736 and COM-54 to Promises and Rewards Flow, RESR-104 and COM-11 to the Audit scope and readiness milestone, and RESR-123 to Voucher contract hardening, both milestones in Protocol Refactor & Audit Readiness. The project links to no initiative, and the Strong Roots card records the closure. Research and Community joined the teams of Protocol Refactor & Audit Readiness, which now holds their issues.
- Certified & AT Protocol Integration targets March 31, 2027. It starts once v2.2.0 is verified in production, without waiting for Green Goods v3, and RESR-69 stays the first step.
- Card lines that still contradicted these decisions were corrected on December 24. On the Certified card, a line saying no target was set now names the target, and the December 21 timing and sharing notes are marked superseded. The Sustainability & Monetization card lists Cosmo-Local as Completed and unlinked, where it said In Progress. The Community Evidence Mesh card's December 21 projects paragraph, which kept the January 31 pilot as a checkpoint, is marked superseded.
- Thirteen of the fifteen deferred placements are applied. Product Cycle 18 holds the five v2.2.0 phase 05 issues (PRD-1040, PRD-1615, PRD-1616, PRD-1774 and PRD-1775) as Todo, and PRD-998, still In Progress. Research Cycle 9 holds RESR-101 and RESR-105, and Community Cycle 13 holds COM-54, COM-56, COM-57, COM-58 and COM-60.
- The Agent Messaging milestone Pilot with Tech and Sun has no target date. Its description still names January 31; see the open items above.
- PRD-1759, PRD-1768 and PRD-1794 are Done, each with a closing note. PRD-1793, this hub's tracking issue, is Done too; review notes found after it closed are added to its checklist.
- GROW-90 is Done with its outcome recorded. GROW-94 stays In Review, with the response received and the follow-up sent recorded on it.

## Maintenance cadence

- Weekly, in the existing sync: clear Due & Overdue, then walk Awaiting verification and Stalled, closing or re-dating each item.
- Before each release phase: check Release blockers for owners and blockers.
- Monthly: refresh each Indicator Register with dated readings, and rank the funding shortlist in GROW-104.
- Quarterly: review initiative targets and health, close finished projects, and confirm every open project has a lead and an initiative or a recorded reason for none.

Writing note: `#` followed by a number in Linear rich text becomes a pull request mention. Write "session 21", not the number after a hash.

## Decisions reviewed

These rows are the December 18 starting point, kept as history. The joint review on December 21 settled each one; the outcome column says how.

| Decision | Evidence on December 18 | Recommendation at the time | Outcome |
|---|---|---|---|
| Previous release | [v2.1.0](https://linear.app/green-goods/project/green-goods-v210-qa-and-release-9bcaf982d5e5) had four open records across three teams. | Review the four dispositions individually before any rollover or closure. Keep v2.2.0 unchanged. | Each record moved or closed on December 21, and v2.1.0 is Completed. v2.2.0 kept its phase scope. |
| Ontology | [Ontology Alignment](https://linear.app/green-goods/project/ontology-alignment-9f6912e9771d) had no open issues and its last milestone read 0%. | Verify the signal-pool exception against source and tests before deciding whether work remains. | The exception file on `develop` is empty, and the project is Completed. |
| Time-bound work | Review grant deadlines, prior campaign checklists, delivered events and the monthly QA log with the accountable team. | Separate actual evidence of completion from elapsed time. Hold dates, owners and states. | The batches and their follow-ups settled every overdue issue one by one. None is overdue. |
| Customers | A missing need or shared domain does not establish duplication. Review historical links to canceled work separately. | Retain distinct records and protect uncertain attribution. No merge proposed. | No customer was merged. One need gained its customer after the maintainer confirmed it. |
| Outcome dates | [Sustainability](https://linear.app/green-goods/initiative/sustainability-and-monetization-f1f24d02f585) had a November 25 checkpoint. [Impact Methodologies](https://linear.app/green-goods/initiative/impact-methodologies-and-evaluator-flywheel-5aad3b711408) had a December 18 definition review. | Verify the decisions and dated evidence with the owner. Leave targets and strategy unchanged. | Sustainability targets January 31, 2027. Impact Methodologies merged into Community Evidence Mesh, which carries its February 28 review as a checkpoint. The Mesh's own target is July 31, 2027. |

## Stage two · Joint review

- [x] Present one decision per candidate with a link, evidence, consequence and recommended disposition. Keep the original if a decision is deferred. Done in three batches on December 21.
- [x] Recheck approved records for intervening changes. Apply only the accepted decisions. Verify outstanding descendants, dependencies, attribution and release scope again. Done on December 21; the v2.2.0 phase scope was checked after each batch.
- Ongoing, not a one-time step: review new intake daily, stalled work weekly, outcome registers monthly and strategy quarterly within existing team rituals. New automations require separate authorization. See the maintenance cadence above.
