# Sharing Linear map

Project: [Impact Publishing and Sharing](https://linear.app/green-goods/project/impact-publishing-and-sharing-8f362015ebda).
These issues moved there in the 21 December 2026 portfolio pass, when Impact Sharing and Report Exports was canceled as merged; its three milestones were recreated there.
Roadmap: [PRD-1241](https://linear.app/greenpill-dev-guild/issue/PRD-1241). Observed 2026-10-16 UTC; Product issues remain Backlog.

| Checkpoint | Issue | Outcome | Native blockers |
|---|---|---|---|
| `snapshot` | [PRD-1255](https://linear.app/greenpill-dev-guild/issue/PRD-1255) | Define the public contribution snapshot | None |
| `pages` | [PRD-1256](https://linear.app/greenpill-dev-guild/issue/PRD-1256) | Publish contribution pages with social previews | [PRD-1255](https://linear.app/greenpill-dev-guild/issue/PRD-1255) |
| `share` | [PRD-1257](https://linear.app/greenpill-dev-guild/issue/PRD-1257) | Share contributions through familiar social tools | [PRD-1256](https://linear.app/greenpill-dev-guild/issue/PRD-1256) |
| `exports` | [PRD-1258](https://linear.app/greenpill-dev-guild/issue/PRD-1258) | Export versioned impact reports | [PRD-1256](https://linear.app/greenpill-dev-guild/issue/PRD-1256), [RESR-77](https://linear.app/greenpill-dev-guild/issue/RESR-77) |

This track is independent of Certified and provider conformance, though its issues now share a Linear project with the Certified track. After `pages`, `share` and
`exports` can run in parallel. Only `exports` depends on the report/certificate meaning in RESR-77. No dates or new
assignees were invented. `status.json` records every thin checkpoint mirror with
`preserve_existing`; confirm the timestamp only after verifying the live records and blockers.
This is an explicit snapshot synchronization, not continuous bidirectional automation.
