/** @vitest-environment happy-dom */

import { renderHook } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CEREMONY_STALL_MS,
  useCeremonyRecords,
} from "../../../hooks/agent-reporting/useCeremonyRecords";
import { waitsOnSystem } from "../../../hooks/agent-reporting/ceremony-stage";
import type { OperationView } from "../../../modules/agent-reporting/api-contract";
import { registerTelemetrySink } from "../../../modules/app/telemetry-sink";

type Props = Parameters<typeof useCeremonyRecords>[0];

describe("a signing page's records (PRD-1508)", () => {
  const events: Array<[string, Record<string, unknown>]> = [];
  let unregister: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    events.length = 0;
    unregister = registerTelemetrySink({
      capture: (event, properties) => {
        if (event.startsWith("agent_ceremony_")) events.push([event, properties]);
      },
      isReady: () => true,
    });
  });
  afterEach(() => {
    unregister();
    vi.useRealTimers();
  });

  const render = (props: Props) =>
    renderHook((current: Props) => useCeremonyRecords(current), { initialProps: props });

  it("records each failure the page shows once, at the stage it failed in, off the person's identity", () => {
    const base = { page: "reporting", purpose: "publish_work", waiting: false } as const;
    const { rerender } = render({ ...base, stage: "connect", error: null });

    // A failure moves the page to where it shows it; the record names where it failed.
    rerender({ ...base, stage: "unavailable", error: "expired" });
    rerender({ ...base, stage: "unavailable", error: "expired" });
    rerender({ ...base, stage: "review", error: null });
    rerender({ ...base, stage: "review", error: "wrong_account" });

    expect(
      events.map(([event, properties]) => [event, properties.failure, properties.stage])
    ).toEqual([
      ["agent_ceremony_failed", "expired", "connect"],
      ["agent_ceremony_failed", "wrong_account", "review"],
    ]);
    expect(events[0]?.[1]).toMatchObject({ page: "reporting", purpose: "publish_work" });
    // A throwaway id: a person signed in on this browser is not named by the record.
    expect(String(events[0]?.[1].distinct_id)).toMatch(/^anonymous_agent_ceremony_failed_/);
  });

  it("records a wait on the system that outlasts its deadline once, polls and all", () => {
    const waiting = {
      page: "reporting",
      stage: "submitted",
      purpose: "publish_work",
      error: null,
      waiting: true,
    } as const;
    const { rerender } = render(waiting);

    // Each poll re-renders the page; the wait keeps counting from when it began, so the stall is
    // recorded at the deadline and not a poll later.
    for (let poll = 0; poll < 10; poll += 1) {
      rerender({ ...waiting });
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS / 10));
    }
    expect(events).toHaveLength(1);
    act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS * 3));

    expect(events).toEqual([
      [
        "agent_ceremony_wait_stalled",
        expect.objectContaining({
          page: "reporting",
          stage: "submitted",
          waited_ms: CEREMONY_STALL_MS,
        }),
      ],
    ]);
  });

  it("counts a wait only while the page is in view: a hidden page polls nothing", () => {
    const setVisibility = (state: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      render({
        page: "reporting",
        stage: "submitted",
        purpose: "publish_work",
        error: null,
        waiting: true,
      });
      act(() => setVisibility("hidden"));
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS * 3));
      expect(events).toEqual([]);

      // Back in view, the result is fetched again; only a wait past the deadline from here stalls.
      act(() => setVisibility("visible"));
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS - 1));
      expect(events).toEqual([]);
      act(() => vi.advanceTimersByTime(1));
      expect(events.map(([event]) => event)).toEqual(["agent_ceremony_wait_stalled"]);
    } finally {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    }
  });

  it("counts a failure read off the stage only when the page moved there straight from sending", () => {
    const base = {
      page: "reporting",
      purpose: "publish_work",
      error: null,
      waiting: false,
    } as const;
    const unsent = (from: string) => ({
      stages: ["not_sent", "failed"],
      after: ["signing", "submitted"],
      from,
    });
    const { rerender } = render({ ...base, stage: "loading", unsent: unsent("intro") });

    // A reload lands on the publish that did not go: nothing new happened here.
    rerender({ ...base, stage: "not_sent", unsent: unsent("loading") });
    expect(events).toEqual([]);

    rerender({ ...base, stage: "signing", unsent: unsent("review") });
    rerender({ ...base, stage: "not_sent", unsent: unsent("signing") });
    rerender({ ...base, stage: "not_sent", unsent: unsent("signing") });
    expect(
      events.map(([event, properties]) => [event, properties.failure, properties.stage])
    ).toEqual([["agent_ceremony_failed", "not_sent", "signing"]]);
  });

  it("counts an unknown outcome the page already stands on only once it moved there itself", () => {
    const base = { page: "reporting", purpose: "publish_work", waiting: false } as const;
    const unsent = (from: string | null) => ({
      stages: ["not_sent", "failed"],
      errors: ["outcome_unknown"],
      after: ["signing", "submitted"],
      from,
    });
    // A reload resumes an uncertain send: the page opens on that outcome.
    const { rerender } = render({
      ...base,
      stage: "submitted",
      error: "outcome_unknown",
      unsent: unsent(null),
    });
    expect(events).toEqual([]);

    rerender({ ...base, stage: "signing", error: null, unsent: unsent("review") });
    rerender({ ...base, stage: "submitted", error: "outcome_unknown", unsent: unsent("signing") });
    expect(events.map(([, properties]) => properties.failure)).toEqual(["outcome_unknown"]);
  });

  describe("with the page hidden and shown", () => {
    const setVisibility = (state: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    afterEach(() => setVisibility("visible"));
    const waiting = {
      page: "reporting",
      stage: "submitted",
      purpose: "publish_work",
      error: null,
      waiting: true,
    } as const;

    it("records a stall once per stage, however often the page comes back into view", () => {
      const { rerender } = render(waiting);
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS));
      act(() => setVisibility("hidden"));
      act(() => setVisibility("visible"));
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS * 3));
      expect(events).toHaveLength(1);

      // A new stage is a new wait.
      rerender({ ...waiting, stage: "loading" });
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS));
      expect(events.map(([, properties]) => properties.stage)).toEqual(["submitted", "loading"]);
    });

    it("pauses the clock while hidden, and says how long the wait has lasted in all", () => {
      render(waiting);
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS / 2));
      act(() => setVisibility("hidden"));
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS * 5));
      act(() => setVisibility("visible"));
      act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS / 2 - 1));
      expect(events).toEqual([]);
      act(() => vi.advanceTimersByTime(1));

      expect(events).toEqual([
        [
          "agent_ceremony_wait_stalled",
          expect.objectContaining({ stage: "submitted", waited_ms: CEREMONY_STALL_MS * 6 }),
        ],
      ]);
    });
  });

  it("records nothing for a wait that ends in time", () => {
    const { rerender } = render({
      page: "recovery",
      stage: "applying",
      purpose: "recovery",
      error: null,
      waiting: true,
    });
    act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS - 1));
    rerender({
      page: "recovery",
      stage: "applied",
      purpose: "recovery",
      error: null,
      waiting: false,
    });
    act(() => vi.advanceTimersByTime(CEREMONY_STALL_MS * 2));

    expect(events).toEqual([]);
  });
});

describe("which of the reporting page's waits are on the system (PRD-1508)", () => {
  const operation = (awaitingSigners?: boolean) =>
    ({
      operationId: "op-1",
      attempt: { attemptId: "at-1", attemptNumber: 1, state: "sent", awaitingSigners },
    }) as unknown as OperationView;
  const at = (stage: "submitted" | "pairing", extra = {}) => ({
    stage,
    error: null,
    operation: operation(),
    grant: null,
    awaitingSigners: false,
    ...extra,
  });

  it("leaves out a pairing and a Safe proposal waiting on its other signers", () => {
    expect(waitsOnSystem(at("submitted"))).toBe(true);
    expect(waitsOnSystem(at("pairing"))).toBe(false);
    // The wallet's answer says so first; after a reload the Agent does.
    expect(waitsOnSystem(at("submitted", { awaitingSigners: true }))).toBe(false);
    expect(waitsOnSystem(at("submitted", { operation: operation(true) }))).toBe(false);
  });
});
