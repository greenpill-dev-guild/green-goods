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
