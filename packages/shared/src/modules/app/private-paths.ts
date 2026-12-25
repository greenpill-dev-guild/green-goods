/**
 * Chat continuation links carry an opaque locator in their path. Analytics and error reports keep
 * the route and drop the locator, so a link can never be rebuilt from telemetry. Its query goes
 * too: the chat's language and the time the person chose it are the same on every link a person
 * gets, which would let telemetry tie their visits together. The ceremony pages also show pairing
 * codes, accounts and report text, so recordings are not taken there at all.
 */
const REPORTING_LOCATOR =
  /(\/agent\/reporting\/(?:recover\/)?)[A-Za-z0-9_-]{16,}(?:\?[^\s#"'<>]*)?/g;
const REPORTING_PAGE = /^\/agent\/reporting\/(?!permissions\/?$)./;

/** Replay also excludes the reporting permissions screen. */
export function isReportingReplayPath(pathname: string): boolean {
  try {
    pathname = decodeURI(pathname);
  } catch {
    // A malformed escape does not make a recognizable reporting prefix safe.
  }
  return /^\/agent\/reporting(?:\/|$)/i.test(pathname);
}

export function redactPrivatePaths(value: string): string {
  return value.replace(REPORTING_LOCATOR, "$1:requestId");
}

/** True on a publish, review or recovery page; the static permissions page carries no data. */
export function isReportingCeremonyPath(pathname: string): boolean {
  return REPORTING_PAGE.test(pathname);
}
