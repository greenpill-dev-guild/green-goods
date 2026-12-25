# Resume the App responsiveness baseline

**Stage**: backlog
**Status**: deferred on 2026-12-13
**Linear Issue**: [PRD-1040](https://linear.app/green-goods/issue/PRD-1040/measure-and-trace-in-app-pwa-responsiveness)
**Linear Source**: source:plans

## Where work stopped

The local draft on base `7fcbf9ecf` covered Shared timings, the Client observer, analytics filtering, tests and a warm App benchmark. The 19 changed files were uncommitted. The base commit alone will not recover them.

The last checkpoint ran the staged-module and ontology checks, including 103 ontology tests. Missing worktree dependencies blocked 13 checks. A cached Playwright runner exited with `ERR_MODULE_NOT_FOUND` before any measurement. There was no trace or timing result. This is historical context only.

## Restart in order

- [ ] **Recover the draft.** Compare the current source and any remaining worktree changes with the [measurement design](spec.md). Look for `pwa-timing.ts`, `pwaPerformance.ts`, the PostHog registry entries and `tests/specs/client.responsiveness.ci.spec.ts`. Preserve unrelated edits. When work resumes, use the existing PRD-1040 record and the [Plan Hub commands](../../README.md).
- [ ] **Prepare the worktree.** Check the dev machine at the intended checkout. With dependency approval, run `bun install --frozen-lockfile`, the repo’s `bun run postinstall` if lifecycle scripts were skipped, and `bun run --cwd packages/indexer codegen`. Verify the workspace Playwright CLI and matching Chromium. Avoid a cached global runner.
- [ ] **Verify Shared first.** Exercise the recorder, privacy filter, autosave, media and queue paths. Add missing coverage for failure, cancellation and offline recovery. Keep transaction and retry behavior unchanged.
- [ ] **Verify the Client.** Check listener cleanup, sampling, phase arithmetic and local-only trace capture. Replace or validate the malformed one-pixel warm-up PNG before relying on browser decoding. Confirm the offline path has already loaded the compressor.
- [ ] **Capture a baseline.** Follow [the evaluation plan](eval.md). Keep three comparable traces, medians, ranges and missing phases. Verify normal Client CI retains the trace on success. Record field coverage separately.
- [ ] **Select one follow-up.** Rank by measured cost. Compare the same scenario before and after each change. Do not set a regression threshold until repeatability is known.

## Follow-up comparisons

| Existing issue | Compare on the same device profile |
| --- | --- |
| [PRD-1760](https://linear.app/green-goods/issue/PRD-1760/save-draft-notes-without-rewriting-unchanged-attachments) | Ten settled text saves with zero and five photos. Count attachment bytes and measure visible feedback. |
| [PRD-1761](https://linear.app/green-goods/issue/PRD-1761/load-one-thumbnail-for-each-visible-pending-submission) | One and twenty queued submissions. Measure first usable row, bytes read and live previews. |
| [PRD-1762](https://linear.app/green-goods/issue/PRD-1762/load-a-gardeners-work-history-one-page-at-a-time) | Histories with 50 and 500 records. Compare decoded rows, response bytes and first usable page. |
| [PRD-1763](https://linear.app/green-goods/issue/PRD-1763/keep-the-app-responsive-while-preparing-several-photos) | Sequential versus two-at-a-time photo preparation. Check first feedback, long frames, failures and memory. |

Cold loads have their own baseline in [PRD-1759](https://linear.app/green-goods/issue/PRD-1759/catch-mobile-load-regressions-in-the-browser-checks). It precedes App startup work in [PRD-1764](https://linear.app/green-goods/issue/PRD-1764/run-less-javascript-before-the-app-shows-home-or-login) and Website homepage work in [PRD-1765](https://linear.app/green-goods/issue/PRD-1765/show-the-website-homepage-before-the-full-app-loads). Keep these results separate from warm-session measurements.
