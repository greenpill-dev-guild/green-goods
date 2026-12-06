// A person declining the QA wallet's prompt, for read cases that prove what a page does after a
// decline. In a read run the QA wallet refuses every send and reports it, and the case fails on it
// (qa-wallet.ts): there a send is a write the run never makes. A decline case answers the page's
// sends itself instead, in the page and before the QA wallet sees them: each eth_sendTransaction
// gets EIP-1193 code 4001, as a person pressing Reject would, and is kept unsigned (to, data,
// value) for the case to read. Nothing reaches the wallet, the read-only guard or the chain, so the
// case's receipt lists no refused request and no broadcast. Every other request still goes to the
// QA wallet, which refuses signatures as before. Each page load starts an empty list.
import type { BrowserContext, Page } from "@playwright/test";
import { type Address, getAddress, type Hex, isAddress, isHex } from "viem";
import { QA_WALLET_RDNS } from "./qa-wallet";

/** The page global that keeps the page's declined sends, set before the page's own scripts run. */
const DECLINED = "__greenGoodsQaDeclinedSends";

/** A send the page asked the wallet for and the person declined, as the page passed it. */
interface DeclinedSend {
  to: Address;
  data: Hex;
  value: bigint;
}

/** A declined send as the page global keeps it, before it is checked. */
interface KeptSend {
  to?: unknown;
  data?: unknown;
  value?: unknown;
}

interface DeclineConfig {
  rdns: string;
  key: string;
}

/**
 * Runs in every page before the page's own scripts and after the QA wallet's. Playwright serializes
 * it, so it uses nothing from this module's scope; the unit tests run it against a stand-in window.
 * It asks the wallets to announce themselves and wraps the QA wallet's provider: a send is kept and
 * declined, anything else passes through. Without a QA wallet in the page it sets no list.
 */
export function declineSendsInit({ rdns, key }: DeclineConfig): void {
  const page = window as unknown as Record<string, unknown>;
  const wrap = (event: Event) => {
    const { info, provider } = ((event as CustomEvent).detail ?? {}) as {
      info?: { rdns?: string };
      provider?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
    };
    if (info?.rdns !== rdns || !provider || page[key]) return;
    const declined: KeptSend[] = [];
    page[key] = declined;
    const original = provider.request.bind(provider);
    provider.request = async (args) => {
      if (String(args?.method).toLowerCase() !== "eth_sendtransaction") return original(args);
      const send = (args.params?.[0] ?? {}) as KeptSend;
      declined.push({ to: send.to, data: send.data, value: send.value });
      throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    };
  };
  // The QA wallet announces itself at once when asked, so the wrap is in place before this returns.
  window.addEventListener("eip6963:announceProvider", wrap);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  window.removeEventListener("eip6963:announceProvider", wrap);
}

/** Declines every send the QA wallet is asked for in the context's later pages. Call it before they open. */
export async function declineWalletSends(context: BrowserContext): Promise<void> {
  await context.addInitScript(declineSendsInit, { rdns: QA_WALLET_RDNS, key: DECLINED });
}

/** Checks a kept send: an address to send to, hex call data, and a value that is absent or a number. */
function checked(send: KeptSend): DeclinedSend {
  if (typeof send.to !== "string" || !isAddress(send.to, { strict: false }))
    throw new Error("The page asked for a send with no address to send to");
  if (typeof send.data !== "string" || !isHex(send.data))
    throw new Error("The page asked for a send with no call data");
  const value = send.value ?? "0x0";
  if (typeof value !== "string" && typeof value !== "number")
    throw new Error("The page asked for a send whose value is not a number");
  return { to: getAddress(send.to), data: send.data, value: BigInt(value) };
}

/** The sends this page asked for and the person declined, in order. */
export async function declinedSends(page: Pick<Page, "evaluate">): Promise<DeclinedSend[]> {
  const kept = await page.evaluate(
    (key) =>
      ((window as unknown as Record<string, unknown>)[key] as KeptSend[] | undefined) ?? null,
    DECLINED
  );
  if (!kept)
    throw new Error(
      "This page declines no sends: declineWalletSends must run before it opens, with the QA wallet"
    );
  return kept.map(checked);
}
