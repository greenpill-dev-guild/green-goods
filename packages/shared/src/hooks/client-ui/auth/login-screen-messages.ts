import type { IntlShape } from "react-intl";
import type { Platform } from "../../../utils/app/pwa";
import { isPasskeyCredentialUnavailableError } from "../../../utils/errors/tx-error-classifier";
import { LegacyPasskeyRetryError } from "../../../workflows/auth-passkey-errors";
import type { InstallGuidance } from "../../app/useInstallGuidance";
import { getFriendlyLoginErrorMessage } from "../../auth/login-error-message";
export { getFriendlyLoginErrorMessage } from "../../auth/login-error-message";

export function getBrowserGuidanceLabel(
  guidance: InstallGuidance,
  platform: Platform,
  intl: IntlShape
): string {
  if (guidance.scenario === "in-app-browser") {
    return platform === "android" && guidance.openInBrowserUrl
      ? intl.formatMessage({
          id: "app.login.guidance.openInChrome",
          defaultMessage: "Open in Chrome for the best experience",
        })
      : intl.formatMessage({
          id: "app.login.guidance.copyLinkSafari",
          defaultMessage: "Copy this link and open it in Safari",
        });
  }
  return platform === "ios"
    ? intl.formatMessage({
        id: "app.login.guidance.openInSafari",
        defaultMessage: "For the best experience, open in Safari",
      })
    : intl.formatMessage({
        id: "app.login.guidance.openInChrome",
        defaultMessage: "Open in Chrome for the best experience",
      });
}

export function getAppPasskeyErrorMessage(
  error: unknown,
  intl: IntlShape,
  { creating, recovering }: { creating: boolean; recovering: boolean }
): string {
  if (error instanceof LegacyPasskeyRetryError) {
    return intl.formatMessage({
      id: "app.login.recovery.olderPasskeyHelp",
      defaultMessage: "If you signed up on an older Green Goods site, try that passkey.",
    });
  }
  if (recovering && isPasskeyCredentialUnavailableError(error)) {
    return intl.formatMessage({
      id: "app.login.recovery.trySavedPasskey",
      defaultMessage: "Try the device or password manager where you saved your passkey.",
    });
  }
  return getFriendlyLoginErrorMessage(error, intl, { creating });
}
