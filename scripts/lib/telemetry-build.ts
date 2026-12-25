/**
 * What a browser build hands its bundle so every event says where it came from (PRD-1560): the
 * surface, release, and deployment environment. Shared reads both in
 * `modules/app/telemetry-context`. Test traffic is filtered in PostHog's own test account filter.
 */
export function resolveTelemetryEnvironment(mode: string): string {
  const environment = [
    process.env.VERCEL_TARGET_ENV,
    process.env.VITE_VERCEL_TARGET_ENV,
    process.env.VERCEL_ENV,
    process.env.VITE_VERCEL_ENV,
    process.env.APP_ENV,
    mode,
  ].map((value) => value?.trim().toLowerCase()).find(Boolean);
  return environment === "prod" ? "production" : environment || "development";
}

export function telemetryBuildDefines({
  surface,
  release,
  environment,
}: {
  surface: "app" | "admin";
  release: string;
  environment: string;
}): Record<string, string> {
  return {
    "import.meta.env.VITE_APP_SURFACE": JSON.stringify(surface),
    "import.meta.env.VITE_TELEMETRY_ENVIRONMENT": JSON.stringify(environment),
    "import.meta.env.VITE_TELEMETRY_RELEASE": JSON.stringify(release),
  };
}
