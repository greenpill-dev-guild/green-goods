import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseFootprint, startMemorySampler } from "../memory-sampler.mjs";

const PROFILE = "/synthetic/profile";
const ps = async () =>
  [
    `  10 1000 /b/Brave --user-data-dir=${PROFILE}`,
    `  11 2000 /b/Helper --type=renderer --extension-process --user-data-dir=${PROFILE}`,
    "  12 9000 /b/Other --user-data-dir=/someone/else",
  ].join("\n");
// The layout of `footprint -f bytes --noCategories` on macOS 27, with invented figures.
const block = (pid, bytes, peak) =>
  `======\nBrave [${pid}]: 64-bit    Footprint: ${bytes} B (16384 bytes per page)\n======\n\nAuxiliary data:\n    phys_footprint: ${bytes} B\n    phys_footprint_peak: ${peak} B\n`;
const both = `${block(10, 100, 150)}\n${block(11, 700, 900)}\n======\nSummary Footprint: 790 B\n======\n`;

describe("memory sampler", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const sampleFor = async (ms, host) => {
    const sampler = startMemorySampler(PROFILE, 250, { platform: "darwin", ps, ...host });
    await vi.advanceTimersByTimeAsync(ms);
    return sampler.stop();
  };

  it("reads each process's footprint and lifetime peak, never the summary line", () => {
    expect([...parseFootprint(both)]).toEqual([
      [10, { bytes: 100, lifetimePeakBytes: 150 }],
      [11, { bytes: 700, lifetimePeakBytes: 900 }],
    ]);
  });

  it("reports physical footprint beside resident size, for this launch's processes only", async () => {
    const footprint = vi.fn(async () => both);
    const memory = await sampleFor(600, { footprint });
    expect(footprint).toHaveBeenCalledWith([10, 11]);
    expect(memory.peaks).toEqual({ total: 3000 * 1024, browser: 1000 * 1024, "renderer-extension": 2000 * 1024 });
    expect(memory.physicalFootprint).toMatchObject({
      available: true,
      peaks: { total: 800, browser: 100, "renderer-extension": 700 },
      largestProcessLifetimePeak: { browser: 150, "renderer-extension": 900 },
      failedSamples: 0,
    });
  });

  it("says the platform has no footprint tool, runs nothing and gives no number", async () => {
    const footprint = vi.fn();
    const memory = await sampleFor(600, { platform: "linux", footprint });
    expect(footprint).not.toHaveBeenCalled();
    expect(memory.physicalFootprint).toMatchObject({ available: false, peaks: null, reason: expect.stringContaining("platform-unavailable") });
    expect(memory.peaks.total).toBe(3000 * 1024);
  });

  it.each([
    ["the tool fails", async () => { throw new Error("Unable to find any processes"); }, "tool-failed: Unable to find any processes"],
    ["its output is not understood", async () => "unexpected", "tool-failed: footprint printed no process"],
  ])("gives a reason instead of zero when %s", async (_name, footprint, reason) => {
    const { physicalFootprint } = await sampleFor(600, { footprint });
    expect(physicalFootprint).toMatchObject({ available: false, peaks: null, reason: expect.stringContaining(reason) });
  });

  it("counts a sample that missed a process, and a slow footprint never delays resident size", async () => {
    const partial = await sampleFor(600, { footprint: async () => block(10, 100, 150) });
    expect(partial.physicalFootprint).toMatchObject({ available: true, samples: 1, incompleteSamples: 1 });
    const stuck = await sampleFor(1000, { footprint: () => new Promise(() => undefined) });
    expect(stuck.samples).toBeGreaterThanOrEqual(4);
    expect(stuck.physicalFootprint).toMatchObject({ available: false, reason: expect.stringContaining("no-samples") });
  });
});
