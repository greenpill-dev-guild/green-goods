import { describeShortfall, receiverShortfall, unconfirmed } from "../../src/sync/round";
import { createDeviceKeys, exportPublicKey, missingFrom, open, seal, sha256Hex } from "../../src/sync/sealed";
import {
  decodeDetails,
  detailsFromSdp,
  encodeDetails,
  fromCode,
  normalizeFingerprint,
  qrVersionFor,
  sdpFromDetails,
  type SetupDetails,
  toCode,
} from "../../src/sync/setup-code";

// The direct-sync probe page. Two or three of these, in separate browsers on one network, connect
// over a WebRTC data channel with no ICE servers, set up by swapping setup codes, and exchange
// sealed test files. The g0 rig drives it through `window.__sync`; the buttons are for a manual run
// on two laptops. Every byte it moves is random test data.

const DATABASE = "grove-direct-sync-probe";
const CHUNK_BYTES = 64 * 1024;
const HIGH_WATER_BYTES = 4 * 1024 * 1024;
const CERTIFICATE_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;

interface HeldFile {
  bytes: ArrayBuffer;
  size: number;
  from: string | null;
  storedAt: string;
}

interface Identity {
  certificate: RTCCertificate;
  keys: CryptoKeyPair;
  fingerprint: string;
  publicKey: string;
}

interface Round {
  startedAt: number;
  wanted: string[];
  received: string[];
  rejected: string[];
  sent: string[];
  bytesIn: number;
  bytesOut: number;
  /** Every file this device asked for has arrived and is stored (the peer said "sent"). */
  peerFinished: boolean;
  /** The peer confirmed it stored every file it asked this device for ("stored"). */
  weFinished: boolean;
  error: string | null;
  durationMs: number | null;
  done: Promise<void>;
  settle: (error?: Error) => void;
}

const logElement = document.getElementById("log");
const events: string[] = [];
const note = (line: string) => {
  const stamped = `${new Date().toISOString().slice(11, 23)} ${line}`;
  events.push(stamped);
  if (logElement) logElement.textContent = `${stamped}\n${logElement.textContent ?? ""}`;
};

let database: Promise<IDBDatabase> | null = null;
function store(name: "keys" | "files", mode: IDBTransactionMode): Promise<IDBObjectStore> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("keys");
      request.result.createObjectStore("files");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database.then((db) => db.transaction(name, mode).objectStore(name));
}
const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const read = async <T>(name: "keys" | "files", key: string) => (await done((await store(name, "readonly")).get(key))) as T | undefined;
const write = async (name: "keys" | "files", key: string, value: unknown) => {
  await done((await store(name, "readwrite")).put(value, key));
};
const fileIds = async () => (await done((await store("files", "readonly")).getAllKeys())).map(String);

let identity: Identity | null = null;
const roster = new Set<string>();
let initializing: ReturnType<typeof loadIdentity> | null = null;

// The page and the rig may both ask at once; one load answers both, so a device never ends up with
// two certificates.
const init = () => (initializing ??= loadIdentity());

async function loadIdentity(): Promise<{ fingerprint: string; publicKey: string; certificateExpires: string; reused: boolean }> {
  let certificate = await read<RTCCertificate>("keys", "certificate");
  const reused = Boolean(certificate);
  if (!certificate) {
    // The DTLS certificate is the device's stable WebRTC identity: its fingerprint is what a member
    // list would pin, so it is stored and reused instead of being generated per connection.
    const algorithm: EcKeyGenParams & { expires: number } = { name: "ECDSA", namedCurve: "P-256", expires: CERTIFICATE_LIFETIME_MS };
    certificate = await RTCPeerConnection.generateCertificate(algorithm);
    await write("keys", "certificate", certificate);
  }
  let keys = await read<CryptoKeyPair>("keys", "sealing");
  if (!keys) {
    keys = await createDeviceKeys();
    await write("keys", "sealing", keys);
  }
  const sha256 = certificate.getFingerprints().find((value) => value.algorithm === "sha-256");
  if (!sha256?.value) throw new Error("certificate has no SHA-256 fingerprint");
  identity = { certificate, keys, fingerprint: normalizeFingerprint(sha256.value), publicKey: await exportPublicKey(keys.publicKey) };
  roster.add(identity.fingerprint);
  note(`identity ${identity.fingerprint.slice(0, 12)}… (${reused ? "stored" : "new"})`);
  return { fingerprint: identity.fingerprint, publicKey: identity.publicKey, certificateExpires: new Date(certificate.expires).toISOString(), reused };
}

const me = () => {
  if (!identity) throw new Error("call init() first");
  return identity;
};

let connection: RTCPeerConnection | null = null;
let channel: RTCDataChannel | null = null;
let peer: { fingerprint: string; member: boolean; publicKey: string | null } | null = null;
let openedAt: number | null = null;
let remoteAppliedAt: number | null = null;
let refused = false;
let abortAfterBytes: number | null = null;
let round: Round | null = null;
let incoming: { id: string; size: number; chunks: Uint8Array[]; received: number; unrequested: boolean } | null = null;
// A test hook: files named here are left out when sending, as if the sender had lost them.
const skipOnSend = new Set<string>();

const memberNow = () => Boolean(peer && roster.has(peer.fingerprint));

function close(reason = "closed by the page") {
  if (round && !round.durationMs) round.settle(new Error(reason));
  incoming = null;
  channel?.close();
  connection?.close();
  channel = null;
  connection = null;
}

function fresh(): RTCPeerConnection {
  close("replaced by a new connection");
  peer = null;
  openedAt = null;
  remoteAppliedAt = null;
  refused = false;
  // No ICE servers: no STUN, no TURN. Only host candidates on the device's own interfaces.
  const created = new RTCPeerConnection({ iceServers: [], certificates: [me().certificate] });
  created.addEventListener("connectionstatechange", () => note(`connection ${created.connectionState}`));
  created.addEventListener("iceconnectionstatechange", () => note(`ice ${created.iceConnectionState}`));
  connection = created;
  return created;
}

function gathered(target: RTCPeerConnection, timeoutMs = 5000): Promise<string> {
  return new Promise((resolve) => {
    const finish = () => resolve(target.localDescription?.sdp ?? "");
    if (target.iceGatheringState === "complete") return finish();
    target.addEventListener("icegatheringstatechange", () => target.iceGatheringState === "complete" && finish());
    setTimeout(finish, timeoutMs);
  });
}

const addressKind = (address: string) => (address.endsWith(".local") ? "mdns" : address.includes(":") ? "ipv6" : "ipv4");

function describe(details: SetupDetails, includeFingerprint: boolean, startedAt: number) {
  const bytes = encodeDetails(details, { includeFingerprint });
  const code = toCode(bytes);
  return {
    code,
    bytes: bytes.length,
    characters: code.length,
    qrVersion: qrVersionFor(code),
    fingerprintIncluded: includeFingerprint,
    candidates: details.candidates.map((candidate) => `${candidate.protocol}/${addressKind(candidate.address)}`),
    gatherMs: Math.round(performance.now() - startedAt),
  };
}

function remoteFingerprint(details: SetupDetails, pinned: string | null): string {
  const value = details.fingerprint ?? (pinned ? normalizeFingerprint(pinned) : null);
  if (!value) throw new Error("the code carries no fingerprint and none is pinned");
  return value;
}

async function offer({ includeFingerprint = true } = {}) {
  const startedAt = performance.now();
  const created = fresh();
  attach(created.createDataChannel("sync", { ordered: true }));
  await created.setLocalDescription(await created.createOffer());
  return describe(detailsFromSdp(await gathered(created), "offer"), includeFingerprint, startedAt);
}

async function answer(code: string, { pinned = null as string | null, includeFingerprint = true } = {}) {
  const details = decodeDetails(fromCode(code));
  if (details.kind !== "offer") throw new Error("expected an offer code");
  const startedAt = performance.now();
  const created = fresh();
  created.addEventListener("datachannel", (event) => attach(event.channel));
  peer = { fingerprint: remoteFingerprint(details, pinned), member: false, publicKey: null };
  await created.setRemoteDescription({ type: "offer", sdp: sdpFromDetails(details, pinned) });
  remoteAppliedAt = performance.now();
  await created.setLocalDescription(await created.createAnswer());
  return describe(detailsFromSdp(await gathered(created), "answer"), includeFingerprint, startedAt);
}

async function complete(code: string, { pinned = null as string | null } = {}) {
  const details = decodeDetails(fromCode(code));
  if (details.kind !== "answer") throw new Error("expected an answer code");
  if (!connection) throw new Error("make an offer first");
  peer = { fingerprint: remoteFingerprint(details, pinned), member: false, publicKey: null };
  await connection.setRemoteDescription({ type: "answer", sdp: sdpFromDetails(details, pinned) });
  remoteAppliedAt = performance.now();
  return true;
}

function attach(next: RTCDataChannel) {
  channel = next;
  next.binaryType = "arraybuffer";
  next.bufferedAmountLowThreshold = 1024 * 1024;
  next.addEventListener("open", () => {
    openedAt = performance.now();
    // DTLS has checked the peer's certificate against the fingerprint this page put in the remote
    // description, so the fingerprint names the peer. Only a member of the roster may sync.
    const member = Boolean(peer && roster.has(peer.fingerprint));
    if (peer) peer.member = member;
    if (!member) {
      refused = true;
      note(`refused ${peer?.fingerprint.slice(0, 12) ?? "unknown"}…: not in the roster`);
      close("peer is not a member");
      return;
    }
    note(`open with ${peer!.fingerprint.slice(0, 12)}…`);
    next.send(JSON.stringify({ t: "id", publicKey: me().publicKey }));
  });
  next.addEventListener("close", () => {
    note("channel closed");
    if (round && !round.durationMs) round.settle(new Error("channel closed"));
  });
  // Messages are handled one at a time, in order: a file is stored before the "sent" that follows it
  // can finish the round.
  let inbox: Promise<void> = Promise.resolve();
  next.addEventListener("message", (event) => {
    inbox = inbox
      .then(() => handle(event.data))
      .catch((error) => {
        note(`message failed: ${String(error)}`);
        round?.settle(error instanceof Error ? error : new Error(String(error)));
      });
  });
}

async function waitOpen(timeoutMs = 15000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs && !refused && channel?.readyState !== "open") {
    if (connection?.connectionState === "failed" || channel?.readyState === "closed") break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { open: channel?.readyState === "open", refused, ...(await status()) };
}

async function status() {
  let pair: Record<string, unknown> | null = null;
  if (connection) {
    const stats = await connection.getStats();
    stats.forEach((entry) => {
      if (entry.type !== "transport" || !entry.selectedCandidatePairId) return;
      const chosen = stats.get(entry.selectedCandidatePairId);
      const local = chosen && stats.get(chosen.localCandidateId);
      const remote = chosen && stats.get(chosen.remoteCandidateId);
      pair = {
        local: local && { type: local.candidateType, protocol: local.protocol, addressKind: addressKind(String(local.address ?? "")) },
        remote: remote && { type: remote.candidateType, protocol: remote.protocol, addressKind: addressKind(String(remote.address ?? "")) },
        rttMs: typeof chosen?.currentRoundTripTime === "number" ? Math.round(chosen.currentRoundTripTime * 1000) : null,
      };
    });
  }
  return {
    connectionState: connection?.connectionState ?? "none",
    iceConnectionState: connection?.iceConnectionState ?? "none",
    channel: channel?.readyState ?? "none",
    peer: peer && { fingerprint: peer.fingerprint, member: peer.member, publicKeyKnown: Boolean(peer.publicKey) },
    msToOpen: openedAt && remoteAppliedAt ? Math.round(openedAt - remoteAppliedAt) : null,
    pair,
  };
}

function sendOn(line: RTCDataChannel, message: unknown) {
  if (line.readyState !== "open") throw new Error("channel is not open");
  if (message instanceof ArrayBuffer) line.send(message);
  else line.send(typeof message === "string" ? message : JSON.stringify(message));
}

function send(message: unknown) {
  if (!channel) throw new Error("channel is not open");
  sendOn(channel, message);
}

async function drainOn(open: RTCDataChannel) {
  if (open.bufferedAmount <= HIGH_WATER_BYTES || open.readyState !== "open") return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      open.removeEventListener("bufferedamountlow", finish);
      open.removeEventListener("close", finish);
      resolve();
    };
    open.addEventListener("bufferedamountlow", finish);
    open.addEventListener("close", finish);
  });
}

function newRound(): Round {
  let settle!: (error?: Error) => void;
  const created: Round = {
    startedAt: performance.now(),
    wanted: [],
    received: [],
    rejected: [],
    sent: [],
    bytesIn: 0,
    bytesOut: 0,
    peerFinished: false,
    weFinished: false,
    error: null,
    durationMs: null,
    done: new Promise<void>((resolve, reject) => {
      settle = (error?: Error) => {
        if (created.durationMs !== null) return;
        created.durationMs = Math.round(performance.now() - created.startedAt);
        if (error) {
          created.error = error.message;
          reject(error);
        } else resolve();
      };
    }),
    settle: (error?: Error) => settle(error),
  };
  created.done.catch(() => undefined);
  return created;
}

function maybeFinish() {
  if (round && round.peerFinished && round.weFinished) round.settle();
}

async function startRound() {
  if (round && round.durationMs === null) return round;
  round = newRound();
  send({ t: "have", ids: await fileIds() });
  return round;
}

async function sendFiles(ids: string[], active: Round, line: RTCDataChannel) {
  // A transfer belongs to the connection and the round it started on. It stops rather than write
  // onto a replacement connection, or keep sending to a peer that has left the roster.
  const post = (message: unknown) => {
    if (channel !== line || round !== active) throw new Error("the connection this transfer started on was replaced");
    if (!memberNow()) throw new Error("the peer is no longer a member");
    sendOn(line, message);
  };
  for (const id of ids) {
    if (skipOnSend.has(id)) continue;
    const held = await read<HeldFile>("files", id);
    if (!held) continue;
    post({ t: "file", id, size: held.size });
    const bytes = new Uint8Array(held.bytes);
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      await drainOn(line);
      const piece = bytes.slice(offset, offset + CHUNK_BYTES);
      post(piece.buffer);
      active.bytesOut += piece.length;
    }
    post({ t: "end", id });
    active.sent.push(id);
  }
  // The round is not over for this side until the peer names every file as stored ("stored").
  post({ t: "sent" });
}

async function handle(data: string | ArrayBuffer) {
  if (!memberNow()) {
    close("the peer is no longer a member");
    return;
  }
  if (data instanceof ArrayBuffer) {
    if (!incoming || !round) throw new Error("file data outside a file");
    incoming.received += data.byteLength;
    // Bytes of a file nobody asked for, or beyond the size its header gave, are counted and never kept.
    if (incoming.received > incoming.size) incoming.unrequested = true;
    if (!incoming.unrequested) incoming.chunks.push(new Uint8Array(data));
    round.bytesIn += data.byteLength;
    if (abortAfterBytes !== null && incoming.received >= abortAfterBytes) {
      // Simulates the receiving device leaving mid-file: the partial file is dropped, never stored.
      abortAfterBytes = null;
      note(`leaving after ${incoming.received} bytes of ${incoming.id.slice(0, 12)}…`);
      close("left mid-file");
    }
    return;
  }
  const message = JSON.parse(data) as { t: string; ids?: string[]; id?: string; size?: number; publicKey?: string; ok?: boolean };
  if (message.t === "id") {
    if (peer) peer.publicKey = message.publicKey ?? null;
    return;
  }
  if (message.t === "have") {
    const active = await startRound();
    active.wanted = missingFrom(await fileIds(), message.ids ?? []);
    send({ t: "want", ids: active.wanted });
    return;
  }
  if (message.t === "want") {
    const active = round;
    const line = channel;
    if (!active || !line) throw new Error("a request for files outside a round");
    // Sending runs beside the inbox, so files the peer sends meanwhile are still taken in. A failure
    // settles the round it belongs to, never a later one.
    sendFiles(message.ids ?? [], active, line).catch((error) => active.settle(error instanceof Error ? error : new Error(String(error))));
    return;
  }
  if (message.t === "file") {
    if (incoming) throw new Error("a file began before the last one ended");
    const id = message.id!;
    // Only a file this round asked for, and has not already taken in, is buffered.
    const unrequested = !round || !round.wanted.includes(id) || round.received.includes(id) || round.rejected.includes(id);
    incoming = { id, size: message.size!, chunks: [], received: 0, unrequested };
    return;
  }
  if (message.t === "end") {
    const file = incoming;
    incoming = null;
    if (!file || file.id !== message.id) throw new Error("file end without its start");
    if (file.unrequested) {
      note(`dropped ${file.id.slice(0, 12)}…: not asked for`);
      return;
    }
    const bytes = new Uint8Array(file.received);
    let offset = 0;
    for (const chunk of file.chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    // A file is named by the hash of its sealed bytes, so a damaged or substituted file is refused.
    if (file.received !== file.size || (await sha256Hex(bytes)) !== file.id) {
      round?.rejected.push(file.id);
      return;
    }
    await write("files", file.id, { bytes: bytes.buffer, size: bytes.length, from: peer?.fingerprint ?? null, storedAt: new Date().toISOString() } satisfies HeldFile);
    round?.received.push(file.id);
    return;
  }
  if (message.t === "sent") {
    // The inbox handles messages in order, so every file before this "sent" is already stored or
    // refused. The receiver confirms only when every file it asked for arrived and passed.
    if (!round) return;
    const problem = describeShortfall(receiverShortfall(round.wanted, round.received, round.rejected));
    send({ t: "stored", ok: !problem, ids: round.received });
    if (problem) {
      round.settle(new Error(problem));
      return;
    }
    round.peerFinished = true;
    maybeFinish();
    return;
  }
  if (message.t === "stored") {
    if (!round) return;
    const notStored = unconfirmed(round.sent, message.ids ?? []);
    if (!message.ok || notStored.length > 0) {
      round.settle(new Error(`the peer did not confirm ${notStored.length} of ${round.sent.length} file(s) sent${message.ok ? "" : ", and reported files missing"}`));
      return;
    }
    round.weFinished = true;
    maybeFinish();
  }
}

async function sync({ timeoutMs = 120000 } = {}) {
  if (!memberNow() || channel?.readyState !== "open") throw new Error("no open connection with a member");
  const active = await startRound();
  const timer = setTimeout(() => active.settle(new Error(`sync did not finish within ${timeoutMs} ms`)), timeoutMs);
  try {
    await active.done;
  } catch {
    // The round records its own error; the caller reads it from the result.
  } finally {
    clearTimeout(timer);
  }
  return lastRound();
}

function lastRound() {
  if (!round) return null;
  const { done: _done, settle: _settle, ...rest } = round;
  const seconds = round.durationMs ? round.durationMs / 1000 : null;
  return { ...rest, megabytesPerSecond: seconds ? Math.round(((rest.bytesIn + rest.bytesOut) / 1048576 / seconds) * 10) / 10 : null };
}

async function createFile({ sizeBytes, forPublicKey }: { sizeBytes: number; forPublicKey: string }) {
  const plaintext = new Uint8Array(sizeBytes);
  for (let offset = 0; offset < sizeBytes; offset += 65536) {
    crypto.getRandomValues(plaintext.subarray(offset, Math.min(offset + 65536, sizeBytes)));
  }
  const sealed = await seal(plaintext, forPublicKey);
  const id = await sha256Hex(sealed);
  await write("files", id, { bytes: sealed.buffer as ArrayBuffer, size: sealed.length, from: null, storedAt: new Date().toISOString() } satisfies HeldFile);
  return { id, sealedBytes: sealed.length, plaintextSha256: await sha256Hex(plaintext) };
}

async function openAll() {
  const results = [];
  for (const id of await fileIds()) {
    const held = await read<HeldFile>("files", id);
    if (!held) continue;
    const plaintext = await open(new Uint8Array(held.bytes), me().keys.privateKey);
    results.push({ id, size: held.size, carriedFrom: held.from, opened: Boolean(plaintext), plaintextSha256: plaintext ? await sha256Hex(plaintext) : null });
  }
  return results;
}

declare global {
  interface Window {
    __sync: unknown;
  }
}

window.__sync = {
  ready: true,
  init,
  setRoster: (fingerprints: string[]) => {
    roster.clear();
    roster.add(me().fingerprint);
    for (const value of fingerprints) roster.add(normalizeFingerprint(value));
    // A peer removed from the roster is disconnected at once, not at its next sync.
    if (peer) {
      peer.member = roster.has(peer.fingerprint);
      if (!peer.member && channel) close("the peer was removed from the roster");
    }
    return [...roster];
  },
  skipOnSend: (ids: string[]) => {
    skipOnSend.clear();
    for (const id of ids) skipOnSend.add(id);
    return true;
  },
  offer,
  answer,
  complete,
  waitOpen,
  status,
  sync,
  lastRound,
  close: () => {
    close();
    return true;
  },
  leaveAfterBytes: (bytes: number) => {
    abortAfterBytes = bytes;
    return true;
  },
  createFile,
  fileIds,
  openAll,
  events: () => events.slice(-60),
};

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const mine = element<HTMLTextAreaElement>("mine");
const theirs = element<HTMLTextAreaElement>("theirs");
const run = (label: string, action: () => Promise<unknown>) =>
  action().then(
    (result) => note(`${label}: ${JSON.stringify(result)}`),
    (error) => note(`${label} failed: ${String(error?.message ?? error)}`),
  );

element("make-code").addEventListener("click", () =>
  run("offer", async () => {
    const result = await offer();
    mine.value = result.code;
    return { characters: result.characters, qrVersion: result.qrVersion, candidates: result.candidates };
  }),
);
element("use-code").addEventListener("click", () =>
  run("their code", async () => {
    const details = decodeDetails(fromCode(theirs.value));
    // A manual run trusts the peer whose code was pasted, as pairing would; the rig sets a roster.
    if (details.fingerprint) roster.add(details.fingerprint);
    if (details.kind === "offer") {
      const result = await answer(theirs.value);
      mine.value = result.code;
      return { answered: true, characters: result.characters, qrVersion: result.qrVersion };
    }
    await complete(theirs.value);
    return waitOpen();
  }),
);
element("send-file").addEventListener("click", () =>
  run("send 10 MB", async () => {
    if (!peer?.publicKey) throw new Error("not connected to a member yet");
    const file = await createFile({ sizeBytes: 10 * 1024 * 1024, forPublicKey: peer.publicKey });
    return { created: file.id.slice(0, 12), sync: await sync() };
  }),
);
element("sync").addEventListener("click", () => run("sync", () => sync()));
element("open-files").addEventListener("click", () => run("open", () => openAll()));

init().then(
  (result) => note(`ready; fingerprint ${result.fingerprint}`),
  (error) => note(`init failed: ${String(error)}`),
);
