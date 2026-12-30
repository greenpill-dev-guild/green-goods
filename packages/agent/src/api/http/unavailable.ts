import { loggableErrorName } from "../../services/loggable-error";
import { logger } from "../../services/logger";

/**
 * Record why a public route is about to answer "unavailable". The visitor's answer says nothing
 * of the cause, so without this a chain read, a provider and the store all fail alike and
 * silently. Only the route, the stage and the error's class name are kept: a message can carry a
 * provider URL with its key, or an account address.
 */
export function reportUnavailable(route: string, stage: string, error: unknown): void {
  logger.error({ route, stage, errorName: loggableErrorName(error) }, "Public route unavailable");
}
