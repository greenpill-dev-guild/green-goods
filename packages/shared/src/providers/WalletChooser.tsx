import { asHexAddress } from "../modules/auth/passkey-profile-storage";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState, useEffectEvent, useId } from "react";
import { useIntl } from "react-intl";
import { useConnectors } from "wagmi";
import { Button } from "../components/Button";
import { wallets, type WalletRuntime } from "../config/reown";
import { useTimeout } from "../hooks/utils/useTimeout";
import type { WalletConnectEvent } from "../modules/app/authWalletConnectAnalytics";
import { useAuthActions } from "./Auth";

type Wallet = (typeof wallets)[number];
type Props = {
  runtime: WalletRuntime;
  profile: boolean;
  current: () => boolean;
  close: () => void;
  report: (event: WalletConnectEvent) => void;
};

export function WalletChooser({ runtime, profile, current, close, report }: Props) {
  const { formatMessage: t } = useIntl();
  const { loginWithConnectedWallet, signOut } = useAuthActions();
  const connectors = useConnectors();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [error, setError] = useState(false);
  const [pending, setPending] = useState<{ name: string; wallet?: Wallet }>();
  const [uri, setUri] = useState("");
  const lastUri = useRef<string | undefined>(undefined);
  const unavailable = useRef(false);
  const chosen = useRef<Wallet | null>(null);
  const active = useRef(false);
  const { set, clear } = useTimeout();
  const mobile =
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent));
  const { kit } = runtime;
  const injected = connectors.filter(
    (c) => c.type === "injected" && c.id !== "injected" && c.id !== "xyz.openfort"
  );
  const live = () => active.current && current();
  const fail = () => {
    if (!live()) return;
    active.current = false;
    clear();
    setError(true);
    report({ type: "failed", reason: "connect_error" });
  };
  const finish = (value: ReturnType<WalletRuntime["connectedWallet"]>) => {
    const address = asHexAddress(value);
    if (!live()) return;
    if (!address || !loginWithConnectedWallet?.(address)) return fail();
    active.current = false;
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
    return () => element?.close();
  }, []);
  const update = useEffectEvent(() => {
    const { wcUri, wcError } = kit.getWalletConnectUri();
    if (wcError && chosen.current) return fail();
    if (!wcUri || !wcUri.startsWith("wc:") || wcUri === lastUri.current) return;
    lastUri.current = wcUri;
    setUri(wcUri);
    if (chosen.current && live()) {
      clear();
      if (mobile) void launch(chosen.current);
    }
  });
  useEffect(() => {
    if (profile) return;
    const controller = new AbortController();
    const unsubscribe = kit.subscribeWalletConnectUri(update);
    void prepare(controller.signal);
    return () => {
      controller.abort();
      active.current = false;
      unsubscribe();
      kit.resetWalletConnectUri();
      kit.resetConnectingWallet();
    };
  }, [kit, profile]);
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
      set(fail, 15000);
      return;
    }
    if (mobile) void launch(wallet);
  };
  const cancel = () => {
    if (active.current) report({ type: "failed", reason: "cancelled" });
    active.current = false;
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
          <p role="alert">{t({ id: "app.login.error.walletConnectFailed" })}</p>
        ) : pending ? (
          pending.wallet && uri ? (
            mobile ? (
              <Button
                onClick={() => {
                  if (pending.wallet) void launch(pending.wallet);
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
