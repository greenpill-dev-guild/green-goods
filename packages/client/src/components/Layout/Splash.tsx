import { Button } from "@green-goods/shared/components/Button";
import { TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";
import { APP_NAME } from "@green-goods/shared/config/app";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { type ChangeEvent, type FC, useEffect, useRef } from "react";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";

import { SplashScaffold } from "./SplashScaffold";
import { pwaStatusStyles } from "@/components/Pwa/statusStyles";

export type LoadingState = "welcome" | "joining-garden" | "default";

interface SecondaryActionConfig {
  label: string;
  onSelect: () => void;
  isDisabled?: boolean;
}

interface TertiaryActionConfig {
  label: string;
  href?: string;
  onClick?: () => void;
}

interface UsernameInputConfig {
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  label?: string;
  placeholder?: string;
  onCancel?: () => void;
  minLength?: number;
  autoComplete?: string;
  /** The keyboard a phone shows: an email address, a number, or a code. Defaults to text. */
  type?: "text" | "email";
  inputMode?: "text" | "email" | "numeric";
}

interface SplashProps {
  login?: () => void;
  isLoggingIn?: boolean;
  isLoginDisabled?: boolean;
  buttonLabel?: string;
  /**
   * Full untruncated primary label (e.g. the complete stored username) exposed
   * as the button's hover/tooltip title when the pill truncates.
   */
  buttonTitle?: string;
  loadingState?: LoadingState;
  message?: string;
  errorMessage?: string | null;
  /**
   * Info/helper copy for the shared message zone (input hints, explainers).
   * The error always wins the zone; info returns when the error clears.
   */
  infoMessage?: string;
  /**
   * Moves focus to the info line when it shows, for a screen that opens on a question after an
   * async step: a screen reader reads the question, Enter does nothing there, and Tab reaches
   * the actions. Without it the pressed button unmounts and focus falls to the page.
   */
  focusInfo?: boolean;
  /** Entry screens only — ignored (not rendered) when usernameInput is set. */
  secondaryAction?: SecondaryActionConfig;
  tertiaryAction?: TertiaryActionConfig;
  secondaryTertiaryAction?: TertiaryActionConfig;
  usernameInput?: UsernameInputConfig;
}

/**
 * Slot assignment is screen-shaped, not state-shaped:
 *   entry screens (no usernameInput): slot 1 = primary · slot 2 = secondary
 *   form screens (usernameInput set): slot 1 = input   · slot 2 = primary
 * The primary moves between slots only on deliberate navigation; within a
 * screen every async change (error, loading) keeps all geometry fixed.
 */
export const Splash: FC<SplashProps> = ({
  login,
  isLoggingIn = false,
  isLoginDisabled = false,
  buttonLabel = "Login",
  buttonTitle,
  loadingState,
  message,
  errorMessage,
  infoMessage,
  focusInfo = false,
  secondaryAction,
  tertiaryAction,
  secondaryTertiaryAction,
  usernameInput,
}) => {
  const intl = useIntl();
  const stateMessages = {
    welcome: "Welcome",
    "joining-garden": "Joining garden...",
    default: "Loading...",
  };

  const displayMessage = loadingState ? message || stateMessages[loadingState] : APP_NAME;
  // Passkey attempts set loadingState; wallet attempts only flip isLoggingIn
  // (the Openfort modal carries its own progress UI, so the primary stays a
  // plain disabled button there).
  const busy = Boolean(loadingState) || isLoggingIn;
  const usernameInputId = "login-username";
  const infoMessageId = "login-username-hint";
  const errorMessageId = "login-error-message";
  const showError = Boolean(errorMessage) && !loadingState;
  const showInfo = Boolean(infoMessage) && !showError && !loadingState;
  const infoRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focusInfo && showInfo) infoRef.current?.focus();
  }, [focusInfo, showInfo]);
  const usernameDescription = [
    showInfo ? infoMessageId : null,
    showError && usernameInput ? errorMessageId : null,
  ]
    .filter(Boolean)
    .join(" ");
  // Keeps the shared press morph (border-radius, transform) in the transition
  // list while the reserve pattern fades the slot's opacity.
  const effectsTransition =
    "transition-[opacity,color,border-color,background-color,box-shadow,border-radius,transform] duration-[var(--spring-effects-fast-duration)] ease-[var(--spring-effects-fast-easing)]";
  const tertiaryClassName = cn(
    effectsTransition,
    "whitespace-nowrap",
    !busy ? "opacity-100" : "opacity-0 pointer-events-none"
  );

  const renderTertiaryAction = (action: TertiaryActionConfig) =>
    action.onClick ? (
      <Button
        type="button"
        emphasis="tertiary"
        size="compact"
        onClick={action.onClick}
        className={tertiaryClassName}
        tabIndex={!busy ? 0 : -1}
        aria-hidden={busy}
        disabled={busy}
      >
        <span>{action.label}</span>
      </Button>
    ) : (
      <Button asChild emphasis="tertiary" size="compact" className={tertiaryClassName}>
        <Link to={action.href || "#"} viewTransition tabIndex={!busy ? 0 : -1} aria-hidden={busy}>
          <span>{action.label}</span>
        </Link>
      </Button>
    );

  const inputElement = usernameInput ? (
    <>
      {/* Visible per-field labels left the slot heights uneven, so the label is
          screen-reader-only; the visible instruction for the field lives in the
          shared message zone (aria-describedby). */}
      <label htmlFor={usernameInputId} className="sr-only">
        {usernameInput.label ||
          intl.formatMessage({
            id: "app.login.username.label",
            defaultMessage: "Username or ENS handle",
          })}
      </label>
      <TextInput
        id={usernameInputId}
        type={usernameInput.type ?? "text"}
        inputMode={usernameInput.inputMode}
        value={usernameInput.value ?? ""}
        onChange={usernameInput.onChange ?? (() => {})}
        placeholder={usernameInput.placeholder || "Choose a username"}
        minLength={usernameInput.minLength}
        autoComplete={usernameInput.autoComplete || "username"}
        aria-describedby={usernameDescription || undefined}
        aria-invalid={Boolean(errorMessage)}
        data-testid="username-input"
        className="px-4 text-center"
        disabled={busy}
        onKeyDown={(e) => {
          if (e.key === "Enter" && login && !isLoginDisabled && !busy) {
            login();
          }
          if (e.key === "Escape" && usernameInput.onCancel) {
            usernameInput.onCancel();
          }
        }}
      />
    </>
  ) : null;

  const primaryButton = login ? (
    <Button
      type="button"
      onClick={login}
      loading={Boolean(loadingState)}
      disabled={isLoggingIn || isLoginDisabled}
      className={cn("w-full", effectsTransition)}
      data-testid="login-button"
      title={buttonTitle}
    >
      <span className="min-w-0 truncate">{buttonLabel}</span>
    </Button>
  ) : null;

  // Secondary renders only on entry screens; the reserve pattern (opacity +
  // tabIndex + aria-hidden) keeps the slot stable when no action is offered.
  // The label sits in a span, as the primary's does: opening a form turns this
  // button into the primary, and React cannot remove a bare text node that
  // page translation has already swapped for its own.
  const secondaryButton = usernameInput ? null : (
    <Button
      type="button"
      emphasis="secondary"
      onClick={secondaryAction?.onSelect}
      disabled={!secondaryAction || secondaryAction.isDisabled || busy}
      data-testid="secondary-action-button"
      className={cn(
        "w-full",
        effectsTransition,
        secondaryAction && !secondaryAction.isDisabled && !busy
          ? "opacity-100"
          : "opacity-0 pointer-events-none"
      )}
      aria-hidden={!secondaryAction}
      tabIndex={secondaryAction ? 0 : -1}
    >
      <span>{secondaryAction?.label || "Login with wallet"}</span>
    </Button>
  );

  return (
    <SplashScaffold
      breathe={!!loadingState}
      title={displayMessage}
      // A loading message is a sentence; the app's name is the wordmark.
      titleVoice={loadingState ? "status" : "name"}
      slotOne={usernameInput ? inputElement : primaryButton}
      slotTwo={usernameInput ? primaryButton : secondaryButton}
      messageLabel={intl.formatMessage({
        id: "app.login.messages",
        defaultMessage: "Sign-in messages",
      })}
      message={
        <>
          {/* ERROR — the zone's only live region. Always mounted and toggled via
              `visibility` (not conditional render): the reveal still animates,
              the hidden state drops out of the accessibility tree, and a stable
              live region announces reliably. Absolutely positioned so its
              hidden box never displaces the info node below.
              Inline styles are a deliberate Rule 16 (shared Alert) exception:
              Alert's mandatory icon + p-4 + text-sm overflows this fixed-height
              zone with worst-case es/pt copy, and its role remounts alert↔status,
              which breaks the stable-live-region design. */}
          <div
            id={errorMessageId}
            role="alert"
            aria-live="polite"
            className={cn(
              "absolute inset-x-0 top-0 w-full transition-[opacity,transform,visibility] duration-[var(--spring-effects-fast-duration)] ease-[var(--spring-effects-fast-easing)]",
              showError
                ? "visible opacity-100 translate-y-0"
                : "invisible opacity-0 -translate-y-2 pointer-events-none"
            )}
          >
            <div className="flex w-full items-start gap-2 rounded-lg border border-error-light bg-error-lighter p-3 text-sm text-error-dark">
              <span className="font-semibold shrink-0">
                {intl.formatMessage({
                  id: "app.login.splash.errorPrefix",
                  defaultMessage: "Error:",
                })}
              </span>
              <span>{errorMessage || " "}</span>
            </div>
          </div>

          {/* INFO — plain content, never announced. Hidden whenever the error
              owns the zone. */}
          {showInfo && (
            <p
              ref={infoRef}
              id={infoMessageId}
              data-testid="info-message"
              tabIndex={focusInfo ? -1 : undefined}
              className={cn(
                "w-full rounded-lg border px-4 py-3 text-xs text-text-sub-600 text-center outline-none",
                pwaStatusStyles.primary.surface,
                pwaStatusStyles.primary.border
              )}
            >
              {infoMessage}
            </p>
          )}
        </>
      }
      tertiary={
        tertiaryAction ? (
          <div className="flex items-center justify-center gap-4">
            {renderTertiaryAction(tertiaryAction)}
            {secondaryTertiaryAction ? renderTertiaryAction(secondaryTertiaryAction) : null}
          </div>
        ) : (
          <span className="text-xs text-transparent"> </span>
        )
      }
    />
  );
};
