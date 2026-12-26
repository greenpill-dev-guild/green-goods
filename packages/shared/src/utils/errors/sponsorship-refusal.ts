/**
 * Whether Green Goods' gas sponsor turned a send down, and how that reads to the person.
 *
 * @module utils/errors/sponsorship-refusal
 */

import type { ParsedContractError } from "./contract-errors";
import { extractErrorMessage, withoutQuotedRequest } from "./extract-message";
import { hasMessageInErrorChain, includesAny, REVERT_PATTERNS } from "./tx-error-classifier";

/** A viem request error quotes its JSON-RPC body, and a paymaster's methods are `pm_*` (ERC-7677). */
const PAYMASTER_REQUEST = /"method":\s*"pm_/;

function someInErrorChain(
  error: unknown,
  test: (node: unknown) => boolean,
  depth = 0,
  seen = new Set<unknown>()
): boolean {
  if (depth > 4 || error === null || error === undefined || seen.has(error)) return false;
  seen.add(error);
  if (test(error)) return true;
  if (typeof error !== "object") return false;
  const nested = error as { cause?: unknown; error?: unknown };
  return (
    someInErrorChain(nested.cause, test, depth + 1, seen) ||
    someInErrorChain(nested.error, test, depth + 1, seen)
  );
}

/** JSON-RPC answers that a busy or broken server gives: two rate limits and an internal error. */
const TRANSIENT_RPC_CODES: ReadonlySet<unknown> = new Set([-32005, 429, -32603]);

/**
 * How viem words a request that got no real answer. The job queue keeps only an error's message,
 * so these must be readable from text alone.
 */
const UNANSWERED_PATTERNS = [
  "the request took too long to respond",
  "request exceeds defined limit",
  "an internal error was received",
];

/** An HTTP failure in viem's words, unless its status is a refusal: a 4xx but 408 or 429. */
const HTTP_FAILURE = /http request failed\.(?!\s*status: 4(?!08|29)\d\d)/;

/**
 * The paymaster never gave its own answer: a timeout, no HTTP response, rate limiting, or a server
 * that failed. It refused nothing, and the same send may go through a moment later.
 */
function unanswered(node: unknown): boolean {
  if (
    typeof node === "object" &&
    node &&
    TRANSIENT_RPC_CODES.has((node as { code?: unknown }).code)
  )
    return true;
  const said = withoutQuotedRequest(extractErrorMessage(node)).toLowerCase();
  return includesAny(said, UNANSWERED_PATTERNS) || HTTP_FAILURE.test(said);
}

/**
 * Whether the gas sponsor turned an operation down: the paymaster answered its own request
 * (`pm_*`) with a refusal, and nothing in the error says the operation would revert. A revert met
 * while estimating also names the paymaster among its arguments, so the word alone proves nothing,
 * and a paymaster that never answered refused nothing. Only a send known not to have gone out may
 * be read this way.
 */
export function isSponsorshipRefusedError(error: unknown): boolean {
  if (hasMessageInErrorChain(error, REVERT_PATTERNS) || someInErrorChain(error, unanswered))
    return false;
  return someInErrorChain(error, (node) => PAYMASTER_REQUEST.test(extractErrorMessage(node)));
}

/**
 * How `parseContractError` reads a gas sponsor's refusal. The person did nothing wrong and an
 * immediate retry meets the same answer, so the words say both. They don't say that nothing was
 * sent: an act of several sends may have sent the first ones.
 */
export function parseRefusedSponsorship(error: unknown, raw: string): ParsedContractError | null {
  if (!isSponsorshipRefusedError(error)) return null;
  return {
    raw,
    name: "NetworkFeeNotCovered",
    message:
      "Green Goods couldn't cover the network fee. The problem is on our side, so trying again now won't help. Please tell your steward.",
    titleKey: "app.txFeedback.feeNotCovered.title",
    messageKey: "app.txFeedback.feeNotCovered.message",
    isKnown: true,
    recoverable: true,
    suggestedAction: "contact-support",
  };
}
