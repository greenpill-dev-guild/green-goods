import type { Hono } from "hono";
import { logger } from "../../services/logger";

export const TELEGRAM_WEBHOOK_PATH = "/webhook/telegram";

export interface TelegramWebhookOptions {
  /** The secret the webhook was registered with; Telegram echoes it on every update. */
  secret?: string;
  isProduction: boolean;
  handleUpdate: (update: unknown) => Promise<unknown>;
}

/**
 * Hand Telegram's updates to the bot only when they carry the registered secret. Production
 * config requires a secret; if one is still missing, production refuses every update, while
 * development lets them through.
 */
export function registerTelegramWebhookRoute(app: Hono, options: TelegramWebhookOptions): void {
  app.post(TELEGRAM_WEBHOOK_PATH, async (c) => {
    const secretToken = c.req.header("x-telegram-bot-api-secret-token");

    if (options.secret) {
      if (secretToken !== options.secret) {
        logger.warn({ hasToken: !!secretToken }, "Webhook request rejected: invalid secret");
        return c.json({ error: "Unauthorized" }, 401);
      }
    } else if (options.isProduction) {
      logger.error("Webhook secret not configured in production - rejecting request");
      return c.json({ error: "Server misconfigured" }, 500);
    }

    const update = await c.req.json().catch(() => undefined);
    await options.handleUpdate(update);
    return c.json({ ok: true });
  });
}
