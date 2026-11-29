// The QA wallet: an EIP-1193 provider that production QA injects into Playwright's own browser in
// place of a wallet extension. It announces itself over EIP-6963, answers with the profile's signer
// address on the profile's chain, forwards plain reads to the chain's public RPC and refuses every
// signature, send and wallet change. It holds no key: the App and the Hub sign in with a wallet
// connection alone, so a read-only case can sign in as a QA identity with nothing to unlock,
// update or leak. A lane B write case passes a QA signer (tests/fixtures/qa-signer.ts): then the
// page hands eth_sendTransaction to it, in the test process, and still refuses everything else.
import type { BrowserContext } from "@playwright/test";
import { type Address, getAddress, isAddress } from "viem";
import * as chains from "viem/chains";
import { GuardRefusal } from "./production-qa-guard";
import { SEND_METHODS } from "./qa-cdp";
import { type QaSigner, SendRefused, type SendRequest } from "./qa-signer";

export const QA_WALLET_NAME = "Green Goods QA";
export const QA_WALLET_RDNS = "app.greengoods.qa-wallet";

/** Wallet changes a read-only run never makes: they would change the browser's wallet state. */
const WALLET_CHANGES = ["wallet_addethereumchain", "wallet_watchasset", "wallet_grantpermissions"];

/** The page binding the wallet calls with each refused method. */
const REFUSAL_BINDING = "__greenGoodsQaWalletRefused";

/** The page binding a signing wallet hands its sends to. */
const SEND_BINDING = "__greenGoodsQaWalletSend";

/** The one method a signing wallet hands to the QA signer; every other send stays refused. */
const SIGNED_METHODS = ["eth_sendtransaction"];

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
          return [config.address];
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

/** The wallet's full settings for a signer and chain; `signing` hands sends to a QA signer. */
export function qaWalletConfig(signer: string, chainId: number, signing = false): QaWalletConfig {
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
  };
}

/**
 * Answers the page's send through the QA signer. A refusal (the guard's, or the signer's own)
 * reaches the page as a user rejection and the run through `onRefused`; any other failure is an
 * internal error, so the page shows its failure state and the case fails on it.
 */
async function answerSend(
  signer: QaSigner,
  method: string,
  params: unknown,
  onRefused: (method: string) => void
): Promise<SendAnswer> {
  try {
    const request = (Array.isArray(params) ? params[0] : undefined) as SendRequest | undefined;
    if (method.toLowerCase() !== "eth_sendtransaction" || !request) {
      throw new SendRefused(4200, `The QA signer does not handle ${method}`);
    }
    return { ok: true, result: await signer.sendTransaction(request) };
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
 * address, the wallet's sends go to it.
 */
export async function installQaWallet(
  context: BrowserContext,
  address: string,
  chainId: number,
  onRefused: (method: string) => void,
  signer?: QaSigner
): Promise<QaWalletConfig> {
  if (signer && getAddress(address) !== signer.address) {
    throw new Error("The QA signer's key is not the identity's address");
  }
  const config = qaWalletConfig(address, chainId, Boolean(signer));
  await context.exposeBinding(config.binding, (_source, method: string) => onRefused(method));
  if (signer && config.signing) {
    await context.exposeBinding(
      config.signing.binding,
      (_source, method: string, params: unknown) => answerSend(signer, method, params, onRefused)
    );
  }
  await context.addInitScript(qaWalletInit, config);
  return config;
}
