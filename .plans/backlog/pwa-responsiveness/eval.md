# Evidence for PRD-1040

## Test strategy

1. For each behavior change, capture a failing test and its passing rerun in the relevant handoff after activation. Verify that analytics errors cannot change a successful save, swallow a rejection or duplicate a send.
2. Run `bun run check --plan -- --intent checkpoint` and the selected focused suites. Keep the critical Shared checks, consumer source and test typechecks and `node scripts/dev/ci-local.js --quick`. Record any blocked checks.
3. Once the machine is quiet, run the benchmark separately. Use Chromium with mock authentication on localhost, a 360 × 800 touch viewport, 4× CPU slowdown and one worker. Warm the picker online, go offline, select five generated 1024 × 1024 images, complete three edits, queue one job and switch between Completed and Pending three times.

## Proposed run after setup

Run inside the Green Goods dev machine from the repository root. This command still needs a successful run.

```sh
CI=true PLAYWRIGHT_APP=client APP_ENV=test SKIP_INDEXER=true VITE_CHAIN_ID=11155111 \
  VITE_WALLETCONNECT_PROJECT_ID=test VITE_PIMLICO_API_KEY=test \
  node node_modules/@playwright/test/cli.js test --project=client-ci \
  tests/specs/client.responsiveness.ci.spec.ts --workers=1 --repeat-each=3 --retries=0
```

## Acceptance

- Require three successful first attempts with a readable `warm-app.trace.json` attachment each. Record revision, UTC time, browser version, CPU and network settings. Compare per-run medians and their range. Report missing phases explicitly.
- Separate tab round trips, interaction phases, storage work and long tasks. The offline scenario cannot establish real upload or signing latency. Check installed and reconnect behavior separately in authenticated Brave.
- Confirm the private report distinguishes missing, sparse and reportable groups and shows p75 and p90 only for eligible groups. Use matching cohorts for any later comparison.
- Keep the raw traces and private QA evidence out of Git. Record the exact commands, summaries and limitations in the handoff. Attribute proof to a commit only when the tested paths match it.
