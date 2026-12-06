/**
 * Telemetry segmentation (PRD-1560)
 *
 * Every App, Hub and Agent event in PostHog carries the same three properties, so one filter
 * reads all three projects and matches the Sentry reports beside them: the deployment
 * `environment`, the `app_surface` that sent it, and its `release`. A value nobody can know is
 * the explicit `"unknown"`, never a guess.
 *
 * Which accounts and gardens are our own tests is kept in PostHog itself, in each project's test
 * account filter (test gardens by address, internal emails, non-production environments), not in
 * deployment configuration: there is no list here to keep in step with it.
 *
 * Dependency-light: the browser and the Agent both read it.
 *
 * @module public-contracts/telemetry-segmentation
 */

export const TELEMETRY_UNKNOWN = "unknown" as const;

/** Where an event came from: the App and website, the Hub, or the Agent. */
export type AppSurface = "app" | "admin" | "agent";

export interface TelemetrySegmentation {
  /** The deployment environment Sentry also reports: production, staging, development... */
  environment: string;
  app_surface: AppSurface | typeof TELEMETRY_UNKNOWN;
  /** The release Sentry also reports, such as `green-goods-client@3ee6594ef3e5`. */
  release: string;
}

const ADDRESS = /^0x[0-9a-f]{40}$/;

/** An address in the one spelling every record compares with, or null when it is not one. */
export function normalizeTelemetryAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return ADDRESS.test(address) ? address : null;
}
