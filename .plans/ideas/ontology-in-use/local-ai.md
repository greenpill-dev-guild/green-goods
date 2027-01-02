# What the ontology can give v3's local AI

**2 January 2027, step 6.** Nothing here is built. [Green Goods v3](../green-goods-local/plan.todo.md#alongside-groves-local-ai-and-the-knowledge-view)
decides what its AI does (U5). This page says what the ontology can hand it, how big that is, and where
it has no answer. v3 calls its build stages "slices", so this page says **excerpt**.

## The short answer

- **Send short meanings.** Five planned AI jobs could use them: one sentence per concept, and at most 600
  characters a job.
- **Don't send rules.** All 20 checked rules are about the public chain, and none covers a Local garden.
  The jobs don't seem to need any: they write suggestions, which code and people then check.
- **Prove it helps.** In v3's [October test](../green-goods-local/reports/2026-10-24-g0-feasibility.md) the
  model quoted its source exactly with no concept meanings at all. Its prompt did explain v3's four link
  words, and it still chose links loosely, so short meanings may not be enough.

## What each job could use

Sizes are for the first sentence of each ready meaning.

| Job in the v3 plan | Ready | Size | Waits for a wider meaning |
|---|---|---|---|
| Draft work and knowledge from a report (A.3, S16) | Action, Evidence, Observation, Need, Knowledge claim | 547 characters, about 125 tokens | Work |
| Draft a promise (S16) | Action, and Offer and Request once added | 255 characters, about 60 tokens | Commitment |
| Say whether work answers a Request (A.5) | Action, and Request once added | 193 characters, about 45 tokens | Work |
| Find a need or a lesson (A.5) | Need, Knowledge claim, Practice | 289 characters, about 65 tokens | None |
| Link an entry to what the garden knows (S8) | Action, Practice, Playbook | 274 characters, about 60 tokens | Garden, Work |

To find a need or a lesson, the model would read exactly this:

```text
Need: A community-authored statement of a place-based problem paired with a desired outcome.
Knowledge claim: A statement of what someone knows or learned, tied to its source, such as a lesson from a season.
Practice: What a community does on the ground, such as composting or seed saving.
```

Writing down a recording and naming a draft need nothing from here. v3 still compares Evidence and
Knowledge claim with its own meanings before it uses them ([K7](../atproto-ontology-pack-mapping/spec.md)).

## What isn't ready

| Concept | The problem | What fixes it |
|---|---|---|
| Garden, Work, Work Approval, Commitment | They describe onchain records | Already decided: each widens when its local code lands (OP10) |
| Offer, Request | Only the public glossary has their meanings. In the manifest local builds read, both are just other names for Commitment | Add them as terms, and take those two names off Commitment, when a job needs them |
| Question, Source | The same words mean something else here: the team's own questions, and where a fact comes from | Already decided: v3 keeps its own ([K7](../atproto-ontology-pack-mapping/spec.md)). Don't send these |

## How it says "not covered"

The caller names a concept and says where: on the community's devices or on the public chain. It asks for
the meaning, or later for the rules. It always gets one of three answers:

| Answer | It means | What the caller does |
|---|---|---|
| `covered` | A meaning or a checked rule applies there | Uses it |
| `planned` | For rules only: the ontology holds the rule but it isn't built, such as the three for Needs | Sends nothing, and follows the plan it names |
| `not-covered` | Nothing in the ontology applies there. It does **not** mean there is no rule | Leaves a missing meaning out of the excerpt. Asks a person about a missing rule. The model never fills either in |

- **Rules in a Local garden get `not-covered`.** v3 has decided many, but the ontology doesn't copy them.
  They stay in the [v3 plan](../green-goods-local/spec.md) until their code lands (U11).
- **Don't read the answer from a concept's build status.** Need isn't built onchain, yet its meaning is
  ready. Work is built onchain, yet its meaning doesn't fit a Local garden.

## What to build when v3's AI starts

1. Record where each meaning applies, as rules already do. Nothing says so today, and `covered` depends on it.
2. Build the two functions in the [spec](spec.md#slices-for-local-ai-with-v3s-ai-work), for meanings only:
   until step 4 they refuse a question about rules. An excerpt carries the pack's version and digest, so v3
   can pin it, and fails if it goes over its limit.
3. Compare the job with and without its excerpt, on the same entries. If it's no better, drop the excerpt.
   Include a need that one person wrote before sharing, since the meaning says "community-authored".
4. Add rules only if a later job has to explain one to a person. That first needs a link from each rule to
   its concepts, which doesn't exist yet.

## Where the numbers come from

- **The limit.** The October test advises keeping everything the model reads near 700 tokens, and its own
  prompt used 642. So an excerpt takes the place of other text: 600 characters, about 135 tokens, is a
  fifth of the room. When Work joins the first job, or Garden and Work join the last, something has to
  come out or the limit has to grow. The real limit waits for the model v3 chooses.
- **Tokens** are estimates from that prompt: 2,842 characters and 642 tokens, or 4.4 characters each.
- **What doesn't fit:** all 20 rules are about 960 tokens, and the whole pack, without its spacing, is about
  20,500.
- **Not known:** how this works on a phone, where no text model has run, or with entries in Spanish or
  Portuguese. Excerpts are in English.
