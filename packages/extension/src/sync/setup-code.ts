// A setup code: the few values two browsers must swap before a WebRTC data channel can open, packed
// small enough for a QR code. It replaces a signalling server when both devices are on one Wi-Fi.
//
// A data-channel-only session needs only the ICE username fragment and password, the DTLS
// certificate fingerprint and the host candidates; every other SDP line is the same on every
// device and is rebuilt locally. When a peer's fingerprint is already known from pairing, the code
// leaves it out and the receiver supplies the pinned value instead.

export interface SetupCandidate {
  protocol: "udp" | "tcp";
  /** An IPv4 or IPv6 literal, or a browser's mDNS name (`<uuid>.local`). */
  address: string;
  port: number;
}

export interface SetupDetails {
  kind: "offer" | "answer";
  ufrag: string;
  pwd: string;
  /** SHA-256 certificate fingerprint as 64 lower-case hex digits, or null when the peer pins it. */
  fingerprint: string | null;
  candidates: SetupCandidate[];
}

const VERSION = 1;
const PREFIX = "GGS1";
const MDNS = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/;

/** Lower-case hex with no separators, so pinned and decoded values compare as plain strings. */
export function normalizeFingerprint(value: string): string {
  const hex = value.replace(/^sha-256\s+/i, "").replace(/:/g, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("not a SHA-256 fingerprint");
  return hex;
}

/** Reads the values a setup code carries from a complete local description. */
export function detailsFromSdp(sdp: string, kind: SetupDetails["kind"]): SetupDetails {
  const lines = sdp.split(/\r?\n/);
  const value = (prefix: string) => lines.find((line) => line.startsWith(prefix))?.slice(prefix.length).trim();
  const ufrag = value("a=ice-ufrag:");
  const pwd = value("a=ice-pwd:");
  const fingerprint = value("a=fingerprint:");
  if (!ufrag || !pwd || !fingerprint) throw new Error("description lacks ICE credentials or a fingerprint");
  if (!/^sha-256 /i.test(fingerprint)) throw new Error("only SHA-256 fingerprints are supported");
  const candidates: SetupCandidate[] = [];
  for (const line of lines) {
    if (!line.startsWith("a=candidate:")) continue;
    // a=candidate:<foundation> <component> <protocol> <priority> <address> <port> typ <type> ...
    const [, component, protocol, , address, port, , type] = line.slice(12).split(" ");
    if (component !== "1" || type !== "host" || !address || !port) continue;
    // TCP host candidates add bytes and are not needed on one LAN.
    if (protocol?.toLowerCase() !== "udp") continue;
    candidates.push({ protocol: "udp", address, port: Number(port) });
  }
  if (candidates.length === 0) throw new Error("no host candidate: the device has no usable network interface");
  return { kind, ufrag, pwd, fingerprint: normalizeFingerprint(fingerprint), candidates };
}

/** Rebuilds the remote description a browser accepts from a decoded setup code. */
export function sdpFromDetails(details: SetupDetails, pinnedFingerprint: string | null = null): string {
  const fingerprint = details.fingerprint ?? pinnedFingerprint;
  if (!fingerprint) throw new Error("the code carries no fingerprint and none is pinned");
  if (details.fingerprint && pinnedFingerprint && details.fingerprint !== normalizeFingerprint(pinnedFingerprint)) {
    throw new Error("the code's fingerprint is not the pinned one");
  }
  const colon = normalizeFingerprint(fingerprint).toUpperCase().match(/../g)!.join(":");
  return [
    "v=0",
    "o=- 1 2 IN IP4 127.0.0.1",
    "s=-",
    "t=0 0",
    "a=group:BUNDLE 0",
    "a=msid-semantic: WMS",
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "c=IN IP4 0.0.0.0",
    ...details.candidates.map(
      (candidate, index) => `a=candidate:${index + 1} 1 ${candidate.protocol} 2113937151 ${candidate.address} ${candidate.port} typ host`,
    ),
    `a=ice-ufrag:${details.ufrag}`,
    `a=ice-pwd:${details.pwd}`,
    `a=fingerprint:sha-256 ${colon}`,
    `a=setup:${details.kind === "offer" ? "actpass" : "active"}`,
    "a=mid:0",
    "a=sctp-port:5000",
    "a=max-message-size:262144",
    "",
  ].join("\r\n");
}

// --- Binary form -----------------------------------------------------------------------------

function ipv4Bytes(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.map(Number);
}

function ipv6Bytes(address: string): number[] | null {
  if (!address.includes(":") || address.includes("%")) return null;
  const [head, tail] = address.split("::");
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const left = groups(head);
  const right = groups(tail);
  const fill = address.includes("::") ? 8 - left.length - right.length : 0;
  const all = [...left, ...Array(fill).fill("0"), ...right];
  if (all.length !== 8 || all.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null;
  return all.flatMap((group) => {
    const n = parseInt(group, 16);
    return [n >> 8, n & 0xff];
  });
}

function mdnsBytes(address: string): number[] | null {
  const match = MDNS.exec(address.toLowerCase());
  return match ? match.slice(1).join("").match(/../g)!.map((byte) => parseInt(byte, 16)) : null;
}

const hex = (bytes: number[]) => bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Packs the details: version, flags, ICE credentials, fingerprint unless pinned, candidates. */
export function encodeDetails(details: SetupDetails, { includeFingerprint = true } = {}): Uint8Array {
  const out: number[] = [VERSION];
  const withFingerprint = includeFingerprint && details.fingerprint !== null;
  out.push((details.kind === "answer" ? 1 : 0) | (withFingerprint ? 2 : 0));
  for (const text of [details.ufrag, details.pwd]) {
    if (text.length > 255 || !/^[\x21-\x7e]+$/.test(text)) throw new Error("ICE credential is not short printable ASCII");
    out.push(text.length, ...Array.from(text, (char) => char.charCodeAt(0)));
  }
  if (withFingerprint) out.push(...details.fingerprint!.match(/../g)!.map((byte) => parseInt(byte, 16)));
  if (details.candidates.length > 255) throw new Error("too many candidates");
  out.push(details.candidates.length);
  for (const candidate of details.candidates) {
    const v4 = ipv4Bytes(candidate.address);
    const v6 = v4 ? null : ipv6Bytes(candidate.address);
    const mdns = v4 || v6 ? null : mdnsBytes(candidate.address);
    const address = v4 ?? v6 ?? mdns;
    if (!address) throw new Error(`cannot pack candidate address ${candidate.address}`);
    const addressKind = v4 ? 0 : v6 ? 1 : 2;
    out.push(addressKind | (candidate.protocol === "tcp" ? 4 : 0), ...address, candidate.port >> 8, candidate.port & 0xff);
  }
  return Uint8Array.from(out);
}

export function decodeDetails(bytes: Uint8Array): SetupDetails {
  let at = 0;
  const byte = (): number => {
    const value = bytes[at];
    if (value === undefined) throw new Error("setup code is truncated");
    at += 1;
    return value;
  };
  const take = (count: number) => Array.from({ length: count }, byte);
  const version = byte();
  if (version !== VERSION) throw new Error(`unsupported setup code version ${version}`);
  const flags = byte();
  const text = () => String.fromCharCode(...take(byte()));
  const ufrag = text();
  const pwd = text();
  const fingerprint = flags & 2 ? hex(take(32)) : null;
  const count = byte();
  const candidates: SetupCandidate[] = [];
  for (let index = 0; index < count; index++) {
    const kind = byte();
    const addressKind = kind & 3;
    let address: string;
    if (addressKind === 0) address = take(4).join(".");
    else if (addressKind === 1) {
      address = Array.from({ length: 8 }, () => ((byte() << 8) | byte()).toString(16)).join(":");
    } else if (addressKind === 2) {
      const h = hex(take(16));
      address = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`;
    } else throw new Error("unknown candidate address kind");
    const port = (byte() << 8) | byte();
    candidates.push({ protocol: kind & 4 ? "tcp" : "udp", address, port });
  }
  if (at !== bytes.length) throw new Error("setup code has trailing bytes");
  return { kind: flags & 1 ? "answer" : "offer", ufrag, pwd, fingerprint, candidates };
}

// --- Text form, for a QR code in alphanumeric mode -------------------------------------------

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Base32 (RFC 4648, no padding) after a fixed prefix. Every character is in QR's alphanumeric set. */
export function toCode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let text = PREFIX;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) text += BASE32[(value << (5 - bits)) & 31];
  return text;
}

export function fromCode(code: string): Uint8Array {
  const text = code.trim().toUpperCase();
  if (!text.startsWith(PREFIX)) throw new Error("not a Green Goods setup code");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.slice(PREFIX.length)) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new Error(`invalid character ${char} in setup code`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

// QR capacity in alphanumeric mode at error-correction level M, versions 1 to 20 (ISO/IEC 18004).
const ALPHANUMERIC_M = [20, 38, 61, 90, 122, 154, 178, 221, 262, 311, 366, 419, 483, 528, 600, 656, 734, 816, 909, 970];

/** The smallest QR version that holds the code at level M, or null above version 20. */
export function qrVersionFor(code: string): number | null {
  const index = ALPHANUMERIC_M.findIndex((capacity) => capacity >= code.length);
  return index === -1 ? null : index + 1;
}
