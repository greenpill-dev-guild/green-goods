import { activeInjection } from "../fixtures/qa-injection";
import {
  forgetQueueReading,
  onDevice,
  queuedCreation,
  seedDevice,
} from "../fixtures/qa-injection-device";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInHub,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

test.use({ identity: "steward" });

// Device-local state: the queued creation exists only in this browser's job queue, so a live run
// in a fresh browser has none and is Blocked. With GREEN_GOODS_QA_INJECT=1 the case writes one into
// the queue the Hub reads, as its seed wizard stores a creation made offline (qa-injection-device.ts).
test("ADM-128 Discard removes a queued creation that was never sent", async ({ qa }) => {
  const garden = profile.gardenAddress;
  const chainId = profile.chainId;
  const steward = identityAddress("steward");
  if (!garden || !chainId || !steward)
    throw new Error("The private profile must name the QA steward, garden and chain.");
  const hub = await qa.openHub("/");
  // The pool console's actions show at desktop width, as in ADM-014.
  await hub.setViewportSize({ width: 1280, height: 900 });
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const url = new URL("/garden/pool", hub.url());
  url.searchParams.set("gardenId", garden);
  const [poolRead] = await Promise.all([
    hub.waitForResponse(
      (response) =>
        /\bquery\s+CommitmentPools\b/.test(response.request().postData() ?? "") &&
        response.request().postDataJSON()?.variables?.garden?.toLowerCase() === garden
    ),
    hub.goto(url.href),
  ]);
  const pools = await poolRead.json();
  expect(pools.errors).toBeUndefined();
  const poolId = pools.data?.CommitmentPool?.[0]?.poolId;
  if (poolId === null || poolId === undefined) blocked("Needs a registered QA garden pool.");
  const card = hub.getByTestId("pool-commitments");
  const seed = card.getByRole("button", { name: "Seed Promises", exact: true });
  await expect(seed, "the pool's promises have loaded").toBeVisible({ timeout: 45_000 });
  if (!activeInjection())
    blocked(
      "Needs a creation queued on this device and never sent; a fresh browser holds none (run with injected state)."
    );

  const title = "QA queued creation";
  const creation = queuedCreation({
    account: steward,
    chainId,
    garden,
    poolId: BigInt(poolId),
    title,
    unitLabel: "visits",
  });
  await seedDevice(hub, [creation], `"${title}", an Offer queued for the QA pool and never sent`);
  await forgetQueueReading(hub);
  await hub.reload();
  const row = card
    .getByTestId("pool-queued")
    .locator('[data-component="PoolQueuedRow"]')
    .filter({ hasText: title });
  await expect(row, "the queued creation is listed").toBeVisible({ timeout: 45_000 });
  await expect(row).toHaveAttribute("data-pending", "notSent");
  await expect(row.getByText("Not sent", { exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(row, "Discard removes the row at once").toHaveCount(0);
  expect(await onDevice(hub, creation), "the queue no longer holds the creation").toBe(false);

  await hub.reload();
  await expect(seed, "the pool tab has loaded again").toBeVisible({ timeout: 45_000 });
  await expect(
    hub.locator('[data-component="PoolQueuedRow"]').filter({ hasText: title }),
    "the creation does not return after a reload"
  ).toHaveCount(0);
});
