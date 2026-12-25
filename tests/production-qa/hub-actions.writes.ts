// Lane B: creating and editing an action in the Hub's /actions workspace. /actions is open only to
// the protocol team (a wearer of the Team Hat, packages/admin/src/routes/RequireProtocolTeam.tsx),
// not to garden stewards or deployers. The previews read the refusal the QA steward gets; the
// writes run only with a Team Hat identity and Afo's approval for the action's uploads and its one
// ActionRegistry call (create), or its field updates (edit).
import type { Page } from "@playwright/test";
import { decodeFunctionData, getAddress, parseAbi } from "viem";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { UPLOAD_REQUESTS } from "./qa-hub-acts";
import { passUploadTerms } from "./qa-learning-reflection";
import {
  blocked,
  expect,
  profile,
  signInHub,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const registry = getAddress(deployment.actionRegistry);
const registryAbi = parseAbi([
  "function registerAction(uint256 startTime, uint256 endTime, string title, string slug, string instructions, uint8[] capitals, string[] media, uint8 domain)",
  "function updateActionTitle(uint256 actionUID, string title)",
  "function updateActionInstructions(uint256 actionUID, string instructions)",
]);
const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
const tag =
  job
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase()
    .slice(-8) || "preview";
const TITLE = "SYNTHETIC QA ONLY action " + tag;

/** Signs in and opens /actions, or stops Blocked at the protocol-team gate. */
async function actions(qa: QaCase, path = "/actions") {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.goto(new URL(path, profile.hubOrigin).href);
  const refused = hub.getByTestId("unauthorized");
  const workspace = hub.getByRole("button", { name: /^Create (?:Your First )?Action$/ });
  await expect(refused.or(workspace).first()).toBeVisible({ timeout: 45_000 });
  if (await refused.isVisible()) {
    await expect(refused).toContainText("You don't have permission to access this area.");
    return blocked(
      "Needs a protocol-team identity: /actions is gated by the Team Hat, which no QA wallet wears. Giving a QA wallet the hat is a role change for Afo, and the write then needs his scope."
    );
  }
  return hub;
}

async function bannerLike(hub: Page) {
  const data = await hub.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#7a9a5a";
    context.fillRect(0, 0, 800, 600);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return { name: "qa-action.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

async function createAction(qa: QaCase, mode: "preview" | "write") {
  const hub = await actions(qa, "/actions/create");
  const dialog = hub.getByRole("dialog", { name: "Create Action" });
  await expect(dialog).toBeVisible();
  const next = () => dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog.locator("#create-action-title").fill(TITLE);
  const domain = dialog.getByRole("combobox", { name: "Domain" });
  const prefix = ((await domain.inputValue()) || "education").toLowerCase();
  await dialog.locator("#create-action-slug").fill(`${prefix}.qa_${tag}`);
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  await dialog.getByLabel("Start date").fill(day(0));
  await dialog.getByLabel("End date").fill(day(30));
  await next();
  await dialog.getByRole("checkbox").first().check();
  await dialog.locator("#create-action-media").setInputFiles(await bannerLike(hub));
  await next();
  await next();
  await expect(dialog.getByText("Registers this action on-chain")).toBeVisible();
  await expect(dialog.getByText(TITLE).first()).toBeVisible();
  await expect(dialog.getByText("Your wallet will ask you once.")).toBeVisible();
  const create = dialog.getByRole("button", { name: "Create Action", exact: true });
  if (mode === "preview") return;
  await qa.authorizeWrite(hub, profile.gardenAddress!, {
    contracts: [registry],
    requests: UPLOAD_REQUESTS,
    acceptsCall: (data) => {
      const call = decodeFunctionData({ abi: registryAbi, data });
      return (
        qa.broadcasts.length === 0 &&
        call.functionName === "registerAction" &&
        call.args[2] === TITLE
      );
    },
  });
  await create.click();
  await passUploadTerms(hub, qa);
  await expect(dialog.getByText("Action registered")).toBeVisible({ timeout: 180_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(hub.getByText(TITLE).first()).toBeVisible({ timeout: 90_000 });
  return blocked(
    "Created and listed. Reading it in the App's submission wizard for its garden is a follow-on App read."
  );
}

async function editAction(qa: QaCase, mode: "preview" | "write") {
  const hub = await actions(qa);
  const card = hub.getByText(TITLE).first();
  if (!(await card.isVisible().catch(() => false)))
    return blocked("Needs the action ADM-100 created in this job.");
  await card.click();
  await hub.getByRole("button", { name: "Edit", exact: true }).click();
  const title = hub.locator("#action-title");
  await expect(title).toHaveValue(TITLE);
  await title.fill(TITLE + " edited");
  await hub.getByRole("button", { name: /^Spanish · / }).click();
  const translation = hub.getByRole("textbox").last();
  await translation.fill("QA traducción " + tag);
  const save = hub.getByRole("button", { name: "Save Changes", exact: true });
  await expect(save).toBeEnabled();
  if (mode === "preview") return;
  await qa.authorizeWrite(hub, profile.gardenAddress!, {
    contracts: [registry],
    requests: UPLOAD_REQUESTS,
    acceptsCall: (data) => {
      const call = decodeFunctionData({ abi: registryAbi, data });
      return (
        qa.broadcasts.length < 2 &&
        (call.functionName === "updateActionTitle"
          ? call.args[1] === TITLE + " edited"
          : call.functionName === "updateActionInstructions")
      );
    },
  });
  await save.click();
  await expect(hub.getByText("Action updated successfully")).toBeVisible({ timeout: 180_000 });
  await qa.confirmBroadcasts();
  await hub.reload();
  await expect(hub.getByText(TITLE + " edited").first()).toBeVisible({ timeout: 90_000 });
}

test.use({ identity: "steward" });

test.describe("Action previews", () => {
  test("QA-CREATE-ACTION Reach the action wizard's review or read the protocol-team gate", async ({
    qa,
  }) => createAction(qa, "preview"));
});

test.describe("Action writes", () => {
  test.use({ writes: true });
  test("ADM-100 Create an action through the four-step wizard", async ({ qa }) =>
    createAction(qa, "write"));
  test("ADM-101 Edit an action and save changes including translations", async ({ qa }) =>
    editAction(qa, "write"));
});
