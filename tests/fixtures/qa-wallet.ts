// The QA wallet: an EIP-1193 provider that production QA injects into Playwright's own browser in
// place of a wallet extension. It announces itself over EIP-6963, answers with the profile's signer
// address on the profile's chain, forwards plain reads to the chain's public RPC and refuses every
// signature, send and wallet change. It holds no key. Both the App and Hub use
// Sign-In with Ethereum (Openfort), so when the run holds the
// identity's key the page hands personal_sign to the test process, which signs only a SIWE message
// for an approved host and origin, for that identity, while the message is valid. A lane B
// write case passes a QA signer (tests/fixtures/qa-signer.ts): then the page hands
// eth_sendTransaction to it, in the test process, and still refuses everything else.
import type { BrowserContext, Page } from "@playwright/test";
import {
  type Address,
  getAddress,
  hexToString,
  isAddress,
  isHex,
  type LocalAccount,
  toHex,
} from "viem";
import * as chains from "viem/chains";
import { createSiweMessage, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { GuardRefusal } from "./production-qa-guard";
import { SEND_METHODS } from "./qa-cdp";
import { originOf, type QaSigner, SendRefused, type SendRequest } from "./qa-signer";

export const QA_WALLET_NAME = "Green Goods QA";
/**
 * Rabby's EIP-6963 id. The App and the Hub offer only the wallets their Reown modal supports
 * (packages/shared/src/config/reown.ts), and Reown hides an announced wallet with any other id. The
 * wallet keeps its own name, so a run still tells it from the modal's Rabby entry.
 */
export const QA_WALLET_RDNS = "io.rabby";

/** Wallet changes a read-only run never makes: they would change the browser's wallet state. */
const WALLET_CHANGES = ["wallet_addethereumchain", "wallet_watchasset", "wallet_grantpermissions"];

/** The page binding the wallet calls with each refused method. */
const REFUSAL_BINDING = "__greenGoodsQaWalletRefused";

/** The page binding a signing wallet hands its sends to. */
const SEND_BINDING = "__greenGoodsQaWalletSend";

/** The page binding the wallet hands a sign-in message to, when the run holds the identity's key. */
const SIWE_BINDING = "__greenGoodsQaWalletSiwe";

/** The page binding a switchable wallet reads its selected account from. */
const ACCOUNT_BINDING = "__greenGoodsQaWalletAccount";

/** The page event that tells a switchable wallet its account changed, as a wallet's own switch does. */
const ACCOUNT_EVENT = "green-goods-qa-wallet:accounts-changed";

/** The site a SIWE message must name: the site's host (`domain`) and origin (its `uri`). */
export interface SiweSite {
  domain: string;
  origin: string;
}

/**
 * The requests a wallet sign-in sends with its signed message: Openfort's nonce and check, and the
 * Hub's trade of a steward's sign-in signature for a read grant, which stores only the spent nonce.
 * The read-only guard lets these through, and only for a run that signs in, so every other write
 * stays refused.
 */
const SIGN_IN_REQUESTS = new Set([
  "https://api.openfort.io/iam/v2/auth/siwe/nonce",
  "https://api.openfort.io/iam/v2/auth/siwe/verify",
  "https://agent.greengoods.app/public/join-requests/steward-grant",
]);

/** Whether a request is one of the sign-in requests above (POST, exact URL, no query). */
export function isSignInRequest(method: string, url: string): boolean {
  if (method.toUpperCase() !== "POST") return false;
  const parsed = new URL(url);
  return !parsed.search && SIGN_IN_REQUESTS.has(`${parsed.origin}${parsed.pathname}`);
}

/**
 * What a signing wallet hands to the QA signer: sends, and typed data the case's approval may name.
 * eth_sign, the older typed-data methods and every other send stay refused.
 */
const SIGNED_METHODS = ["eth_sendtransaction", "eth_signtypeddata_v4"];

/** What the send binding answers: the method's result, or an EIP-1193 error. */
type SendAnswer = { ok: true; result: unknown } | { ok: false; code: number; message: string };

export interface QaWalletConfig {
  address: Address;
  chainId: number;
  rpcUrl: string;
  /** Lower-case methods refused as a user rejection (EIP-1193 code 4001). */
  refused: string[];
  info: { uuid: string; name: string; icon: string; rdns: string };
  binding: string;
  /** Set when a QA signer is attached: the methods it signs and the binding that reaches it. */
  signing?: { methods: string[]; binding: string };
  /** Set when the run holds the identity's key: the binding personal_sign goes to for a SIWE check. */
  siwe?: { binding: string };
  /**
   * Set when the case switches accounts: the binding that names the selected account, and the
   * event that announces a switch. Without it the wallet always answers with `address`.
   */
  account?: { binding: string; event: string };
}

/**
 * Runs in every page before the page's own scripts. Playwright serializes it, so it must use
 * nothing from this module's scope. The unit tests run it against a stand-in window.
 */
export function qaWalletInit(config: QaWalletConfig): void {
  const refused = new Set(config.refused);
  const signed = new Set(config.signing?.methods ?? []);
  const chainHex = `0x${config.chainId.toString(16)}`;
  const rpcError = (code: number, message: string) => Object.assign(new Error(message), { code });
  const report = (method: string) => {
    const notify = (window as unknown as Record<string, unknown>)[config.binding];
    // Telling the run is best effort (the page may be closing); the page still gets the error.
    if (typeof notify === "function") {
      Promise.resolve(notify(method)).catch(() => undefined);
    }
  };
  let rpcId = 0;
  const forward = async (method: string, params: unknown) => {
    const response = await fetch(config.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params: params ?? [] }),
    });
    const body = (await response.json()) as {
      result?: unknown;
      error?: { code: number; message: string };
    };
    if (body.error) throw rpcError(body.error.code, body.error.message);
    return body.result;
  };
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  // The selected account: the run's choice when the case switches accounts, otherwise the address.
  const selected = async (): Promise<string> => {
    const read = config.account
      ? (window as unknown as Record<string, unknown>)[config.account.binding]
      : undefined;
    return typeof read === "function" ? String(await read()) : config.address;
  };
  if (config.account) {
    window.addEventListener(config.account.event, (event) => {
      const accounts = (event as CustomEvent).detail as string[];
      for (const listener of listeners.get("accountsChanged") ?? []) listener(accounts);
    });
  }
  const provider = {
    async request({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
      const name = method.toLowerCase();
      if (config.signing && signed.has(name)) {
        const send = (window as unknown as Record<string, unknown>)[config.signing.binding];
        if (typeof send !== "function")
          throw rpcError(4100, `${config.info.name} cannot sign here`);
        const answer = (await send(method, params)) as
          | { ok: true; result: unknown }
          | { ok: false; code: number; message: string };
        if (!answer.ok) throw rpcError(answer.code, answer.message);
        return answer.result;
      }
      if (config.siwe && name === "personal_sign") {
        // The test process signs only a SIWE message for an approved site and refuses anything else.
        const sign = (window as unknown as Record<string, unknown>)[config.siwe.binding];
        if (typeof sign !== "function")
          throw rpcError(4100, `${config.info.name} cannot sign here`);
        const answer = (await sign(method, params)) as
          | { ok: true; result: unknown }
          | { ok: false; code: number; message: string };
        if (!answer.ok) throw rpcError(answer.code, answer.message);
        return answer.result;
      }
      if (refused.has(name)) {
        report(method);
        throw rpcError(
          4001,
          `${config.info.name} refuses ${method}: this run never signs or sends`
        );
      }
      switch (name) {
        case "eth_accounts":
        case "eth_requestaccounts":
          return [await selected()];
        case "eth_chainid":
          return chainHex;
        case "net_version":
          return String(config.chainId);
        case "wallet_getpermissions":
        case "wallet_requestpermissions":
          return [{ parentCapability: "eth_accounts" }];
        case "wallet_revokepermissions":
          return null;
        case "wallet_switchethereumchain": {
          const wanted = (params as { chainId?: string }[] | undefined)?.[0]?.chainId;
          if (String(wanted).toLowerCase() === chainHex) return null;
          report(method);
          throw rpcError(4902, `${config.info.name} stays on chain ${config.chainId}`);
        }
      }
      if (name.startsWith("wallet_")) {
        throw rpcError(4200, `${config.info.name} does not support ${method}`);
      }
      return forward(method, params);
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(listener);
      return provider;
    },
    removeListener(event: string, listener: (...args: unknown[]) => void) {
      listeners.get(event)?.delete(listener);
      return provider;
    },
  };
  const detail = Object.freeze({ info: Object.freeze({ ...config.info }), provider });
  const announce = () =>
    window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}

/** The chain's public RPC from viem's chain list, for the few reads a dapp sends its wallet. */
export function publicRpcUrl(chainId: number): string {
  const chain = Object.values(chains).find(
    (candidate) => (candidate as { id?: unknown }).id === chainId
  ) as { rpcUrls: { default: { http: readonly string[] } } } | undefined;
  const url = chain?.rpcUrls.default.http[0];
  if (!url) throw new Error(`No public RPC is known for chain ${chainId}`);
  return url;
}

/**
 * The wallet's full settings for a signer and chain; `signing` hands sends to a QA signer and
 * `siwe` hands personal_sign to the SIWE check.
 */
export function qaWalletConfig(
  signer: string,
  chainId: number,
  signing = false,
  siwe = false
): QaWalletConfig {
  if (!isAddress(signer, { strict: false })) {
    throw new Error("The QA signer must be an address");
  }
  return {
    address: getAddress(signer),
    chainId,
    rpcUrl: publicRpcUrl(chainId),
    refused: [...SEND_METHODS, ...WALLET_CHANGES].filter(
      (method) => !(signing && SIGNED_METHODS.includes(method))
    ),
    info: {
      uuid: "5f0c6f43-2b9e-4d63-9a51-6d4b1f0e7a21",
      name: QA_WALLET_NAME,
      rdns: QA_WALLET_RDNS,
      icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23367c5a'/%3E%3C/svg%3E",
    },
    binding: REFUSAL_BINDING,
    signing: signing ? { methods: SIGNED_METHODS, binding: SEND_BINDING } : undefined,
    siwe: siwe ? { binding: SIWE_BINDING } : undefined,
  };
}

/**
 * Signs a page's personal_sign only when a frame on one of `sites`' origins asks (`callerUrl`, the
 * asking frame's URL) and the message is a Sign-In with Ethereum message (EIP-4361), exactly as
 * written, for that site's host and origin, for the key's own address, within its validity window. The exact
 * match is deliberate: a message viem would write differently is refused, never signed. The bytes
 * the page sent are the bytes signed. Anything else reaches the page as a user rejection and the
 * run through `onRefused`.
 */
export async function answerSiwe(
  account: LocalAccount,
  sites: SiweSite[],
  callerUrl: string,
  params: unknown,
  onRefused: (method: string) => void,
  now: Date = new Date(),
  onSigned?: (site: SiweSite) => void
): Promise<SendAnswer> {
  try {
    const site = sites.find((candidate) => candidate.origin === originOf(callerUrl));
    if (!site) {
      const allowed = sites.map((candidate) => candidate.origin).join(" or ");
      throw new SendRefused(4001, `a frame off ${allowed} asked for a signature`);
    }
    const [raw, address] = Array.isArray(params) ? params : [];
    if (typeof raw !== "string") throw new SendRefused(4001, "personal_sign carried no message");
    if (typeof address !== "string" || !isAddress(address, { strict: false })) {
      throw new SendRefused(4001, "personal_sign named no address");
    }
    if (getAddress(address) !== account.address) {
      throw new SendRefused(4001, "personal_sign asked for another address");
    }
    const message = isHex(raw) ? hexToString(raw) : raw;
    // Decoding may drop or replace bytes (a UTF-8 byte-order mark, invalid sequences); the bytes
    // signed must be exactly the text checked, so hex that does not round-trip is refused.
    if (isHex(raw) && toHex(message) !== raw.toLowerCase()) {
      throw new SendRefused(4001, "the message bytes are not the UTF-8 text that was checked");
    }
    const parsed = parseSiweMessage(message);
    let exact = false;
    try {
      exact = createSiweMessage(parsed as Parameters<typeof createSiweMessage>[0]) === message;
    } catch {
      exact = false;
    }
    if (!exact) throw new SendRefused(4001, "the message is not a Sign-In with Ethereum message");
    if (
      !validateSiweMessage({
        message: parsed,
        domain: site.domain,
        address: account.address,
        time: now,
      })
    ) {
      throw new SendRefused(
        4001,
        `the sign-in message is not for ${site.domain} and this identity now`
      );
    }
    if (!parsed.uri || new URL(parsed.uri).origin !== site.origin) {
      throw new SendRefused(4001, `the sign-in message's URI is not on ${site.origin}`);
    }
    const signature = await account.signMessage({ message: isHex(raw) ? { raw } : message });
    onSigned?.(site);
    return { ok: true, result: signature };
  } catch (error) {
    if (error instanceof SendRefused) {
      onRefused(`personal_sign (${error.message})`);
      return { ok: false, code: error.code, message: error.message };
    }
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    onRefused(`personal_sign (${message})`);
    return {
      ok: false,
      code: 4001,
      message: `The QA wallet could not read the message: ${message}`,
    };
  }
}

/**
 * Answers the page's send or typed-data signature through the QA signer. A refusal (the guard's, or the signer's own)
 * reaches the page as a user rejection and the run through `onRefused`; any other failure is an
 * internal error, so the page shows its failure state and the case fails on it.
 */
async function answerSend(
  signer: QaSigner,
  callerUrl: string,
  method: string,
  params: unknown,
  onRefused: (method: string) => void
): Promise<SendAnswer> {
  try {
    if (method.toLowerCase() === "eth_signtypeddata_v4") {
      return { ok: true, result: await signer.signTypedData(callerUrl, params) };
    }
    const request = (Array.isArray(params) ? params[0] : undefined) as SendRequest | undefined;
    if (method.toLowerCase() !== "eth_sendtransaction" || !request) {
      throw new SendRefused(4200, `The QA signer does not handle ${method}`);
    }
    return { ok: true, result: await signer.sendTransaction(request, callerUrl) };
  } catch (error) {
    if (error instanceof GuardRefusal || error instanceof SendRefused) {
      onRefused(`${method} (${error.message})`);
      return {
        ok: false,
        code: error instanceof SendRefused ? error.code : 4001,
        message: error.message,
      };
    }
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    return { ok: false, code: -32603, message: `The QA signer could not send: ${message}` };
  }
}

/**
 * Adds the QA wallet to every page of the context, before the pages' own scripts run. Each refused
 * method is passed to `onRefused`, so the run can fail on it. With a QA signer for the same
 * address, the wallet's sends and approved typed data go to it. With the identity's key, the wallet
 * signs sign-in messages for `siwe.sites()`. A case may separately authorize a one-shot garden
 * request message from its current page.
 */
export async function installQaWallet(
  context: BrowserContext,
  address: string,
  chainId: number,
  onRefused: (method: string) => void,
  signer?: QaSigner,
  siwe?: {
    account: () => LocalAccount | undefined;
    sites: (mainPage?: Page) => SiweSite[] | Promise<SiweSite[]>;
    onSigned?: (site: SiweSite) => void;
    joinPage?: () => Page | undefined;
  },
  listing?: Pick<QaWalletConfig["info"], "name" | "rdns">,
  /** The selected account, for a case that switches accounts in one browser; see `switchAccount`. */
  account?: () => Address
): Promise<QaWalletConfig> {
  if (signer && getAddress(address) !== signer.address) {
    throw new Error("The QA signer's key is not the identity's address");
  }
  if (siwe && getAddress(address) !== siwe.account()?.address) {
    throw new Error("The QA key is not the identity's address");
  }
  const config = qaWalletConfig(address, chainId, Boolean(signer), Boolean(siwe));
  if (listing) Object.assign(config.info, listing);
  if (account) {
    if (signer) throw new Error("A wallet that switches accounts never signs for a write case");
    config.account = { binding: ACCOUNT_BINDING, event: ACCOUNT_EVENT };
    await context.exposeBinding(ACCOUNT_BINDING, () => account());
  }
  await context.exposeBinding(config.binding, (_source, method: string) => onRefused(method));
  if (siwe && config.siwe) {
    await context.exposeBinding(
      config.siwe.binding,
      async (source, _method: string, params: unknown) => {
        // The case's own page may ask for an approved join proof or profile photo message;
        // anything else, from any page, is checked as a sign-in.
        const mainPage = source.frame === source.page.mainFrame() ? source.page : undefined;
        if (signer && mainPage && mainPage === siwe.joinPage?.()) {
          const approved =
            (await signer.answerJoinProof(source.frame.url(), params)) ??
            (await signer.answerProfileAvatar(source.frame.url(), params));
          if (approved) return approved;
        }
        const sites = await siwe.sites(mainPage);
        const selected = siwe.account();
        if (!selected || selected.address !== (account?.() ?? getAddress(address))) {
          const message = "No matching QA sign-in key for the selected wallet";
          onRefused(`personal_sign (${message})`);
          return { ok: false, code: 4001, message };
        }
        return answerSiwe(
          selected,
          sites,
          source.frame.url(),
          params,
          onRefused,
          new Date(),
          siwe.onSigned
        );
      }
    );
  }
  if (signer && config.signing) {
    await context.exposeBinding(config.signing.binding, (source, method: string, params: unknown) =>
      answerSend(
        signer,
        signer.isWithdrawal && source.frame !== source.page.mainFrame() ? "" : source.frame.url(),
        method,
        params,
        onRefused
      )
    );
  }
  await context.addInitScript(qaWalletInit, config);
  return config;
}

/**
 * Tells every open page that the wallet's selected account is now `address`, as a wallet does when
 * its owner picks another account: each page's `accountsChanged` listeners hear it. The wallet
 * must have been installed with `account` returning that address from now on.
 */
export async function switchAccount(context: BrowserContext, address: Address): Promise<void> {
  for (const page of context.pages())
    await page
      .evaluate(
        ([event, account]) => window.dispatchEvent(new CustomEvent(event, { detail: [account] })),
        [ACCOUNT_EVENT, address] as const
      )
      // A page that is closing hears nothing; the next one reads the account when it asks.
      .catch(() => undefined);
}
