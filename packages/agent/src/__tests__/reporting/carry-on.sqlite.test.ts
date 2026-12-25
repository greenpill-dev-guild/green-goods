import type { ResourceView } from "@green-goods/shared/modules/agent-reporting";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { challengeById } from "../../services/reporting/browser-access";
import { requestById } from "../../services/reporting/continuations";
import { KERNEL, KERNEL_PROOF } from "./support/activation";
import { TestBrowser } from "./support/browser";
import {
  adaAccount,
  latestLink,
  reportOutcome,
  reportUntilSummary,
  reserve,
} from "./support/flows";
import { TAS } from "./support/fixtures";
import { ADA, Harness, summaryToken } from "./support/harness";

let harness: Harness;
beforeEach(() => {
  harness = new Harness();
  harness.chain.grantRole(TAS.address, adaAccount.address, { gardener: true });
});
afterEach(() => harness.close());

const poll = (browser: TestBrowser) =>
  browser.request("GET", `/messaging/challenges/${browser.challengeId}`);

/** Takes on the challenge a carry-on opened, as opening its link would. */
async function carryOn(browser: TestBrowser) {
  const next = await browser.request(
    "POST",
    `/messaging/challenges/${browser.challengeId}/continue`
  );
  if (next.status === 201) {
    browser.challengeId = next.body.challengeId as string;
    browser.csrf = next.body.csrfToken as string;
  }
  return next;
}

/** Confirms a report with no account, then proves and pairs Ada's wallet on the link sent for it. */
async function linkedForReport(
  prove: (browser: TestBrowser) => Promise<{ body: Record<string, unknown> }>
) {
  const summary = await reportUntilSummary(harness);
  await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
  const browser = new TestBrowser(harness.app);
  await browser.open(latestLink(harness));
  const linkRequestId = challengeById(harness.core, browser.challengeId ?? "")?.requestId ?? "";
  const draftId = requestById(harness.core, linkRequestId)?.resourceId;
  const proof = await prove(browser);
  const consent = await harness.say(ADA, `PAIR ${proof.body.pairingCode}`);
  // The page reads its challenge as it waits for the code, and that read earns its recognition.
  await poll(browser);
  const token = /PUBLISH (\d{4})/.exec(consent.join("\n"))?.[1];
  return { browser, draftId, token };
}

describe("the account page carries on to the report it was linked for", () => {
  it("waits for Publish in the chat, then opens that report's signing without another proof", async () => {
    const { browser, draftId, token } = await linkedForReport((page) => page.prove(adaAccount));
    expect((await poll(browser)).body).toMatchObject({ state: "paired", carriesOn: "waiting" });
    // Nothing to sign yet: the summary naming the account is confirmed in the chat first.
    expect((await carryOn(browser)).status).toBe(404);

    await harness.say(ADA, `PUBLISH ${token}`);
    expect((await poll(browser)).body.carriesOn).toBe("ready");
    const next = await carryOn(browser);
    expect(next.status).toBe(201);
    expect(next.body).toMatchObject({
      purpose: "publish_work",
      state: "paired",
      account: adaAccount.address.toLowerCase(),
    });
    const access = await browser.access();
    expect(access.status).toBe(200);
    expect(access.body.scope).toMatchObject({ purpose: "publish_work", resourceId: draftId });
  });

  it("never carries a page opened from CONNECT past linking", async () => {
    await harness.say(ADA, "START");
    await harness.press(ADA, "I agree");
    await harness.say(ADA, "CONNECT");
    const browser = new TestBrowser(harness.app);
    await browser.open(latestLink(harness));
    const proof = await browser.prove(adaAccount);
    await harness.say(ADA, `PAIR ${proof.body.pairingCode}`);
    const paired = await poll(browser);
    expect(paired.body.state).toBe("paired");
    expect(paired.body).not.toHaveProperty("carriesOn");
    expect((await carryOn(browser)).status).toBe(404);
  });

  it("refuses a browser without the recognition its own proof earned", async () => {
    const { browser, token } = await linkedForReport((page) => page.prove(adaAccount));
    await harness.say(ADA, `PUBLISH ${token}`);
    for (const name of [...browser.cookies.keys()])
      if (name.includes("recognition")) browser.cookies.delete(name);
    expect((await carryOn(browser)).status).toBe(404);
  });

  it("stops carrying on once the report is cancelled", async () => {
    const { browser } = await linkedForReport((page) => page.prove(adaAccount));
    await harness.say(ADA, "CANCEL");
    expect((await poll(browser)).body).not.toHaveProperty("carriesOn");
  });
});

describe("a passkey account's first report", () => {
  beforeEach(() => {
    harness.chain.kernels.add(KERNEL);
    harness.chain.grantRole(TAS.address, KERNEL, { gardener: true });
    harness.delegationModules.push({
      moduleRef: "kernel-0.3.1-permission-v0.0.4",
      chainId: 42161,
      validatorAddress: "0x0000000000000000000000000000000000007a11",
      validatorCodeHash: `0x${"ab".repeat(32)}`,
    });
  });

  it("is signed by itself, and the permission is offered once it lands", async () => {
    const { browser, token } = await linkedForReport((page) => page.proveAs(KERNEL, KERNEL_PROOF));
    const asked = await harness.say(ADA, `PUBLISH ${token}`);
    // No choice of how to publish: the page to sign this report comes straight away.
    expect(asked.join("\n")).toContain(
      "Open this page to review and sign the exact publication with your passkey."
    );
    expect(asked.join("\n")).not.toContain("Allow reporting in chat");

    expect((await carryOn(browser)).status).toBe(201);
    const access = await browser.access();
    const draftId = (access.body.scope as { resourceId: string }).resourceId;
    const view = (await browser.request<ResourceView>("GET", `/messaging/drafts/${draftId}`)).body;
    const envelope = view.operation?.envelope;
    if (envelope?.kind !== "work") throw new Error("expected a work envelope");
    const attempt = await reserve(browser, view, envelope, "first-report");
    const sent = harness.chain.submitUserOperation({
      account: KERNEL,
      to: envelope.call.to,
      data: envelope.call.data,
    });
    await reportOutcome(browser, view, envelope, attempt.body.attemptId, {
      kind: "broadcast",
      userOperationHash: sent.userOperationHash,
    });
    await harness.drain();
    const said = harness.transport.sent.map((sent) => sent.message.text);
    expect(said.at(-2)).toMatch(/^Your report is published/);
    expect(said.at(-1)).toMatch(/^Next time, your passkey account can let Green Goods publish/);

    // The next report is no longer the first, so it gets the choice.
    const next = await reportUntilSummary(harness);
    const confirmed = await harness.say(ADA, `CONFIRM ${summaryToken(next)}`);
    expect(
      harness.transport.sent.at(-1)?.message.choices?.map((choice) => choice.label) ?? confirmed
    ).toContain("Allow reporting in chat");
  });

  it("still offers the choice to an account that has published before", async () => {
    harness.reportedBefore(KERNEL);
    const { token } = await linkedForReport((page) => page.proveAs(KERNEL, KERNEL_PROOF));
    await harness.say(ADA, `PUBLISH ${token}`);
    expect(harness.transport.sent.at(-1)?.message.choices?.map((choice) => choice.label)).toContain(
      "Allow reporting in chat"
    );
  });
});
