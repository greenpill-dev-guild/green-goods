// Lane B: Edit Garden saves in the designated QA garden: a banner set and removed (ADM-049), open
// joining and the gardener cap (ADM-050), and a two-field save read row by row (ADM-179). Each
// preview stages the change and reads the footer's count of wallet confirmations without saving.
//
// A write reads the garden's settings first and records them in its evidence. It hands the Hub's
// prompts to the wallet one at a time, each after the one before has landed, and in `finally` puts
// every setting it changed back to what it read, with the exact call, even when a check fails on
// the way. QA-RESTORE-GARDEN-SETTINGS puts back the values the December 5 beta batch left changed.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { holdSends, rpc, sendFromWallet, UPLOAD_REQUESTS } from "./qa-hub-acts";
import { passUploadTerms } from "./qa-learning-reflection";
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

type Mode = "preview" | "write";
const gardenAbi = parseAbi([
  "function description() view returns (string)",
  "function openJoining() view returns (bool)",
  "function bannerImage() view returns (string)",
  "function maxGardeners() view returns (uint256)",
  "function updateDescription(string)",
  "function setOpenJoining(bool)",
  "function setMaxGardeners(uint256)",
  "function updateBannerImage(string)",
]);

interface Settings {
  description: string;
  openJoining: boolean;
  bannerImage: string;
  maxGardeners: bigint;
}
type Field = keyof Settings;

async function readSettings(garden: Address): Promise<Settings> {
  const base = { address: garden, abi: gardenAbi } as const;
  const blockNumber = await rpc.getBlockNumber();
  const [description, openJoining, bannerImage, maxGardeners] = await Promise.all([
    rpc.readContract({ ...base, functionName: "description", blockNumber }),
    rpc.readContract({ ...base, functionName: "openJoining", blockNumber }),
    rpc.readContract({ ...base, functionName: "bannerImage", blockNumber }),
    rpc.readContract({ ...base, functionName: "maxGardeners", blockNumber }),
  ]);
  return { description, openJoining, bannerImage, maxGardeners };
}

/** The exact call that sets one field to a value. */
function setter(field: Field, value: Settings[Field]): Hex {
  switch (field) {
    case "description":
      return encodeFunctionData({
        abi: gardenAbi,
        functionName: "updateDescription",
        args: [value as string],
      });
    case "openJoining":
      return encodeFunctionData({
        abi: gardenAbi,
        functionName: "setOpenJoining",
        args: [value as boolean],
      });
    case "bannerImage":
      return encodeFunctionData({
        abi: gardenAbi,
        functionName: "updateBannerImage",
        args: [value as string],
      });
    case "maxGardeners":
      return encodeFunctionData({
        abi: gardenAbi,
        functionName: "setMaxGardeners",
        args: [value as bigint],
      });
  }
}

const show = (value: Settings[Field]) => (typeof value === "bigint" ? value.toString() : value);

/** Keeps the settings a case read before writing, in its annotations and its private evidence. */
function recordOriginals(caseId: string, original: Settings) {
  const shown = Object.fromEntries(Object.entries(original).map(([k, v]) => [k, show(v)]));
  test.info().annotations.push({ type: "originals", description: JSON.stringify(shown) });
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  const tag = createHash("sha256").update(job).digest("hex").slice(0, 16);
  writeFileSync(
    join(profile.evidenceDir, `${caseId.toLowerCase()}-originals-${tag}.json`),
    JSON.stringify({ caseId, garden: profile.gardenAddress, original: shown }),
    { mode: 0o600 }
  );
}

/**
 * Puts each field back to `original` with the exact call, one send at a time, reading the field
 * again first and skipping it when it is already right. Returns the fields it changed.
 */
async function restore(qa: QaCase, garden: Address, original: Settings, fields: Field[]) {
  const restored: Field[] = [];
  for (const field of fields) {
    const current = (await readSettings(garden))[field];
    if (current === original[field]) continue;
    await sendFromWallet(qa, garden, setter(field, original[field]));
    expect((await readSettings(garden))[field], `${field} is back to what it was`).toBe(
      original[field]
    );
    restored.push(field);
  }
  if (restored.length)
    test.info().annotations.push({ type: "restored", description: restored.join(", ") });
  return restored;
}

/**
 * The calls a case may sign: its own changes, each once, then the restoring calls for the fields
 * it changes, each once. `forward` holds exact calldata or a test for a value only the page knows.
 */
function scope(original: Settings, forward: ((data: Hex) => boolean)[], fields: Field[]) {
  const pending = [...forward];
  const back = new Set(fields.map((field) => setter(field, original[field])));
  return (data: Hex) => {
    const next = pending.findIndex((accepts) => accepts(data));
    if (next >= 0) {
      pending.splice(next, 1);
      return true;
    }
    return back.delete(data);
  };
}

async function editor(qa: QaCase) {
  const actor = identityAddress("steward");
  if (profile.chainId !== 42161 || !profile.gardenAddress || !actor)
    return blocked("Needs the designated Arbitrum QA garden and its steward.");
  const garden = getAddress(profile.gardenAddress);
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const open = async () => {
    await hub.goto(new URL(`/garden/health?gardenId=${garden}`, profile.hubOrigin).href);
    await hub.getByRole("button", { name: "Edit Garden", exact: true }).click();
    const dialog = hub.getByRole("dialog", { name: "Edit Garden", exact: true });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  return { hub, garden, open, dialog: await open() };
}

const footer = (dialog: Locator) => dialog.locator('[data-slot="dirty-state"]');
const toggle = (dialog: Locator, name: string) => dialog.getByRole("switch", { name, exact: true });
const rows = (dialog: Locator) => dialog.getByTestId("garden-settings-save").getByRole("listitem");

/**
 * Saves, then hands the Hub's prompts to the wallet one at a time: each row reads Confirm in your
 * wallet while its prompt is open, and the next prompt goes on only after this one landed.
 */
async function saveRows(qa: QaCase, hub: Page, dialog: Locator, count: number, upload = false) {
  const sends = await holdSends(hub);
  const start = qa.broadcasts.length;
  await dialog.getByRole("button", { name: "Save Changes", exact: true }).click();
  if (upload) await passUploadTerms(hub, qa);
  await expect(rows(dialog)).toHaveCount(count, { timeout: 60_000 });
  for (let i = 0; i < count; i++) {
    await sends.waitForAsk(i + 1);
    await expect(rows(dialog).nth(i)).toContainText(/Confirm in your wallet/);
    await sends.release();
    await expect
      .poll(() => qa.broadcasts.length, { message: `row ${i + 1} was sent`, timeout: 120_000 })
      .toBe(start + i + 1);
    await qa.confirmBroadcasts();
    await expect(rows(dialog).nth(i)).toHaveAttribute("data-status", "saved", { timeout: 150_000 });
    await expect(rows(dialog).nth(i)).toContainText("Confirmed");
  }
  await expect(dialog.getByText("All changes saved", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
}

// ADM-179 ----------------------------------------------------------------------------------

async function twoFieldSave(qa: QaCase, mode: Mode) {
  const { hub, garden, dialog } = await editor(qa);
  const original = await readSettings(garden);
  const changed = original.description.endsWith(" (QA)")
    ? original.description.slice(0, -5)
    : original.description + " (QA)";
  const field = dialog.locator("#garden-settings-description");
  await expect(field).toHaveValue(original.description);
  await field.fill(changed);
  const openJoining = toggle(dialog, "Open joining");
  await expect(openJoining).toHaveAttribute("aria-checked", String(original.openJoining));
  await openJoining.click();
  await expect(footer(dialog)).toHaveText("2 changes · 2 wallet confirmations");
  await expect(dialog.getByRole("button", { name: "Save Changes", exact: true })).toBeEnabled();
  if (mode === "preview") return;
  recordOriginals("ADM-179", original);
  const fields: Field[] = ["description", "openJoining"];
  const forward = [setter("description", changed), setter("openJoining", !original.openJoining)];
  await qa.authorizeWrite(hub, garden, {
    contracts: [garden],
    requests: [],
    acceptsCall: scope(
      original,
      forward.map((data) => (sent: Hex) => sent === data),
      fields
    ),
  });
  try {
    await saveRows(qa, hub, dialog, 2);
    const saved = await readSettings(garden);
    expect(saved.description).toBe(changed);
    expect(saved.openJoining).toBe(!original.openJoining);
  } finally {
    await restore(qa, garden, original, fields);
  }
  blocked(
    "Plain-wallet save verified and restored (its rows read Confirm in your wallet, not the catalog's Waiting for your wallet). The passkey leg needs a legacy passkey on Arbitrum with a guarded batch signer."
  );
}

// ADM-050 ----------------------------------------------------------------------------------

async function joiningAndCap(qa: QaCase, mode: Mode) {
  const { hub, garden, dialog } = await editor(qa);
  const original = await readSettings(garden);
  const openJoining = toggle(dialog, "Open joining");
  await openJoining.click();
  await expect(footer(dialog)).toHaveText("1 change · 1 wallet confirmation");
  const limit = toggle(dialog, "Limit gardeners");
  await expect(limit).toBeEnabled({ timeout: 30_000 });
  const wasLimited = (await limit.getAttribute("aria-checked")) === "true";
  const header = await hub.getByTestId("main-sheet").innerText();
  const gardeners = BigInt(header.match(/(\d+)\s+gardeners?/)?.[1] ?? "1");
  const cap = gardeners > 0n ? gardeners : 1n;
  if (!wasLimited) await limit.click();
  await dialog.locator("#garden-settings-max-gardeners").fill(String(cap));
  await expect(footer(dialog)).toHaveText("2 changes · 2 wallet confirmations");
  if (mode === "preview") return;
  if (original.openJoining)
    blocked("Needs open joining off at the start, so the case can switch it on.");
  if (original.maxGardeners === cap)
    blocked("Needs a gardener cap other than the member count, so setting it is a change.");
  recordOriginals("ADM-050", original);
  const fields: Field[] = ["openJoining", "maxGardeners"];
  const forward = [setter("openJoining", true), setter("maxGardeners", cap)];
  await qa.authorizeWrite(hub, garden, {
    contracts: [garden],
    requests: [],
    acceptsCall: scope(
      original,
      forward.map((data) => (sent: Hex) => sent === data),
      fields
    ),
  });
  try {
    await saveRows(qa, hub, dialog, 2);
    const saved = await readSettings(garden);
    expect(saved.openJoining).toBe(true);
    expect(saved.maxGardeners).toBe(cap);
  } finally {
    await restore(qa, garden, original, fields);
  }
  blocked(
    "Hub saves verified and restored. The App's Join Garden control needs a non-member identity, a read-only follow-on run while open joining is on."
  );
}

// ADM-049 ----------------------------------------------------------------------------------

/** A plain banner-shaped PNG drawn by the page, so the file never leaves this run. */
async function bannerFile(hub: Page) {
  const data = await hub.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 400;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#5b8c5a";
    context.fillRect(0, 0, 1200, 400);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return { name: "qa-banner.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

async function banner(qa: QaCase, mode: Mode) {
  const { hub, garden, open, dialog } = await editor(qa);
  const original = await readSettings(garden);
  const upload = dialog.locator('[data-component="FileUploadField"] input[type=file]');
  if (original.bannerImage && mode === "preview") {
    // A saved banner: Remove stages its removal, Undo restores it, neither sends anything.
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(dialog.getByText("Will be removed on save")).toBeVisible();
    await dialog.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(dialog.getByText("Will be removed on save")).toHaveCount(0);
  }
  await upload.setInputFiles(await bannerFile(hub));
  await expect(dialog.getByText("Preview · uploads on save").first()).toBeVisible();
  await expect(footer(dialog)).toHaveText("1 change · 1 wallet confirmation");
  if (mode === "preview") return;
  if (!original.bannerImage)
    blocked("Needs a saved banner at the start, so the case can put it back afterwards.");
  recordOriginals("ADM-049", original);
  const fields: Field[] = ["bannerImage"];
  const isNewBanner = (data: Hex) => {
    const call = decodeFunctionData({ abi: gardenAbi, data });
    const value = String(call.args?.[0] ?? "");
    return (
      call.functionName === "updateBannerImage" && value !== "" && value !== original.bannerImage
    );
  };
  await qa.authorizeWrite(hub, garden, {
    contracts: [garden],
    requests: UPLOAD_REQUESTS,
    acceptsCall: scope(
      original,
      [isNewBanner, (sent) => sent === setter("bannerImage", "")],
      fields
    ),
  });
  try {
    await saveRows(qa, hub, dialog, 1, true);
    expect((await readSettings(garden)).bannerImage).not.toBe(original.bannerImage);
    const again = await open();
    await again.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(again.getByText("Will be removed on save")).toBeVisible();
    await again.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(again.getByText("Will be removed on save")).toHaveCount(0);
    expect(qa.broadcasts, "Undo sends nothing").toHaveLength(1);
    await again.getByRole("button", { name: "Remove", exact: true }).click();
    await saveRows(qa, hub, again, 1);
    expect((await readSettings(garden)).bannerImage).toBe("");
    const site = await qa.openSite(`/gardens/${garden.toLowerCase()}`);
    await expect(site.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });
  } finally {
    await restore(qa, garden, original, fields);
  }
  blocked(
    "Set, remove and restore verified. The catalog does not name the public page's placeholder, so it is read but not judged."
  );
}

// QA-RESTORE-GARDEN-SETTINGS -----------------------------------------------------------------

/**
 * The designated beta garden's settings before the December 5 batch (run 20261205-231320), read
 * from chain history at the block before each of its transactions. Public garden content.
 */
const BEFORE_BATCH = {
  description:
    "The family garden operated by the Aiyeloja family growing flowers, vegetables and herbs on a yearly basis. Some of our favorite crops are squash, basil, tomatoes and peppers.",
  bannerImage:
    "https://greengoods.mypinata.cloud/ipfs/bafkreigaj3teajhzqiex4be3famcfji5hcewvl7yoogxw66s2jg322iphu",
  openJoining: false,
} as const;
/** The banner ADM-049 set in that batch before removing it. */
const BATCH_BANNER =
  "https://greengoods.mypinata.cloud/ipfs/bafkreiafvryytecajo7574nryzrhwawxpftizhzwutids2ieapfd5rayni";

async function restoreAfterBatch(qa: QaCase, mode: Mode) {
  if (!new URL(profile.hubOrigin).hostname.startsWith("beta."))
    return blocked("This restore is scoped to beta only.");
  if (profile.chainId !== 42161 || !profile.gardenAddress)
    return blocked("Needs the designated Arbitrum QA garden.");
  const garden = getAddress(profile.gardenAddress);
  const current = await readSettings(garden);
  // Act only on the garden the batch changed, in a state the batch could have left.
  if (![BEFORE_BATCH.description, `${BEFORE_BATCH.description} (QA)`].includes(current.description))
    return blocked(
      "The garden's description is neither the recorded original nor the batch's QA edit. Reconcile it by hand."
    );
  if (![BEFORE_BATCH.bannerImage, "", BATCH_BANNER].includes(current.bannerImage))
    return blocked(
      "The garden's banner is neither the recorded original nor what the batch left. Reconcile it by hand."
    );
  const original: Settings = { ...BEFORE_BATCH, maxGardeners: current.maxGardeners };
  const fields: Field[] = ["description", "openJoining", "bannerImage"];
  for (const field of fields)
    test.info().annotations.push({
      type: current[field] === original[field] ? "already right" : "would restore",
      description: `${field}: ${JSON.stringify(show(current[field]))} → ${JSON.stringify(show(original[field]))}`,
    });
  if (mode === "preview") return;
  const hub = await qa.openHub("/");
  await qa.authorizeWrite(hub, garden, {
    contracts: [garden],
    requests: [],
    acceptsCall: scope(original, [], fields),
  });
  const restored = await restore(qa, garden, original, fields);
  expect(qa.broadcasts).toHaveLength(restored.length);
  const after = await readSettings(garden);
  for (const field of fields) expect(after[field], field).toBe(original[field]);
}

test.use({ identity: "steward" });

test.describe("Edit Garden previews", () => {
  test("QA-GARDEN-TWO-FIELDS Stage a description and open-joining change and read the footer", async ({
    qa,
  }) => twoFieldSave(qa, "preview"));
  test("QA-GARDEN-JOINING Stage open joining and a gardener cap and read the footer", async ({
    qa,
  }) => joiningAndCap(qa, "preview"));
  test("QA-GARDEN-BANNER Stage a new banner and read its unsaved preview", async ({ qa }) =>
    banner(qa, "preview"));
  test("QA-RESTORE-PLAN Read which garden settings the restore would put back", async ({ qa }) =>
    restoreAfterBatch(qa, "preview"));
});

test.describe("Edit Garden writes", () => {
  test.use({ writes: true });
  test("QA-RESTORE-GARDEN-SETTINGS Put back the description, open joining and banner the beta batch left changed", async ({
    qa,
  }) => restoreAfterBatch(qa, "write"));
  test("ADM-179 Edit Garden says how many signatures a save takes and shows each one landing, on a plain wallet and a listed passkey", async ({
    qa,
  }) => twoFieldSave(qa, "write"));
  test("ADM-050 Toggle open joining and set the gardener cap", async ({ qa }) =>
    joiningAndCap(qa, "write"));
  test("ADM-049 Upload a garden banner, then remove it with undo", async ({ qa }) =>
    banner(qa, "write"));
});
