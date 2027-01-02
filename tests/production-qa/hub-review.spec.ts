import type { Locator, Page } from "@playwright/test";
import en from "../../packages/shared/src/i18n/en.json";
import es from "../../packages/shared/src/i18n/es.json";
import pt from "../../packages/shared/src/i18n/pt.json";
import networks from "../../packages/contracts/deployments/networks.json";
import {
  closeRecord,
  field,
  go,
  observeReads,
  observeGardenRead,
  results,
  rows,
  settledRows,
  signedInReview,
  stage,
  type Attestation,
} from "./hub-review";
import { blocked, expect, profile, test } from "./qa-test";

const stages = [
  ["work", /^Work\b/],
  ["confirm", "Confirm"],
  ["assess", "Assessments"],
  ["certify", "Hypercerts"],
] as const;
const actions = ["Create Assessment", "Create Hypercert", "Submit Work"];
async function center(locator: Locator) {
  await expect(locator).toBeVisible();
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("The control has no visible bounds");
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

test("ADM-186 Review actions stay outlined and Submit Work keeps its place", async ({ qa }) => {
  const hub = await signedInReview(qa);
  for (const [path, label] of stages) {
    await stage(hub, "/review/" + path, label);
    const header = hub.locator('[data-component="AdminViewActions"]');
    const positions: number[] = [];
    for (const name of actions) {
      const button = header.getByRole("button", { name, exact: true });
      await expect(button).toHaveAttribute("data-emphasis", "secondary");
      expect(
        await button.evaluate((e) => parseFloat(getComputedStyle(e).borderTopWidth))
      ).toBeGreaterThan(0);
      positions.push((await center(button)).x);
    }
    expect(positions[2]).toBeGreaterThan(Math.max(positions[0], positions[1]));
  }
  await hub.setViewportSize({ width: 375, height: 812 });
  const fab = hub.locator('[data-slot="fab-button"]:visible');
  await fab.click();
  const origin = await center(fab);
  const distances = [];
  for (const name of actions) {
    const item = await center(hub.getByRole("menuitem", { name, exact: true }));
    distances.push(Math.hypot(item.x - origin.x, item.y - origin.y));
  }
  expect(distances[2]).toBeLessThan(Math.min(distances[0], distances[1]));
});

test("ADM-192 Pending and Approved keep their work, count and return scope", async ({ qa }) => {
  const hub = await signedInReview(qa);
  await stage(hub, "/review/work", /^Work\b/);
  const group = hub.getByRole("group", { name: "Work status" });
  await expect(group).toBeVisible();
  await expect(hub.getByRole("textbox", { name: "Search submissions" })).toBeVisible();
  const pending = group.getByRole("button", { name: "Pending", exact: true });
  const approved = group.getByRole("button", { name: "Approved", exact: true });
  const work = hub.getByRole("tab", { name: /^Work\b/ });
  await expect(hub.getByRole("tab", { name: /approved/i })).toHaveCount(0);
  await expect(pending).toHaveAttribute("aria-pressed", "true");
  const cards = await settledRows(hub, /^(All caught up|Nothing pending in recent work)$/);
  if (!(await cards.count())) blocked("The selected QA garden needs pending work.");
  const badge = work.locator(".gg-count-badge");
  await expect(badge).toHaveText(/^\d+\+?$/);
  const pendingCount = String(await cards.count());
  await expect(badge).toHaveText(pendingCount);
  const checkCards = async (state: string) => {
    const count = await cards.count();
    expect(count).toBeGreaterThan(0);
    await expect(cards.filter({ has: hub.getByText(state, { exact: true }) })).toHaveCount(count);
  };
  await checkCards("Pending");
  await approved.click();
  await expect(approved).toHaveAttribute("aria-pressed", "true");
  await settledRows(hub, /^(No approved work yet|Nothing approved in recent work)$/);
  if (!(await cards.count()))
    blocked("The selected QA garden needs approved work alongside pending work.");
  await checkCards("Approved");
  await expect(badge).toHaveText(pendingCount);
  await cards.first().click();
  await expect(hub).toHaveURL(/\/review\/work\/[^/?#]+/);
  await expect(
    hub.getByRole("dialog").getByText("Approved", { exact: true }).first()
  ).toBeVisible();
  await closeRecord(hub);
  await expect(approved).toHaveAttribute("aria-pressed", "true");
  await checkCards("Approved");
  await pending.click();
  await expect(pending).toHaveAttribute("aria-pressed", "true");
  await checkCards("Pending");
  await expect(badge).toHaveText(pendingCount);
});

function easDate(value: unknown) {
  const n = Number(value && typeof value === "object" && "hex" in value ? value.hex : value);
  return n < 1e12 ? n * 1000 : n;
}
const domainNames = [
  en["app.domain.tab.solar"],
  en["app.domain.tab.agro"],
  en["app.domain.tab.education"],
  en["app.domain.tab.waste"],
];
function reportingPeriod(record: Attestation) {
  const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });
  return date
    .formatRange(easDate(field(record, "startDate")), easDate(field(record, "endDate")))
    .replace(/\s+/g, " ");
}
function fact(hub: Page, label: string) {
  return hub
    .getByRole("dialog")
    .locator('[data-component="FactRow"]')
    .filter({ has: hub.locator("dt").getByText(label, { exact: true }) })
    .locator("dd");
}

test("ADM-193 Assessments list the garden's records and open the attestation", async ({ qa }) => {
  const hub = await signedInReview(qa);
  const read = observeReads(hub);
  await stage(hub, "/review/assess", "Assessments");
  const cards = await settledRows(hub, "No assessments yet");
  const records = (await read<Attestation>("Assessments", "attestations", true)).sort(
    (a, b) => Number(b.timeCreated) - Number(a.timeCreated)
  );
  await expect(cards).toHaveCount(records.length);
  if (records.length < 2) blocked("The selected QA garden needs at least two assessments.");
  const tab = hub.getByRole("tab", { name: "Assessments", exact: true });
  await expect(tab).toHaveText("Assessments");
  for (const [i, record] of records.entries()) {
    const row = cards.nth(i);
    await expect(row.locator(".gg-item-row-title")).toHaveText(
      String(field(record, "title") || "Assessment")
    );
    const details = row.locator(".gg-item-row-detail-text");
    await expect(details.last()).toHaveText(domainNames[Number(field(record, "domain"))]);
    if (
      field(record, "startDate") &&
      easDate(field(record, "startDate")) &&
      easDate(field(record, "endDate"))
    )
      await expect(details.first()).toHaveText(reportingPeriod(record));
  }
  const index = records.findIndex(
    (r) =>
      field(r, "location") &&
      field(r, "description") &&
      easDate(field(r, "startDate")) &&
      easDate(field(r, "endDate"))
  );
  if (index < 0)
    blocked(
      "An assessment needs a description, location and reporting period to check the full record."
    );
  const record = records[index];
  await cards.nth(index).click();
  const dialog = hub.getByRole("dialog");
  await expect(
    dialog.getByText(String(field(record, "description")), { exact: true }).first()
  ).toBeVisible();
  await expect(fact(hub, "Domain")).toHaveText(domainNames[Number(field(record, "domain"))]);
  await expect(fact(hub, "Reporting period")).toHaveText(reportingPeriod(record));
  await expect(fact(hub, "Location")).toHaveText(String(field(record, "location")));
  const author = fact(hub, "Written by");
  await expect(author).toContainText(/\S/);
  expect(
    await author.evaluate((e) =>
      (
        e.textContent +
        " " +
        Array.from(e.querySelectorAll("[title]"), (v) => v.getAttribute("title")).join(" ")
      ).toLowerCase()
    )
  ).toContain(record.attester.toLowerCase());
  await expect(fact(hub, "Recorded").locator("time")).toHaveAttribute(
    "datetime",
    new Date(Number(record.timeCreated) * 1000).toISOString()
  );
  await expect(hub.locator('[role="tab"][aria-selected="true"]')).toHaveText("Assessments");
  await expect(dialog.getByRole("button", { name: "Create Hypercert" })).toBeEnabled();
  const link = dialog.getByRole("link", { name: "View Assessment on EAS Explorer" });
  const chain = Object.entries(networks.networks).find(
    ([, network]) => Number(network.chainId) === profile.chainId
  )?.[0];
  expect(chain, "the profile chain is a deployed network").toBeTruthy();
  const destination =
    "https://" +
    (chain === "mainnet" ? "" : chain + ".") +
    "easscan.org/attestation/view/" +
    record.id;
  await expect(link).toHaveAttribute("href", destination);
  const [explorer] = await Promise.all([hub.waitForEvent("popup"), link.click()]);
  await expect(explorer).toHaveURL(destination);
  await explorer.close();
  await closeRecord(hub);
  await expect(tab).toHaveAttribute("aria-selected", "true");
});

test("ADM-194 Hypercerts lists minted records in order and opens the selected record", async ({
  qa,
}) => {
  const read = observeGardenRead<{
    id: string;
    garden: string;
    mintedAt: string;
    attestationCount: number;
  }>(qa, "GardenHypercerts", "Hypercert");
  const hub = await signedInReview(qa);
  await stage(hub, "/review/assess", "Assessments");
  if (!(await (await settledRows(hub, "No assessments yet")).count()))
    blocked("Needs an assessment in the QA garden to check it stays out of Hypercerts.");
  await stage(hub, "/review/certify", "Hypercerts");
  const cards = await settledRows(hub, "No hypercerts yet");
  const selected = new URL(hub.url()).searchParams.get("gardenId");
  if (!selected) blocked("Needs a selected garden to compare its minted records.");
  const minted = (await read(selected))
    .filter((row) => row.garden.toLowerCase() === selected.toLowerCase())
    .sort((a, b) => Number(b.mintedAt) - Number(a.mintedAt));
  if (!minted.length) {
    await expect(cards).toHaveCount(0);
    blocked("Needs a minted hypercert in the selected QA garden.");
  }
  // The indexer returns one extra record to decide whether to offer older records.
  const limit = Math.min(minted.length, 50);
  await expect(cards).toHaveCount(limit);
  await expect(hub.getByRole("tab", { name: "Hypercerts", exact: true })).toHaveText("Hypercerts");
  for (const [i, record] of minted.slice(0, limit).entries()) {
    const details = cards.nth(i).locator(".gg-item-row-detail-text");
    const date = await hub.evaluate(
      (seconds) => new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(seconds * 1000),
      Number(record.mintedAt)
    );
    await expect(details.first()).toHaveText(date);
    const count = Number(record.attestationCount);
    await expect(details.last()).toHaveText(
      count.toLocaleString("en") + (count === 1 ? " work" : " works")
    );
  }
  const id = minted[0].id;
  await cards.first().click();
  await expect(hub).toHaveURL(
    (url) => url.pathname === "/garden/impact/hypercerts/" + encodeURIComponent(id)
  );
  await expect(hub.locator(`a[href="https://app.hypercerts.org/hypercerts/${id}"]`)).toBeVisible({
    timeout: 30_000,
  });
  expect(qa.writes).toHaveLength(0);
  // A minted record may legitimately have no work scopes. That fixture
  // cannot demonstrate the scope part of ADM-194, even if its record opens.
  const scopes = hub.getByRole("heading", { name: "Work scopes", exact: true });
  if (!(await scopes.isVisible()))
    blocked(
      "Scope coverage needs a minted record with verified work-scope metadata. Check the newest record in the selected garden."
    );
  await expect(scopes.locator("..").locator("p")).toHaveText(/\S/);
});

test("ADM-195 Empty record tabs explain the flows in English, Spanish and Portuguese", async ({
  qa,
}) => {
  const hub = await signedInReview(qa);
  for (const [path, label, empty] of [
    ["assess", "Assessments", "No assessments yet"],
    ["certify", "Hypercerts", "No hypercerts yet"],
  ]) {
    await stage(hub, "/review/" + path, label);
    if (await (await settledRows(hub, empty)).count())
      blocked(
        "The steward needs a selected QA garden with neither assessments nor minted hypercerts."
      );
  }
  const query = "qa-unmatched-record";
  for (const [locale, m] of [
    ["en", en],
    ["es", es],
    ["pt", pt],
  ] as const) {
    // The Hub reads the shared language cookie before this origin's stored preference.
    await hub
      .context()
      .addCookies([
        { name: "gg-language", value: locale, domain: ".greengoods.app", path: "/", secure: true },
      ]);
    await hub.evaluate((code) => localStorage.setItem("gg-language", code), locale);
    for (const [path, title, body, action] of [
      [
        "assess",
        m["hub.review.assessments.empty.title"],
        m["hub.review.assessments.empty.description"],
        m["hub.review.action.createAssessment"],
      ],
      [
        "certify",
        m["app.hypercerts.list.empty.title"],
        m["hub.review.hypercerts.empty.description"],
        m["hub.review.action.createHypercert"],
      ],
    ]) {
      await go(hub, "/review/" + path);
      const region = results(hub);
      await expect(region.getByText(title, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(region.getByText(body, { exact: true })).toBeVisible();
      await expect(hub.getByRole("button", { name: action, exact: true })).toBeEnabled();
      await hub.getByRole("textbox").fill(query);
      await expect(
        region.getByText(m["hub.review.noMatch"].replace("{query}", query), { exact: true })
      ).toBeVisible();
      await expect(region.getByText(title, { exact: true })).toBeHidden();
      await region.getByRole("button", { name: m["hub.review.clearSearch"] }).click();
      await expect(region.getByText(title, { exact: true })).toBeVisible();
    }
  }
});

test.describe("evaluator", () => {
  test.use({ identity: "evaluator" });
  test("ADM-196 The evaluator can read assessments and hypercerts", async ({ qa }) => {
    const hub = await signedInReview(qa);
    await go(hub, "/review");
    // Without a role in any garden the Hub shows its no-access page in place of Review.
    const noAccess = hub
      .getByTestId("unauthorized")
      .or(hub.getByTestId("canvas-no-garden-access"))
      .first();
    await expect(hub.getByRole("tablist").or(noAccess).first()).toBeVisible({ timeout: 30_000 });
    if (await noAccess.isVisible())
      blocked("The evaluator needs access to a QA garden with an assessment.");
    await expect(hub).toHaveURL(/\/review\/assess(?:[?#]|$)/);
    await expect(hub.getByRole("tab", { name: /^Work\b/ })).toHaveCount(0);
    await expect(hub.getByRole("tab", { name: "Assessments", exact: true })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(hub.getByRole("button", { name: "Create Assessment", exact: true })).toBeEnabled();
    if (!(await (await settledRows(hub, "No assessments yet")).count()))
      blocked("The evaluator-only QA garden needs an assessment.");
    await rows(hub).first().click();
    const dialog = hub.getByRole("dialog");
    await expect(
      dialog.getByText("Only garden owners and stewards can create the hypercert.")
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Create Hypercert" })).toHaveCount(0);
    await closeRecord(hub);
    const tab = hub.getByRole("tab", { name: "Hypercerts", exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(hub.getByRole("button", { name: "Create Hypercert" })).toHaveCount(0);
    await expect(hub.getByRole("link", { name: "Create Hypercert" })).toHaveCount(0);
  });
});
