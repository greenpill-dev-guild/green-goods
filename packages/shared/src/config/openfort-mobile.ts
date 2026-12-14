import { type Config, getConnection, watchConnection } from "@wagmi/core";
import type EthereumProvider from "@walletconnect/ethereum-provider";
import { hexToString, isHex } from "viem";
import { parseSiweMessage } from "viem/siwe";

// Never take an app URL from a wallet announcement or from the relay.
export function androidWalletUrl(id: string) {
  if (!/Android/i.test(window.navigator.userAgent)) return;
  if (id === "io.rabby") return "rabby://wc";
  if (id === "me.rainbow") return "rainbow://wc";
}

// An app switch hides the page. Give the relay time to deliver the answer on
// return before offering a manual retry, and never bounce the user back twice.
export function openAndroidWallet(link: string, showRecovery: () => () => void) {
  let opened = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hide: (() => void) | undefined;
  const clear = () => {
    clearTimeout(timer);
    hide?.();
    hide = undefined;
  };
  const onVisibility = () => {
    clear();
    if (document.hidden) return;
    const returning = opened;
    timer = setTimeout(
      () => {
        if (!document.hidden) hide = showRecovery();
      },
      returning ? 10_000 : 1_500
    );
    if (returning) return;
    opened = true;
    try {
      window.location.assign(link);
    } catch {
      // Chrome may require a fresh tap. The recovery link uses the same request.
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  onVisibility();
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    clear();
  };
}

type SentRequest = {
  topic: string;
  id: number;
  request: { method: string; params: unknown };
};

function matchesSignIn(request: SentRequest["request"], address: string, nonce: string) {
  if (request.method !== "personal_sign" || !Array.isArray(request.params)) return false;
  const [message, signer] = request.params;
  if (!isHex(message) || typeof signer !== "string" || signer.toLowerCase() !== address)
    return false;
  try {
    const siwe = parseSiweMessage(hexToString(message));
    return (
      siwe.address?.toLowerCase() === address &&
      siwe.nonce === nonce &&
      siwe.domain === window.location.host &&
      siwe.uri === window.location.origin
    );
  } catch {
    return false;
  }
}

/** Open the existing WalletConnect session only after its SIWE request has been published. */
export async function watchAndroidSignature(
  config: Config,
  address: string,
  nonce: string,
  signal: AbortSignal,
  showRecovery: (walletId: string, link: string) => () => void
) {
  const { connector } = getConnection(config);
  if (!connector || connector.type !== "walletConnect") return;
  const target = androidWalletUrl(connector.id);
  if (!target) return;
  const account = address.toLowerCase();
  const current = () => {
    const connection = getConnection(config);
    return (
      !signal.aborted &&
      connection.isConnected &&
      connection.connector?.uid === connector.uid &&
      connection.address?.toLowerCase() === account
    );
  };
  const provider = (await connector.getProvider()) as EthereumProvider;
  const client = provider.signer?.client;
  const topic = provider.session?.topic;
  if (!client || !topic || !current()) return;
  let stopOpening: (() => void) | undefined;
  const onSent = (event: SentRequest) => {
    if (
      stopOpening ||
      !current() ||
      event.topic !== topic ||
      provider.session?.topic !== topic ||
      !matchesSignIn(event.request, account, nonce)
    )
      return;
    const url = new URL(target);
    url.searchParams.set("requestId", String(event.id));
    url.searchParams.set("sessionTopic", topic);
    stopOpening = openAndroidWallet(url.href, () => showRecovery(connector.id, url.href));
  };
  const stop = () => {
    client.off("session_request_sent", onSent);
    signal.removeEventListener("abort", stop);
    unwatch();
    stopOpening?.();
  };
  const unwatch = watchConnection(config, {
    onChange: () => {
      if (!current()) stop();
    },
  });
  client.on("session_request_sent", onSent);
  signal.addEventListener("abort", stop, { once: true });
}
