import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient,
  encodeFunctionData,
  getAddress,
  http,
  isAddress,
  parseAbi,
} from "viem";
import { arbitrum } from "viem/chains";
import { QA_WALLET_RDNS } from "../fixtures/qa-wallet";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInHub,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const keys = ["name", "description", "location"] as const;
type Metadata = Record<(typeof keys)[number], string>;
const abi = parseAbi([
  "function isOwner(address) view returns (bool)",
  "function name() view returns (string)",
  "function description() view returns (string)",
  "function location() view returns (string)",
  "function updateName(string)",
  "function updateDescription(string)",
  "function updateLocation(string)",
]);
const methods = ["updateName", "updateDescription", "updateLocation"] as const;
const rpc = createPublicClient({ chain: arbitrum, transport: http() });

function targetValues(current: Metadata, garden: string) {
  // The same two approved states alternate. Never replace an unrelated live edit, including an interrupted run.
  const config = process.env.GREEN_GOODS_QA_CONFIG;
  const pair = config && JSON.parse(readFileSync(config, "utf8")).gardenSettingsFixture;
  if (!pair)
    blocked(
      "Needs two reviewed name, description and location variants in gardenSettingsFixture in the private QA profile."
    );
  expect(isAddress(pair.garden)).toBe(true);
  expect(getAddress(pair.garden)).toBe(garden);
  const variants: unknown = pair.variants;
  if (
    !Array.isArray(variants) ||
    variants.length !== 2 ||
    !variants.every(
      (v) =>
        v && keys.every((k) => typeof v[k] === "string" && v[k].trim() === v[k] && v[k].length > 0)
    )
  )
    throw new Error("The private settings fixture needs two complete variants.");
  const [first, second] = variants as [Metadata, Metadata];
  for (const k of keys)
    expect(first[k] === second[k], k + " changes between the fixture states").toBe(false);
  if (keys.every((k) => current[k] === first[k])) return second;
  if (keys.every((k) => current[k] === second[k])) return first;
  return blocked(
    "The on-chain garden fields do not match either complete reviewed fixture. Reconcile any partial change first."
  );
}
async function settings(qa: QaCase, preview: boolean) {
  const actor = identityAddress("steward");
  if (profile.chainId !== arbitrum.id || !profile.gardenAddress || !actor)
    blocked("Needs the designated Arbitrum QA garden and its steward.");
  const garden = getAddress(profile.gardenAddress);
  const owner = await rpc.readContract({
    address: garden,
    abi,
    functionName: "isOwner",
    args: [getAddress(actor)],
  });
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const url = new URL("/garden/health", profile.hubOrigin);
  url.searchParams.set("gardenId", garden);
  await hub.goto(url.href);
  await hub.getByRole("button", { name: "Edit Garden", exact: true }).click();
  const editor = hub.getByRole("dialog", { name: "Edit Garden", exact: true });
  await expect(editor).toBeVisible();
  const name = editor.locator("#garden-settings-name");
  if (!owner) {
    await expect(name).toBeDisabled();
    return blocked(
      "The QA wallet must own the designated garden to edit its name. An operator can edit only the other profile fields."
    );
  }
  const contract = { address: garden, abi };
  const read = async (): Promise<Metadata> => {
    const blockNumber = await rpc.getBlockNumber();
    const [name, description, location] = await Promise.all(
      keys.map((functionName) => rpc.readContract({ ...contract, functionName, blockNumber }))
    );
    return { name, description, location };
  };
  const current = await read();
  const previewValue = (label: string, old: string) => (old === label ? label + " B" : label);
  const edited = preview
    ? {
        name: previewValue("QA garden preview", current.name),
        description: previewValue("QA description preview", current.description),
        location: previewValue("QA location preview", current.location),
      }
    : targetValues(current, garden);
  for (const key of keys) {
    const input = editor.locator("#garden-settings-" + key);
    await expect(input).toHaveValue(current[key]);
    await input.fill(edited[key]);
  }
  await expect(editor.locator('[data-slot="dirty-state"]')).toHaveText(
    "3 changes · 3 wallet confirmations"
  );
  const save = editor.getByRole("button", { name: "Save Changes", exact: true });
  await expect(save).toBeEnabled();
  if (preview) return;
  const ledger = process.env.GREEN_GOODS_QA_LEDGER,
    job = process.env.GREEN_GOODS_QA_JOB;
  if (!job || !ledger) blocked("Needs a guarded job and its claim ledger.");
  const dir = join(ledger, "ADM-048", [arbitrum.id, garden, actor].join("-").toLowerCase());
  if (existsSync(dir))
    for (const filename of readdirSync(dir).filter((f) => /^claim-\d+\.json$/.test(f))) {
      const claim = JSON.parse(readFileSync(join(dir, filename), "utf8"));
      if (claim.jobId === job && claim.reconciled?.nothingSent !== true)
        blocked("Reconcile this job's prior garden save before retrying.");
    }
  const calls = methods.map((functionName, i) =>
    encodeFunctionData({ abi, functionName, args: [edited[keys[i]]] })
  );
  // Model the owner rejecting just the second prompt at the EIP-1193 boundary. Every other request still reaches the original guard.
  const armed = await hub.evaluate(
    ({ rdns, description, garden }) => {
      type Request = { method: string; params?: { to?: string; data?: string }[] };
      let found = false;
      const listener = (event: Event) => {
        const { info, provider } = (event as CustomEvent).detail;
        if (info?.rdns !== rdns || found) return;
        found = true;
        const original = provider.request.bind(provider);
        let declined = false;
        provider.request = (request: Request) => {
          const tx = request.params?.[0];
          if (
            !declined &&
            request.method === "eth_sendTransaction" &&
            tx?.to?.toLowerCase() === garden.toLowerCase() &&
            tx.data === description
          ) {
            declined = true;
            throw Object.assign(new Error("User rejected the request."), { code: 4001 });
          }
          return original(request);
        };
      };
      window.addEventListener("eip6963:announceProvider", listener);
      window.dispatchEvent(new Event("eip6963:requestProvider"));
      window.removeEventListener("eip6963:announceProvider", listener);
      return found;
    },
    { rdns: QA_WALLET_RDNS, description: calls[1], garden }
  );
  expect(armed).toBe(true);
  const beforeSave = await read();
  expect(keys.every((k) => beforeSave[k] === current[k])).toBe(true);
  await qa.authorizeWrite(hub, garden, {
    contracts: [garden],
    requests: [],
    acceptsCall: (data) => data === calls[qa.broadcasts.length],
  });
  await save.click();
  await expect(
    editor.getByText("Stopped at Description. 1 of 3 saved. Your other edits are still here.", {
      exact: true,
    })
  ).toBeVisible({ timeout: 120000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  const rows = editor.getByTestId("garden-settings-save").getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveAttribute("data-status", "saved");
  await expect(rows.nth(0)).toContainText("Confirmed");
  await expect(rows.nth(0).getByRole("link")).toHaveAttribute(
    "href",
    new RegExp(qa.broadcasts[0] + "$", "i")
  );
  await expect(rows.nth(1)).toHaveAttribute("data-status", "failed");
  await expect(rows.nth(2)).toHaveAttribute("data-status", "queued");
  const partial = await read();
  expect(
    partial.name === edited.name &&
      partial.description === current.description &&
      partial.location === current.location
  ).toBe(true);
  await editor.getByRole("button", { name: "Try Again", exact: true }).click();
  await expect(editor.getByText("All changes saved", { exact: true })).toBeVisible({
    timeout: 150000,
  });
  expect(qa.broadcasts).toHaveLength(3);
  await qa.confirmBroadcasts();
  const final = await read();
  expect(keys.every((k) => final[k] === edited[k])).toBe(true);
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await expect(editor).toBeHidden();
  // A plain-wallet proof alone cannot pass the two-identity catalog case.
  blocked(
    "Plain-wallet retry verified. The legacy passkey leg needs a guarded, scoped batch signer for the same owner garden."
  );
}
test.use({ identity: "steward" });
test("QA-SETTINGS-FORM Check owner access and the three-confirmation settings preview", async ({
  qa,
}) => settings(qa, true));
test.describe("Guarded garden settings", () => {
  test.use({ writes: true });
  test("ADM-048 Check the owner wallet's ordered save and resume after a rejected description", async ({
    qa,
  }) => settings(qa, false));
});
