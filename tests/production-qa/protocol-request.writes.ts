import { acceptsGardenRequest } from "../fixtures/qa-request-call";
import { acceptsCentRequest } from "../fixtures/qa-cent-request";
import { usdCentsToGoodDollarWei } from "../../packages/shared/src/modules/wallet/good-dollar-price";
import type { Page } from "@playwright/test";
import {
  decodeAbiParameters,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  parseAbiParameters,
  type Address,
  type Hex,
} from "viem";
import { UPLOADS, passUploadTerms, prepareLearningReflection } from "./qa-learning-reflection";
import { grantQaRole, revokeQaRole, rpc } from "./qa-membership";
import {
  abi,
  actors,
  attestationAbi,
  eas,
  event,
  hashes,
  landed,
  pooling,
  provider,
  read,
  request,
  requestCreationHashes,
  root,
  schemas,
  steward,
  submittedWork,
} from "./qa-request-journey";
import {
  blocked,
  expect,
  profile,
  signInApp,
  signInHub,
  skipTermsNotice,
  test,
  type QaCase,
} from "./qa-test";

const jobTitle = () => "SYNTHETIC QA ONLY: protocol Request " + process.env.GREEN_GOODS_QA_JOB;
const workMarker = (id: bigint) => jobTitle() + ", Work for Request " + id;
const hubPath = (id: bigint) => "/garden/pool/" + id + "?gardenId=" + root;
async function openHub(qa: QaCase, path: string) {
  const page = await qa.openHub();
  await signInHub(page);
  await page.goto(new URL(path, profile.hubOrigin).href);
  await skipTermsNotice(page);
  return page;
}
async function openRequest(qa: QaCase, id: bigint) {
  const page = await qa.openApp();
  await signInApp(page);
  await page.goto(new URL("/home/" + root + "/commitments/" + id, profile.appOrigin).href);
  await skipTermsNotice(page);
  await expect(page.getByRole("heading", { name: jobTitle(), exact: true })).toBeVisible({
    timeout: 45_000,
  });
  return page;
}
async function authorizeExact(qa: QaCase, page: Page, data: Hex) {
  await qa.authorizeWrite(page, root, {
    requests: [],
    contracts: [pooling],
    acceptsCall: (call) => call === data,
  });
}
function attestFor(schema: string, garden: Address, check: (data: Hex) => boolean) {
  return (call: Hex) => {
    const {
      args: [attestation],
    } = decodeFunctionData({ abi: attestationAbi, data: call });
    return (
      attestation.schema === schema &&
      getAddress(attestation.data.recipient) === garden &&
      attestation.data.value === 0n &&
      check(attestation.data.data)
    );
  };
}

test.describe("Protocol Request creator", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-139 Seed a steward-reviewed Garden work Request in the protocol pool", async ({
    qa,
  }) => {
    await seedRequest(qa);
  });
  test("ADM-217 Seed one Garden Request with one cent in G$", async ({ qa }) => {
    if (profile.hubOrigin !== "https://beta.hub.greengoods.app")
      blocked("This paid Request case is scoped to the beta Hub.");
    const cycle = process.env.GREEN_GOODS_QA_REQUEST_CYCLE_ID ?? "";
    const action = process.env.GREEN_GOODS_QA_REQUEST_ACTION_UID ?? "";
    const price = process.env.GREEN_GOODS_QA_REQUEST_GOOD_DOLLAR_PRICE ?? "";
    if (!/^[1-9]\d*$/.test(cycle) || !/^(0|[1-9]\d*)$/.test(action) || !/^[1-9]\d*$/.test(price))
      blocked(
        "ADM-217 needs its reviewed cycle ID, Learning Reflection UID and G$ price in 18-decimal units."
      );
    await seedRequest(qa, {
      cycleId: BigInt(cycle),
      actionUID: BigInt(action),
      price: BigInt(price),
    });
  });
});

async function seedRequest(
  qa: QaCase,
  cent?: { cycleId: bigint; actionUID: bigint; price: bigint },
  preview = false
) {
  const { a } = actors();
  if (!(await steward(root, a)))
    blocked("Tester A needs existing protocol steward or owner authority.");
  if (!preview && requestCreationHashes(a).length)
    blocked("This job already seeded its Request. Use the original receipt for downstream cases.");
  const poolId = await read("protocolPoolId");
  const pool = await read("getPool", poolId);
  expect(pool.garden).toBe(root);
  if (pool.state !== 3) blocked("Needs an open protocol pool.");
  const hub = await openHub(qa, "/garden/pool/seed?gardenId=" + root);
  const dialog = hub.getByRole("dialog");
  const cycle = dialog.getByLabel(/what does this promise tie to/i);
  await expect(cycle).toBeVisible();
  const cycles = await cycle
    .locator("option:enabled")
    .evaluateAll((nodes) =>
      nodes.map((n) => (n as HTMLOptionElement).value).filter((v) => /^[1-9]\d*$/.test(v))
    );
  if (!cycles.length) blocked("Needs an open protocol cycle offered by the composer.");
  // A season past its end date stays open on chain until a steward ends it, and the composer may
  // still list it; the Request's 14-day deadline must fall inside the cycle it ties to.
  const { timestamp } = await rpc.getBlock();
  const current: string[] = [];
  for (const value of cycles) {
    const listed = await read("getCycle", BigInt(value));
    if (listed.state === 2 && listed.endTime > timestamp + 14n * 86_400n) current.push(value);
  }
  if (!cent && !current.length)
    blocked(
      "Needs an open protocol cycle ending more than 14 days from now; the composer lists only cycles past or near their end date."
    );
  const cycleId = cent?.cycleId ?? BigInt(current[0]);
  expect(cycles).toContain(String(cycleId));
  expect(await read("getCycle", cycleId)).toMatchObject({ poolId, state: 2 });
  await cycle.selectOption(String(cycleId));
  await dialog.getByRole("radio", { name: /garden work/i }).click();
  await dialog.getByRole("radio", { name: /the pool asks/i }).click();
  await dialog.getByLabel(/^title/i).fill(jobTitle());
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  await next.click();
  await dialog.getByLabel(/^unit/i).fill("hours");
  await dialog.getByLabel(/^amount/i).fill("1");
  await dialog.getByRole("button", { name: "Add Action" }).click();
  const action = dialog.getByLabel("Action", { exact: true });
  const reflection = action.locator("option:enabled").filter({ hasText: /^Learning Reflection$/i });
  if (!(await reflection.count()))
    blocked(
      "Needs an active Learning Reflection action available in the protocol composer and the delivering garden."
    );
  await expect(reflection).toHaveCount(1);
  const actionUID = BigInt((await reflection.getAttribute("value"))!);
  if (cent) expect(actionUID).toBe(cent.actionUID);
  await action.selectOption(String(actionUID));
  await next.click();
  await dialog.getByRole("radio", { name: /^a garden\b/i }).click();
  await dialog.getByRole("radio", { name: /steward-reviewed/i }).click();
  if (cent) {
    await dialog.getByRole("checkbox", { name: /green goods team/i }).uncheck();
    await dialog.getByRole("radio", { name: /^yes/i }).click();
    await dialog.getByLabel(/^amount for each/i).fill("0.01");
  }
  await next.click();
  const review = dialog.getByTestId("seed-review");
  await expect(review).toContainText(jobTitle());
  await expect(review).toContainText(/garden work/i);
  await expect(review).toContainText(/the pool asks/i);
  await expect(review).toContainText(/learning reflection × 1/i);
  await expect(review).toContainText(/ordinary rule/i);
  await expect(review).toContainText(/steward-reviewed/i);
  await expect(review.getByText("A garden", { exact: true })).toBeVisible();
  if (preview) {
    await expect(dialog.getByRole("button", { name: /^create promise$/i })).toBeEnabled();
    return;
  }
  // The composer fixes its default 14-day deadline when Create builds the copy.
  const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 14 * 86_400);
  const earliest = deadline();
  await qa.authorizeWrite(hub, root, {
    requests: UPLOADS,
    contracts: [pooling],
    acceptsCall: (data) =>
      cent
        ? acceptsCentRequest(
            data,
            { ...cent, poolId, title: jobTitle() },
            { earliest, latest: deadline() },
            async (cid) => {
              const response = await hub.request.get("https://gateway.pinata.cloud/ipfs/" + cid, {
                timeout: 15000,
                maxRedirects: 0,
              });
              if (!response.ok()) throw new Error("The Request metadata could not be verified.");
              return response.json();
            }
          )
        : acceptsGardenRequest(data, poolId, cycleId, actionUID),
  });
  await dialog.getByRole("button", { name: /^create promise$/i }).click();
  await landed(qa, 1);
  const { id, requirement, row } = await request();
  expect(row.cycleId).toBe(cycleId);
  expect(row.state).toBe(2);
  if (cent)
    expect(row.consideration).toMatchObject({
      rail: 2,
      amount: usdCentsToGoodDollarWei(1n, cent.price),
    });
  expect(requirement.actionUID).toBe(actionUID);
  await hub.goto(new URL(hubPath(id), profile.hubOrigin).href);
  await expect(hub.getByText(jobTitle(), { exact: true }).first()).toBeVisible({
    timeout: 90_000,
  });
}
// PWA-047's garden claim must come from a steward of the delivering garden (AcceptanceLib,
// isGardenSteward), and the QA gardener is not one. QA-GARDENER-STEWARD-GRANT gives it the QA
// garden's Steward role just before PWA-047, and QA-GARDENER-STEWARD-REVOKE removes only that job's
// grant just after; nothing later in the journey needs it. Both are cases, so they run in file order
// around PWA-047. Only the QA garden is touched (qa-membership.ts).
const gardener = () => actors().b;
test.describe("Gardener's Steward role for PWA-047", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-GARDENER-STEWARD-GRANT Give the QA gardener the QA garden's Steward role for PWA-047's garden claim", async ({
    qa,
  }) => grantQaRole(qa, gardener(), "steward", "write"));
});
test.describe("Delivering garden claimant", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-047 Ask to take up the protocol Request for the delivering garden", async ({ qa }) => {
    const { b, garden } = actors();
    const { id, row } = await request();
    if (row.state !== 2) blocked("Needs this job's Request before acceptance.");
    if (!(await steward(garden, b)))
      blocked("Tester B needs steward authority in the delivering garden.");
    if ((await read("getPendingClaim", id, garden)).active)
      blocked("The delivering garden already has a pending ask.");
    const app = await openRequest(qa, id);
    await app.getByRole("button", { name: /^ask to take up$/i }).click();
    const sheet = app.getByRole("dialog", { name: /take this up/i });
    const option = sheet.locator("#claim-context-garden-" + garden.toLowerCase());
    await option.check();
    await expect(option).toBeChecked();
    await expect(sheet.getByText(/its account makes the promise/i)).toBeVisible();
    await authorizeExact(
      qa,
      app,
      encodeFunctionData({ abi, functionName: "claimCommitment", args: [id, 0, garden] })
    );
    await sheet.getByRole("button", { name: /^ask to take up$/i }).click();
    await landed(qa, 1);
    expect(await read("getPendingClaim", id, garden)).toMatchObject({
      active: true,
      kind: 0,
      claimant: garden,
      requestedBy: b,
      gardenContext: garden,
    });
    expect(await read("getCommitment", id)).toMatchObject({ poolId: row.poolId, state: 2 });
  });
});
test.describe("Gardener back to a gardener", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-GARDENER-STEWARD-REVOKE Remove the Steward role QA-GARDENER-STEWARD-GRANT gave", async ({
    qa,
  }) => revokeQaRole(qa, gardener(), "steward", "QA-GARDENER-STEWARD-GRANT"));
});
test.describe("Read the gardener's Steward grant without sending", () => {
  test.use({ identity: "steward" });
  test("QA-PREVIEW-PROTOCOL-REQUEST Seed ADM-139's protocol Request to Review and send nothing", async ({
    qa,
  }) => seedRequest(qa, undefined, true));
  test("QA-PREVIEW-GARDENER-STEWARD-GRANT Stage the QA gardener's Steward role to Add 1 Steward and send nothing", async ({
    qa,
  }) => grantQaRole(qa, gardener(), "steward", "preview"));
});
test.describe("Protocol claim review", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-040 Accept the delivering garden's institutional claim", async ({ qa }) => {
    const { a, b, garden } = actors();
    const { id, row } = await request();
    if (!hashes("PWA-047", root, b).length || !(await read("getPendingClaim", id, garden)).active)
      blocked("Needs this job's pending PWA-047 garden claim.");
    expect(await read("getPendingClaim", id, garden)).toMatchObject({
      claimant: garden,
      requestedBy: b,
      gardenContext: garden,
      kind: 0,
    });
    if (!(await steward(root, a)))
      blocked("Tester A needs protocol steward authority to accept the claim.");
    const hub = await openHub(qa, hubPath(id));
    const claim = hub.getByTestId("commitment-claim-" + garden.toLowerCase());
    await expect(claim).toContainText(/garden/i);
    await authorizeExact(
      qa,
      hub,
      encodeFunctionData({ abi, functionName: "acceptClaim", args: [id, garden] })
    );
    await claim.getByRole("button", { name: "Approve", exact: true }).click();
    await landed(qa, 1);
    await hub.reload();
    await expect(claim).toHaveAttribute("data-state", "approved", { timeout: 90_000 });
    expect((await read("getPendingClaim", id, garden)).active).toBe(false);
    const accepted = await read("getCommitment", id);
    expect(accepted).toMatchObject({ poolId: row.poolId, state: 3 });
    provider(accepted);
  });
});
test.describe("Delivering garden evidence", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-048 Submit Tester B's evidence and link its Work to the accepted Request", async ({
    qa,
  }) => {
    const { a, b, garden } = actors();
    const { id, row, requirement } = await request();
    if (!hashes("ADM-040", root, a).length || row.state !== 3)
      blocked("Needs this job's accepted ADM-040 Request.");
    provider(row);
    if (!(await read("isContributor", id, b)))
      blocked("Tester B must be a contributor on the accepted Request.");
    const app = await openRequest(qa, id);
    const previous = hashes("PWA-048", garden, b);
    if (previous.length > 1)
      blocked("This job already submitted and linked Work. Use its receipts for review.");
    if (!previous.length) {
      await prepareLearningReflection(app, workMarker(id));
      await qa.authorizeWrite(app, garden, {
        requests: UPLOADS,
        contracts: [eas],
        acceptsCall: attestFor(schemas.workSchemaUID, garden, (data) => {
          const [action, , , metadata] = decodeAbiParameters(
            parseAbiParameters("uint256,string,string,string,string[]"),
            data
          );
          return action === requirement.actionUID && metadata.trim().length > 0;
        }),
      });
      await app.getByRole("button", { name: /^upload work$/i }).click();
      await passUploadTerms(app, qa);
      await landed(qa, 1);
    }
    const uid = await submittedWork();
    expect(await read("workCommitmentOf", uid)).toBe(0n);
    await app.goto(new URL("/home/" + root + "/commitments/" + id, profile.appOrigin).href);
    await skipTermsNotice(app);
    await app.getByRole("button", { name: "Link Work", exact: true }).click({ timeout: 90_000 });
    const sheet = app.getByRole("dialog", { name: "Link Work to This Promise" });
    await sheet.locator("#link-work-" + uid.toLowerCase()).check({ timeout: 90_000 });
    await qa.authorizeWrite(app, garden, {
      requests: [],
      contracts: [pooling],
      acceptsCall: (call) => {
        const { functionName, args } = decodeFunctionData({ abi, data: call });
        return functionName === "linkWork" && args?.[0] === id && args[1] === uid && args[2] === 0;
      },
    });
    await sheet.getByRole("button", { name: "Link This Work", exact: true }).click();
    const link = await landed(qa, previous.length ? 1 : 2);
    expect(await event(link, pooling, b, "WorkLinked")).toMatchObject({
      commitmentId: id,
      workUID: uid,
      contributor: b,
      requirementIndex: 0,
    });
    expect(await read("workCommitmentOf", uid)).toBe(id);
    const updated = await read("getCommitment", id);
    provider(updated);
    expect(updated.requirements[0].approvedCount).toBe(0);
  });
});
test.describe("Independent Work review and creator confirmation", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-041 Independently approve the linked Work without joining its roster", async ({
    qa,
  }) => {
    const { a, b, garden } = actors();
    const { id, row, requirement } = await request();
    const uid = await submittedWork();
    if ((await read("workCommitmentOf", uid)) !== id || row.state !== 3)
      blocked("Needs PWA-048's submitted Work linked to this accepted Request.");
    provider(row);
    if (!(await steward(garden, a)) || (await read("isContributor", id, a)))
      blocked(
        "Needs Tester A as an independent operator or owner of the delivery garden, outside the Request roster."
      );
    const before = await read("getContributor", id, b);
    expect(before.active).toBe(true);
    expect(requirement.approvedCount).toBe(0);
    const hub = await openHub(qa, "/review/work/" + uid + "?gardenId=" + garden);
    const detail = hub.getByRole("dialog").filter({ hasText: "Steward Review" });
    await expect(detail.getByText(workMarker(id), { exact: true })).toBeVisible({
      timeout: 90_000,
    });
    await detail.getByRole("radio", { name: /^medium confidence$/i }).click();
    const feedback = workMarker(id) + ", independently approved";
    await detail.locator("textarea").first().fill(feedback);
    await qa.authorizeWrite(hub, garden, {
      requests: [],
      contracts: [eas],
      acceptsCall: attestFor(schemas.workApprovalSchemaUID, garden, (data) => {
        const [action, work, approved, note] = decodeAbiParameters(
          parseAbiParameters("uint256,bytes32,bool,string,uint8,uint8,string"),
          data
        );
        return action === requirement.actionUID && work === uid && approved && note === feedback;
      }),
    });
    await detail.getByRole("button", { name: "Approve", exact: true }).click();
    const review = await event(await landed(qa, 1), eas, a, "Attested");
    expect(review).toMatchObject({
      recipient: garden,
      attester: a,
      schemaUID: schemas.workApprovalSchemaUID,
    });
    expect(await read("isApprovalCounted", review.uid)).toBe(true);
    expect(await read("isContributor", id, a)).toBe(false);
    expect((await read("getContributor", id, b)).approvedWorkCredits).toBe(
      before.approvedWorkCredits + 1
    );
    const updated = await read("getCommitment", id);
    expect(updated.requirements[0].approvedCount).toBe(1);
    expect(updated.state).toBe(4);
  });

  test("ADM-042 Confirm fulfillment as creator and preserve the original provider and Work", async ({
    qa,
  }) => {
    const { a, garden } = actors();
    const { id, row, requirement } = await request();
    if (!hashes("ADM-041", garden, a).length || row.state !== 4)
      blocked("Needs ADM-041's independent approval and a Request ready for creator confirmation.");
    const uid = await submittedWork();
    expect(await read("getLinkedWorkUIDs", id)).toEqual([uid]);
    expect(requirement.approvedCount).toBe(requirement.requiredCount);
    provider(row);
    const hub = await openHub(qa, hubPath(id));
    const facts = hub.getByRole("region", { name: "Facts" });
    await expect(facts).toContainText(/learning reflection/i, { timeout: 90_000 });
    await expect(facts).toContainText("1 approved, 1 reported, of 1");
    await hub.getByRole("button", { name: /^confirm kept/i }).click();
    const name = "Confirm This Promise Kept";
    const confirm = hub.getByRole("dialog", { name }).or(hub.getByRole("alertdialog", { name }));
    await expect(confirm).toContainText(jobTitle());
    await expect(confirm).toContainText(/kept by/i);
    await authorizeExact(
      qa,
      hub,
      encodeFunctionData({ abi, functionName: "confirmFulfillment", args: [id] })
    );
    await confirm.getByRole("button", { name: "Confirm Kept", exact: true }).click();
    const fulfilled = await event(await landed(qa, 1), pooling, a, "CommitmentFulfilled");
    expect(fulfilled).toMatchObject({ commitmentId: id, confirmer: a, confirmationPath: 0 });
    await hub.reload();
    await expect(hub.getByText(jobTitle(), { exact: true }).first()).toBeVisible({
      timeout: 90_000,
    });
    const final = await read("getCommitment", id);
    expect(final.state).toBe(5);
    provider(final);
    expect(await read("getLinkedWorkUIDs", id)).toEqual([uid]);
  });
});
