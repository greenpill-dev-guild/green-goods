import type { Page } from "@playwright/test";
import { openPoolDetails } from "./qa-hub-acts";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  type QaCase,
  signInHub,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

test.use({ identity: "steward" });
type PromiseRow = {
  commitmentId: string;
  state: string;
  direction: string;
  creator: string;
  leadProvider: string | null;
  counterparty: string | null;
  confirmers: string[];
  preDisputeState: string | null;
};

async function records(qa: QaCase) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const garden = profile.gardenAddress;
  const viewer = identityAddress("steward");
  if (!garden || !viewer) blocked("Needs the configured QA steward and their QA garden.");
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
  expect(poolRead.ok()).toBe(true);
  const pools = await poolRead.json();
  expect(pools.errors).toBeUndefined();
  const poolId = pools.data?.CommitmentPool?.[0]?.poolId;
  if (poolId === null || poolId === undefined) blocked("Needs a registered QA garden pool.");
  const data = await hub.evaluate(
    async ({ endpoint, chain, pool, account }) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query: `query QaConfirmationRecords($chain:Int!, $pool:numeric!, $account:String!) {
          Commitment(where:{chainId:{_eq:$chain},poolId:{_eq:$pool},creationSeen:{_eq:true}}) {
            commitmentId state direction creator leadProvider counterparty confirmers preDisputeState
          }
          CommitmentContributor(where:{chainId:{_eq:$chain},contributor:{_eq:$account},additionSeen:{_eq:true},active:{_eq:true}}) {
            commitmentId
          }
          CommitmentEvent(where:{chainId:{_eq:$chain},poolId:{_eq:$pool},actor:{_eq:$account},eventType:{_eq:CONFIRMATION_RECORDED}}) {
            commitmentId
          }
        }`,
          variables: { chain, pool, account },
        }),
      });
      const payload = await response.json();
      if (!response.ok || payload.errors?.length)
        throw new Error("The QA pool's records could not be read.");
      return payload.data as {
        Commitment: PromiseRow[];
        CommitmentContributor: { commitmentId: string }[];
        CommitmentEvent: { commitmentId: string }[];
      };
    },
    {
      endpoint: poolRead.url(),
      chain: profile.chainId,
      pool: String(poolId),
      account: viewer.toLowerCase(),
    }
  );
  const contributor = new Set(data.CommitmentContributor.map((row) => String(row.commitmentId)));
  const confirmed = new Set(data.CommitmentEvent.map((row) => String(row.commitmentId)));
  const isMine = (row: PromiseRow) =>
    row.leadProvider?.toLowerCase() === viewer.toLowerCase() ||
    contributor.has(String(row.commitmentId));
  return { hub, url, viewer, promises: data.Commitment, confirmed, isMine };
}

async function inspector(hub: Page, url: URL, row: PromiseRow) {
  const detail = new URL(url.href);
  detail.pathname += "/" + row.commitmentId;
  await hub.goto(detail.href);
  const drawer = hub.getByRole("dialog").filter({ has: hub.getByTestId("commitment-acts") });
  await expect(drawer).toBeVisible({ timeout: 45_000 });
  return drawer;
}

const readyToConfirm = "READY_FOR_CONFIRMATION";
const fallback = /^(?:Confirm as Garden Fallback|Confirm for Green Goods Team)/i;

test("ADM-112 A reachable ordinary confirmer is offered the ordinary action without fallback", async ({
  qa,
}) => {
  const { hub, url, viewer, promises, confirmed, isMine } = await records(qa);
  const record = promises.find(
    (row) =>
      row.state === readyToConfirm &&
      row.direction === "REQUEST" &&
      row.creator?.toLowerCase() === viewer.toLowerCase() &&
      !isMine(row) &&
      !row.confirmers?.length &&
      !confirmed.has(String(row.commitmentId))
  );
  if (!record)
    blocked(
      "Needs a ready request asked by the QA steward, with a contributor other than the steward and an outstanding ordinary confirmation."
    );
  const drawer = await inspector(hub, url, record);
  await expect(drawer.getByRole("button", { name: /^Confirm Kept/i })).toBeEnabled();
  await expect(drawer.getByRole("button", { name: fallback })).toHaveCount(0);
  await expect(drawer.getByText("Ordinary confirmation unreachable", { exact: true })).toHaveCount(
    0
  );
});

test("ADM-136 A steward on a ready promise's team cannot confirm it", async ({ qa }) => {
  const { hub, url, promises, isMine } = await records(qa);
  const record = promises.find((row) => row.state === readyToConfirm && isMine(row));
  if (!record)
    blocked("Needs a promise ready for confirmation whose active roster includes the QA steward.");
  const drawer = await inspector(hub, url, record);
  await expect(
    drawer.getByRole("button", {
      name: /^Confirm (?:Kept|as Garden Fallback|for Green Goods Team)/i,
    })
  ).toHaveCount(0);
  // Facts names the provider and says they cannot confirm ("Provider 0x02...c2f, cannot confirm").
  const provider = drawer
    .getByRole("region", { name: "Facts" })
    .getByRole("term")
    .filter({ hasText: /^Provider$/ })
    .locator("xpath=following-sibling::dd[1]");
  await expect(provider).toContainText(/(?:cannot|can.t) confirm/i);
});

const disputes = [
  {
    id: "ADM-117",
    name: "A steward on the team cannot resolve a dispute as Kept",
    onRoster: true,
    expired: false,
    reason: /nobody confirms their own work/i,
    missing: "a disputed, previously unexpired promise whose active roster includes the QA steward",
  },
  {
    id: "ADM-141",
    name: "A disputed promise that had expired cannot become Kept",
    onRoster: false,
    expired: true,
    reason: /a record that had expired can.t be kept/i,
    missing:
      "a promise that expired before it was disputed and whose roster excludes the QA steward",
  },
];
for (const scenario of disputes) {
  test(scenario.id + " " + scenario.name, async ({ qa }) => {
    const { hub, url, promises, isMine } = await records(qa);
    const record = promises.find(
      (row) =>
        row.state === "DISPUTED" &&
        row.preDisputeState &&
        (row.preDisputeState === "EXPIRED") === scenario.expired &&
        isMine(row) === scenario.onRoster
    );
    if (!record) blocked("Needs " + scenario.missing + ".");
    const drawer = await inspector(hub, url, record);
    await drawer.getByRole("button", { name: /^Resolve(?:…|\.\.\.)$/ }).click();
    const options = hub.getByRole("dialog", { name: "Resolve the Dispute", exact: true });
    await expect(options).toBeVisible();
    await expect(options.getByText(scenario.reason)).toBeVisible();
    await expect(options.getByText("Kept", { exact: true })).toHaveCount(0);
    for (const name of ["Restore Previous State", "Canceled", "Expired"])
      await expect(options.getByText(name, { exact: true })).toBeVisible();
    await options.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(options).toBeHidden();
    await expect(drawer).toBeVisible();
  });
}

test("ADM-014 The pool console reports readiness and reviews a local promise before creation", async ({
  qa,
}) => {
  const { hub, url, promises } = await records(qa);
  const state = hub.locator('[data-component="PoolStatusCard"]');
  await expect(state.getByRole("heading", { name: "Pool", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const available = state.getByText(
    /^(?:Taking (?:promises|commitments)|Open, no season running)$/
  );
  if (!(await available.isVisible()))
    blocked("Needs a managed pool open for new promises to inspect its review.");
  await hub.setViewportSize({ width: 1280, height: 900 });
  const { details, ready, unavailable } = await openPoolDetails(hub, true);
  await expect(ready.or(unavailable)).toBeVisible({ timeout: 45_000 });
  await hub.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await hub
    .getByTestId("pool-commitments")
    .getByRole("button", { name: "Seed Promises", exact: true })
    .click();
  const dialog = hub.getByRole("dialog").filter({
    has: hub.getByRole("heading", { name: "Seed Promises", exact: true }),
  });
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("seed-review")).toHaveCount(0);
  const title = "QA local review";
  await dialog.getByRole("textbox", { name: /^Title\b/ }).fill(title);
  await next.click();
  await dialog.getByRole("textbox", { name: /^Unit\b/ }).fill("visits");
  await next.click();
  await next.click();
  const review = dialog.getByTestId("seed-review");
  await expect(review).toBeVisible();
  await expect(review).toContainText(title);
  // The review counts the typed unit: beta reads "1 visit", production "1 visits". The review's
  // text runs its fields together ("1 visitDue"), so the unit ends at the next field's capital
  // letter rather than a word boundary, and a longer word such as "visitor" does not match.
  await expect(review).toContainText(/\d+ visits?(?![a-z])/);
  await expect(dialog.getByRole("button", { name: "Create Promise", exact: true })).toBeVisible();
  await hub.keyboard.press("Escape");
  await hub.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(hub).toHaveURL(
    (actual) =>
      actual.pathname === url.pathname &&
      actual.searchParams.get("gardenId")?.toLowerCase() ===
        url.searchParams.get("gardenId")?.toLowerCase()
  );
  if (!promises.length)
    blocked("Needs at least one existing promise in the selected QA pool to open its inspector.");
  const drawer = await inspector(hub, url, promises[0]);
  await expect(drawer.getByTestId("commitment-acts")).toBeVisible();
  await hub.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(state).toBeVisible();
});
