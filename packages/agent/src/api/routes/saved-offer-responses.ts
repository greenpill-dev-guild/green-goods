import type { SavedOfferApiError } from "@green-goods/shared/public-contracts";
import type { Context } from "hono";
import { captureAgentException } from "../../services/analytics";
import { loggableErrorName } from "../../services/loggable-error";
import { logger } from "../../services/logger";
import { publicBrowserCorsResponse } from "../http/public";
import { safeError } from "../http/responses";
import type { SavedOfferRouteContext } from "./saved-offers";

/** `error` is what the operation threw; a missing dependency has none. */
export function savedOffersUnavailable(
  c: Context,
  ctx: SavedOfferRouteContext,
  operation: string,
  error?: unknown
) {
  logger.error(
    { operation, ...(error === undefined ? {} : { errorName: loggableErrorName(error) }) },
    "Saved Offers operation unavailable"
  );
  captureAgentException(new Error("Saved Offers operation unavailable"), {
    source: "saved-offers",
    surface: "public-api",
    route: "saved-offers",
    method: c.req.method,
    status: 503,
    metadata: { operation },
  });
  return publicBrowserCorsResponse(
    c,
    ctx.deps,
    safeError("provider_unavailable", "Saved Offers are unavailable right now."),
    503
  );
}

export function savedOfferError(
  errorCode: SavedOfferApiError["errorCode"],
  message: string
): SavedOfferApiError {
  return { ok: false, errorCode, message };
}
