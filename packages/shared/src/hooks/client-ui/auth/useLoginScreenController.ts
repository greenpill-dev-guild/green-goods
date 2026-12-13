import { useCallback, useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { useLocation } from "react-router-dom";
import { toastService } from "../../../components/Toast/toast.service";
import {
  classifyPasskeyCeremonyContext,
  isPasskeyServerEnabled,
  normalizePasskeyAccountIdentifier,
} from "../../../config/passkeyServer";
import { trackAuthError } from "../../../modules/app/error-categories";
import { getStoredOriginalAccountAddress, getStoredUsername } from "../../../modules/auth/session";
import { isKernel033PasskeyProfile } from "../../../modules/auth/account-profile";
import {
  PilotAccountProofError,
  type PilotAccountPreview,
  type PilotAccountQuote,
} from "../../../modules/auth/pilot-account-enrollment";
import { logger } from "../../../modules/app/logger";
import { useApp } from "../../../providers/App";
import { displayablePasskeyName } from "../../../public-contracts/passkey-directory";
import { copyToClipboard } from "../../../utils/app/clipboard";
import { debugError } from "../../../utils/debug";
import {
  LegacyPasskeyRetryError,
  PasskeyNotFoundError,
} from "../../../workflows/auth-passkey-errors";
import { useInstallGuidance } from "../../app/useInstallGuidance";
import { useAuth } from "../../auth/useAuth";
import { useCodeSignIn } from "../../auth/useCodeSignIn";
import { getAppPasskeyErrorMessage, getBrowserGuidanceLabel } from "./login-screen-messages";

/** `otherWays` offers email and a wallet; `code` is the email code flow. */
export type LoginScreen = "entry" | "username" | "confirmNewAccount" | "otherWays" | "code";

export function useLoginScreenController(routes: { login: string; home: string }) {
  const intl = useIntl();
  const location = useLocation();
  const auth = useAuth();
  const { platform, isMobile, isInstalling, wasInstalled, installedAppEvidence, deferredPrompt } =
    useApp();
  const guidance = useInstallGuidance({
    platform,
    installedAppEvidence,
    wasInstalled,
    deferredPrompt,
    isMobile,
    isInstalling,
  });
  const [loadingState, setLoadingState] = useState<"welcome" | null>(null);
  const [loadingMessage, setLoadingMessage] = useState<string>();
  const [loginError, setLoginError] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [offerOlderPasskey, setOfferOlderPasskey] = useState(false);
  const [screen, setScreen] = useState<LoginScreen>("entry");
  const codeSignIn = useCodeSignIn(auth);
  const pilotInvitation = new URLSearchParams(location.search).get("pilot") === "1";
  let originalAccountAddress: string | null = null;
  try {
    if (!auth.isAuthenticated && auth.loginWithOriginalPasskey)
      originalAccountAddress = getStoredOriginalAccountAddress();
  } catch {
    /* Malformed profile metadata never selects a different account. */
  }
  const [pilotPreview, setPilotPreview] = useState<PilotAccountPreview | null>(null);
  const [pilotQuote, setPilotQuote] = useState<PilotAccountQuote | null>(null);
  const [pilotBusy, setPilotBusy] = useState(false);
  const [pilotError, setPilotError] = useState<string | null>(null);
  const [pilotSkipped, setPilotSkipped] = useState(false);
  const pilotMounted = useRef(true);
  const cancelPilotEnrollment = auth.cancelPilotAccountEnrollment;
  useEffect(() => {
    pilotMounted.current = true;
    return () => {
      pilotMounted.current = false;
      cancelPilotEnrollment?.();
    };
  }, [cancelPilotEnrollment]);
  const canDiscoverPilot =
    pilotInvitation &&
    auth.isAuthenticated &&
    auth.authMode === "passkey" &&
    !isKernel033PasskeyProfile(auth.passkeyAccountProfile) &&
    Boolean(auth.preparePilotAccount);

  const runPilotAction = async (operation: () => Promise<void>) => {
    setPilotBusy(true);
    setPilotError(null);
    try {
      await operation();
    } catch (error) {
      if (!pilotMounted.current) return;
      logger.warn("[Auth] Pilot account review failed", { error });
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      const errorKey =
        error instanceof PilotAccountProofError && error.pending
          ? "pending"
          : message.includes("sponsor") || message.includes("fee ceiling")
            ? "sponsorshipUnavailable"
            : message.includes("quote")
              ? "quoteChanged"
              : "operationFailed";
      setPilotError(intl.formatMessage({ id: `app.login.pilot.${errorKey}` }));
      setPilotQuote(null);
      if (error instanceof PilotAccountProofError)
        setPilotPreview((previous) =>
          previous ? { ...previous, pending: error.pending } : previous
        );
    } finally {
      if (pilotMounted.current) setPilotBusy(false);
    }
  };
  const reviewPilotAccount = () =>
    runPilotAction(async () => {
      if (!auth.preparePilotAccount) throw new Error("Pilot account preparation is unavailable");
      setPilotPreview(await auth.preparePilotAccount());
      setPilotQuote(null);
    });
  const quotePilotProof = () =>
    runPilotAction(async () => {
      if (!auth.quotePilotAccount) throw new Error("Pilot proof quotation is unavailable");
      setPilotQuote(await auth.quotePilotAccount());
    });
  const confirmPilotAccount = () =>
    runPilotAction(async () => {
      if (!auth.confirmPilotAccount) throw new Error("Pilot account selection is unavailable");
      await auth.confirmPilotAccount(pilotQuote?.operationHash);
    });
  const reconcilePilotProof = () =>
    runPilotAction(async () => {
      if (!auth.reconcilePilotAccount) throw new Error("Pilot proof reconciliation is unavailable");
      await auth.reconcilePilotAccount();
    });
  const keepOriginalAccount = () => {
    auth.cancelPilotAccountEnrollment?.();
    setPilotSkipped(true);
    setPilotPreview(null);
    setPilotQuote(null);
  };
  const recoveryAttemptNameRef = useRef<string | null>(null);
  const checkingNameRef = useRef(false);
  // The not-found error the new-account question answers. The machine keeps holding it, so a
  // re-run of the error effect (a language change) must leave the question, not show the error.
  const askedAboutErrorRef = useRef<unknown>(null);
  // Whether the attempt in flight creates an account: a prompt that closes then made none.
  const creatingRef = useRef(false);
  const passkeyServerEnabled = isPasskeyServerEnabled();

  useEffect(() => {
    if (!auth.isAuthenticated) return;
    checkingNameRef.current = false;
    const attempted = recoveryAttemptNameRef.current;
    recoveryAttemptNameRef.current = null;
    if (
      !attempted ||
      !auth.userName ||
      normalizePasskeyAccountIdentifier(auth.userName) ===
        normalizePasskeyAccountIdentifier(attempted)
    ) {
      return;
    }
    toastService.show({
      status: "info",
      title: intl.formatMessage({
        id: "app.login.toast.fallbackAccountTitle",
        defaultMessage: "Signed in with this device's passkey",
      }),
      description: intl.formatMessage(
        {
          id: "app.login.toast.fallbackAccountDescription",
          defaultMessage:
            "No passkey matched “{requested}”, so you're signed in as {actual}, the account saved on this device.",
        },
        { requested: attempted, actual: auth.userName }
      ),
    });
  }, [auth.isAuthenticated, auth.userName, intl]);

  const showPasskeyFailure = useCallback(
    (error: unknown) => {
      if (error === askedAboutErrorRef.current) return;
      setLoadingState(null);
      setLoadingMessage(undefined);
      const legacyRetry = error instanceof LegacyPasskeyRetryError;
      setOfferOlderPasskey(legacyRetry);
      const wasCheckingName = checkingNameRef.current;
      checkingNameRef.current = false;
      if (wasCheckingName && error instanceof PasskeyNotFoundError && error.scope === "name") {
        askedAboutErrorRef.current = error;
        setLoginError(null);
        setScreen("confirmNewAccount");
        return;
      }
      setScreen((current) => (current === "confirmNewAccount" ? "username" : current));
      const recovering = !creatingRef.current && recoveryAttemptNameRef.current !== null;
      setLoginError(
        getAppPasskeyErrorMessage(error, intl, { creating: creatingRef.current, recovering })
      );
    },
    [intl]
  );

  useEffect(() => {
    if (auth.error && !auth.isAuthenticating && !auth.openfortMethod) {
      showPasskeyFailure(auth.error);
    }
  }, [auth.error, auth.isAuthenticating, auth.openfortMethod, showPasskeyFailure]);

  // A failed wallet sign-in points the member to a passkey. Declared after the effect
  // above, so a passkey error the machine still holds does not cover the newer failure.
  useEffect(() => {
    if (!auth.walletConnectFailure || auth.isAuthenticating) return;
    setLoginError(
      auth.walletConnectFailure === "timeout"
        ? intl.formatMessage({
            id: "app.login.error.walletNotOpened",
            defaultMessage: "Your wallet app didn't open. Try again, or sign in with a passkey.",
          })
        : intl.formatMessage({
            id: "app.login.error.walletConnectFailed",
            defaultMessage:
              "We couldn't connect your wallet. Try again, or sign in with a passkey.",
          })
    );
  }, [auth.walletConnectFailure, auth.isAuthenticating, intl]);

  const unsupportedPasskeyContext =
    isMobile && (guidance.scenario === "wrong-browser" || guidance.scenario === "in-app-browser");
  const blockUnsupportedPasskeyCeremony = useCallback(() => {
    const ceremonyContext = classifyPasskeyCeremonyContext();
    if (!unsupportedPasskeyContext && ceremonyContext.supported) return false;
    setLoadingState(null);
    setLoadingMessage(undefined);
    setLoginError(
      intl.formatMessage({
        id: "app.login.error.unsupportedBrowser",
        defaultMessage: "Open Green Goods in the recommended browser.",
      })
    );
    return true;
  }, [intl, unsupportedPasskeyContext]);

  const handleAuthError = (error: unknown, operation: "login" | "recover" | "create") => {
    showPasskeyFailure(error);
    debugError("Authentication failed", error);
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (
      !message.includes("cancel") &&
      !message.includes("abort") &&
      !message.includes("user deny") &&
      !message.includes("not allowed")
    ) {
      trackAuthError(error, {
        source: "Login.handleAuthError",
        userAction: `${operation} with passkey`,
        authMode: "passkey",
        recoverable: true,
        metadata: {
          operation,
          has_stored_credential: auth.hasStoredCredential,
          guidance_scenario: guidance.scenario || "none",
        },
      });
    }
  };

  const begin = (message: string, { creating = false } = {}) => {
    creatingRef.current = creating;
    checkingNameRef.current = false;
    setOfferOlderPasskey(false);
    setLoginError(null);
    setLoadingMessage(message);
    setLoadingState("welcome");
  };
  const loginWithPasskey = async () => {
    if (blockUnsupportedPasskeyCeremony()) return;
    recoveryAttemptNameRef.current = null;
    begin(
      intl.formatMessage({
        id: "app.login.loading.authenticating",
        defaultMessage: "Signing you in...",
      })
    );
    try {
      await auth.loginWithPasskey?.();
    } catch (error) {
      handleAuthError(error, "login");
    }
  };
  const createAccountForName = async (name: string) => {
    recoveryAttemptNameRef.current = null;
    begin(
      intl.formatMessage({
        id: "app.login.loading.creatingPasskey",
        defaultMessage: "Creating your passkey...",
      }),
      { creating: true }
    );
    try {
      // Check again before registering in case the name was claimed after the first lookup.
      if (passkeyServerEnabled) await auth.loginWithPasskey(name, { createIfMissing: true });
      else await auth.createAccount(name);
    } catch (error) {
      handleAuthError(error, "create");
    }
  };
  const continueWithUsername = async () => {
    if (blockUnsupportedPasskeyCeremony()) return;
    const name = username.trim();
    const normalized = normalizePasskeyAccountIdentifier(name);
    if (normalized.length < 3) {
      setLoginError(
        intl.formatMessage({
          id: "app.login.error.usernameTooShort",
          defaultMessage: "Display name must be at least 3 characters.",
        })
      );
      return;
    }
    if (!passkeyServerEnabled) {
      const saved = normalizePasskeyAccountIdentifier(getStoredUsername() ?? "");
      if (auth.hasStoredCredential && saved !== normalized) goTo("confirmNewAccount");
      else await createAccountForName(name);
      return;
    }

    recoveryAttemptNameRef.current = name;
    begin(
      intl.formatMessage({
        id: "app.login.loading.continuing",
        defaultMessage: "Continuing...",
      })
    );
    checkingNameRef.current = true;
    try {
      await auth.loginWithPasskey(name);
    } catch (error) {
      handleAuthError(error, "recover");
    }
  };
  const createNamedAccount = async () => {
    if (blockUnsupportedPasskeyCeremony()) return;
    await createAccountForName(username.trim());
  };
  const loginWithOriginalAccount = async () => {
    if (!originalAccountAddress || blockUnsupportedPasskeyCeremony()) return;
    recoveryAttemptNameRef.current = null;
    begin(
      intl.formatMessage({
        id: "app.login.loading.authenticating",
        defaultMessage: "Signing you in...",
      })
    );
    try {
      await auth.loginWithOriginalPasskey?.();
    } catch (error) {
      handleAuthError(error, "login");
    }
  };
  const retryOlderPasskey = () => {
    if (blockUnsupportedPasskeyCeremony()) return;
    begin(
      intl.formatMessage({
        id: "app.login.loading.authenticating",
        defaultMessage: "Signing you in...",
      })
    );
    auth.retry();
  };
  const walletLogin = () => {
    setLoginError(null);
    recoveryAttemptNameRef.current = null;
    auth.loginWithWallet?.();
  };
  const goTo = (next: LoginScreen) => {
    setLoginError(null);
    setOfferOlderPasskey(false);
    // Leaving the code flow forgets what was typed, so the next person starts from nothing.
    if (next !== "code") codeSignIn.reset();
    checkingNameRef.current = false;
    recoveryAttemptNameRef.current = null;
    if (next === "entry") setUsername("");
    setScreen(next);
  };
  const switchBrowser = useCallback(async () => {
    if (guidance.openInBrowserUrl) {
      window.location.href = guidance.openInBrowserUrl;
      return;
    }
    const success = await copyToClipboard(window.location.href);
    toastService.show(
      success
        ? {
            status: "success",
            title: intl.formatMessage({
              id: "app.login.toast.linkCopied",
              defaultMessage: "Link copied!",
            }),
            description: intl.formatMessage({
              id: "app.login.toast.linkCopiedDescription",
              defaultMessage: "Now open Safari and paste this link to continue.",
            }),
          }
        : {
            status: "error",
            title: intl.formatMessage({
              id: "app.login.toast.copyFailed",
              defaultMessage: "Couldn't copy link",
            }),
            description: intl.formatMessage({
              id: "app.login.toast.copyFailedDescription",
              defaultMessage: "Please copy this URL manually and open it in Safari.",
            }),
          }
    );
  }, [guidance.openInBrowserUrl, intl]);

  const fromLogout = (location.state as { fromLogout?: boolean } | null)?.fromLogout === true;
  const storedName = auth.hasStoredCredential ? getStoredUsername()?.trim() : undefined;
  return {
    auth,
    pilotInvitation,
    originalAccountAddress,
    loginWithOriginalAccount,
    pilotPreview,
    pilotQuote,
    pilotBusy,
    pilotError,
    showPilotEnrollment: canDiscoverPilot && !pilotSkipped,
    reviewPilotAccount,
    quotePilotProof,
    confirmPilotAccount,
    reconcilePilotProof,
    keepOriginalAccount,
    codeSignIn,
    browserGuidanceAction: unsupportedPasskeyContext
      ? { label: getBrowserGuidanceLabel(guidance, platform, intl), onClick: switchBrowser }
      : undefined,
    continueWithUsername,
    createNamedAccount,
    goTo,
    intl,
    isNestedRoute: location.pathname !== routes.login,
    isUsernameValid: normalizePasskeyAccountIdentifier(username).length >= 3,
    loadingMessage,
    loadingState,
    loginError: auth.walletReleaseStalled
      ? intl.formatMessage({
          id: "app.login.walletStalled",
          defaultMessage:
            "The previous wallet request has not ended. Reload to retry, or sign in with a passkey.",
        })
      : loginError,
    loginWithPasskey,
    olderPasskeyAction: offerOlderPasskey
      ? {
          label: intl.formatMessage({
            id: "app.login.button.tryOlderPasskey",
            defaultMessage: "Try Older Passkey",
          }),
          onClick: retryOlderPasskey,
        }
      : undefined,
    passkeyServerEnabled,
    personalizedLabel: storedName
      ? intl.formatMessage(
          { id: "app.login.button.continueAs", defaultMessage: "Continue as {name}" },
          { name: storedName }
        )
      : undefined,
    /** The account already saved on this phone, when it has a name a person chose. */
    savedAccountName: displayablePasskeyName(storedName) ?? undefined,
    redirectTo: fromLogout
      ? routes.home
      : new URLSearchParams(location.search).get("redirectTo") || routes.home,
    screen,
    setUsername: (value: string) => {
      if (offerOlderPasskey) {
        setOfferOlderPasskey(false);
        setLoginError(null);
      }
      setUsername(value);
    },
    username,
    walletLogin,
  };
}
