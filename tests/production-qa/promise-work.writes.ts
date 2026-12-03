import {
  createPublicClient,
  decodeAbiParameters,
  decodeFunctionData,
  getAddress,
  http,
  parseAbi,
  parseAbiParameters,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import {
  abi,
  actors,
  attestationAbi,
  eas,
  event,
  hashes,
  landed,
  pooling,
  read,
  schemas,
  steward,
} from "./qa-request-journey";
import { appPage, detail, fixture, hubPage } from "./qa-promise-transition";
import { passUploadTerms, prepareLearningReflection, UPLOADS } from "./qa-learning-reflection";
import { blocked, expect, test } from "./qa-test";

const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const easRead = parseAbi([
  "function getAttestation(bytes32) view returns ((bytes32 uid,bytes32 schema,uint64 time,uint64 expirationTime,uint64 revocationTime,bytes32 refUID,address recipient,address attester,bool revocable,bytes data))",
]);
const workData = parseAbiParameters("uint256,string,string,string,string[]");
async function work(hash: Hex) {
  const { garden, b } = actors(),
    sent = await event(hash, eas, b, "Attested"),
    uid = sent.uid as Hex;
  expect(sent).toMatchObject({ attester: b, recipient: garden, schemaUID: schemas.workSchemaUID });
  const row = await rpc.readContract({
    address: eas,
    abi: easRead,
    functionName: "getAttestation",
    args: [uid],
  });
  expect(row).toMatchObject({
    uid,
    attester: b,
    recipient: garden,
    schema: schemas.workSchemaUID,
    revocationTime: 0n,
  });
  const [action] = decodeAbiParameters(workData, row.data);
  return { uid, action };
}
function forGarden(call: Hex, schema: string) {
  const {
    args: [att],
  } = decodeFunctionData({ abi: attestationAbi, data: call });
  if (
    att.schema !== schema ||
    getAddress(att.data.recipient) !== actors().garden ||
    att.data.value !== 0n ||
    att.data.expirationTime !== 0n
  )
    return;
  return att.data.data;
}
test.describe("Local promise evidence", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-050 Submit and link evidence from the member who took up the local promise", async ({
    qa,
  }) => {
    const { garden, b } = actors(),
      f = await fixture(
        "PWA-050",
        "Needs this job's separate local ADM-140 commitment and PWA-049 take-up.",
        "ADM-140"
      );
    const acceptance = hashes("PWA-049", garden, b);
    if (!acceptance.length || f.row.state !== 3)
      blocked("Needs the active local commitment the QA member took up in PWA-049.");
    expect(acceptance).toHaveLength(1);
    expect(await event(acceptance[0], pooling, b, "CommitmentAccepted")).toMatchObject({
      commitmentId: f.id,
      leadProvider: b,
    });
    expect(f.row.leadProvider).toBe(b);
    expect(await read("isContributor", f.id, b)).toBe(true);
    expect(f.row.requirements).toHaveLength(1);
    const action = f.row.requirements[0].actionUID;
    const app = await appPage(qa);
    await detail(app, f);
    const sent = hashes("PWA-050", garden, b);
    if (sent.length > 1) blocked("This job has already linked its PWA-050 Work.");
    const marker = f.title + " local delivery";
    if (!sent.length) {
      const own = app.getByRole("button", { name: /log work on its own/i });
      await app.addLocatorHandler(own, () => own.click(), { times: 1 });
      await prepareLearningReflection(app, marker);
      await qa.authorizeWrite(app, garden, {
        contracts: [eas],
        requests: UPLOADS,
        acceptsCall: (call) => {
          const data = forGarden(call, schemas.workSchemaUID);
          if (!data) return false;
          const [actual, , , uri] = decodeAbiParameters(workData, data);
          return actual === action && uri.trim().length > 0;
        },
      });
      await app.getByRole("button", { name: "Upload Work", exact: true }).click();
      await passUploadTerms(app, qa);
      await landed(qa, 1);
    }
    const { uid, action: actual } = await work(sent[0] ?? (qa.broadcasts[0] as Hex));
    expect(actual).toBe(action);
    expect(await read("workCommitmentOf", uid)).toBe(0n);
    await detail(app, f);
    await app.getByRole("button", { name: "Link Work", exact: true }).click();
    const sheet = app.getByRole("dialog", { name: "Link Work to This Promise" });
    await sheet.locator("#link-work-" + uid.toLowerCase()).check({ timeout: 90000 });
    await qa.authorizeWrite(app, garden, {
      contracts: [pooling],
      requests: [],
      acceptsCall: (call) => {
        const { functionName, args } = decodeFunctionData({ abi, data: call });
        return (
          functionName === "linkWork" && args?.[0] === f.id && args[1] === uid && args[2] === 0
        );
      },
    });
    await sheet.getByRole("button", { name: "Link This Work", exact: true }).click();
    const linked = await event(await landed(qa, sent.length ? 1 : 2), pooling, b, "WorkLinked");
    expect(linked).toMatchObject({
      commitmentId: f.id,
      workUID: uid,
      contributor: b,
      requirementIndex: 0,
    });
    expect(await read("workCommitmentOf", uid)).toBe(f.id);
    const item = app.locator(
      'button[aria-describedby="commitment-work-status-0-' + uid.slice(2, 10) + '"]'
    );
    await expect(item).toContainText(/pending|in review/i, { timeout: 90000 });
    await item.click();
    await expect(app.getByText(marker, { exact: true })).toBeVisible({ timeout: 45000 });
  });
});

test.describe("Independent review failure and retry", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-018 An interrupted Work approval stays pending and its successful retry closes review", async ({
    qa,
  }) => {
    const { garden, a, b } = actors();
    const handoff = hashes("PWA-050", garden, b);
    if (handoff.length !== 2)
      blocked("Needs this job's PWA-050 member Work and link before independent review.");
    const { uid, action } = await work(handoff[0]);
    expect(await event(handoff[1], pooling, b, "WorkLinked")).toMatchObject({
      workUID: uid,
      contributor: b,
    });
    if (!(await steward(garden, a)) || a === b)
      blocked("Needs a steward different from the Work author.");
    if (hashes("ADM-018", garden, a).length)
      blocked("This job already completed the Work decision.");
    const hub = await hubPage(qa, "/review/work/" + uid + "?gardenId=" + garden);
    const review = hub.getByRole("dialog").filter({ hasText: "Steward Review" }),
      approve = review.getByRole("button", { name: "Approve", exact: true });
    if (
      !(await approve
        .waitFor({ timeout: 45000 })
        .then(() => true)
        .catch(() => false))
    )
      blocked("Needs this job's Work still pending independent review.");
    const note = "Synthetic QA independent review " + uid.slice(-12);
    await review.getByRole("radio", { name: /medium confidence/i }).click();
    await review.locator("textarea").first().fill(note);
    await qa.authorizeWrite(hub, garden, {
      contracts: [eas],
      requests: [],
      acceptsCall: (call) => {
        const encoded = forGarden(call, schemas.workApprovalSchemaUID);
        if (!encoded) return false;
        const [actionUID, workUID, yes, text] = decodeAbiParameters(
          parseAbiParameters("uint256,bytes32,bool,string,uint8,uint8,string"),
          encoded
        );
        return actionUID === action && workUID === uid && yes && text === note;
      },
    });
    // The QA wallet declines exactly one outgoing decision before its signing binding is invoked.
    await hub.evaluate(() => {
      const wallet = window as unknown as {
        __greenGoodsQaWalletSend: (method: string, params: unknown) => Promise<unknown>;
      };
      const send = wallet.__greenGoodsQaWalletSend;
      if (typeof send !== "function") throw Error("No controlled QA wallet binding");
      wallet.__greenGoodsQaWalletSend = async (method, params) => {
        if (method.toLowerCase() !== "eth_sendtransaction") return send(method, params);
        wallet.__greenGoodsQaWalletSend = send;
        return { ok: false, code: 4001, message: "User rejected the transaction" };
      };
    });
    await approve.click();
    await expect(hub.getByText(/rejected|declined|cancelled|canceled/i).first()).toBeVisible();
    expect(qa.broadcasts).toHaveLength(0);
    await expect(approve).toBeEnabled();
    // A new detail read verifies that the server still offers a decision for this same Work.
    await hub.reload();
    await expect(approve).toBeVisible({ timeout: 45000 });
    await review.getByRole("radio", { name: /medium confidence/i }).click();
    await review.locator("textarea").first().fill(note);
    await approve.click();
    expect(await event(await landed(qa, 1), eas, a, "Attested")).toMatchObject({
      schemaUID: schemas.workApprovalSchemaUID,
      recipient: garden,
      attester: a,
    });
    await expect(approve).toBeHidden({ timeout: 90000 });
    await hub.reload();
    await expect(hub.getByText(/approved/i).first()).toBeVisible({ timeout: 90000 });
    await expect(approve).toBeHidden();
    await expect(review.getByRole("button", { name: "Reject", exact: true })).toBeHidden();
    expect(qa.broadcasts).toHaveLength(1);
  });
});
