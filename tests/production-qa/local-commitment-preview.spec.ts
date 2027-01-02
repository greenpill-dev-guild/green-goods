import { parseCommitmentMetadata } from "../../packages/shared/src/modules/commitment-pooling/metadata";
import { designatedPool, openInspector, poolConsole } from "./qa-hub-acts";
import { deployedIndexer, query } from "./qa-indexer";
import { metadata } from "./qa-promise-transition";
import { context, preview } from "./qa-local-commitment";
import { blocked, expect, profile, signInApp, skipTermsWhenAsked, test } from "./qa-test";
for (const id of ["ADM-125", "ADM-140"] as const) {
  test("QA-LOCAL-PREVIEW-" + id + " Review the local promise before creation", async ({ qa }) => {
    await preview(qa, id, await context());
    expect(qa.broadcasts).toEqual([]);
  });
}

test("QA-LOCAL-FORM Exercise the named-confirmer form without a Campaign", async ({ qa }) => {
  await preview(qa, "ADM-140", await context(), false);
  expect(qa.broadcasts).toEqual([]);
});

interface SeedSource {
  commitmentId: string;
  cycleId: string | null;
  createdAt: number;
  dueDate: string | null;
  metadataCID: string;
  claimMode: string;
  contributorPolicy: string;
  unitLabel: string;
  targetUnits: string;
  confirmers: string[];
  confirmationThreshold: number;
  protocolFallbackEnabled: boolean;
  considerationAmount: string;
}

test("ADM-135 Seed Another Like This copies the recorded answers and uses fresh pool defaults", async ({
  qa,
}) => {
  test.setTimeout(240_000);
  const { garden, signer, pool, poolId } = await designatedPool();
  if (pool.state !== 3) blocked("Needs an open pool in the QA garden.");
  const { hub } = await poolConsole(qa, garden);
  // Compare with the saved request, independently of the composer's own prefill logic.
  const { Commitment: requests, CommitmentCycle: seasons } = await query<{
    Commitment: SeedSource[];
    CommitmentCycle: { cycleId: string; endTime: string }[];
  }>(
    hub,
    await deployedIndexer(hub),
    `query QaSeedAgain($chain:Int!, $pool:numeric!) {
    Commitment(where:{chainId:{_eq:$chain},poolId:{_eq:$pool},creationSeen:{_eq:true},
      commitmentType:{_eq:SUPPORT_SERVICE},direction:{_eq:REQUEST},
      considerationRail:{_eq:CELO_SETTLEMENT},considerationAmount:{_gt:0}},
      order_by:{commitmentId:desc},limit:100){
        commitmentId cycleId createdAt dueDate metadataCID claimMode contributorPolicy unitLabel targetUnits confirmers
        confirmationThreshold protocolFallbackEnabled considerationAmount
      }
    CommitmentCycle(where:{chainId:{_eq:$chain},poolId:{_eq:$pool},cycleType:{_eq:SEASON},state:{_eq:OPEN}}){
      cycleId endTime
    }
  }`,
    { chain: profile.chainId, pool: String(poolId) }
  );
  const season = seasons.find(
    (row) =>
      row.cycleId === String(pool.openSeasonCycleId) &&
      (!Number(row.endTime) || Number(row.endTime) * 1000 >= Date.now())
  );

  const defaultCycle = season?.cycleId ?? "0";
  // A copied cycle or deadline must be distinguishable from a fresh one. Creation
  // is timestamped on chain after the wallet sets the deadline, so round to days.
  const candidates = requests
    .filter((item) => {
      const days = Math.round((Number(item.dueDate) - item.createdAt) / 86_400);
      return (
        (item.cycleId ?? "0") !== defaultCycle &&
        days > 0 &&
        days !== 14 &&
        item.metadataCID &&
        item.unitLabel &&
        item.confirmers.some((address) => address.toLowerCase() !== signer.toLowerCase())
      );
    })
    .slice(0, 5);
  // Each gateway read has its own retry budget. Keep the sample bounded and
  // try older documents even when a newer one lacks the original reward.
  const reads = await Promise.allSettled(
    candidates.map(async (source) => {
      const words = parseCommitmentMetadata(await metadata(hub, source.metadataCID));
      if (
        !words?.note ||
        !words.reward ||
        words.reward.goodDollarWei !== source.considerationAmount ||
        words.rewardLegs?.length ||
        words.rewardLegsUnreadable
      )
        return null;
      return { source, words, note: words.note, reward: words.reward };
    })
  );
  const match = reads.flatMap((read) =>
    read.status === "fulfilled" && read.value ? [read.value] : []
  )[0];
  if (!match) {
    const failure = reads.find((read) => read.status === "rejected");
    if (failure) throw failure.reason;
    blocked(
      "Needs a support request with a different cycle and due period, an eligible named confirmer, a pinned note and an unchanged dollar-denominated G$ reward among the five sampled candidates."
    );
  }
  const { source, words, note, reward } = match;
  const { panel } = await openInspector(hub, garden, source.commitmentId);
  await panel.getByRole("button", { name: "Seed Another Like This", exact: true }).click();
  await expect(hub).toHaveURL(
    (url) =>
      url.pathname === "/garden/pool/seed" &&
      url.searchParams.get("from") === source.commitmentId &&
      url.searchParams.get("gardenId")?.toLowerCase() === garden.toLowerCase()
  );
  const form = hub.getByRole("dialog", { name: "Seed Promises", exact: true });
  const next = form.getByRole("button", { name: "Next", exact: true });
  await expect(form.getByLabel(/^title/i)).toHaveValue(words.title, { timeout: 45_000 });
  await expect(form.getByLabel(/^note/i)).toHaveValue(note);
  await expect(form.getByLabel(/^what does this promise tie to/i)).toHaveValue(defaultCycle);
  await expect(form.getByRole("radio", { name: /^support/i })).toBeChecked();
  await expect(form.getByRole("radio", { name: /the pool (?:asks|requests)/i })).toBeChecked();
  await test
    .info()
    .attach("seed-again-start", { body: await form.screenshot(), contentType: "image/png" });
  await next.click();
  await expect(form.getByLabel(/^unit/i)).toHaveValue(source.unitLabel);
  await expect(form.getByLabel(/^amount/i)).toHaveValue(source.targetUnits);
  await expect(form.getByLabel(/^due in/i)).toHaveValue("14");
  const team = source.contributorPolicy === "LEAD_MANAGED" ? /^lead-managed team/i : /^open team/i;
  await expect(form.getByRole("radio", { name: team })).toBeChecked();
  await next.click();
  const mode = source.claimMode === "APPROVAL_GATED" ? /^steward-reviewed/i : /^open\b/i;
  await expect(form.getByRole("radio", { name: mode })).toBeChecked();
  const chosen = form.getByRole("list", { name: "Chosen confirmers" }).getByRole("listitem");
  const eligible = source.confirmers.filter(
    (address) => address.toLowerCase() !== signer.toLowerCase()
  );
  await expect(chosen).toHaveCount(eligible.length);
  for (const address of eligible)
    await expect(chosen.and(hub.getByTitle(new RegExp(address + "$", "i")))).toHaveCount(1);
  await expect(form.getByLabel("How many must confirm")).toHaveValue(
    String(Math.min(source.confirmationThreshold, eligible.length))
  );
  await expect(
    form.getByRole("checkbox", { name: /let the green goods team confirm/i })
  ).toBeChecked({ checked: source.protocolFallbackEnabled });
  const cents = BigInt(reward.usdCents);
  const dollars = String(cents / 100n) + "." + String(cents % 100n).padStart(2, "0");
  await expect(form.getByLabel("Amount for each (USD)", { exact: true })).toHaveValue(dollars);
  await next.click();
  const review = form.getByTestId("seed-review");
  await expect(review).toContainText(words.title);
  await expect(review).toContainText("paid in G$ once it's kept");
  await test
    .info()
    .attach("seed-again-review", { body: await form.screenshot(), contentType: "image/png" });
  await hub.keyboard.press("Escape");
  await expect(form).toBeHidden();
  expect(qa.broadcasts).toEqual([]);
  expect(qa.writes).toEqual([]);
});

test.describe("Member take-up prerequisites", () => {
  test.use({ identity: "gardener" });
  test("QA-LOCAL-MEMBER Open the local pool as its member and check room to take up a promise", async ({
    qa,
  }) => {
    const ctx = await context();
    if (!ctx.canClaim) blocked("Needs membership for the configured QA gardener.");
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    await app.goto(new URL("/home/" + ctx.garden, profile.appOrigin).href);
    const tab = app.getByTestId("garden-header").filter({ visible: true }).getByTestId("tab-pool");
    await tab.click({ timeout: 45000 });
    await expect(tab).toHaveAttribute("aria-current", "true");
    if (!ctx.hasRoom) blocked("Needs a free open-commitment slot for the QA gardener.");
    expect(qa.broadcasts).toEqual([]);
  });
});
