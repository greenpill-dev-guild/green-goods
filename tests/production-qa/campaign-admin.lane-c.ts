import type { Page } from "@playwright/test";
import {
  createPublicClient,
  getAddress,
  http,
  isAddressEqual,
  parseAbi,
  parseEventLogs,
  zeroAddress,
  type Address,
  type Hash,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import {
  COOKIE_JAR_ABI,
  COOKIE_JAR_FACTORY_ABI,
} from "../../packages/shared/src/utils/blockchain/abis/cookie-jar";
import { parseCampaignCookieJarMetadata } from "../../packages/shared/src/utils/cookie-jar-campaign";
import { deployedIndexer, query } from "./qa-indexer";
import { canonicalReceipt } from "./qa-receipt";
import { blocked, expect, identityAddress, profile, signInHub, test } from "./qa-test";

test.use({ identity: "steward" });

const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const factory = getAddress(deployment.cookieJarFactory);
// Role used by the campaign jar's access check and the Hub sync controller.
const jarOwnerRole = "0xf4c05651b21c0b5115a86aea17b8d2ecec6e23e9d6dc086e2b8c9c8e4cd7fefd";
const discoveryAbi = parseAbi([
  "function rootGarden() view returns(address)",
  "event JarCreated(address indexed jarAddress,address indexed creator)",
]);

type IndexedCampaign = { jarAddress: Address; creator: Address; txHash: Hash };

async function deployedCampaign(page: Page) {
  const endpoint = await deployedIndexer(page);
  const { CampaignCookieJar } = await query<{ CampaignCookieJar: IndexedCampaign[] }>(
    page,
    endpoint,
    `query($f:String!){CampaignCookieJar(where:{chainId:{_eq:42161},factoryAddress:{_ilike:$f},isValidCampaign:{_eq:true}},
      order_by:{createdAt:desc},limit:1){jarAddress creator txHash}}`,
    { f: factory }
  );
  if (!CampaignCookieJar.length)
    blocked("The deployed factory has no indexed campaign for a read-only control");
  const campaign = CampaignCookieJar[0];
  const jar = getAddress(campaign.jarAddress);
  expect(await rpc.getChainId()).toBe(arbitrum.id);
  const blockNumber = await rpc.getBlockNumber();
  const [creator, createdAt, metadata] = await rpc.readContract({
    address: factory,
    abi: COOKIE_JAR_FACTORY_ABI,
    functionName: "getJarInfo",
    args: [jar],
    blockNumber,
  });
  expect(isAddressEqual(creator, campaign.creator)).toBe(true);
  expect(createdAt).toBeGreaterThan(0n);
  const details = parseCampaignCookieJarMetadata(metadata);
  expect(details?.title).toBeTruthy();
  expect(details?.slug).toBeTruthy();
  return { campaign, jar, creator, createdAt, blockNumber, details: details! };
}

for (const id of ["ADM-103", "ADM-104"] as const) {
  test(`${id} ${id === "ADM-103" ? "Reconcile campaign creation with the deployed factory" : "Compare campaign jar owner and steward access"}`, async ({
    qa,
  }) => {
    const steward = identityAddress("steward");
    if (!steward || profile.chainId !== arbitrum.id) blocked("An Arbitrum QA steward is required");
    const page = await qa.openSite("/fund");
    const { campaign, jar, creator, createdAt, blockNumber, details } =
      await deployedCampaign(page);
    const at = { address: jar, abi: COOKIE_JAR_ABI, blockNumber } as const;
    const owner = (account: Address) =>
      rpc.readContract({ ...at, functionName: "hasRole", args: [jarOwnerRole, account] });
    const [root, balance, max, stewardIsOwner, creatorIsOwner] = await Promise.all([
      rpc.readContract({
        address: getAddress(deployment.commitmentPoolingModule),
        abi: discoveryAbi,
        functionName: "rootGarden",
        blockNumber,
      }),
      rpc.readContract({ ...at, functionName: "currencyHeldByJar" }),
      rpc.readContract({ ...at, functionName: "maxWithdrawal" }),
      owner(getAddress(steward)),
      owner(creator),
    ]);
    expect(root).not.toBe(zeroAddress);
    if (id === "ADM-103") {
      const receipt = await canonicalReceipt(arbitrum, campaign.txHash);
      const events = parseEventLogs({
        abi: discoveryAbi,
        eventName: "JarCreated",
        logs: receipt.logs,
      }).filter(
        (log) => isAddressEqual(log.address, factory) && isAddressEqual(log.args.jarAddress, jar)
      );
      expect(events).toHaveLength(1);
      expect(isAddressEqual(events[0].args.creator, creator)).toBe(true);
      expect(receipt.blockNumber).toBeLessThanOrEqual(blockNumber);
    } else {
      const allowlist = await rpc.readContract({ ...at, functionName: "getAllowlist" });
      expect(new Set(allowlist.map((address) => address.toLowerCase())).size).toBe(
        allowlist.length
      );
      expect(allowlist.some((address) => isAddressEqual(address, zeroAddress))).toBe(false);
      await test.info().attach("Campaign allowlist read", {
        body: JSON.stringify({ entries: allowlist.length, stewardIsOwner, creatorIsOwner }),
      });
    }
    await test.info().attach("Campaign factory and payout read", {
      body: JSON.stringify({
        block: String(blockNumber),
        createdAt: String(createdAt),
        balance: String(balance),
        max: String(max),
        stewardIsOwner,
      }),
    });

    const hub = await qa.openHub();
    await signInHub(hub);
    await hub.goto(new URL(`/community/payouts?gardenId=${root}`, profile.hubOrigin).href);
    await expect(hub.getByTestId("main-sheet")).toBeVisible();
    const panel = hub.getByRole("region", { name: "Campaign Cookie Jars", exact: true });
    const visible = await panel.waitFor({ state: "visible", timeout: 15_000 }).then(
      () => true,
      () => false
    );
    for (const width of [375, 1280]) {
      await hub.setViewportSize({ width, height: 850 });
      await test.info().attach(`Campaign Payouts at ${width}px`, {
        contentType: "image/png",
        body: await hub.screenshot(),
      });
    }
    if (!visible) {
      await expect(hub.getByRole("button", { name: "Create Cookie Jar", exact: true })).toHaveCount(
        0
      );
      await expect(hub.getByRole("button", { name: "Sync Allowlist", exact: true })).toHaveCount(0);
      blocked(
        "Production campaign contract checks completed. The Hub exposes no protocol campaign controls to the QA steward on this build"
      );
    }
    if (id === "ADM-103") {
      await panel.getByRole("button", { name: "Create Cookie Jar", exact: true }).click();
      const dialog = hub.getByRole("dialog", { name: "Create Cookie Jar" });
      await expect(dialog.getByRole("heading", { name: "Campaign", exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toBeHidden();
      blocked(
        "Historical creation and the create dialog are verified. The authorized deployer must complete the new campaign and readback"
      );
    }
    await panel.getByText(details.title, { exact: true }).click();
    const dialog = hub.getByRole("dialog", { name: `Manage ${details.title}` });
    const sync = dialog.getByRole("button", { name: "Sync Allowlist", exact: true });
    await expect(sync).toBeVisible();
    if (!stewardIsOwner) {
      await expect(sync).toBeDisabled();
      await expect(dialog.getByText(/connect the jar owner or ops safe/i)).toBeVisible();
    }
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    blocked(
      "The campaign owner gate and allowlist are checked. Sync, grant and revoke need a supervised jar-owner run"
    );
  });
}
