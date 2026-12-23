# AT Protocol and ontology-pack mapping: evaluation plan

## Gates

1. Correctness: one pack version and digest always mean one content, on every device that holds it.
2. Privacy: no path from a pack, a sync or a review leads to publication.
3. Offline: every reading case works with the network blocked.
4. Compatibility: today's manifest readers work without a change.
5. Judgment: the maintainer approves definitions, audiences and retirements before they merge.

## Acceptance checks

Evidence stays empty until the step that owns a check is built.

| ID | Behavior boundary | Check | Owner | Evidence |
|---|---|---|---|---|
| AC-1 | Pack version | Content that moves without a raise fails and names the term. Removing a value with only a patch raise fails. Moving only `verified_at`, `released_at` or a term's `owner` passes as a patch. An unnamed field counts as major. An edited definition, status meaning, value name or `not_confused_with` fails without a `meaning_changes` entry that the base lacks, and one recorded as widened needs a major raise. A pull request with several commits at its new version passes after a merge commit. Two pull requests that land at one version fail on `develop` until a raise; only what landed after the first of them counts, so a meaning widened by the later one fails a patch raise and passes a major one, while one the first already held forces nothing more. A pull request that leaves the manifest alone passes during a clash. Regenerating twice gives identical bytes | `state_api` | 19 December 2026: the pack fixtures failed against empty stubs, then `node --test scripts/quality/check-ontology.test.mjs` passed 135 of 135. They use throwaway Git repositories for the merge and clash cases. `--generate` run twice gave identical bytes |
| AC-2 | Existing readers | The current query tests pass unedited. A reader that ignores the new fields still loads the file | `state_api` | 19 December 2026: `query.test.ts` passed 12 of 12 unedited against the new manifest, before a 13th case was added for the new query. A fixture shows the file is unchanged apart from `pack` |
| AC-3 | Retirement | Deleting a term fails. Retiring it fails when the named replacement does not exist, and passes with an explicit `null`. A retired term without its name or definition fails. A removed value fails unless it moves to `retired_members` with its id and name. Reusing a retired id fails. A term retired with its values keeps their names. A declared term that becomes an entity keeps its `id`, `audience` and values, and an old record still resolves | `state_api` | 19 December 2026: the new gate fixtures failed first, then `check-ontology.test.mjs` passed 140 of 140 and `query.test.ts` 17 of 17. They use a throwaway Git repository for deletions, reuse and a word that slipped out of `develop`. Reading a record through the name lookup instead made both new query cases fail. Retiring each declared term in memory, one at a time, sized as minor, and the gate named whatever still used it. No real term or value was retired |
| AC-4 | Publication values | A `team` term marked `with-approval` fails. A term with no value fails the gate, and a device reads it as `never` | `state_api` | 19 December 2026: the new gate case and the new query case failed first, then `check-ontology.test.mjs` passed 143 of 143 and `query.test.ts` 19 of 19. The gate refuses a `team` term marked `undecided` as well. On the real ontology, removing a value or marking `decision` publishable failed the gate. The query test lists the seven terms marked `with-approval`, so adding one is a visible choice |
| AC-5 | Mapping | Every match to the Hypercerts lexicon names a record type in the checked-in list for the version stated. An invented type fails, with no package installed | `state_api` | 19 December 2026: the new gate case failed first, then passed in the same run. The list, `scripts/data/hypercerts-lexicon-records.json`, holds the 27 record types read from the lexicon files at tag `v2.1.0`. On the real ontology, an invented type, a lexicon file that is not a record, and a version the list does not cover each failed the gate. Not checked: whether the deployed service uses the same schemas (Certified gate D1) |
| AC-6 | Audience | `garden` and `partner` are accepted on records. A term whose own audience is `garden` fails | `state_api` | 19 December 2026: the new gate case and the new query case failed first, then `check-ontology.test.mjs` passed 136 of 136 and `query.test.ts` 15 of 15. The private graph's records pass their checker against the new manifest, and synthetic `garden` and `partner` records are accepted there. That checker's leak check has covered both since its consent update merged on 19 December 2026. A `garden` or `partner` record that names a private one fails, and so does a `team` or `public` record that names one of them. What else such a record may name was decided later the same day and has its own check, AC-14 |
| AC-7 | Pinning | The stored digest matches the shipped bytes. One altered byte is refused, and the device keeps the pack it had | `state_api` | |
| AC-8 | Network | A local build fetches its pack only with its own files. Installed and offline, it makes no request | `qa_pass_1` | |
| AC-9 | Version mix | Two devices on different packs exchange a signed record both ways. The signature still verifies, nothing is dropped, and the unknown word is named. A record from an unheld pack with the same major version carries no warning; one from an older major version, or from the same version with another digest, does. A record from a newer major version is kept and shown, and cannot be published or restructured. An unknown value is named, and only an unknown `audience` or `publication` value means do not share. A retired term never shows its replacement's meaning | `state_api` | |
| AC-10 | Message | In a short check, a gardener can say what "this device does not know this word yet" means and that nothing was lost | `qa_pass_1` | |
| AC-11 | Public copy | From one synthetic approved work record, all three payloads validate against the pinned lexicon files with the network blocked | `state_api` | |
| AC-12 | Refusals | Each refusal case below produces no payload | `qa_pass_2` | |
| AC-13 | Carried pack | A pack with no signature, the wrong signer or an altered byte is refused, and its text never reaches the on-device agent | `qa_pass_2` | |
| AC-14 | Naming across audiences | In the private checker, a `garden` or `partner` record fails when it links to, names or cites a `team` record or a record for another garden or partner. It passes when it points at a `public` record or one for its own garden or partner, and when a story's text names a person or an organization whose consent passes the story plan's name rule ([K4](spec.md#4-fit-with-earlier-decisions)) | [Story consent plan](../../active/story-template-and-consent/plan.todo.md), step 3 | 20 December 2026: confirmed in the private checker's repository at merge commit `0afa507`, where its whole suite passes, 158 of 158. `SeparateGroupsTest` holds the proof, on invented records. `test_a_garden_or_partner_record_points_only_at_public_ones_and_its_own_groups` covers naming, linking and citing for 21 pairs of audiences, and `test_two_gardens_in_one_graph_keep_their_own_rules` covers two gardens at once. Consent is the exception, and only for a name in a story's text. The maintainer kept it for organizations on 20 December 2026. `test_a_story_for_one_never_names_the_others_organization` shows another group's organization refused without consent and allowed with it. `test_a_story_for_a_garden_names_a_team_organization_only_with_its_consent` shows a `team` organization refused without it. No committed test yet shows a `team` organization allowed with it |

## Refusal cases for AC-12

- Evidence still in the `private-observation` or `candidate-evidence` state.
- An approval from the steward and none from the author, and the reverse.
- An approval for an earlier revision, another destination or a withdrawn record.
- A record whose own type is `never`, `undecided` or unknown to the device.
- A pack that marks a private term `with-approval` while the code's own list does not.
- Any field outside the approved payload.
- Anything [V7](spec.md#3-what-is-public-and-what-never-leaves) lists, with no approval of its own.
- A location field more precise than the approved level.
- A fixed label from our own code that calls the record verified, certified or an impact claim, in any
  shipped language.
- A target from an assessment presented as a measured value.

**What code cannot refuse.** It cannot reliably find a face in a photo, a name in free text,
culturally sensitive knowledge, or an overclaim in someone's own words. Every free-text field and image is therefore shown to the author and
the steward exactly as it will be published, and their approval covers those bytes.

## Test strategy

- **Gate tests (T2 to T5):** fixtures in `scripts/quality/check-ontology.test.mjs`, run with
  `node --test`, then `bun run check --only ontology`. Write each failing fixture first.
- **Unit tests (T6 to T8):** pure functions for the digest, version comparison, term lookup and the
  public copy. Use synthetic records only.
- **Two-device tests (T7, T9):** two separate browser profiles with the network blocked, exchanging a
  real shared file. Simulated storage does not count as proof.
- **Network inspection (T6):** extend the local hub's E30 check, so one list covers every request.
- **Lexicon fixtures (T8):** pin the outside schema files by version and digest. Passing proves the
  shape is valid. It does not prove that a service accepts or displays the record.
- **Not covered here:** writing to a real AT Protocol server. That needs the Certified gates and its
  own authorization.

## Checks on this plan itself

Run when the plan was written, and again after any edit to the ontology:

- `node scripts/harness/plan-hub.mjs validate` passes.
- Every entity id and declared-term id in the ontology appears in the spec's mapping table.
- No file in this hub contains an em dash, a personal name, a private path or private record content.
