/**
 * isGardenMember Utility Tests
 * @vitest-environment happy-dom
 *
 * Tests the exported isGardenMember function from useJoinGarden.
 * This is a pure function (no hooks) that checks membership via:
 *   1. Actual list membership (gardeners/stewards)
 *   2. Pending join optimistic state (localStorage, 15-min TTL)
 */

import { act, render, renderHook } from "@testing-library/react";
import { createElement, Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PENDING_JOINS_KEY = "greengoods:pending-joins";

// Mock the analytics/error-tracking modules that useJoinGarden imports
vi.mock("../../../modules/app/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("../../../modules/app/analytics-events", () => ({
  trackGardenJoinStarted: vi.fn(),
  trackGardenJoinSuccess: vi.fn(),
  trackGardenJoinFailed: vi.fn(),
  trackGardenJoinCancelled: vi.fn(),
  trackGardenJoinAlreadyMember: vi.fn(),
}));

vi.mock("../../../modules/app/error-tracking", () => ({
  addBreadcrumb: vi.fn(),
  trackContractError: vi.fn(),
  trackNetworkError: vi.fn(),
}));

vi.mock("../../../utils/blockchain/simulation", () => ({
  simulateJoinGarden: vi.fn(),
}));

vi.mock("../../../utils/errors/contract-errors", () => ({
  isAlreadyGardenerError: vi.fn().mockReturnValue(false),
  parseContractError: vi.fn().mockReturnValue({ name: "UnknownError" }),
}));

vi.mock("../../../config/wallet-config", () => ({
  getWagmiConfig: () => ({}),
}));

vi.mock("../../../config/blockchain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
  getDefaultChain: () => ({ chainId: 11155111, rootGarden: null }),
}));

vi.mock("../../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("wagmi", () => ({
  useWriteContract: () => ({ writeContractAsync: vi.fn(), isPending: false }),
}));

vi.mock("@wagmi/core", () => ({
  readContract: vi.fn(),
}));

vi.mock("../../../hooks/auth/useUser", () => ({
  useUser: () => ({ smartAccountAddress: null, smartAccountClient: null, eoa: null }),
}));

const { isGardenMember, usePendingJoinsVersion } = await import(
  "../../../hooks/garden/useJoinGarden"
);
const {
  hasFreshPendingJoin,
  addPendingJoin,
  forgetListedPendingJoins,
  pendingJoinGardenIds,
  removePendingJoin,
} = await import("../../../modules/garden/pending-joins");
const { logger } = await import("../../../modules/app/logger");

describe("departure cleanup of pending joins", () => {
  it("forgets a pending join even when the garden address casing differs", () => {
    const garden = "0xAbcDEF0000000000000000000000000000000000";
    addPendingJoin(garden, "0x1111111111111111111111111111111111111111");
    removePendingJoin(garden.toLowerCase());
    expect(hasFreshPendingJoin(garden, "0x1111111111111111111111111111111111111111")).toBe(false);
  });
  it("treats a malformed saved record as empty rather than failing a confirmed departure", () => {
    localStorage.setItem("greengoods:pending-joins", "null");
    expect(() => removePendingJoin("0x1111111111111111111111111111111111111111")).not.toThrow();
  });
});

describe("usePendingJoinsVersion at a join's limit", () => {
  const user = "0x7777777777777777777777777777777777777777";
  const LIMIT = 15 * 60_000;

  function saveJoins(timestampByGarden: Record<string, number>) {
    const records = Object.entries(timestampByGarden).map(([gardenId, timestamp]) => [
      gardenId,
      { address: user, timestamp },
    ]);
    localStorage.setItem(PENDING_JOINS_KEY, JSON.stringify(Object.fromEntries(records)));
  }

  const savedGardens = () =>
    Object.keys(JSON.parse(localStorage.getItem(PENDING_JOINS_KEY) ?? "{}"));

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.mocked(logger.warn).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    localStorage.clear();
  });

  // More than one screen subscribes, and each keeps its own timer. Only the first to wake has
  // anything to forget, so a limit reaches every subscriber once and the render loop in
  // `removePendingJoin`'s comment has nothing to feed on.
  it("ticks each subscriber once per lapsed join, waits for the next, then stays quiet", () => {
    const now = Date.now();
    saveJoins({ "garden-first": now, "garden-second": now + 60_000 });
    const one = renderHook(() => usePendingJoinsVersion());
    const other = renderHook(() => usePendingJoinsVersion());
    const versions = () => [one.result.current, other.result.current];

    act(() => vi.advanceTimersByTime(LIMIT));
    expect(versions()).toEqual([0, 0]);

    act(() => vi.advanceTimersByTime(1));
    expect(versions()).toEqual([1, 1]);
    expect(savedGardens()).toEqual(["garden-second"]);

    act(() => vi.advanceTimersByTime(60_000));
    expect(versions()).toEqual([2, 2]);
    expect(savedGardens()).toEqual([]);

    act(() => vi.advanceTimersByTime(LIMIT * 2));
    expect(versions()).toEqual([2, 2]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer behind on unmount", () => {
    saveJoins({ "garden-first": Date.now() });
    const { unmount } = renderHook(() => usePendingJoinsVersion());
    expect(vi.getTimerCount()).toBe(1);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  it("checks the clock when the screen comes back from a sleep that held its timer", () => {
    saveJoins({ "garden-first": Date.now() });
    const { result } = renderHook(() => usePendingJoinsVersion());

    vi.setSystemTime(Date.now() + LIMIT + 1);
    expect(result.current).toBe(0);

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current).toBe(1);
    expect(savedGardens()).toEqual([]);
  });

  it("can render a garden after the clock passes a pending join's limit without updating Home", () => {
    const gardenId = "garden-opened-after-sleep";
    saveJoins({ [gardenId]: Date.now() });

    function Continue() {
      usePendingJoinsVersion();
      return null;
    }

    function GardenPage() {
      return isGardenMember(user, [], [], gardenId) ? "Member" : "Visitor";
    }

    const renderHome = (open: boolean) =>
      createElement(Fragment, null, createElement(Continue), open && createElement(GardenPage));
    const view = render(renderHome(false));
    vi.setSystemTime(Date.now() + LIMIT + 1);
    const error = vi.spyOn(console, "error");

    view.rerender(renderHome(true));

    expect(view.getByText("Visitor")).toBeInTheDocument();
    expect(
      error.mock.calls.some(([message]) => String(message).includes("Cannot update a component"))
    ).toBe(false);
    expect(savedGardens()).toEqual([gardenId]);

    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(savedGardens()).toEqual([]);
  });

  it("waits again when its timer wakes before the clock has reached the limit", () => {
    saveJoins({ "garden-first": Date.now() });
    const { result } = renderHook(() => usePendingJoinsVersion());

    vi.setSystemTime(Date.now() - 60_000);
    act(() => vi.advanceTimersByTime(LIMIT + 1));
    expect(result.current).toBe(0);

    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).toBe(1);
  });

  // A delay past setTimeout's range fires at once; with the record still fresh, that would spin.
  it("waits out a saved timestamp far in the future instead of firing at once", () => {
    saveJoins({ "garden-odd": Number.MAX_SAFE_INTEGER });
    const setTimer = vi.spyOn(globalThis, "setTimeout");
    const { result } = renderHook(() => usePendingJoinsVersion());

    act(() => vi.advanceTimersByTime(LIMIT));

    expect(setTimer).toHaveBeenCalledOnce();
    expect(result.current).toBe(0);
  });

  // The record reads as gone once the write is refused, so subscribers hear of the limit and a
  // reader that comes back finds nothing to remove, which keeps the render loop from starting.
  it("tells subscribers once when storage refuses to forget a lapsed join", () => {
    const gardenId = "garden-refused-lapse";
    const saved = JSON.stringify({ [gardenId]: { address: user, timestamp: Date.now() } });
    vi.stubGlobal("localStorage", {
      getItem: () => saved,
      setItem: () => {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      },
    });
    const { result } = renderHook(() => usePendingJoinsVersion());

    act(() => vi.advanceTimersByTime(LIMIT + 1));

    expect(result.current).toBe(1);
    expect(isGardenMember(user, [], [], gardenId)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current).toBe(1);
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith(
      "Could not forget a settled pending join",
      expect.objectContaining({ source: "removePendingJoin" })
    );
  });

  // A failed join rolls back through here, so its record must not keep reading as a fresh join.
  it("stops counting a fresh join it could not forget, until a write lands", () => {
    const gardenId = "garden-refused-fresh";
    let stored = JSON.stringify({ [gardenId]: { address: user, timestamp: Date.now() } });
    let refuses = true;
    vi.stubGlobal("localStorage", {
      getItem: () => stored,
      setItem: (_key: string, value: string) => {
        if (refuses) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        stored = value;
      },
    });

    removePendingJoin(gardenId);
    expect(isGardenMember(user, [], [], gardenId)).toBe(false);
    expect(pendingJoinGardenIds(user).size).toBe(0);

    refuses = false;
    addPendingJoin("garden-next", user);
    expect(Object.keys(JSON.parse(stored))).toEqual(["garden-next"]);

    addPendingJoin(gardenId, user);
    expect(isGardenMember(user, [], [], gardenId)).toBe(true);
  });

  // A welcome lands from a status check and from an effect, so a refused write must not throw
  // there, and the join the chain holds keeps counting in this tab until a write lands.
  it("keeps counting a join storage refused to save, until a write lands", () => {
    const gardenId = "garden-refused-save";
    let stored = "{}";
    let refuses = true;
    vi.stubGlobal("localStorage", {
      getItem: () => stored,
      setItem: (_key: string, value: string) => {
        if (refuses) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        stored = value;
      },
    });

    expect(() => addPendingJoin(gardenId, user)).not.toThrow();
    expect(isGardenMember(user, [], [], gardenId)).toBe(true);
    expect(pendingJoinGardenIds(user).has(gardenId)).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      "Could not save a pending join",
      expect.objectContaining({ source: "addPendingJoin" })
    );

    refuses = false;
    addPendingJoin("garden-next", user);
    expect(Object.keys(JSON.parse(stored)).sort()).toEqual(["garden-next", gardenId]);
  });
});

describe("forgetListedPendingJoins", () => {
  const user = "0x5555555555555555555555555555555555555555";
  const other = "0x6666666666666666666666666666666666666666";

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("forgets only the account's own joins in gardens whose roster lists it", () => {
    const joinedAt = Date.now();
    localStorage.setItem(
      PENDING_JOINS_KEY,
      JSON.stringify({
        "garden-listed": { address: user, timestamp: joinedAt },
        "garden-waiting": { address: user, timestamp: joinedAt },
        "garden-shared": { address: other, timestamp: joinedAt },
      })
    );

    forgetListedPendingJoins(user.toUpperCase().replace("0X", "0x"), [
      "GARDEN-LISTED",
      "garden-shared",
    ]);

    expect(JSON.parse(localStorage.getItem(PENDING_JOINS_KEY) ?? "{}")).toEqual({
      "garden-waiting": { address: user, timestamp: joinedAt },
      "garden-shared": { address: other, timestamp: joinedAt },
    });
  });

  it("keeps going when storage refuses the write, and says so", () => {
    const gardenId = "garden-refused-listed";
    const saved = JSON.stringify({ [gardenId]: { address: user, timestamp: Date.now() } });
    vi.stubGlobal("localStorage", {
      getItem: () => saved,
      setItem: () => {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      },
    });

    expect(() => forgetListedPendingJoins(user, [gardenId])).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      "Could not forget a settled pending join",
      expect.objectContaining({ source: "removePendingJoin" })
    );
  });
});

describe("isGardenMember", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("returns false when userAddress is null", () => {
    expect(isGardenMember(null, ["0xabc"], ["0xdef"])).toBe(false);
    expect(isGardenMember(undefined, ["0xabc"], ["0xdef"])).toBe(false);
  });

  it("returns true when user is in gardeners list (case-insensitive)", () => {
    const user = "0xAbCdEf1234567890123456789012345678901234";
    const gardeners = ["0xabcdef1234567890123456789012345678901234"];

    expect(isGardenMember(user, gardeners, [])).toBe(true);
  });

  it("returns true when user is in stewards list", () => {
    const user = "0x1111111111111111111111111111111111111111";
    const stewards = ["0x1111111111111111111111111111111111111111"];

    expect(isGardenMember(user, [], stewards)).toBe(true);
  });

  it("returns true for pending join within TTL (localStorage)", () => {
    const user = "0x2222222222222222222222222222222222222222";
    const gardenId = "garden-test";

    // Simulate a recent pending join
    const pendingJoins = {
      [gardenId]: {
        address: user,
        timestamp: Date.now() - 5 * 60 * 1000, // 5 minutes ago (within 15-min TTL)
      },
    };
    localStorage.setItem(PENDING_JOINS_KEY, JSON.stringify(pendingJoins));

    // Not in any list, but has a pending join
    expect(isGardenMember(user, [], [], gardenId)).toBe(true);
  });

  it("returns false for expired pending join (>15 min)", () => {
    const user = "0x3333333333333333333333333333333333333333";
    const gardenId = "garden-expired";

    // Simulate an expired pending join (20 minutes ago)
    const pendingJoins = {
      [gardenId]: {
        address: user,
        timestamp: Date.now() - 20 * 60 * 1000, // 20 minutes ago (beyond 15-min TTL)
      },
    };
    localStorage.setItem(PENDING_JOINS_KEY, JSON.stringify(pendingJoins));

    // Not in any list, expired pending join
    expect(isGardenMember(user, [], [], gardenId)).toBe(false);

    expect(localStorage.getItem(PENDING_JOINS_KEY)).toBe(JSON.stringify(pendingJoins));
  });

  it("leaves a pending join to the roster read when the list names the user", () => {
    const user = "0x4444444444444444444444444444444444444444";
    const gardenId = "garden-confirmed";

    // Set up a pending join
    const pendingJoins = {
      [gardenId]: {
        address: user,
        timestamp: Date.now(),
      },
    };
    localStorage.setItem(PENDING_JOINS_KEY, JSON.stringify(pendingJoins));

    // The list may only hold the join's own optimistic entry.
    const result = isGardenMember(user, [user], [], gardenId);
    expect(result).toBe(true);

    // `useMyGardens` settles it once a read of the roster lists the user.
    expect(localStorage.getItem(PENDING_JOINS_KEY)).toBe(JSON.stringify(pendingJoins));
  });
});
