/** @vitest-environment happy-dom */

import { renderHook } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CEREMONY_STALL_MS,
  useCeremonyRecords,
} from "../../../hooks/agent-reporting/useCeremonyRecords";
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

  it("records each failure the page shows once, by its code, page, stage and purpose only", () => {
    const base = {
      page: "reporting",
      stage: "connect",
      purpose: "publish_work",
      waiting: false,
    } as const;
    const { rerender } = render({ ...base, error: null });

    rerender({ ...base, error: "declined" });
    rerender({ ...base, error: "declined" });
    rerender({ ...base, stage: "review", error: "wrong_account" });
    rerender({ ...base, error: null });

    expect(
      events.map(([event, properties]) => [event, properties.failure, properties.stage])
    ).toEqual([
      ["agent_ceremony_failed", "declined", "connect"],
      ["agent_ceremony_failed", "wrong_account", "review"],
    ]);
    expect(Object.keys(events[0]![1]).sort()).toEqual(
      expect.arrayContaining(["failure", "page", "purpose", "stage"])
    );
    expect(JSON.stringify(events)).not.toMatch(/0x[0-9a-f]{40}|requestId|request_id/i);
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

  it("records nothing for a wait that ends in time, or one on the person", () => {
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
