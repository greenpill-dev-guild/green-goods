import { Button } from "@green-goods/shared/components/Button";
import {
  RiAlertLine,
  RiDeleteBinLine,
  RiKey2Line,
  RiRefreshLine,
  RiWallet3Line,
} from "@remixicon/react";
import { Component, type ErrorInfo, type ReactNode, StrictMode } from "react";
import { AdminLoadingScreen } from "@/components/AdminLoadingScreen";
import { ConnectPrompt } from "@/components/Layout/ConnectPrompt";
import { SignInSlots } from "@/components/SignInSlots";

import { BOOT_COPY, type BootLocale, resolveBootLocale } from "./bootCopy";

/** Layout that stands even when the stylesheet failed to arrive. */
const SHELL_STYLE = {
  minHeight: "100vh",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  padding: "1.5rem",
  textAlign: "center",
} as const;

/** The first frame: mounted synchronously before any optional service starts. */
export function BootShell({ locale = resolveBootLocale() }: { locale?: BootLocale }) {
  const copy = BOOT_COPY[locale];
  return <AdminLoadingScreen label={copy.loading} locale={locale} />;
}

/**
 * Provider-free entry to the passkey and wallet sign-in paths. It fills the same slots as
 * the Hub's sign-in with the same two actions, so the workspace takes over without the
 * screen changing; the copy matches the locale catalogs' `app.login.button.*` strings.
 */
export function BootConnect({
  locale = resolveBootLocale(),
  onConnect,
  onPasskey,
  onOtherWays,
}: {
  locale?: BootLocale;
  onConnect: () => void;
  onPasskey: () => void;
  /** With email sign-in on, the second slot opens the other ways (email, a wallet) instead. */
  onOtherWays?: () => void;
}) {
  const copy = BOOT_COPY[locale];
  return (
    <main id="main-content">
      <ConnectPrompt
        title={copy.connectTitle}
        description={onOtherWays ? copy.connectDescriptionWithEmail : copy.connectDescription}
        lang={locale}
        action={
          <SignInSlots
            slotOne={
              <Button
                className="w-full"
                type="button"
                emphasis="primary"
                size="lg"
                leadingIcon={<RiKey2Line className="h-[18px] w-[18px]" aria-hidden="true" />}
                onClick={onPasskey}
                data-hub-entry="passkey"
                data-testid="passkey-start-button"
              >
                <span className="min-w-0 truncate">{copy.passkey}</span>
              </Button>
            }
            slotTwo={
              onOtherWays ? (
                <Button
                  className="w-full"
                  type="button"
                  emphasis="secondary"
                  size="lg"
                  onClick={onOtherWays}
                  data-hub-entry="otherWays"
                  data-testid="other-ways-button"
                >
                  {copy.otherWays}
                </Button>
              ) : (
                <Button
                  className="w-full"
                  type="button"
                  emphasis="secondary"
                  size="lg"
                  leadingIcon={<RiWallet3Line className="h-[18px] w-[18px]" aria-hidden="true" />}
                  onClick={onConnect}
                  data-hub-entry="wallet"
                  data-testid="connect-wallet-button"
                >
                  {copy.connect}
                </Button>
              )
            }
          />
        }
      />
    </main>
  );
}

export interface BootRecoveryProps {
  error: unknown;
  onReload: () => void;
  onReset: () => void;
}

function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/** The actionable failure state: what happened, reload, and a cache reset. */
export function BootRecovery({ error, onReload, onReset }: BootRecoveryProps) {
  const locale = resolveBootLocale();
  const copy = BOOT_COPY[locale];
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center bg-bg-weak px-6 text-center"
      style={SHELL_STYLE}
      lang={locale}
      role="alert"
      data-component="AdminBootRecovery"
      data-state="failed"
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-warning-lighter">
        <RiAlertLine className="h-7 w-7 text-warning-dark" aria-hidden />
      </div>
      <h1 className="mt-5 type-title-lg font-semibold text-text-strong">{copy.failedTitle}</h1>
      <p className="mb-6 mt-2 max-w-sm type-body text-text-sub">{copy.failedBody}</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          type="button"
          emphasis="primary"
          size="sm"
          leadingIcon={<RiRefreshLine className="h-[18px] w-[18px]" aria-hidden="true" />}
          onClick={onReload}
        >
          {copy.reload}
        </Button>
        <Button
          type="button"
          emphasis="secondary"
          size="sm"
          leadingIcon={<RiDeleteBinLine className="h-[18px] w-[18px]" aria-hidden="true" />}
          onClick={onReset}
        >
          {copy.reset}
        </Button>
      </div>
      <details className="mt-6 max-w-lg text-left type-meta text-text-sub">
        <summary className="cursor-pointer">{copy.details}</summary>
        <pre
          className="mt-2 whitespace-pre-wrap break-words rounded-[var(--m3-shape-sm)] bg-bg-white p-3"
          data-testid="admin-boot-error"
        >
          {describeError(error)}
        </pre>
      </details>
    </div>
  );
}

export interface BootErrorBoundaryProps {
  children: ReactNode;
  fallback: (error: Error) => ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
}

/**
 * The outermost boundary. The application tree carries its own boundary
 * inside the query provider; this one catches a provider itself throwing
 * during the first render, which no inner boundary can see.
 */
export class BootErrorBoundary extends Component<BootErrorBoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info);
  }

  render() {
    if (this.state.error) return this.props.fallback(this.state.error);
    return this.props.children;
  }
}

/** The workspace and its boundary load together after the guest screen. */
export function renderWorkspace(
  content: ReactNode,
  fallback: BootErrorBoundaryProps["fallback"],
  onError: BootErrorBoundaryProps["onError"]
) {
  return (
    <StrictMode>
      <BootErrorBoundary fallback={fallback} onError={onError}>
        {content}
      </BootErrorBoundary>
    </StrictMode>
  );
}
