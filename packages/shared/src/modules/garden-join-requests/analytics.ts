import type {
  GardenJoinRequestKind,
  GardenJoinRequestSelfResponse,
} from "../../public-contracts/join-requests";
import { isCancelledTxError } from "../../utils/errors/tx-error-classifier";
import { track } from "../app/posthog";
import { recordSendAct, sendActEnding, type SendActContext } from "../app/sendActAnalytics";
import { GardenJoinRequestTransportError } from "./transport";

export function recordGardenJoinRequest(
  context: Pick<SendActContext, "authMode" | "chainId" | "attemptId"> & {
    operation: GardenJoinRequestKind;
  },
  run: () => Promise<GardenJoinRequestSelfResponse | null>
): Promise<GardenJoinRequestSelfResponse | null> {
  return recordSendAct(
    { ...context, act: "garden_join_request" },
    run,
    (result) => (result ? "confirmed" : "cancelled"),
    (error) =>
      error instanceof GardenJoinRequestTransportError && error.outcomeUnknown
        ? { outcome: "confirming", parsedErrorFamily: error.errorCode }
        : sendActEnding(error)
  );
}

export interface GardenJoinRequestFailure {
  operation: "create" | "read_self" | "withdraw" | "list" | "resolve";
  attemptId?: string;
  /** HTTP status when the service answered; absent when it could not be reached. */
  status?: number;
  errorCode?: string;
  /** The error's class name when the failure happened before the service was called. */
  errorName?: string;
}

/** Report an actionable failure anonymously and leave signature cancellations silent. */
export function failureToShow(
  caught: unknown,
  fallback: string,
  operation: GardenJoinRequestFailure["operation"],
  attemptId?: string
): Error | null {
  if (isCancelledTxError(caught)) return null;
  const error = caught instanceof Error ? caught : new Error(fallback);
  trackGardenJoinRequestFailed(
    error instanceof GardenJoinRequestTransportError
      ? { operation, attemptId, status: error.status, errorCode: error.errorCode }
      : { operation, attemptId, errorName: error.name }
  );
  return error;
}

/**
 * An error's class name ends in `Error` or `Exception` (`TypeError`,
 * `ConnectorNotConnectedError`, `DOMException`). `name` is writable, so a name in any other
 * shape is not a class name and could carry anything: it is recorded as `unknown`.
 */
function recordableErrorName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  return /^[A-Za-z]{0,40}(Error|Exception)$/.test(name) ? name : "unknown";
}

/** Records a join-request call the person saw fail, without the account, name, or note. */
export function trackGardenJoinRequestFailed(failure: GardenJoinRequestFailure): void {
  track(
    "garden_join_request_failed",
    {
      operation: failure.operation,
      ...(failure.attemptId ? { attempt_id: failure.attemptId, schema_version: 1 } : {}),
      status: failure.status,
      error_code: failure.errorCode,
      error_name: recordableErrorName(failure.errorName),
    },
    { anonymizeIdentity: true, includeSessionId: false }
  );
}
