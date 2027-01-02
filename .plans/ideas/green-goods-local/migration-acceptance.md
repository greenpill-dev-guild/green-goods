# V3 migration: acceptance matrix and synthetic fixture

**Status: designed, nothing run.** No fixture has been built, no record has been moved and no gate has passed. [PRD-1819](https://linear.app/green-goods/issue/PRD-1819) tracks this design. It adds no product decision and no schema: where the plan is silent, a row says "unknown".

Very little of a garden's V2 data moves. The plan has two separate events, and neither copies a garden's history:

| Event | What happens | Gate |
|---|---|---|
| **Update** | A member of today's App takes the release that adds local operation. Everything stays at the same address, in the same stores (D82) | [E44 / J6](eval.md#checkpoint-carried-from-the-16-december-codex-draft), on the release build |
| **Import** | A steward or owner brings an existing garden local. One connected read takes its public roles, its Actions and the current assessment, and writes an onchain record of the local identifier (D38, D47) | [E31](eval.md#function-gates), slice 7, tasks C8 and C11 |

Getting a garden or a person back is neither event. Those paths have [their own table](#getting-back-in-and-changing-who-signs), because each one needs a different proof.

D-numbers are in the [decision log](spec.md#decisions). The import rules come from steps [C8 and C11](plan.todo.md#function-blocks) and gate [E31](eval.md#function-gates).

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
| The importer's authority | Steward or owner Hat of an EOA or ERC-1271 account | Transfers, as proof inside the first member list | Signed challenge: nonce, audience, expiry, garden, chain, and the key of the device that will sign the first list. Role checked fresh (R8) | The importer confirms the garden and account shown |
| Passkey and its account | `greengoods_credential`, `greengoods_rp_id`, `greengoods_username`, `greengoods_smart_account_address`, `greengoods_passkey_account_profile`, `greengoods_passkey_profile_accounts`; `Gardener.passkeyCredentialId` | V2 only | None. No credential ID enters a member list, and a passkey enrolls no device | The member signs in after the update and sees the same address |
| Email or wallet account | `greengoods_openfort_account`, `greengoods_embedded_address`; `greengoods_wallet_address` | V2 only | None | As above |
| How the member is signed in | `greengoods_auth_mode`, `greengoods_signed_out`, `greengoods_sign_out_revision`, `greengoods_last_account` | V2 only | None | A signed-in member stays signed in the same way. A signed-out one stays signed out |
| Local device keys | None in V2 | Manual: made on the device, never carried from V2 | A key pair for each garden, and a member-list entry once paired | Nobody is enrolled by taking the update |
| Ways to recover | The passkey provider's sync, for the V2 account only | V2 only | A second device, or the steward (D71, D133). There is no written code | The member is not told that an account recovery brings back a journal |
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
| Garden | `Garden.id`, `chainId` | Transfers, as a reference | Named in the challenge and the observation. The local identifier is a different value: the hash of the first member list | The second steward's device finds the record, and that steward joins by pairing. No second garden is made |
| Attestation UID, Action id, file CID | `EASGardenAssessment.id`, `Action.id`, CIDs | Transfers, for imported records only | Source reference on the imported record | Each file matches its CID before the importer signs |
| Queue identifiers | `client_work_id_mappings`, `client_commitment_id_mappings`, `client_series_id_mappings` | V2 only | None | Sending the same V2 job again still finds the first result |
| The import's onchain record | None. The import creates it | Manual: the importer sends it | An attestation under a new schema with no resolver (D55), naming the local identifier | The importer knows it is public and that going back does not remove it |
| One person in two Offline Gardens | None shared | Unsupported as a shared identifier (D123) | A separate member, keys and certificate in each garden | Neither garden can tell. Only the person links them, with a public account |
| One account in two gardens that use accounts | Account address | V2 only | None. For these gardens D151 replaces D123: both can tell, and that is accepted | Seeing the same account in both is not a failure. Whether the App asks first is open (O33) |

### Access

| Item | V2 source | Class | V3 target | A person checks |
|---|---|---|---|---|
| What an onchain role permits | Hats roles, read from the chain | V2 only | None. A local role is granted separately | The member can do the same things in V2 before and after |
| Reading local records | None | Manual | Membership, plus being a named recipient of the file | The steward opens earlier local work for a new member by choice (D153) |
| Removing someone | `GardenRoleEvent.action` of `REVOKED` | Manual, in both places | A new member-list version | The steward removes the Hat and the device. Neither removes the other |
| Who signs the member list | None | Manual | Active signer, then a second controller before real data (D18). An owner can take over an imported garden (D51, D52) | The garden names both people |

## Ownership and access rule

Role, account association, content key and protocol permission are [four separate records](identity-role-mapping.md). Neither event may turn one into another. For each person, compare these tuples before and after:

`(person, account or device, garden, capability, record that grants it)`

- **Update:** the two sets are equal.
- **Import:** every V2 tuple is unchanged. The only new local tuples belong to the importing steward. Each later one names the pairing and member-list version that granted it.
- **Either:** a tuple with no granting record fails the run, even if nobody used it.
- An imported record is signed by the importer **as importer**. Its author never changes.
- A person removed onchain before the import gets nothing locally.
- **Owner takeover:** every member, role and record tuple is unchanged. Only the right to sign the member list moves, to the owner's device.

## Getting back in, and changing who signs

These six paths are easy to confuse. A pass on one proves nothing about another.

| Path | Who acts | Uses the chain | What comes back | Rule | Gate |
|---|---|---|---|---|---|
| A member's second device | The member | No | The journal as it stood when the two devices last met | D71, D133, 5.4 | E15 |
| A member with no device left | The steward admits them again | No | Their place and the garden's shared records. They approve sharing only for records made afterward | D53, 5.4 | E15 |
| A steward's second device, or the second controller's | That person | No | The garden's records, with the missing interval named. That device signs from then on | D80, 5.2, 5.3 | E15 |
| Owner takeover, imported garden only | An owner, who first gets the list from any member's device | Yes, a replacement record | Members, roles and records stay. The previous signer stays a member and no longer signs | D51, D52, C8 | E31 |
| Owner starts again, when no device can give the list | An owner | Yes, a replacement record | Nothing. It is a new garden. Old devices keep their records and join only by pairing | D52, C8 | E31 |
| A V2 account | The passkey provider | No | The account address. No local journal, key or place in a garden | [Passkey table](identity-role-mapping.md#what-the-existing-passkey-does) | M19 (c) here. E24 covers the passkey only as a lock |

## Synthetic fixture

This is a design for a later test-only package. It uses invented people, labels such as `gardener-a`, generated images and a stubbed chain and file gateway. It holds no private key: a test makes throwaway device keys in memory. It never uses pilot data, a person's device, a live chain, funds or a hosted service.

It covers the Offline Garden configuration. With Certified, a Community-Owned Server and Blockchain each need their own cases, and [PRD-1823](https://linear.app/green-goods/issue/PRD-1823) follows assisted setup.

### Source and expected counts

| Source set | Synthetic rows | After the update | In the local garden after the import |
|---|---:|---:|---:|
| Gardens | 1 | 1 | 1 reference |
| Role holdings: 1 owner, 2 stewards, 1 evaluator, 3 gardeners, 1 funder | 8 | 8 | 8 observed, 1 member |
| Saved sign-ins: one for each mode in `AuthMode`, and one signed out with its passkey kept | 5 | 5 | 0 |
| Role events: the 8 grants, and `removed-a` granted then revoked | 10 | 10 | 0 |
| Actions: 2 valid, 1 in a domain not enabled | 3 | 3 | 2, with 1 refused |
| Assessments: current, earlier, one for another garden, one under another schema | 4 | 4 | 1. The last two are refused if the index offers them |
| Work: 3 approved, 1 rejected, 1 waiting | 5 | 5 | 0 |
| Approval records | 4 | 4 | 0 |
| Promises: one in each of the five open states, 1 fulfilled | 6 | 6 | 0 |
| Claims waiting | 1 | 1 | 0 |
| Balances: 1 vault share, 1 unpaid payment, 1 loan, 1 Voucher in escrow | 4 | 4 | 0 |
| `jobs`: unsent work, approval and claim, and one sent but not confirmed | 4 | 4 | 0 |
| `job_images` | 3 | 3 | 0 |
| `drafts`: one complete, one with a missing photo | 2 | 2 | 0 |
| `draft_images` | 3 | 3 | 0 |

The five open states are `OFFERED`, `REQUESTED`, `ACCEPTED`, `READY_FOR_CONFIRMATION` and `DISPUTED`. One gardener is also a steward, so eight role holdings are fewer than eight people. `steward-a` uses an EOA and `owner-a` an ERC-1271 account, both stubbed. The import's own onchain record is counted apart from these rows.

Every credential, address and sign-in value is made up for the test. No test reads a real browser profile, and a passkey is played by a virtual authenticator.

**Bad sources.** The stub offers these one at a time, on a fresh copy of the fixture. Each is refused and named before anything is signed:

- an assessment for another garden, under another schema, revoked, or not on the chain at all;
- an assessment file whose content does not match its CID, and separately the nested metrics file it names;
- an Action the registry does not hold, one whose fields differ from the registry, and one in a domain the garden has not enabled;
- a role the indexer reports and the chain does not show. It stays out of the observation.

**Takeover start.** The clean import, plus `gardener-a`, `evaluator-a` and `gardener-c` paired: four members, four local roles and five local records by three authors. `gardener-c` then goes offline. After an owner takeover the same four members, four roles and five records remain, with the same authors and digests.

**Two gardens.** M27 uses its own small set: two Offline Gardens with one person in both, and two gardens where one account holds a role in both.

### What each run compares

1. **Counts** for every row above, per garden and per account.
2. **Digests.** SHA-256 over each record in one canonical form, then over the sorted list of `(id, digest)`. Keep the field list with the result, and name any field left out, such as `lastAttemptAt`. Media is hashed by its bytes. A missing photo is recorded as missing, never as an empty file.
3. **Access tuples**, as defined above.
4. **Sends.** Every network call and every onchain write, counted by the stub in three groups: work and local records sent, lookups, and usage measurement. "Nothing is sent" in a case means the first group only. Measurement stays on (D84), and E30 checks that it carries nothing private.

Counts alone do not pass: a duplicate and a loss can cancel out.

### Failure and retry sequence

Each run fails at one cut point, rolls back, and is tried twice more. **Rolling back means the device:** its build and its stores return to the earlier state. Nothing rolls back the chain. A transaction already sent can still land, and a confirmed record stays until an owner replaces it.

| Event | Cut points |
|---|---|
| Update | U1: new files downloaded, not yet active. U2: new local store created, first open not finished. U3: partway through any upgrade of a V2 database |
| Import | I1: records read, files half checked. I2: first member list signed, no onchain record. I3: the record was asked for or sent, and is not confirmed. I4: confirmed, but completion not saved on the device |

- **First retry** fails at a different cut point. **Second retry** completes. The result must equal a clean run, apart from times, nonces and signatures. From I3 on, the signed member list survives the rollback, because the chain may already name it.
- From I3 on, the device keeps the signed list, its identifier and the transaction hash together. A retry reads the chain first, as the next table says.
- **If the second retry fails too, stop.** The person keeps using V2, whose counts, digests and access must still match the start. The screen says the event is not complete, and nothing retries on its own. If the import had already sent its record, the screen also says that the record may be onchain.
- **Fallback carrier.** When the direct link fails for local records, the sealed file carries them. It must deliver the same record ids, digests and receipt as the link. A transport saying "sent" is not the garden's signed receipt. Neither path may fall back to a hosted upload.

**What "sent" can mean at I3 and I4.** An import is complete only once its record is confirmed (D47). I3a to I3d all read "not confirmed", never "done". The plan says no more than that, so the retry column is this design's reading for C8 to settle.

| State | The device knows | Before any retry |
|---|---|---|
| I3a Asked | The list and the intent to send. The answer was lost, so there is no hash | Look for a record with this identifier. Finding none does not prove that none will land, so do not send again yet |
| I3b Pending | The list and a hash, with no receipt | Check that hash. Send nothing |
| I3c Failed | A receipt that says the transaction failed | Look for a valid record by any steward or owner. If one exists, join that garden by pairing. If none does, the person may send the same list in a new transaction |
| I3d Undone by a reorg | A receipt seen earlier that the chain no longer shows | Return to "not confirmed", even if the device had said complete. Look for the same hash in another block, then for another steward's record, before sending the same list |
| I4 Confirmed | The record is on the chain, and the device had not saved that | Save it. Send nothing |

## Test cases

Every case is **planned and unrun**. Build M1 to M5 and M18 first: they need only today's V2 stores and a stub. The import and takeover cases wait for C8. Case numbers are stable, so later cases follow M16 whatever their subject.

| Case | Do this | Passes when | Serves |
|---|---|---|---|
| M1 Baseline | Load the fixture twice from empty | Same counts and digests both times | All |
| M2 Update keeps everything | Open V2 stores with the release build, then offline, then reconnect | Every V2 row, draft and access tuple is equal. No work, approval, claim or local record is sent without the member's action, and reconnecting does not send the queue by itself. Measurement is counted apart (D84) | E44 |
| M3 Interrupted update | Run U1 to U3 with the retry sequence | No row is missing or doubled | E44 |
| M4 Going back to the earlier build | Return to the previous build after each of U1 to U3 | Queue, drafts and sign-in still open. If they cannot, the release has no rollback and the owner is told | E44 |
| M5 Sent but not confirmed | Update while a job was asked for with no hash kept, is pending, has failed, or is confirmed but not saved | Each reads as what it is. Only the failed one can be sent again, by the member. The others are checked and never sent twice | E44 |
| M6 Clean import | Import as `steward-a`. The assessment's author has no local device | Before confirming, the screen says what stops and that the record shows the account and time. Counts match the table. Every author and source reference is unchanged, and the importer signs as importer | E31 |
| M7 Interrupted import | Run I1, I2, I3a to I3d and I4 with the retry sequence | One member list with one identifier, one record that counts, and no second send while the first may land. No partial garden is shown as complete | E31 |
| M8 Replay | Repeat a finished import. Offer a different first list for the same garden to a paired and an unpaired device | The repeat changes nothing. The paired device refuses the other list and shows it, and the unpaired one accepts neither without pairing | E31 |
| M9 Same id, changed content | Resend a local record under its id with one field altered | Refused and shown. An exact repeat returns the original receipt | E47.3 |
| M10 Second steward | `steward-b` imports later. Then both stewards send at the same moment and both records land. Then an earlier record comes from an account with no Hat | The later steward finds the record and joins by pairing. In the race both records may stay onchain, since nothing makes them unique: the earlier valid one counts, and the other steward's device joins that garden by pairing. Lists are never merged. The record with no Hat is ignored | E31 |
| M11 No access by role | `gardener-b`, `funder-a` and `removed-a` ask for a local record without pairing. Then `gardener-b` pairs | All refused, and no tuple is added. After pairing, the steward's device gives `gardener-b` a role | E31, E15 |
| M12 Bad source | Offer each item in the bad-source list | Each is refused and named before anything is signed. The chain decides, and an index only finds | E31 |
| M13 Interrupted media | Cut a large sealed photo midway; duplicate and reorder its parts; then use the file carrier | Nothing is shown or acknowledged until whole and verified; both carriers give the same digest | E47.2, E19 |
| M14 Two retries fail | Fail all three attempts | The stop rule above holds, and V2 equals the baseline | E44, E31 |
| M15 Local record and the public queue | Try to add a local record to the V2 queue | Refused, with no request made | E30, E44 |
| M16 Lost signer, no chain | Restore from a second steward device that lacks the last interval, and let it take over signing. Repeat with the second controller's | New keys, the missing interval named, no extra access, and the old signer refused. No onchain record is needed or written. V2 rows are not claimed as restored | E15, slice 5 |
| M17 Importer's authority | Import with the EOA and with the contract account. Then try: no Hat, a Hat removed before the check, a wrong signature, a contract account that rejects it, a used nonce, an expired challenge, another audience, garden or chain, and a first list signed by a key the challenge does not name | Both valid accounts pass, each by its own path. Every other attempt is refused, with no list kept and nothing sent | E31 |
| M18 Sign-in survives the update | Update each of the five saved sign-ins, online and offline, through U1 to U3 | Same mode, credential and address. The signed-out device stays signed out. Nobody becomes a local member | E44 |
| M19 Device keys and recovery | (a) Update a device with no local garden. (b) Update one that already holds made-up local keys, interrupt it and go back. (c) Restore the V2 account in a second browser profile | (a) No device is enrolled and no new way to recover is claimed. (b) Same keys, same list entry, same ways to open. (c) The account returns with no journal, key or garden | E44; (b) waits for C0 and C1 |
| M20 Owner takeover | From the takeover start, `owner-a` gets the list from a member's device and replaces the record. Interrupt at I3 and I4 | Not complete until the replacement is confirmed. Members, roles, records, authors and digests are equal. `steward-a` stays a member and no longer signs | E31 |
| M21 Stale signer | After M20, `steward-a` signs a new version, and a rival from the same head. One device already holds a later version from `steward-a` that the owner never received | None is followed or merged. Each is set aside and shown, and the owner's device signs again whatever should stand | E31 |
| M22 Takeover meets an offline device | `gardener-c` gets the takeover by file, offline, then pairs again with a trusted device. Also try a takeover with no onchain record, one by a steward who is not an owner, and a second replacement that does not continue from the first | The file is held and shown, and changes nothing until that pairing, or until the device checks the record and the Hat itself. The other three are refused | E31 |
| M23 Owner has no list | `steward-a` paired nobody, or no device can give the list, so `owner-a` starts again. Open a device of the old garden | The replacement names a new garden. The old device keeps every record, says that the record now names another garden, and joins only by pairing | E31 |
| M24 Which record counts | Read a record whose writer later lost the Hat, on a device that can check the old block and on one that cannot | It counts on the first. The second shows "not yet checked" and starts no second garden without the steward's explicit choice | E31 |
| M25 After the import | A member receives the garden by file, stays offline, then connects. Change roles onchain and read again. Then block the network | Offline the observation reads "not yet checked". Connected, the signature and role are checked, and a failure is shown. The later read lists changes and replaces nothing without the steward's signature. Every block works offline | E31 |
| M26 Member's second device | Lose the phone of a member who has a second device, then of one who has none | The first gets the journal back up to the last meeting, and the rest is named as lost. The second is admitted again, loses unshared drafts, and can approve sharing only for later records | E15 |
| M27 One person, two gardens | Use two Offline Gardens, then link them by choice. Then use one account in two gardens that use accounts | In the first pair no identifier, key or certificate repeats until the person links them. In the second both gardens can tell, and the case does not fail for it | E37, E23 |

M16 and M26 support the restore drill and rehearsal B but replace neither. A browser test on a computer proves nothing about a given phone.

### What these cases cover for each gate

"Full" means that each situation the gate names has a case here. It does not mean that one has run.

| Gate | Cases | Cover | Still needed elsewhere | Where the gate is decided |
|---|---|---|---|---|
| E44 / J6 | M2 to M5, M14, M15, M18, M19 | Full | A run on the release build | Go-live, by the product owner |
| E31, existing garden | M6 to M8, M10 to M12, M14, M17, M20 to M25 | Full | The schema on a test network (C11), then a run against it | Slice 7 |
| E31, local start | None | None | The whole case: a garden with no chain | Slice 2 |
| E15 | M11, M16, M26 | Partial | Forged entries, clocks, the thirty-day limit, forks between stewards, identical bytes in App and extension | Slices 2 and 5 |
| E30 | M2 for sends, M15 | Partial | The network capture, blocked screens and error reports, on every release | Slices 1 and 2, then the release |
| E47, E19 | M9, M13 | Partial | Every other case of both, and the engine choice | Slices 3 and 4 |
| E37, E23 | M27 | Partial | Joining, leaving, role changes and settings | Slice 7 |
| E24, E26 | None | None | Passkey unlock, and fourteen idle days. M19 replaces neither | Slices 5 and 1 |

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
- [ ] I accept that the onchain record shows which account did this and when, and that stopping or going back does not remove it.
- [ ] I know that an owner of this garden can later take over signing.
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
| No V3 member list, vault, journal or import code exists on `develop` or `alpha` at 1 January 2027 | M6 to M13, M15 to M17, M19 (b) and M20 to M27 | Slices 1 to 7 |
| E26: fourteen actual idle days, not passed | Any work that depends on stored keys | C0b run |
| E47: the lab comparison is not the gate. RxDB is not installed, and its [open items](local-first-options.md#comparison-outcome) remain | M9 and M13 on the chosen engine | Slice 4, with the owner's dependency approval |
| The record encoding, member list and first vectors (C0) are not fixed | Final digests for V3 records | C0 |
| The onchain record's fields and schema (C11) are not designed or registered | M7, M8, M10 and M20 to M25 beyond a stub | C8 and C11, with the owner's go-ahead for each chain |
| The rule that picks the "current" assessment is not written down, nor whether an import can finish without an item it refused | M6, M12 | C8 |
| How many blocks make a record "confirmed", and what a device does after a reorg, are not stated | I3d in M7 and M20 | C8 and C11 |
| Whether a challenge that expires after the list is signed, and before the record confirms, needs signing again is not stated | M7, M17 | C8 |
| Which of two records in one block is the earlier, and what becomes of local records the later importer had already made, are not stated | M10 | C8 |
| How a takeover lists an owner who was not yet a member, and whether it can also settle a fork (O6), are not stated | M20 | C8 and C0 |
| When a device first makes its signing keys is not stated. Only the journal's own key is tied to the first entry (D71) | M19 | C0 |
| Whether an imported Offline Garden counts as one that "uses accounts" (D151), and whether the App still asks first (D138), are open | M27 | The owner (O33) |
| What an unfinished V2 promise, payment or Voucher means for a garden once it is local is not stated | The checklist's promise and payment lines | The owner |
| How an old V2 record links to a later local or published one (O16) | Old work and repeated promises | C6 |
| Whether the earlier build can open V2 stores after the update | Any rollback promise | M4, when it first runs |
| E44 runs on the release build, after the build returns to `develop` (D203) | The E44 verdict | Go-live |

The 3 January target is [implementation only](plan.todo.md#development-orchestration). It does not mean that seven slices are delivered or that a gate has passed. An E44 update check has been proposed for 6 January. That date is not in this plan, and a check that early could only rehearse M1 to M5 and M18 against a candidate build. It could not pass E44.
