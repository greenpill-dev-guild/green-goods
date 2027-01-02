# V3 Web Performance and Device Test Plan

**1 January 2027. Eight owner decisions confirmed; implementation and release proof remain open.** The App is slow even in today's fast mobile lab. Building all seven slices by 3 January is an implementation target; it does not establish performance, recovery, safety, or pilot readiness. This companion to [the V3 plan](../plan.todo.md) and [evaluation](../eval.md) records what is known, what to build first and what needs proof. It records the approved V3 browser-floor direction separately from the currently shipped minimum. D97, E26, E47, E44 and all other acceptance gates remain unchanged. No product code changed for this audit.

## Owner Decisions — 1 January 2027

All eight selections in the Performance & Device Atlas decision export were confirmed as intentional. These are approved directions, not completed implementation or qualification.

| Decision | Scope and next proof |
| --- | --- |
| 1 · Real 2 GB phone speed check | Advisory/non-blocking performance observation only. Measure repeatable speed and memory on one physical 2 GB target; existing functional offline, device, hotspot, custody, privacy and release gates remain independent and mandatory. |
| 2 · Higher V3 browser floor | Approve D139's Chromium 137 and iOS 18.4; Firefox 128 unchanged. Ship an accessible translated update/fallback path for unsupported devices, feature-detect capabilities and preserve manual/native interactions. Do not change the current deployed V2 floor or infer OS/update support from version; verify actual browsers. |
| 3 · Real elapsed E26 | Fourteen actual days regardless of January 3 implementation target, not accelerated or simulated. |
| 4 · December 30 speed fixes into alpha | Approved integration direction now, through normal reviewed PR/current-head CI protection. Verify exact changes and avoid unrelated diff, no automatic merge or deployment. |
| 5 · Private photo execution boundary | No third-party executable code near private photos. Self-host the compressor worker and offline assets; add a strict CSP, verify metadata stripping and no network fallback, preserve native photo handling. |
| 6 · Hold PRD-1764 | Explain mock-auth Home regression (3.47 to 6.63 s), rerun signed-in/cold/warm cases before closure; keep existing startup cap and normal regressions. |
| 7 · RxDB installation direction | Owner approves proceeding in principle with RxDB structured records plus bounded resumable media lane. First reconcile pinned RxDB 17.8.0 / Dexie 4.4.7 peer/storage paths and known dependency/security findings; frozen lockfile, portability and formal E26/E47 proof remain prerequisites to adoption, with independent receipt/authority/device gates. No dependency install or product build is performed by this report. |
| 8 · Optional model on <4 GB devices | Offer only if integrated App device memory/heat/battery, accuracy and offline lifecycle tests pass. TinyASR is the separately approved first implementation candidate; no forced load, unsafe-eval or cloud fallback. Always retain original audio, manual review and typed capture. |

[Unified Green Goods V3 project](https://linear.app/green-goods/project/green-goods-v3-6791e32f4fcf) holds the original interface milestones and seven build slices; Grove and release gates remain separate.

### Complete ranked improvement list

1. Self-host photo compression worker and strict CSP (PRD-1763).
2. Retry persistent-storage request after install/standalone launch; preserve refusal and fallback (slices 1/5).
3. Save recording chunks incrementally; evaluate 32 kbps in EN/ES/PT, optional wake lock (PRD-803).
4. Add calibrated budget-phone CI profile, keep existing lab trend (PRD-1040/PRD-1654).
5. Render useful sign-in HTML first (PRD-1764).
6. Tune shell asset concurrency only after verifying responsiveness (PRD-1764).
7. Use shared abort helper for public steward claims (PRD-1489 is historical Done; follow-up remains a proposal unless covered in a current issue).
8. Translate recorder controls for ES/PT (PRD-803 / Slice 1 scope).
9. Trust write failure over estimated quota; truthful saved state and recovery (slices 1/5).
10. Evaluate non-urgent list filtering/search updates after profiling (PRD-1040).
11. Compare Hub tab-rail scroll timeline with fallback, preserving accessibility (RESR-134).

No new issue is implied by this list. Confirm uncovered items against existing V3 slice scopes before creating a bounded follow-up.

## Baseline and proposed budgets

The [28 December Lighthouse run](https://github.com/greenpill-dev-guild/green-goods/actions/runs/52352209111) used a CI runner with a simulated 1.6 Mbps link, 150 ms latency and a 4x CPU slowdown. It represents a relatively fast phone, not an inexpensive phone from 2020 onwards. The figures below distinguish measured lab/field values from synthetic evidence. Targets are proposals, except the existing startup cap.

| Measure | Observed | Proposed next check | Proposed goal |
| --- | --- | --- | --- |
| App signed-out cold LCP | 11.5 s median (14.2 s on 23 Dec), CI | ≤8 s | ≤5 s intermediate; good CWV is ≤2.5 s |
| Hub signed-out cold LCP | 2.4 s, CI | No regression | ≤2.5 s |
| Website home LCP | 1.1 s, CI | No regression | ≤2.5 s |
| App mobile interaction (INP p75) | 716 ms; 27 readings in 21-person Sept aggregate ([PRD-1040](https://linear.app/green-goods/issue/PRD-1040)) | ≤500 ms after comparable baseline | ≤200 ms |
| App startup compressed JS | 1.17 MiB; existing 1.25 MiB cap ([CI build](https://github.com/greenpill-dev-guild/green-goods/actions/runs/53118384849)) | Stay under existing cap, no increase | ≤1.0 MiB |
| One 12 MP photo, longest offline main-thread block | 131 ms vs ~10 ms in worker, synthetic | ≤50 ms | ≤50 ms, including a ten-photo journey |
| First offline asset tier | 24.4 s at 4 lanes, 15.8 s at 6, synthetic | ≤16 s | ≤12 s |
| Full 260-second voice note | ~3.99 MB; 32 kbps test ~1.01 MB, synthetic | Save incrementally; verify language quality | ~1 MB if speech stays clear |
| CLS | 0 in signed-out CI for App/Hub/website; signed-in not established | Measure signed-in warm journey | ≤0.1 |
| Memory, heat, battery, full storage, low-end model usage and real phone-to-computer sync | Not measured on target phones | Record three real runs and known device conditions | Set numerical limits from evidence; do not invent them |

There is **no controlled measurement across any of the ten evidence areas on a real 2020+ 2–3 GB budget Android phone**. An older, 2017 Android anecdote documented in PRD-1040 is valuable but not the target cohort (RAM and repeatable test conditions unknown). The desktop/emulator/CI reports do not establish those device results. Grove has no comparable mobile LCP baseline and is a desktop browser extension.

## Work in order

| Priority | Work | Existing owner/plan | Evidence and acceptance |
| --- | --- | --- | --- |
| 1 | Serve the photo-compression worker from the App/Hub origin, include it in the offline-ready tier | [PRD-1763](https://linear.app/green-goods/issue/PRD-1763), slices 1 and 3 | No external executable dependency near private media; verify no network offline, identical metadata removal, ordering, size limits and error recovery. Benchmark sequential vs bounded two-image processing; keep sequential if it wins. |
| 2 | Request persistent storage after install and standalone launch; handle quota/write failures truthfully | Slice 1 and slice 5 | Do not report a saved journal until durable; test full disk, refusal, restart and offline export. Keep E26's elapsed retention proof separate. |
| 3 | Store audio chunks as they arrive, preserving the original audio | [PRD-803](https://linear.app/green-goods/issue/PRD-803), slices 1–3 | Kill/reopen during recording, preserve saved chunks; propose ≤5 seconds lost. Test 32 kbps in EN/ES/PT for clarity before changing default. Wake lock where supported, graceful dismissal and no speech model required to save. Translate recorder controls. |
| 4 | Keep the existing fast CI lab and add a calibrated budget-phone lab profile plus warm-workflow trace | [PRD-1040](https://linear.app/green-goods/issue/PRD-1040), [PRD-1654](https://linear.app/green-goods/issue/PRD-1654), all slices | Three comparable runs per route, document CPU index, network and build. Record phase timing and outcome separately from upload/Blockchain wait. Treat emulator results as functional evidence, not hardware speed. |
| 5 | Render sign-in as useful HTML before optional JS; lazy-load nonessential paths; tune shell fetching | [PRD-1764](https://linear.app/green-goods/issue/PRD-1764), slices 1 and 7 | Do not raise startup cap; PR #2274's local mock-auth Home readiness regressed from 3.47 to 6.63 s while Login improved. Explain before closure. Retest wallet/older passkeys, returning sessions, account switch, offline reload, locales, drafts and explicit queued upload. Report offline readiness and first wallet open, not just LCP. Fetch batches only if first interaction does not regress. |
| 6 | Prefer platform features with progressive, tested fallbacks rather than more framework code | [RESR-134](https://linear.app/green-goods/issue/RESR-134), slices 2 and 6 | For Hub tab fade, compare scroll timeline with existing behavior, no CSS scroll-state-only dependency. Use shared abort fallback for the public claim form. Defer list re-renders only after traces. Preserve native touch/scroll/pull-to-refresh, zoom, focus return, keyboard access, reduced motion and all locales. |

The code audit was pinned to [develop d4f33bc3](https://github.com/greenpill-dev-guild/green-goods/tree/d4f33bc3b65c032c584cf4e20226fb6bb0a9edb0). Later changes through b0ccb7959 were tests/docs/QA, not a fresh performance proof. The audited alpha was behind develop and lacked recent speed fixes; the owner has approved bringing the December 30 speed fixes into alpha now through ordinary reviewed PR and CI gates; this report does not merge or deploy them.

## Device and browser evidence

The currently shipped supported minimum remains Chromium 111, Firefox 128 and iOS 16.4. The owner approved the V3 direction of Chromium 137 and iOS 18.4 (D139); Firefox 128 is unchanged by that choice. This requires compatibility and translated unsupported-browser update-screen proof before any target change. It is a browser capability floor, not a guarantee of device performance or an Android OS support/update commitment. New HTML/CSS/browser APIs must use feature detection and accessible fallback. In particular, iPhone 8/X stop at iOS 16; WebGPU availability depends on OS, GPU and browser, not just CPU or RAM. Do not depend on WebGPU or on-device speech for basic use. Preserve typing, local capture and manual sharing; model download is optional and shown before consent. Audio remains the original record.

Suggested physical test devices (not tested, not a buying decision): one 2 GB Android from 2020–2023 and one 3–4 GB Android, test iOS/WebKit supported minimum and one current Android; existing [device benchmarks guidance](https://developer.android.com/topic/performance/benchmarking/benchmarking-in-ci). Examples in the audit include Redmi 9A, Galaxy A03 Core, Redmi A1, Galaxy A04e and Moto E13. Verify the actual device's OS/browser version and RAM at test time. No claim about prevalence.

The owner approved one real 2 GB phone speed check as a **non-blocking performance supplement** to D97's approved computer-based test plan. No device purchase or scheduling is authorized by this report. Functional physical-device, offline, hotspot, custody, privacy and release proofs remain mandatory where the existing plan requires them. CI/browser profiles can show logical behavior with repeatable network/clock and stand-ins; emulators/simulators can test installed lifecycle/permissions; real devices are needed to measure speed, camera/microphone, memory pressure, battery/heat and hotspot sync. Do not treat any of these as interchangeable or waive an existing rehearsal gate. Record fixture/build, browser/OS, installed or tab mode, storage free, network, battery, p50/p75/p90 and sample counts where applicable. No raw recordings, wallet identifiers, or private journal contents in evidence.

## Add performance checks by slice

| Slice | Proposed additional exercise | Existing gates stay |
| --- | --- | --- |
| 1 · Phone journal | Kill during recording and save; reopen offline, low/full storage, persistence retry, ten photos, original audio/typed fallback in three languages | E26, E2, App E30 |
| 2 · Garden on Hub | 500 records, slow CPU, keyboard only and three languages, create/review responsiveness | E15/E16, E31, Hub E30 |
| 3 · Share and review by file | Import/export ten photos with time/peak memory; truncated input, no false durable receipt | E17, E2, file E19, E33–35, E1/E3 |
| 4 · Link through Grove | Cut mid-photo at 400 kbps, resume with no repeat or false delivered; phone hotspot, QR fallback and sealed-file option | E47, direct E19, E32 |
| 5 · Copies and recovery | Restore onto low-space phone; clearly report what could not fit, no phantom success | E15/E16, E24, E2 |
| 6 · Scarce things and promises | Separate profiles and slow link, tap response while syncing, no double spend or duplicate submission | E45/E36 |
| 7 · Remaining functions | Repeat startup/total bundle and warm workflow checks with all core features enabled | E37/E38, E31, E23 |
| Parallel AI | Observe runtime load, cancel, memory and offline/no-network, fallback to typed journal and retain original audio; model/language quality is evaluated separately | E4/E6/E12–14/E29/E32 |

No performance result waives privacy, data custody, authorization, deterministic replay, durable-receipt or release proof. The hybrid sync lab is desktop-only; load sync lazily and check startup budget before adding the runtime, while keeping the sealed-file route ([PRD-1822](https://linear.app/green-goods/issue/PRD-1822)). The 14-day E26 retention interval remains real elapsed time: if it starts 3 January, the earliest full reading is 17 January, not a promised schedule. All existing proof and release requirements remain.

## Sources

- [CI Lighthouse, 28 Dec](https://github.com/greenpill-dev-guild/green-goods/actions/runs/52352209111), [CI bundle measurements, 1 Jan](https://github.com/greenpill-dev-guild/green-goods/actions/runs/53118384849), [PR #2274](https://github.com/greenpill-dev-guild/green-goods/pull/2274).
- [Approved specification and decisions](../spec.md), [evaluation gates](../eval.md), [dependencies](../dependencies.md) and [plan](../plan.todo.md).
- [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/), [storage guidance](https://web.dev/articles/storage-for-the-web), [browser compatibility data](https://github.com/mdn/browser-compat-data), [Android benchmark guidance](https://developer.android.com/topic/performance/benchmarking/benchmarking-in-ci).
