# Plant Identification — Design Evaluation

**Status**: Mock evaluated on 2026-09-29. See the [scenario results and screenshots](handoffs/claude-design-results.md).

**Last Updated**: 2026-11-29

## Mock completion criteria

Use a deterministic interactive artifact with labeled synthetic fixtures. State must carry through the flow; disconnected screenshots are insufficient. No live Kindwise, wallet, upload or credit consumption.

| Scenario | Observable pass condition |
|---|---|
| Planting success | Identify guava; a light overlay appears; Species planted fills. Existing quantities/participants remain usable. |
| Ambiguous identity | Select an alternative; Details/Review agree. Original prediction remains in provenance disclosure. |
| Preserve measurements | Enter quantity/notes, change suggested name, and retain human input. |
| Manual value conflict | A conflicting manual name receives a visible choice, never silent replacement. |
| Duplicate evidence | A second guava photo supports an existing entry without doubling quantity. Distinct entries remain possible. |
| Remove/replace photo | Resolve stale results/rows visibly and preserve human-entered work. |
| Site assessment | Existing plants auto-fill; Planned plants changes only on explicit Add to planting plan. |
| Harvest | Name fills, weight stays manual. Total 12 kg with 8 kg allocated shows 4 kg unallocated. |
| Optional health | Separate request shows a possible issue; gardener can include/remove/correct it. No treatment is inferred. |
| Offline queue | Explicit tap queues an intent; pending state/cancel work. Reconnect simulates analysis without duplicates or losing edits. Manual entry remains usable. |
| Late result | Simulate submission before analysis finishes; show the labeled later result and deliberate separate update. Submitted metadata never silently changes. |
| Failure/credit limit | Preserve draft/manual input; retrieving/displaying results does not request new analysis. |
| Action scope | Five confirmed actions offer identification. Learning Reflection and an unrelated action do not. Health appears only in Survival Check and Maintenance. |
| Review/saved work | Final entries, measurements and photo links agree; identity/health suggestion differs from work approval. |
| Report | Observed/planted/harvested remain separate; unknown/unallocated amounts are visible; contributing work opens. |
| Privacy | Explain third-party processing and public publication. Metadata preview contains no provider secrets or precise location. |

## Follow-up cases before promotion

The November review reproduced these gaps in the archived mock. Use the same synthetic fixtures to check a revised design.

| Case | Expected result |
|---|---|
| Remove a health note, keep the plant, then submit | Inspect the submitted metadata. Its health predictions and scores must match what the gardener agreed to publish. If the notice promises exclusion, those fields must be absent. |
| Edit only the health note, then remove its last photo or identification | Keep the gardener’s text or ask before discarding it. Exercise both removal controls. |
| Queue two photos with one simulated credit, then reconnect | Only one request can spend the credit. Show the other as unsent and keep the draft editable. |
| Submit a queued photo, then simulate a failed response or zero credits at reconnect | Saved work leaves the pending state and explains the outcome in both cases. The submitted metadata stays unchanged. |
| Save an 8 kg tomato row, change the reviewer action to Planting, then reopen the saved Harvest metadata | The saved value and its kg unit survive switching actions and attaching a later result. |
| Submit 20 seedlings with no species rows and open the report | The unknown-species total links back to this work. The label also fits a newly submitted record. |
| Measure the saved-work toggle and report source links | Check the actual hit areas against the mock’s 44 px target on both layouts. |

## Design comparison

Compare (A) compact name/source overlay with Details disclosure and (B) slightly expanded light overlay with visible Added to Details state. Domain behavior stays identical; compare readability, photo visibility and field effort.

Inspect 390 px mobile and desktop. Test keyboard access, reachable preview/remove controls, touch targets, contrast over busy photos, focus return, non-color statuses, reduced motion and accessible asynchronous announcements.

## Research limits

Synthetic scores/diagnoses prove UI behavior only. They establish neither Kindwise accuracy nor local health suitability. A real pilot still needs representative plants/photos and approved account/credit/retention configuration.

## Evidence to return

Return the artifact, layout recommendation, tested interactions, remaining questions and screenshots labeled with engine/session, viewport/date. A standalone artifact uses an accurate isolated-artifact label; it is not authenticated gardener or installed-PWA proof. If rendered inspection is unavailable, record `none`.

The mock does not establish production readiness. Select fresh code checks after implementation approval.
