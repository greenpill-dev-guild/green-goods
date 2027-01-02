import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import {
  registerTelegramWebhookRoute,
  TELEGRAM_WEBHOOK_PATH,
} from "../api/routes/telegram-webhook";

const SECRET = "registered-webhook-secret";
const update = { update_id: 1, message: { message_id: 7, text: "hello" } };

function webhookApp(options: { secret?: string; isProduction: boolean }) {
  const app = new Hono();
  const handleUpdate = vi.fn(async () => undefined);
  registerTelegramWebhookRoute(app, { ...options, handleUpdate });
  return { app, handleUpdate };
}

function postUpdate(app: Hono, headers: Record<string, string> = {}) {
  return app.request(TELEGRAM_WEBHOOK_PATH, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(update),
  });
}

const LIMIT_BYTES = 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;

/** An update filled with trailing spaces to an exact size in bytes. */
function updateOf(bytes: number): Uint8Array {
  const body = new Uint8Array(bytes).fill(0x20);
  body.set(new TextEncoder().encode(JSON.stringify(update)));
  return body;
}

/** Posts a body in chunks, and counts the chunks the route asked for. */
async function postInChunks(app: Hono, bytes: Uint8Array, headers: Record<string, string>) {
  let chunksRead = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const start = chunksRead * CHUNK_BYTES;
        chunksRead += 1;
        controller.enqueue(bytes.subarray(start, start + CHUNK_BYTES));
        if (start + CHUNK_BYTES >= bytes.byteLength) controller.close();
      },
    },
    { highWaterMark: 0 }
  );
  const response = await app.request(TELEGRAM_WEBHOOK_PATH, {
    method: "POST",
    headers,
    body,
    duplex: "half",
  } as RequestInit);
  return { status: response.status, body: await response.json(), chunksRead };
}

describe("Telegram webhook secret", () => {
  it("refuses an update whose secret does not match and never hands it to the bot", async () => {
    const { app, handleUpdate } = webhookApp({ secret: SECRET, isProduction: true });

    const response = await postUpdate(app, { "x-telegram-bot-api-secret-token": "guessed" });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(handleUpdate).not.toHaveBeenCalled();
  });

  it("refuses an update that carries no secret when one is registered", async () => {
    const { app, handleUpdate } = webhookApp({ secret: SECRET, isProduction: false });

    const response = await postUpdate(app);

    expect(response.status).toBe(401);
    expect(handleUpdate).not.toHaveBeenCalled();
  });

  it("hands an update with the registered secret to the bot", async () => {
    const { app, handleUpdate } = webhookApp({ secret: SECRET, isProduction: true });

    const response = await postUpdate(app, { "x-telegram-bot-api-secret-token": SECRET });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(handleUpdate).toHaveBeenCalledExactlyOnceWith(update);
  });

  it("refuses every update in production when no secret is configured", async () => {
    const { app, handleUpdate } = webhookApp({ isProduction: true });

    const response = await postUpdate(app, { "x-telegram-bot-api-secret-token": "anything" });

    expect(response.status).toBe(500);
    expect(handleUpdate).not.toHaveBeenCalled();
  });

  it("lets updates through without a secret only outside production", async () => {
    const { app, handleUpdate } = webhookApp({ isProduction: false });

    const response = await postUpdate(app);

    expect(response.status).toBe(200);
    expect(handleUpdate).toHaveBeenCalledExactlyOnceWith(update);
  });
});

describe("Telegram webhook body limit", () => {
  const signed = { "x-telegram-bot-api-secret-token": SECRET };

  it("takes an update of exactly 1 MB and refuses one byte more", async () => {
    const { app, handleUpdate } = webhookApp({ secret: SECRET, isProduction: true });

    expect(await postInChunks(app, updateOf(LIMIT_BYTES), signed)).toMatchObject({
      status: 200,
      body: { ok: true },
    });
    expect(handleUpdate).toHaveBeenCalledExactlyOnceWith(update);

    const refused = await postInChunks(app, updateOf(LIMIT_BYTES + 1), signed);
    expect(refused).toMatchObject({ status: 413, body: { ok: false } });
    expect(handleUpdate).toHaveBeenCalledOnce();
  });

  it.each([
    ["no declared length", {}, LIMIT_BYTES / CHUNK_BYTES + 1],
    ["a length declared too small", { "content-length": "64" }, LIMIT_BYTES / CHUNK_BYTES + 1],
    ["its true length declared", { "content-length": String(LIMIT_BYTES * 4) }, 0],
  ])("stops reading an oversized update with %s", async (_case, length, chunksRead) => {
    const { app, handleUpdate } = webhookApp({ secret: SECRET, isProduction: true });

    const refused = await postInChunks(app, updateOf(LIMIT_BYTES * 4), { ...signed, ...length });

    expect(refused).toMatchObject({ status: 413, chunksRead });
    expect(handleUpdate).not.toHaveBeenCalled();
  });

  it("answers an oversized update without the secret as any other, reading none of it", async () => {
    const { app, handleUpdate } = webhookApp({ secret: SECRET, isProduction: true });

    expect(
      await postInChunks(app, updateOf(LIMIT_BYTES * 4), {
        "x-telegram-bot-api-secret-token": "guessed",
        "content-length": String(LIMIT_BYTES * 4),
      })
    ).toEqual({ status: 401, body: { error: "Unauthorized" }, chunksRead: 0 });
    expect(handleUpdate).not.toHaveBeenCalled();
  });
});
