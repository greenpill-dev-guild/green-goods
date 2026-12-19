# Story Template and Consent Vocabulary

**Slug**: `story-template-and-consent`
**Stage**: `active`
**Priority**: `p2`
**Created**: `2026-12-19`

## Problem

Storytelling is one of the year's three priorities, beside pilots and funding. The best stories come
from people in gardens: what they said, how they sounded, what they look like at work. Green Goods
has no agreed way to ask for that, record the answer, or act when someone changes their mind.

Today a refusal stands in for a rule. The private knowledge graph's checker rejects embedded
images with the message "no photos of people until the consent vocabulary exists". The closed ontology
hub left the vocabulary to this plan (its D21 and P8). The Regen Knowledge Commons draft schema also
asks two things our ontology has no words for: whether material may be reused, and how to credit it.

## Desired Outcome

- A person's yes is written down: who gave it, when, for which story, for what (words, voice, photo,
  name), who may see it, and how they want to be credited.
- A story lists its sources, and each source that is a person points at the consent behind it. A
  missing, narrower, expired or withdrawn consent fails a check before anyone publishes.
- A person can take their yes back, and Green Goods can remove what it published.
- What stays the same: this plan adds no value to `audience` (the ontology pack plan added `garden`
  and `partner`), the kinds of consent the product already records keep their own rules, and this
  repository never reads a private record.

## Scope Notes

- In scope: four declared terms, two relation kinds, the fields of a consent record and a story
  record, the private checker's rules, the public wording, and a first real story that proves it.
- Out of scope: a consent screen in the app or the Hub, publishing stories from the product, an
  export to the Commons, a place on the website that hosts people's photos, and the consent the
  reporting assistant and the sharing plans already own.

## Success Signal

One real story from a pilot garden is published with a person's recorded consent behind every quote,
and a rehearsed withdrawal shows the checker refusing the story until that person's material is gone.
