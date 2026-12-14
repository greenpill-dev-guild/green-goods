/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, reconnect } from "@wagmi/core";
import { type Hex, stringToHex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { createOpenfortWalletRuntime } from "../../config/openfort-wagmi";
import { CONNECTOR_RESTORE_DEADLINE_MS } from "../../modules/auth/connector-restore-deadline";

type Connection = { accounts: Hex[]; chainId: number };
type RelayStorage = {
  getKeys(): Promise<string[]>;
  getItem(key: string): Promise<unknown>;
  setItem(key: string, value: unknown): Promise<void>;
  removeItem(key: string): Promise<void>;
};

const sdkStorage = vi.hoisted(() => new Map<string, unknown>());
const relays = vi.hoisted(
  () =>
    new Map<
      string,
      {
        connect: ReturnType<typeof vi.fn>;
        disconnect: ReturnType<typeof vi.fn>;
        isAuthorized: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
        uri: (value: string) => void;
        approve: (value: Connection) => void;
        storage: RelayStorage;
        showQrModal: boolean;
        metadata: { url: string };
      }
    >()
);

vi.mock("idb-keyval", () => ({
  createStore: () => undefined,
  get: async (key: string) => sdkStorage.get(key),
  keys: async () => [...sdkStorage.keys()],
  entries: async () => [...sdkStorage.entries()],
  set: async (key: string, value: unknown) => {
    sdkStorage.set(key, value);
  },
  del: async (key: string) => {
    sdkStorage.delete(key);
  },
}));

vi.mock("../../config/wallet-config", async () => {
  const { http } = await import("viem");
  return {
    createWalletTransports: (chains: { id: number }[]) =>
      Object.fromEntries(chains.map(({ id }) => [id, http()])),
  };
});

vi.mock("wagmi/connectors", () => ({
  walletConnect: Object.assign(
    ({
      customStoragePrefix,
      storage,
      showQrModal,
      metadata,
    }: {
      customStoragePrefix: string;
      storage: RelayStorage;
      showQrModal: boolean;
      metadata: { url: string };
    }) =>
      ({
        emitter,
        chains,
        storage: wagmiStorage,
      }: {
        emitter: { emit: (name: string, event: object) => void };
        chains: readonly { id: number }[];
        storage: {
          getItem(key: string): Promise<number[] | null>;
          setItem(key: string, value: number[]): Promise<void>;
        };
      }) => {
        let approve!: (value: Connection) => void;
        const approval = new Promise<Connection>((resolve) => {
          approve = resolve;
        });
        const provider = { prefix: customStoragePrefix };
        const mock = {
          id: "walletConnect",
          get requestedChainsStorageKey() {
            return `${this.id}.requestedChains`;
          },
          connect: vi.fn(async function (this: { requestedChainsStorageKey: string }) {
            const connection = await approval;
            await wagmiStorage.setItem(
              this.requestedChainsStorageKey,
              chains.map(({ id }) => id)
            );
            return connection;
          }),
          disconnect: vi.fn(async function (this: { requestedChainsStorageKey: string }) {
            await wagmiStorage.setItem(this.requestedChainsStorageKey, []);
            for (const key of await storage.getKeys()) {
              if (key.startsWith("wc@2:universal_provider:")) await storage.removeItem(key);
            }
          }),
          isAuthorized: vi.fn(async function (this: { requestedChainsStorageKey: string }) {
            const session = await storage.getItem(rawSdkKey);
            const requestedChains = await wagmiStorage.getItem(this.requestedChainsStorageKey);
            return Boolean(session) && chains.every(({ id }) => requestedChains?.includes(id));
          }),
          getProvider: async () => provider,
          uri: (value: string) => emitter.emit("message", { type: "display_uri", data: value }),
          approve,
          storage,
          showQrModal,
          metadata,
        };
        relays.set(customStoragePrefix, mock);
        return mock;
      },
    { type: "walletConnect" }
  ),
}));

const account: Hex = "0x0000000000000000000000000000000000000042";
const connection = { accounts: [account], chainId: 11155111 };
const rawSdkKey = "wc@2:universal_provider:session";
const createRuntime = () =>
  createOpenfortWalletRuntime("test", {
    name: "Green Goods",
    description: "Wallet fixture",
    url: "https://example.test",
    redirect: { native: "https://example.test/home/", universal: "https://example.test/home/" },
    icons: [],
  });

function announceRabby(
  runtime: ReturnType<typeof createRuntime>,
  requestAccounts?: Promise<Hex[]>
) {
  const provider = {
    on: vi.fn(),
    removeListener: vi.fn(),
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return "0xaa36a7";
      if (method === "wallet_requestPermissions") return [];
      return requestAccounts ?? [account];
    }),
  };
  runtime.announceProvider(
    new CustomEvent("eip6963:announceProvider", {
      detail: { info: { rdns: "io.rabby" }, provider },
    })
  );
  return provider;
}

describe("Openfort WalletConnect pairing", () => {
  beforeEach(() => {
    localStorage.clear();
    sdkStorage.clear();
    relays.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("discards stale relay authorization while a browser sign-in is pending", async () => {
    const runtime = createRuntime();
    const connector = runtime.config.connectors[0];
    await connector.getProvider();
    const relay = relays.get("io.rabby")!;
    const relayAnswer = Promise.withResolvers<boolean>();
    relay.isAuthorized.mockReturnValueOnce(relayAnswer.promise);
    const restoring = connector.isAuthorized();
    await vi.waitFor(() => expect(relay.isAuthorized).toHaveBeenCalledOnce());

    const browserAnswer = Promise.withResolvers<Hex[]>();
    const browser = announceRabby(runtime, browserAnswer.promise);
    const connecting = connector.connect({});
    await vi.waitFor(() =>
      expect(browser.request).toHaveBeenCalledWith({ method: "eth_requestAccounts" })
    );
    relayAnswer.resolve(true);
    await expect(restoring).resolves.toBe(false);
    browserAnswer.resolve([account]);
    await expect(connecting).resolves.toEqual(connection);
    await expect(connector.getProvider()).resolves.toBe(browser);
    expect(connector.type).toBe("injected");
  });

  it("does not select a relay that authorizes after the restore deadline", async () => {
    vi.useFakeTimers();
    const runtime = createRuntime();
    const connector = runtime.config.connectors[0];
    await connector.getProvider();
    const relay = relays.get("io.rabby")!;
    const answer = Promise.withResolvers<boolean>();
    relay.isAuthorized.mockReturnValueOnce(answer.promise);
    const expired = expect(connector.isAuthorized()).rejects.toThrow("did not answer isAuthorized");
    await vi.advanceTimersByTimeAsync(CONNECTOR_RESTORE_DEADLINE_MS);
    await expired;
    expect(relay.isAuthorized).toHaveBeenCalledOnce();

    answer.resolve(true);
    await vi.advanceTimersByTimeAsync(0);
    const browser = announceRabby(runtime);
    await expect(connector.getProvider()).resolves.toBe(browser);
    expect(connector.type).toBe("injected");
  });

  it("keeps an authorized relay available for reconnect when the browser has no accounts", async () => {
    const runtime = createRuntime();
    const connector = runtime.config.connectors[0];
    await connector.getProvider();
    const relay = relays.get("io.rabby")!;
    relay.isAuthorized.mockResolvedValueOnce(true);
    const browser = announceRabby(runtime, Promise.resolve([]));

    await expect(connector.isAuthorized()).resolves.toBe(true);
    await expect(connector.getProvider()).resolves.toBe(browser);
    const reconnecting = connector.connect({ isReconnecting: true });
    await vi.waitFor(() => expect(relay.connect).toHaveBeenCalledOnce());
    relay.approve(connection);
    await expect(reconnecting).resolves.toEqual(connection);
    expect(connector.type).toBe("walletConnect");
    await expect(connector.getProvider()).resolves.toEqual({ prefix: "io.rabby" });
  });

  it("lets browser sign-in take over an expired relay reconnect", async () => {
    vi.useFakeTimers();
    const runtime = createRuntime();
    const connector = runtime.config.connectors[0];
    await connector.getProvider();
    const relay = relays.get("io.rabby")!;
    relay.isAuthorized.mockResolvedValueOnce(true);
    await expect(connector.isAuthorized()).resolves.toBe(true);
    const expired = expect(connector.connect({ isReconnecting: true })).rejects.toThrow(
      "did not answer reconnect"
    );
    await vi.advanceTimersByTimeAsync(CONNECTOR_RESTORE_DEADLINE_MS);
    await expired;
    expect(relay.connect).toHaveBeenCalledOnce();

    const browser = announceRabby(runtime);
    await expect(connector.connect({})).resolves.toEqual(connection);
    relay.approve(connection);
    await vi.advanceTimersByTimeAsync(0);
    await expect(connector.getProvider()).resolves.toBe(browser);
    expect(connector.type).toBe("injected");
  });

  it("disconnects the relay selected by an in-flight reconnect", async () => {
    const runtime = createRuntime();
    const connector = runtime.config.connectors[0];
    await connector.getProvider();
    const relay = relays.get("io.rabby")!;
    relay.isAuthorized.mockResolvedValueOnce(true);
    await expect(connector.isAuthorized()).resolves.toBe(true);
    const superseded = expect(connector.connect({ isReconnecting: true })).rejects.toThrow(
      "Wallet connection superseded"
    );
    await vi.waitFor(() => expect(relay.connect).toHaveBeenCalledOnce());

    const browser = announceRabby(runtime);
    await connector.disconnect();
    expect(relay.disconnect).toHaveBeenCalledOnce();
    await expect(connector.connect({})).resolves.toEqual(connection);
    relay.approve(connection);
    await superseded;
    await expect(connector.getProvider()).resolves.toBe(browser);
  });

  it("releases a stalled pairing before approval and ignores a late URI on retry", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { userAgent: "Android", maxTouchPoints: 1 });
    const runtime = createRuntime();
    const report = vi.fn();
    runtime.subscribeConnection(report);
    const connector = runtime.config.connectors[0];
    const failure = expect(connector.connect({})).rejects.toThrow("Wallet pairing timed out");
    await vi.advanceTimersByTimeAsync(0);
    const abandoned = relays.get("io.rabby")!;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(report).toHaveBeenLastCalledWith({ type: "failed", reason: "connect_error" });
    await failure;

    const retry = connector.connect({});
    await vi.advanceTimersByTimeAsync(0);
    abandoned.uri("wc:stale");
    expect(runtime.getPairing()).toBeNull();
    const next = [...relays.values()][1];
    next.approve(connection);
    await expect(retry).resolves.toEqual(connection);
  });

  it.each([
    [0, "io.rabby", "rabby://wc"],
    [1, "me.rainbow", "rainbow://wc"],
  ] as const)("opens Android wallet %s once and leaves time to approve", async (index, id, target) => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { userAgent: "Android", maxTouchPoints: 1 });
    const open = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    const runtime = createRuntime();
    const pending = runtime.config.connectors[index].connect({});
    await vi.advanceTimersByTimeAsync(0);
    const relay = relays.get(id)!;
    const uri = "wc:fixture@2?relay-protocol=irn&symKey=fixture";
    relay.uri(uri);
    relay.uri(uri);
    const link = new URL(target);
    link.searchParams.set("uri", uri);
    expect(open).toHaveBeenCalledExactlyOnceWith(link.href);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runtime.getPairing()?.mobileLink).toBe(link.href);
    relay.approve(connection);
    await expect(pending).resolves.toEqual(connection);
    expect(runtime.getPairing()).toBeNull();
    open.mockRestore();
  });

  it.each([
    [0, "io.rabby", "rabby://wc"],
    [1, "me.rainbow", "rainbow://wc"],
  ] as const)("reopens the approved Android wallet %s for only its current SIWE request", async (index, id, target) => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { userAgent: "Android", maxTouchPoints: 1 });
    vi.stubGlobal("location", {
      host: "greengoods.app",
      origin: "https://greengoods.app",
      assign: vi.fn(),
    });
    const open = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const runtime = createRuntime();
    const connector = runtime.config.connectors[index];
    const pending = connect(runtime.config, { connector });
    await vi.advanceTimersByTimeAsync(0);
    const relay = relays.get(id)!;
    relay.uri("wc:pair");
    expect(runtime.getPairing()).toBeNull();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runtime.getPairing()).toBeNull();
    relay.approve(connection);
    await pending;
    const client = { on: vi.fn(), off: vi.fn() };
    const provider = await connector.getProvider();
    if (!provider) throw new Error("Expected the connected wallet provider");
    Object.assign(provider, {
      signer: { client },
      session: { topic: "active" },
    });
    const signing = new AbortController();
    const nonce = "testNonce123";
    await runtime.watchSignature(account, nonce, signing.signal);
    expect(client.on).toHaveBeenCalledWith("session_request_sent", expect.any(Function));
    const sent = client.on.mock.calls[0][1];
    const message = (challenge: string) =>
      stringToHex(
        createSiweMessage({
          address: account,
          domain: location.host,
          uri: location.origin,
          chainId: 11155111,
          version: "1",
          nonce: challenge,
        })
      );
    const request = { method: "personal_sign", params: [message(nonce), account] };
    const event = { topic: "active", id: 42, request };
    sent({ ...event, topic: "stale" });
    sent({ ...event, request: { ...request, method: "eth_sendTransaction" } });
    sent({ ...event, request: { ...request, params: [message("expiredNonce"), account] } });
    sent({ ...event, request: { ...request, params: ["0xff", account] } });
    sent(event);
    sent(event);
    expect(open).toHaveBeenCalledOnce();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(open).toHaveBeenCalledTimes(2);
    const link = target + "?requestId=42&sessionTopic=active";
    expect(open).toHaveBeenLastCalledWith(link);
    expect(runtime.getPairing()).toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(runtime.getPairing()).toMatchObject({ stage: "sign", mobileLink: link });
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(runtime.getPairing()).toBeNull();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(500);
    signing.abort();
    expect(client.off).toHaveBeenCalledWith("session_request_sent", sent);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(runtime.getPairing()).toBeNull();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("settles cancellation while SDK approval is still pending", async () => {
    const runtime = createRuntime();
    const report = vi.fn();
    runtime.subscribeConnection(report);
    const connector = runtime.config.connectors[0];
    const failure = expect(connector.connect({})).rejects.toThrow("Wallet pairing cancelled");
    await vi.waitFor(() => expect(relays.get("io.rabby")?.connect).toHaveBeenCalled());
    relays.get("io.rabby")?.uri("wc:fixture");
    expect(runtime.getPairing()?.uri).toBe("wc:fixture");
    runtime.cancelPairing();

    await failure;
    expect(runtime.getPairing()).toBeNull();
    expect(report).toHaveBeenLastCalledWith({ type: "failed", reason: "cancelled" });
  });

  it.each([
    "cancel",
    "disconnect",
  ] as const)("isolates late approval after %s and only disconnects the abandoned relay", async (stop) => {
    const runtime = createRuntime();
    const connector = runtime.config.connectors[0];
    const failure = expect(connector.connect({})).rejects.toThrow("Wallet pairing cancelled");
    await vi.waitFor(() => expect(relays.get("io.rabby")?.connect).toHaveBeenCalled());
    const oldRelay = relays.get("io.rabby")!;
    if (stop === "cancel") runtime.cancelPairing();
    else await connector.disconnect();
    await failure;

    const retry = connector.connect({});
    const [prefix, nextRelay] = [...relays.entries()][1];
    await vi.waitFor(() => expect(nextRelay.connect).toHaveBeenCalledOnce());
    await oldRelay.storage.setItem(rawSdkKey, "old session");
    await nextRelay.storage.setItem(rawSdkKey, "new session");
    nextRelay.uri("wc:retry");
    oldRelay.uri("wc:stale");
    expect(runtime.getPairing()?.uri).toBe("wc:retry");
    nextRelay.approve(connection);
    await expect(retry).resolves.toEqual(connection);
    expect(connector.type).toBe("walletConnect");

    oldRelay.approve(connection);
    await vi.waitFor(() => expect(oldRelay.disconnect).toHaveBeenCalledOnce());
    await vi.waitFor(async () => expect(await oldRelay.storage.getItem(rawSdkKey)).toBeUndefined());
    expect(nextRelay.disconnect).not.toHaveBeenCalled();
    await expect(nextRelay.storage.getItem(rawSdkKey)).resolves.toBe("new session");
    const restored = createRuntime().config.connectors[0];
    await expect(restored.isAuthorized()).resolves.toBe(true);
    await expect(restored.getProvider()).resolves.toEqual({ prefix });
  });

  it("keeps the supported wallets in their preferred order", () => {
    expect(createRuntime().config.connectors.map(({ id }) => id)).toEqual([
      "io.rabby",
      "me.rainbow",
      "io.metamask",
      "com.coinbase.wallet",
    ]);
  });

  it("offers a browser wallet the list does not name and signs in through it", async () => {
    const runtime = createRuntime();
    const brave = {
      on: vi.fn(),
      removeListener: vi.fn(),
      request: vi.fn(async ({ method }: { method: string }) =>
        method === "eth_chainId" ? "0xaa36a7" : [account]
      ),
    };
    const announce = () =>
      runtime.announceProvider(
        new CustomEvent("eip6963:announceProvider", {
          detail: {
            info: {
              rdns: "com.brave.wallet",
              name: "Brave Wallet",
              uuid: "brave",
              icon: "data:image/svg+xml,<svg/>",
            },
            provider: brave,
          },
        })
      );
    announce();
    announce();

    const ids = runtime.config.connectors.map(({ id }) => id);
    expect(ids).toEqual([
      "io.rabby",
      "me.rainbow",
      "io.metamask",
      "com.coinbase.wallet",
      "com.brave.wallet",
    ]);
    const braveConnector = runtime.config.connectors[4];
    expect(braveConnector.name).toBe("Brave Wallet");
    expect(braveConnector.type).toBe("injected");
    await expect(braveConnector.getProvider()).resolves.toBe(brave);
    await expect(braveConnector.connect({})).resolves.toMatchObject(connection);
    expect(brave.request).toHaveBeenCalledWith({ method: "eth_requestAccounts" });
  });

  it("restores an announced wallet after a reload", async () => {
    const announce = (runtime: ReturnType<typeof createRuntime>) => {
      const brave = {
        on: vi.fn(),
        removeListener: vi.fn(),
        request: vi.fn(async ({ method }: { method: string }) =>
          method === "eth_chainId" ? "0xaa36a7" : [account]
        ),
      };
      runtime.announceProvider(
        new CustomEvent("eip6963:announceProvider", {
          detail: { info: { rdns: "com.brave.wallet", name: "Brave Wallet" }, provider: brave },
        })
      );
    };
    const before = createRuntime();
    announce(before);
    await before.config.connectors[4].connect({});
    await before.config.storage?.setItem("recentConnectorId", "com.brave.wallet");

    // A reload: a fresh config sees the wallet only once it announces, after the first restore
    // began; the restore asked again after that first one settles reaches it.
    const after = createRuntime();
    announce(after);
    const restored = await reconnect(after.config);
    expect(restored.map(({ connector }) => connector.id)).toEqual(["com.brave.wallet"]);
    expect(after.config.state.status).toBe("connected");
  });

  it("adds no connector for Openfort's own wallet, a nameless one, or a named wallet", () => {
    const runtime = createRuntime();
    const provider = { on: vi.fn(), removeListener: vi.fn(), request: vi.fn() };
    for (const info of [
      { rdns: "xyz.openfort", name: "Openfort" },
      { rdns: "org.example.nameless" },
      { rdns: "org.example.blank", name: " " },
      { rdns: "io.rabby", name: "Rabby Wallet" },
      { rdns: "walletConnect", name: "WalletConnect" },
      { rdns: "injected", name: "Browser Wallet" },
      { rdns: "org.example.long", name: "W".repeat(65) },
    ]) {
      runtime.announceProvider(
        new CustomEvent("eip6963:announceProvider", { detail: { info, provider } })
      );
    }
    expect(runtime.config.connectors.map(({ id }) => id)).toEqual([
      "io.rabby",
      "me.rainbow",
      "io.metamask",
      "com.coinbase.wallet",
    ]);
  });

  it.each([
    "announced",
    "extension global",
    "legacy injection",
  ] as const)("uses the %s Coinbase provider for sign-in and restore", async (discovery) => {
    const coinbase = {
      isCoinbaseWallet: true,
      isMetaMask: true,
      on: vi.fn(),
      removeListener: vi.fn(),
      request: vi.fn(async ({ method }: { method: string }) =>
        method === "eth_chainId"
          ? "0xaa36a7"
          : method === "wallet_requestPermissions"
            ? []
            : [account]
      ),
    };
    vi.stubGlobal("ethereum", discovery === "legacy injection" ? coinbase : undefined);
    if (discovery === "extension global") vi.stubGlobal("coinbaseWalletExtension", coinbase);
    const runtime = createRuntime();
    if (discovery === "announced") {
      runtime.announceProvider(
        new CustomEvent("eip6963:announceProvider", {
          detail: { info: { rdns: "com.coinbase.wallet" }, provider: coinbase },
        })
      );
    }
    const [, , metaMaskConnector, coinbaseConnector] = runtime.config.connectors;

    await expect(coinbaseConnector.getProvider()).resolves.toBe(coinbase);
    await expect(coinbaseConnector.isAuthorized()).resolves.toBe(true);
    await expect(coinbaseConnector.connect({})).resolves.toEqual(connection);
    expect(coinbase.request).toHaveBeenCalledWith({ method: "eth_requestAccounts" });
    await expect(metaMaskConnector.getProvider()).resolves.toEqual({ prefix: "io.metamask" });
    expect(relays.has("com.coinbase.wallet")).toBe(false);
  });

  it("pairs with Coinbase Wallet on mobile and keeps the relay restorable", async () => {
    vi.stubGlobal("navigator", { userAgent: "iPhone", maxTouchPoints: 1 });
    const runtime = createRuntime();
    const report = vi.fn();
    runtime.subscribeConnection(report);
    const connector = runtime.config.connectors[3];
    const pending = connector.connect({});
    const id = "com.coinbase.wallet";
    await vi.waitFor(() => expect(relays.get(id)?.connect).toHaveBeenCalledOnce());
    const relay = relays.get(id)!;
    expect(relay.showQrModal).toBe(false);
    expect(relay.metadata).toMatchObject({
      url: "https://example.test",
      redirect: { native: "https://example.test/home/", universal: "https://example.test/home/" },
    });
    await relay.storage.setItem(rawSdkKey, "Coinbase Wallet session");
    relay.uri("wc:coinbase");
    expect(runtime.getPairing()).toMatchObject({
      wallet: { name: "Coinbase Wallet", mobileUrl: "https://go.cb-w.com/wc" },
      uri: "wc:coinbase",
    });
    expect(report).toHaveBeenCalledWith({
      type: "selected",
      wallet: "coinbase",
      platform: "mobile",
    });

    relay.approve(connection);
    await expect(pending).resolves.toEqual(connection);
    expect(runtime.getPairing()).toBeNull();
    const restored = createRuntime().config.connectors[3];
    await expect(restored.isAuthorized()).resolves.toBe(true);
    await expect(restored.getProvider()).resolves.toEqual({ prefix: id });
  });

  it("reports cancellation before selecting another wallet", async () => {
    const runtime = createRuntime();
    const report = vi.fn();
    runtime.subscribeConnection(report);
    const [rabby, rainbow] = runtime.config.connectors;
    const first = expect(rabby.connect({})).rejects.toThrow("Wallet pairing cancelled");
    await vi.waitFor(() => expect(relays.get("io.rabby")?.connect).toHaveBeenCalledOnce());
    const second = expect(rainbow.connect({})).rejects.toThrow("Wallet pairing cancelled");
    await vi.waitFor(() => expect(relays.get("me.rainbow")?.connect).toHaveBeenCalledOnce());
    await first;

    expect(report.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({ type: "selected", wallet: "rabby" }),
      { type: "failed", reason: "cancelled" },
      expect.objectContaining({ type: "selected", wallet: "rainbow" }),
    ]);
    runtime.cancelPairing();
    await second;
  });
});
