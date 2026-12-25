# Story Template and Consent Vocabulary Spec

## Summary

Green Goods gets a small vocabulary for consent to appear in a story, and a template for the story
itself. Four declared terms and two relation kinds go into the public ontology. The consents and the
stories stay in the private knowledge graph, where its checker compares them. Step 1, the ontology
terms, step 2, the consent record, and step 3, the story rules, are merged, and step 4 put the records
and the private guide on the template. The maintainer
accepted D1 to D19 in the [decision log](#5-decision-log) on 19 December 2026, and the rest of this spec follows them.

## Users

- Primary: the person in the story, who needs to know what they agreed to and how to take it back.
- Primary: whoever writes the story, who needs to know what they may use before they publish.
- Secondary: a steward who asks for consent in a garden; a partner who wants to reuse a story.

## Consents the product already has

The product already records several kinds of consent, including the ones below. Others cover email
updates and service terms. This plan adds one more and does not touch the rest.

| Consent | What the person agrees to | Owner |
|---|---|---|
| Processing | The reporting assistant may process their messages | The Agent's [reporting consent](../../../packages/agent/src/services/reporting/consent.ts) |
| Voice processing | The assistant may process a voice note they send | The same file, as its `voice` purpose |
| Publication | One exact report may be published as a public work record | The same file; the sharing plans own the same question for partner records and public snapshots |
| Work upload | Their work photos and files may be uploaded and made public | Shared's [`WorkUploadConsent`](../../../packages/shared/src/types/work-media.ts) |
| Story (new) | Green Goods may use their words, voice, picture or name in a named story | This plan |

None of them stands in for another. A photo that is already public in a work record was shared as
proof of work. Using the person in it to tell Green Goods' story is a new question.

## 1. Consent vocabulary

### Terms

"Both" means the ontology owns the definition and any value list, and a private record holds the value.

| Term | Definition | Allowed values | Where it lives |
|---|---|---|---|
| Story consent (`story-consent`) | A recorded yes from a person, or from an organization for its own words and name, for Green Goods to use their words, voice, picture or name in a named story. They can take it back at any time. | None: it is a record type | Both: a declared term, and one private record per consent |
| Consent scope (`consent-scope`) | What a story consent lets Green Goods share. Anything not listed is a no. | `words`, `voice`, `photo`, `name` | Both: a declared value list, and the consent's `scope` |
| Audience (`audience`, exists) | Who a record may be shared with. | `private`, `team`, `public`, and since the ontology pack plan's step T5 `garden` and `partner` | Both: this plan leaves the term alone; the consent's `shared_with` uses its values |
| Reuse status (`reuse-status`) | Whether anyone other than Green Goods may use a story or its material again. | `unknown`, `permission-required`, `permitted` | Both: a declared value list, and the `reuse` field on consents and stories |
| Attribution (`attribution`) | How a person asks to be credited in a story. | `by-name`, `by-role`, `anonymous` | Both: a declared value list, and the consent's `attribution` |
| Given by (`given-by`) | The person or organization who gave a story consent. | A link from `story-consent` to `person` or `organization` | Both: a relation kind, and the link |
| Covers (`covers`) | The story a consent was given for. | A link from `story-consent` to `story` | Both: a relation kind, and the link |
| Given on | The day the person said yes. | A date | Private field, `given_on` |
| How it was given | The form the yes took. | `written`, `message`, `recorded`, `witnessed` | Private field, `how_given` |
| Withdrawal | The day the person took the yes back, after which the consent supports nothing. | A date, or empty | Private field, `withdrawn_on` |

Notes on the values:

- `voice` means sharing a recording of the person. It is not the Agent's `voice` purpose, which lets the
  assistant process a voice note.
- `photo` is any picture or video in which a person can be recognized. A video that keeps their sound
  also needs `voice`.
- `words` is a quote or a close retelling of what they said, in any language. A translation needs no
  second consent, but the ask says the words may be translated.
- `by-role` reads like "a gardener at Test Garden". `anonymous` names neither the person nor anything
  that points to them, so it allows `words` only: a face or a voice identifies someone.
- `permitted` needs a named license, which covers what the consent covers and nothing more.
- A consent's own `audience` is always `private`. `shared_with` is the separate answer to "who may
  see what you gave us". A consent stays private while the quote it covers is public.

### Why there is no status field

A consent's state follows from its dates, so it is worked out and never stored. A consent is **in
force** when the record is confirmed (`validation_status: validated`), `adult_confirmed` is `yes`,
`given_on` is not in the future, `withdrawn_on` is empty, and `expires_on`, if the person set one, has
not passed. A stored status could disagree with the dates.

A consent is never edited to mean something else. If a person changes their answer, for example keeps
the quote but takes back the photo, the old record gets `withdrawn_on` and `replaced_by`, and a new
record holds the new answer.

Only someone's latest answer for a story counts, even when the old record was never closed. An answer taken
back undoes every yes before it. Any other answer outdates an older one when both speak about some of the
same people, and `private` speaks about everyone. A yes to a separate group adds to the first. Two answers
on one day are unclear unless `replaced_by` says which came last. An answer
counts here even before it is confirmed or in force.

### Line-up with the Regen Knowledge Commons draft

Read on 19 December 2026 in `packages/ontology/src/index.ts` of
[`regen-coordination/knowledge-commons`](https://github.com/regen-coordination/knowledge-commons/blob/affd1901f2ae8d5db34a45b9a049d452d912b69c/packages/ontology/src/index.ts),
version `0.1.0-draft.2`. Its registry marks itself `unratified`.

| Commons field | Commons values | Ours | Fit |
|---|---|---|---|
| `publicUseBoundary.access` | `private`, `restricted`, `public` | The story's `audience`: `private`, `team`, `public` | One to one. `restricted` does not say to whom; `team` does. `garden` and `partner` came later, and what they map to is not settled |
| `publicUseBoundary.intendedUse` | Text | The story's `intended_use` | Same meaning |
| `publicUseBoundary.reuseStatus` | `unknown`, `permission-required`, `permitted` | The story's `reuse` | Same ids on purpose |
| `publicUseBoundary.attributionRequirements` | A list of texts | The story's `credit`, then each consent's credit line; for `anonymous`, "Do not identify the person quoted" | Written out from our fields |
| `reuseStatus` on a Source | The same three values | The `reuse` of the consent behind that source | Same ids |
| No field | | Who consented, when, for what, and withdrawal | Stays with us and is never exported |

The last row matters. The Commons publishes through Geo, and its guide describes
[uploading to IPFS and posting onchain](https://github.com/regen-coordination/knowledge-commons/blob/affd1901f2ae8d5db34a45b9a049d452d912b69c/docs/geo/publishing.md).
A withdrawal could not be honored there, so a story with a person in it is never exported (rule P7).

## 2. Story template

### A consent record

```markdown
---
id: consent-001
type: story-consent
title: Story consent 001
lenses:
  - community
  - marketing
source: "Signed form, kept with the consent papers"
audience: private
validation_status: validated
checked_on: 2027-01-12
given_on: 2027-01-10
how_given: written
asked_by: sample-steward
asked_in: pt
adult_confirmed: yes
scope:
  - words
  - name
shared_with: public
reuse: permission-required
attribution: by-name
credit_line: "Sample Gardener, Test Garden"
relations:
  - kind: given-by
    target: sample-gardener
    source: "Signed form"
    observed_on: 2027-01-10
    review: validated
    asserted_by: sample-steward
  - kind: covers
    target: first-harvest-at-test-garden
    source: "Signed form"
    observed_on: 2027-01-10
    review: validated
    asserted_by: sample-steward
---
```

| Field | Required | Meaning |
|---|---|---|
| `id`, `title` | Yes | `consent-NNN` and `Story consent NNN`, with the same number of three or more digits and nothing else. They never hold a name or a garden, because a shared story names the id |
| `source` | Yes | Where the proof is kept: the form, the message or the recording. The proof itself never goes in the graph |
| `audience` | Yes | Always `private` |
| `given_on`, `how_given` | Yes | When, and in what form |
| `asked_by`, `asked_in` | Yes | Who asked, and the language they asked in |
| `adult_confirmed` | Yes | `yes`. A consent without it does not count (D5) |
| `scope`, `shared_with`, `reuse`, `attribution` | Yes | The person's answers, in the values above |
| `readers` | With `shared_with: garden` or `partner` | A list that says which: one garden record, or one or more person or organization records (D19) |
| `credit_line` | With `by-name` | The credit exactly as the person wants it |
| `license` | With `reuse: permitted` | The license they agreed to |
| `limits` | No | Anything else they asked for, in their words. The checker cannot read it, so the writer must |
| `expires_on` | No | Only when the person set an end date |
| `withdrawn_on`, `replaced_by` | No | Set when the answer changes. `replaced_by` always comes with `withdrawn_on` |
| `given-by` link | Exactly one | A person, or an organization for its own words and name |
| `covers` link | One or more | Each story the person said yes to |

### A story record

The common record fields stay as they are. A story adds these:

| Field | Required | Meaning |
|---|---|---|
| `record_backed` | Yes | `yes` or `no`: the flag in the ontology's definition of a story. `yes` means every number and claim traces to approved work or an assessment |
| `intended_use` | Yes | One line: where this story is meant to appear and why |
| `reuse` | Yes | A reuse status, never more open than the consents behind it |
| `credit` | Yes | How to credit the story as a whole |
| `license` | With `reuse: permitted` | The license |
| `language` | Yes | The language it is written in |
| `sources` | Yes, at least one unless the story is retired | The list below |
| `published_on`, `published_at` | Once published | The day, and a list of each place it appears. Withdrawal works from this list |
| `retired_on` | Once taken down | The day it came down |
| `readers` | With `audience: garden` or `partner` | The garden or partners it is for, as on a consent |

The existing `source` field keeps its meaning for a story: the file or page that holds the story's text.

Each entry in `sources` names one source:

| Key | Required | Meaning |
|---|---|---|
| `ref` | Yes | `s` and a number, such as `s1`. The text points at the source with the same label in square brackets, like `[s1]`. Any other bracketed text is left alone |
| `kind` | Yes | `record` (approved work, an assessment or another public record), `publication` (a page or document), `person` (someone's words, voice, picture or name), or `note` (a private note) |
| `source` | Yes | What it is and where to find it |
| `observed_on` | Yes | When it was read, said or taken |
| `given_by` | For `person` only | The record of the person or organization who spoke. It must be the one who gave the consent |
| `uses` | For `person` only | The scope values this story uses from that person |
| `consent` | For `person` only | The id of the story consent behind it |

```yaml
sources:
  - ref: s1
    kind: record
    source: "Approved work in Test Garden's public record"
    observed_on: 2027-01-11
  - ref: s2
    kind: person
    source: "Conversation after the harvest"
    observed_on: 2027-01-10
    given_by: sample-gardener
    uses: words, name
    consent: consent-001
```

A quote found in a published article is still a `person` source: being printed once is not a yes to us.
A photo with nobody recognizable in it is a `record` or `publication` source and needs no consent here,
though the photographer's permission still belongs in its `source` line.

The body follows the same four headings every time, so a reader can find the limits:

1. **What happened**: the place, the people as they asked to be credited, and the work.
2. **In their words**: quotes, one to a paragraph, each ending with its source label. "None" when the
   story has no quotes.
3. **What it rests on**: each number or claim with its source label.
4. **What we do not know**: what the record does not show. Never blank.

### How a public story points at a private consent

The checker refuses a shared record that links to a private one, and it looks for private
names and paths in the text. A consent is always private, so a normal link from a public story would
fail, and rightly. Two things make the join possible without opening that rule:

- The consent links to the story (`covers`). A private record may already link to a shared one.
- The story's source entry carries the consent's id, a fixed word and a number that tell a reader
  nothing. The team's copy of a record keeps only an allowlist of fields, and `sources` stays off it.

The two directions must agree, so a consent given for one story cannot be pointed at by another.

The name rule needs a narrow change. Before step 3, a shared story whose text names a privately
recorded person or organization always failed. It passes only when that giver has a consent that
is in force, covers this story, includes `name`, reaches the story's audience, and is used by a
`person` source that lists `name`. Every other consent of theirs in force for the story must include `name` too. The exception applies to stories and to nothing else. The rule also
grows to read a story's title, shared fields and links to people and organizations, which the check before step 3
did not do for names. When an answer was withdrawn and replaced, the new consent is the one that counts.

A `garden` or `partner` record may link to, name or cite only `public` records and records for the same
garden or partners, which it names in `readers` (decided by the maintainer on 19 December 2026). One that
names none may point only at public records. So a garden's own record is `public`, or for that garden,
before the garden's stories can name it.

The name rule above is the exception, and it stays. A `garden` or `partner` story may name an organization it
otherwise could not, one from the team's records or another group's, when that organization has a consent
that passes the name rule for that story (decided by the maintainer on 20 December 2026). The same rule
already covers a person. Records that are not stories get no exception.

One limit stays: a story's link to a record its readers cannot see, or a mention of its file, is refused even with consent. The consent's own
`given-by` and `covers` links already join the two.

A private draft may list a `person` source before the consent arrives. The consent rules apply from
the moment the story is marked anything but `private`.

## 3. Where each rule is enforced

| # | Rule | Ontology gate | Private checker | Docs | Review only |
|---|---|---|---|---|---|
| E1 | The terms, value lists and relation kinds exist, are well formed, and no term is `private` | Yes | | Generated reference | |
| E2 | The wording of each term is approved | | | | Maintainer |
| E3 | A consent has its required fields, with values from the allowed lists. `adult_confirmed` is exactly `yes`, `permitted` comes with a license, and `replaced_by` comes with `withdrawn_on` | | Yes | Template | |
| E4 | A consent is `private`, its id is `consent-NNN`, and its title is `Story consent NNN` with the same number | | Yes | | |
| E5 | `name` is in scope exactly when attribution is `by-name`, which also needs a credit line; `anonymous` allows `words` only; an organization can give only `words` and `name` | | Yes | Rule stated | |
| E6 | In every story that is not private, each `person` source names who spoke and a consent from them that is in force, covers this story, includes every use, and reaches the story's audience (D19) | | Yes | Rule stated | |
| E7 | A story's `reuse` is no more open than any consent behind it, a `permitted` story carries the same license as each of those consents, and a published story is not `unknown` | | Yes | | |
| E8 | The text, title, id, `source`, `credit` and `intended_use` of a story that is not private name a person, or a private organization, only under the name rule above. A link to a person or organization, or a mention of their file, counts as naming them. A record already shared as widely as the story needs no consent, unless that person or organization has ever given a consent covering this story: then the name rule applies to them too (D12) | | Yes, for the full name of anyone with a record | Rule stated | People with no record, and partial names |
| E9 | `record_backed: yes` has at least one `record` source | | Yes | | Whether every claim traces |
| E10 | A `public` story is validated. A published one is `public` and, unless retired, rests on more than private notes | | Yes | | |
| E11 | A retired story has no `person` source left, and may have no sources at all | | Yes | | |
| E12 | No shared record's text, title or `source` holds a consent id, and the team's copies and the team page hold no consent record or `sources` | | Yes, as a rule and a test | | |
| E13 | No image, video or audio is embedded in any record, in any Markdown, wiki or HTML form (D7) | | Yes, the existing check, widened, with a new message | | |
| E14 | The person understood the ask, was free to say no, and is an adult | | Only that `adult_confirmed` is `yes` | Ask wording | The person asking |
| E15 | Nobody else recognizable is in the photo | | | Rule stated | The writer |
| E16 | No person's story material enters this repository (P1) | | | Rule stated | Pull request review |
| E17 | Every story, private drafts included, has its required fields. Each source has a `ref` of its own in the form `s1`, a listed `kind`, a `source` and an `observed_on`. A `person` source has `given_by` and at least one use from `consent-scope`; no other kind has `given_by`, `uses` or `consent` | | Yes | Template | |
| E18 | Every story, private drafts included, has the four headings, and every source label in its text matches a `sources` entry. Under "In their words", each paragraph ends with the label of a `person` source whose `uses` include `words`, or the section says only "None" | | Yes | Template | Quotes placed elsewhere, or under the wrong label |
| E19 | The maintainer's own reader, page and index show a consent's scope, reach, dates and whether it is in force | | Yes, as a test | | |
| E20 | A person's material goes only where it can be taken down (P7) | | | Rule stated | The publisher |
| E21 | Nobody is pressed or paid for a yes, and private details stay out (P8, P9) | | Email addresses only, as today | Ask wording | The person asking, and the writer |
| E22 | The person saw their part of the story before it went out (D21) | | | Rule stated | The publisher |

E7 reads the reuse values from least to most open as `permission-required`, then `permitted`, with
`unknown` counted as `permission-required`.

The gate in this repository can check only the vocabulary. It never sees a consent or a story, so a
green gate says nothing about whether a story may be published.

The checker cannot recognize a quote or tell whose words it holds. Words placed outside "In their
words", a quote carrying another person's label, a `person` source marked as another kind, or a first
name alone can still pass. The read before publication is
the only guard there.

## 4. What stays private and what can be public

| # | Rule |
|---|---|
| P1 | No real person's story material (words, voice, picture or name) and no consent enters this repository, even with a yes. Its history is public and permanent, so a withdrawal could not reach it. |
| P2 | Public here: the terms, their definitions and values, the blank template, the wording of the ask, these rules, and examples with invented names. |
| P3 | Private always: each consent, its proof, who gave it, who asked, and the fact that someone said no or withdrew. Totals by garden are private too, since a small garden's total can point at a person. |
| P4 | A story is marked `public` only when it is validated and every `person` source passes E6 for the public. Until then it may go to the team, a garden or a partner only if every `person` source passes E6 for them; otherwise it is `private`. A draft may always stay `private`. |
| P5 | The narrowest yes wins. A story goes no further than its least open source, and leaving someone out is always allowed. |
| P6 | Already public is not consent. A photo in a work record, a post or a partner's page still needs a story consent before Green Goods uses the person in it. |
| P7 | A person's material goes only where Green Goods can take it down: never to IPFS, a blockchain or an export that uses them. |
| P8 | A consent is never a condition of joining a garden, having work approved or receiving support, and nobody is paid for a yes. |
| P9 | Contact details, wallet addresses, exact home locations, and health or immigration details stay out of a story even with consent. |

### When someone withdraws

1. The same day, set `withdrawn_on`, and remove the person's source, labels, words, name and links from
   every story that uses the consent. If nothing is left, set `retired_on`.
2. The same day, rebuild the graph's pages. This cannot wait: the team's reader leaves the story out at
   once, but a failing story blocks every page from being rebuilt, so old pages keep the words.
3. Take down or edit each place in `published_at`, within 7 days (D10).
4. Tell the person what came down and what cannot: printed copies, other people's copies and screenshots.
5. Tell anyone who was given permission to reuse it.

A consent with an `expires_on` date needs the same steps by that day, unless the person has said yes again.

If the private folder keeps a history, step 1 removes the words from the current record only. Whether
to clear the history as well is part of D10.

## 5. Decision log

The maintainer decided D1 to D19 on 19 December 2026, taking the recommended option each time. The
options stay here so a later change can see what was turned down. "First used in" names the step in the
[plan](plan.todo.md) that first relies on the decision.

| # | Decision | Options | Decided | First used in |
|---|---|---|---|---|
| D1 | What the consent term is called | (a) `story-consent`. (b) `consent`. (c) No record type, only fields on a story | **(a)**. The product already records several other kinds of consent, so a bare `consent` would be unclear. Fields on a story would put private facts in a public record | Step 1 |
| D2 | Who a person can agree to share with | (a) Reuse `audience` as it is. (b) Add a value such as `partners` for "funders, but not the internet". (c) A separate list | **(a)**. A new value would touch the meaning of every record that uses `audience`. Someone who says "funders only" is recorded as `team`, and their story waits. Reopen this the first time it happens. The accepted [ontology pack plan](../../ideas/atproto-ontology-pack-mapping/spec.md#5-decision-log) adds `garden` and `partner` to `audience` (its OP9); D19 below asks how they fit. Under that definition `team` is a different group from the partners, not a stricter one, so `team` is not a stricter form of "funders only". Kept by the maintainer on 20 December 2026 for "funders only" with no funder named: record it as `team`, and reopen this the first time a person says it (see Open below) | Step 1 |
| D3 | Which value lists are public terms | (a) Scope, reuse and attribution in the ontology; `how_given` and a source's `kind` only in the private checker. (b) All five in the ontology. (c) None | **(a)**. A partner will ask about the first three. The other two are bookkeeping | Step 1 |
| D4 | How far one consent reaches | (a) The stories it names, including shorter versions and translations. (b) Any Green Goods story for a set time. (c) Any use | **(a)**. A person can picture one story, and the checker can compare a named story | Step 1 |
| D5 | Anyone under 18 | (a) Not identifiable in any story: no photo, voice, name or quote. (b) Allowed with a parent's or guardian's consent. (c) Quotes only, anonymous, with a guardian's consent | **(a)** for the first year. It limits stories in the education domain most; show the work, the place or adults instead. (b) needs a second person on each record and qualified advice for each country | Step 2 |
| D6 | Group photos, and who can say yes | (a) Each recognizable person says yes for themselves, or is cropped or blurred. (b) A steward says yes for the garden | **(a)**. A steward may ask and write down the answer, but cannot give it. An organization can consent only to its own words and name | Step 2 |
| D7 | Photos inside the private graph | (a) Keep refusing every embedded image and let a story name a photo in words. (b) Allow an image with a consent id beside it | **(a)**. An image copied into generated pages is hard to take back. The refusal's message changes, since its reason will be gone. Reopen this if the team needs to see photos in the explorer | Step 3 |
| D8 | Where a published story with people in it lives | (a) Channels where Green Goods can delete a post or replace a file. (b) This repository's website or docs. (c) A new deletable store that the website reads | **(a)** for the first story. (b) breaks P1. (c) is the better long-term home and needs its own plan | Step 6 |
| D9 | The reuse answer when nobody has asked | (a) `permission-required`. (b) `unknown`. (c) `permitted` under a Creative Commons license | **(a)** for anything with a person in it. `unknown` is fine in a draft and is treated as `permission-required`. `permitted` needs a direct yes and a named license; which license is not settled here | Step 2 |
| D10 | How fast a withdrawal takes effect, and how far back it reaches | (a) No new use the same day, taken down within 7 days, current private record cleaned. (b) The 30 days the privacy page gives for deletion requests. (c) Option (a), and also clear the private history | **(a)**, with (c) when the person asks for it. Seven days sits inside the public promise of 30. Clearing history rewrites the folder's past, so each case stays the maintainer's call | Step 4 |
| D11 | How long a yes lasts | (a) Until withdrawn, unless the person sets a date. (b) A fixed term for everyone, such as two years | **(a)**. A fixed term would break live stories on a date nobody chose. Check in with the person before using an old story in a new campaign | Step 2 |
| D12 | Whose names need consent | (a) Anyone whose record is shared less widely than the story. (b) Only people whose record is `private`. (c) Everyone, with no exception | **(a)**. A name the team can see is not a name the public may see. A team member named in a public story records one consent that covers it. Clarified by the maintainer on 19 December 2026: a person whose current answer for a story leaves out their name, or who has withdrawn it, is not named or linked in that story, whatever their record's audience | Step 3 |
| D13 | Attribution values | (a) `by-name`, `by-role`, `anonymous`. (b) Also first name only. (c) Free text | **(a)**. The credit line already holds a first name or a nickname when that is what the person wants | Step 1 |
| D14 | Where the wording of the ask lives, and in which languages | (a) A public steward guide page, with the ask in English, Spanish and Portuguese, each read by a speaker. (b) The private graph's guide only. (c) The brand voice page | **(a)** for the ask, plus a short rule section in brand voice for writers. Stewards cannot read the private guide. Other languages are asked aloud, and `asked_in` records which | Step 5a |
| D15 | Legal review of the ask, and the privacy page | (a) Before the first public story with a person in it: a qualified read of the ask, and a short story section on the public privacy page. (b) After the first story. (c) Not needed | **(a)**. This plan is not legal advice, and no country's law was checked for it. The pilot's country decides what the reader must know | Step 5b |
| D16 | Pointing at the Commons draft from the ontology | (a) Keep the same reuse ids and wait until the draft is ratified. (b) Declare the draft as an outside vocabulary now | **(a)**. The draft calls its vocabularies provisional. The same ids cost nothing now and make the later match exact. The existing `bkc` entry is a different project and must not be used for this | No step |
| D17 | Material already published | (a) One private pass over the current brief, decks and posts: list each recognizable person, then ask, credit or replace. (b) Apply the rules to new stories only | **(a)**, once the first story works. Otherwise the oldest material is the least protected | Step 7 |
| D18 | What the ask says about AI tools | (a) One plain sentence: Green Goods may use AI tools to write down, translate and draft from what you tell us. (b) Say nothing | **(a)**. A person who sends a voice note would want to know. The sentence must be true of how the story was made | Step 5a |
| D19 | Which audiences a consent allows, for the stories it names (D4), now that `audience` has `garden` and `partner` | (a) The same audience only, except that a `public` consent allows every audience. (b) One scale, where a wider yes covers everything narrower. (c) Leave `garden` and `partner` out of consents | **(a)**. The definition the maintainer approved on 19 December 2026 says the team, the garden and the partners are separate groups, and sharing with one does not share with the others. That rules out (b) between those three. The maintainer confirmed on 19 December 2026 that a `public` yes allows every audience, and that a `garden` or `partner` consent names which one, in `readers` | Step 3 |

Three more decisions came with step 5a. The maintainer took the recommended option each time, on 20 December 2026.

| # | Decision | Options | Decided | First used in |
|---|---|---|---|---|
| D20 | Where a steward sends an answer, and where a person writes to take it back | (a) contact@greengoods.app, which already handles privacy requests. (b) Through the steward only | **(a)**. A person can also tell any steward, who passes it on the same day | Step 5a |
| D21 | Whether the ask promises that the person sees their part before it goes out | (a) Yes. (b) No, keep it as good practice | **(a)**. It adds a step to every story with a person in it, and no check can see whether it happened | Step 5a |
| D22 | Whether the public wording states D10's 7 days | (a) "Within 7 days". (b) No number | **(a)**. The privacy page's 30 days for other deletion requests stays | Step 5a |

### Open

- **"Funders only", with no funder named.** The maintainer confirmed on 20 December 2026 that the
  writer must keep the story `private` until the maintainer decides. The first time someone says
  this, record the consent as `team` and reopen D2. The checker alone would allow sharing with the team.
  If the person names a funder, use a `partner` consent instead. The checker rejects a `partner`
  consent that names no one.
- **When the 2026 brief was published.** The brief was published in the Green Goods shared
  drive on Google Drive. The maintainer confirmed the place (`published_at`) on 20 December 2026.
  The publication date (`published_on`) still needs confirmation from the maintainer. The list of
  places tells the team where to take the story down if someone withdraws consent.

## 6. Test strategy

The [evaluation plan](eval.md) lists each case. In short:

- **Ontology:** the existing gate and its fixtures, plus one assertion that the new lists and kinds
  reach the agent manifest with their ids. No new test for wording.
- **Private checker:** test first, one failing fixture per checker rule in section 3, all with invented people.
  Each has a passing twin, so a rule that refuses everything cannot look correct.
- **Dates:** tests pass the day in, so expiry and withdrawal do not depend on when they run.
- **Privacy:** a test builds the team copy and the team page from records that include a consent, then
  searches the output for the consent's id and title, the record id its `given-by` link targets, and
  `sources`. A name or credit line the person agreed to may still appear in the story's text.
- **Live records:** after each change the real records pass, and the generated pages are current.
- **People:** a withdrawal rehearsal on a copy of the first story, timed against D10.

## 7. Steps

The [plan](plan.todo.md#steps) holds each step's before, after and proof, one session each:

1. Add the terms and relation kinds to the ontology (this repository).
2. Teach the private checker the consent record, and to read the story template's lists.
3. Teach it the story rules, the name rule and the wider media check.
4. Update the private guide and bring the existing stories onto the template.
5. Publish the wording: 5a the steward guide and brand voice, 5b the privacy page.
6. Tell one real story, then rehearse a withdrawal.
7. Review what is already published.

## Research Evidence

- Ontology: `story` is a record type with no fields beyond its definition, and `concerns` is the only
  relation kind that names it as a starting point. A declared term with `members` is a value list, and
  the private checker does not accept one as a record type. That is why `story-consent` has no members
  and its scope is a term of its own.
- Gate: `checkDeclaredTerms` and `checkRelationKinds` in
  [`check-ontology.mjs`](../../../scripts/quality/check-ontology.mjs) already validate everything step 1
  adds. No gate change is expected.
- Manifest: today's manifest already carries members and relation kinds, so the private checker can
  read the new lists without a generator change.
- Private checker before step 2 (`graph.py`, in the separate dev-surfaces repository): `IMAGE_RE` refuses
  inline Markdown images and `<img>` tags of anything, not only people, but misses reference-style and
  wiki embeds, `<video>` and `<picture>`. `_audience_leaks` refuses links from shared records to private
  ones, and full private titles and cited paths in the body, but does not read titles or other fields.
  `TEAM_FIELDS` is an allowlist. Its front matter reader accepts lists only for fields it names, so
  `scope`, `sources` and `published_at` had to be added. Its team server skips the lint and leaves out
  records it cannot read without saying so, and the private reader, page and index show none of a consent's new fields.
- Product: the [privacy page strings](../../../packages/shared/src/i18n/en.json) (`public.privacy.*`)
  say agreement to processing is not permission to publish, and that deletion requests are handled
  within 30 days. They say nothing about stories. The app's help already warns that uploaded photos
  go to IPFS and cannot be deleted.
- Brand: the [brand page](../../../docs/docs/reference/brand.mdx) lists photography guidance as still to
  come. A search of [brand voice](../../../docs/docs/reference/brand-voice.mdx) found no rule about
  consent or about showing people.
- Nearby plans: [community interface](../../backlog/community-interface/research-plan.md) already asks for
  separate consent to record, to keep transcripts and to quote.
  [Impact sharing](../../backlog/impact-sharing-report-exports/spec.md) owns field and media rights for
  public snapshots (its H1 gate). This plan gives them shared words and decides neither gate.

### Assumptions

| # | Assumption |
|---|---|
| A1 | Stories stay few enough for a person to read each one before it goes out. |
| A2 | Consents are written into the graph by hand or by an agent from a form, never by the app. |
| A3 | Not checked: what consent, image or children's law requires in any pilot's country (D15). |

## Human Judgment Points

- The maintainer approved the wording of the four terms and two relation kinds on 19 December 2026.
- On 20 December 2026 Pacific time (21 December UTC), the maintainer, the designated reader for now,
  reviewed the full English ask as written and agreed to proceed with step 5b. They want the
  privacy page to sound more like everyday conversation. The step 5a script stays as reviewed.
  The Spanish and Portuguese reads remain deferred. No country was named and no country's law
  was checked (A3). The review gave no legal clearance or release approval. Before the first
  public story featuring a person, D15 still requires a qualified review for the pilot's country
  and the story section on the public privacy page.
- Later that day, the maintainer approved the English privacy section (step 5b) and asked for
  Spanish and Portuguese versions and a pull request into `develop`. This review covered only
  the English wording. A3 and the safeguards in D15 still apply.
- The license for `permitted` (D9) is still open. Do not use `permitted` until that license is chosen.
- Clearing the private history after a withdrawal stays a case-by-case call (D10).
- Protected surfaces: the public ontology (a proposed term reaches the agent manifest), the rule that
  keeps private names out of shared records (step 3 narrows it), and the public privacy page.

## Non-Functional Constraints

- Package boundaries: no hook, schema or contract changes. This repository never reads a private
  record, and no test here uses a real one.
- Security: the narrowed name rule fails closed. If the consent cannot be found or read, the story fails.
- Compatibility: the private checker may be run against an older manifest, so the new story and
  consent rules apply only when the manifest has `story-consent`. An older checker cannot read the new
  lists at all, so every machine that runs it updates after step 2 and before step 4,
  and again after step 3 merges and before step 6.
- Localization: the ask and the privacy section ship in English, Spanish and Portuguese.
- Offline and sync: not affected.

## Package / Lane Mapping

| Area | Lane | Notes |
|---|---|---|
| Ontology terms and relation kinds | `state_api` | Step 1 |
| Steward guide, brand voice, privacy page | `ui` | Steps 5a and 5b |
| Contracts | `contracts` | `n/a` |
| Private checker, records, first story, review of old material | None | Steps 2, 3, 4, 6 and 7 land outside this repository |
| QA | `qa_pass_1`, `qa_pass_2` | Sequential, over steps 1, 5a and 5b |

## Risks

| Risk | Mitigation |
|---|---|
| The record becomes paperwork and people stop telling stories | Only a `person` source needs a consent; a story told from the public record needs none |
| A yes given to please a steward | P8, the ask wording, and a no that is never reported (P3) |
| A green check is read as permission | The "Review only" column says what no check sees; a person reads every story before it goes out |
| The narrowed name rule leaks a private name | It fails closed, applies only to stories, and has its own tests |
| A consent id shows that a consent exists | The id holds only a number, and the field never leaves in a team copy |
