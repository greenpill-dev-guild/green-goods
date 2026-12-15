import { asHexAddress } from "../modules/auth/passkey-profile-storage";
import { QRCodeSVG } from "qrcode.react";
import { useContext, useEffect, useMemo, useRef, useState, useEffectEvent, useId } from "react";
import { IntlContext } from "react-intl";
import { useConnectors } from "wagmi";
import { Button } from "../components/Button";
import { wallets, type WalletRuntime } from "../config/reown";
import { useDocumentEvent } from "../hooks/utils/useEventListener";
import { useTimeout } from "../hooks/utils/useTimeout";
import type { WalletConnectEvent } from "../modules/app/authWalletConnectAnalytics";
import {
  createWalletChooserFallbackFormatter,
  type WalletChooserMessageId,
} from "../modules/app/locale-messages";
import { useAuthActions } from "./Auth";

/** Matches Reown's CoreHelperUtil.isPairingExpired 10-second safety margin. */
const PAIRING_EXPIRY_BUFFER_MS = 10_000;

type Wallet = (typeof wallets)[number];
type Props = {
  runtime: WalletRuntime;
  profile: boolean;
  current: () => boolean;
  close: () => void;
  report: (event: WalletConnectEvent) => void;
};

export function WalletChooser({ runtime, profile, current, close, report }: Props) {
  const intl = useContext(IntlContext);
  const fallback = useMemo(() => (intl ? null : createWalletChooserFallbackFormatter()), [intl]);
  const t = ({ id }: { id: WalletChooserMessageId }, values?: Record<string, string>) =>
    intl
      ? intl.formatMessage({ id }, values)
      : (fallback ?? createWalletChooserFallbackFormatter())(id, values);
  const { loginWithConnectedWallet, signOut } = useAuthActions();
  const connectors = useConnectors();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [error, setError] = useState(false);
  const [pending, setPending] = useState<{ name: string; wallet?: Wallet }>();
  const [uri, setUri] = useState("");
  const [attempt, setAttempt] = useState(0);
  const lastUri = useRef<string | undefined>(undefined);
  const uriExpiry = useRef<number | undefined>(undefined);
  const unavailable = useRef(false);
  const chosen = useRef<Wallet | null>(null);
  const autoLaunch = useRef(false);
  const active = useRef(false);
  const { set, clear } = useTimeout();
  const { set: setExpiry, clear: clearExpiry } = useTimeout();
  const mobile =
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent));
  const { kit } = runtime;
  const injected = connectors.filter(
    (c) => c.type === "injected" && c.id !== "injected" && c.id !== "xyz.openfort"
  );
  const live = () => active.current && current();
  const isPairingExpired = () =>
    uriExpiry.current !== undefined && uriExpiry.current - Date.now() <= PAIRING_EXPIRY_BUFFER_MS;
  const fail = () => {
    if (!live()) return;
    active.current = false;
    autoLaunch.current = false;
    clear();
    clearExpiry();
    setError(true);
    report({ type: "failed", reason: "connect_error" });
  };
  const finish = (value: ReturnType<WalletRuntime["connectedWallet"]>) => {
    const address = asHexAddress(value);
    if (!live()) return;
    if (!address || !loginWithConnectedWallet?.(address)) return fail();
    active.current = false;
    autoLaunch.current = false;
    clear();
    clearExpiry();
    close();
  };
  const launch = (wallet: Wallet) =>
    kit
      .connectWallet(
        {
          id: wallet.id,
          name: wallet.name,
          imageUrl: "",
          isInjected: false,
          isRecent: false,
          connectors: [],
          walletInfo: { deepLink: wallet.link },
        },
        "eip155"
      )
      .catch(fail);
  const refreshPairing = useEffectEvent((shouldAutoLaunch: boolean) => {
    if (profile || !current() || error) return;
    clearExpiry();
    lastUri.current = undefined;
    uriExpiry.current = undefined;
    unavailable.current = false;
    autoLaunch.current = shouldAutoLaunch;
    setUri("");
    if (chosen.current && live()) set(fail, 15000);
    setAttempt((count) => count + 1);
  });
  const prepare = useEffectEvent(async (signal: AbortSignal) => {
    try {
      await runtime.ready();
      if (signal.aborted || !current()) return;
      // Reown resolves the pairing promise after approval. Its URI event arrives earlier.
      await kit.prefetchWalletConnectUri();
      if (!signal.aborted && chosen.current && live()) finish(runtime.connectedWallet());
    } catch {
      if (!signal.aborted) {
        unavailable.current = true;
        if (chosen.current) fail();
      }
    }
  });
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      active.current = false;
      element?.close();
    };
  }, []);
  const update = useEffectEvent(() => {
    const { wcUri, wcError, wcPairingExpiry } = kit.getWalletConnectUri();
    if (wcError && chosen.current) return fail();
    if (!wcUri || !wcUri.startsWith("wc:")) return;
    if (wcPairingExpiry !== undefined && wcPairingExpiry - Date.now() <= PAIRING_EXPIRY_BUFFER_MS) {
      return;
    }
    uriExpiry.current = wcPairingExpiry;
    if (wcUri === lastUri.current) return;
    lastUri.current = wcUri;
    setUri(wcUri);
    clearExpiry();
    if (wcPairingExpiry !== undefined) {
      setExpiry(
        () => refreshPairing(false),
        Math.max(0, wcPairingExpiry - Date.now() - PAIRING_EXPIRY_BUFFER_MS)
      );
    }
    if (chosen.current && live()) {
      clear();
      if (mobile && autoLaunch.current) {
        autoLaunch.current = false;
        void launch(chosen.current);
      }
    }
  });
  useDocumentEvent("visibilitychange", () => {
    if (
      !profile &&
      document.visibilityState === "visible" &&
      lastUri.current &&
      isPairingExpired()
    ) {
      refreshPairing(false);
    }
  });
  useEffect(() => {
    if (profile) return;
    const controller = new AbortController();
    const unsubscribe = kit.subscribeWalletConnectUri(update);
    void prepare(controller.signal);
    return () => {
      controller.abort();
      unsubscribe();
      kit.resetWalletConnectUri();
      kit.resetConnectingWallet();
    };
  }, [kit, profile, attempt]);
  const select = (name: string, wallet?: Wallet, connector?: (typeof connectors)[number]) => {
    if (active.current || !current()) return;
    active.current = true;
    setPending({ name, wallet: connector ? undefined : wallet });
    report({
      type: "selected",
      wallet: wallet?.analytics ?? "other",
      platform: connector ? "browser" : mobile ? "mobile" : "qrcode",
    });
    if (connector) {
      void runtime.connectBrowser(connector).then(finish, fail);
      return;
    }
    if (!wallet || unavailable.current) return fail();
    chosen.current = wallet;
    if (!lastUri.current) {
      autoLaunch.current = mobile;
      set(fail, 15000);
      return;
    }
    if (isPairingExpired()) {
      refreshPairing(mobile);
      return;
    }
    if (mobile) {
      autoLaunch.current = false;
      void launch(wallet);
    }
  };
  const openSelectedWallet = (wallet: Wallet) => {
    if (!live()) return;
    if (!lastUri.current || isPairingExpired()) {
      refreshPairing(true);
      return;
    }
    void launch(wallet);
  };
  const retry = () => {
    clear();
    clearExpiry();
    active.current = false;
    chosen.current = null;
    autoLaunch.current = false;
    unavailable.current = false;
    lastUri.current = undefined;
    uriExpiry.current = undefined;
    setError(false);
    setPending(undefined);
    setUri("");
    setAttempt((count) => count + 1);
  };
  const cancel = () => {
    if (active.current) report({ type: "failed", reason: "cancelled" });
    active.current = false;
    autoLaunch.current = false;
    clear();
    clearExpiry();
    close();
  };
  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
      className="m-auto w-80 max-w-[calc(100vw-2rem)] rounded-xl bg-bg-white-0 p-6 text-text-main shadow-[var(--m3-elevation-2,var(--shadow-float))] backdrop:bg-[var(--admin-modal-scrim,var(--color-scrim))]"
    >
      <div className="flex flex-col gap-3 text-center">
        <h2 id={title} className="type-title-md">
          {t({ id: profile ? "app.account.signOut" : "app.wallet.connect.title" })}
        </h2>
        {profile ? (
          <Button
            onClick={() => {
              close();
              void signOut();
            }}
          >
            {t({ id: "app.account.signOut" })}
          </Button>
        ) : error ? (
          <>
            <p role="alert">{t({ id: "app.login.error.walletConnectFailed" })}</p>
            <Button onClick={retry}>{t({ id: "app.common.tryAgain" })}</Button>
          </>
        ) : pending ? (
          pending.wallet && uri ? (
            mobile ? (
              <Button
                onClick={() => {
                  if (pending.wallet) openSelectedWallet(pending.wallet);
                }}
              >
                {t({ id: "app.wallet.pairing.open" }, { wallet: pending.name })}
              </Button>
            ) : (
              <>
                <p>{t({ id: "app.wallet.pairing.scan" }, { wallet: pending.name })}</p>
                <div className="mx-auto bg-static-white p-3">
                  <QRCodeSVG value={uri} size={216} />
                </div>
              </>
            )
          ) : (
            <p role="status">{t({ id: "app.wallet.pairing.title" }, { wallet: pending.name })}</p>
          )
        ) : (
          <>
            {wallets.map((w) => (
              <Button
                emphasis="secondary"
                key={w.id}
                onClick={() =>
                  select(
                    w.name,
                    w,
                    injected.find((c) => c.id === w.id)
                  )
                }
              >
                {w.name}
              </Button>
            ))}
            {injected
              .filter((c) => !wallets.some((w) => w.id === c.id))
              .map((c) => (
                <Button
                  key={c.uid}
                  emphasis="secondary"
                  onClick={() => select(c.name, undefined, c)}
                >
                  {c.name}
                </Button>
              ))}
          </>
        )}
        <Button emphasis="tertiary" onClick={cancel}>
          {t({ id: error || !pending ? "app.common.close" : "app.common.cancel" })}
        </Button>
      </div>
    </dialog>
  );
}
