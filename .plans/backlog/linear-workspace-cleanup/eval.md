# Verification and review

## Acceptance checks

| ID | Boundary | Check | Owner | Evidence |
|---|---|---|---|---|
| AC-01 | Inventory | Page all five teams and all record types. Compare unique IDs, status groups and counts. | Workspace editor | December 18 readback covered 359 open issues, 36 projects, 13 initiatives, 31 customers and 174 needs. |
| AC-02 | Initiatives | Wording matches approved outcome, date and evidence. Health, scope and owners unchanged. | Workspace editor | Seven cards link to matched registers. The eighth active or proposed card already linked its register. Native ownership, targets and health were preserved. |
| AC-03 | Projects | Each open project has a summary. Check owners, milestones, target dates, statuses and initiative membership before and after. | Workspace editor | All 21 open projects have summaries. Ten project records were edited. Milestone definitions, dates and strategic links were preserved. |
| AC-04 | Issues | Verify missing activity labels, title and description changes, and any added references. No false blockers or changes to commitments. | Workspace editor | All 137 edited issues were read back. No activity or description gaps remain. Existing owners, deadlines, priorities, workflow states and blocking links were preserved. |
| AC-05 | Customers | Preserve unique external IDs, domains, owners, status and tier. No merge or deletion. | Workspace editor | One display name standardized. Owner, tier, state, external IDs and domains matched all 31 original records. |
| AC-06 | Feedback | Every edited need keeps its source, attribution and delivery link. No invented attribution. | Workspace editor | Five need descriptions clarified. All 174 needs kept their customer, issue and project associations, priority and source URL. |
| AC-07 | Release protection | Compare v2.2.0 issue membership, priorities and milestones. Confirm the earlier release stays open pending review. | Workspace editor | All 116 open v2.2.0 records kept their original milestones and priorities. Four open records remained in v2.1.0 on December 18; each was moved or closed on December 21 and v2.1.0 is Completed. |
| AC-08 | Joint review | Verify every consequential decision with the maintainer before execution. | Maintainer | Batch 1 accepted and applied on December 21 and read back. PRD-978 and the v2.1.0 closure followed on the maintainer's answer. Batches 2 and 3 and the Safe chain parking were accepted and applied the same day, and each record and view was read back. The last three questions (GROW-48, MAR-49 and RESR-104's date) were answered and applied the same day. The portfolio streamlining finished the same evening with 16 open projects and 6 live initiatives, every change accepted in its own decision batches and read back. |
| AC-09 | Second pass | Re-read live counts, apply only editorial corrections and read every write back. | Workspace editor | December 21: 375 open issues, 23 open projects, 31 customers, 174 needs. Six initiative cards and one project corrected and read back with protected fields unchanged. v2.2.0 keeps its 27 phase issues and milestones. |
| AC-10 | Consolidation pass | Sort every open issue into one outcome, take each consequential item to the maintainer, apply only the accepted ones and read every write back. | Workspace editor | December 23: 368 open issues sorted and 286 Backlog issues read. 7 Done, 2 duplicates, 3 canceled and 30 moved to Backlog on the maintainer's answers; three projects merged and closed, leaving 356 open issues and 13 open projects. No v2.2.0 phase milestone changed. |

## Recheck

- Compare the retrieved record with the intended edit, including original links and formatting. Inspect changes in both directions of a new relation. Identify independently edited records separately. Do not undo changes by other people.
- Report the denominator for each count. Open means Triage, Backlog, Todo, In Progress or In Review. A past due date or 30 days without an edit is a review signal. An editorial update can reset the last-edited time, so retain the original review list for the handoff.
- Run `node scripts/harness/plan-hub.mjs validate`, the selected formatting check and `node scripts/quality/check-regrowth.mjs --base origin/develop`. Verify local links and review the final file list. No runtime or UI changes are part of this work.
- Stop if a write changes a protected field, a link resolves to a different record, or the evidence conflicts. Re-read and isolate the specific decision. Preserve other independent work.
