import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "../sync/sealed";
import { encodeDetails, sdpFromDetails, toCode, type SetupDetails } from "../sync/setup-code";

const fingerprint = "aa".repeat(32);
const offer: SetupDetails = {
  kind: "offer",
  ufrag: "G0ab",
  pwd: "syntheticCredentialOnly",
  fingerprint,
  candidates: [{ protocol: "udp", address: "192.0.2.1", port: 5000 }],
};
const answer = toCode(encodeDetails({ ...offer, kind: "answer" }));

class TestChannel extends EventTarget {
  readyState: RTCDataChannelState = "connecting";
  bufferedAmount = 0;
  readonly send = vi.fn<(data: string | ArrayBuffer) => void>();

  open() {
    this.readyState = "open";
    this.dispatchEvent(new Event("open"));
  }

  close() {
    this.readyState = "closed";
    this.dispatchEvent(new Event("close"));
  }

  receive(message: object | ArrayBuffer) {
    const data = message instanceof ArrayBuffer ? message : JSON.stringify(message);
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

class TestConnection {
  static current: TestChannel;
  static async generateCertificate() {
    return {
      expires: Date.now() + 60000,
      getFingerprints: () => [{ algorithm: "sha-256", value: fingerprint }],
    };
  }

  readonly iceGatheringState = "complete";
  localDescription: RTCSessionDescriptionInit | null = null;

  addEventListener() {}
  close() {}
  createDataChannel() {
    const line = new TestChannel();
    TestConnection.current = line;
    return line;
  }
  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: sdpFromDetails(offer) };
  }
  async setLocalDescription(description: RTCSessionDescriptionInit) {
    this.localDescription = description;
  }
  async setRemoteDescription() {}
}

interface Probe {
  init(): Promise<{ fingerprint: string; publicKey: string; certificateExpires: string; reused: boolean }>;
  offer(): Promise<unknown>;
  complete(code: string): Promise<unknown>;
  createFile(options: { sizeBytes: number; forPublicKey: string }): Promise<{ id: string }>;
  sync(options?: { timeoutMs?: number }): Promise<{ error: string | null; bytesIn: number; received: string[] }>;
  fileIds(): Promise<string[]>;
  close(): void;
}

let probe: Probe;
let afterFilePut: (request: IDBRequest, transaction: IDBTransaction) => void;

beforeEach(async () => {
  vi.resetModules();
  afterFilePut = () => {};
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, key) {
    // Persist the certificate data and restore its methods on read, as the browser does.
    const certificate = key === "certificate" ? { expires: value.expires, fingerprints: value.getFingerprints() } : value;
    const request = put.call(this, certificate, key);
    if (this.name === "files") afterFilePut(request, this.transaction);
    return request;
  });
  const get = IDBObjectStore.prototype.get;
  vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (this: IDBObjectStore, key) {
    const request = get.call(this, key);
    if (key === "certificate") request.addEventListener("success", () => {
      const saved = request.result;
      if (saved) saved.getFingerprints = () => saved.fingerprints;
    });
    return request;
  });
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("RTCPeerConnection", TestConnection);
  vi.stubGlobal("window", {});
  vi.stubGlobal("document", { getElementById: () => new EventTarget() });
  await import("../../entrypoints/sync/main");
  probe = window.__sync as Probe;
  await probe.init();
});

afterEach(() => {
  probe?.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function connect() {
  await probe.offer();
  await probe.complete(answer);
  const line = TestConnection.current;
  line.open();
  line.send.mockClear();
  return line;
}

const messages = (line: TestChannel) =>
  line.send.mock.calls.flatMap(([data]) => (typeof data === "string" ? [JSON.parse(data)] : []));

async function requestNoFiles(line: TestChannel, round: number) {
  line.receive({ t: "want", round, ids: [] });
  await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "sent", round }));
}

async function beginReceive(line: TestChannel) {
  const bytes = new Uint8Array([1, 2, 3]);
  const id = await sha256Hex(bytes);
  const round = probe.sync({ timeoutMs: 1000 });
  line.receive({ t: "have", round: 1, ids: [id] });
  await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "want", round: 1, ids: [id] }));
  return { round, bytes: bytes.buffer, id };
}

describe("the sync page", () => {
  it("renews the expired certificate on reload without changing the sealing key", async () => {
    const original = await probe.init();
    const expiry = Date.parse(original.certificateExpires);
    vi.spyOn(Date, "now").mockReturnValue(expiry);
    const replacement = "bb".repeat(32);
    const generate = vi.spyOn(TestConnection, "generateCertificate").mockResolvedValue({
      expires: expiry + 60000,
      getFingerprints: () => [{ algorithm: "sha-256", value: replacement }],
    });

    vi.resetModules();
    await import("../../entrypoints/sync/main");
    const reloaded = window.__sync as Probe;
    const [renewed, concurrent] = await Promise.all([reloaded.init(), reloaded.init()]);
    expect(renewed).toMatchObject({ fingerprint: replacement, publicKey: original.publicKey, reused: false });
    expect(concurrent).toEqual(renewed);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("renews the certificate before making an offer on an open page", async () => {
    const original = await probe.init();
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(original.certificateExpires));
    const generate = vi.spyOn(TestConnection, "generateCertificate");

    await probe.offer();

    expect(generate).toHaveBeenCalledTimes(1);
    expect((await probe.init()).certificateExpires).not.toBe(original.certificateExpires);
  });

  it("does not send a delayed inventory on a replacement channel", async () => {
    const request = { result: [], onsuccess: null as (() => void) | null };
    const keys = vi.spyOn(IDBObjectStore.prototype, "getAllKeys");
    keys.mockReturnValueOnce(request as unknown as ReturnType<IDBObjectStore["getAllKeys"]>);
    await connect();
    const oldRound = probe.sync({ timeoutMs: 1000 });
    await vi.waitFor(() => expect(request.onsuccess).toBeTypeOf("function"));

    const replacement = await connect();
    request.onsuccess?.();
    expect((await oldRound).error).toMatch(/replaced/);
    const newRound = probe.sync({ timeoutMs: 1000 });
    await vi.waitFor(() => expect(messages(replacement)).toEqual([{ t: "have", round: 1, ids: [] }]));
    await requestNoFiles(replacement, 1);
    replacement.receive({ t: "sent", round: 1 });
    replacement.receive({ t: "stored", round: 1, ok: true, ids: [] });
    expect((await newRound).error).toBeNull();
  });

  it("starts a new round after the previous inventory read fails", async () => {
    const line = await connect();
    vi.spyOn(IDBObjectStore.prototype, "getAllKeys").mockImplementationOnce(() => {
      throw new Error("inventory read failed");
    });
    const failed = await probe.sync({ timeoutMs: 1000 });
    expect(failed.error).toBe("inventory read failed");

    const retry = probe.sync({ timeoutMs: 1000 });
    await vi.waitFor(() => expect(messages(line)).toEqual([{ t: "have", round: 2, ids: [] }]));
    await requestNoFiles(line, 2);
    line.receive({ t: "sent", round: 2 });
    line.receive({ t: "stored", round: 2, ok: true, ids: [] });
    expect((await retry).error).toBeNull();
  });

  it("ignores delayed acknowledgments after retrying on the same channel", async () => {
    const line = await connect();
    const first = probe.sync({ timeoutMs: 100 });
    await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "have", round: 1, ids: [] }));
    expect((await first).error).toMatch(/did not finish/);
    line.send.mockClear();

    const retry = probe.sync({ timeoutMs: 1000 });
    await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "have", round: 2, ids: [] }));
    line.receive({ t: "sent", round: 1 });
    line.receive({ t: "stored", round: 1, ok: true, ids: [] });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(messages(line).filter((message) => message.t === "stored")).toEqual([]);

    line.receive({ t: "have", round: 2, ids: [] });
    await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "want", round: 2, ids: [] }));
    await requestNoFiles(line, 2);
    line.receive({ t: "sent", round: 2 });
    line.receive({ t: "stored", round: 2, ok: true, ids: [] });
    expect((await retry).error).toBeNull();
    expect(messages(line)).toContainEqual({ t: "stored", round: 2, ok: true, ids: [] });
  });

  it("joins the peer's retry and drops frames from the superseded round", async () => {
    const line = await connect();
    const first = probe.sync({ timeoutMs: 1000 });
    line.receive({ t: "have", round: 1, ids: [] });
    await vi.waitFor(() => expect(messages(line)).toContainEqual(expect.objectContaining({ t: "want" })));

    line.receive({ t: "have", round: 2, ids: [] });
    await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "want", round: 2, ids: [] }));
    expect((await first).error).toMatch(/replaced/);
    expect(messages(line)).toContainEqual({ t: "have", round: 2, ids: [] });
    const retry = probe.sync({ timeoutMs: 1000 });
    await requestNoFiles(line, 2);

    line.receive({ t: "have", round: 1, ids: [] });
    line.receive({ t: "file", round: 1, id: "old-file", size: 1 });
    line.receive(new Uint8Array([1]).buffer);
    line.receive({ t: "end", round: 1, id: "old-file" });
    line.receive({ t: "sent", round: 2 });
    line.receive({ t: "stored", round: 2, ok: true, ids: [] });
    expect(await retry).toMatchObject({ error: null, bytesIn: 0 });
    expect(messages(line).filter((message) => message.t === "want" && message.round === 1)).toHaveLength(1);
  });

  it.each([
    { repeatedRequest: false, description: "with an early acknowledgment" },
    { repeatedRequest: true, description: "with a second request and an early acknowledgment" },
  ])("keeps sending $description", async ({ repeatedRequest }) => {
    const line = await connect();
    const { publicKey } = await probe.init();
    const { id } = await probe.createFile({ sizeBytes: 1, forPublicKey: publicKey });
    const round = probe.sync({ timeoutMs: 1000 });
    const completed = vi.fn();
    void round.then(completed);
    line.receive({ t: "have", round: 1, ids: [] });
    await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "want", round: 1, ids: [] }));

    line.bufferedAmount = 8 * 1024 * 1024;
    line.receive({ t: "want", round: 1, ids: [id] });
    await vi.waitFor(() => expect(messages(line)).toContainEqual(expect.objectContaining({ t: "file", round: 1, id })));
    if (repeatedRequest) line.receive({ t: "want", round: 1, ids: [] });
    line.receive({ t: "stored", round: 1, ok: true, ids: [] });
    line.receive({ t: "sent", round: 1 });
    await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "stored", round: 1, ok: true, ids: [] }));
    expect(completed).not.toHaveBeenCalled();
    expect(messages(line)).not.toContainEqual({ t: "sent", round: 1 });

    line.bufferedAmount = 0;
    line.dispatchEvent(new Event("bufferedamountlow"));
    await vi.waitFor(() => expect(messages(line)).toContainEqual({ t: "sent", round: 1 }));
    expect(completed).not.toHaveBeenCalled();
    line.receive({ t: "stored", round: 1, ok: true, ids: [id] });
    expect(await round).toMatchObject({ error: null, sent: [id] });
  });

  it("drops a file if its connection is replaced while the hash is being checked", async () => {
    const line = await connect();
    const { round, id, bytes } = await beginReceive(line);
    const validHash = await crypto.subtle.digest("SHA-256", bytes);
    let resolveHash!: (hash: ArrayBuffer) => void;
    const pending = new Promise<ArrayBuffer>((resolve) => { resolveHash = resolve; });
    const digest = vi.spyOn(crypto.subtle, "digest").mockReturnValueOnce(pending);
    line.receive({ t: "file", round: 1, id, size: bytes.byteLength });
    line.receive(bytes);
    line.receive({ t: "end", round: 1, id });
    await vi.waitFor(() => expect(digest).toHaveBeenCalledOnce());

    const replacement = await connect();
    resolveHash(validHash);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect((await round).error).toMatch(/replaced/);
    expect(await probe.fileIds()).toEqual([]);
    expect(messages(replacement)).toEqual([]);
  });

  it("acknowledges a file only after the write transaction commits", async () => {
    const line = await connect();
    const order: string[] = [];
    afterFilePut = (_request, transaction) => transaction.addEventListener("complete", () => order.push("commit"));
    line.send.mockImplementation((data) => {
      if (typeof data === "string" && JSON.parse(data).t === "stored") order.push("stored");
    });
    const { round, id, bytes } = await beginReceive(line);
    await requestNoFiles(line, 1);
    line.receive({ t: "file", round: 1, id, size: bytes.byteLength });
    line.receive(bytes);
    line.receive({ t: "end", round: 1, id });
    line.receive({ t: "sent", round: 1 });
    line.receive({ t: "stored", round: 1, ok: true, ids: [] });

    expect(await round).toMatchObject({ error: null, received: [id] });
    expect(order).toEqual(["commit", "stored"]);
    expect(await probe.fileIds()).toEqual([id]);
  });

  it("does not acknowledge a put whose transaction aborts after request success", async () => {
    const line = await connect();
    afterFilePut = (request, transaction) => request.addEventListener("success", () => transaction.abort());
    const { round, id, bytes } = await beginReceive(line);
    await requestNoFiles(line, 1);
    line.receive({ t: "file", round: 1, id, size: bytes.byteLength });
    line.receive(bytes);
    line.receive({ t: "end", round: 1, id });
    line.receive({ t: "sent", round: 1 });
    line.receive({ t: "stored", round: 1, ok: true, ids: [] });

    expect(await round).toMatchObject({ error: expect.stringMatching(/aborted/i), received: [] });
    expect(messages(line)).not.toContainEqual({ t: "stored", round: 1, ok: true, ids: [id] });
    expect(await probe.fileIds()).toEqual([]);
  });

  it.each([undefined, 0, -1, 1.5, "3", 64 * 1024 * 1024 + 1])(
    "rejects a file with declared size %s before taking chunks",
    async (size) => {
      const line = await connect();
      const { round, id, bytes } = await beginReceive(line);
      line.receive({ t: "file", round: 1, id, size });
      line.receive(bytes);
      line.receive({ t: "end", round: 1, id });
      line.receive({ t: "sent", round: 1 });

      expect(await round).toMatchObject({ error: expect.stringMatching(/file size/i), bytesIn: 0, received: [] });
      expect(await probe.fileIds()).toEqual([]);
    },
  );
});
