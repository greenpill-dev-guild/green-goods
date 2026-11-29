// The QA wallet: an EIP-1193 provider that read-only production QA injects into Playwright's own
// browser in place of a wallet extension. It announces itself over EIP-6963, answers with the
// profile's signer address on the profile's chain, forwards plain reads to the chain's public RPC
// and refuses every signature, send and wallet change. It holds no key: the App and the Hub sign
// in with a wallet connection alone, so a read-only case can sign in as a QA identity with nothing
// to unlock, update or leak. Cases that sign or send stay in the supervised QA profile.
import type { BrowserContext } from "@playwright/test";
import { type Address, getAddress, isAddress } from "viem";
import * as chains from "viem/chains";
import { SEND_METHODS } from "./qa-cdp";

export const QA_WALLET_NAME = "Green Goods QA";
export const QA_WALLET_RDNS = "app.greengoods.qa-wallet";

/** Wallet changes a read-only run never makes: they would change the browser's wallet state. */
const WALLET_CHANGES = ["wallet_addethereumchain", "wallet_watchasset", "wallet_grantpermissions"];

/** The page binding the wallet calls with each refused method. */
const REFUSAL_BINDING = "__greenGoodsQaWalletRefused";

export interface QaWalletConfig {
  address: Address;
  chainId: number;
  rpcUrl: string;
  /** Lower-case methods refused as a user rejection (EIP-1193 code 4001). */
  refused: string[];
  info: { uuid: string; name: string; icon: string; rdns: string };
  binding: string;
}

/**
 * Runs in every page before the page's own scripts. Playwright serializes it, so it must use
 * nothing from this module's scope. The unit tests run it against a stand-in window.
 */
export function qaWalletInit(config: QaWalletConfig): void {
  const refused = new Set(config.refused);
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

/** The wallet's full settings for a signer and chain. */
export function qaWalletConfig(signer: string, chainId: number): QaWalletConfig {
  if (!isAddress(signer, { strict: false })) {
    throw new Error("The QA signer must be an address");
  }
  return {
    address: getAddress(signer),
    chainId,
    rpcUrl: publicRpcUrl(chainId),
    refused: [...SEND_METHODS, ...WALLET_CHANGES],
    info: {
      uuid: "5f0c6f43-2b9e-4d63-9a51-6d4b1f0e7a21",
      name: QA_WALLET_NAME,
      rdns: QA_WALLET_RDNS,
      icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23367c5a'/%3E%3C/svg%3E",
    },
    binding: REFUSAL_BINDING,
  };
}

/**
 * Adds the QA wallet to every page of the context, before the pages' own scripts run. Each refused
 * method is passed to `onRefused`, so the run can fail on it.
 */
export async function installQaWallet(
  context: BrowserContext,
  signer: string,
  chainId: number,
  onRefused: (method: string) => void
): Promise<QaWalletConfig> {
  const config = qaWalletConfig(signer, chainId);
  await context.exposeBinding(config.binding, (_source, method: string) => onRefused(method));
  await context.addInitScript(qaWalletInit, config);
  return config;
}
