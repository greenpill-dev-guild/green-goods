import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandReplyId } from "../../services/reporting/coordinator/commands";
import { INTAKE_WINDOW_MS } from "../../services/reporting/limits";
import { operatorSnapshot } from "../../services/reporting/ops";
import { scheduleRetentionSweep } from "../../services/reporting/retention";
import type { InboundMessageEvent } from "../../services/reporting/transport";
import { ADA, BOLA, Harness, type Person } from "./support/harness";
import { reportUntilSummary } from "./support/flows";

/**
 * How many messages one person may send, on real SQLite: 30 per ten minutes and 10 still waiting
 * (Afo, 2026-12-25). The numbers are written out here, so changing a limit fails a test. Telegram's
 * side is in telegram-channel.sqlite.test.ts, the model spend share in model-spend.sqlite.test.ts.
 */
let harness: Harness;

beforeEach(() => {
  harness = new Harness();
});

afterEach(() => {
  harness.close();
});

const NOTICE =
  "I couldn't process everything you sent. Wait a few minutes, then resend what I missed or tap the button again.";
const DAY = 24 * 60 * 60 * 1000;

async function send(person: Person, fields: Partial<InboundMessageEvent>): Promise<string> {
  const response = await harness.post(harness.message(person, fields));
  expect(response.status).toBeLessThan(300);
  return ((await response.json()) as { status: string }).status;
}

async function sendMany(person: Person, count: number, drainEach = false): Promise<string[]> {
  const statuses: string[] = [];
  for (let index = 0; index < count; index += 1) {
    statuses.push(await send(person, { text: `Weeded bed ${index}` }));
    if (drainEach) await harness.drain();
  }
  return statuses;
}

/** A person who agreed to the notice, with nothing waiting and a fresh window. */
async function consented(person: Person): Promise<void> {
  await harness.say(person, "Today I planted twelve baobab seedlings by the fence");
  await harness.press(person, "I agree");
  harness.clock.advance(INTAKE_WINDOW_MS);
}

const accepted = (count: number) => Array(count).fill("accepted");

const noticesTo = (person: Person, text = NOTICE) =>
  harness.transport.sent.filter(
    (sent) => sent.externalChatId === person.chatId && sent.message.text === text
  ).length;

const shedRows = () =>
  harness.core.db
    .query(
      `SELECT state, shed_reason AS reason, payload_ciphertext IS NOT NULL AS kept
       FROM inbox_events WHERE shed_reason IS NOT NULL ORDER BY arrival_seq`
    )
    .all();

describe("message limits per person", () => {
  it("stores the 31st message in ten minutes without reading it, for that person only", async () => {
    await consented(ADA);
    await consented(BOLA);
    expect(await sendMany(ADA, 30, true)).toEqual(accepted(30));

    const before = harness.transport.sent.length;
    expect(await send(ADA, { text: "One more" })).toBe("shed");
    await harness.drain();
    expect(shedRows()).toEqual([{ state: "dead", reason: "rate", kept: 1 }]);
    expect(harness.transport.sent.slice(before).map((sent) => sent.message.text)).toEqual([NOTICE]);
    expect(operatorSnapshot(harness.core).inbox).toMatchObject({ shed: 1 });
    expect(operatorSnapshot(harness.core).inbox.dead).toBeUndefined();

    expect(await send(BOLA, { text: "Watered the beds" })).toBe("accepted");
    harness.clock.advance(INTAKE_WINDOW_MS);
    expect(await send(ADA, { text: "And now" })).toBe("accepted");
  });

  it("sheds the 11th message still waiting, and takes more once they are read", async () => {
    await consented(ADA);
    expect(await sendMany(ADA, 11)).toEqual([...accepted(10), "shed"]);
    expect(shedRows()).toEqual([{ state: "dead", reason: "waiting", kept: 1 }]);
    await harness.drain();
    expect(await send(ADA, { text: "Read those? Here is another" })).toBe("accepted");
  });

  it("counts a person's linked channels together", async () => {
    await consented(ADA);
    await consented(BOLA);
    harness.core.db
      .query("UPDATE channel_bindings SET participant_id = (SELECT MIN(id) FROM participants)")
      .run();
    expect(await sendMany(ADA, 10)).toEqual(accepted(10));
    expect(await send(BOLA, { text: "The same person elsewhere" })).toBe("shed");
  });

  it("always takes STOP, DELETE, CANCEL, START and HELP, typed or tapped", async () => {
    await consented(ADA);
    await sendMany(ADA, 30, true);
    await sendMany(ADA, 1);
    for (const word of ["STOP", "delete", "Cancel", "start", "help", "parar", "ayuda"])
      expect([word, await send(ADA, { text: word })]).toEqual([word, "accepted"]);
    expect(await send(ADA, { replyId: commandReplyId("help") })).toBe("accepted");
    expect(await send(ADA, { text: "status" })).toBe("shed");
    expect(await send(ADA, { text: "Please help me stop the weeds" })).toBe("shed");
  });

  it("takes the current confirmation's Cancel button at the limit, but not an unrelated prompt", async () => {
    await reportUntilSummary(harness);
    const cancel = harness.transport.sent
      .flatMap(({ message }) => message.choices ?? [])
      .reverse()
      .find((choice) => choice.id.endsWith(":cancel"));
    expect(cancel).toBeDefined();
    await sendMany(ADA, 10);
    expect(await send(ADA, { replyId: "p:stale:cancel" })).toBe("shed");
    expect(await send(ADA, { replyId: cancel!.id })).toBe("accepted");
  });

  it("tells the chat once per window, however many messages are shed", async () => {
    await consented(ADA);
    await sendMany(ADA, 30, true);
    expect(await sendMany(ADA, 3, true)).toEqual(["shed", "shed", "shed"]);
    harness.clock.advance(INTAKE_WINDOW_MS - 1);
    expect(await sendMany(ADA, 1, true)).toEqual(["shed"]);
    expect(noticesTo(ADA)).toBe(1);

    harness.clock.advance(1);
    await sendMany(ADA, 30, true);
    expect(await sendMany(ADA, 2, true)).toEqual(["shed", "shed"]);
    expect(noticesTo(ADA)).toBe(2);
  });

  it.each([
    [
      "es",
      "No pude procesar todo lo que enviaste. Espera unos minutos y vuelve a enviar lo que faltó o pulsa el botón de nuevo.",
    ],
    [
      "pt-BR",
      "Não consegui processar tudo o que você enviou. Aguarde alguns minutos e envie de novo o que faltou ou toque no botão novamente.",
    ],
  ])("tells a newcomer in %s, and still takes their answer to the notice", async (locale, text) => {
    const newcomer = { ...ADA, locale };
    expect(await sendMany(newcomer, 11)).toEqual([...accepted(10), "shed"]);
    await harness.drain();
    expect(noticesTo(ADA, text)).toBe(1);
    // The ten are held for consent now, so they no longer stand in the way of the answer.
    expect(await send(newcomer, { text: "yes" })).toBe("accepted");
  });

  it.each(["STOP", "DELETE"])("removes what shed messages said on %s", async (word) => {
    await consented(ADA);
    await sendMany(ADA, 11);
    await harness.say(ADA, word);
    expect(shedRows()).toEqual([{ state: "expired", reason: "waiting", kept: 0 }]);
  });

  it("removes a newcomer's shed messages when they decline, and at the latest after a day", async () => {
    await sendMany(ADA, 11);
    await sendMany(BOLA, 11);
    await harness.drain();
    await harness.say(ADA, "no");
    expect(shedRows()).toEqual([
      { state: "expired", reason: "waiting", kept: 0 },
      { state: "dead", reason: "waiting", kept: 1 },
    ]);
    harness.clock.advance(DAY);
    harness.core.db.transaction(() => scheduleRetentionSweep(harness.core, 60_000)).immediate();
    await harness.drain();
    expect(shedRows()).toEqual(Array(2).fill({ state: "expired", reason: "waiting", kept: 0 }));
  });

  it("removes a participant's shed messages after seven days", async () => {
    await consented(ADA);
    await sendMany(ADA, 11);
    const sweepAfter = async (ms: number) => {
      harness.clock.advance(ms);
      harness.core.db.transaction(() => scheduleRetentionSweep(harness.core, 60_000)).immediate();
      await harness.drain();
      return shedRows();
    };
    expect(await sweepAfter(6 * DAY)).toMatchObject([{ kept: 1 }]);
    expect(await sweepAfter(DAY)).toMatchObject([{ state: "expired", kept: 0 }]);
  });
});
