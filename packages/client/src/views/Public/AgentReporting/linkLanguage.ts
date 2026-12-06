import {
  type LinkLanguage,
  readLinkLanguage,
} from "@green-goods/shared/modules/agent-reporting/link-language";

/** The pages a chat's links open. */
const REPORTING_PAGES = "/agent/reporting/";

/**
 * The language a chat's link to a reporting page names, or null on any other page, where the
 * parameter means nothing. Read from the address the page loaded at.
 */
export function reportingLinkLanguage(
  location: Pick<Location, "pathname" | "search">
): LinkLanguage | null {
  return location.pathname.startsWith(REPORTING_PAGES) ? readLinkLanguage(location.search) : null;
}
