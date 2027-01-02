# V3 migration: acceptance matrix and synthetic fixture

**Status: designed, nothing run.** No fixture has been built, no record has been moved and no gate has passed. [PRD-1819](https://linear.app/green-goods/issue/PRD-1819) tracks this design. It adds no product decision and no schema: where the plan is silent, a row says "unknown".

Very little of a garden's V2 data moves. The plan has two separate events, and neither copies a garden's history:

| Event | What happens | Gate |
|---|---|---|
| **Update** | A member of today's App takes the release that adds local operation. Everything stays at the same address, in the same stores (D82) | [E44 / J6](eval.md#checkpoint-carried-from-the-16-december-codex-draft), on the release build |
| **Import** | A steward or owner brings an existing garden local. One connected read takes its public roles, its Actions and the current assessment, and writes one onchain record of the local identifier (D38, D47) | [E31](eval.md#function-gates), slice 7, tasks C8 and C11 |

Recovery from a second device (slice 5, E15 and E24) is a third path. It restores local V3 records and never V2 ones.

## How to read the matrix

- **Transfers:** the plan carries it into a local garden, as an imported record or an observation.
- **V2 only:** it stays where it is, readable and usable through today's screens.
- **Manual:** a named person has to act. Software may list the work and never does it for them.
- **Unknown:** the plan does not say. Treat it as not carried until someone decides.

Source fields are in today's code: entities in `packages/indexer/schema.graphql`, types in `packages/shared/src/types/`, and the browser databases `green-goods-job-queue` and `green-goods-drafts` in `packages/shared/src/modules/job-queue/`. Work, approvals and assessments are attestations read through `packages/shared/src/modules/data/eas.ts`, and the indexer does not hold them. **Every target is a planned record**, named in [minimum proposed records](identity-role-mapping.md#minimum-proposed-records) or [C8](plan.todo.md#function-blocks). None has a schema or code yet.

## Matrix

### Accounts and membership

| Item | V2 source | Class | V3 target | A person checks |
|---|---|---|---|---|
| Public roles | `Garden.owners`, `operators`, `evaluators`, `gardeners`, `funders`, `communities`; `GardenRoleEvent` | Transfers, as an observation that makes nobody a member | Protocol authority observation: account, garden, chain, Hat, block, time | The steward compares the six lists with the chain at the named block |
| Local membership | None. A Hat is not membership | Manual | Member and member-list entry, added by pairing | The steward confirms each person face to face, then gives the role |
| The importer's authority | Steward or owner Hat of an EOA or ERC-1271 account | Transfers, as proof inside the first member list | Signed challenge: nonce, audience, expiry, garden, chain, device key | The importer confirms the garden and account shown |
| Passkey, wallet or email account | `greengoods_credential` and `greengoods_auth_mode` in browser storage; `Gardener.passkeyCredentialId` | V2 only | None. No credential ID enters a member list, and a passkey enrolls no device | The member still signs in after the update |
| Link between a member and their account | `Gardener.id` | Unknown until C6 | Account association | The member agrees to any link; nobody infers one |
| Join request not yet answered | Agent service, `garden-join-requests.ts` | Manual | A new local request (F6) | The steward answers the old one in V2, or asks the person to pair |
| Joined and role-since dates | `GardenMemberHistory` | V2 only | None | No screen shows the pairing date as the joining date |

### Historical records and media

| Item | V2 source | Class | V3 target | A person checks |
|---|---|---|---|---|
| Actions | `Action.id`, `title`, `instructions`, `media`, `domain`, `startTime`, `endTime` | Transfers | Imported record: registry entry, author's account, block, importer's signature | The steward reads the list; an Action in a domain the garden has not enabled is refused |
| Current assessment | `EASGardenAssessment.id`, `assessmentConfigCID` and the nested metrics file it names | Transfers | Imported record: attestation UID, author's account, block, importer's signature | The steward confirms it is the current one. The author stays the original author |
| Earlier assessments | Same schemas | V2 only | None | None |
| Work, approvals and their media | `Work.id`, `metadata`, `media`; `WorkApproval.workUID`, `approved`, `reviewNotesCID` | V2 only. "No work history is read" (E31) | None | The steward is told before confirming that past work stays in V2 |
| An old work report wanted in the local garden | As above | Unknown (O16, D75) | None designed | Nobody retypes it as new work: that would count it twice |
| Unsent work and approvals | `jobs`, `job_images`; `Job.payload`, `synced`, `userAddress`, `chainId` | V2 only. They stay in the public upload queue | None, and local records never enter that queue (E30) | The member sends or discards each one |
| Work drafts and photos | `drafts`, `draft_images`, `active_drafts`; `DraftImage.contentHash` | V2 only | None. A draft does not become a journal entry by itself | The member opens each draft after the update |
| Sent but not confirmed | `WorkUploadCheckpoint.broadcast`, `broadcastPending`; `green-goods-transaction-batches` | V2 only | None | The saved hash is checked before anything is sent again |

### Open promises

| Item | V2 source | Class | V3 target | A person checks |
|---|---|---|---|---|
| Open Offers and Requests | `Commitment.state` of `OFFERED` or `REQUESTED`; `CommitmentSeries` | V2 only. The import does not read them | None | The steward decides for each: let it finish, or cancel it in V2 |
| Promises under way | `Commitment.state` of `ACCEPTED`, `READY_FOR_CONFIRMATION` or `DISPUTED`; `counterparty`, `confirmers`, `confirmationThreshold`, `dueDate` | V2 only | None | Both sides agree where it finishes. The V2 confirmers do not change |
| Claims waiting for an answer | `CommitmentClaimRequest.state` | V2 only | None | The steward answers in V2 |
| The same promise made again locally | `Commitment.id` | Unknown. No link field is planned | None | Refuse it: two copies could be fulfilled, or rewarded, twice |
| A member's own Request, open joining, certificates, pool exchange, member-issued Vouchers | Today's screens | Unsupported in a local garden (D119, D120, D139, D142, D143) | None | The import screen names what stops: open joining, certificates and a member's own Request |

### Balances

No balance moves, and a local number never stands for money held.

| Item | V2 source | Class | V3 target | A person checks |
|---|---|---|---|---|
| Endowment shares | `VaultDeposit.shares`, `GardenVault` | V2 only | At most a last-known figure with its time (D40) | The depositor sees the same shares in V2 |
| Cookie Jar balance | `CookieJar.balance`, read from the chain | V2 only | As above | The steward compares with the chain |
| Payments owed | `Disbursement`, `ContributorPayout.amount` | V2 only | None. An Intention records a new request, not an old debt | The steward lists unpaid rows before the import |
| Loans | `Loan.principal`, `repaidAmount` | V2 only | None | Borrower and steward agree on the amount outstanding |
| Onchain Vouchers, held or in escrow | Token balance; `VoucherRedemption.escrowedUnits`, `VoucherServiceCustody` | V2 only | The garden's own book (D74) starts separately | Nobody credits an onchain balance to the local book. Whether that is ever allowed is unknown |
| Certificates and badges | `HypercertClaim.units`, `GreenWillBadgeOwnership` | V2 only | None | None |

### Identifiers

| Item | V2 source | Class | V3 target | A person checks |
|---|---|---|---|---|
| Garden | `Garden.id`, `chainId` | Transfers, as a reference | Named in the challenge and the observation. The local identifier is a different value: the hash of the first member list | The second steward's device finds the record and joins, and makes no second garden |
| Attestation UID, Action id, file CID | `EASGardenAssessment.id`, `Action.id`, CIDs | Transfers, for imported records only | Source reference on the imported record | Each file matches its CID before the importer signs |
| Queue identifiers | `client_work_id_mappings`, `client_commitment_id_mappings`, `client_series_id_mappings` | V2 only | None | Sending the same V2 job again still finds the first result |
| One person in two gardens | Account address | Unsupported as a shared identifier (D123) | A separate member in each garden | No screen shows one garden that a member belongs to another |

### Access

| Item | V2 source | Class | V3 target | A person checks |
|---|---|---|---|---|
| What an onchain role permits | Hats roles, read from the chain | V2 only | None. A local role is granted separately | The member can do the same things in V2 before and after |
| Reading local records | None | Manual | Membership, plus being a named recipient of the file | The steward opens earlier local work for a new member by choice (D153) |
| Removing someone | `GardenRoleEvent.action` of `REVOKED` | Manual, in both places | A new member-list version | The steward removes the Hat and the device. Neither removes the other |
| Who signs the member list | None | Manual | Active signer, then a second controller before real data (D18) | The garden names both people |

## Ownership and access rule

Role, account association, content key and protocol permission are [four separate records](identity-role-mapping.md). Neither event may turn one into another. For each person, compare these tuples before and after:

`(person, account or device, garden, capability, record that grants it)`

- **Update:** the two sets are equal.
- **Import:** every V2 tuple is unchanged. The only new local tuples belong to the importing steward. Each later one names the pairing and member-list version that granted it.
- **Either:** a tuple with no granting record fails the run, even if nobody used it.
- An imported record is signed by the importer **as importer**. Its author never changes.
- A person removed onchain before the import gets nothing locally.

## Synthetic fixture

This is a design for a later test-only package. It uses invented people, labels such as `gardener-a`, generated images and a stubbed chain and file gateway. It holds no private key: a test makes throwaway device keys in memory. It never uses pilot data, a person's device, a live chain, funds or a hosted service.

It covers the Offline Garden configuration. With Certified, a Community-Owned Server and Blockchain each need their own cases, and [PRD-1823](https://linear.app/green-goods/issue/PRD-1823) follows assisted setup.

### Source and expected counts

| Source set | Synthetic rows | After the update | In the local garden after the import |
|---|---:|---:|---:|
| Gardens | 1 | 1 | 1 reference |
| Role holdings: 1 owner, 2 stewards, 1 evaluator, 3 gardeners, 1 funder | 8 | 8 | 8 observed, 1 member |
| Role events: the 8 grants, and `removed-a` granted then revoked | 10 | 10 | 0 |
| Actions: 2 valid, 1 in a domain not enabled | 3 | 3 | 2, with 1 refused |
| Assessments: current, earlier, one for another garden, one under another schema | 4 | 4 | 1. The 2 bad ones are refused if the index offers them |
| Work: 3 approved, 1 rejected, 1 waiting | 5 | 5 | 0 |
| Approval records | 4 | 4 | 0 |
| Promises: one in each of the five open states, 1 fulfilled | 6 | 6 | 0 |
| Claims waiting | 1 | 1 | 0 |
| Balances: 1 vault share, 1 unpaid payment, 1 loan, 1 Voucher in escrow | 4 | 4 | 0 |
| `jobs`: unsent work, approval and claim, and one sent but not confirmed | 4 | 4 | 0 |
| `job_images` | 3 | 3 | 0 |
| `drafts`: one complete, one with a missing photo | 2 | 2 | 0 |
| `draft_images` | 3 | 3 | 0 |

The five open states are `OFFERED`, `REQUESTED`, `ACCEPTED`, `READY_FOR_CONFIRMATION` and `DISPUTED`. One gardener is also a steward, so eight role holdings are fewer than eight people.

### What each run compares

1. **Counts** for every row above, per garden and per account.
2. **Digests.** SHA-256 over each record in one canonical form, then over the sorted list of `(id, digest)`. Keep the field list with the result, and name any field left out, such as `lastAttemptAt`. Media is hashed by its bytes. A missing photo is recorded as missing, never as an empty file.
3. **Access tuples**, as defined above.
4. **Sends.** Every network call and every onchain write, counted by the stub.

Counts alone do not pass: a duplicate and a loss can cancel out.

### Failure and retry sequence

Each run fails at one cut point, rolls back, and is tried twice more.

| Event | Cut points |
|---|---|
| Update | U1: new files downloaded, not yet active. U2: new local store created, first open not finished. U3: partway through any upgrade of a V2 database |
| Import | I1: records read, files half checked. I2: first member list signed, no onchain record. I3: onchain record sent, not confirmed. I4: confirmed, but completion not saved on the device |

- **First retry** fails at a different cut point. **Second retry** completes. The result must equal a clean run, apart from times, nonces and signatures. From I3 on, the signed member list survives the rollback, because the onchain record already names it.
- At I3 and I4 a retry looks for the existing record first. It never writes a second one.
- **If the second retry fails too, stop.** The person keeps using V2, whose counts, digests and access must still match the start. The screen says the event is not complete, and nothing retries on its own.
- **Fallback carrier.** When the direct link fails for local records, the sealed file carries them. It must deliver the same record ids, digests and receipt as the link. A transport saying "sent" is not the garden's signed receipt. Neither path may fall back to a hosted upload.

## Test cases

Every case is **planned and unrun**. Build M1 to M4 first: they need only today's V2 stores and a stub. The import cases wait for C8.

| Case | Do this | Passes when | Serves |
|---|---|---|---|
| M1 Baseline | Load the fixture twice from empty | Same counts and digests both times | All |
| M2 Update keeps everything | Open V2 stores with the release build, then offline | Every V2 row, draft and access tuple is equal, and nothing is sent without the member's action | E44 |
| M3 Interrupted update | Run U1 to U3 with the retry sequence | No row is missing or doubled | E44 |
| M4 Going back to the earlier build | Return to the previous build after each of U1 to U3 | Queue and drafts still open. If they cannot, the release has no rollback and the owner is told | E44 |
| M5 Sent but not confirmed | Update while a job holds a transaction hash | The hash is checked, and there is no second send | E44 |
| M6 Clean import | Import as `steward-a` | Counts match the table; every author and source reference is unchanged | E31 |
| M7 Interrupted import | Run I1 to I4 with the retry sequence | One member list, one onchain record, no partial garden shown as complete | E31 |
| M8 Replay | Repeat a finished import. Reuse an old challenge, and one for another garden | The repeat changes nothing. Both challenges are refused | E31 |
| M9 Same id, changed content | Resend a local record under its id with one field altered | Refused and shown. An exact repeat returns the original receipt | E47.3 |
| M10 Second steward | `steward-b` imports later, then at the same moment | One garden. The later steward joins by pairing | E31 |
| M11 No access by role | `gardener-b`, `funder-a` and `removed-a` ask for a local record without pairing | All refused, and no tuple is added | E31, E15 |
| M12 Bad source | Return an altered file, a foreign assessment and an unknown Action | Each is refused and named before anything is signed | E31 |
| M13 Interrupted media | Cut a large sealed photo midway; duplicate and reorder its parts; then use the file carrier | Nothing is shown or acknowledged until whole and verified; both carriers give the same digest | E47.2, E19 |
| M14 Two retries fail | Fail all three attempts | The stop rule above holds, and V2 equals the baseline | E44, E31 |
| M15 Local record and the public queue | Try to add a local record to the V2 queue | Refused, with no request made | E30 |
| M16 Lost device after an import | Restore from a second steward device that lacks the last interval | New keys, the missing interval named, no extra access. V2 rows are not claimed as restored | E15, slice 5 |

M16 supports the restore drill and rehearsal B but replaces neither. A browser test on a computer proves nothing about a given phone.

## Steward decision checklist

Answer these before confirming an import. One "no" or "not sure" means wait, and V2 keeps working.

- [ ] This is the right garden, chain and account, and I hold its steward or owner role.
- [ ] No other steward has already brought it local.
- [ ] I have read what stops: open joining, certificates and a member's own Request.
- [ ] I know that past work, promises and balances stay in V2.
- [ ] Each open promise has a person and a place where it will finish.
- [ ] Unpaid payments, loans and Vouchers in escrow are listed, with someone responsible for each.
- [ ] Members have sent or discarded their unsent work.
- [ ] The role list is right, and I know who will pair, in what order.
- [ ] A second controller is named and will pair before real records are added.
- [ ] I accept that the onchain record shows which account did this and when.
- [ ] I know who to contact, and what to do if it stops halfway.

| Responsibility | Who |
|---|---|
| Support contact shown to the steward | `[SUPPORT CONTACT: not assigned]` |
| Owner of the support contact | `[NAME: not assigned]`. The product owner assigns it before any real garden imports |
| Go or no-go for one garden | That garden's steward, with its second controller |
| Go-live and the E44 verdict | The product owner |

## Blockers and open questions

| Blocker | Holds | Who settles it |
|---|---|---|
| No V3 member list, vault, journal or import code exists on `develop` or `alpha` at 1 January 2027 | M6 to M13, M15 and M16 | Slices 1 to 7 |
| E26: fourteen actual idle days, not passed | Any work that depends on stored keys | C0b run |
| E47: the lab comparison is not the gate. RxDB is not installed, and its [open items](local-first-options.md#comparison-outcome) remain | M9 and M13 on the chosen engine | Slice 4, with the owner's dependency approval |
| The record encoding, member list and first vectors (C0) are not fixed | Final digests for V3 records | C0 |
| The onchain record's fields and schema (C11) are not designed or registered | M7, M8 and M10 beyond a stub | C8 and C11, with the owner's go-ahead for each chain |
| The rule that picks the "current" assessment is not written down | M6 | C8 |
| What an unfinished V2 promise, payment or Voucher means for a garden once it is local is not stated | The checklist's promise and payment lines | The owner |
| How an old V2 record links to a later local or published one (O16) | Old work and repeated promises | C6 |
| Whether the earlier build can open V2 stores after the update | Any rollback promise | M4, when it first runs |
| E44 runs on the release build, after the build returns to `develop` (D203) | The E44 verdict | Go-live |

The 3 January target is [implementation only](plan.todo.md#development-orchestration). It does not mean that seven slices are delivered or that a gate has passed. An E44 update check has been proposed for 6 January. That date is not in this plan, and a check that early could only rehearse M1 to M5 against a candidate build. It could not pass E44.
