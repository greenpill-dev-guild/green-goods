import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  decodeAbiParameters,
  decodeFunctionData,
  getAddress,
  parseAbi,
  parseAbiParameters,
  parseEventLogs,
  zeroHash,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { passUploadTerms } from "./qa-learning-reflection";
import { canonicalReceipt } from "./qa-receipt";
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

const eas = getAddress(deployment.eas.address);
const schema = deployment.schemas;
const easAbi = parseAbi([
  "function attest((bytes32 schema,(address recipient,uint64 expirationTime,bool revocable,bytes32 refUID,bytes data,uint256 value) data) request) payable returns (bytes32)",
  "event Attested(address indexed recipient,address indexed attester,bytes32 uid,bytes32 indexed schemaUID)",
]);
const payload = parseAbiParameters(
  "string title,string description,string configCID,uint8 domain,uint256 start,uint256 end,string location"
);
const baseline = parseAbiParameters(
  "string title,string description,string configCID,uint8 domain,uint256 start,uint256 end,string location,uint8 kind,uint256 cycle,bytes32 baselineUID"
);
const location = "QA assessment fixture";
const dateStamp = (date: string) => BigInt(Date.parse(date + "T00:00:00Z") / 1000);

async function assessment(qa: QaCase, caseId: "ADM-037" | "ADM-046", preview: boolean) {
  const starting = caseId === "ADM-037";
  const description = starting
    ? "Synthetic QA starting context: two garden beds, one water point, and no tool storage."
    : "Synthetic QA observation for testing the assessment form.";
  if (profile.chainId !== arbitrum.id || !profile.gardenAddress || !identityAddress("steward"))
    blocked("Needs the designated Arbitrum QA garden and its steward.");
  const garden = getAddress(profile.gardenAddress);
  const steward = getAddress(identityAddress("steward")!);
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const url = new URL("/review/assess/create", profile.hubOrigin);
  url.searchParams.set("gardenId", garden);
  if (starting) {
    const poolUrl = new URL("/garden/pool", profile.hubOrigin);
    poolUrl.searchParams.set("gardenId", garden);
    await hub.goto(poolUrl.href);
    const cycles = hub.locator('[data-component="PoolCyclesCard"]');
    const missing = hub.getByText("This garden has no commitment pool", { exact: true });
    const reader = hub.locator('[data-component="GardenPoolReaderView"]');
    await expect(cycles.or(missing).or(reader).first()).toBeVisible({ timeout: 45_000 });
    if (!(await cycles.isVisible()))
      blocked("Needs a registered QA pool managed by the assessment steward.");
    await expect(cycles).not.toContainText(/\bassessment\b/i);
  }
  if (preview && !starting) {
    const guide = await qa.browser.context.newPage();
    await guide.goto("https://docs.greengoods.app/community/evaluator-guide/making-an-assessment");
    const article = guide.locator("article");
    for (const instruction of [
      "Create Assessment",
      "Challenge & Goals",
      "Actions & Reporting Period",
      "Submit Assessment",
    ])
      await expect(article).toContainText(instruction);
  }
  // ADM-046 names a direct route. The baseline and guide start from the selected garden.
  if (preview || starting) {
    const workspace = new URL("/hub", profile.hubOrigin);
    workspace.searchParams.set("gardenId", garden);
    await hub.goto(workspace.href);
    await hub.getByRole("button", { name: "Create Assessment", exact: true }).first().click();
  } else {
    await hub.goto(url.href);
  }
  const form = hub.getByRole("dialog", { name: "Create Assessment", exact: true });
  const oldRoute = hub.getByText("Page not found", { exact: true });
  await expect(form.or(oldRoute).first()).toBeVisible({ timeout: 45000 });
  if (await oldRoute.isVisible())
    blocked("This Hub release needs the /review/assess/create route.");
  const domainGroup = form.getByRole("radiogroup", { name: "Domain", exact: true });
  const denied = form.getByText("You don't have permission to access this area.", { exact: true });
  await expect(denied.or(domainGroup).first()).toBeVisible({ timeout: 30000 });
  if (await denied.isVisible())
    blocked("The QA steward needs assessment creation rights in the selected garden.");
  const domain = domainGroup.getByRole("radio").filter({ visible: true }).first();
  if (!(await domain.count())) blocked("Needs an assessable domain on the selected QA garden.");
  await domain.click();
  const domainValue = await domain.getAttribute("data-choice-value");
  expect(domainValue).toMatch(/^[0-3]$/);
  const job = process.env.GREEN_GOODS_QA_JOB ?? "read-only";
  const name =
    "SYNTHETIC QA ONLY - " +
    caseId +
    " " +
    createHash("sha256").update(job).digest("hex").slice(0, 16);
  await form.getByRole("textbox", { name: /^Title\b/i }).fill(name);
  await form.getByRole("textbox", { name: /^Location\b/i }).fill(location);
  await form.getByRole("textbox", { name: /^Description\b/i }).fill(description);
  const next = form.getByRole("button", { name: "Next", exact: true });
  await next.click();
  await form
    .getByRole("textbox", { name: /^The challenge\b/i })
    .fill("Verify the QA assessment can be reviewed and attributed.");
  await form.getByRole("textbox", { name: /^Outcome\b/i }).fill("A recorded QA assessment.");
  const metric = form.getByRole("combobox", { name: /^Metric\b/i });
  const option = metric.locator('option:not([disabled]):not([value=""])').first();
  await expect(option).toBeAttached();
  await metric.selectOption({ value: (await option.getAttribute("value"))! });
  await form.getByRole("spinbutton", { name: /^Target\b/i }).fill("1");
  await next.click();
  const today = await hub.evaluate(() => {
    const d = new Date();
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-");
  });
  for (const field of ["reportingPeriodStart", "reportingPeriodEnd"]) {
    await form.locator("#" + field).click();
    const calendar = hub.locator('[data-component="DatePickerPopover"]');
    await calendar.locator('[data-day="' + today + '"] button').click();
    await expect(calendar).toBeHidden();
  }
  await next.click();
  const review = form.getByTestId("assessment-review");
  for (const field of [name, description, location, "A recorded QA assessment."])
    await expect(review).toContainText(field);
  await expect(review).toContainText("Records this assessment on-chain");
  const submit = form.getByRole("button", { name: "Submit Assessment", exact: true });
  await expect(submit).toBeEnabled();
  if (preview) {
    expect(qa.writes).toHaveLength(0);
    return;
  }

  const ledger = process.env.GREEN_GOODS_QA_LEDGER;
  if (!ledger || !process.env.GREEN_GOODS_QA_JOB)
    blocked("Needs a guarded job with its claim ledger.");
  const dir = join(ledger, caseId, [arbitrum.id, garden, steward].join("-").toLowerCase());
  if (existsSync(dir)) {
    for (const filename of readdirSync(dir).filter((f) => /^claim-\d+\.json$/.test(f))) {
      const claim = JSON.parse(readFileSync(join(dir, filename), "utf8"));
      if (claim.jobId !== job) continue;
      if (
        typeof claim.reconciled?.hash === "string" &&
        /^0x[0-9a-f]{64}$/i.test(claim.reconciled.hash)
      )
        blocked("This job already broadcast its assessment.");
      if (claim.reconciled?.nothingSent !== true)
        blocked("Reconcile this job's prior assessment before resubmitting.");
    }
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [eas],
    requests: [
      /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
      /^https:\/\/uploads\.pinata\.cloud\//,
    ],
    acceptsCall: (data) => {
      const {
        args: [request],
      } = decodeFunctionData({ abi: easAbi, data });
      const v3 = request.schema === schema.assessmentV3SchemaUID;
      if (!v3 && request.schema !== schema.assessmentSchemaUID) return false;
      const record = request.data;
      if (
        getAddress(record.recipient) !== garden ||
        record.refUID !== zeroHash ||
        record.expirationTime !== 0n ||
        record.value !== 0n ||
        record.revocable
      )
        return false;
      const [title, desc, cid, classification, start, end, where] = decodeAbiParameters(
        payload,
        record.data
      );
      if (v3) {
        const fields = decodeAbiParameters(baseline, record.data);
        if (fields[7] !== 0 || fields[8] !== 0n || fields[9] !== zeroHash) return false;
      }
      return (
        title === name &&
        desc === description &&
        where === location &&
        /^(b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid) &&
        classification === Number(domainValue) &&
        start === dateStamp(today) &&
        end === start
      );
    },
  });
  await submit.click();
  // The first upload of a session asks for the Terms of Use, before the wallet is asked.
  await passUploadTerms(hub, qa);
  const sending = review.getByText(
    /^(Submitting the assessment|Transaction submitted|Assessment submitted)$/
  );
  await expect(sending.first()).toBeVisible({ timeout: 30000 });
  await expect(review.getByText("Assessment submitted", { exact: true })).toBeVisible({
    timeout: 120000,
  });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  const receipt = await canonicalReceipt(arbitrum, qa.broadcasts[0] as Hex);
  const events = parseEventLogs({
    abi: easAbi,
    eventName: "Attested",
    logs: receipt.logs.filter((l) => getAddress(l.address) === eas),
  });
  expect(events).toHaveLength(1);
  const event = events[0].args;
  expect(getAddress(event.attester)).toBe(steward);
  expect(getAddress(event.recipient)).toBe(garden);
  expect([schema.assessmentSchemaUID, schema.assessmentV3SchemaUID]).toContain(event.schemaUID);
  url.pathname = "/garden/impact";
  url.searchParams.set("section", "assessments");
  await hub.goto(url.href);
  const row = hub.getByRole("listitem").filter({ hasText: name });
  await expect(async () => {
    await hub.reload();
    const href = await row
      .getByRole("link", { name: /View Assessment on EAS Explorer/i })
      .getAttribute("href", { timeout: 4000 });
    expect(href?.toLowerCase().endsWith(event.uid.toLowerCase())).toBe(true);
  }).toPass({ intervals: [3000, 5000], timeout: 90000 });
  if (starting)
    test.info().annotations.push({
      type: "startingAssessment",
      description: JSON.stringify({ uid: event.uid, title: name }),
    });
}
test.use({ identity: "steward" });
test("QA-ASSESSMENT-FORM DOCS-020 follow the published Hub entry to an unsigned assessment review", async ({
  qa,
}) => assessment(qa, "ADM-046", true));
test("QA-STARTING-ASSESSMENT Review baseline context without changing cycle setup", async ({
  qa,
}) => assessment(qa, "ADM-037", true));
test.describe("Guarded garden assessment", () => {
  test.use({ writes: true });
  test("ADM-046 Submit one assessment and find its attestation in the garden", async ({ qa }) =>
    assessment(qa, "ADM-046", false));
  test("ADM-037 Record the garden baseline and hand its receipt to the member read", async ({
    qa,
  }) => assessment(qa, "ADM-037", false));
});
