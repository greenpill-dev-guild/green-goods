import { erc1155Abi, getAddress, parseEventLogs, zeroAddress, type Hash } from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { deployedIndexer, query } from "./qa-indexer";
import { canonicalReceipt } from "./qa-receipt";
import { blocked, expect, profile, signInHub, test } from "./qa-test";

test("ADM-094 Verify a garden hypercert mint and inspect its marketplace approval or listing", async ({
  qa,
}) => {
  if (!profile.gardenAddress || profile.chainId !== arbitrum.id)
    blocked("The QA Arbitrum garden is required");
  const site = await qa.openSite("/fund");
  const endpoint = await deployedIndexer(site);
  const { Hypercert } = await query<{ Hypercert: { id: string; tokenId: string; txHash: Hash }[] }>(
    site,
    endpoint,
    `query($g:String!){
    Hypercert(where:{chainId:{_eq:42161},garden:{_ilike:$g},totalUnits:{_gt:"0"},mintedBy:{_neq:""}},order_by:{mintedAt:desc},limit:1){id tokenId txHash}}`,
    { g: profile.gardenAddress }
  );
  if (!Hypercert.length) blocked("No minted hypercert is indexed for the QA garden");
  const cert = Hypercert[0];
  expect(cert.id).toBe(`${arbitrum.id}-${cert.tokenId}`);
  const receipt = await canonicalReceipt(arbitrum, cert.txHash);
  const mint = parseEventLogs({
    abi: erc1155Abi,
    eventName: "TransferSingle",
    logs: receipt.logs,
  }).filter(
    (l) =>
      getAddress(l.address) === getAddress(deployment.hypercertMinter) &&
      l.args.from === zeroAddress &&
      l.args.id === BigInt(cert.tokenId)
  );
  expect(mint.length).toBeGreaterThan(0);
  expect(mint.some((l) => l.args.value > 0n)).toBe(true);
  const hub = await qa.openHub();
  await signInHub(hub);
  await hub.goto(
    new URL(
      `/garden/impact/hypercerts/${encodeURIComponent(cert.id)}?gardenId=${profile.gardenAddress}`,
      profile.hubOrigin
    ).href
  );
  const market = hub
    .locator("section")
    .filter({ has: hub.getByRole("heading", { name: "Marketplace", exact: true }) })
    .last();
  await expect(market).toBeVisible();
  const gate = market.getByText("Marketplace Setup Required", { exact: true });
  const list = market.getByRole("button", { name: "List for Yield", exact: true });
  const existing = market.getByText(/^(listed for yield|expired)$/i);
  await expect(gate.or(list).or(existing).first()).toBeVisible();
  if (await gate.isVisible()) {
    await expect(market.getByText("Grant Exchange Approval", { exact: true })).toBeVisible();
    await expect(market.getByText("Approve Transfer Manager", { exact: true })).toBeVisible();
    await expect(list).toHaveCount(0);
    blocked("Mint and marketplace gate verified. Granting the exchange access is supervised");
  }
  if (await existing.isVisible()) {
    for (const fact of ["Price", "Expires", "Order ID"])
      await expect(market.getByText(fact, { exact: true })).toBeVisible();
    blocked("Existing listing inspected. A newly approved and signed sale requires supervision");
  }
  await list.click();
  const dialog = hub.getByRole("dialog", { name: "List for Yield" });
  await expect(dialog.getByLabel(/price per unit/i)).toBeVisible();
  await expect(dialog.getByLabel(/duration/i)).toBeVisible();
  await dialog
    .getByRole("button", { name: /^close$/i })
    .last()
    .click();
  await expect(dialog).toBeHidden();
  blocked("Listing form reviewed. Signing and registering the sale require supervision");
});
