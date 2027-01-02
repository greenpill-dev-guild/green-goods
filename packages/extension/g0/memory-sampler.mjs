// Samples every process of one browser launch (matched by its --user-data-dir) and keeps the peak
// per process type and in total, by two measures: resident set size through `ps`, and on macOS the
// physical footprint through `footprint`, which also counts compressed pages.
import { execFile } from "node:child_process";

const FOOTPRINT = "/usr/bin/footprint";
// `footprint` walks each process's memory, so it is asked less often than `ps`.
const FOOTPRINT_INTERVAL_MS = 1000;

function psSnapshot() {
  return new Promise((resolve) => {
    execFile("ps", ["-axo", "pid=,rss=,args="], { maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? "" : stdout);
    });
  });
}

// Rejects when the tool is missing or could read none of the processes.
function footprintSnapshot(pids) {
  return new Promise((resolve, reject) => {
    const args = ["-f", "bytes", "--noCategories", ...pids.flatMap((pid) => ["-p", String(pid)])];
    execFile(FOOTPRINT, args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim().split("\n").at(-1) || error.message));
      else resolve(stdout);
    });
  });
}

// pid -> { bytes, lifetimePeakBytes }, from `footprint -f bytes --noCategories` output.
export function parseFootprint(stdout) {
  const processes = new Map();
  let pid = null;
  for (const line of stdout.split("\n")) {
    const header = line.match(/ \[(\d+)\]: .*Footprint:/);
    if (header) pid = Number(header[1]);
    const value = line.match(/^\s*(phys_footprint|phys_footprint_peak): (\d+) B$/);
    if (!value || pid === null) continue;
    const entry = processes.get(pid) ?? { bytes: null, lifetimePeakBytes: null };
    entry[value[1] === "phys_footprint" ? "bytes" : "lifetimePeakBytes"] = Number(value[2]);
    processes.set(pid, entry);
  }
  return processes;
}

function processType(args) {
  const type = args.match(/--type=([a-z-]+)/)?.[1];
  if (!type) return "browser";
  if (type === "renderer") return args.includes("--extension-process") ? "renderer-extension" : "renderer";
  return type;
}

// Keeps the physical footprint's peaks apart from resident size. When nothing could be measured the
// report says why and carries no number, so an unmeasured footprint never reads as zero.
function footprintMeter(platform, snapshot) {
  const peaks = { total: 0 };
  const largestProcessLifetimePeak = {};
  let samples = 0;
  let incompleteSamples = 0;
  let failedSamples = 0;
  let lastError = null;
  let busy = false;
  let nextAt = 0;
  const supported = platform === "darwin";
  return {
    async sample(types) {
      if (!supported || busy || types.size === 0 || Date.now() < nextAt) return;
      busy = true;
      try {
        const processes = parseFootprint(await snapshot([...types.keys()]));
        const measured = [...processes].filter(([pid, entry]) => types.has(pid) && entry.bytes !== null);
        if (measured.length === 0) throw new Error("footprint printed no process it was asked for");
        // A process can exit between the two snapshots, which leaves that total short.
        if (measured.length < types.size) incompleteSamples += 1;
        const byType = { total: 0 };
        for (const [pid, { bytes, lifetimePeakBytes }] of measured) {
          const type = types.get(pid);
          byType[type] = (byType[type] ?? 0) + bytes;
          byType.total += bytes;
          // The system's own peak can lag the live value by a moment, so take the larger.
          largestProcessLifetimePeak[type] = Math.max(largestProcessLifetimePeak[type] ?? 0, bytes, lifetimePeakBytes ?? 0);
        }
        for (const [type, bytes] of Object.entries(byType)) peaks[type] = Math.max(peaks[type] ?? 0, bytes);
        samples += 1;
      } catch (error) {
        failedSamples += 1;
        lastError = String(error.message ?? error);
      }
      nextAt = Date.now() + FOOTPRINT_INTERVAL_MS;
      busy = false;
    },
    report() {
      const unavailable = (reason) => ({ available: false, reason, peaks: null, samples, failedSamples });
      if (!supported) return unavailable(`platform-unavailable: footprint is a macOS tool and this host is ${platform}`);
      if (samples === 0) return unavailable(lastError ? `tool-failed: ${lastError}` : "no-samples: the run ended before a browser process was measured");
      return { available: true, peaks, largestProcessLifetimePeak, samples, incompleteSamples, failedSamples, lastError };
    },
  };
}

// `host` exists for tests: the platform and the two commands this reads.
export function startMemorySampler(profileDir, intervalMs = 500, { platform = process.platform, ps = psSnapshot, footprint = footprintSnapshot } = {}) {
  const peaks = { total: 0 };
  const series = [];
  const physical = footprintMeter(platform, footprint);
  let samples = 0;
  let timer = null;
  let running = true;
  const sample = async () => {
    const snapshot = await ps();
    if (!running) return;
    const byType = {};
    const types = new Map();
    let total = 0;
    for (const line of snapshot.split("\n")) {
      if (!line.includes(profileDir)) continue;
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
      if (!match) continue;
      const rssBytes = Number(match[2]) * 1024;
      const type = processType(match[3]);
      types.set(Number(match[1]), type);
      byType[type] = (byType[type] ?? 0) + rssBytes;
      total += rssBytes;
    }
    samples += 1;
    series.push({ at: Date.now(), total, ...byType });
    peaks.total = Math.max(peaks.total, total);
    for (const [type, bytes] of Object.entries(byType)) peaks[type] = Math.max(peaks[type] ?? 0, bytes);
    // Not awaited: a slow footprint must not stretch the interval between resident-size samples.
    void physical.sample(types);
    if (running) timer = setTimeout(sample, intervalMs);
  };
  timer = setTimeout(sample, 0);
  return {
    stop() {
      running = false;
      if (timer) clearTimeout(timer);
      return { peaks, samples, baseline: series[0] ?? null, last: series.at(-1) ?? null, physicalFootprint: physical.report() };
    },
  };
}
