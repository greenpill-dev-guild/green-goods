/**
 * The segmentation every browser event carries (PRD-1560)
 *
 * The App and the Hub builds hand their surface, release and deployment environment to the
 * bundle (`vite.config.ts` `define`). Sentry reads the same environment and release here, so a
 * PostHog event and the Sentry report beside it filter the same way. Test traffic is filtered in
 * PostHog's own test account filter, not here.
 *
 * It also holds the signed-in account: `useAnalyticsIdentity` hands the address over at sign-in
 * and takes it back at sign-out, so an attempt's ending is recorded only under the account that
 * started it (PRD-1508).
 *
 * It imports no transport: the client keeps it in its startup error-reporting chunk, and a sink
 * import from there would split the sink into one more file every page preloads.
 *
 * @module modules/app/telemetry-context
 */

import {
  type AppSurface,
  normalizeTelemetryAddress,
  TELEMETRY_UNKNOWN,
  type TelemetrySegmentation,
} from "../../public-contracts/telemetry-segmentation";
import type { Address } from "../../types/domain";

function readSurface(): AppSurface | typeof TELEMETRY_UNKNOWN {
  const surface = import.meta.env.VITE_APP_SURFACE;
  return surface === "app" || surface === "admin" ? surface : TELEMETRY_UNKNOWN;
}

/** The deployment environment, as the build resolved it for Sentry. */
export function getTelemetryEnvironment(): string {
  return import.meta.env.VITE_SENTRY_ENVIRONMENT?.trim() || TELEMETRY_UNKNOWN;
}

/** The release, as the build named it for Sentry and its source maps. */
export function getTelemetryRelease(): string {
  return import.meta.env.VITE_TELEMETRY_RELEASE?.trim() || TELEMETRY_UNKNOWN;
}

/** The surface this bundle was built for. */
export function getTelemetrySurface(): AppSurface | typeof TELEMETRY_UNKNOWN {
  return readSurface();
}

let accountGeneration = 0;
let signedInAccount: string | null = null;

/**
 * The signed-in account, normalized, or null: set at sign-in whether or not analytics has
 * connected, so an ending can be held to the account its attempt started under (PRD-1508).
 */
export function getTelemetryAccount(): string | null {
  return signedInAccount;
}

/** How many times sign-in or sign-out has placed the account, so a press can tell one happened. */
export function getTelemetryAccountGeneration(): number {
  return accountGeneration;
}

/** Place the signed-in account at sign-in, or forget it at sign-out. */
export function setTelemetryAccount(address: Address | null): void {
  accountGeneration += 1;
  signedInAccount = normalizeTelemetryAddress(address);
}

/** The segmentation every event carries. */
export function getTelemetrySegmentation(): TelemetrySegmentation {
  return {
    environment: getTelemetryEnvironment(),
    app_surface: readSurface(),
    release: getTelemetryRelease(),
  };
}
