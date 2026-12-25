import {
  createPublicClient,
  decodeAbiParameters,
  decodeFunctionData,
  getAbiItem,
  getAddress,
  http,
  parseAbi,
  parseAbiParameters,
  toFunctionSelector,
  type AbiFunction,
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
import { appPage, detail, fixture, hubPage, metadata } from "./qa-promise-transition";
import { passUploadTerms, prepareLearningReflection, UPLOADS } from "./qa-learning-reflection";
import { blocked, expect, profile, skipTermsNotice, test } from "./qa-test";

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
          const [actual, , notes, uri] = decodeAbiParameters(workData, data);
          return actual === action && notes === marker && uri.trim().length > 0;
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

test.describe("Recovering the gardener's Work draft", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-078 An unanswered QA wallet prompt expires and Submit Again posts the same Work once", async ({
    qa,
  }) => {
    const { garden, b } = actors(),
      marker = "SYNTHETIC QA ONLY - PWA-078 " + process.env.GREEN_GOODS_QA_JOB;
    if (hashes("PWA-078", garden, b).length)
      blocked("Needs a new job without a completed PWA-078 Work.");
    const app = await appPage(qa),
      point = { latitude: 0, longitude: 0 };
    await app.context().setGeolocation(point);
    await app.context().grantPermissions(["geolocation"], { origin: new URL(app.url()).origin });
    const own = app.getByRole("button", { name: /log work on its own/i });
    await app.addLocatorHandler(own, () => own.click(), { times: 1 });
    await prepareLearningReflection(app, marker, {
      media: async () => {
        // A generated image and tone keep this check independent of the host's camera or microphone.
        const image = await app.evaluate(() => {
          const canvas = document.createElement("canvas");
          canvas.width = 32;
          canvas.height = 32;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#227744";
          ctx.fillRect(0, 0, 32, 32);
          return canvas.toDataURL("image/png").split(",")[1];
        });
        await app.locator("#work-media-upload").setInputFiles({
          name: "qa-marker.png",
          mimeType: "image/png",
          buffer: Buffer.from(image, "base64"),
        });
        await app.evaluate(() => {
          const devices = navigator.mediaDevices;
          Object.defineProperty(devices, "getUserMedia", {
            configurable: true,
            value: async (constraints: MediaStreamConstraints) => {
              if (!constraints.audio || constraints.video)
                throw Error("The QA recording grants synthetic audio only");
              const audio = new AudioContext(),
                tone = audio.createOscillator(),
                destination = audio.createMediaStreamDestination();
              tone.connect(destination);
              tone.start();
              await audio.resume();
              destination.stream
                .getAudioTracks()[0]
                .addEventListener("ended", () => void audio.close(), { once: true });
              return destination.stream;
            },
          });
        });
        await app.getByRole("button", { name: "Record a voice note", exact: true }).click();
        await expect(app.getByText(/recording.*0:0[1-9]/i)).toBeVisible({ timeout: 10000 });
        await app.getByRole("button", { name: "Stop Recording", exact: true }).click();
      },
      details: async () => {
        const location = app.getByRole("switch", { name: /location/i });
        await location.click();
        await expect(location).toBeChecked();
        await expect(location).toBeEnabled();
      },
    });
    await expect(app.locator("audio").first()).toBeAttached();
    const expired: { calldata?: Hex } = {};
    await qa.authorizeWrite(app, garden, {
      requests: UPLOADS,
      contracts: [eas],
      acceptsCall: (call) => {
        // A send can only retry the exact reviewed request that expired before reaching the signer.
        return expired.calldata !== undefined && call === expired.calldata;
      },
    });
    await app.evaluate(() => {
      const wallet = window as unknown as {
        __greenGoodsQaWalletSend: (method: string, params: unknown) => Promise<unknown>;
        __qaExpiredWork?: { to: string; data: string };
      };
      const send = wallet.__greenGoodsQaWalletSend;
      if (typeof send !== "function") throw Error("Missing QA wallet");
      wallet.__greenGoodsQaWalletSend = async (method, params) => {
        if (method.toLowerCase() !== "eth_sendtransaction") return send(method, params);
        const [tx] = params as [{ to: string; data: string }];
        wallet.__qaExpiredWork = tx;
        // Nobody answers this prompt. Only the controlled QA wallet supplies its short expiry.
        await new Promise((resolve) => setTimeout(resolve, 1500));
        wallet.__greenGoodsQaWalletSend = send;
        return {
          ok: false,
          code: -32000,
          message: "Wallet request expired before it was confirmed.",
        };
      };
    });
    await app.getByRole("button", { name: "Upload Work", exact: true }).click();
    await passUploadTerms(app, qa);
    // The catalog wants the expiry on the review step. Since the admitted send path counts an
    // expired wallet request as possibly sent (classifySendFailure), the App may instead close the
    // wizard and list the Work in Your Work as "Checking whether it was sent" until the chain
    // settles it. Name that outcome rather than wait out the timeout.
    const expiredNotice = app.getByText(/wallet request expired/i).first();
    const checking = app
      .getByRole("dialog", { name: "Your Work" })
      .getByRole("button", { name: /Checking whether it was sent/i })
      .first();
    await expect(expiredNotice.or(checking)).toBeVisible({ timeout: 120000 });
    expect(
      await checking.isVisible(),
      "The App closed the review step and listed the expired send as 'Checking whether it was sent' in Your Work, with no Submit Again on Review"
    ).toBe(false);
    await expect(expiredNotice).toBeVisible();
    const retry = app.getByRole("button", { name: "Submit Again", exact: true });
    await expect(retry).toBeEnabled();
    expect(qa.broadcasts).toHaveLength(0);
    await expect(app.getByText(marker, { exact: true })).toBeVisible();
    await expect(app.locator("audio").first()).toBeAttached();
    const tx = await app.evaluate(
      () => (window as unknown as { __qaExpiredWork: { to: string; data: Hex } }).__qaExpiredWork
    );
    expect(getAddress(tx.to)).toBe(eas);
    const encoded = forGarden(tx.data, schemas.workSchemaUID);
    expect(encoded).toBeDefined();
    const [action, title, feedback, cid, photos] = decodeAbiParameters(workData, encoded!);
    expect(title).toMatch(/learning reflection/i);
    expect(feedback).toBe(marker);
    expect(photos).toHaveLength(1);
    const doc = await metadata(app, cid);
    expect(doc).toMatchObject({
      actionUID: Number(action),
      feedback: marker,
      timeSpentMinutes: 1,
      location: { lat: 0, lng: 0 },
    });
    expect(Object.keys(doc.details).length).toBeGreaterThan(0);
    expect(doc.audioNoteCids).toHaveLength(1);
    // Matching calldata includes the immutable metadata CID for location, details and audio and the photo CID.
    expired.calldata = tx.data;
    await retry.click();
    const result = await work(await landed(qa, 1));
    expect(result.action).toBe(action);
    expect(hashes("PWA-078", garden, b)).toHaveLength(1);
    await expect(retry).toBeHidden({ timeout: 45000 });
  });
});

test.describe("Work selected from a garden promise", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-158 Submit Work from its promise and retry the dependent link without a second submission", async ({
    qa,
  }) => {
    const caseId = "PWA-158",
      { garden, b } = actors(),
      f = await fixture(
        caseId,
        "Needs a dedicated current-job, accepted zero-reward local promise requiring Learning Reflection."
      );
    if (
      f.row.state !== 3 ||
      !(await read("isContributor", f.id, b)) ||
      f.row.requirements.length !== 1
    )
      blocked(
        "Needs the QA gardener contributing to an accepted local promise with one Learning Reflection requirement."
      );
    if (hashes(caseId, garden, b).length)
      blocked("Needs a fresh job-owned promise without a prior Work submission for this case.");
    const app = await appPage(qa),
      marker = f.title + " selected action",
      action = f.row.requirements[0].actionUID;
    await prepareLearningReflection(app, marker, {
      beforeAction: async () => {
        const start = app.locator('[data-component="WorkStart"]');
        if (
          !(await start
            .waitFor({ timeout: 10000 })
            .then(() => true)
            .catch(() => false))
        )
          blocked("This App release predates selecting a promise before its action.");
        await expect(start.getByRole("button", { name: /log work on its own/i })).toBeVisible();
        await start.getByRole("button").filter({ hasText: f.title }).click();
        await expect(start).toHaveAttribute("data-screen", "promise");
        await expect(start).toContainText(f.title);
        await expect(start.getByRole("button", { name: /learning reflection/i })).toHaveCount(1);
      },
    });
    await expect(app.getByText(f.title, { exact: true }).first()).toBeVisible();
    // The App queues the Work and its link to the promise together, so the link's queueing cannot
    // fail apart from the Work's. Its send can: the gardener declines every link prompt until the
    // case lets the link through, and the App drops a declined link and offers Retry Link. Only
    // the link is declined, in the page, so nothing declined reaches the signer.
    const linkSelector = toFunctionSelector(
      getAbiItem({ abi, name: "linkWork" }) as AbiFunction
    ).toLowerCase();
    await app.evaluate(
      ({ module, selector }) => {
        const wallet = window as unknown as {
          __greenGoodsQaWalletSend: (method: string, params: unknown) => Promise<unknown>;
          __qaLinkDeclines: number;
          __qaResumeLink: () => void;
        };
        const send = wallet.__greenGoodsQaWalletSend;
        if (typeof send !== "function") throw Error("Missing QA wallet");
        wallet.__qaLinkDeclines = 0;
        wallet.__greenGoodsQaWalletSend = async (method, params) => {
          if (method.toLowerCase() === "eth_sendtransaction") {
            const [tx] = params as [{ to?: string; data?: string }];
            if (tx?.to?.toLowerCase() === module && tx.data?.toLowerCase().startsWith(selector)) {
              wallet.__qaLinkDeclines += 1;
              return { ok: false, code: 4001, message: "User rejected the transaction" };
            }
          }
          return send(method, params);
        };
        wallet.__qaResumeLink = () => {
          wallet.__greenGoodsQaWalletSend = send;
        };
      },
      { module: pooling.toLowerCase(), selector: linkSelector }
    );
    await qa.authorizeWrite(app, garden, {
      requests: UPLOADS,
      contracts: [eas],
      acceptsCall: (call) => {
        const encoded = forGarden(call, schemas.workSchemaUID);
        if (!encoded) return false;
        const [actual, , note, uri] = decodeAbiParameters(workData, encoded);
        return actual === action && note === marker && uri.length > 0;
      },
    });
    await app.getByRole("button", { name: "Upload Work", exact: true }).click();
    await passUploadTerms(app, qa);
    const submission = await work(await landed(qa, 1));
    expect(submission.action).toBe(action);
    await qa.authorizeWrite(app, garden, {
      requests: [],
      contracts: [pooling],
      acceptsCall: (call) => {
        const { functionName, args } = decodeFunctionData({ abi, data: call });
        return (
          functionName === "linkWork" &&
          args?.[0] === f.id &&
          args[1] === submission.uid &&
          args[2] === 0
        );
      },
    });
    const retry = app.getByRole("button", { name: "Retry Link", exact: true });
    await expect(retry).toBeVisible({ timeout: 90000 });
    expect(
      await app.evaluate(
        () => (window as unknown as { __qaLinkDeclines: number }).__qaLinkDeclines
      ),
      "the link's first send was declined at the wallet"
    ).toBeGreaterThanOrEqual(1);
    expect(qa.broadcasts, "only the Work was sent before Retry Link").toHaveLength(1);
    await app.evaluate(() =>
      (window as unknown as { __qaResumeLink: () => void }).__qaResumeLink()
    );
    await retry.click();
    await expect(app.getByText(/link to the promise is queued/i).first()).toBeVisible({
      timeout: 45000,
    });
    expect(await event(await landed(qa, 2), pooling, b, "WorkLinked")).toMatchObject({
      commitmentId: f.id,
      workUID: submission.uid,
      requirementIndex: 0,
    });
    const uids = await read("getLinkedWorkUIDs", f.id);
    expect(uids.filter((uid) => uid === submission.uid)).toHaveLength(1);
    await detail(app, f);
    await expect(
      app.locator(
        'button[aria-describedby="commitment-work-status-0-' + submission.uid.slice(2, 10) + '"]'
      )
    ).toBeVisible({ timeout: 90000 });
  });
});

async function pendingLinkFixture() {
  const { b, garden } = actors(),
    f = await fixture(
      "PWA-160",
      "Needs an independent, accepted job-owned domain-impact promise with a matching PWA-078 Work and a QA contributor."
    );
  const receipt = hashes("PWA-078", garden, b);
  if (!receipt.length) blocked("Needs the gardener's independent PWA-078 Work from this same job.");
  expect(receipt).toHaveLength(1);
  const { uid, action } = await work(receipt[0]),
    row = await read("getCommitment", f.id);
  if (row.commitmentType !== 0 || row.state !== 3 || !(await read("isContributor", f.id, b)))
    blocked("Needs an accepted domain-impact promise with the submitting gardener on its roster.");
  const indices = row.requirements.flatMap((r, i) =>
    r.actionUID === action && r.approvedCount < r.requiredCount ? [i] : []
  );
  if (!indices.length)
    blocked("Needs an outstanding requirement matching the job's PWA-078 Work action.");
  return { f, uid, action, index: indices[0] };
}

test.describe("Work link before its independent review", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-160 Double tap links matching Work once and leaves approved progress unchanged", async ({
    qa,
  }) => {
    const { f, uid, action, index } = await pendingLinkFixture(),
      { garden, b } = actors();
    if ((await read("workCommitmentOf", uid)) !== 0n)
      blocked("Needs the PWA-078 Work still unlinked.");
    const app = await appPage(qa);
    await detail(app, f);
    const progress = app.locator('[data-component="CommitmentProgress"]').getByRole("progressbar");
    const baseline = f.row.requirements[index].approvedCount;
    await app.getByRole("button", { name: "Link Work", exact: true }).click();
    const sheet = app.getByRole("dialog", { name: "Link Work to This Promise" });
    const choice = sheet.locator("#link-work-" + uid.toLowerCase());
    await expect(choice).toBeVisible({ timeout: 90000 });
    const all = await sheet
      .locator('input[name="link-work"]')
      .evaluateAll((nodes) => nodes.map((n) => n.id.replace("link-work-", "")));
    for (const id of all) {
      const row = await rpc.readContract({
        address: eas,
        abi: easRead,
        functionName: "getAttestation",
        args: [id as Hex],
      });
      expect(row).toMatchObject({
        schema: schemas.workSchemaUID,
        recipient: garden,
        attester: b,
        revocationTime: 0n,
      });
      expect(f.row.requirements.map((r) => r.actionUID)).toContain(
        decodeAbiParameters(workData, row.data)[0]
      );
    }
    await choice.check();
    const link = sheet.getByRole("button", { name: "Link This Work", exact: true });
    if (f.row.requirements.filter((r) => r.actionUID === action).length === 1) {
      await expect(link).toBeEnabled();
    } else {
      await sheet.locator('input[name="link-requirement"][value="' + index + '"]').check();
    }
    expect(f.row.requirements[index].actionUID).toBe(action);
    await qa.authorizeWrite(app, garden, {
      requests: [],
      contracts: [pooling],
      acceptsCall: (call) => {
        const { functionName, args } = decodeFunctionData({ abi, data: call });
        return (
          functionName === "linkWork" && args?.[0] === f.id && args[1] === uid && args[2] === index
        );
      },
    });
    await link.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    expect(await event(await landed(qa, 1), pooling, b, "WorkLinked")).toMatchObject({
      commitmentId: f.id,
      workUID: uid,
      contributor: b,
      requirementIndex: index,
    });
    await detail(app, f);
    const item = app.locator(
      'button[aria-describedby="commitment-work-status-' + index + "-" + uid.slice(2, 10) + '"]'
    );
    await expect(item).toContainText(/pending|in review/i, { timeout: 90000 });
    expect((await read("getLinkedWorkUIDs", f.id)).filter((w) => w === uid)).toHaveLength(1);
    expect((await read("getCommitment", f.id)).requirements[index].approvedCount).toBe(baseline);
    await expect(progress.nth(index)).toHaveAttribute("aria-valuenow", String(baseline));
    expect(hashes("PWA-160", garden, b)).toHaveLength(1);
  });
});
test.describe("Independent approval after the link", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-160 Independent approval changes the linked Work status and the requirement count", async ({
    qa,
  }) => {
    const { f, uid, action, index } = await pendingLinkFixture(),
      { garden, a, b } = actors();
    const links = hashes("PWA-160", garden, b);
    if (links.length !== 1)
      blocked("Needs this job's gardener PWA-160 link before the independent review.");
    expect(await event(links[0], pooling, b, "WorkLinked")).toMatchObject({
      commitmentId: f.id,
      workUID: uid,
      requirementIndex: index,
    });
    if (!(await steward(garden, a)) || (await read("isContributor", f.id, a)))
      blocked("Needs a QA steward who is independent of this promise's team.");
    const baseline = f.row.requirements[index].approvedCount,
      hub = await hubPage(qa, "/review/work/" + uid + "?gardenId=" + garden);
    const panel = hub.getByRole("dialog").filter({ hasText: "Steward Review" }),
      approve = panel.getByRole("button", { name: "Approve", exact: true });
    if (
      !(await approve
        .waitFor({ timeout: 45000 })
        .then(() => true)
        .catch(() => false))
    )
      blocked("Needs this exact linked Work still pending steward approval.");
    await panel.getByRole("radio", { name: /medium confidence/i }).click();
    const note = f.title + " independent review";
    await panel.locator("textarea").first().fill(note);
    await qa.authorizeWrite(hub, garden, {
      requests: [],
      contracts: [eas],
      acceptsCall: (call) => {
        const data = forGarden(call, schemas.workApprovalSchemaUID);
        if (!data) return false;
        const [a, w, yes, text] = decodeAbiParameters(
          parseAbiParameters("uint256,bytes32,bool,string,uint8,uint8,string"),
          data
        );
        return a === action && w === uid && yes && text === note;
      },
    });
    await approve.click();
    const decision = await event(await landed(qa, 1), eas, a, "Attested");
    expect(decision).toMatchObject({
      attester: a,
      recipient: garden,
      schemaUID: schemas.workApprovalSchemaUID,
    });
    expect(await read("isApprovalCounted", decision.uid)).toBe(true);
    expect((await read("getCommitment", f.id)).requirements[index].approvedCount).toBe(
      baseline + 1
    );
    const app = await appPage(qa);
    await detail(app, f);
    await expect(
      app.locator(
        'button[aria-describedby="commitment-work-status-' + index + "-" + uid.slice(2, 10) + '"]'
      )
    ).toContainText(/approved/i, { timeout: 90000 });
    await expect(
      app.locator('[data-component="CommitmentProgress"]').getByRole("progressbar").nth(index)
    ).toHaveAttribute("aria-valuenow", String(baseline + 1));
  });
});

test.describe("Read-only inspection of the Work start screen", () => {
  test.use({ identity: "gardener" });
  test("QA-PROMISE-WORK-START Inspect the promise and independent Work choices for PWA-158", async ({
    qa,
  }) => {
    const app = await appPage(qa),
      url = new URL("/home/garden", profile.appOrigin).href;
    await app.goto(url);
    await skipTermsNotice(app);
    const start = app.locator('[data-component="WorkStart"]');
    const legacyPrompt = app.getByText("What type of work are you submitting?", { exact: true });
    await expect(start.or(legacyPrompt).first()).toBeVisible({ timeout: 45000 });
    if ((await legacyPrompt.isVisible()) && !(await start.isVisible())) {
      // The old loading screen shares this prompt. Wait for a real card or an explicit empty state.
      const oldContent = app
        .getByTestId("action-card")
        .or(app.getByText(/no actions have been configured|no active actions at this time/i));
      await expect(oldContent.first()).toBeVisible({ timeout: 45000 });
      blocked(
        "This release shows the older action-first Work composer; it predates the promise-first path in PWA-158."
      );
    }
    await expect(start.getByText("Logging work in " + profile.gardenName)).toBeVisible({
      timeout: 45000,
    });
    if ((await start.getAttribute("data-screen")) === "actions") {
      await expect(
        start.getByRole("radio").or(start.getByRole("option")).or(start.getByRole("button")).first()
      ).toBeVisible();
      blocked(
        "The promise-first composer is available. Needs a gardener with an active promise and a required action to exercise both branches."
      );
    }
    await expect(start).toHaveAttribute("data-screen", "promises");
    const own = start.getByRole("button", { name: /Log Work on Its Own/i });
    await expect(own).toBeVisible();
    // A promise that only takes proof opens Add Proof at once; one with an action to choose opens
    // its own step, which is what this reads. Its card names the action it needs.
    const card = start
      .locator('[data-component="PromiseCard"]:not([data-component="StartAsks"] *)')
      .filter({ hasText: /Learning Reflection/i })
      .first();
    if (!(await card.isVisible()))
      blocked(
        "Needs an active garden-work promise for this QA gardener that asks for a Learning Reflection, distinct from an open ask."
      );
    await card.click();
    await expect(start).toHaveAttribute("data-screen", "promise");
    await expect(start.getByRole("heading", { name: /action/i }).first()).toBeVisible();
    await app.goto(url);
    await skipTermsNotice(app);
    await own.click();
    await expect(start).toHaveAttribute("data-screen", "actions");
  });
});
