# What to measure

## Starting evidence

For the 28 days ending December 12, 2026, mobile Home on beta had 167 Interaction to Next Paint (INP) observations from 41 people. The 75th percentile was 632 ms and the 90th was 1,363 ms. Production had 19 observations from 10 people, below the 30-observation reporting minimum. INP covers a page lifetime. It cannot identify the slow tap or establish a workflow baseline.

The App timing report had no field samples on December 12. Keep missing and sparse results visible. Recheck after an instrumented build has shipped through the usual release process.

## Measurement design

| Owner | Signal | Guardrail |
| --- | --- | --- |
| Client App runtime | Tab presses, edits and buttons by route class. Split input delay, handler time and time to paint. | Observe only while the App is mounted. Count an interaction once. Record unavailable timings as missing. |
| Shared work and queue modules | Time draft saves, photo preparation, conversion and compression, queue writes, preparation and sync, encoding and send waits. | Keep outcomes and cancellations. A parent operation may include its children. Never add overlapping durations or charge upload and chain waits to the tap. |
| App analytics | Compare beta and production by release, device class, browser or installed mode, route, action and outcome. | Use fixed categories and a fresh anonymous identity per event. Exclude URLs, text, media details, wallet, session and replay identifiers. |

Preserve the draft policy of sampling 25% of eligible clicks and keydowns from 16 ms on supported browsers and tracking completed workflow phases separately. Keep local traces synthetic. Offline saves, retries and queue recovery must work even when timing collection fails.

Use the App project and the registered `performance.warm-app` and `performance.mobile-inp` questions in [the PostHog registry](../../../.claude/context/posthog-questions.md). Recover the draft entries if absent. Suppress per-group percentiles below 30 observations. Workflow counts represent events, so keep those breakdowns private. No database migration, indexer schema change or new onchain call is needed.
