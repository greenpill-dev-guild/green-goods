/* oxlint-disable no-console -- a CLI rig prints its own progress */
// The webrtc item of the G0 rig: browser-only direct sync between separate headless Brave
// processes on this machine, with no ICE servers. The rig carries each setup code from one page to
// the other, standing in for a QR code shown on one screen and scanned by the other camera.
//
// It proves the protocol and the page, not a two-laptop Wi-Fi: every browser shares this machine's
// network interfaces. A run on two laptops over a hotspot is a separate, manual step.
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { execFileSync } from "node:child_process";

const MIB = 1024 * 1024;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The interfaces present, by name and kind only: addresses stay out of the sheet.
function networkSummary() {
  const interfaces = Object.entries(networkInterfaces()).map(([name, entries]) => ({
    name,
    kinds: [...new Set((entries ?? []).filter((entry) => !entry.internal).map((entry) => entry.family))],
  }));
  let defaultInterface = null;
  try {
    defaultInterface = /interface: (\S+)/.exec(execFileSync("route", ["-n", "get", "default"], { encoding: "utf8" }))?.[1] ?? null;
  } catch {
    defaultInterface = "none (no default route)";
  }
  return { interfaces: interfaces.filter((entry) => entry.kinds.length > 0), defaultInterface };
}

function lanAddress() {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address)) return entry.address;
    }
  }
  return null;
}

async function openSyncPage(browser, requests) {
  const url = `chrome-extension://${browser.extensionId}/sync.html`;
  const page = await browser.cdp.openPage(url);
  await browser.cdp.send("Network.enable", {}, page.sessionId);
  browser.cdp.on((message) => {
    if (message.sessionId === page.sessionId && message.method === "Network.requestWillBeSent") {
      const requested = message.params.request.url;
      if (!requested.startsWith("chrome-extension://") && !requested.startsWith("data:") && !requested.startsWith("blob:")) requests.push(requested);
    }
  });
  const started = Date.now();
  while (Date.now() - started < 30000) {
    const ready = await browser.cdp.evaluate(page.sessionId, "Boolean(window.__sync && window.__sync.ready)").catch(() => false);
    if (ready) return { ...page, url };
    await sleep(100);
  }
  throw new Error(`sync page did not become ready; console: ${browser.cdp.logs(page.sessionId).join(" | ")}`);
}

// Every page call has a deadline, so one wedged connection is recorded as a failure, not a hang.
const call = (device, fn, args = [], timeoutMs = 30000) => device.browser.cdp.callFunction(device.page.sessionId, fn, args, { timeoutMs });

const codeSize = ({ code: _code, ...rest }) => rest;

async function connect(from, to, { includeFingerprint = true, pinFor = null } = {}) {
  const offer = await call(from, (options) => globalThis.__sync.offer(options), [{ includeFingerprint }]);
  // pinFor names the fingerprint the answering page should expect, which may be the wrong one.
  const pinnedOffer = includeFingerprint ? null : (pinFor ?? from.fingerprint);
  const answer = await call(to, (code, options) => globalThis.__sync.answer(code, options), [offer.code, { pinned: pinnedOffer, includeFingerprint }]);
  await call(from, (code, options) => globalThis.__sync.complete(code, options), [answer.code, { pinned: includeFingerprint ? null : to.fingerprint }]);
  const [fromState, toState] = await Promise.all([
    call(from, (ms) => globalThis.__sync.waitOpen(ms), [12000], 20000),
    call(to, (ms) => globalThis.__sync.waitOpen(ms), [12000], 20000),
  ]);
  return { offer: codeSize(offer), answer: codeSize(answer), from: fromState, to: toState, open: fromState.open && toState.open };
}

const closeBoth = (a, b) => Promise.all([a, b].map((device) => call(device, () => globalThis.__sync.close()).catch(() => undefined)));
const ids = (device) => call(device, () => globalThis.__sync.fileIds());
const openAll = (device) => call(device, () => globalThis.__sync.openAll(), [], 60000);
const createFile = (device, sizeBytes, recipient) =>
  call(device, (options) => globalThis.__sync.createFile(options), [{ sizeBytes, forPublicKey: recipient.publicKey }], 60000);
const sync = (device, timeoutMs = 120000) => call(device, (ms) => globalThis.__sync.sync({ timeoutMs: ms }), [timeoutMs], timeoutMs + 10000);
const lastRound = (device) => call(device, () => globalThis.__sync.lastRound());

// --- Cases -----------------------------------------------------------------------------------

async function direct(a, b) {
  const link = await connect(a, b);
  if (!link.open) return { link, pass: false, reason: "the channel did not open" };
  const small = await createFile(a, MIB, b);
  const large = await createFile(a, 32 * MIB, b);
  const fromA = await sync(a);
  const atB = await lastRound(b);
  const opened = await openAll(b);
  const mine = new Map(opened.map((file) => [file.id, file]));
  const matches = [small, large].every((file) => mine.get(file.id)?.opened && mine.get(file.id)?.plaintextSha256 === file.plaintextSha256);
  const hostOnly = link.from.pair?.local?.type === "host" && link.from.pair?.remote?.type === "host";
  await closeBoth(a, b);
  return { link, files: [small, large].map(({ id, sealedBytes }) => ({ id: id.slice(0, 12), sealedBytes })), sender: fromA, receiver: atB, opened: matches, hostOnly, pass: Boolean(matches && hostOnly && !fromA?.error) };
}

async function resync(a, b) {
  const link = await connect(a, b);
  if (!link.open) return { link, pass: false, reason: "the channel did not open" };
  const round = await sync(a);
  const other = await lastRound(b);
  await closeBoth(a, b);
  const nothingMoved = round && other && round.bytesIn + round.bytesOut + other.bytesIn + other.bytesOut === 0;
  return { round, other, pass: Boolean(nothingMoved && !round.error) };
}

async function interrupted(a, b) {
  const file = await createFile(a, 48 * MIB, b);
  const first = await connect(a, b);
  if (!first.open) return { first, pass: false, reason: "the channel did not open" };
  await call(b, (bytes) => globalThis.__sync.leaveAfterBytes(bytes), [8 * MIB]);
  const cut = await sync(a, 60000);
  await sleep(500);
  const heldAfterCut = (await ids(b)).includes(file.id);
  await closeBoth(a, b);
  const second = await connect(a, b);
  if (!second.open) return { cut, heldAfterCut, second, pass: false, reason: "the channel did not reopen" };
  const resumed = await sync(a);
  const opened = (await openAll(b)).find((entry) => entry.id === file.id);
  await closeBoth(a, b);
  const pass = Boolean(cut?.error) && !heldAfterCut && opened?.opened && opened.plaintextSha256 === file.plaintextSha256;
  return { cut, heldAfterCut, resumed, reopenedAndOpened: Boolean(opened?.opened), pass };
}

async function pinned(a, b) {
  const withFingerprint = await connect(a, b);
  await closeBoth(a, b);
  const withoutFingerprint = await connect(a, b, { includeFingerprint: false });
  await closeBoth(a, b);
  return {
    codes: {
      offerWithFingerprint: withFingerprint.offer,
      answerWithFingerprint: withFingerprint.answer,
      offerPinned: withoutFingerprint.offer,
      answerPinned: withoutFingerprint.answer,
    },
    openWithFingerprint: withFingerprint.open,
    openPinned: withoutFingerprint.open,
    pass: withFingerprint.open && withoutFingerprint.open,
  };
}

async function wrongPin(a, b, c) {
  // B expects C's certificate while A presents its own: DTLS must refuse the connection.
  const link = await connect(a, b, { includeFingerprint: false, pinFor: c.fingerprint });
  await closeBoth(a, b);
  return { link: { from: link.from.connectionState, to: link.to.connectionState, open: link.open }, pass: !link.open };
}

async function carried(a, b, c) {
  const forC = await createFile(a, 2 * MIB, c);
  const first = await connect(a, b);
  if (!first.open) return { pass: false, reason: "A and B did not connect" };
  const ab = await sync(a);
  await closeBoth(a, b);
  const atB = (await openAll(b)).find((entry) => entry.id === forC.id);
  const second = await connect(b, c);
  if (!second.open) return { ab, pass: false, reason: "B and C did not connect" };
  const bc = await sync(b);
  await closeBoth(b, c);
  const atC = await openAll(c);
  const delivered = atC.find((entry) => entry.id === forC.id);
  const others = atC.filter((entry) => entry.id !== forC.id);
  const pass = Boolean(atB && !atB.opened && delivered?.opened && delivered.plaintextSha256 === forC.plaintextSha256 && others.every((entry) => !entry.opened));
  return {
    bCarriedIt: Boolean(atB),
    bCouldOpenIt: Boolean(atB?.opened),
    cOpenedIt: Boolean(delivered?.opened),
    cAlsoCarries: others.length,
    cCouldOpenOthers: others.filter((entry) => entry.opened).length,
    rounds: { ab, bc },
    pass,
  };
}

async function nonMember(a, d) {
  const before = await ids(d);
  const link = await connect(d, a);
  const after = await ids(d);
  await closeBoth(a, d);
  return { refusedByMember: link.to.refused, opened: link.open, filesReceivedByOutsider: after.length - before.length, pass: link.to.refused && after.length === before.length };
}

async function reload(b) {
  const before = await call(b, () => globalThis.__sync.init());
  const filesBefore = (await ids(b)).length;
  await b.browser.cdp.send("Page.reload", {}, b.page.sessionId);
  const started = Date.now();
  while (Date.now() - started < 20000) {
    if (await b.browser.cdp.evaluate(b.page.sessionId, "Boolean(window.__sync && window.__sync.ready)").catch(() => false)) break;
    await sleep(100);
  }
  const after = await call(b, () => globalThis.__sync.init());
  const filesAfter = (await ids(b)).length;
  return { sameFingerprint: before.fingerprint === after.fingerprint, reused: after.reused, filesBefore, filesAfter, pass: before.fingerprint === after.fingerprint && after.reused && filesAfter === filesBefore };
}

// A web page, not an extension page, whose origin the browser is told to treat as public: the
// position of the Green Goods app served from the internet. Chrome's Local Network Access permission
// gates its requests to the local network; this case checks whether it also gates WebRTC.
async function webOrigin(launch) {
  const lan = lanAddress();
  if (!lan) return { skipped: "no private IPv4 interface", pass: false };
  const page = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>web origin</title><p>web origin</p>");
  });
  const target = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" });
    response.end("local");
  });
  await new Promise((resolve) => page.listen(0, "127.0.0.1", resolve));
  await new Promise((resolve) => target.listen(0, "0.0.0.0", resolve));
  const pagePort = page.address().port;
  const targetPort = target.address().port;
  const override = [`--ip-address-space-overrides=127.0.0.1:${pagePort}=public`];
  const browsers = [];
  try {
    for (const name of ["webrtc-web-a", "webrtc-web-b"]) browsers.push(await launch(name, { flag: false, extension: false, freshProfile: true, args: override }));
    const pages = [];
    for (const browser of browsers) {
      const opened = await browser.cdp.openPage(`http://127.0.0.1:${pagePort}/`);
      await browser.cdp.waitForLoad(opened.sessionId);
      pages.push(opened);
    }
    const run = (index, fn, args = [], timeoutMs = 30000) => browsers[index].cdp.callFunction(pages[index].sessionId, fn, args, { timeoutMs });
    const permission = await run(0, async () => {
      try {
        return (await navigator.permissions.query({ name: "local-network" })).state;
      } catch (error) {
        return `query failed: ${error.message}`;
      }
    });
    // Positive control: a plain request from this page to a local address must be gated.
    const control = await run(0, async (url) => {
      try {
        const response = await fetch(url, { targetAddressSpace: "local" });
        return `allowed (status ${response.status})`;
      } catch (error) {
        return `blocked: ${error.message}`;
      }
    }, [`http://${lan}:${targetPort}/`]);
    const setup = async () => {
      const connection = new RTCPeerConnection({ iceServers: [] });
      globalThis.connection = connection;
      connection.ondatachannel = (event) => {
        globalThis.channel = event.channel;
      };
      return true;
    };
    const gather = () =>
      new Promise((resolve) => {
        const connection = globalThis.connection;
        const finish = () => resolve(connection.localDescription.sdp);
        if (connection.iceGatheringState === "complete") return finish();
        connection.addEventListener("icegatheringstatechange", () => connection.iceGatheringState === "complete" && finish());
        setTimeout(finish, 5000);
      });
    await run(0, setup);
    await run(1, setup);
    const offer = await run(0, async (gatherSource) => {
      globalThis.channel = globalThis.connection.createDataChannel("probe");
      await globalThis.connection.setLocalDescription(await globalThis.connection.createOffer());
      return new Function(`return (${gatherSource})()`)();
    }, [String(gather)]);
    const answer = await run(1, async (sdp, gatherSource) => {
      await globalThis.connection.setRemoteDescription({ type: "offer", sdp });
      await globalThis.connection.setLocalDescription(await globalThis.connection.createAnswer());
      return new Function(`return (${gatherSource})()`)();
    }, [offer, String(gather)]);
    await run(0, async (sdp) => {
      await globalThis.connection.setRemoteDescription({ type: "answer", sdp });
      return true;
    }, [answer]);
    const outcome = await run(0, () =>
      new Promise((resolve) => {
        const started = Date.now();
        const check = () => {
          const state = globalThis.connection.connectionState;
          if (globalThis.channel?.readyState === "open" || state === "failed" || Date.now() - started > 12000) resolve({ channel: globalThis.channel?.readyState ?? "none", connectionState: state });
          else setTimeout(check, 100);
        };
        check();
      }),
    [], 20000);
    const candidates = offer
      .split("\r\n")
      .filter((line) => line.startsWith("a=candidate"))
      .map((line) => {
        const parts = line.split(" ");
        return `${parts[7]}/${parts[4].endsWith(".local") ? "mdns" : parts[4].includes(":") ? "ipv6" : "ipv4"}`;
      });
    return {
      pageAddressSpace: "public (overridden)",
      localNetworkPermission: permission,
      plainRequestToLocalAddress: control,
      offerCandidateTypes: candidates,
      webrtc: outcome,
      // Only meaningful when the control was gated: then an open channel means WebRTC is not.
      pass: outcome.channel === "open",
    };
  } finally {
    for (const browser of browsers) await browser.kill().catch(() => undefined);
    page.close();
    target.close();
  }
}

export async function runWebrtc({ launch, log }) {
  const failures = [];
  const result = { network: networkSummary(), cases: {}, failures };
  const requests = [];
  const devices = [];
  const caseOf = async (name, fn) => {
    const started = Date.now();
    try {
      const outcome = await fn();
      result.cases[name] = { ...outcome, wallMs: Date.now() - started };
      if (!outcome.pass) failures.push({ phase: name, error: outcome.reason ?? "expected outcome not met; see the case" });
      log(`webrtc ${name}: ${outcome.pass ? "pass" : "FAIL"} (${Date.now() - started} ms)`);
    } catch (error) {
      result.cases[name] = { error: String(error.stack ?? error), wallMs: Date.now() - started };
      failures.push({ phase: name, error: String(error.message ?? error) });
      log(`webrtc ${name}: FAILED ${error.message ?? error}`);
    }
  };
  try {
    for (const name of ["a", "b", "c", "d"]) {
      const browser = await launch(`webrtc-${name}`, { flag: false, freshProfile: true });
      const page = await openSyncPage(browser, requests);
      const device = { name, browser, page };
      const identity = await call(device, () => globalThis.__sync.init());
      devices.push({ ...device, fingerprint: identity.fingerprint, publicKey: identity.publicKey });
    }
    const [a, b, c, d] = devices;
    const members = [a, b, c].map((device) => device.fingerprint);
    for (const device of [a, b, c]) await call(device, (list) => globalThis.__sync.setRoster(list), [members]);
    // D is outside the garden: it knows A, but A does not know it.
    await call(d, (list) => globalThis.__sync.setRoster(list), [[a.fingerprint]]);
    await caseOf("direct", () => direct(a, b));
    await caseOf("resync", () => resync(a, b));
    await caseOf("interrupted", () => interrupted(a, b));
    await caseOf("pinned", () => pinned(a, b));
    await caseOf("wrongPin", () => wrongPin(a, b, c));
    await caseOf("carried", () => carried(a, b, c));
    await caseOf("nonMember", () => nonMember(a, d));
    await caseOf("reload", () => reload(b));
    result.requestsFromSyncPages = requests;
    if (requests.length > 0) failures.push({ phase: "network", error: `${requests.length} request(s) left the extension` });
    result.pageEvents = Object.fromEntries(await Promise.all(devices.map(async (device) => [device.name, await call(device, () => globalThis.__sync.events()).catch(() => [])])));
  } finally {
    for (const device of devices) await device.browser.kill().catch(() => undefined);
  }
  await caseOf("webOrigin", () => webOrigin(launch));
  return result;
}
