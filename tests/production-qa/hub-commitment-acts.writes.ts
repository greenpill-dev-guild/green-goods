// Lane B: a steward's acts on one promise in the designated QA pool (Expire Now, Mark Ready with an
// override, Attach Assessment, Cancel Promise, Count Linked Work, Send for Confirmation), a group's
// Edit Reward, and canceling a hypercert listing. Each preview (QA-…) finds a promise the act is
// offered on, reads its confirmation and backs out, or stops Blocked naming the missing record. An
// act that sends with no upload is also held at the wallet prompt and declined in the page
// (qa-hub-acts.ts), so the preview reads the open prompt without sending. The catalog case (ADM-…)
// makes the one write Afo's approval names, with its exact call checked before signing.
import type { Locator, Page } from "@playwright/test";
import { createHash } from "node:crypto";
import {
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  parseAbi,
  type Address,
  BaseError,
  ContractFunctionRevertedError,
} from "viem";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { getJsonByHash } from "../../packages/shared/src/modules/data/ipfs/resolve";
import { appears } from "./qa-app-promise";
import { abi, pooling } from "./qa-request-journey";
import {
  CONFIRM_IN_WALLET,
  CONFIRMING,
  DECLINE_FIXTURE,
  designatedPool,
  holdSends,
  type IndexedPromise,
  jobPromise,
  NOTHING_CHANGED,
  openInspector,
  poolConsole,
  poolingCall,
  poolPromises,
  rpc,
  UPLOAD_REQUESTS,
} from "./qa-hub-acts";
import { blocked, expect, test, type QaCase } from "./qa-test";

type Mode = "preview" | "write";
const LIVE = ["OFFERED", "REQUESTED", "ACCEPTED", "READY_FOR_CONFIRMATION"];

const stateOf = async (id: bigint) =>
  (
    (await rpc.readContract({
      address: pooling,
      abi,
      functionName: "getCommitment",
      args: [id],
    })) as { state: number }
  ).state;

function marker(caseId: string) {
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  return caseId + " " + createHash("sha256").update(job).digest("hex").slice(0, 12);
}

/** The promise's title, as its inspector heads it. */
async function titleOf(dialog: Locator) {
  return (await dialog.getByRole("heading").first().innerText()).trim();
}

/**
 * Walks the candidates in order and returns the first whose inspector offers `act`, skipping the
 * decline fixture. Each candidate is opened by its own route.
 */
async function firstOffering(
  hub: Page,
  garden: Address,
  candidates: IndexedPromise[],
  act: (panel: Locator) => Locator,
  limit = 8,
  /** How long an act the Hub offers only after a slower read may take to appear. */
  wait = 0
) {
  for (const candidate of candidates.slice(0, limit)) {
    const { dialog, panel } = await openInspector(hub, garden, candidate.commitmentId);
    if (DECLINE_FIXTURE.test(await titleOf(dialog))) continue;
    const button = act(panel);
    if (wait) await appears(button.first(), wait);
    if ((await button.count()) && (await button.first().isEnabled()))
      return {
        candidate,
        dialog,
        panel,
        button: button.first(),
        id: BigInt(candidate.commitmentId),
      };
  }
  return undefined;
}

async function setup(qa: QaCase) {
  const { garden, signer, poolId, pool } = await designatedPool();
  const { hub } = await poolConsole(qa, garden);
  const promises = await poolPromises(hub, poolId);
  return { garden, signer, poolId, pool, hub, promises };
}

const now = () => Math.floor(Date.now() / 1000);

/** Records the promise a case acts on, so a write scope can name it exactly. */
function writeTarget(id: bigint | string, what = "promise") {
  test.info().annotations.push({ type: "write target", description: `${what} #${id}` });
}

async function expireNow(qa: QaCase, mode: Mode) {
  const { garden, hub, promises } = await setup(qa);
  // The oldest past-due live promise, so the case acts on the same one until it is expired.
  const due = promises
    .filter((p) => LIVE.includes(p.state) && p.dueDate && Number(p.dueDate) < now())
    .sort((a, b) => Number(a.commitmentId) - Number(b.commitmentId));
  if (!due.length) return blocked("Needs a past-due live promise in the designated QA pool.");
  const list = hub.getByTestId("pool-commitments");
  await list.getByRole("button", { name: /^Past due \(\d+\)$/ }).click();
  const target = due[0];
  const row = list.getByTestId("pool-commitment-" + target.commitmentId);
  await expect(row).toBeVisible({ timeout: 45_000 });
  await row
    .getByRole("button", { name: /^Expire Now(?:…|\.\.\.)$/ })
    .filter({ visible: true })
    .click();
  const dialog = hub.getByRole("alertdialog", { name: "Expire This Promise" });
  await expect(dialog).toContainText(
    "is past due. Expiring it supersedes any waiting claims and releases what the pool reserved for it. This is final: the record stays, and members see it as expired."
  );
  const confirm = dialog.getByRole("button", { name: "Expire Now", exact: true });
  await expect(confirm).toBeEnabled();
  const id = BigInt(target.commitmentId);
  writeTarget(id);
  if (mode === "preview") {
    await dialog.getByRole("button", { name: "Keep It Live", exact: true }).click();
    await expect(dialog).toBeHidden();
    // The same act is offered inside the inspector for an accepted promise.
    if (["ACCEPTED", "READY_FOR_CONFIRMATION"].includes(target.state)) {
      const { panel } = await openInspector(hub, garden, id);
      await expect(panel.locator('[data-slot="expire"]').getByRole("button")).toBeVisible();
    }
    return;
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: async (data) =>
      qa.broadcasts.length === 0 &&
      data === encodeFunctionData({ abi, functionName: "expireCommitment", args: [id] }) &&
      [1, 2, 3, 4].includes(await stateOf(id)),
  });
  await confirm.click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect(await stateOf(id)).toBe(7);
  const { panel } = await openInspector(hub, garden, id);
  await expect(panel).toHaveAttribute("data-state", "expired", { timeout: 90_000 });
}

/** Why the chain would refuse this steward's override on the promise, or null if it accepts it. */
async function overrideRefusal(id: bigint, reason: string, signer: Address) {
  try {
    await rpc.simulateContract({
      address: pooling,
      abi,
      functionName: "markReadyForConfirmation",
      args: [id, reason],
      account: signer,
    });
    return null;
  } catch (error) {
    const revert =
      error instanceof BaseError
        ? (error.walk(
            (e) => e instanceof ContractFunctionRevertedError
          ) as ContractFunctionRevertedError | null)
        : null;
    return revert?.data?.errorName ?? "reverted";
  }
}

async function markReady(qa: QaCase, mode: Mode) {
  const { garden, signer, hub, promises } = await setup(qa);
  const accepted = promises.filter((p) => p.state === "ACCEPTED");
  if (!accepted.length) return blocked("Needs an accepted promise in the designated QA pool.");
  const reason = "QA steward override " + marker("ADM-079");
  // The Hub can offer the override where the chain refuses it (for example IncompleteDecisionHistory
  // on a promise with linked work), so only promises the chain would accept are candidates.
  const refused: string[] = [];
  const acceptable: IndexedPromise[] = [];
  for (const promise of accepted) {
    const why = await overrideRefusal(BigInt(promise.commitmentId), reason, signer);
    if (why) refused.push(`#${promise.commitmentId} ${why}`);
    else acceptable.push(promise);
  }
  if (refused.length)
    test
      .info()
      .annotations.push({ type: "chain refuses the override", description: refused.join(", ") });
  const found = await firstOffering(hub, garden, acceptable, (panel) =>
    panel
      .getByRole("region", { name: "Recovery" })
      .getByRole("button", { name: /^Mark Ready(?:…|\.\.\.)$/ })
  );
  if (!found)
    return blocked(
      refused.length
        ? `Needs an accepted promise the chain lets a steward mark ready. The chain refuses the override on ${refused.join(", ")}, though the Hub can offer Mark Ready… there.`
        : "Needs an accepted promise a steward can mark ready: verified credit above zero and a reachable confirmer in an open pool and cycle. None of the designated pool's accepted promises qualifies."
    );
  writeTarget(found.id);
  await found.button.click();
  const dialog = hub.getByRole("dialog", { name: "Mark Ready with Override" });
  await expect(dialog).toContainText(
    "A steward override, separate from sending for confirmation. Moves the promise to Ready without the recipient’s send; the reason is stored and shows in the member timeline."
  );
  const confirm = dialog.getByRole("button", { name: "Mark Ready", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox", { name: /^Reason/ }).fill(reason);
  await expect(confirm).toBeEnabled();
  const data = encodeFunctionData({
    abi,
    functionName: "markReadyForConfirmation",
    args: [found.id, reason],
  });
  const sends = await holdSends(hub);
  if (mode === "write")
    await qa.authorizeWrite(hub, garden, {
      contracts: [pooling],
      requests: [],
      acceptsCall: async (sent) =>
        qa.broadcasts.length === 0 && sent === data && (await stateOf(found.id)) === 3,
    });
  await confirm.click();
  // The reason goes on chain as written: no pinned document, no upload before the prompt.
  expect((await sends.waitForAsk()).data).toBe(data);
  await expect(confirm).toHaveAttribute("aria-busy", "true");
  if (mode === "preview") {
    await sends.decline();
    await expect(confirm).not.toHaveAttribute("aria-busy", "true", { timeout: 30_000 });
    expect(await stateOf(found.id)).toBe(3);
    return;
  }
  await sends.release();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect(await stateOf(found.id)).toBe(4);
  const { panel } = await openInspector(hub, garden, found.id);
  await expect(panel).toHaveAttribute("data-state", "ready_for_confirmation", { timeout: 90_000 });
  await expect(panel.getByRole("region", { name: "Timeline" })).toContainText(reason, {
    timeout: 90_000,
  });
}

async function attachAssessment(qa: QaCase, mode: Mode) {
  const { garden, hub, promises } = await setup(qa);
  const accepted = promises.filter((p) => p.state === "ACCEPTED");
  const found = await firstOffering(hub, garden, accepted, (panel) =>
    panel
      .getByRole("region", { name: "Recovery" })
      .getByRole("button", { name: /^Attach Assessment(?:…|\.\.\.)$/ })
  );
  if (!found)
    return blocked(
      "Known gate: no composer can create a promise that requires an assessment, so Attach Assessment… is never offered. Only a direct contract call could make the fixture."
    );
  writeTarget(found.id);
  await found.button.click();
  const dialog = hub.getByRole("dialog", { name: "Attach an Assessment" });
  await expect(dialog).toContainText(
    "Only current assessments recorded for the provider garden appear here. Attaching one vouches that it applies."
  );
  const options = dialog.getByRole("radiogroup", { name: "Assessment" }).getByRole("radio");
  if (!(await options.count()))
    return blocked("Needs a current assessment for the provider garden.");
  const attach = dialog.getByRole("button", { name: "Attach", exact: true });
  await expect(attach).toBeDisabled();
  await options.first().click();
  await expect(attach).toBeEnabled();
  if (mode === "preview") {
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    return;
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: async (sent) => {
      const call = decodeFunctionData({ abi, data: sent });
      return (
        qa.broadcasts.length === 0 &&
        call.functionName === "attachAssessment" &&
        call.args?.[0] === found.id
      );
    },
  });
  await attach.click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  await qa.confirmBroadcasts();
}

async function cancelPromise(qa: QaCase, mode: Mode) {
  const { garden, hub, promises } = await setup(qa);
  // A promise already past due, so canceling it ends nothing a member still counts on.
  const candidates = promises
    .filter((p) => ["OFFERED", "REQUESTED", "ACCEPTED"].includes(p.state))
    .filter((p) => p.dueDate && Number(p.dueDate) < now())
    .sort((a, b) => Number(a.commitmentId) - Number(b.commitmentId));
  const found = await firstOffering(hub, garden, candidates, (panel) =>
    panel.getByRole("button", { name: /^Cancel Promise(?:…|\.\.\.)$/ })
  );
  if (!found) return blocked("Needs a past-due live promise a steward can cancel in the QA pool.");
  writeTarget(found.id);
  await found.button.click();
  const dialog = hub.getByRole("dialog", { name: "Cancel This Promise" });
  await expect(dialog).toContainText(
    found.candidate.state === "ACCEPTED"
      ? /Accepted becomes Canceled with a recorded reason\./
      : /Nobody has taken this up yet\. Canceling takes it out of the pool\./
  );
  const confirm = dialog.getByRole("button", { name: "Cancel Promise", exact: true });
  await expect(confirm).toBeDisabled();
  const reason = "QA canceled a past-due rehearsal promise " + marker("ADM-081");
  await dialog.getByRole("textbox", { name: /^Reason/ }).fill(reason);
  await expect(confirm).toBeEnabled();
  if (mode === "preview") {
    await dialog.getByRole("button", { name: "Keep It Live", exact: true }).click();
    await expect(dialog).toBeHidden();
    return;
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: UPLOAD_REQUESTS,
    acceptsCall: async (sent) => {
      const call = decodeFunctionData({ abi, data: sent });
      if (qa.broadcasts.length || call.functionName !== "cancelCommitment") return false;
      if (call.args?.[0] !== found.id || ![1, 2, 3].includes(await stateOf(found.id))) return false;
      const cid = String(call.args?.[1]).replace(/^ipfs:\/\//, "");
      if (!/^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid)) return false;
      const pinned = await getJsonByHash<{ version: number; reason: string }>(cid);
      return pinned.version === 1 && pinned.reason === reason;
    },
  });
  await confirm.click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect(await stateOf(found.id)).toBe(6);
  // The canceled promise's inspector is read again after a reload when the Hub fails to start
  // once; the failed start is recorded, since it is the Hub's, not the cancel's.
  const failedStart = hub.getByRole("heading", { name: "Green Goods Hub could not start" });
  await expect(async () => {
    const { panel } = await openInspector(hub, garden, found.id).catch(async (error) => {
      if (await failedStart.isVisible())
        test.info().annotations.push({ type: "Hub start failure", description: hub.url() });
      throw error;
    });
    await expect(panel).toHaveAttribute("data-state", "cancelled", { timeout: 30_000 });
    await expect(panel).toContainText(reason, { timeout: 30_000 });
  }).toPass({ intervals: [5_000, 15_000], timeout: 180_000 });
  return blocked(
    "Cancel verified in the Hub and on chain. Reading it under History in the App's drawer needs the promise's provider identity, a read-only follow-on run."
  );
}

async function countLinkedWork(qa: QaCase, mode: Mode) {
  const { garden, signer, hub, promises } = await setup(qa);
  const fixture =
    mode === "write" ? String(await jobPromise("QA-FIXTURE-COUNT-REQUEST", signer)) : undefined;
  // The write counts only this job's fixture (QA-FIXTURE-COUNT-REQUEST); the preview looks at any.
  const domain = promises.filter(
    (p) =>
      (!fixture || p.commitmentId === fixture) &&
      p.state === "ACCEPTED" &&
      p.commitmentType === "DOMAIN_IMPACT" &&
      p.workUIDs.length > 0
  );
  // The Hub offers Count Linked Work only once it has read each linked Work's current decision
  // from EAS and the resolver (useCommitmentWorkDecisions), which took 45 s on beta.
  const found = await firstOffering(
    hub,
    garden,
    domain,
    (panel) =>
      panel
        .getByRole("region", { name: "Recovery" })
        .getByRole("button", { name: "Count Linked Work", exact: true }),
    3,
    90_000
  );
  if (!found)
    return blocked(
      "Needs an accepted garden-work promise with approved linked work not yet counted. None in the designated QA pool has any."
    );
  const recovery = found.panel.getByRole("region", { name: "Recovery" });
  await expect(recovery).toContainText(/approved links? (?:is|are) waiting to count\./);
  writeTarget(found.id);
  await found.button.click();
  const dialog = hub.getByRole("alertdialog", { name: "Count Approved Linked Work" });
  await expect(dialog).toContainText(
    "Counting work can make the promise ready for confirmation and freeze its contributor roster."
  );
  const confirm = dialog.getByRole("button", { name: "Count Linked Work", exact: true });
  const sends = await holdSends(hub);
  if (mode === "write")
    await qa.authorizeWrite(hub, garden, {
      contracts: [pooling],
      requests: [],
      acceptsCall: async (sent) => {
        const call = decodeFunctionData({ abi, data: sent });
        return (
          qa.broadcasts.length === 0 &&
          call.functionName === "syncWorkDecisions" &&
          call.args?.[0] === found.id &&
          (await stateOf(found.id)) === 3
        );
      },
    });
  await confirm.click();
  expect(poolingCall(await sends.waitForAsk()).functionName).toBe("syncWorkDecisions");
  if (mode === "preview") {
    await sends.decline();
    expect(await stateOf(found.id)).toBe(3);
    return;
  }
  await sends.release();
  // Released, the send goes on to the QA signer, which claims, signs and broadcasts it after this
  // call returns; the Hub's line moves on only once the wallet has answered.
  await expect(recovery.getByRole("status")).toHaveText(
    /^(?:Waiting for indexed confirmation…|Approved linked work counted\.)$/,
    { timeout: 120_000 }
  );
  await expect
    .poll(() => qa.broadcasts.length, {
      message: "the QA signer broadcast the count",
      timeout: 60_000,
    })
    .toBe(1);
  await qa.confirmBroadcasts();
  await hub.reload();
  await expect(
    found.panel.getByRole("button", { name: "Count Linked Work", exact: true })
  ).toHaveCount(0, {
    timeout: 90_000,
  });
}

async function sendForConfirmation(qa: QaCase, mode: Mode) {
  const { garden, signer, hub, promises } = await setup(qa);
  const fixture =
    mode === "write" ? String(await jobPromise("QA-FIXTURE-PROOF-OFFER", signer)) : undefined;
  // Proof-only promises with proof attached; the steward as provider first, as the catalog asks.
  // The write sends only this job's fixture (QA-FIXTURE-PROOF-OFFER); the preview looks at any.
  const ready = promises
    .filter(
      (p) =>
        (!fixture || p.commitmentId === fixture) &&
        p.state === "ACCEPTED" &&
        p.commitmentType !== "DOMAIN_IMPACT" &&
        p.requirementCount === 0 &&
        p.evidenceCount > 0
    )
    .sort(
      (a, b) =>
        (b.leadProvider?.toLowerCase() === signer.toLowerCase() ? 1 : 0) -
        (a.leadProvider?.toLowerCase() === signer.toLowerCase() ? 1 : 0)
    );
  const found = await firstOffering(hub, garden, ready, (panel) =>
    panel
      .getByTestId("commitment-acts")
      .getByRole("button", { name: "Send for Confirmation", exact: true })
  );
  if (!found)
    return blocked(
      "Needs an accepted proof-only promise with proof attached, its steward or provider signed in, in an open pool and cycle (as for ADM-075). None in the designated QA pool qualifies."
    );
  if (found.candidate.leadProvider?.toLowerCase() !== signer.toLowerCase())
    test.info().annotations.push({
      type: "fixture",
      description: "The QA steward sends as the pool's steward, not as the promise's provider.",
    });
  // The act's line sits under the row of acts, after it, not inside it (CommitmentActions.tsx);
  // the send's line is the last one there.
  const line = found.panel
    .getByTestId("commitment-acts")
    .locator("xpath=following-sibling::*[@data-component='ActPhaseLine']")
    .last();
  const sends = await holdSends(hub);
  if (mode === "write")
    await qa.authorizeWrite(hub, garden, {
      contracts: [pooling],
      requests: [],
      acceptsCall: async (sent) =>
        qa.broadcasts.length === 0 &&
        sent ===
          encodeFunctionData({ abi, functionName: "submitForConfirmation", args: [found.id] }) &&
        (await stateOf(found.id)) === 3,
    });
  writeTarget(found.id);
  await found.button.click();
  expect(poolingCall(await sends.waitForAsk()).functionName).toBe("submitForConfirmation");
  await expect(line).toHaveText(CONFIRM_IN_WALLET);
  // Once asked, the Hub takes Send for Confirmation off the acts (or disables it): it can't go twice.
  const sendOffered = found.panel
    .getByTestId("commitment-acts")
    .getByRole("button", { name: "Send for Confirmation", exact: true })
    .and(hub.locator(":enabled"));
  await expect(sendOffered).toHaveCount(0);
  if (mode === "preview") {
    await sends.decline();
    await expect(line).toHaveText(NOTHING_CHANGED, { timeout: 30_000 });
    expect(await stateOf(found.id)).toBe(3);
    return;
  }
  await sends.release();
  await expect(line).toHaveText(
    new RegExp(
      `${CONFIRMING.source}|^Sent for confirmation\\. Its confirmers see it once the index shows it\\.$`
    ),
    { timeout: 60_000 }
  );
  await expect(sendOffered).toHaveCount(0);
  await expect(line).toHaveText(
    "Sent for confirmation. Its confirmers see it once the index shows it.",
    {
      timeout: 120_000,
    }
  );
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect(await stateOf(found.id)).toBe(4);
  await expect(found.panel).toHaveAttribute("data-state", "ready_for_confirmation", {
    timeout: 120_000,
  });
}

async function editGroupReward(qa: QaCase, mode: Mode) {
  const { garden, hub } = await setup(qa);
  const groups = hub.getByTestId("pool-commitments").locator('li[data-testid^="pool-group-"]');
  const pairs = groups
    .filter({ hasText: /A group of 2 separate promises/ })
    .filter({ hasText: /2 available/ });
  if (!(await pairs.count()))
    return blocked("Needs a group of exactly two available promises, none of them kept.");
  let dialog: Locator | undefined;
  for (let i = 0; i < (await pairs.count()); i++) {
    await pairs.nth(i).getByRole("button").first().click();
    const opened = hub
      .getByRole("dialog")
      .filter({ hasText: /^Group/ })
      .last();
    const edit = hub.getByRole("button", { name: "Edit Reward", exact: true });
    if ((await edit.count()) && (await edit.isEnabled())) {
      writeTarget(
        (await pairs.nth(i).getAttribute("data-testid"))!.replace("pool-group-", ""),
        "group"
      );
      await edit.click();
      dialog = hub.getByRole("dialog", { name: "Edit Reward" });
      break;
    }
    await opened.press("Escape").catch(() => undefined);
  }
  if (!dialog)
    return blocked(
      "Needs a two-promise group whose reward is a G$ amount above zero: Edit Reward is offered only then. The designated pool's two-promise groups carry no G$ reward."
    );
  const box = dialog.getByTestId("edit-reward");
  await expect(box.or(dialog).first()).toContainText(/Changes the reward for 2 available promises/);
  const amount = dialog.getByRole("textbox", { name: "Amount for each (USD)" });
  const current = Number(await amount.inputValue());
  await amount.fill(String(current + 1));
  await expect(dialog.getByTestId("reward-prompt-count")).toHaveText(
    "Your wallet will ask you twice, one after the other."
  );
  const change = dialog.getByRole("button", { name: "Change 2 Rewards", exact: true });
  await expect(change).toBeEnabled();
  const sends = await holdSends(hub);
  if (mode === "preview") {
    // Declining every prompt changes nothing.
    await change.click();
    expect(poolingCall(await sends.waitForAsk(1)).functionName).toBe("setDeclaredConsideration");
    await sends.decline();
    await sends
      .waitForAsk(2)
      .then(() => sends.decline())
      .catch(() => undefined);
    await expect(dialog.getByText("Nothing was changed", { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(dialog.getByRole("button", { name: "Try Again", exact: true })).toBeEnabled();
    return;
  }
  // The plain wallet: confirm the first prompt, decline the second, then Try Again (1).
  const ids: bigint[] = [];
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: async (sent) => {
      const call = decodeFunctionData({ abi, data: sent });
      if (call.functionName !== "setDeclaredConsideration" || qa.broadcasts.length > 1)
        return false;
      const id = call.args?.[0] as bigint;
      // The first send is one promise; the retry is the other one, never the first again.
      return qa.broadcasts.length === 0 ? ids.length === 1 && id === ids[0] : id === ids[1];
    },
  });
  await change.click();
  const first = poolingCall(await sends.waitForAsk(1));
  ids.push(first.args?.[0] as bigint);
  await expect(dialog.getByText(/^Confirm in your wallet \(1 of 2\)$/)).toBeVisible();
  await sends.release();
  const second = poolingCall(await sends.waitForAsk(2));
  ids.push(second.args?.[0] as bigint);
  expect(ids[1]).not.toBe(ids[0]);
  await sends.decline();
  await expect(dialog.getByText("1 changed · 1 didn't change", { exact: true })).toBeVisible({
    timeout: 120_000,
  });
  await dialog.getByRole("button", { name: "Try Again (1)", exact: true }).click();
  expect(poolingCall(await sends.waitForAsk(3)).args?.[0]).toBe(ids[1]);
  await sends.release();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(2);
  await qa.confirmBroadcasts();
  return blocked(
    "Plain-wallet half verified. The passkey half needs a legacy passkey on Arbitrum with a guarded batch signer."
  );
}

const hypercerts = getAddress(deployment.hypercertsModule);
const hypercertsAbi = parseAbi(["function delistFromYield(address garden, uint256 orderId)"]);

async function cancelListing(qa: QaCase, mode: Mode) {
  const { garden } = await designatedPool();
  const hub = (await poolConsole(qa, garden)).hub;
  await hub.goto(new URL(`/garden/impact?gardenId=${garden}&section=hypercerts`, hub.url()).href);
  const cancel = hub.getByRole("button", { name: "Cancel", exact: true });
  const none = hub.getByText(/no hypercerts|nothing minted|not minted/i);
  await expect(cancel.or(none).or(hub.getByTestId("main-sheet")).first()).toBeVisible({
    timeout: 45_000,
  });
  if (!(await cancel.count()))
    return blocked(
      "Needs a hypercert of the designated garden listed for yield by its steward. The garden has no active listing (no hypercert has been minted there)."
    );
  if (mode === "preview") return;
  await qa.authorizeWrite(hub, garden, {
    contracts: [hypercerts],
    requests: [],
    acceptsCall: async (sent) => {
      const call = decodeFunctionData({ abi: hypercertsAbi, data: sent });
      return qa.broadcasts.length === 0 && getAddress(call.args[0]) === garden;
    },
  });
  await cancel.first().click();
  await expect(cancel).toHaveCount(0, { timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  await expect(hub.getByText("Not listed on the marketplace").first()).toBeVisible({
    timeout: 90_000,
  });
}

test.use({ identity: "steward" });

test.describe("Promise act previews", () => {
  test("QA-EXPIRE-NOW Read the expiry confirmation on the oldest past-due promise", async ({
    qa,
  }) => expireNow(qa, "preview"));
  test("QA-MARK-READY Hold the override prompt with its reason, then decline it", async ({ qa }) =>
    markReady(qa, "preview"));
  test("QA-ATTACH-ASSESSMENT Look for Attach Assessment… on accepted promises", async ({ qa }) =>
    attachAssessment(qa, "preview"));
  test("QA-CANCEL-PROMISE Read the cancel confirmation and its required reason", async ({ qa }) =>
    cancelPromise(qa, "preview"));
  test("QA-COUNT-LINKED-WORK Hold the count prompt, then decline it", async ({ qa }) =>
    countLinkedWork(qa, "preview"));
  test("QA-SEND-CONFIRMATION Hold the send prompt, read its line, then decline it", async ({
    qa,
  }) => sendForConfirmation(qa, "preview"));
  test("QA-GROUP-REWARD Read the reward change and decline both prompts", async ({ qa }) =>
    editGroupReward(qa, "preview"));
  test("QA-CANCEL-LISTING Find an active hypercert listing to cancel", async ({ qa }) =>
    cancelListing(qa, "preview"));
});

test.describe("Promise act writes", () => {
  test.use({ writes: true });
  test("ADM-064 Expire a commitment now", async ({ qa }) => expireNow(qa, "write"));
  test("ADM-079 Mark a commitment ready with an override reason", async ({ qa }) =>
    markReady(qa, "write"));
  test("ADM-080 Attach an assessment to a commitment", async ({ qa }) =>
    attachAssessment(qa, "write"));
  test("ADM-081 Cancel a commitment with a reason from the inspector", async ({ qa }) =>
    cancelPromise(qa, "write"));
  test("ADM-082 Count a commitment's approved linked work", async ({ qa }) =>
    countLinkedWork(qa, "write"));
  test("ADM-165 Send for Confirmation says where it stands and stays closed once sent", async ({
    qa,
  }) => sendForConfirmation(qa, "write"));
  test("ADM-199 Edit a group's reward: one prompt per promise on a plain wallet, one request on a legacy passkey", async ({
    qa,
  }) => editGroupReward(qa, "write"));
  test("ADM-095 Cancel a hypercert listing", async ({ qa }) => cancelListing(qa, "write"));
});
