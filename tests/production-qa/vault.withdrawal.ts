import { createPublicClient, formatEther, erc4626Abi, http, zeroAddress } from "viem";
import { arbitrum } from "viem/chains";
import { deployedIndexer, query } from "./qa-indexer";
import {
  WITHDRAWAL_AMOUNT,
  WITHDRAWAL_PATH,
  registeredWithdrawalVault,
  withdrawalAsset,
  withdrawalGarden,
} from "../fixtures/qa-withdrawal";
import { blocked, expect, profile, signInHub, test } from "./qa-test";

test.use({ identity: "steward", writes: true });

test("ADM-067 Withdraw 0.000001 WETH from the garden vault to the signing steward", async ({
  qa,
}) => {
  const client = createPublicClient({ chain: arbitrum, transport: http() });
  const vault = await registeredWithdrawalVault(client);
  if (vault === zeroAddress) blocked("The garden has no registered Arbitrum WETH vault");
  const hub = await qa.openHub();
  await signInHub(hub);
  const page = new URL(WITHDRAWAL_PATH, profile.hubOrigin);
  page.searchParams.set("gardenId", withdrawalGarden);
  page.searchParams.set("item", withdrawalAsset);
  await hub.goto(page.href);
  // Restarts observe the original hash without pressing Withdraw again.
  await qa.authorizeWrite(hub, withdrawalGarden, { contracts: [vault], requests: [] });
  if (!qa.broadcasts.length) {
    const dialog = hub.getByRole("dialog");
    const amount = dialog.locator("#withdraw-amount");
    await expect(amount).toBeVisible();
    await amount.fill(formatEther(WITHDRAWAL_AMOUNT));
    const preview = dialog.getByText(/estimated shares to burn/i).locator("span");
    const shares = await client.readContract({
      address: vault,
      abi: erc4626Abi,
      functionName: "previewWithdraw",
      args: [WITHDRAWAL_AMOUNT],
    });
    expect(shares).toBeGreaterThan(0n);
    await expect(preview).toHaveText(`${formatEther(shares)} shares`);

    const submit = dialog.getByRole("button", { name: "Withdraw", exact: true });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(hub.getByText("Withdrawal completed successfully", { exact: true })).toBeVisible({
      timeout: 120_000,
    });
  } else {
    test.info().annotations.push({
      type: "recovery",
      description: "Checking the previously signed withdrawal",
    });
  }
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  const site = await qa.openSite("/fund");
  const endpoint = await deployedIndexer(site);
  await expect
    .poll(
      async () => {
        const data = await query<{ VaultEvent: { amount: string }[] }>(
          site,
          endpoint,
          `query($g:String!,$v:String!,$asset:String!,$tx:String!){
      VaultEvent(where:{chainId:{_eq:42161},garden:{_ilike:$g},vaultAddress:{_ilike:$v},asset:{_ilike:$asset},
      eventType:{_eq:WITHDRAW},txHash:{_eq:$tx}}){amount}
    }`,
          { g: withdrawalGarden, v: vault, asset: withdrawalAsset, tx: qa.broadcasts[0] }
        );
        return data.VaultEvent.map((event) => event.amount);
      },
      {
        timeout: 90_000,
        intervals: [2000, 5000],
        message: "The production indexer recorded the fresh garden withdrawal",
      }
    )
    .toEqual([WITHDRAWAL_AMOUNT.toString()]);
});
