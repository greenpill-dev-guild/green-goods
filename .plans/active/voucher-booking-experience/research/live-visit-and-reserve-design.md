# Live Report Visit, Your Reserve and the Home badge (design note, PRD-1600)

Date: 2026-12-05. Read-only study of develop `5c8eacbba`; no chain reads. Lane H of this hub.
Afo accepted all six recommendations on 5 December 2026, and the build is filed as PRD-1668 to
PRD-1672.

Context: PRD-1574 shipped the hub day in both apps, but the live Hub still can't report a visit or
show the reserve. `reportVisit` and `raiseAllowance` throw
(`packages/shared/src/hooks/admin-ui/pool/useVoucherConsole.ts` 121-126), and the live read leaves
`reserve` null (`packages/shared/src/modules/commitment-pooling/voucher-console-live.ts` 88).
Go-live now waits on PRD-1598 and PRD-1599 (decided 5 Dec 2026), so this note assumes both.

## Summary

- **Record a visit with the promise's existing Add and Send, not a new write.** One steward act
  attaches the visit report as evidence and sends the promise for confirmation. That is also what
  lets the member close: today a live hub day can't reach Confirm It Was Kept without evidence on
  its promise.
- **Hub days are undated passes, and the report records the day.** The report comes from the
  promise's evidence. The live read reports every booking as `units`, so the Hub sees no visit
  and no report today.
- **Your Reserve is the reward reserve, not booking capacity.** Raise Allowance changes what
  promised rewards may draw. The published reserve policy it waits for is the issuer's approved
  ceiling, which PRD-1100 has to publish as approval evidence anyway. PRD-1598's per-offer capacity
  belongs on the offer's approval row in Review Promises.
- **Home's badge counts a booking whenever its row says Needs you**, by the same rule as the row,
  so the badge, the Live tab and the row never disagree.

## 1. Recording a visit

**What the chain requires.** The member's Confirm Your Visit ends with `confirmFulfillment`, which
needs the promise in ReadyForConfirmation
(`packages/contracts/src/lib/CommitmentPooling/ConfirmLib.sol` 120). Getting there needs evidence
and at least one verified credit: `freezeAndReady` reverts `NoEligibleContributors` when
`totalVerifiedCredits` is 0 (`CreditLib.sol` 69-71). Until someone puts evidence on a hub-day
promise, the member's Confirm It Was Kept can't land.

**Two ways to put evidence on a promise:**

- A work submission linked to it. The work must come from an active contributor, which on an
  Offer is only its creator (`AcceptanceLib.sol` 137-138 and 186-188), and be approved by a
  different operator (`packages/contracts/src/resolvers/WorkApproval.sol` 180-183,
  `SelfAttestation`). That is two people and three acts for one visit.
- `attachEvidence(commitmentId, cid, creditedContributors)` (`ProofLib.sol` 18-71). A pool
  steward, the lead provider or a contributor may call it, and it credits the named contributors
  with no approval. `submitForConfirmation` (`ConfirmLib.sol` 14-60) then moves a promise that
  isn't DomainImpact to ReadyForConfirmation; the creator, lead provider, counterparty or a pool
  steward may send it.

**Recommendation: Report Visit is Add and Send.** Shared already pairs `attachEvidence` and
`submitForConfirmation` as one request on passkey and batching wallets
(`packages/shared/src/modules/commitment-pooling/proof-and-send.ts`, decision 20). Report Visit
reuses the pair:

- The payload is a small JSON document pinned to IPFS: the day of the visit (`visitedOn`),
  checked in or not, usable hours of the day's hours, photos, and an optional note. It is the
  Hub's existing `VoucherVisitReport` shape (`voucher-console.ts` 103) plus `visitedOn`.
- It credits the promise's lead provider, the offer's creator, who is a service offer's only
  contributor.
- The steward's own account sends it on Arbitrum. The console's other issuer acts are Safe files on
  Gnosis, so the comment on `VoucherConsoleActs` (`controller.types.ts` 181-183) changes with it.
- It moves no vouchers. The split stays the member's, on Gnosis.

This needs no new contract write and no new signing path, so it doesn't reopen RESR-119's
close-by-default change. The 20 live Tech and Sun hub-day offers (COM-47) were checked on
5 December 2026 and are SupportService promises, so `submitForConfirmation` accepts them. A
DomainImpact promise would refuse it with `WorkApprovalRequired` and need the work path.

**A cut-short day.** When usable hours fall short of the day, the member's refund needs the
issuer's `authorizeReturn` ceiling first (Propose Return, a Safe file today). The Report Visit
sheet should offer Propose Return when its report says the day was cut short, so the steward
doesn't have to find it elsewhere. The Safe round itself stays.

**What the member sees.** Confirm Your Visit doesn't read the report today
(`packages/client/src/views/Home/Garden/Commitment/ServiceSplitSheet.tsx`). With it, the sheet
shows what the steward reported and starts the split from it: everything released for a full day,
and the issuer's proposed return for a cut-short one. The member can still change the split before
approving it.

For a cut-short day, the split can't open before the issuer's `authorizeReturn` ceiling exists,
because the escrow refuses a refund above it. Until the ceiling lands, the sheet shows the report
and says the booking is waiting on the issuer's return, with no split to approve. Once the ceiling
lands, the split opens and starts from it.

## 2. Visit and report reads

**Today.** `readLiveVoucherConsole` builds every booking as `service.kind: "units"`
(`voucher-console-live.ts` 217). The `visit` kind, with `startsAt`, `endsAt` and `report`, exists
only in Storybook fixtures. Offer terms carry no date (`ServiceOfferTermsInput`,
`packages/contracts/src/interfaces/ICommitmentServiceOffers.sol` 11-19).

**No visit day on the promise.** The 20 live hub-day offers share one `dueDate` (28 February
2027) and one metadata document ("Four-hour hub day ... Book by 31 December 2026") with no date in
it. `dueDate` is the promise's deadline, not a visit day (`_effectiveDueDate` in `TerminalLib.sol`
300-312), so it can't serve as one. Hub days are undated passes: a member books one and agrees the
day with the hub. Afo ruled this on 5 December 2026, replacing this note's first recommendation,
which was the due date.

**The day comes from the report.** The steward enters the day of the visit in the report
(`visitedOn`, defaulting to today), and that is the record of when it happened.

**Report.** A booking has a report when its promise has evidence, attached by a steward or the
lead provider, whose payload parses as a visit report. The indexer already records
`EvidenceAttached` with its CID (`packages/indexer/config.yaml` 119); the read fetches each
payload and validates it, and anything else on the promise stays ordinary evidence. A booking
counts as fully reported only once its promise is also ReadyForConfirmation. Report Visit's two
calls can land apart (`attachEvidence` succeeds and `submitForConfirmation` fails), and until the
send lands the member can't confirm.

**Queue states in Review Promises:**

- Booked but not yet started: no act.
- Started and not yet reported: Report Due, with Report Visit as its act. No calendar date gates
  it.
- Report attached but not sent: Send for Confirmation, the steward's act (`submitForConfirmation`,
  which a pool steward may send).
- Reported and ReadyForConfirmation: waiting on the member, with no steward act unless a transfer
  fails.

## 3. Your Reserve and Raise Allowance

**What the reserve is.** `VoucherIssuerReserve` (`voucher-console.ts` 150-170) is the issuer's
reward reserve, "kept apart from bookings". In Reserve, Promised and Booked lead the card, followed
by the allowance a garden's promised rewards may draw, the service terms and the issuer's published
ceiling. Raise Allowance changes that reward allowance (`controller.types.ts` 196-197). It creates
no vouchers and has nothing to do with booking capacity. This corrects the 5 Dec discussion, which
suggested the reserve read PRD-1598's capacity.

**The live read, field by field:**

| Field | Source |
|---|---|
| In Reserve | The voucher token's balance in the issuer's reserve account on Gnosis |
| Promised | Open promises paying this voucher as a reward and not yet sent, from the indexer's reward records |
| Allowance (limit, left) | Left: the token's allowance from the reserve to the reward adapter on Gnosis. Limit: the last approved amount, from its `Approval` event |
| Booked | The snapshot's open bookings, already read |
| Terms | The offer's current terms revision and returns basis |
| Cap (issued, ceiling) | Issued from the token; the ceiling from the published policy below |
| Waiting reward | The oldest promised reward the allowance can't cover |

**The published reserve policy.** Raise Allowance refuses today because the app has no published
ceiling to check a new allowance against. PRD-1100 already needs approval evidence before go-live:
an HTTPS reference and digest for the pool policy and each listing. Recommendation: publish the
issuer's reserve policy (its ceiling and the terms it rests on) as part of that evidence, pin its
reference and digest in the voucher route the app already reads, and let Raise Allowance prepare
its Safe file only for an allowance within the ceiling. The ceiling stays monitored policy, not an
onchain limit, as the type already says.

**Where PRD-1598's capacity goes.** On the offer's standing-approval row in Review Promises: used
and remaining capacity, the per-buyer limit and the expiry, as PRD-1598 asks. It is not a reserve
number.

## 4. Home's badge

**Today.** The Commitments sheet adds each booking's Needs you to its rows and to the Live count
only while the sheet is open, because each booking needs its own service read. Home's badge counts
the inbox alone (`packages/client/src/views/Home/CommitmentsSheet/index.tsx` 132-134). A member
whose deposit or split waits on them sees no badge on Home.

**Rule.** Home's badge counts a booking exactly when its row would say Needs you:
`bookingNeedsYou` (`serviceBookingStage.ts` 165-170), meaning a stage in `NEEDS_YOU` or a recovery
act of the member's. One question and one answer wherever the booking appears.

**What it needs.** The booking reads run on Home, not only when the sheet opens. They stay bounded
to rows that may be the member's booking (`bookingReadKeys`) and share the promise page's query
cache; a member usually has a handful at most.

**After PRD-1598 and PRD-1599.** Ready to Deposit goes away. A booking held because the member's
capped allowance ran out becomes a Needs you stage (Raise Your Allowance). Ready to Close starts
counting once the steward reports the visit, which is when the member can confirm.

## Ruling (5 December 2026)

Afo accepted all six:

1. Report Visit uses Add and Send (`attachEvidence` with a visit-report payload, then
   `submitForConfirmation`) from the steward's account, with no new contract write.
2. Any steward of the issuing garden's pool may report a visit, not only the offer's creator. The
   chain allows both.
3. Confirm Your Visit shows the steward's report and starts the split from it.
4. Hub days are undated passes. Report Visit is offered on every started booking, and the report
   records the day of the visit. (Revised on 5 December 2026: the note first proposed the
   promise's due date, which turned out to be the promise's deadline.)
5. The issuer's reserve policy is published with PRD-1100's approval evidence and pinned in the
   voucher route, and Raise Allowance stays within its ceiling.
6. Home's badge uses `bookingNeedsYou`, with booking reads running on Home.

## Build issues

| Linear | Work | Surfaces | Tier |
|---|---|---|---|
| PRD-1668 | Live Report Visit through Add and Send, offering Propose Return for a cut-short day | Shared, Admin | Critical: sends a transaction |
| PRD-1669 | Visit and report reads in the live console, and the Report Due queue state | Shared | Sensitive |
| PRD-1670 | Confirm Your Visit shows the report and starts the split from it (after PRD-1669) | Client, Shared | Sensitive |
| PRD-1671 | Live reserve read, and Raise Allowance within the published ceiling | Shared, Admin | Critical: prepares a Safe file |
| PRD-1672 | Home's badge counts bookings that need the member | Client, Shared | Sensitive |
