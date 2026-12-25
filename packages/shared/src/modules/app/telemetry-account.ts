/**
 * The signed-in account, handed over at sign-in and taken back at sign-out (PRD-1508)
 *
 * `useAnalyticsIdentity` calls this so an attempt's ending is recorded only under the account
 * that started it. Test traffic is filtered in PostHog's own test account filter.
 *
 * @module modules/app/telemetry-account
 */

import type { Address } from "../../types/domain";
import { setTelemetryAccount } from "./telemetry-context";

/** Place the signed-in account, or forget it at sign-out. */
export async function identifyTelemetryAccount(address: Address | null): Promise<void> {
  setTelemetryAccount(address);
}
