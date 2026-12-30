// No database access or writes on page load. Use only disposable research profiles.
const fixtureDb = "grove-c0b-synthetic-v1";
const webPaths = new Map([
  ["https://alpha.greengoods.app", "/home/grove-c0b-v1/index.html"],
  ["https://alpha.hub.greengoods.app", "/grove-c0b-v1/index.html"],
]);
const extension = location.protocol === "chrome-extension:";
const standalone = matchMedia("(display-mode: standalone)").matches;
const entry = extension ? "extension" : location.hostname.startsWith("alpha.hub.") ? "hub" : standalone ? "installed-app" : "app-tab";
const output = document.querySelector("#result");

function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(write, run) {
  const open = indexedDB.open(fixtureDb, 1);
  open.onupgradeneeded = () => {
    if (write) open.result.createObjectStore("fixture");
    else open.transaction.abort();
  };
  const db = await requestValue(open);
  try {
    const tx = db.transaction("fixture", write ? "readwrite" : "readonly");
    const finished = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error("Transaction aborted."));
    });
    const [result] = await Promise.all([run(tx.objectStore("fixture")), finished]);
    return result;
  } finally {
    db.close();
  }
}

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function receipt(record) {
  if (!record) throw new Error("Original fixture missing. Record loss. Do not reseed.");
  const {keys, payloads} = record;
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const algorithm = {name: "ECDSA", hash: "SHA-256"};
  const signature = await crypto.subtle.sign(algorithm, keys.privateKey, challenge);
  const usable = await crypto.subtle.verify(algorithm, keys.publicKey, signature, challenge);
  const publicBytes = await crypto.subtle.exportKey("spki", keys.publicKey);
  const fingerprint = hex(await crypto.subtle.digest("SHA-256", publicBytes));
  const digests = await Promise.all(payloads.map(async bytes => hex(await crypto.subtle.digest("SHA-256", bytes))));
  return {entry, usable, fingerprint, digests};
}

const actions = {
  async offline() {
    if (extension) return "Extension files are packaged locally.";
    const registration = await navigator.serviceWorker.register("./offline.js", {scope: "./"});
    const worker = registration.installing || registration.waiting || registration.active;
    if (!worker) throw new Error("Offline worker missing.");
    if (worker.state !== "activated") await new Promise((resolve, reject) => {
      function check() {
        if (worker.state === "activated") resolve();
        else if (worker.state === "redundant") reject(new Error("Offline worker failed."));
      }
      worker.addEventListener("statechange", check);
      check();
    });
    return "Offline files prepared. Verify by reopening index.html offline at setup.";
  },
  async marker() {
    const marker = "marker:" + entry;
    await withStore(true, store => requestValue(store.put(true, marker)));
    return marker;
  },
  async markers() {
    return (await withStore(false, store => requestValue(store.getAllKeys()))).filter(key => key.startsWith("marker:"));
  },
  async seed() {
    const keys = await crypto.subtle.generateKey({name: "ECDSA", namedCurve: "P-256"}, false, ["sign", "verify"]);
    const payloads = Array.from({length: 3}, (_, i) =>
      new TextEncoder().encode("Synthetic C0b capture " + (i + 1) + " / " + crypto.randomUUID()));
    const record = {keys, payloads};
    await withStore(true, store => requestValue(store.add(record, "baseline")));
    return receipt(record);
  },
  async persist() {
    if (!navigator.storage?.persist) return "unavailable";
    return await navigator.storage.persist() ? "granted" : "denied";
  },
  async read() {
    return receipt(await withStore(false, store => requestValue(store.get("baseline"))));
  }
};

document.querySelector("#context").textContent = location.origin + " / " + entry;
const allowedWebPage = webPaths.get(location.origin) === location.pathname;
const pinnedExtension = extension && location.hostname === "bmbfkmhpkibfadjfefdooodiogedkbnk";
if (pinnedExtension || allowedWebPage) {
  document.querySelectorAll("fieldset").forEach(group => { group.disabled = false; });
  for (const [id, action] of Object.entries(actions)) {
    document.getElementById(id).onclick = async () => {
      try {
        output.textContent = JSON.stringify(await action(), null, 2);
      } catch (error) {
        output.textContent = "No successful result. " + error.name + ": " + error.message;
      }
    };
  }
} else {
  output.textContent = "Open the approved fixture URL or the packaged extension options page.";
}
