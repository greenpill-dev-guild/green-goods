# Claude design results: plant identification flow

**Date**: 2026-09-29  
**Artifact**: [Download the original HTML from GitHub](https://github.com/greenpill-dev-guild/green-goods/blob/8390a05235145f3ccddcdcf5c3abca78fa69ff53/.plans/ideas/plant-identification/artifacts/plant-identification-flow.html) using **Download raw file**, then open the saved file in a browser. The file runs offline.

**Screenshots**: [artifacts/screenshots/](../artifacts/screenshots/) (24 PNGs, 2.1 MB, captured at the device frame's real pixel size)  
**Check results**: [artifacts/eval-walk-results.json](../artifacts/eval-walk-results.json) (85 scripted checks) and [artifacts/axe-results.json](../artifacts/axe-results.json) (12 screens)

## Rendered proof label

Isolated artifact. Engine: headless Chromium 148 driven by Playwright 1.60 from the repository's `node_modules` for the scripted walk, the axe pass and every screenshot; the Claude desktop built-in browser pane (Chromium) for interactive spot checks. Viewports: the 390 × 844 mobile frame and the 1100 × 780 desktop frame, both inside a 1400 × 1040 page. These captures cover the standalone mock. The authenticated-session check applies when production work touches an authenticated surface.

The mock spent no credits and made no network request. Every score, taxon id, content hash and health condition is a synthetic UI example.

## Recommendation

I recommend the **A+ overlay**. The compact card shows the common and scientific names, source, Details and Change. On Survival Check and Maintenance it also shows the health status, starting with “Health not checked”. A second photo that supports an existing entry gets its own status row. Both rows can appear together. Compare `01-media-layout-a-guava.png`, `02c-media-layout-a-plus-tomato-health.png` and `02b-media-layout-b-tomato-health.png`.

Why not A alone: on the two health actions, Check health and Include end up a sheet away, and a paid, deliberate request should be visible where the photo is. Why not B: the expanded card covers 40 to 70 percent of a 4:3 photo on a phone once the health row is present, and its "Added to Species planted" line repeats what the plant name already says. A+ keeps B's only two informative rows and A's photo visibility. All three layouts share one behaviour; only the card changes.

Two secondary calls the artifact takes and the review should confirm:

- Removing an identification and removing a photo stay separate operations. Keep entries with a gardener-entered amount or note when their last photo is removed. The mock does this for quantity and ordinary notes but loses an edited health note when that is the only edit.
- A health suggestion becomes a note on the plant entry only when the gardener includes it, and the note text is editable. Nothing in the flow ticks Pest control or records a treatment.

## What the artifact does

Reviewer bar (outside the gardener experience): layout A / A+ / B, mobile 390 / desktop preview, action selector (the five launch actions plus Learning Reflection and Solar Site Setup as scope controls), online/offline, Reconnect, credits (with Set 0), Hold analyses / Complete held, metadata preview, recipes, Reset. State persists in `localStorage` (key `gg-plant-id-mock-v1`); Reset clears it. The page opens with one planting photo already taken and nothing identified, so the first view shows the Identify control.

Screens: Media (photo cards with independent preview, replace, remove and Identify controls; identifying, queued, suggested, ambiguous, no-plant, failed, credit-limit and photo-changed states; first-use explanation), plant disclosure sheet, Change sheet, Details (real fields from `agro.ts` plus editable plant rows per action), Review (publication reminder, pending-analysis notice, edit without losing state), saved work (gardener view, later results, attached updates, steward preview as a centered dialog on desktop and a bottom sheet on mobile), and the garden report concept (relationship filters, source filter, unallocated and unknown amounts, drill-through to the source work).

## What the September evaluation covered

The September run recorded 85 passing assertions, zero page or console errors, and no axe violations across 12 screens. The scenario codes below identify the recorded assertions. A November 29 check of the same archived mock in offline Chromium 158 found the exceptions listed below. Use the [follow-up cases](../eval.md#follow-up-cases-before-promotion) when reviewing a revised design.

| eval.md scenario | Result | Evidence |
|---|---|---|
| Planting success | Pass. Identify guava; overlay; Species planted fills; total, participants and per-species counts stay editable. | S1, `01`, `02`, `07` |
| Ambiguous identity | Pass. Three chips wait for a choice; Details and Review agree; the top guess stays as the original in the disclosure. | S3, `03`, `12` |
| Preserve measurements | Pass. Choosing Strawberry guava keeps the 8 seedlings and the note. A free-text edit keeps the amount and the original taxon reference, with no taxon assigned to the typed name. Typing the suggested name back restores its taxon. | S1, S4b |
| Manual value conflict | Pass. Failed request, typed "Cashew", Try again suggests Mango: the overlay asks Keep or Use, nothing is overwritten. | S5, `04` |
| Duplicate evidence | Pass. A second guava photo supports the existing entry with the amount unchanged; Add as a separate entry still works. | S2 |
| Remove/replace photo | S6 covered an empty generated entry and replacement of photo bytes. Removing the last supporting photo or identification also deletes a gardener-edited health note when it is the row’s only manual input. | S6, `19` |
| Site assessment | Pass. Identification enters Existing plants; only Add to planting plan creates a Planned entry, measured against Planned Seedlings. | S7, `10` |
| Harvest | Pass. 12 kg with 8 kg tomato shows 4 kg unallocated; 13 kg is rejected and blocks Review; no Check health control. | S8, `09` |
| Optional health | S9 covered a separate simulated credit and an editable note. Removing the note clears the plant row’s observation. The metadata still includes the prediction and its score. | S9, `02b`, `02c`, `11` |
| Offline queue | S10 covered cancellation, retained edits and a second reconnect. With two photos queued and one simulated credit left, reconnect completes both requests. | S10, `05` |
| Late result | S11 attached a successful late result to work with no plant rows. A failed request or an exhausted balance after submission leaves saved work showing “Still identifying”. | S11, `14` |
| Failure/credit limit | S5 and S12 covered failure or zero credits before submission and opening results without spending. See Offline queue and Late result for failures after queuing. | S5, S12, `06`, `06b` |
| Action scope | Pass. Learning Reflection and Solar show no Identify; Planting and Harvest show no Check health; Survival and Maintenance do. | S8, S9, S13 |
| Review/saved work | S15 compared gardener and steward views and kept approval separate from identity. After saving an 8 kg tomato row and switching to Planting, the saved Harvest metadata preview keeps the value 8 but loses its unit. | S15, `13`, `15`, `16` |
| Report | S17 traced the fixture’s 20 seedlings to 13 allocated and 7 unallocated. A new submission with 20 seedlings and no species rows instead increases the total labelled as predating plant entries, with no link back to that work. | S17, `17` |
| Privacy | The first-use notice says removed suggestions will stay out of the submission. Removing a health note while keeping the plant leaves the predictions and scores in the simulated public metadata with `includedByGardener: false`. Resolve this discrepancy before testing with real photos. | S1, S11, `20` |

The saved results record passing accessible-name and 44 px target checks without identifying the screen tested. In the November check, the saved-work view toggle measured 36 px high and a report source-work button measured 39 px high, both without an expanded hit area. On a photo card the tab order runs preview, replace, remove, then overlay actions; sheets are `role="dialog"` with `aria-modal`, take focus on open, close on Escape, return focus to their trigger, and make the app inert behind them; asynchronous outcomes announce through one polite live region (errors through the alert region), mirrored in the reviewer bar's "Last announcement"; `prefers-reduced-motion` collapses every animation; `prefers-contrast: more` makes the light card solid.

Not measured: contrast of the thick material over the busiest stand-in photo was reviewed by eye only. The card is 88 percent linen with an 8 px blur; ink and stone text read clearly on every stand-in, but a photo with white highlights under the card would need a real check.

## Component mapping

Client, from `@green-goods/shared` and the client views the artifact mirrors:

| Mock piece | Existing primitive or view | Note |
|---|---|---|
| Photo card, preview, remove | `WorkMediaPhotoCard` (`data-pressable="media"` preview button, `IconButton` remove) | Add Identify as a sibling `Button` (`emphasis="secondary" size="compact"`, `RiLeafLine`) inside the card, never inside the preview button. "Replace photo" is a mock-only control; see Q4. |
| Light card | New: `PlantIdentificationCard` | Thick material tokens (`--color-material-thick`, `--blur-material-thick`), 12 px concentric corner, `role="group"` with a name per photo, tones from `pwaStatusStyles`. Solid under `prefers-contrast: more`. |
| Overlay statuses | `pwaStatusStyles` warning / information / error / success | Icon plus text every time; colour is never the only signal. |
| First-use, disclosure, Change, picker, remove-photo, attach-update | `DialogShell` (`sheetSize` compact / tall / full per DL-014) with `actions` through `SheetActions` (DL-016), `SheetHeading` in bodies; `ConfirmDialog` for remove photo | Below 640 px they render as `PwaSheet`; from 640 px as centered dialogs, which the desktop preview shows. |
| Suggestion chips, category tags, report filters | `Chip` (`aria-pressed`, or `role="radio"` inside a group) | |
| Suggestion radio rows | None exact | Closest are `ConfidenceSelector`'s radio chips or `ListPrimitives` rows with `role="radio"`; flagged as a primitive gap. |
| Fields | `FormInput`, `FormSelect`, `FormText`, `Switch` via `FormFieldWrapper` | The two-line hint slot and 16 px corner are kept. |
| Plant rows | `WorkRepeaterInput` pattern in `Details.tsx` | Extend a row with the origin line, evidence thumbnails, the health note block and the stale-photo notice; keep Add and Remove as secondary buttons. |
| Allocation line | `Alert`-style status with `role="status"` | Neutral, ok and error tones. |
| Review plants, saved work | `WorkView` details plus a new Plants section; `StatusBadge` for status | Publication reminder as `Alert variant="info"`. |
| Later result, attached update | New cards on the saved-work view | Depend on the update design (Q5). |
| Steward review | `AdminDialog size="lg" tone="garden"` hosting `MediaEvidence`, `SubmissionDetails`, `ReviewForm` | `renderMetadataDetails` in `helpers.tsx` needs a structured branch for `details.plants`; the mock's `adminPlant` block is the proposal. Status pills follow the `WorkDetailStatusBadge` pattern. |
| Garden report | None; future design | `Chip` filters, `NativeSelect`, a plain table. Numbers only from entered amounts. |
| Icons | Remixicon: `RiLeafLine`, `RiCloseLine`, `RiZoomInLine`, `RiCameraLine`, `RiCheckLine`, `RiErrorWarningLine`, `RiInformationLine`, `RiWifiOffLine`, `RiRefreshLine`, `RiHeartPulseLine`, `RiHistoryLine`, `RiScales3Line` | The artifact draws stroke approximations inline. |

Copy follows the gardener voice in the client contract (second person, concrete, no blame) and utility copy in the steward dialog. Strings are English only; production needs en, es and pt.

## Metadata proposal shown in the reviewer panel

`details.plants[]` (relationship, names, taxon reference when known, name origin, optional quantity with unit, notes, supporting identifications and photos, health observation with origin) and `plantIdentifications[]` (photo index and synthetic content hash, provider and product, synthetic model version, timestamps, suggestions with probabilities, selection with the original taxon or the manual name, health predictions with `includedByGardener`). Updates attached after submission are a separate list, never merged into the snapshot. The panel states what is deliberately absent. These shapes are for review, not a schema contract; the spec's integration notes about `work_metadata_v2`, the form schema and the encoder still apply.

## Questions for selection

1. Layout: A+ as recommended, or A or B as built?
2. Health: keep the note on the plant entry (as mocked), or hold health observations in their own list? Should a health-only check be allowed on a photo that has no plant entry yet? The mock requires an entry first.
3. Credits: the mock charges one credit for any completed response, including "no plant found" and ambiguous results, and none for a failed request. Confirm against the account's billing before copy promises anything.
4. Photo replacement: the app has remove and add, not replace. Is byte replacement a real flow (edit, crop, retake), or should the invalidation design apply only to crops?
5. Later results: the mock attaches an update as a separate record the steward sees under the submission. Who may attach (gardener only?), what the record is on chain or off chain, and whether reports count it.
6. Ambiguity rule: the fixture flags ambiguity by hand; production needs a calibrated threshold (for example top score under 0.5, or the gap to the second under 0.15) tuned on local photos.
7. Manual names: free text, as mocked, or matched against a species list when possible?
8. Report semantics: per-work allocation lines plus garden totals, with legacy works as "unknown", as mocked, or a different grouping?

## Limits and deliberate omissions

- Isolated mock: no authentication, PWA shell, service worker, upload, signing or attestation; Submit only stores a snapshot on the page. The Intro step, audio notes, video, HEIC pending tiles and the drafts sheet are not simulated.
- Light theme only; no dark mode. English only; no haptics.
- The camera and gallery are replaced by a picker of labelled stand-in illustrations; the reviewer bar, the picker's outcome hints and the report banner are reviewer tooling, not product UI.
- Prior works in the report are synthetic; session-saved works join them.
- Scores, taxon ids, content hashes and reference text are synthetic, and the reference and care text is illustrative rather than provider content.
- The original Playwright and axe scripts ran from a session scratchpad. The hub retains their results. To repeat the scenarios manually, download the archived HTML and follow the [evaluation criteria](../eval.md) using the reviewer controls.
