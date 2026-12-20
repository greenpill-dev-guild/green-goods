/**
 * What `submitForConfirmation`'s refusals mean to the steward sending a promise for confirmation
 *
 * Send for Confirmation needs an Open pool, the promise's evidence and assessment, a recognition
 * policy, and someone to credit. Each refusal joins the contract catalog in `contract-errors.ts`,
 * which decodes them wherever an act fails.
 *
 * @module utils/errors/commitment-confirmation-errors
 */

import type { ErrorInfo } from "./contract-errors";
import { SETTLEMENT_ERRORS } from "./settlement-errors";
import { VOUCHER_ENTITLEMENT_ERRORS } from "./voucher-entitlement-errors";

const COMMITMENT_CONFIRMATION_ERRORS: Record<string, ErrorInfo> = {
  "0xc93395e2": {
    name: "PoolNotInState",
    message: "The pool isn't open, so nothing can be sent for confirmation now",
    recoverable: false,
  },
  "0x67c09033": {
    name: "EvidenceRequired",
    message: "This promise needs its evidence before it can be sent for confirmation",
    recoverable: true,
  },
  "0xf7763c2e": {
    name: "AssessmentRequired",
    message: "This promise needs an assessment before it can be sent for confirmation",
    recoverable: true,
  },
  "0xd0a065f5": {
    name: "RecognitionPolicyUnavailable",
    message: "The cycle's recognition policy isn't set, so the promise can't be sent yet",
    recoverable: false,
    suggestedAction: "contact-support",
  },
  "0x756ddf88": {
    name: "NoEligibleContributors",
    message: "No one on this promise can be credited yet, so it can't be sent for confirmation",
    recoverable: false,
  },
  "0x0f9622d5": {
    name: "NotConfirmer",
    message: "This account can't send this promise for confirmation",
    recoverable: false,
    suggestedAction: "check-wallet",
  },
};

/** The commitment-pooling modules' refusals: the reward and settlement modules' and Send for Confirmation's. */
export const COMMITMENT_POOLING_ERRORS: Record<string, ErrorInfo> = {
  ...VOUCHER_ENTITLEMENT_ERRORS,
  ...COMMITMENT_CONFIRMATION_ERRORS,
  ...SETTLEMENT_ERRORS,
};
