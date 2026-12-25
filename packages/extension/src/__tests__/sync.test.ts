import { describe, expect, it } from "vitest";
import { describeShortfall, receiverShortfall, unconfirmed } from "../sync/round";
import { createDeviceKeys, exportPublicKey, missingFrom, open, seal, sha256Hex } from "../sync/sealed";
import {
  decodeDetails,
  detailsFromSdp,
  encodeDetails,
  fromCode,
  normalizeFingerprint,
  qrVersionFor,
  sdpFromDetails,
  toCode,
} from "../sync/setup-code";

// An offer and an answer captured from two headless Brave Beta 159 processes on 28 November 2026,
// with no ICE servers: one mDNS host candidate each.
const OFFER =
  "v=0\r\no=- 1967049379135153725 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\na=extmap-allow-mixed\r\na=msid-semantic: WMS\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=candidate:2106073513 1 udp 2113937151 0ac0f3ce-bb91-4b2b-b990-5364497b9913.local 61552 typ host generation 0 network-cost 999\r\na=ice-ufrag:kBJR\r\na=ice-pwd:3y2Qfr7PTJxZ5rdE26qjFnpf\r\na=ice-options:trickle\r\na=fingerprint:sha-256 DE:89:44:41:14:6A:3C:2A:3F:D5:12:CD:9E:17:AB:90:4F:8F:25:BD:A1:CA:75:EC:77:52:6E:49:65:C1:E3:04\r\na=setup:actpass\r\na=mid:0\r\na=sctp-port:5000\r\na=max-message-size:262144\r\n";
const ANSWER_WITH_TWO =
  "v=0\r\no=- 5492161882510963841 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=candidate:1 1 udp 2113937151 192.168.50.188 58766 typ host generation 0\r\na=candidate:2 1 udp 2113937151 fe80::1c2b:3aff:fe4d:5e6f 58767 typ host generation 0\r\na=candidate:3 1 tcp 1518280447 192.168.50.188 9 typ host tcptype active\r\na=candidate:4 1 udp 1677729535 203.0.113.7 40000 typ srflx raddr 0.0.0.0 rport 0\r\na=ice-ufrag:6QZX\r\na=ice-pwd:j87MhCHePYSrnSLjVPVYKdKR\r\na=fingerprint:sha-256 8A:63:48:F9:45:1B:1D:14:DA:E1:8A:F7:CA:62:02:A8:29:F7:D0:95:79:4B:65:3F:22:8A:5F:25:1D:8C:84:8E\r\na=setup:active\r\na=mid:0\r\n";

describe("setup codes", () => {
  it("round-trips a captured offer and rebuilds a description with the same values", () => {
    const details = detailsFromSdp(OFFER, "offer");
    expect(details.candidates).toEqual([{ protocol: "udp", address: "0ac0f3ce-bb91-4b2b-b990-5364497b9913.local", port: 61552 }]);
    const code = toCode(encodeDetails(details));
    expect(decodeDetails(fromCode(code))).toEqual(details);
    const rebuilt = sdpFromDetails(decodeDetails(fromCode(code)));
    expect(rebuilt).toContain("a=ice-ufrag:kBJR\r\n");
    expect(rebuilt).toContain("a=fingerprint:sha-256 DE:89:44:41:14:6A:3C:2A:3F:D5:12:CD:9E:17:AB:90:4F:8F:25:BD:A1:CA:75:EC:77:52:6E:49:65:C1:E3:04\r\n");
    expect(rebuilt).toContain("a=setup:actpass\r\n");
    expect(rebuilt).toContain("0ac0f3ce-bb91-4b2b-b990-5364497b9913.local 61552 typ host");
  });

  it("keeps only UDP host candidates, and packs IPv4 and IPv6 literals", () => {
    const details = detailsFromSdp(ANSWER_WITH_TWO, "answer");
    expect(details.candidates.map((c) => c.address)).toEqual(["192.168.50.188", "fe80::1c2b:3aff:fe4d:5e6f"]);
    // An IPv6 literal comes back in full form, which a browser accepts the same way.
    expect(decodeDetails(encodeDetails(details)).candidates.map((c) => c.address)).toEqual([
      "192.168.50.188",
      "fe80:0:0:0:1c2b:3aff:fe4d:5e6f",
    ]);
    expect(sdpFromDetails(details)).toContain("a=setup:active");
  });

  it("fits a small QR code, and a smaller one when the peer's fingerprint is pinned", () => {
    const details = detailsFromSdp(OFFER, "offer");
    const full = toCode(encodeDetails(details));
    const pinned = toCode(encodeDetails(details, { includeFingerprint: false }));
    expect(full.length).toBeLessThan(154);
    expect(qrVersionFor(full)).toBeLessThanOrEqual(6);
    expect(pinned.length).toBeLessThan(full.length - 40);
    expect(/^[0-9A-Z]+$/.test(full)).toBe(true); // QR alphanumeric mode
  });

  it("uses the pinned fingerprint when the code carries none, and refuses a conflicting pin", () => {
    const details = detailsFromSdp(OFFER, "offer");
    const pinnedCode = decodeDetails(encodeDetails(details, { includeFingerprint: false }));
    expect(pinnedCode.fingerprint).toBeNull();
    expect(() => sdpFromDetails(pinnedCode)).toThrow(/none is pinned/);
    expect(sdpFromDetails(pinnedCode, details.fingerprint)).toContain("DE:89:44");
    const other = normalizeFingerprint(detailsFromSdp(ANSWER_WITH_TWO, "answer").fingerprint!);
    expect(() => sdpFromDetails(details, other)).toThrow(/not the pinned one/);
  });

  it("rejects truncated, padded and foreign codes", () => {
    const bytes = encodeDetails(detailsFromSdp(OFFER, "offer"));
    expect(() => decodeDetails(bytes.slice(0, bytes.length - 1))).toThrow(/truncated/);
    expect(() => decodeDetails(Uint8Array.from([...bytes, 0]))).toThrow(/trailing/);
    expect(() => fromCode("XYZ" + toCode(bytes).slice(4))).toThrow(/not a Green Goods setup code/);
  });

  it.each(["ufrag", "pwd"])("rejects a line break in the decoded ICE %s", (credential) => {
    const bytes = encodeDetails(detailsFromSdp(OFFER, "offer"));
    const lengthOffset = credential === "ufrag" ? 2 : 3 + bytes[2]!;
    bytes[lengthOffset + bytes[lengthOffset]!] = 0x0a;

    expect(() => decodeDetails(fromCode(toCode(bytes)))).toThrow(/ICE credential/);
  });

  it("refuses a description with no host candidate", () => {
    const none = OFFER.replace(/a=candidate:[^\r]*\r\n/, "");
    expect(() => detailsFromSdp(none, "offer")).toThrow(/no host candidate/);
  });
});

describe("the stand-in sealed file", () => {
  it("opens only for its recipient and rejects an altered file", async () => {
    const recipient = await createDeviceKeys();
    const carrier = await createDeviceKeys();
    const plaintext = crypto.getRandomValues(new Uint8Array(4096));
    const sealed = await seal(plaintext, await exportPublicKey(recipient.publicKey));
    expect(await open(sealed, carrier.privateKey)).toBeNull();
    expect(await sha256Hex((await open(sealed, recipient.privateKey))!)).toBe(await sha256Hex(plaintext));
    const altered = sealed.slice();
    altered[altered.length - 1] = (altered.at(-1) ?? 0) ^ 1;
    expect(await open(altered, recipient.privateKey)).toBeNull();
  });

  it("lists the files a peer lacks", () => {
    expect(missingFrom(["a", "b"], ["b", "c", "c", "d"])).toEqual(["c", "d"]);
  });
});

describe("the end of a sync round", () => {
  it("lets the receiver confirm only when every wanted file arrived and passed its check", () => {
    expect(describeShortfall(receiverShortfall(["a", "b"], ["a", "b"], []))).toBeNull();
    expect(receiverShortfall(["a", "b", "c"], ["a"], ["b"])).toEqual({ missing: ["c"], rejected: ["b"] });
    expect(describeShortfall(receiverShortfall(["a", "b", "c"], ["a"], ["b"]))).toBe("1 file(s) never arrived and 1 failed their check");
  });

  it("lets the sender finish only when the receiver names every file it sent", () => {
    expect(unconfirmed(["a", "b"], ["b", "a"])).toEqual([]);
    expect(unconfirmed(["a", "b"], ["a"])).toEqual(["b"]);
  });
});
