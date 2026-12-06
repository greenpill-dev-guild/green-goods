// Lane B: Edit Garden saves in the designated QA garden: a banner set and removed (ADM-049), open
// joining and the gardener cap (ADM-050), and a two-field save read row by row (ADM-179). Each
// preview stages the change and reads the footer's count of wallet confirmations without saving.
// A write saves through the garden account itself and restores what it changed, so the ADM-048
// fixture still matches one of its two reviewed variants afterwards.
import type { Locator, Page } from "@playwright/test";
import { decodeFunctionData, encodeFunctionData, getAddress, parseAbi, type Address } from "viem";
import { rpc, UPLOAD_REQUESTS } from "./qa-hub-acts";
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
  "function updateDescription(string)",
  "function setOpenJoining(bool)",
  "function setMaxGardeners(uint256)",
  "function updateBannerImage(string)",
]);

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

const read = <F extends "description" | "openJoining" | "bannerImage">(garden: Address, fn: F) =>
  rpc.readContract({ address: garden, abi: gardenAbi, functionName: fn }) as Promise<
    F extends "openJoining" ? boolean : string
  >;

const footer = (dialog: Locator) => dialog.locator('[data-slot="dirty-state"]');
const toggle = (dialog: Locator, name: string) => dialog.getByRole("switch", { name, exact: true });
const rows = (dialog: Locator) => dialog.getByTestId("garden-settings-save").getByRole("listitem");

/** Saves and reads each row move from Confirm in your wallet to Confirmed, in order. */
async function saveRows(dialog: Locator, count: number) {
  await dialog.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(rows(dialog)).toHaveCount(count, { timeout: 60_000 });
  for (let i = 0; i < count; i++) {
    await expect(rows(dialog).nth(i)).toHaveAttribute("data-status", "saved", { timeout: 150_000 });
    await expect(rows(dialog).nth(i)).toContainText("Confirmed");
  }
  await expect(dialog.getByText("All changes saved", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Approves only these calls on the garden account, in this order. */
function calls(qa: QaCase, expected: `0x${string}`[]) {
  return {
    requests: [] as RegExp[],
    acceptsCall: (data: `0x${string}`) => data === expected[qa.broadcasts.length],
  };
}
// ADM-179 ----------------------------------------------------------------------------------

async function twoFieldSave(qa: QaCase, mode: Mode) {
  const { hub, garden, open, dialog } = await editor(qa);
  const description = await read(garden, "description");
  const joining = await read(garden, "openJoining");
  const changed = description.endsWith(" (QA)") ? description.slice(0, -5) : description + " (QA)";
  const field = dialog.locator("#garden-settings-description");
  await expect(field).toHaveValue(description);
  await field.fill(changed);
  const openJoining = toggle(dialog, "Open joining");
  await expect(openJoining).toHaveAttribute("aria-checked", String(joining));
  await openJoining.click();
  await expect(footer(dialog)).toHaveText("2 changes · 2 wallet confirmations");
  await expect(dialog.getByRole("button", { name: "Save Changes", exact: true })).toBeEnabled();
  if (mode === "preview") return;
  const forward = [
    encodeFunctionData({ abi: gardenAbi, functionName: "updateDescription", args: [changed] }),
    encodeFunctionData({ abi: gardenAbi, functionName: "setOpenJoining", args: [!joining] }),
  ];
  const back = [
    encodeFunctionData({ abi: gardenAbi, functionName: "updateDescription", args: [description] }),
    encodeFunctionData({ abi: gardenAbi, functionName: "setOpenJoining", args: [joining] }),
  ];
  await qa.authorizeWrite(hub, garden, {
    contracts: [garden],
    ...calls(qa, [...forward, ...back]),
  });
  await saveRows(dialog, 2);
  expect(qa.broadcasts).toHaveLength(2);
  await qa.confirmBroadcasts();
  expect(await read(garden, "description")).toBe(changed);
  expect(await read(garden, "openJoining")).toBe(!joining);
  // Restore both, so the garden reads as it did.
  const again = await open();
  await again.locator("#garden-settings-description").fill(description);
  await toggle(again, "Open joining").click();
  await saveRows(again, 2);
  await qa.confirmBroadcasts();
  expect(await read(garden, "description")).toBe(description);
  expect(await read(garden, "openJoining")).toBe(joining);
  return blocked(
    "Plain-wallet save verified and restored (its rows read Confirm in your wallet, not the catalog's Waiting for your wallet). The passkey leg needs a legacy passkey on Arbitrum with a guarded batch signer."
  );
}

// ADM-050 ----------------------------------------------------------------------------------

async function joiningAndCap(qa: QaCase, mode: Mode) {
  const { hub, garden, open, dialog } = await editor(qa);
  const joining = await read(garden, "openJoining");
  const openJoining = toggle(dialog, "Open joining");
  await openJoining.click();
  await expect(footer(dialog)).toHaveText("1 change · 1 wallet confirmation");
  const limit = toggle(dialog, "Limit gardeners");
  await expect(limit).toBeEnabled({ timeout: 30_000 });
  const wasLimited = (await limit.getAttribute("aria-checked")) === "true";
  const header = await hub.getByTestId("main-sheet").innerText();
  const gardeners = Number(header.match(/(\d+)\s+gardeners?/)?.[1] ?? "1");
  if (!wasLimited) await limit.click();
  const cap = dialog.locator("#garden-settings-max-gardeners");
  await cap.fill(String(Math.max(gardeners, 1)));
  await expect(footer(dialog)).toHaveText("2 changes · 2 wallet confirmations");
  if (mode === "preview") return;
  if (joining) blocked("Needs open joining off at the start, so the case can switch it on.");
  // Open joining first, saved alone; then the cap; then both restored.
  await qa.authorizeWrite(hub, garden, {
    contracts: [garden],
    requests: [],
    acceptsCall: (data) => {
      const call = decodeFunctionData({ abi: gardenAbi, data });
      return (
        qa.broadcasts.length < 4 &&
        ((call.functionName === "setOpenJoining" && typeof call.args?.[0] === "boolean") ||
          call.functionName === "setMaxGardeners")
      );
    },
  });
  await saveRows(dialog, 2);
  await qa.confirmBroadcasts();
  expect(await read(garden, "openJoining")).toBe(true);
  const again = await open();
  await toggle(again, "Open joining").click();
  if (!wasLimited) await toggle(again, "Limit gardeners").click();
  await saveRows(again, wasLimited ? 1 : 2);
  await qa.confirmBroadcasts();
  expect(await read(garden, "openJoining")).toBe(false);
  return blocked(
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
  const original = await read(garden, "bannerImage");
  const upload = dialog.locator('[data-component="FileUploadField"] input[type=file]');
  if (original && mode === "preview") {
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
  await qa.authorizeWrite(hub, garden, {
    contracts: [garden],
    requests: UPLOAD_REQUESTS,
    acceptsCall: (data) => {
      const call = decodeFunctionData({ abi: gardenAbi, data });
      if (call.functionName !== "updateBannerImage" || qa.broadcasts.length > 2) return false;
      const value = String(call.args?.[0]);
      return qa.broadcasts.length === 0
        ? value.length > 0
        : qa.broadcasts.length === 1
          ? value === ""
          : value === original;
    },
  });
  await dialog.getByRole("button", { name: "Save Changes", exact: true }).click();
  await passUploadTerms(hub, qa);
  await expect(rows(dialog).first()).toContainText(
    /Uploading the image…|Confirm in your wallet|Confirmed/
  );
  await expect(rows(dialog).first()).toHaveAttribute("data-status", "saved", { timeout: 150_000 });
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await qa.confirmBroadcasts();
  expect(await read(garden, "bannerImage")).not.toBe(original);
  const again = await open();
  await again.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(again.getByText("Will be removed on save")).toBeVisible();
  await again.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(again.getByText("Will be removed on save")).toHaveCount(0);
  expect(qa.broadcasts, "Undo sends nothing").toHaveLength(1);
  await again.getByRole("button", { name: "Remove", exact: true }).click();
  await saveRows(again, 1);
  await qa.confirmBroadcasts();
  expect(await read(garden, "bannerImage")).toBe("");
  const site = await qa.openSite(`/gardens/${garden.toLowerCase()}`);
  await expect(site.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });
  return blocked(
    original
      ? "Set and remove verified. Restoring the garden's original banner is a third write, and the public placeholder's name is not in the catalog."
      : "Set and remove verified. The public page's named placeholder is not named in the catalog, so it is read but not judged."
  );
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
});

test.describe("Edit Garden writes", () => {
  test.use({ writes: true });
  test("ADM-179 Edit Garden says how many signatures a save takes and shows each one landing, on a plain wallet and a listed passkey", async ({
    qa,
  }) => twoFieldSave(qa, "write"));
  test("ADM-050 Toggle open joining and set the gardener cap", async ({ qa }) =>
    joiningAndCap(qa, "write"));
  test("ADM-049 Upload a garden banner, then remove it with undo", async ({ qa }) =>
    banner(qa, "write"));
});
