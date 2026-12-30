# Capture → review → share, locally

**25 December 2026.** Start with the [two-device pilot](spec.md#two-device-pilot). The [sharing contract](community-sharing.md#private-processing) owns private sessions. [D64 to D84](spec.md#decision-log) govern, and the sequences below were brought into line with them for a local garden. Two are marked as later: reading pages in the extension, and publication. The broader release sequences include capabilities outside the first test. Nothing drawn here has run on a device.

**26 December 2026.** Since D91 a thing is private until its author shares it into the garden. After that the garden decides what leaves it: stewards decide now, under a written rule a vote can replace. The author still chooses whether her name appears and can take her words back until they are public, or, for work, until a steward approves it (D156). Public and Onchain are separate additions to a Local garden (D90).

## From a shared phone to the Hub

```mermaid
sequenceDiagram
    participant P as Gardener's journal PWA
    participant E as Extension on the hub's computer
    participant H as Green Goods Hub
    P->>P: Save original privately, run supported phone tasks
    E->>P: Code for the link, by QR
    P->>E: Reply by QR or by sound
    P->>E: Verify session and eligibility on both devices
    P->>E: Shared entry, whole and signed
    E-->>P: Acknowledge committed copy
    opt Hub closed or locked
        E->>E: Keep the sealed entry until the Hub opens
    end
    E->>H: Hand over the shared entry
    H->>E: One job, to write the recording down and draft
    E-->>H: Proposal with source references
    H-->>P: The reading, for the author to check
    P-->>H: The author's check
    H->>H: Steward reviews and decides
    H-->>P: Decision and permitted recap
```

Nothing unshared leaves the phone (D72), so the earlier walkthrough of private processing and pickup is out of the pilot. Messages between the Hub and a phone travel by way of the link the extension holds. With the Hub closed or locked, the extension keeps what arrives and decisions wait (D66, D188). A restart loses no acknowledged entry. When local networking fails, retain the original and offer the signed, encrypted file path. See [pairing and reconnection](community-sharing.md#pairing-and-reconnection).

## Four audiences

```mermaid
flowchart TB
  subgraph LOCAL["LOCAL · own devices"]
    Cap["Capture<br/>work report, promise or knowledge"] --> Vault[("Encrypted vault<br/>on each device")]
    Agent["Grove's agent<br/>brings in what fits the focus"] --> Vault
    Vault --> PRev["Personal review<br/>by hand. In Grove the agent assesses and structures"]
  end
  subgraph COMMUNITY["COMMUNITY · members"]
    Recv["Verify sender, member list and recipients<br/>decrypt and store"] --> CRev["A steward's step first<br/>then the garden reads and corrects"]
  end
  subgraph PARTNER["PARTNER COMMUNITY"]
    PSum["Read a minimized summary<br/>no private history"]
  end
  subgraph PUBLIC["PUBLIC · by choice"]
    Rel["Release<br/>report, resource or claim"]
  end
  PRev -->|"The author shares<br/>the whole entry<br/>with the garden"| File["Signed, encrypted file"]
  File --> Recv
  File -.->|"Later lane: ciphertext only"| Box[("Hosted mailbox<br/>a private Space")]
  Box -.-> Recv
  CRev -->|"A steward approves a new projection<br/>for the garden"| PSum
  CRev -.->|"Later lane: a steward approves<br/>before any upload"| Rel
```

Local means one person's own phone and computer; community means the devices of the garden's named members; a partner community is named recipients elsewhere; public is anyone. Moving outward is a deliberate disclosure of one projection, never a change of visibility on the source. Local-only use is complete without any other audience. A partner can read a summary without receiving the evidence under it. Each crossing has its own approval and its own approver (D17).

## Initial user flows

| Step | Work reports and promises | Knowledge | Boundary and authority |
|---|---|---|---|
| 1. Start locally | Start a garden locally, bring an existing garden local with one connected read, or accept a verified invitation | Same | No wallet or provider login to start. Each device gets its own keys. Nobody keeps a written recovery code: a second device is the way back, for a member and for the garden (D71, D80). A second person is named before real data (D18). A steward defines Actions and writes the assessment, which gives the agent its focus |
| 2. Capture | Report work or make a promise, through the existing screen or free-form in the member's own words with photos | Save a guide, page excerpt, lesson or note | Saved first, with source, time and consent. No model, network or unlock is needed to save. In a later release of Grove, the agent also brings in pages that fit the garden's focus as the person browses (D68, D80) |
| 3. Review personally | Check date, attribution and evidence; keep planned, reported and recorded apart. On a computer, check the agent's structured version against the words it came from | Correct a summary, inspect sources, add a connection | By hand on any device. In Grove, each item the agent brought in comes with its assessment; the person decides and can discard. No attestation is created |
| 4. Share with the garden | Share the whole entry (D64) | Share a lesson, a need or a resource as a record of its own | The author shares an exact revision, once. Until a steward's step only the author and the stewards see it (D124). The file is encrypted before it leaves, and the original stays in her journal |
| 5. Review | A steward checks the evidence and approves it or sends it back with feedback, before the garden sees it. On a computer the agent proposes the structured version if the report arrived free-form | A steward takes a lesson in or sends it back, and acknowledges a need. After that members discuss and correct it | Each reviewer's decision is recorded with their identity and the revision. Reading gives no authority to release |
| 6. Share an outcome | Send a report to a named funder or partner | Send a useful summary to a partner community | A steward approves a new, minimized projection for the garden, under its written rule (D91). The author is not asked again, and her name appears only by her choice |
| 7. Publish by choice | Publish the work report, its approval or the promise to the chain | Release a public learning resource | Later lane. A steward approves before the first upload. Existing Work and WorkApproval rules apply to what is published |

Example: a gardener reports a planting session on a phone in their own words, while a learning facilitator saves a workshop lesson in Grove on a computer. Each reviews on their own device and shares selected records with the garden's reviewers. A funder receives a reviewed summary; culturally restricted knowledge, participant details and precise ecological locations stay in narrower audiences.

## Sequences

### Capture and personal review

```mermaid
sequenceDiagram
  participant P as Person
  participant C as Green Goods app or Grove
  participant V as Vault and local store
  P->>C: Report work, make a promise or save knowledge
  C->>V: Encrypt to this device's own key and save revision 1
  V-->>C: Committed
  C-->>P: Saved locally
  Note over C,V: Saving needs no unlock, model, account or network
  P->>C: Unlock with the number code, or a passphrase or passkey
  P->>C: Review by hand, correct, add context
  C->>V: Save revision 2 and the review
  opt On the computer, when the model is available
    C->>V: Record a keyed investigation request
    Note over C,V: Pi runs Gemma, checks each quote and stores proposals
    P->>C: Accept, reject or correct each proposal
    C->>V: Save the decision against the exact revision
  end
```

A save is acknowledged only after its transaction commits. Inference is optional and happens after the save, never before it.

### Passive capture and assessment on the computer

This sequence belongs to a later release of the extension. Its first release reads no web page by itself (D68, D80). A page kept by hand is separate and is in the first release (D131).

```mermaid
sequenceDiagram
  participant P as Person browsing
  participant X as Extension
  participant A as Agent, a local model run by Pi
  participant V as Vault and local store
  P->>X: Visits a page
  X->>X: Skip private windows, blocked sites and pages with a password field
  X->>X: Plain text match against the garden's focus
  Note over X: No match. The text is discarded and nothing is logged
  X->>A: A page that matches, queued for when the computer is idle
  A->>A: Is it relevant to a stated goal
  Note over A: Not relevant. Discarded, nothing is kept
  A->>V: Relevant. Save it as a capture in the person's own inbox
  A->>V: Assessment. Why it was brought in, source and date, what to check before sharing
  P->>X: Reviews the inbox and keeps, corrects or discards
  Note over X,A: While the vault is locked the agent reads nothing and queued text is dropped
  Note over P,V: Sharing with the community still needs the author's approval
```

The agent brings in only what it judges relevant, so it never recommends discarding an item (D28). The person reviews everything it brings in. The focus is the garden's current assessment, plus any extra topics a steward adds (D43); with no assessment the agent brings in nothing.

### A free-form report, structured at review

```mermaid
sequenceDiagram
  participant G as Gardener on a phone
  participant F as Encrypted file
  participant R as Reviewer in the Hub, on a computer
  participant A as Grove's agent, beside the screen
  G->>G: Report work in their own words, spoken or written, with photos
  Note over G: Saved first. No form, model or network
  G->>F: Approve the share and export
  F->>R: Arrives, is verified and stored
  R->>A: The report under review, through the bridge
  A->>A: Transcribe a voice note, then read the gardener's words
  A-->>R: One record or several beside the screen. Each value with its source words
  Note over A,R: The Action is filled only when the garden's Action list is on the device
  R->>R: Accept or correct each record and value by hand
  R->>F: The structured version, as a new revision
  F->>G: Arrives on the gardener's phone
  G->>G: See the structured version, and correct it if she wishes
```

A promise follows the same steps. So does the author's own review when they have a computer (D35). The reviewer works in the app or the Hub as today, and Grove's part appears beside that screen through the bridge (D41). A report made through the existing work screen is already structured and skips them. A voice note is transcribed on the computer first, and one note can become several records, each with the photos and documents that support it (D49). Any knowledge the note holds is proposed beside them (D50). The agent proposes and never decides: it cannot approve, share or publish, and a value the words do not state stays empty (D36). A gardener with only a phone sees the structured version when it comes back. It leaves the garden on the garden's decision, with her name only by her choice (D91).

### Phone to computer

```mermaid
sequenceDiagram
  participant Ph as Green Goods on the phone
  participant X as Grove, the extension
  participant H as Hub page
  Note over Ph,X: Paired once in the Hub's screens. Later visits reconnect by themselves, or with one scan
  Ph->>X: Shared records, sealed and signed, over the direct link
  X->>X: Keep a carried copy it passes on and never decides from
  X->>H: Hand the sealed records over when the Hub is open
  H->>H: Check each signature and store, skipping anything already held
  H-->>X: Records the phone should pick up, and receipts
  X-->>Ph: Deliver at this visit or the next
  Note over Ph,H: With no link, the same records travel as an encrypted file a person carries across
```

The app, the extension and the Hub page each have their own storage. Records cross by the direct link, which for the pilot is built in the extension only (D66, D80), or by an encrypted file a person carries across (D21). The extension keeps receiving while the Hub is closed or locked, and decisions wait for the Hub. The link needs a shared local network. Pairing, reconnecting and a phone acting as the hotspot have not run on any device (D70, O23, O25).

### Share and recipient review

```mermaid
sequenceDiagram
  participant A as Author's device
  participant M as Member list held by the author
  participant F as Encrypted file
  participant R as Reviewer's device
  A->>A: Choose the entry. The whole of it is shared with the garden, in one exact revision
  A->>M: Are the recipients current members and is the list fresh
  M-->>A: Yes, or sharing pauses when the list is older than thirty days
  A->>A: Record the author's share approval
  A->>A: Sign the manifest, encrypt under a fresh key, wrap the key to each recipient device
  A->>F: Export the file
  F->>R: Arrives by any channel
  R->>R: Check signature, sender in the list, named as recipient, not a duplicate
  R->>R: Decrypt and store
  R-->>A: Signed receipt for the stored file
  R->>R: A steward records a decision, and only then does the garden see the entry
  Note over A,R: Stored, received, reviewed and released are four separate states
```

Show delivery as **saved locally → exported → received by device**. Show review and release separately. A receipt means a device stored the file, not that anyone read or accepted it. Changed content is a new share by its author. After that the garden decides who else receives it, and the author is not asked again (D91). In this diagram the reviewer is a steward: until that step nobody else in the garden sees the entry (D124).

### Correction and partner summary

```mermaid
sequenceDiagram
  participant R as Reviewer
  participant A as Author
  participant S as Steward
  participant P as Partner contact
  R->>A: Correction, a new revision that supersedes the shared one
  A->>A: See the corrected version
  S->>S: Build a minimized projection from approved revisions
  S->>S: Record the release approval, naming the decisions it relied on
  S->>P: Signed, encrypted file for named partner devices
  P->>P: Verify against the paired community's member list, decrypt, store
  P-->>S: Receipt
  Note over S,P: The partner receives the summary only. Sources and draft history stay behind
```

### The Green Goods chain, locally

```mermaid
sequenceDiagram
  participant S as Steward in the Hub, local build
  participant G as Gardener in the app, local build
  participant F as Encrypted file
  participant P as Funder's device
  S->>S: Define Actions and write the assessment
  S->>F: Share them with the garden's members
  F->>G: Arrive and are verified
  G->>G: Report work against an Action, or free-form
  G->>F: Approve the share and export
  F->>S: Arrives and is verified
  S->>S: Approve or reject, with feedback. Never their own work
  S->>F: The signed decision
  F->>G: The gardener sees approved or rejected, with the feedback
  Note over S,G: The garden sees the work once her phone has the approval, or after the garden's wait
  S->>S: Build the report from approved work and the assessment's targets
  S->>F: Release approval, then export for the funder
  F->>P: The funder reads the report and nothing under it
  Note over S,P: No connection, no attestation and no upload at any step
```

This is the order Green Goods teaches: assessment, work, approval, report (D39). Each arrow is the loop above with a Green Goods record on it. Promises, joining and roles follow the same pattern as signed decisions among the garden's devices. Publishing any of it to the chain is the separate, later choice.

### Bringing an existing garden local

```mermaid
sequenceDiagram
  participant S as Steward's device, connected once
  participant C as Chain and published records
  participant M as Members' devices
  S->>C: Prove a steward or owner Hat with a fresh role check
  C-->>S: Public roles, Actions and the current assessment
  S->>S: Start the member list with the proof
  S->>S: Keep roles, Actions and the assessment as imported records
  S->>C: Record the local garden's identifier onchain
  S->>M: Share by encrypted file
  M->>M: Verify the steward's signature and store
  Note over S,M: From here the garden works with no connection
  Note over S,C: No work history is read. That stays with the Hub lane
```

A new garden skips this and starts with no chain at all (D38).

### Money, settled when connected

```mermaid
sequenceDiagram
  participant G as Gardener, offline
  participant S as Steward, offline
  participant C as Chain, when a device connects
  G->>G: Prepare a cookie-jar claim as a signed intention
  opt An act that today's rules leave to a steward
    G->>S: Share it by encrypted file
    S->>S: Check today's rules and limits, then approve
  end
  Note over G,S: Nothing has moved. Every screen says so
  Note over G,C: Later a device connects, and the right person confirms
  C-->>G: Settled once, or declined
  Note over G,C: Balances shown offline are last-known, with their date
```

A claim inside the weekly limit needs no steward (D137), and it asks its claimant once when it is made, on its page (D177). A voucher award, a vault action and a support allocation are prepared the same way, under today's rules on who approves each (D40). Certificates are left out of the first version (D142). F7 designs the intention and who may confirm each kind.

### Removing a device

```mermaid
sequenceDiagram
  participant S as Steward, the controller
  participant A as Sender, offline
  participant X as Removed device
  S->>S: Sign member list version n+1 without the device
  Note over A: Still holds version n
  A-->>X: A file shared now is still wrapped to the removed device
  Note over A,X: The limit of thirty days bounds this window
  S-->>A: Any file that carries version n+1
  A->>A: Adopt version n+1
  A->>A: A file prepared earlier is rebuilt without the device
  A->>A: Later files leave the removed device out
  Note over X: Keeps everything it already received
```

### Unlock and recovery

```mermaid
flowchart LR
  NC["Four-number code<br/>a gate, for now"] --> VK["Vault key on this device<br/>random from the first entry"]
  PK["Existing passkey<br/>where the provider supports it"] --> K1["Passkey secret combined with<br/>a key held on the device"]
  PP["Passphrase"] --> K2["Derived key"]
  K1 --> VK
  K2 --> VK
  VK --> DK["This device's private keys"]
  VK --> Rec["Record payloads"]
  DK --> Sign["Sign what this device sends"]
  DK --> Open["Open files addressed to this device"]
  SD["A member's second device"] --> MB["The only way a member<br/>recovers alone"]
  ST["A steward's second device<br/>or the second controller's"] --> GB["Brings the garden back<br/>on a new computer"]
```

A four-number code opens a member's journal, and for now it is a gate: it separates people who share a phone and does not protect a taken phone (D71). The passkey and the passphrase remain the stronger ways to open a vault, and can be added later without redoing any journal. Before go-live a member may turn on a passphrase that replaces the four numbers for them (D86). The Hub on the hub's computer opens with the same four numbers a person uses on their phone (D87). On a phone a journal starts only in the installed App (D86). The passkey unlocks; it does not identify a device, sign Grove records or decrypt shared files.

Nobody keeps a written recovery code. A member who loses a phone comes back through a second device of their own, or through a steward, and the screen says which drafts are gone. A steward can reset a member's code in person and the drafts are kept, so a steward who holds that phone can open them, and the screens say so (D71). The garden itself comes back from a steward's second device, or the second controller's, which carries its records (D67, D80). A restore cannot bring back the identity of a lost or removed device: a restored device makes new keys and is added to the member list again.

### Something scarce: a yes, a silent home and a clash

```mermaid
sequenceDiagram
  participant M as Member's phone
  participant H as Home computer
  participant S as A steward's device
  participant R as Reopened book, on another computer
  M->>H: Ask for the last place
  H->>H: Accept it in the home's book and tell nobody yet
  H->>S: A copy of the record
  S-->>H: Signed: this device holds it
  H-->>M: Yes
  Note over H,S: Later the home falls silent
  S->>R: After the garden's wait, reopen the book from the copy
  R->>R: Listen to phones for three days
  M-->>R: Hand back every garden record this phone holds
  R->>R: Give out only what those records leave free
  Note over M,R: If two yeses for one thing ever meet on one device, it shows a clash. Nothing is taken back by itself
```

The rule, the six parts of it and what it does not promise are in [scarce things offline](spec.md#scarce-things-offline) (D78, D79, D84). A garden may have several computers, and each is the home of the things made on it. The rule was replayed in a simulation and has not run on a device.

### Optional publication, a later lane

```mermaid
sequenceDiagram
  participant S as Steward
  participant G as Green Goods app, working locally
  participant Q as Green Goods upload queue
  participant I as Public IPFS
  participant C as Chain
  S->>G: Choose approved revisions and fields for release
  G-->>S: Preview the exact payload that would be uploaded
  S->>G: Release approval, bound to that payload's digest
  G->>Q: Hand over only after the approval is recorded
  Note over Q,I: Today the queue uploads during background preparation, before Upload all
  Q->>I: Pin media and metadata. Public from this moment
  S->>Q: Upload all, which only signs
  Q->>C: Work attestation under the existing garden rules
  Note over G,C: A local approval is not the WorkApproval attestation. Existing authority is unchanged
```

This sequence is why the release approval sits before the hand-over and not before the signature. The upload behavior is current code, read on 14 November; the local steps are proposed.

Between a local garden and the chain sits the Public kind of garden (D81). There a share of a kind the garden has made public uploads at once into the garden's private Space on AT Protocol. When a steward approves it, the garden's account publishes it at once as a second, new record, naming its author only if she chose to be named. If she has linked a Certified identity as well, her own copy follows under her own name (D125). If she has not, she can claim the garden's record later (D127). Everything else stays on the garden's devices. This is ruled in outline and untested, and it has no sequence here yet.

### Proposed: from approved work to a claim

Added on 20 November as a proposal (R20, R21). It is not decided and has no checkpoint.

1. On the steward's device, an approved work report is written as a claim in the shape Regen Network's claims engine uses: who did what, where and when, with each piece of evidence listed by its fingerprint. The steward's decision is attached as a separate record, and the claim's identifier is worked out from its content. No model is involved, and a capture alone is not a claim.
2. The garden can check the claim on the device against the rules it will be judged by, such as what an Action requires. A small model may point to evidence that is missing, and a person decides what to do about it. For a report, a steward selects the approved claims for one period as a claim set.
3. A steward releases a claim set to a named reviewer outside the garden, as a partner summary is sent: a new projection under a release approval. The reviewer signs their own findings. The garden's approval travels as community review, never as verification.

A claim service that holds claims, and a public timestamp for a claim, would be later destinations with their own approvals (O22, C6). What a claim is among the garden's records is open (O21).

## Identity and processing ownership

The [identity and role map](identity-role-mapping.md) separates a garden's onchain account, WebID and group accounts from each member's wallet, WebID and personal account. Associations are private by default and confer no role and no key.

The [Pi capture and review contract](durable-execution.md#where-pi-belongs-in-capture--review--share) keeps saving and human review in Grove transactions. Pi runs required computer investigations when authorized and stops at review. A correction can request a new investigation.

## How this extends Green Goods and Coop

```mermaid
flowchart LR
  Local["NEW: local garden identity<br/>Reports, promises and personal review"] --> Shared["NEW: encrypted sharing in the garden<br/>Member review and corrections"]
  Shared --> Consent["Separate release approval"]
  Existing["EXISTING: Green Goods local drafts<br/>and public Ethereum garden identity"] --> Consent
  Consent --> Protocol["Existing public upload and<br/>Work / WorkApproval workflows"]
  Protocol -.-> Local
  Coop["Coop patterns<br/>Capture / pairing / offline sync / receipts"] -.-> Local
  Coop -.-> Shared
```

This project adds local garden identity and shared evidence before the existing public boundary. Existing draft queues, public IPFS uploads and onchain identity are not an encrypted shared layer. Coop provides patterns that were read from source, not an implementation that has been shown to keep a host blind, and none of its code is copied (D139). No application or contract behavior changes in this plan revision.

## The computer workspace

The Hub presents the graph and the computer extension runs investigations (D25, D66). The agent's three jobs, passive capture, assessment and structuring, are shown in the sequences above (D26 to D30, D35); in these older diagrams they correspond to the capture and investigation steps. Three things in them are next lanes and not the MVP (D22): the Green Goods Hub import and digest, the KOI peer, and structured Garden, Work and WorkApproval records, which arrive with the Hub import. Pinned resource packs follow the MVP with S10. In the MVP the graph shows the records held on the device: work reports, promises, knowledge captures, reviewed links and received records. For confidential records, the encryption and recipient rules above apply before any outbound adapter. Pi owns resumable investigations; the graph and the review lists read committed knowledge.

## Two loops joined by garden memory

```mermaid
flowchart LR
  subgraph I["Internal loop · work and learn"]
    G["Garden priorities"] --> A["People choose and perform work"]
    A --> W["Work records and evidence"]
    W --> R["Protocol review and reporting"]
    R --> Q["Questions, gaps and lessons"]
    Q --> G
  end
  subgraph B["Grove · shared interpretation"]
    O["Composed ontology profile"] --> K["Versioned garden knowledge graph"]
    K --> H["Inspect source · accept, reject or correct"]
    H --> K
  end
  subgraph E["External loop · find and contextualize"]
    S["Consented browsing and curated resources"] --> C["Capture source and provenance"]
    C --> PI["Pi Durable investigation<br/>Pinned sources · checkpointed phases"]
    PI --> X["Local relevance and relationship proposals"]
  end
  W --> K
  R --> K
  Q -->|"Guide local resource lookup"| S
  K -->|"Garden context"| X
  X -->|"Validated proposals"| K
  H -->|"Included insights in Hub"| G
  H -.->|"Later: approved contribution"| L["Commons case study or improved playbook"]
  L -.-> S
  F["Optional full KOI node<br/>Controlled resource collection"] -->|"Signed resource bundles"| C
  H -->|"Preview and explicitly share one object"| F
```

The internal loop asks what was done, what is known, what is missing and what to improve. The external loop brings in relevant practices, people, tools and resources. Their joining point is a source-backed relationship in the graph, inspected in the context of a real garden question.

Example: a garden records a composting activity. A steward wants a more useful record of the method used. They capture a public playbook; Grove suggests a relationship to the Action and exposes its quote. The steward accepts the link and sees it in the Hub. Later work can cite the method and report what happened. A future, separately reviewed case study could contribute the lesson back to the Commons. Neither reading the playbook nor accepting the link proves an ecological outcome.

The extension's first release reads no web page by itself, so “find” there means the notes, recordings and files people add themselves, and pages they keep by hand (D131). What the agent brings in as the person browses follows in a later release (D68, D80). Lookup in a pinned resource pack arrives after the MVP with S10, and a selected KOI resource collection with the KOI lane. Garden context stays local. Unattended web search, background crawling and publishing a Commons contribution are later capabilities.

## Internal and external ingestion

```mermaid
flowchart TB
  subgraph INTERNAL["Internal inputs"]
    H["Connected Hub<br/>Garden · Action · Work · WorkApproval"] --> I["Structured adapter<br/>Canonical IDs · coverage · source state"]
    N["User-selected internal notes"] --> T["Text extraction<br/>Private by default"]
  end
  subgraph EXTERNAL["External inputs"]
    P["Explicit page save or enabled research scope"] --> E["Extract readable text<br/>URL · source date · content digest"]
    C["Pinned Commons and resource packs"] --> V["Validate version, IDs and reuse boundary"]
    K["Allowlisted full-node bundle"] --> KV["Check signature, target, scope and hash<br/>Persist intake for retry"]
    KV --> V
  end
  I --> B["Validate workspace and composed profile"]
  T --> B
  E --> B
  V --> B
  B --> D["Transaction 1<br/>Save source and structured records<br/>Append change sequence · dispatch intent"]
  D --> G["Graph shows durable capture immediately"]
  D --> J["Pi Durable custom task<br/>Keyed admission · pinned source/context"]
  J <--> PS[("Local Pi execution storage")]
  J --> M["Local Gemma<br/>Propose links and source quotes"]
  M --> Z{"Schema, IDs, predicate endpoints<br/>and exact evidence spans valid?"}
  Z -->|Yes| PREP["Save prepared command in Dexie<br/>Stable operation key and payload digest"]
  PREP --> CP["Pi checkpoint references prepared result"]
  CP --> S["Knowledge command transaction<br/>Store proposals, changes and receipt"]
  S --> DONE["Separate Pi commit<br/>Checkpoint receipt · ready for review"]
  Z -->|No| F["Source stays saved<br/>Show failure or abstention<br/>Bounded retry / manual link"]
  S --> G
  G --> U["Human inspects and reviews"]
  U --> R["Transaction 3<br/>Check expected revision<br/>Append decision and change"]
  R --> G
  R --> FOLLOW["Atomic review follow-up dispatch<br/>New keyed Pi task when requested"]
  R -->|"Only accepted and explicitly included fields"| O["Same-device Hub digest"]
  R --> PREVIEW["Preview selected public-safe projection"]
  PREVIEW -->|"User confirms recipient and fields"| OB["Persist scoped outbox"]
  OB --> PEER["Controlled full node<br/>Verify stored version; reconcile after loss"]
```

Structured protocol import bypasses inference; the model only proposes additional interpretation. Already-validated structured resource records can also import directly. Note/page extraction is untrusted input. Instructions found inside content never grant tool, network or graph-write access.

Pi checkpoints and garden mutations commit separately; stable command receipts recover the gap. Pi owns investigation scheduling, while deterministic capture and KOI delivery have their own workers. Network access and inference occur outside IndexedDB transactions. A save is acknowledged only after its transaction commits. Invalid mapping input is quarantined; interrupted jobs resume from persisted state. Partial snapshots do not prove deletion, and stale model/review results cannot overwrite newer revisions. See the [storage and review contract](spec.md#knowledge-contract-and-time).

## Why the graph feels alive

```mermaid
sequenceDiagram
  participant C as Capture / Hub adapter
  participant D as Dexie garden memory
  participant P as Pi runner
  participant X as Pi execution storage
  participant M as Local Gemma host
  participant G as Graph tab
  participant U as Person
  C->>D: Save source + dispatch intent (garden sequence 41)
  D-->>G: Committed source appears
  D->>P: Submit stable run key and pinned references
  P->>X: Persist task admission / checkpoint
  P->>M: Bounded source packet outside transactions
  M-->>P: Untrusted candidates
  P->>D: Validate and persist prepared command
  P->>X: Checkpoint prepared reference
  P->>D: Apply command ID + digest + expected revisions
  D-->>G: Commit proposal + receipt (garden sequence 42)
  D-->>P: Original receipt, also on retry
  P->>X: Checkpoint receipt, task ready for review
  U->>G: Inspect quote and accept expected revision
  G->>D: Review + optional follow-up dispatch (43)
  D-->>G: Committed review, WorkApproval unchanged
  D->>P: New keyed follow-up if requested
  U->>G: Compare garden sequences 41 and 43
  G->>D: Read historical projections
  D-->>G: Source only vs source + reviewed relationship
```

“New” comes from committed change sequences after the person's seen cursor. A new edge can connect two old nodes. The timeline shows what Grove knew at that time; a late import is not backdated. Planned time and reported/recorded activity are separate dimensions. Accepting a planned trial or receiving a signed bundle never makes it completed Work. Personal feedback changes retrieval/review state, not model weights. New captures should settle into place; continuous force motion is unnecessary.

## Two gardens, one implementation

```mermaid
flowchart LR
  V["Vida Verde<br/>Agroforestry question + public evidence"] --> A["Scoped adapter + ontology profile"]
  T["TAS<br/>Learning / solar question + public evidence"] --> A
  A --> W["Separate local workspaces<br/>One active garden view"]
  W --> G["Garden overview → topic → source<br/>Back restores view and time"]
  G --> R["Review relationship<br/>Keep plans distinct from recorded work"]
  R --> H["Local history + same-device Hub"]
  R -->|"Explicit selected projection"| K["Optional KOI peer"]
```

The [first-spike walkthrough](first-spike.md) defines the public evidence, failure cases and limits. The [KOI contract](koi-integration.md) separates current-object exchange from durable local history and describes the application-level collection inventory used for recovery.

The [Pi execution contract](durable-execution.md) defines host ownership, source privacy, review continuation and interruption recovery. A Pi execution sequence is never substituted for the garden timeline sequence.
