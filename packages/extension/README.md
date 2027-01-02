# Grove G0 feasibility spike

A disposable browser extension that measures the parts of the Grove prototype (the
[Grove idea hub](../../.plans/ideas/green-goods-local/brief.md); its `prototype.md`, build-order row G0,
decision 17). It is not a product surface: nothing here ships, and G1 may replace any of it.

| Part | What this package does |
|---|---|
| Graph tab | `entrypoints/graph/` renders a synthetic 50-node garden with Sigma and Graphology |
| Gemma | `src/model/gemma.worker.ts` loads Gemma 4 E2B (q4f16, WebGPU) through Transformers.js and answers one fixed packet; `src/model/validate.ts` keeps only proposals with a known target, a known predicate and an exact quote |
| Pi Durable | `src/execution/` runs a three-phase task (`prepare`, `work`, `apply`) on a Harness opened with an empty model catalog, with an idempotent effect store |
| WebMCP | `entrypoints/webmcp*.content.ts` list and run a page tool shaped like the Admin Hub's `green_goods_get_garden_snapshot` through `document.modelContext` from the isolated and the main world |
| Encoder | `src/model/encoder.worker.ts` loads `nomic-ai/nomic-embed-text-v1.5` (quantized ONNX) through Transformers.js on WebAssembly or WebGPU; `entrypoints/encoder/` ranks the synthetic `src/model/encoder-fixture.json` (40 requirements, 120 sections) by BM25, by the encoder and by both fused (`src/model/ranking.ts`) |
| Direct sync | `entrypoints/sync/` connects two browsers over a WebRTC data channel with no ICE servers, set up by swapping a setup code (`src/sync/setup-code.ts`, small enough for a QR code), checks the peer's certificate against a roster and exchanges files it holds; `src/sync/sealed.ts` is a single-recipient stand-in for the plan's encrypted file. The page's buttons run the same steps by hand on two laptops |

Every text in the fixtures is invented. The model weights download from the Hugging Face hub into
the browser's cache; nothing is committed.

## Commands

Run these from the repository root.

| Command | Purpose |
|---|---|
| `bun run --cwd packages/extension build` | Build `.output/chrome-mv3` (copies the ONNX runtime's WebAssembly into `ort/`) |
| `bun run --cwd packages/extension test` | Node unit tests: validation, the synthetic graph, the Pi task with a simulated crash, and the encoder rig's own decisions against a synthetic browser. They download nothing and run no model |
| `bun run --cwd packages/extension typecheck` and `bun run --cwd packages/extension lint` | Types and oxlint |
| `bun run --cwd packages/extension g0 -- --only lifecycle,webmcp,model,pi` | Drive the built extension in Brave Beta over CDP and write `g0/out/observations.json`; add `--headed` for visible windows or `--fresh` to wipe the persistent `main` profile |
| `bun run --cwd packages/extension g0 -- --only encoder` | The encoder item, run only when named: fresh `encoder-wasm` and `encoder-webgpu` profiles, cold and warm loads, an offline rerun with the network cut and every request the meters see recorded over CDP, a constrained pass (two threads, 4x CPU throttling) and a Node check over the same model files exported to `g0/out/encoder-model/` |
| `bun run --cwd packages/extension g0 -- --only webrtc` | The direct sync item, run only when named: four fresh `webrtc-*` profiles as three members and an outsider, then two plain web pages served from an address the browser is told to treat as public. It writes `g0/out/webrtc.json` and never replaces `observations.json`. A VPN that captures every interface stops the web page case; see [G0 validation](../../.plans/ideas/green-goods-local/plan.todo.md#g0-direct-sync-validation) |

The rig launches `/Applications/Brave Browser Beta.app` headless with a scratch `--user-data-dir`
under `g0/out/profiles/`, `--remote-debugging-port=0`, `--no-first-run`,
`--enable-blink-features=WebMCP` and `--load-extension`. It never opens a real profile. The
results of each dated run are summarized in the hub's `reports/`.

### What an encoder run records

- **Pinned model.** Before a backend downloads anything, the page reads the hub's metadata at the
  pinned commit and checks the commit and the weights' sha256. A mismatch, a redirect or an error
  stops both backends before a model loads. A phase that asks for model files at any other revision fails.
- **Checked weights.** The rig hashes the weights in each backend's own cache before and after the
  phases that load them, and each phase's `weights` says `verified` or `unverified` with the reason.
  An unverified phase fails, enters no comparison and does not merge. Only the weights have a pinned
  digest; the digests of the other model files are recorded.
- **Three separate claims.** Each phase's `evidence` keeps `packaging` (files loaded from the
  extension itself), `egress` (requests to the network) and `inference` (every text embedded, every
  vector 768 wide) apart. Vectors of any other size fail the phase, and no cosine is computed from them.
- **Two egress meters.** `egress.page` covers the page and its workers. Its zero counts as "none
  attempted" only in the offline phase, where deliberate requests must be seen and blocked.
  `egress.browserWide` is what interception recorded across the browser. Any request there fails the
  offline phase, but its zero is not proof that the browser itself made none: no deliberate request
  comes from outside the page.
- **Memory.** `memory.peaks` is resident size. `memory.physicalFootprint` comes from macOS's
  `footprint` tool; elsewhere, or when the tool fails, it is `available: false` with a reason and no
  number. Whether it covers a GPU driver's allocations has not been checked.
- **Partial reruns.** `--encoder-phases` takes `wasm`, `webgpu`, `constrained` and `node`, separated by
  commas; an empty or unknown phase stops the rig before it launches anything. `node` compares with
  warm runs from the same command, so name a backend with it. A rerun merges into
  `g0/out/observations.json` only when it succeeded and its browser, packages, hardware, model and
  fixture all match the sheet's. A value either side did not record counts as a mismatch, so sheets
  made before this check need a new full run. Every result the merged sheet presents must also have
  verified weights. Otherwise the rig exits with status 1 and the result stays in its own dated sheet. A replaced phase moves to `<phase>Superseded` with the failures it
  caused, and `reruns` keeps each rerun's environment. A different Git commit is recorded, not refused.
- **Node comparisons.** `node.comparisons` holds one result per backend, each tied to the warm vectors it
  was computed from. Rerunning `wasm` or `webgpu` without `node` moves that backend's comparison to
  `node.comparisonsSuperseded` and leaves `comparable: false` with the reason; name `node` too to measure
  it again. The other backend's comparison stays, and after a Node rerun `node.kept` names the earlier
  check it came from. A comparison that could not be made is listed as a failure, such as `node webgpu`,
  and a Node vector that is not finite, is all zeros or is not 768 wide fails the whole Node check.
- **Exit status.** The rig exits with status 1 when any item failed, full run or partial, after it
  has written the sheet that lists the failures. After a merge the status is the rerun's own: failures
  the merged sheet still lists, an unavailable Node comparison included, are printed.
