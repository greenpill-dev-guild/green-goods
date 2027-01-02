# Local Speech and Multilingual Retrieval: Lab Findings

**1 January 2027 | Research evidence, not a product acceptance result.**

Audio stays useful even when speech recognition does not run. Keep the App's recording and typing route available offline. Test TinyASR as an optional local speech worker before choosing a phone model. For Grove's desktop retrieval, multilingual E5-small WASM is the leading candidate from this comparison. Neither is an approved production dependency or a passed device gate.

This report supplements the [local plan](../plan.todo.md), [evaluation](../eval.md), and [decisions](../spec.md). It changes no decision or exit. The current English-only pilot transcription scope (D77/E29) remains. Spanish and Portuguese are first-class evaluation targets; their recordings remain recordings unless the owner approves a supported language route after testing.

## Speech: TinyASR is worth a phone prototype

The same 12 synthetic 6–8 second recordings were used for comparisons of English, Spanish and Brazilian Portuguese: three clean clips and one nominal 15 dB noise clip per language. Each checks three meaning groups (activity/quantity, negation or correction, and another key fact or need). A case passes only when every group is preserved; written number forms, punctuation and accent marks do not matter. These are engineering screens, not a word error rate estimate or an independent native-speaker evaluation.

| Model / route | EN passed | ES passed | PT passed | Download | Memory |
| -- | --: | --: | --: | --: | -- |
| Whisper tiny.en q8, desktop browser | 3/3 clean (separate earlier test) | Not supported | Not supported | 43.0 MB | 1.405 GB peak renderer RSS |
| Whisper Base multilingual q8, desktop WASM | 4/4 | 1/4 | 1/4 | 79.7 MB | 2.615 GB peak renderer RSS |
| Whisper Small multilingual q8, desktop WASM | 3/4 | 3/4 | 3/4 | 251.9 MB | 5.726 GB peak renderer RSS |
| Whisper Medium multilingual q8, local desktop CPU | 4/4 | 3/4 | 3/4 | 778.9 MB | 10.534 GB peak process RSS |
| TinyASR shared EN/ES/IT/PT pack, desktop WASM file beam 1 | 1/4 | 3/4 | 4/4 | 35.0 MB incl. VAD and runtime | 291 MB peak dedicated worker renderer RSS |
| TinyASR file beam 4, same WASM runtime | 2/4 | 3/4 | 3/4 | Same | Same process peak |

TinyASR's official source and single-thread SIMD WASM artifact were pinned and checked against Git blob hashes; its compressed model and VAD were checked against official LFS SHA-256. One shared language pack provides EN, ES, IT and PT with explicit language choice. Model license and source license are Apache-2.0. It transcribes; it does not provide the direct speech-to-English translation evaluated with Whisper. Direct English translation from Spanish and Portuguese Whisper samples was not reliable enough, including unit and negation errors. Preserve original audio and original-language transcript separately from any reviewed translation.

**What actually ran.** 84 Node WASM rows (three repeated file passes for each beam plus a simulated stream per fixture) and 36 desktop Chromium-based browser WASM rows (one pass per mode). The browser ran a dedicated worker in an isolated extension, with verified artifacts provisioned locally, CDP offline and external interception enabled. No HTTP(S) or WebSocket requests were observed across page, service worker and worker during inference; a missing model failed without network; an unsupported language was rejected. This was not the deployed App PWA's cache lifecycle or an OS-level packet audit.

| TinyASR measured outcome | Node WASM | Desktop browser worker WASM |
| -- | --: | --: |
| Model load, excluding local read/instantiate | 97 ms | 93 ms |
| File beam 1 median per recording / compute real-time factor | 526 ms / 0.073 | 504 ms / 0.071 |
| File beam 4 median / compute real-time factor | 556 ms / 0.078 | 543 ms / 0.075 |
| Simulated stream compute median / real-time factor | 3.332 s / 0.488 | 3.236 s / 0.452 |
| Simulated stream final after stop, median/max | 521/812 ms | 394/616 ms |
| Linear WASM memory | 92.2 MB | 92.2 MB |
| Peak process/renderer RSS | 250.1 MB | 291.0 MB |
| Renderer baseline RSS and incremental peak | Not sampled | 88.9 MB / 202.2 MB |
| Renderer physical footprint peak | Not sampled | 178.3 MB |

The sum of browser process RSS is 892.6 MB, including other processes in the disposable profile; it is not an App-only memory measurement. Desktop process measurements are not an Android RAM estimate. Audio chunks were supplied rapidly, not paced by a microphone. The source was inspected but the binary was upstream-published, not rebuilt from source in the lab. No native build or physical Android/iOS test ran.

**Quality limits.** Every TinyASR mode retained the explicit negations and prior correction, but only 8/12 recordings passed the complete meaning rubric. English clean/noisy wheelbarrow became “wheeled arrow”; beam 1 mangled English kWh (beam 4 restored it). Both beams changed Spanish 1.5 kWh to kW. Portuguese beam 1 retained all four synthetic meaning sets; beam 4 changed watering seedlings to carrying them. File beam 1 and streaming beam 1 both scored EN 1/4, ES 3/4, PT 4/4; beam 4 scored EN 2/4, ES 3/4, PT 3/4. File mode repeated text consistently in Node. These are useful reasons to keep a draft and correction route, not a basis for a language rollout or a payment/claim decision.

### Artifact pins

- [TinyASR source, exact commit](https://github.com/dkaraush/tinyasr/tree/82df8aaa266baacd80f54f80459028dd24e55b31) and [official pinned model files](https://huggingface.co/TelegramMessenger/TinyASR/tree/688bb321efd4609a4ff1378647faba0a6ce4e48e). Single-thread SIMD `web/tinyasr.wasm` SHA-256 `feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7`, 885,977 bytes.
- `models/en-es-it-pt.tzf.gz`: 32,201,841 bytes, SHA-256 `7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20`.
- `models/silero_vad.onnx.gz`: 1,936,861 bytes, SHA-256 `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13`.
- Combined compressed files plus runtime 35,024,679 bytes; expanded 40,013,649 bytes. App glue, cache overhead and optional language-ID/punctuation files are not included. Use explicit EN/ES/PT choice in the first prototype; no code-switch claim.
- Other candidates: [Moonshine streaming](https://moonshine-voice.readthedocs.io/en/stable/models/available-models/) supports EN/ES speech but not PT speech; [Vosk](https://alphacephei.com/vosk/models) has separate small native EN/ES/PT models, with weak published PT error rates; [Whisper.cpp](https://github.com/ggml-org/whisper.cpp/blob/master/models/README.md) may reduce memory, but does not establish meaning fidelity. [Android on-device SpeechRecognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer) is native API 31+, not a portable PWA API; availability and languages are device-specific. These remain untested alternatives, not dependencies.

## Grove: multilingual evidence retrieval

The same 8 synthetic topics in three written languages yield 24 queries and 24 passages, with 72 query/target-language rankings per trial. Adjacent distractors include consumption versus generation, watering estimate versus irrigation need, and activities versus approval. Each backend ran two passes in an isolated browser profile with pinned assets, no external inference requests, blocked intentional egress controls, and missing-model failure.

| q8 encoder / browser route | Download | Top 1 / 72 | Top 3 / 72 | ES/PT query top 3 / 48 | Median per embedding, first/warm | Peak renderer RSS |
| -- | --: | --: | --: | --: | --: | --: |
| Nomic WASM | 138.01 MB | 46 | 64 | 43 | 41.59/40.24 ms | 1.480 GB |
| Nomic WebGPU | Same | 49 | 64 | 43 | Not stated | 1.440 GB |
| E5-small WASM | 135.39 MB | 46 | 67 | 45 | 8.51/7.73 ms | 1.533 GB |
| E5-small WebGPU | Same | 48 | 68 | 46 | Not stated | 1.772 GB |

Repeated within-backend rankings were equal (72/72). Cross-backend min cosine was 0.997423 for E5 (passed 0.99 comparison threshold), 0.979019 for Nomic (failed); identical cross-backend rank positions 67/72 and 63/72 respectively. A separate native Node CPU comparison gave E5 top-three 70/72 and Nomic 64/72; native/browser exact vector parity was not measured. Top-one is not universally better with E5. This is a small synthetic search corpus, not production relevance or the separate E4 connection/abstention gate.

E5 is a candidate for better multilingual candidate recall, not automatic selection of evidence. Use exact IDs, source versions and authorization filters before reading or embedding any source. Readers review retrieved sources and can correct or reject suggestions. Keep Nomic as the control and the existing RESR-121/PRD-1656 G0 rerun separate. The frozen larger Nomic G0 corpus gave combined top-one 30/40 WASM, 32/40 WebGPU, top-three 39/40 both; parity and constrained timing did not pass/complete, and the strict seeded-run metric failed on two same-origin packaged script intercepts despite zero external inference requests. Preserve failed evidence and complete that rig/gate rather than marking it passed with E5.

Pins: [multilingual E5-small ONNX conversion](https://huggingface.co/Xenova/multilingual-e5-small/tree/761b726dd34fb83930e26aab4e9ac3899aa1fa78) ([upstream MIT model](https://huggingface.co/intfloat/multilingual-e5-small); conversion metadata lacks a separate declared license, review before distribution); [Nomic Embed v1.5](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5/tree/e9b6763023c676ca8431644204f50c2b100d9aab), Apache-2.0. Both browser passes used Transformers.js 4.3.2. No new runtime dependency or index migration is approved.

## Suggested next prototype and acceptance budget

1. Keep typed and audio capture first. An optional worker accepts a chosen language, a verified artifact version, and the original local recording; file transcription gives an editable draft, with optional provisional streaming. Test an isolated PWA worker/service-worker cache (not a production dependency), then a native comparison only if the browser path cannot meet the target. Missing/unsupported/declined/failed model leaves the recording and typed path intact. Never fall back to remote speech, even if the device reconnects.
2. Measure one real Android 2020-era or newer class device with 2–3 GB RAM and Android 10/11 where available, a 3–4 GB Android 12+ device and a current midrange control, plus the existing plan's simulator and emulator code paths. Proposed handset speech feature targets: optional package including runtime <=50 MB compressed; incremental peak RSS <=200–300 MB or <500 MB total app/renderer on the constrained phone; cached cold load <=10 s, compute RTF <=1, p95 final after stop <=3 s for 10-second streaming audio. Record actual OS/browser, available RAM, whole app memory and physical footprint where supported. These are proposed feature targets; settled product/device gates remain as written.
3. Repeat at least three times per device and mode; 5–10, 30, 60 and 120 second audio, 20–30 sessions per device, cold provision and warm airplane-mode restart, interruption/storage eviction/low storage, UI responsiveness, battery/heat, one-thread SIMD and optional two-thread runtime. Verify packaged source hash, reproducible build, artifact signature/checksum, rollback, pin and cache isolation. Test network-denial and consent refusal, microphone denial, missing/corrupt model, language changes, share withdrawal, no private derivatives in telemetry, and no unauthorized external requests during capture/inference/fallback. Test current implementation; a lab CSP or desktop worker is not product privacy proof.
4. Score a held-out EN/ES/PT set using the same fact rubric plus quantities, units, corrective statements, negations, background/field noise, regional terms and code-switch separately. Seek 3–5 consenting representative speakers per locale, at least 10 utterances each, locally retained authorized recordings only. Proposed word-error target <=15–20% per language, subordinate to preserving every critical fact or having an explicit review/abstention path; the model cannot reliably flag all its own errors. Record independent native-speaker scores. No automatic truth or payment from speech. English-only optional draft is acceptable if English passes the actual device and quality proof; ES/PT remain recorded/manual until their own gates and owner decision, not silently replaced by translation.
5. Compare E5 WASM and the Nomic control on a larger held-out multilingual corpus and the actual Grove E4 cases; test the existing source-linked requirement retrieval and 12 connection/8 abstention cases. Retain source language, approved revision and evidence spans; no invalid IDs, invented sources or cross-garden evidence. Keep existing E4 threshold (>=9/12 useful and >=7/8 abstentions, >=16/20 total), exact pin checks, constrained runtime, warm/reopen and cache migration. A local draft model must preserve unknown versus zero, count versus measured/estimated, and corrections. A prior standalone review screen flagged 16/21 wrong extraction drafts but missed five, so human review stays required.
6. Keep App, Grove and Hub roles distinct: App records and edits personal words; Grove's optional local intelligence suggests source-linked drafts; the Hub's computer processes a separately authorized shared recording and shows the author the reading for review. On a capable local computer Whisper Medium is a stronger original-language review-assisted alternative, not a handset default. Translation remains a separate draft after original correction. No AI output signs, approves, publishes or changes a record's authority. Track the exact revision and model/runtime versions; always keep original audio and source text.

**What remains open.** PRD-852's phone transcription spike, RESR-121 and PRD-1656's larger encoder/rig acceptance, and PRD-1166's actual product input privacy boundary. E29 measures local inference and existing manual/consented paths; E4 and E17 remain their own source/approval gates. C0b/E26 durability, E30 disclosure, device and rehearsal cases per D97/D99/D118, E47 and all release gates are unchanged. The 3 January implementation target is not proof of production readiness. A successful optional phone speech feature test supports that device/language only; a failed optional speech feature does not bypass capture/storage or direct-link gates and does not rewrite the pilot's established English-only transcription scope.

No real device, natural speaker, production data, cloud inference, model download to a user device, product code or deployment was used or changed in this evidence run. Review links: [PRD-852](https://linear.app/green-goods/issue/PRD-852), [RESR-121](https://linear.app/green-goods/issue/RESR-121), [PRD-1656](https://linear.app/green-goods/issue/PRD-1656), [PRD-1166](https://linear.app/green-goods/issue/PRD-1166).
