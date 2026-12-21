# Wording lane: steps 5a and 5b

It covers the steward guide page with the consent ask, the "People in stories" section in
brand voice, and the stories section on the privacy page.

Step 5a uses PRD-1783. On 20 December 2026 Pacific time (21 December UTC), the maintainer,
the designated reader for now, reviewed the full English ask as written and agreed to step 5b.
Leave the script as reviewed. Write the privacy section in a more casual voice, closer to how
the maintainer speaks.

Both speaker reads are deferred. Keep "Check with us before you use it" in the guide. No country
was named and no country's law was checked (A3). The review gave no legal clearance or release
approval. The [pre-publication safeguards](../spec.md#human-judgment-points) and the
[UI checklist](../plan.todo.md#ui-steps-5a-and-5b) still apply.

Step 5b has its own Product issue, [PRD-1786](https://linear.app/green-goods/issue/PRD-1786).
On 20 December 2026 Pacific time (21 December UTC), the maintainer approved the English privacy
section and asked for Spanish and Portuguese and a PR into `develop`. The step 5a speaker checks
stay open. PRD-1783 stays In Review.

The [privacy page](../../../../packages/client/src/views/Public/Privacy.tsx)
now tells readers how to take back their yes in English, Spanish and Portuguese. We stop using
their part that day and remove it from what we published within 7 days. Other deletion requests
keep their 30-day window.

## Step 5b validation receipt

Working copy based on `2db998bb7350c92ece43396a6ca6acb52c5ca688`, 21 December 2026 UTC.
These checks cover the approved English wording and the revised Spanish and Portuguese.
The UI lane remains open for the deferred reads of the step 5a guide.

- 06:53 UTC, `bun run --cwd packages/client test -- src/__tests__/views/PublicInformation.test.tsx`
  passed all 14 tests, including separate deadlines and the contact address in each language.
- 06:55 UTC, `bun run --cwd packages/shared test -- src/__tests__/i18n/locale-coverage.test.ts`
  passed all 18 catalog tests.
- 06:52 UTC, `bash scripts/design/check-vocab.sh` passed for all three catalogs.
- CI Playwright, clean Chromium 158 on local `/privacy`, 06:52 to 06:55 UTC. English, Spanish
  and Portuguese each rendered at 375 and 1280 pixels wide. All six captures showed the full
  story section without horizontal overflow. The contact action still uses the privacy mailbox.
  Captures stay local in `output/playwright/privacy-stories-{en,es,pt}-{375,1280}.png`.

The captures check layout and text, and do not replace the speaker reads or pre-publication review.
