import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { arbitrum, celo, mainnet, sepolia } from "viem/chains";
import { blocked, expect, test } from "./qa-test";

test.use({ identity: "visitor" });
const docs = "https://docs.greengoods.app";
const root = new URL("../../", import.meta.url);
const catalogPath = "/builders/quality/test-cases";
interface CaseRow {
  tab: string;
  id: string;
  area: string;
  scenario: string;
  status?: string;
}

async function readPublic(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  return response.text();
}

/** Each workflow file on main, by name, with the address of its public source. */
async function publishedWorkflows(): Promise<Map<string, string>> {
  const entries = JSON.parse(
    await readPublic(
      "https://api.github.com/repos/greenpill-dev-guild/green-goods/contents/.github/workflows?ref=main"
    )
  ) as { name: string; download_url: string }[];
  return new Map(
    entries
      .filter((entry) => /\.ya?ml$/.test(entry.name))
      .map((entry) => [entry.name, entry.download_url])
  );
}

// This checks what a contributor can read without provisioning a connected stack.
test("QA-PREVIEW-DOCS-011 Builder setup paths, local ports and promotion steps", async ({ qa }) => {
  const page = await qa.browser.context.newPage();
  await page.goto(docs + "/builders/getting-started");
  const article = page.locator("article");
  const commands = (await article.locator("pre").allInnerTexts())
    .join("\n")
    .split("\n")
    .map((line) => line.trim());
  for (const command of [
    "npm run setup -- --profile isolated",
    "bun run dev:health -- web",
    "bun run dev -- web",
    "bun run dev:smoke -- web",
    "npm run setup -- --profile host",
    "bun run env:check",
    "bun run dev:health",
    "bun run dev",
    "bun run dev:smoke",
  ])
    expect(commands).toContain(command);
  for (const [surface, url] of [
    ["App", "https://localhost:3001"],
    ["Hub", "https://localhost:3002"],
    ["Docs", "http://localhost:3003"],
    ["Storybook", "http://localhost:3004"],
  ] as const) {
    const row = article.getByRole("row").filter({ hasText: surface });
    await expect(row.getByRole("link", { name: url, exact: true })).toHaveAttribute("href", url);
  }
  await expect(article.locator("#environment")).toBeVisible();
  await page.goto(docs + "/builders/how-to-contribute");
  await expect(article).toContainText(/CI Gate.+Merge Gate/s);
  await expect(article).toContainText(/develop.{1,90}production Agent/s);
  await expect(article).toContainText(/promote.{1,20}develop to main/i);
});

// The catalog is public. Viewing another tester's history is outside this preview.
test("QA-PREVIEW-QA-004 The published catalog pins the intended revision and separates rollout cases", async ({
  qa,
}) => {
  const source = readFileSync(new URL("scripts/data/qa-test-catalog.json", root), "utf8");
  const local = JSON.parse(source) as { cases: CaseRow[]; tabs: string[] };
  const page = await qa.browser.context.newPage();
  await page.goto("https://qa.greengoods.app/");
  const live = await page.evaluate(async () => {
    const response = await fetch("/catalog.json", { cache: "no-store" });
    if (!response.ok) throw new Error("The QA catalog is unavailable.");
    return (await response.json()) as { revision: string; cases: CaseRow[]; tabs: string[] };
  });
  expect(live.revision).toBe(createHash("sha256").update(source).digest("hex").slice(0, 12));
  expect(live.tabs).toEqual(local.tabs);
  expect(live.tabs).toContain("Rollout Readiness");
  const active = local.cases.filter((row) => row.status !== "retired");
  const ids = (cases: CaseRow[]) => cases.map((row) => row.id).sort();
  expect(ids(live.cases)).toEqual(ids(active));
  for (const tab of local.tabs) {
    const expected = active.filter((row) => row.tab === tab);
    expect(expected.length, tab).toBeGreaterThan(0);
    expect(ids(live.cases.filter((row) => row.tab === tab)), tab).toEqual(ids(expected));
  }
});

test("DOCS-028 Quality docs describe QA runs and match the deployed QA catalog", async ({ qa }) => {
  const page = await qa.browser.context.newPage();
  await page.goto(docs + "/builders/quality/product-experience-qa");
  const article = page.locator("article");
  const qaApp = article.getByRole("link", { name: "QA app", exact: true }).first();
  await expect(qaApp).toHaveAttribute("href", /^https:\/\/qa\.greengoods\.app\/?$/);
  const prose = (await article.innerText()).replace(/\s+/g, " ");
  for (const [requirement, words] of [
    [
      "one open run per production, beta and local environment",
      /production, beta, and local can each have one open run/i,
    ],
    ["closed runs stay readable", /closed runs stay readable/i],
    ["the four available verdicts", /Pass, Fail, Blocked, or N\/A/i],
    ["where private screenshots go", /private Drive QA folder/i],
    ["the report command", /bun run qa report --slug/],
    ["where the full report goes", /(?:full report.{0,180}Linear|Linear document.{0,100}report)/i],
  ] as const) {
    expect.soft(words.test(prose), "Product Experience QA documents " + requirement).toBe(true);
  }
  const qaOrigin = await qaApp.getAttribute("href");
  if (!qaOrigin) throw new Error("The QA app link has no destination.");
  const live = await qa.browser.context.newPage();
  await live.goto(qaOrigin);
  const deployed = await live.evaluate(async () => {
    const response = await fetch("/catalog.json");
    if (!response.ok) throw new Error("The QA app catalog could not be read.");
    return (await response.json()) as { revision: string; cases: CaseRow[] };
  });
  expect(deployed.revision).toMatch(/^[a-f0-9]{12}$/);
  const local = JSON.parse(
    readFileSync(new URL("scripts/data/qa-test-catalog.json", root), "utf8")
  ) as { cases: CaseRow[] };
  await article.locator('a[href$="/quality/test-cases"]').first().click();
  await expect(page).toHaveURL(new RegExp(catalogPath + "\\/?$"));
  const last = article.locator("h2").last();
  await expect(last).toHaveAttribute("id", "retired-cases");
  const retired = article.locator("table").last();
  const liveRows = new Map(deployed.cases.map((row) => [row.id, row]));
  for (const id of ["PUB-001", "PWA-075", "ADM-001", "DOCS-014"]) {
    const canonical = local.cases.find((row) => row.id === id);
    if (!canonical) throw new Error("Missing catalog case " + id);
    const row = article
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: id, exact: true }) });
    const appRow = liveRows.get(id);
    expect.soft(appRow?.scenario, id + " in the QA app").toBe(canonical.scenario);
    await expect.soft(row, id + " in Test Cases").toContainText(canonical.scenario);
    await expect.soft(row).toContainText(canonical.area);
    await expect.soft(retired.getByRole("cell", { name: id, exact: true })).toHaveCount(0);
  }
  const retiredIds = await retired.locator("tbody tr td:first-child code").allInnerTexts();
  expect(retiredIds.length).toBeGreaterThan(0);
  const historic = new Set(
    local.cases.filter((row) => row.status === "retired").map((row) => row.id)
  );
  for (const id of retiredIds) {
    expect.soft(historic.has(id), id + " has retired history").toBe(true);
    expect.soft(liveRows.has(id), id + " stays out of active runs").toBe(false);
  }
});

test("DOCS-032 Deployment environments, explorer URLs and CI workflow names match their sources", async ({
  qa,
}) => {
  const page = await qa.browser.context.newPage();
  await page.goto(docs + "/builders/quality/gh-actions");
  const article = page.locator("article");
  await expect(
    article.getByRole("heading", { name: "CI & GitHub Actions", exact: true })
  ).toBeVisible();
  // The docs site publishes from main, so its page is held to main's workflows, not this checkout's.
  const workflows = await publishedWorkflows();
  const files = [...workflows.keys()].sort();
  const listed = await article.locator('a[href*="/.github/workflows/"]').evaluateAll((links) =>
    links
      .filter((link) => link.textContent?.startsWith(".github/workflows/"))
      .map((link) => {
        const section = link.closest("li")?.closest("ul");
        let heading = section?.previousElementSibling;
        while (heading && heading.tagName !== "H3") heading = heading.previousElementSibling;
        return {
          file: new URL((link as HTMLAnchorElement).href).pathname.split("/").pop(),
          name: heading?.textContent?.replace(/[#\u200b]/g, "").trim(),
        };
      })
  );
  expect
    .soft(listed.map((row) => row.file).sort(), "workflow inventory in the published page")
    .toEqual(files);
  for (const row of listed) {
    const source = row.file && workflows.get(row.file);
    if (!source) continue;
    const yaml = await readPublic(source);
    const name = /^name:\s*(.+)$/m.exec(yaml)?.[1].trim();
    expect.soft(row.name, row.file + " heading").toBe(name);
  }
  await page.goto(docs + "/builders/reference/deployments");
  const dataDir = new URL("packages/contracts/deployments/", root);
  const networks = JSON.parse(readFileSync(new URL("networks.json", dataDir), "utf8"))
    .networks as Record<string, { name: string; chainId: number; blockExplorer: string }>;
  const publicChains = [arbitrum, celo, mainnet, sepolia];
  const recorded = readdirSync(dataDir)
    .map((name) => /^(\d+)-latest\.json$/.exec(name)?.[1])
    .filter((id) => id && id !== "31337")
    .map(Number);
  const headings = await article.locator("h2").allTextContents();
  expect
    .soft(headings.map((h) => Number(/\((\d+)\)/.exec(h)?.[1])).sort(), "documented networks")
    .toEqual(recorded.sort());
  const unavailable: string[] = [];
  for (const chainId of recorded) {
    const network = Object.values(networks).find((n) => n.chainId === chainId);
    const chain = publicChains.find((chain) => chain.id === chainId);
    if (!network || !chain) throw new Error("Unrecognized recorded deployment network " + chainId);
    const title = network.name + " (" + chainId + ")";
    // The generated permalink adds its own accessible name to the heading.
    await expect.soft(article.locator("h2").filter({ hasText: title })).toBeVisible();
    const artifact = JSON.parse(readFileSync(new URL(chainId + "-latest.json", dataDir), "utf8"));
    const address = chainId === mainnet.id ? artifact.ensReceiver : artifact.actionRegistry;
    expect(address).toMatch(/^0x[0-9a-f]{40}$/i);
    const href = new URL("/address/" + address, network.blockExplorer).href;
    const links = await article
      .locator("a[href]")
      .evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).href.toLowerCase()));
    expect
      .soft(links.includes(href.toLowerCase()), network.name + " documented contract explorer URL")
      .toBe(true);
    const response = await page.evaluate(
      async ({ url, address }) => {
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "eth_getCode",
              params: [address, "latest"],
            }),
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) return null;
          return (await res.json()).result as string | undefined;
        } catch {
          return null;
        }
      },
      { url: chain.rpcUrls.default.http[0], address }
    );
    if (response === null || response === undefined) unavailable.push(network.name);
    else
      expect.soft(response, network.name + " deployed runtime code").toMatch(/^0x[0-9a-f]{2,}$/i);
  }
  if (unavailable.length && test.info().errors.length === 0)
    blocked("Needs a reachable read-only contract RPC for " + unavailable.join(", ") + ".");
  if (unavailable.length)
    test.info().annotations.push({
      type: "unverified",
      description: "Runtime code read unavailable for " + unavailable.join(", ") + ".",
    });
});
