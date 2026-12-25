import { createPublicClient, getAddress, http, parseAbi, type Address } from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { formatTokenAmount } from "../../packages/shared/src/utils/blockchain/vaults";
import { activeInjection } from "../fixtures/qa-injection";
import { deployedIndexer, query } from "./qa-indexer";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInHub,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

test("ADM-156 Review and cancel a queued protocol transfer to the QA garden", async ({ qa }) => {
  const viewer = identityAddress("steward");
  if (!viewer || !profile.gardenAddress || profile.chainId !== arbitrum.id)
    blocked("Needs an Arbitrum protocol steward and the designated receiving QA garden.");
  const rpc = createPublicClient({ chain: arbitrum, transport: http() });
  const blockNumber = await rpc.getBlockNumber();
  const root = await rpc.readContract({
    address: getAddress(deployment.commitmentPoolingModule),
    abi: parseAbi(["function rootGarden() view returns (address)"]),
    functionName: "rootGarden",
    blockNumber,
  });
  const authority = {
    address: root,
    abi: parseAbi([
      "function isOperator(address) view returns (bool)",
      "function isOwner(address) view returns (bool)",
    ]),
    args: [getAddress(viewer)],
    blockNumber,
  } as const;
  const [operator, owner] = await Promise.all([
    rpc.readContract({ ...authority, functionName: "isOperator" }),
    rpc.readContract({ ...authority, functionName: "isOwner" }),
  ]);
  // With injected state the scenario makes the steward a protocol-garden steward for the page.
  if (!operator && !owner && !activeInjection())
    blocked(
      "The configured Hub steward needs existing protocol garden steward or owner authority to review dispatch."
    );

  const hub = await qa.openHub();
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const destination = new URL("/community/coordination", profile.hubOrigin);
  destination.searchParams.set("gardenId", root);
  await hub.goto(destination.href);
  await expect(hub.getByTestId("protocol-pool")).toBeVisible({ timeout: 30_000 });
  const indexed = await query<{
    Garden: { name: string }[];
    Disbursement: { disbursementId: string; amount: string; recipient: Address }[];
  }>(
    hub,
    await deployedIndexer(hub),
    `query($root:String!,$garden:String!){
      Garden(where:{chainId:{_eq:42161},id:{_ilike:$garden}},limit:1){name}
      Disbursement(where:{chainId:{_eq:42161},executorGarden:{_ilike:$root},garden:{_ilike:$garden},kind:{_eq:FUNDING},state:{_eq:QUEUED}},order_by:{disbursementId:desc},limit:1){disbursementId amount recipient}
    }`,
    { root, garden: profile.gardenAddress }
  );
  const transfer = indexed.Disbursement[0];
  if (!transfer)
    blocked(
      "Needs an existing queued protocol funding transfer to the designated QA garden (ADM-045)."
    );
  const gardenName = indexed.Garden[0]?.name;
  if (!gardenName) blocked("Needs a named, indexed receiving QA garden for the queued transfer.");
  const row = hub.locator(`li[data-funding-id="${BigInt(transfer.disbursementId)}"]`);
  const amount = formatTokenAmount(BigInt(transfer.amount), 18, 2, "en", true) + " G$";
  await expect(row.getByText(amount + " to " + gardenName, { exact: true })).toBeVisible();
  const recipient = getAddress(transfer.recipient);
  const account = row.locator("p[title]").filter({ hasText: "Celo account" });
  await expect(account).toContainText(`Transfer #${transfer.disbursementId} · Celo account`);
  expect(getAddress((await account.getAttribute("title"))!)).toBe(recipient);
  await expect(account).toContainText(
    new RegExp(recipient.slice(0, 6) + "…" + recipient.slice(-4), "i")
  );
  await expect(row.getByText("Queued", { exact: true })).toBeVisible();
  await expect(row).not.toContainText(/\b(?:QUEUED|FUNDING|ACKNOWLEDGEMENT_PENDING|UNKNOWN)\b/);
  const hold = row.getByTestId("protocol-funding-send-block");
  if (await hold.isVisible())
    blocked("The queued transfer needs dispatch readiness: " + (await hold.innerText()));
  const dispatch = row.getByRole("button", { name: "Dispatch…", exact: true });
  await expect(dispatch).toBeEnabled();
  const before = await row.innerText();
  await dispatch.click();
  // A warning confirmation is an alertdialog (packages/admin/src/components/AdminDialog.tsx).
  const review = hub.getByRole("alertdialog", { name: "Review Before Sending" });
  await expect(review).toContainText(
    `#${transfer.disbursementId} for ${amount} to ${gardenName} over CCIP to Celo`
  );
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(review).toBeHidden();
  expect(await row.innerText()).toBe(before);
  await expect(dispatch).toBeEnabled();
  expect(qa.broadcasts).toEqual([]);
});
