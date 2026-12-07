# Live Report Visit, Your Reserve and the Home badge (design note, PRD-1600)

Date: 2026-12-05. A read-only study of develop `5c8eacbba`, plus reads of the 20 live Tech and Sun
hub-day offers (COM-47) on 5 December 2026. Lane H of this hub. Afo accepted all six
recommendations on 5 December 2026, and the build is filed as PRD-1668 to PRD-1672.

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
- **The member's Ready to Close starts only when the promise is ReadyForConfirmation**, not when
  evidence lands, so no row or badge asks the member to confirm before the chain allows it.
- **Your Reserve is the reward reserve, not booking capacity.** Raise Allowance changes what
  promised rewards may draw, within limits the issuer's published policy sets. PRD-1598's
  per-offer capacity belongs on the offer's approval row in Review Promises.
- **Home's badge counts a booking whenever its row says Needs you**, by the same rule as the row,
  so the badge, the sheet's tabs and the row never disagree.

## 1. Recording a visit

**What the chain requires.** The member's Confirm Your Visit ends with `confirmFulfillment`, which
needs the promise in ReadyForConfirmation
(`packages/contracts/src/lib/CommitmentPooling/ConfirmLib.sol` 120). Getting there needs evidence
and at least one verified credit: `freezeAndReady` reverts `NoEligibleContributors` when
`totalVerifiedCredits` is 0 (`CreditLib.sol` 69-71). Until someone puts evidence on a hub-day
promise, the member's Confirm It Was Kept can't land.

**Two ways to put evidence on a promise:**

- A work submission linked to it. The work must come from an active contributor (on an Offer, its
  creator, plus anyone who joined under an Open contributor policy: `AcceptanceLib.sol` 137-138 and
  186-188, `RosterLib.sol` 16-36) and be approved by a different operator
  (`packages/contracts/src/resolvers/WorkApproval.sol` 180-183, `SelfAttestation`). That is two
  people and three acts for one visit.
- `attachEvidence(commitmentId, cid, creditedContributors)` (`ProofLib.sol` 18-73). A pool
  steward, the lead provider, an active contributor or the module owner may call it
  (`GuardLib.sol` 63-64 and 133-134), and it credits the named contributors with no approval. It
  checks no pool state.

**`submitForConfirmation`** (`ConfirmLib.sol` 14-60) then moves the promise to
ReadyForConfirmation. The creator, lead provider, counterparty (the member) or a pool steward may
send it. It refuses unless all of these hold:

- the pool is Open (31-33);
- the promise isn't DomainImpact (`WorkApprovalRequired`);
- it has evidence and a verified credit (`EvidenceRequired`);
- it needs no assessment, or has one attached (`AssessmentRequired`, 45-47);
- its cycle, if it has one, is Open, and a confirmer is reachable (`freezeAndReady`, `CreditLib.sol`
  72-76).

So the Add can land while the Send reverts.

**Recommendation: Report Visit is Add and Send.** Shared already queues `attachEvidence` and
`submitForConfirmation` as one act pair
(`packages/shared/src/modules/commitment-pooling/proof-and-send.ts`, decision 20). It goes out as
one request only on a listed rail; today that is the passkey `kernel-0.3.3` profile on chain 42161
(`packages/shared/src/modules/transactions/batch-enablement.ts` 63). A steward on an external
wallet signs twice, so "report attached but not sent" (section 2) is a normal state for them, not
only a failure.

- **The payload** is a `CommitmentEvidenceDocumentV1` (`evidence.ts` 49-56), the document Add and
  Send already publishes from its `EvidenceJobPayload` (`job-types.ts` 117-131):
  - the steward's note in `note`;
  - photos as media CIDs in `media`;
  - a typed `visit` field: `{ visitedOn, checkedIn, usableHours, ofHours }`. The evidence
    document keeps fields it doesn't know.
- The Hub's `VoucherVisitReport` (`voucher-console.ts` 103-108) stays the console's view of that
  field. Its `photos` count comes from `media`, and it gains `visitedOn`.
- **Credit** goes to the promise's lead provider.
- **The steward's own account** sends it, on Arbitrum. The console's other issuer acts are Safe
  files on Gnosis, so the comment on `VoucherConsoleActs` (`controller.types.ts` 181-183) changes
  with it.
- **It moves no vouchers.** The split stays the member's, on Gnosis.

This needs no new contract write and no new signing path, so it doesn't reopen RESR-119's
close-by-default change. The 20 live hub-day offers were read on 5 December 2026: they are
SupportService promises, so `submitForConfirmation` accepts them. Before PRD-1668 ships, check that
they also have `requiresAssessment` false.

**The due date is the outer bound.** Anyone may expire an Accepted or ReadyForConfirmation promise
once its due date passes (`TerminalLib.sol` 66-74). For the 20 offers that is 28 February 2027. The
report, the send and the member's close all have to land before it, and the queue shows that
deadline.

**A cut-short day.** When usable hours fall short of the day, the member's refund needs the
issuer's `authorizeReturn` ceiling first (Propose Return, a Safe file today). The Report Visit
sheet offers Propose Return when its report says the day was cut short, and the queue keeps a row
for it until the ceiling lands (section 2). The Safe round itself stays.

**What the member sees.** Confirm Your Visit doesn't read the report today
(`packages/client/src/views/Home/Garden/Commitment/ServiceSplitSheet.tsx`). With it, the sheet
shows what the steward reported and starts the split from it: everything released for a full day,
and the issuer's return ceiling for a cut-short one. The member can still change the split before
approving it.

For a cut-short day, the split can't open before the issuer's `authorizeReturn` ceiling exists,
because the escrow refuses a refund above it. Until the ceiling lands, the sheet shows the report
and says the booking is waiting on the issuer's return, with no split to approve.

**When the member is asked.** Today `serviceBookingStage` maps both EVIDENCE_SUBMITTED and
READY_FOR_CONFIRMATION to Ready to Close
(`packages/client/src/views/Home/Garden/Commitment/serviceBookingStage.ts` 62-64), and
`deriveCommitmentState` returns EVIDENCE_SUBMITTED for any Accepted promise with evidence
(`selectors.ts` 199). Ready to Close, and so Needs you, must require READY_FOR_CONFIRMATION.
EVIDENCE_SUBMITTED, and a cut-short day waiting on the issuer's return, are waiting stages for the
member.

## 2. Visit and report reads

**Today.** `readLiveVoucherConsole` builds every booking as `service.kind: "units"`
(`voucher-console-live.ts` 217). The `visit` kind, with `startsAt`, `endsAt` and `report`, exists
only in Storybook fixtures and tests. Offer terms carry no date (`ServiceOfferTermsInput`,
`packages/contracts/src/interfaces/ICommitmentServiceOffers.sol` 11-19).

**No visit day on the promise.** The 20 live hub-day offers share one `dueDate` (28 February
2027) and one metadata document ("Four-hour hub day ... Book by 31 December 2026") with no date in
it. `dueDate` is the promise's deadline, not a visit day (`_effectiveDueDate` in `TerminalLib.sol`
300-312). Hub days are undated passes: a member books one and agrees the day with the hub. Afo
ruled this on 5 December 2026, replacing this note's first recommendation, which was the due date.
The day of the visit comes from the report (`visitedOn`, entered by the steward, defaulting to
today).

**The `visit` booking kind changes with it** (`voucher-console.ts` 118):

- `startsAt` and `endsAt` go.
- `report` becomes nullable.
- A `sent` flag says whether the promise is ReadyForConfirmation.

Each place that reads `startsAt` moves to the new shape:

- the Report Due gate (`packages/admin/src/views/Garden/Pool/voucherBookingActs.ts` 21);
- `voucherPresentation.ts` 358-369;
- `voucherQueue.ts` 171;
- `WaitingBookingRow.tsx` 59;
- `VoucherBookingDialogs.tsx` 84-85;
- the console clock (`useVoucherConsole.ts` 71).

Today the optional Propose Return applies only to in-progress `units` bookings
(`voucherBookingActs.ts` 33-35). It moves to the cut-short row below.

**Report.** The indexer already records `EvidenceAttached` with its CID
(`packages/indexer/config.yaml` 119). The read takes any evidence on the promise whose payload has
a valid `visit` field. The chain already checked the attacher's role when the evidence landed. When
there are several, the latest one attached before the promise became ReadyForConfirmation counts.
Anything else on the promise stays ordinary evidence.

**Queue states in Review Promises,** each shown with the promise's due date:

- Booked but not yet started: no act.
- Started and not yet reported: Report Due, with Report Visit as its act. No visit date gates it.
- Report attached but not sent: Send for Confirmation, the steward's act.
- Reported as cut short, with no return ceiling yet: Propose Return.
- Reported and ReadyForConfirmation: waiting on the member, with no steward act unless a transfer
  fails.

## 3. Your Reserve and Raise Allowance

**What the reserve is.** `VoucherIssuerReserve` (`voucher-console.ts` 149-163) is "the garden's own
issuer reserve, kept apart from bookings: what its promised rewards draw on". In Reserve, Promised
and Booked lead the card. Below them come the allowance a garden's promised rewards may draw, the
service terms and the issuer's issuance cap. Raise Allowance changes that reward allowance
(`controller.types.ts` 196-197). It creates no vouchers and has nothing to do with booking
capacity. This corrects the 5 Dec discussion, which suggested the reserve read PRD-1598's capacity.

**The live read, field by field:**

| Field | Source |
|---|---|
| In Reserve | The voucher token's balance in the issuer's reserve account on Gnosis |
| Promised | Open promises paying this voucher as a reward and not yet sent, from the indexer's earned-voucher entities (`EarnedVoucherRevision`, `EarnedVoucherDistribution`, `EarnedVoucherDispatch`) |
| Allowance: left | The token's allowance from the reserve to `GnosisVoucherAdapter` |
| Allowance: limit | The amount in the Safe's own approve transaction to the adapter, or the published policy's allowance ceiling. Not the last `Approval` event, because a token may emit one on `transferFrom` with the reduced amount |
| Booked | The snapshot's open bookings, already read |
| Terms | The returns basis shared by the issuer's live offers; where they differ, the card says terms vary by offer |
| Cap (issued, ceiling) | Issued from the token; the issuance ceiling from the published policy |
| Waiting reward | The oldest promised reward the allowance can't cover |

**The published reserve policy.** Raise Allowance refuses today because the app has no published
policy to check a new allowance against. PRD-1100 already needs approval evidence before go-live:
an HTTPS reference and digest for the pool policy and each listing. The issuer's reserve policy is
published as part of that evidence, with its reference and digest pinned in the voucher route the
app already reads. It states two numbers: the issuance ceiling (what the cap row shows) and the
reward allowance ceiling.

**The check before Raise Allowance prepares a Safe file.** The new allowance must be:

- at or below the policy's reward allowance ceiling;
- at or below In Reserve, because the adapter draws tokens already in the reserve and refuses the
  transfer otherwise (`GnosisVoucherAdapter.sol` 203-218);
- not the maximum value, which the adapter refuses as unlimited (204).

When a check fails, the dialog says which one. Both ceilings stay monitored policy, not onchain
limits, as the type already says.

**Where PRD-1598's capacity goes.** On the offer's standing-approval row in Review Promises: used
and remaining capacity, the per-buyer limit and the expiry, as PRD-1598 asks. It is not a reserve
number.

## 4. Home's badge

**Today.** The badge is computed in
`packages/client/src/views/Home/CommitmentsSheet/Launcher.tsx` 9-28: the inbox's act count plus
To confirm. The sheet adds each booking's Needs you to its rows, and counts its waiting rows (built
from pending-claim reads), only while it is open (`CommitmentsSheet/index.tsx` 91-103 and 132-143).
A member whose deposit or split waits on them sees no badge on Home.

**Rule.** Home's badge counts a booking exactly when its row would say Needs you:
`bookingNeedsYou` (`serviceBookingStage.ts` 165-170), meaning a stage in `NEEDS_YOU` or a recovery
act of the member's. With section 1's change, Ready to Close counts only once the promise is
ReadyForConfirmation. One question and one answer wherever the booking appears, including settled
bookings that still have a recovery act.

**What it needs.** The change lands in `Launcher.tsx`. The booking reads and the waiting
(pre-acceptance) reads run on Home, not only when the sheet opens:

- **Bounded to the member:** their own pending requests, and bookings where they are the
  counterparty or none is set yet. Not pool-wide queues.
- **Shared with the cache** the sheet and the promise page use, keyed the same way across mounts.
- **No timed polling from Home,** only refresh on focus.

This keeps the pre-acceptance stages in the badge too, such as Request Not Sent, Terms Changed and,
after PRD-1599, Raise Your Allowance.

## Ruling (5 December 2026)

Afo accepted all six:

1. Report Visit uses Add and Send (`attachEvidence` with a visit-report payload, then
   `submitForConfirmation`) from the steward's account, with no new contract write.
2. Any steward of the promise's pool may report a visit, not only the offer's creator. For an Offer
   that is the provider garden's pool. The chain allows both.
3. Confirm Your Visit shows the steward's report and starts the split from it.
4. Hub days are undated passes. Report Visit is offered on every started booking, and the report
   records the day of the visit. (Revised on 5 December 2026: the note first proposed the
   promise's due date, which turned out to be the promise's deadline.)
5. The issuer's reserve policy is published with PRD-1100's approval evidence and pinned in the
   voucher route, and Raise Allowance stays within its limits.
6. Home's badge uses `bookingNeedsYou`, with the member's own reads running on Home.

Review on PR #1941 (6 December 2026) added the precise rules in sections 1 to 4. These are the
Ready to Close gate, the payload and `visit` shape, the queue states, the Raise Allowance check and
the badge's reads. They refine the six rulings without changing any of them.

## Build issues

| Linear | Work | Surfaces | Tier |
|---|---|---|---|
| PRD-1668 | Live Report Visit through Add and Send, with Send for Confirmation and Propose Return in the queue | Shared, Admin | Critical: sends a transaction |
| PRD-1669 | Visit and report reads in the live console, the `visit` shape, and the Report Due queue state | Shared, Admin | Sensitive |
| PRD-1670 | Confirm Your Visit shows the report and starts the split from it, and Ready to Close waits for ReadyForConfirmation (after PRD-1669) | Client, Shared | Sensitive |
| PRD-1671 | Live reserve read, and Raise Allowance within the published policy's limits | Shared, Admin | Critical: prepares a Safe file |
| PRD-1672 | Home's badge counts bookings that need the member | Client, Shared | Sensitive |
