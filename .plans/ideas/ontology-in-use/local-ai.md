# What the ontology can give v3's local AI

**2 January 2027, step 6.** Nothing here is built. [Green Goods v3](../green-goods-local/plan.todo.md#alongside-groves-local-ai-and-the-knowledge-view)
decides what its AI does (U5). This page says what the ontology can hand it, how big that is, and where
it has no answer. v3 calls its build stages "slices", so this page says **excerpt**.

## The short answer

- **Send short meanings.** Four planned AI jobs could use them: one sentence per concept, and at most 600
  characters a job.
- **Don't send rules.** All 20 checked rules are about the public chain, and none covers a Local garden.
  The four jobs don't seem to need any: they write suggestions, which code and people then check.
- **Prove it helps.** In v3's [October test](../green-goods-local/reports/2026-10-24-g0-feasibility.md) the
  model made valid links with no ontology meanings at all.

## What each job could use

Sizes are for the first sentence of each ready meaning.

| Job in the v3 plan | Ready today | Size | Not ready |
|---|---|---|---|
| Draft work and knowledge from a shared entry (A.3, S16) | Action, Evidence, Observation, Need, Knowledge claim | 547 characters, about 125 tokens | Work, Question |
| Say whether work answers a Request (A.5) | Action | 137 characters, about 30 tokens | Work, Commitment, Request |
| Find a need or a lesson (A.5) | Need, Knowledge claim, Practice | 289 characters, about 65 tokens | None |
| Link an entry to what the garden knows (S8) | Action, Practice, Playbook | 274 characters, about 60 tokens | Question, Source |

To find a need or a lesson, the model would read exactly this:

```text
Need: A community-authored statement of a place-based problem paired with a desired outcome.
Knowledge claim: A statement of what someone knows or learned, tied to its source, such as a lesson from a season.
Practice: What a community does on the ground, such as composting or seed saving.
```

Writing down a recording and naming a draft need nothing from here. Link words such as `relevantTo` are
v3's own [vocabulary](../green-goods-local/prototype.md#decisions).

## Wording that isn't ready

| Concept | The problem | What fixes it |
|---|---|---|
| Work, Commitment | They describe onchain records | Decided: each widens when its local code lands (OP10) |
| Request | It is only another name for Commitment, so a model can't tell a Request from an Offer | A meaning of its own, and one for Offer. The maintainer decides |
| Question, Source | They describe the Green Goods team's questions and records, not a garden's | Wider meanings, or v3's own words. The maintainer decides |

## How it says "not covered"

The caller names a concept, asks for its meaning or its rules, and says where: on the community's devices
or on the public chain. It always gets one of three answers:

| Answer | It means | What the caller does |
|---|---|---|
| `covered` | There is a meaning or a checked rule for that place | Uses it |
| `planned` | The ontology records it as coming, such as the wider meaning of Work, and links to the plan | Sends nothing, and follows the plan |
| `not-covered` | The ontology doesn't know. It does **not** mean there is no rule | Leaves the value empty or asks a person. The model never fills it in |

Today every question about a rule in a Local garden gets `not-covered`. v3 has decided many of them, but the
ontology doesn't copy them: they stay in the [v3 plan](../green-goods-local/spec.md) until their code lands (U11).

## What to build when v3's AI starts

1. Settle the wording for the job being built.
2. Build the two functions in the [spec](spec.md#slices-for-local-ai-with-v3s-ai-work). An excerpt carries the
   pack's version, so v3 can pin it, and fails if it goes over its limit.
3. Compare the job with and without its excerpt, on the same entries. If it's no better, drop the excerpt.
4. Add rules only if a later job has to explain one to a person. That first needs a link from each rule to
   its concepts, which doesn't exist yet. Until it does, every question about rules gets `not-covered`.

## Where the numbers come from

- **The limit.** The October test advises keeping everything the model reads near 700 tokens, and its own
  prompt used 642. So 600 characters, about 135 tokens, is already a fifth of the room. It is a starting
  point: the real limit waits for the model v3 chooses.
- **Tokens** are estimates from that prompt: 2,842 characters and 642 tokens, or 4.4 characters each.
- **What doesn't fit:** all 20 rules are about 960 tokens, and the whole pack is about 20,500.
- **Not known:** how this works on a phone, where no text model has run, or with entries in Spanish or
  Portuguese. Excerpts are in English.
