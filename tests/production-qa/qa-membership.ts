import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, getAddress, http, parseAbi, type Address, type Hex } from "viem";
import { arbitrum } from "viem/chains";
import release from "../../packages/contracts/deployments/42161-latest.json";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  signInHub,
  skipTermsWhenAsked,
  type QaCase,
} from "./qa-test";
import { canonicalReceipt } from "./qa-receipt";

export const rpc = createPublicClient({ chain: arbitrum, transport: http() });
export const hats = getAddress(release.hatsModule);
export const hatsAbi = parseAbi([
  "function grantRole(address garden,address account,uint8 role)",
  "function revokeRole(address garden,address account,uint8 role)",
  "function isGardenerOf(address,address) view returns(bool)",
  "function isFunderOf(address,address) view returns(bool)",
  "function isCommunityOf(address,address) view returns(bool)",
  "function isEvaluatorOf(address,address) view returns(bool)",
  "function isOperatorOf(address,address) view returns(bool)",
  "function isOwnerOf(address,address) view returns(bool)",
]);
export const gardenAbi = parseAbi([
  "function joinGarden()",
  "function openJoining() view returns(bool)",
  "function isGardener(address) view returns(bool)",
  "function isOperator(address) view returns(bool)",
  "function gardenMemberCount() view returns(uint256)",
  "function maxGardeners() view returns(uint256)",
]);
export function membershipTarget() {
  if (
    profile.chainId !== 42161 ||
    !profile.gardenAddress ||
    !profile.gardenName ||
    !identityAddress("gardener") ||
    !identityAddress("steward")
  )
    return blocked("Needs the designated Arbitrum QA garden and both test identities.");
  const garden = getAddress(profile.gardenAddress),
    gardener = getAddress(identityAddress("gardener")!),
    steward = getAddress(identityAddress("steward")!);
  expect(garden).not.toBe(getAddress(release.rootGarden.address));
  expect(steward).not.toBe(gardener);
  return { garden, gardener, steward };
}
export async function flags() {
  const { garden, gardener, steward } = membershipTarget();
  const base = { address: garden, abi: gardenAbi } as const;
  const blockNumber = await rpc.getBlockNumber();
  const [open, member, manager, ownAccess, count, max] = await Promise.all([
    rpc.readContract({ ...base, functionName: "openJoining", blockNumber }),
    rpc.readContract({ ...base, functionName: "isGardener", args: [gardener], blockNumber }),
    rpc.readContract({ ...base, functionName: "isOperator", args: [steward], blockNumber }),
    rpc.readContract({ ...base, functionName: "isOperator", args: [gardener], blockNumber }),
    rpc.readContract({ ...base, functionName: "gardenMemberCount", blockNumber }),
    rpc.readContract({ ...base, functionName: "maxGardeners", blockNumber }),
  ]);
  return { open, member, manager, ownAccess, full: max > 0n && count >= max };
}
export function exactRole(
  account: Address,
  role:
    | "isEvaluatorOf"
    | "isGardenerOf"
    | "isOperatorOf"
    | "isOwnerOf"
    | "isFunderOf"
    | "isCommunityOf"
) {
  return rpc.readContract({
    address: hats,
    abi: hatsAbi,
    functionName: role,
    args: [membershipTarget().garden, account],
  });
}
export async function appGarden(qa: QaCase) {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await app.goto(new URL("/home/" + membershipTarget().garden, profile.appOrigin).href);
  const header = app.getByTestId("garden-header").filter({ visible: true });
  await expect(header.getByRole("heading", { name: profile.gardenName, exact: true })).toBeVisible({
    timeout: 45000,
  });
  return { app, header };
}
export async function hubMembers(qa: QaCase, item?: string) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const url = new URL("/community/members", profile.hubOrigin);
  url.searchParams.set("gardenId", membershipTarget().garden);
  if (item) url.searchParams.set("item", item);
  await hub.goto(url.href);
  return hub;
}
export function jobTxs(caseId: string, signer: Address) {
  const ledger = process.env.GREEN_GOODS_QA_LEDGER,
    job = process.env.GREEN_GOODS_QA_JOB;
  if (!job || !ledger) return blocked("Needs the approved job and its persistent claim ledger.");
  const dir = join(
    ledger,
    caseId,
    ["42161", membershipTarget().garden, signer].join("-").toLowerCase()
  );
  if (!existsSync(dir)) return [];
  const hashes: Hex[] = [];
  for (const f of readdirSync(dir).filter((name) => /^claim-\d+\.json$/.test(name))) {
    const claim = JSON.parse(readFileSync(join(dir, f), "utf8"));
    if (claim.jobId !== job || claim.reconciled?.nothingSent === true) continue;
    if (!claim.reconciled?.hash) blocked(caseId + " needs its earlier attempt reconciled.");
    expect(claim.reconciled.hash).toMatch(/^0x[a-f0-9]{64}$/i);
    hashes.push(claim.reconciled.hash);
  }
  return hashes;
}
export async function landed(qa: QaCase, count: number) {
  await expect.poll(() => qa.broadcasts.length, { timeout: 120000 }).toBe(count);
  await qa.confirmBroadcasts();
  const hash = qa.broadcasts[count - 1] as Hex;
  return canonicalReceipt(arbitrum, hash);
}
