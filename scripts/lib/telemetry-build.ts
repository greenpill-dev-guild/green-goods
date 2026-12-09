/**
 * What a browser build hands its bundle so every event says where it came from (PRD-1560): the
 * surface and the release Sentry also reports. Shared reads both in
 * `modules/app/telemetry-context`. Test traffic is filtered in PostHog's own test account filter.
 */
export function telemetryBuildDefines({
  surface,
  release,
}: {
  surface: "app" | "admin";
  release: string;
}): Record<string, string> {
  return {
    "import.meta.env.VITE_APP_SURFACE": JSON.stringify(surface),
    "import.meta.env.VITE_TELEMETRY_RELEASE": JSON.stringify(release),
  };
}
