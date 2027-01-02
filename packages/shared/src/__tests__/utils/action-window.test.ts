import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import { hasActionEnded, isActionOpen, msUntilActionWindowChange } from "../../utils/action/window";

const NOW = 1_800_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A window placed relative to NOW, in milliseconds. */
const span = (fromMs: number, toMs: number) => ({ startTime: NOW + fromMs, endTime: NOW + toMs });

describe("action windows", () => {
  it("takes Work at both ends of the window and ends the moment after", () => {
    expect(isActionOpen(span(0, 1_000), NOW)).toBe(true);
    expect(isActionOpen(span(-1_000, 0), NOW)).toBe(true);
    expect(isActionOpen(span(1, 1_000), NOW)).toBe(false);
    expect(hasActionEnded(span(-1_000, 0), NOW)).toBe(false);
    expect(hasActionEnded(span(-1_000, 0), NOW + 1)).toBe(true);
  });

  it.each([
    ["waits for the next window to open", [span(5_000, 9_000)], 5_000],
    ["waits for the moment after an open window ends", [span(-5_000, 3_000)], 3_001],
    [
      "waits for the nearest change among several",
      [span(5_000, 9_000), span(-5_000, 3_000)],
      3_001,
    ],
    ["has nothing to wait for once every window has ended", [span(-9_000, -5_000)], null],
    ["caps a far change at the longest timer delay", [span(-5_000, 60 * DAY_MS)], 2_147_483_647],
  ])("%s", (_case, actions, delay) => {
    expect(msUntilActionWindowChange(actions, NOW)).toBe(delay);
  });

  // PRD-1797. A child runtime per zone: the test worker's own zone cannot be changed.
  it.each([
    ["Africa/Lagos", "+01:00"],
    ["Africa/Johannesburg", "+02:00"],
    ["America/Los_Angeles", "-07:00"],
  ])("takes Work until the picked end date is over in %s", (timeZone, offset) => {
    const windowUrl = new URL("../../utils/action/window.ts", import.meta.url).href;
    const script = `
      import { endOfPickedActionDate, hasActionEnded, isActionOpen } from ${JSON.stringify(windowUrl)};
      const at = (local) => Date.parse(local + ${JSON.stringify(offset)});
      if (new Date(2026, 5, 9).getTime() !== at("2026-06-09T00:00:00")) process.exit(2);
      // What a native date input hands back for 9 June.
      const picked = new Date("2026-06-09T00:00:00Z");
      const action = { startTime: 0, endTime: endOfPickedActionDate(picked) * 1000 };
      if (!isActionOpen(action, at("2026-06-09T12:00:00"))) process.exit(3);
      if (!isActionOpen(action, at("2026-06-09T23:59:59"))) process.exit(4);
      if (!hasActionEnded(action, at("2026-06-10T00:00:00"))) process.exit(5);
    `;
    const result = spawnSync(process.execPath, ["-e", script], {
      env: { ...process.env, TZ: timeZone },
      encoding: "utf8",
    });

    expect(result.status, result.stderr).toBe(0);
  });
});
