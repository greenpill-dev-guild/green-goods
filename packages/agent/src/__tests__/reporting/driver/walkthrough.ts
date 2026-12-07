/**
 * Scripted walkthrough against the loopback driver: a gardener tells a story with a photo,
 * corrects it, links a wallet, retries a declined signature, and a steward reviews the published work. Every step is
 * a real HTTP request to the driver, and every chat reply is printed. The chain, wallets, catalog
 * and transport are fixtures, so the transcript shows orchestration, never live compatibility.
 *
 *   bun run --cwd packages/agent reporting:walkthrough
 *   bun --env-file=.env packages/agent/src/__tests__/reporting/driver/walkthrough.ts --models
 *   bun --env-file=.env packages/agent/src/__tests__/reporting/driver/walkthrough.ts --media-models
 *   bun --env-file=.env packages/agent/src/__tests__/reporting/driver/walkthrough.ts --dialogue out.json
 * Evaluation modes send only synthetic cases to pinned providers and print acceptance metrics.
 * They never start this HTTP driver or send anything to a chat or a chain.
 */

import assert from "node:assert/strict";

interface Message {
  index: number;
  chat: string;
  text: string;
  choices: Array<{ id: string; label: string }>;
  link: { url: string; label: string } | null;
  records: Array<{ url: string; label: string }>;
}

type Log = (line: string) => void;

export class Browser {
  private readonly cookies = new Map<string, string>();
  csrf: string | null = null;
  challengeId: string | null = null;

  constructor(
    private readonly base: string,
    private readonly origin: string
  ) {}

  async call<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    bootstrap = false
  ) {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      origin: this.origin,
    };
    if (this.csrf) headers["x-gg-csrf"] = this.csrf;
    if (bootstrap) headers["x-gg-bootstrap"] = "1";
    if (this.cookies.size)
      headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const [name, value = ""] = (pair ?? "").split("=");
      if (name) this.cookies.set(name.trim(), value);
    }
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as T };
  }

  async open(link: string) {
    const requestId = new URL(link).pathname.split("/").at(-1);
    const opened = await this.call("POST", "/api/messaging/challenges", { requestId }, true);
    this.csrf = String(opened.body.csrfToken ?? "");
    this.challengeId = String(opened.body.challengeId ?? "");
    return opened;
  }

  async prove(wallet: "ada" | "steward") {
    const signed = await fetch(`${this.base}/__driver/wallets/${wallet}/prove`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: this.challengeId }),
    }).then((response) => response.json() as Promise<{ account: string; signature: string }>);
    return this.call("POST", `/api/messaging/challenges/${this.challengeId}/proof`, signed);
  }

  async access() {
    const access = await this.call("POST", "/api/messaging/access", {
      challengeId: this.challengeId,
    });
    this.csrf = String(access.body.csrfToken ?? this.csrf);
    return access;
  }
}

export const REPORTER = ["101", "101"] as const;
const STEWARD = ["202", "202"] as const;

export function createTelegramWalkthrough(base: string, log: Log = () => {}) {
  let seen = 0;
  let counter = 0;
  const transcript: Message[] = [];
  let lastDelivery: string | undefined;

  function deliver(body: string) {
    return fetch(`${base}/__synthetic/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
  }

  function replayLastDelivery() {
    if (!lastDelivery) throw new Error("No Telegram delivery to replay");
    return deliver(lastDelivery);
  }

  async function settle(): Promise<Message[]> {
    for (let pass = 0; pass < 20; pass += 1) {
      const summary = (await fetch(`${base}/__driver/tick`, { method: "POST" }).then((r) =>
        r.json()
      )) as Record<string, number>;
      if (Object.values(summary).every((count) => count === 0)) break;
    }
    const fresh = (await fetch(`${base}/__driver/outbox?since=${seen}`).then((r) =>
      r.json()
    )) as Message[];
    seen += fresh.length;
    for (const message of fresh) {
      log(`  agent: ${message.text.replaceAll("\n", "\n         ")}`);
      for (const record of message.records) log(`         [${record.label}] ${record.url}`);
    }
    transcript.push(...fresh);
    return fresh;
  }

  async function say(
    chat: string,
    subject: string,
    text: string,
    extra: Record<string, unknown> = {}
  ) {
    counter += 1;
    log(`${chat}: ${text || "(attachment)"}`);
    lastDelivery = JSON.stringify({
      kind: "message",
      providerRealm: "telegram-fixture:reporting-driver",
      eventId: `walk-${counter}`,
      providerMessageId: `walk-in-${counter}`,
      chat: { externalChatId: chat, kind: "direct" },
      sender: { externalSubjectId: subject },
      sentAt: Date.now(),
      ...(text ? { text } : {}),
      ...extra,
    });
    const accepted = await deliver(lastDelivery);
    assert.equal(accepted.status, 202, "the fixture accepted the Telegram event");
    return settle();
  }

  const press = (chat: string, subject: string, label: string) => {
    const offer = [...transcript]
      .reverse()
      .find(
        (message) =>
          message.chat === chat && message.choices.some((choice) => choice.label === label)
      );
    const choice = offer?.choices.find((candidate) => candidate.label === label);
    if (!choice) throw new Error(`No button labelled ${label}`);
    return say(chat, subject, label, { replyId: choice.id });
  };
  const token = (messages: Message[], word: string) => {
    const match = [...messages]
      .reverse()
      .map((message) => new RegExp(`${word} (\\d{4,6})`).exec(message.text)?.[1])
      .find(Boolean);
    if (!match) throw new Error(`No ${word} token in the latest replies`);
    return match;
  };
  const link = (chat: string) => {
    const message = [...transcript]
      .reverse()
      .find((candidate) => candidate.chat === chat && candidate.link);
    if (!message?.link) throw new Error("No link was sent");
    return message.link.url;
  };

  async function completeSigning(
    chat: string,
    wallet: "ada" | "steward",
    resource: "drafts" | "reviews",
    decision: "reject" | "send" | "send_without_callback"
  ): Promise<Message[]> {
    const url = link(chat);
    const browser = new Browser(base, new URL(url).origin);
    await browser.open(url);
    await browser.prove(wallet);
    const access = await browser.access();
    const scope = access.body.scope as { resourceId: string };
    const view = await browser.call<{
      operation: {
        operationId: string;
        attemptVersion: number;
        envelope: { payloadDigest: string; call: { to: string; data: string } };
      };
    }>("GET", `/api/messaging/${resource}/${scope.resourceId}`);
    const { operation } = view.body;
    log(
      `  browser: signs ${resource === "drafts" ? "work" : "review"} envelope ${operation.envelope.payloadDigest.slice(0, 18)}…`
    );
    const attempt = await browser.call<{ attemptId: string }>(
      "POST",
      `/api/messaging/operations/${operation.operationId}/attempts`,
      {
        expectedAttemptVersion: operation.attemptVersion,
        payloadDigest: operation.envelope.payloadDigest,
        idempotencyKey: `walk-attempt-${wallet}-${decision}`,
      }
    );
    assert.equal(attempt.status, 200, "the browser reserved a signing attempt");
    const outcome = {
      attemptId: attempt.body.attemptId,
      idempotencyKey: `walk-outcome-${wallet}-${decision}`,
      payloadDigest: operation.envelope.payloadDigest,
    };
    const outcomePath = `/api/messaging/operations/${operation.operationId}/outcome`;
    if (decision === "reject") {
      const rejected = await browser.call("POST", outcomePath, {
        ...outcome,
        outcome: { kind: "rejected_before_send", reason: "user_rejected" },
      });
      assert.equal(rejected.status, 200, "the browser recorded the declined signature");
      assert.equal(rejected.body.attemptState, "rejected_before_send");
      return settle();
    }
    const submission = await fetch(`${base}/__driver/chain/submit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        wallet,
        to: operation.envelope.call.to,
        data: operation.envelope.call.data,
      }),
    });
    assert.equal(submission.status, 200, "the fixture chain received the transaction");
    if (decision === "send_without_callback") return [];
    const sent = (await submission.json()) as { transactionHash: string };
    const recorded = await browser.call("POST", outcomePath, {
      ...outcome,
      outcome: { kind: "broadcast", transactionHash: sent.transactionHash },
    });
    assert.equal(recorded.status, 200, "the browser recorded the sent transaction");
    return settle();
  }

  async function draftReport() {
    log("\n— Story, photo and questions —");
    await say(...REPORTER, "Today I planted twelve baobab seedlings by the fence");
    await press(...REPORTER, "I agree");
    await say(...REPORTER, "1");
    await press(...REPORTER, "Tree planting");
    await fetch(`${base}/__driver/media/photo-1/sample-photo`, { method: "POST" });
    await say(...REPORTER, "", {
      media: [{ providerMediaId: "photo-1", declaredMime: "image/jpeg" }],
    });
    await say(...REPORTER, "12");
    await say(...REPORTER, "2");
    await say(...REPORTER, "3 hours");
    log("\n— Correction and confirmation —");
    await press(...REPORTER, "Edit");
    await press(...REPORTER, "Seedlings planted");
    return say(...REPORTER, "14");
  }

  async function authorizeReport(summary: Message[]) {
    await say(...REPORTER, `CONFIRM ${token(summary, "CONFIRM")}`);
    log("\n— Link the wallet in the browser, then pair in chat —");
    const adaLink = link(REPORTER[0]);
    const linking = new Browser(base, new URL(adaLink).origin);
    await linking.open(adaLink);
    const proof = await linking.prove("ada");
    log("  browser: received the fixture pairing code");
    const consent = await say(...REPORTER, String(proof.body.pairingCode));
    await say(...REPORTER, `PUBLISH ${token(consent, "PUBLISH")}`);
  }
  return {
    draftReport,
    authorizeReport,
    completeSigning,
    settle,
    say,
    press,
    link,
    token,
    replayLastDelivery,
    transcript,
  };
}

export async function runWalkthrough(
  base: string,
  log: Log = console.log,
  checkpoints: { afterRejection?: () => void; beforeReview?: () => void } = {}
): Promise<Message[]> {
  const { DRIVER_API_TOKEN } = await import("./server");
  const { draftReport, authorizeReport, completeSigning, say, press, link, token, transcript } =
    createTelegramWalkthrough(base, log);
  await authorizeReport(await draftReport());

  log("\n— Owner signs the exact publication —");
  const rejected = await completeSigning(REPORTER[0], "ada", "drafts", "reject");
  checkpoints.afterRejection?.();
  await say(...REPORTER, `CONFIRM ${token(rejected, "CONFIRM")}`);
  await completeSigning(REPORTER[0], "ada", "drafts", "send");
  checkpoints.beforeReview?.();

  log("\n— Steward review —");
  await say(...STEWARD, "REVIEW");
  await press(...STEWARD, "I agree");
  const stewardUrl = link(STEWARD[0]);
  const stewardLink = new Browser(base, new URL(stewardUrl).origin);
  await stewardLink.open(stewardUrl);
  const stewardProof = await stewardLink.prove("steward");
  await say(...STEWARD, String(stewardProof.body.pairingCode));
  await say(...STEWARD, "REVIEW");
  await say(...STEWARD, "1");
  await press(...STEWARD, "Approve");
  await press(...STEWARD, "High");
  const review = await say(...STEWARD, "Clear photos and counts, thank you");
  await say(...STEWARD, `CONFIRM ${token(review, "CONFIRM")}`);
  await completeSigning(STEWARD[0], "steward", "reviews", "send");

  log("\n— Operator view —");
  const health = await fetch(`${base}/reporting/ops/health`, {
    headers: { authorization: `Bearer ${DRIVER_API_TOKEN}` },
  }).then((response) => response.json());
  log(`  operations: ${JSON.stringify((health as { operations: unknown }).operations)}`);
  return transcript;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if ((args.length === 1 && args[0] === "--models") || args[0] === "--media-models") {
    try {
      const report =
        args[0] === "--models"
          ? await (await import("./model-evaluation")).runModelEvaluation(process.env)
          : await (await import("./media-model-evaluation")).runMediaModelEvaluation(
              process.env,
              fetch,
              undefined,
              { caseIds: args.slice(1) }
            );
      console.log(JSON.stringify(report, null, 2));
      if (!report.qualityPassed) process.exitCode = 1;
    } catch (error) {
      const missing =
        error instanceof Error &&
        /^Missing provider credentials: AGENT_REPORTING_(OPENAI_API_KEY|JEV_API_KEY)(, AGENT_REPORTING_JEV_API_KEY)?$/.test(
          error.message
        );
      console.error(
        missing
          ? error.message
          : error instanceof Error && error.message === "Unknown media evaluation case"
            ? error.message
            : "Model evaluation could not complete"
      );
      process.exitCode = 1;
    }
  } else if (args[0] === "--dialogue" && args[1]) {
    // --dialogue <results.json> [--cap <usd>] [scenario-id ...]
    const capAt = args.indexOf("--cap");
    const capUsd = capAt > 0 ? Number(args[capAt + 1]) : 2;
    const only = args
      .slice(2)
      .filter((_, index) => capAt < 0 || (index !== capAt - 2 && index !== capAt - 1));
    if (!(capUsd > 0 && capUsd <= 2)) {
      console.error("The cap must be more than 0 and at most 2 USD");
      process.exitCode = 1;
    } else {
      const { runDialogueEvaluation } = await import("./dialogue-evaluation");
      const report = await runDialogueEvaluation(process.env, {
        capUsd,
        only,
        onSample: (sample) =>
          console.error(
            `${sample.system} ${sample.scenario} ${sample.locale}${sample.wording} ${sample.failure ?? "ok"} ${sample.latencyMs}ms`
          ),
      });
      await Bun.write(args[1], JSON.stringify(report, null, 2));
      const { samples: _samples, ...summary } = report;
      console.log(JSON.stringify(summary, null, 2));
    }
  } else if (args[0] === "--dialogue-summary" && args[1]) {
    // Scores stored samples again, reading the deterministic reader's part with the code as it is.
    const { summarize } = await import("./dialogue-summary");
    const stored = JSON.parse(await Bun.file(args[1]).text()) as {
      samples: Parameters<typeof summarize>[0];
    };
    console.log(JSON.stringify(summarize(stored.samples), null, 2));
  } else if (args.length) {
    console.error(
      "Usage: reporting:walkthrough [--models|--media-models [case-id ...]|--dialogue <out.json> [--cap <usd>] [scenario-id ...]|--dialogue-summary <out.json>]"
    );
    process.exitCode = 1;
  } else {
    const { startDriver } = await import("./server");
    const driver = await startDriver({ port: 0 });
    try {
      await runWalkthrough(driver.url);
      console.log("\nWalkthrough complete (fixture chain, fixture wallets, recorded transport).");
    } finally {
      await driver.stop();
    }
  }
}
