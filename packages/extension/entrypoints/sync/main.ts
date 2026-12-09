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
const MAX_FILE_BYTES = 64 * 1024 * 1024;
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
  reused: boolean;
}

interface Peer {
  fingerprint: string;
  member: boolean;
  publicKey: string | null;
}

interface IncomingFile {
  id: string;
  size: number;
  chunks: Uint8Array[];
  received: number;
  unrequested: boolean;
}

interface Round {
  sequence: number;
  line: RTCDataChannel;
  peer: Peer;
  inventory: Promise<string[]>;
  incoming: IncomingFile | null;
  startedAt: number;
  wanted: string[];
  received: string[];
  rejected: string[];
  sent: string[];
  sendPhase: "waiting" | "sending" | "sent";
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
function putAndCommit(objectStore: IDBObjectStore, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const { transaction } = objectStore;
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
    objectStore.put(value, key);
  });
}
const write = async (name: "keys" | "files", key: string, value: unknown) => {
  await putAndCommit(await store(name, "readwrite"), key, value);
};
const fileIds = async () => (await done((await store("files", "readonly")).getAllKeys())).map(String);

let identity: Identity | null = null;
const roster = new Set<string>();
let initializing: ReturnType<typeof loadIdentity> | null = null;

// The page and the rig may both ask at once; one load answers both, so a device never ends up with
// two certificates.
async function init() {
  const current = await (initializing ??= loadIdentity().finally(() => { initializing = null; }));
  const { fingerprint, publicKey, certificate, reused } = current;
  return { fingerprint, publicKey, certificateExpires: new Date(certificate.expires).toISOString(), reused };
}

async function loadIdentity(): Promise<Identity> {
  if (identity && identity.certificate.expires > Date.now()) return identity;
  let certificate = await read<RTCCertificate>("keys", "certificate");
  const expired = certificate !== undefined && certificate.expires <= Date.now();
  const reused = certificate !== undefined && !expired;
  if (!certificate || expired) {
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
  const next = { certificate, keys, fingerprint: normalizeFingerprint(sha256.value), publicKey: await exportPublicKey(keys.publicKey), reused };
  if (identity) roster.delete(identity.fingerprint);
  identity = next;
  roster.add(identity.fingerprint);
  if (expired) note(`certificate renewed. Update the member list with fingerprint ${identity.fingerprint}`);
  else note(`identity ${identity.fingerprint.slice(0, 12)}… (${reused ? "stored" : "new"})`);
  return identity;
}

const me = () => {
  if (!identity) throw new Error("call init() first");
  return identity;
};

let connection: RTCPeerConnection | null = null;
let channel: RTCDataChannel | null = null;
let peer: Peer | null = null;
let openedAt: number | null = null;
let remoteAppliedAt: number | null = null;
let refused = false;
let abortAfterBytes: number | null = null;
let round: Round | null = null;
// A test hook: files named here are left out when sending, as if the sender had lost them.
const skipOnSend = new Set<string>();

const memberNow = () => Boolean(peer && roster.has(peer.fingerprint));

function close(reason = "closed by the page") {
  const line = channel;
  const current = connection;
  channel = null;
  connection = null;
  round?.settle(new Error(reason));
  line?.close();
  current?.close();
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
  await init();
  const created = fresh();
  attach(created, created.createDataChannel("sync", { ordered: true }));
  await created.setLocalDescription(await created.createOffer());
  return describe(detailsFromSdp(await gathered(created), "offer"), includeFingerprint, startedAt);
}

async function answer(code: string, { pinned = null as string | null, includeFingerprint = true } = {}) {
  const details = decodeDetails(fromCode(code));
  if (details.kind !== "offer") throw new Error("expected an offer code");
  const startedAt = performance.now();
  await init();
  const created = fresh();
  created.addEventListener("datachannel", (event) => attach(created, event.channel));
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

function attach(owner: RTCPeerConnection, next: RTCDataChannel) {
  if (connection !== owner || channel) {
    next.close();
    return;
  }
  channel = next;
  next.binaryType = "arraybuffer";
  next.bufferedAmountLowThreshold = 1024 * 1024;
  next.addEventListener("open", () => {
    if (channel !== next) return;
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
    if (channel !== next) return;
    note("channel closed");
    if (round?.line === next) round.settle(new Error("channel closed"));
  });
  // Messages are handled one at a time, in order: a file is stored before the "sent" that follows it
  // can finish the round.
  let inbox: Promise<void> = Promise.resolve();
  next.addEventListener("message", (event) => {
    inbox = inbox.then(() => handle(next, event.data));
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

const asError = (error: unknown) => error instanceof Error ? error : new Error(String(error));

function isActive(active: Round): boolean {
  return active === round &&
    active.line === channel &&
    active.peer === peer &&
    active.durationMs === null &&
    active.line.readyState === "open" &&
    roster.has(active.peer.fingerprint);
}

function requireActive(active: Round) {
  if (!isActive(active)) throw new Error("the sync round's connection was replaced or closed");
}

function sendRound(active: Round, message: SyncMessage | ArrayBuffer) {
  requireActive(active);
  sendOn(active.line, message instanceof ArrayBuffer ? message : { ...message, round: active.sequence });
}

function newRound(line: RTCDataChannel, other: Peer, sequence: number): Round {
  let settle!: (error?: Error) => void;
  const created: Round = {
    sequence,
    line,
    peer: other,
    inventory: fileIds()
      .then((ids) => {
        sendRound(created, { t: "have", ids });
        return ids;
      })
      .catch((error) => {
        created.settle(asError(error));
        throw error;
      }),
    incoming: null,
    startedAt: performance.now(),
    wanted: [],
    received: [],
    rejected: [],
    sent: [],
    sendPhase: "waiting",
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
        created.incoming = null;
        if (error) {
          created.error = error.message;
          reject(error);
        } else resolve();
      };
    }),
    settle: (error?: Error) => settle(error),
  };
  created.inventory.catch(() => undefined);
  created.done.catch(() => undefined);
  return created;
}

function maybeFinish(active: Round) {
  if (active.peerFinished && active.weFinished) active.settle();
}

function startRound(line: RTCDataChannel, peerSequence?: number) {
  if (line !== channel || line.readyState !== "open" || !peer || !roster.has(peer.fingerprint)) {
    throw new Error("no open connection with a member");
  }
  const previous = round?.line === line ? round : null;
  if (peerSequence === undefined && previous && isActive(previous)) return previous;
  // Both peers pick the same next number when they start at the same time.
  const sequence = peerSequence ?? (previous?.sequence ?? 0) + 1;
  if (!Number.isSafeInteger(sequence)) throw new Error("the sync round sequence is exhausted");
  round?.settle(new Error("replaced by a new sync round"));
  round = newRound(line, peer, sequence);
  return round;
}

async function sendFiles(ids: string[], active: Round) {
  for (const id of ids) {
    if (skipOnSend.has(id)) continue;
    const held = await read<HeldFile>("files", id);
    if (!held) continue;
    sendRound(active, { t: "file", id, size: held.size });
    const bytes = new Uint8Array(held.bytes);
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      await drainOn(active.line);
      const piece = bytes.slice(offset, offset + CHUNK_BYTES);
      sendRound(active, piece.buffer);
      active.bytesOut += piece.length;
    }
    sendRound(active, { t: "end", id });
    active.sent.push(id);
  }
  // The round is not over for this side until the peer names every file as stored ("stored").
  sendRound(active, { t: "sent" });
  active.sendPhase = "sent";
}

interface SyncMessage {
  t: string;
  round?: number;
  ids?: string[];
  id?: string;
  size?: number;
  publicKey?: string;
  ok?: boolean;
}

async function handle(line: RTCDataChannel, data: string | ArrayBuffer) {
  if (channel !== line || line.readyState !== "open") return;
  if (!memberNow()) {
    close("the peer is no longer a member");
    return;
  }
  let active = round?.line === line ? round : null;
  try {
    const message = data instanceof ArrayBuffer ? data : JSON.parse(data) as SyncMessage;
    if (!(message instanceof ArrayBuffer)) {
      if (message.t === "id") {
        if (peer) peer.publicKey = message.publicKey ?? null;
        return;
      }
      const sequence = message.round;
      if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 1) return;
      if (message.t === "have" && (!active || sequence > active.sequence)) {
        active = startRound(line, sequence);
      }
      if (!active || !isActive(active) || active.sequence !== sequence) return;
      if (message.t === "have") {
        const ids = await active.inventory;
        requireActive(active);
        active.wanted = missingFrom(ids, message.ids ?? []);
        sendRound(active, { t: "want", ids: active.wanted });
        return;
      }
    }
    if (active && isActive(active)) await handleRoundMessage(active, message);
  } catch (error) {
    if (channel === line) note(`message failed: ${String(error)}`);
    active?.settle(asError(error));
  }
}

async function handleRoundMessage(active: Round, message: SyncMessage | ArrayBuffer) {
  if (message instanceof ArrayBuffer) {
    const file = active.incoming;
    // Chunks on this ordered channel belong to their preceding file header. A header from an older
    // round is ignored, so its trailing chunks can arrive with no file open.
    if (!file) return;
    file.received += message.byteLength;
    // Bytes of a file nobody asked for, or beyond the size its header gave, are counted and never kept.
    if (file.received > file.size) {
      file.unrequested = true;
      file.chunks.length = 0;
    }
    if (!file.unrequested) file.chunks.push(new Uint8Array(message));
    active.bytesIn += message.byteLength;
    if (abortAfterBytes !== null && file.received >= abortAfterBytes) {
      // Simulates the receiving device leaving mid-file: the partial file is dropped, never stored.
      abortAfterBytes = null;
      note(`leaving after ${file.received} bytes of ${file.id.slice(0, 12)}…`);
      close("left mid-file");
    }
    return;
  }
  if (message.t === "want") {
    if (active.sendPhase !== "waiting") return;
    active.sendPhase = "sending";
    // Sending runs beside the inbox, so files the peer sends meanwhile are still taken in. A failure
    // settles the round it belongs to, never a later one.
    sendFiles(message.ids ?? [], active).catch((error) => active.settle(asError(error)));
    return;
  }
  if (message.t === "file") {
    if (active.incoming) throw new Error("a file began before the last one ended");
    const { id, size } = message;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_BYTES) {
      throw new Error(`invalid file size: expected 1 to ${MAX_FILE_BYTES} bytes`);
    }
    if (typeof id !== "string") throw new Error("file has no ID");
    // Only a file this round asked for, and has not already taken in, is buffered.
    const unrequested = !active.wanted.includes(id) || active.received.includes(id) || active.rejected.includes(id);
    active.incoming = { id, size, chunks: [], received: 0, unrequested };
    return;
  }
  if (message.t === "end") {
    const file = active.incoming;
    active.incoming = null;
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
    const valid = file.received === file.size && (await sha256Hex(bytes)) === file.id;
    requireActive(active);
    if (!valid) {
      active.rejected.push(file.id);
      return;
    }
    const files = await store("files", "readwrite");
    requireActive(active);
    await putAndCommit(files, file.id, {
      bytes: bytes.buffer,
      size: bytes.length,
      from: active.peer.fingerprint,
      storedAt: new Date().toISOString(),
    } satisfies HeldFile);
    if (isActive(active)) active.received.push(file.id);
    return;
  }
  if (message.t === "sent") {
    // The inbox handles messages in order, so every file before this "sent" is already stored or
    // refused. The receiver confirms only when every file it asked for arrived and passed.
    const problem = describeShortfall(receiverShortfall(active.wanted, active.received, active.rejected));
    sendRound(active, { t: "stored", ok: !problem, ids: active.received });
    if (problem) {
      active.settle(new Error(problem));
      return;
    }
    active.peerFinished = true;
    maybeFinish(active);
    return;
  }
  if (message.t === "stored") {
    if (active.sendPhase !== "sent") return;
    const notStored = unconfirmed(active.sent, message.ids ?? []);
    if (!message.ok || notStored.length > 0) {
      active.settle(new Error(`the peer did not confirm ${notStored.length} of ${active.sent.length} file(s) sent${message.ok ? "" : ", and reported files missing"}`));
      return;
    }
    active.weFinished = true;
    maybeFinish(active);
  }
}

async function sync({ timeoutMs = 120000 } = {}) {
  if (!channel) throw new Error("no open connection with a member");
  const active = startRound(channel);
  const timer = setTimeout(() => active.settle(new Error(`sync did not finish within ${timeoutMs} ms`)), timeoutMs);
  try {
    await active.done;
  } catch {
    // The round records its own error; the caller reads it from the result.
  } finally {
    clearTimeout(timer);
  }
  return lastRound(active);
}

function lastRound(active = round) {
  if (!active) return null;
  const {
    sequence: _sequence,
    line: _line,
    peer: _peer,
    inventory: _inventory,
    incoming: _incoming,
    sendPhase: _sendPhase,
    done: _done,
    settle: _settle,
    ...rest
  } = active;
  const seconds = rest.durationMs ? rest.durationMs / 1000 : null;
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
