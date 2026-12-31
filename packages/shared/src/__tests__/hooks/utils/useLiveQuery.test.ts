/** @vitest-environment happy-dom */
import { act, renderHook } from "@testing-library/react";
import type { Observable, Observer } from "dexie";
import { useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { useLiveQuery } from "../../../hooks/utils/useLiveQuery";

function watch() {
  const readers: Observer<string>[] = [];
  const unsubscribe = vi.fn();
  const source = (): Observable<string> => ({
    subscribe(observer) {
      readers.push(typeof observer === "function" ? { next: observer } : (observer ?? {}));
      return { unsubscribe, closed: false };
    },
    [Symbol.observable]() {
      return this;
    },
  });
  const frames: Array<{ key: string | null; data?: string; loading: boolean }> = [];
  const hook = renderHook(
    (key: string | null) => {
      const current = useLiveQuery(key, source);
      useLayoutEffect(() => {
        frames.push({ key, data: current.data, loading: current.isLoading });
      });
      return current;
    },
    { initialProps: "chain-a:member-a" as string | null }
  );
  act(() => readers[0]!.next!("first member"));
  return { ...hook, frames, readers, unsubscribe };
}

describe("live queue reads", () => {
  it.each([
    "chain-a:member-b",
    "chain-b:member-a",
    null,
  ])("hides the previous result on the first render for %s", (key) => {
    const { result, rerender, frames, unsubscribe } = watch();
    expect(result.current.data).toBe("first member");
    rerender(key);
    expect(frames.find((frame) => frame.key === key)).toEqual({
      key,
      data: undefined,
      loading: key !== null,
    });
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("ignores a late value or failure from a previous subscription", () => {
    const { result, rerender, readers } = watch();
    rerender("chain-a:member-b");
    act(() => readers[1]!.next!("second member"));
    act(() => readers[0]!.next!("late answer"));
    expect(result.current.data).toBe("second member");
    act(() => readers[0]!.error!(new Error("closed")));
    expect(result.current.isSuccess).toBe(true);
  });

  it("accepts a fresh result after retrying a failed read for the same member", () => {
    const { result, readers } = watch();
    act(() => readers[0]!.error!(new Error("connection lost")));
    expect(result.current.isError).toBe(true);
    act(() => result.current.retry());
    expect(result.current.isLoading).toBe(true);
    act(() => readers[0]!.next!("stale"));
    expect(result.current.data).toBeUndefined();
    act(() => readers[1]!.next!("recovered"));
    expect(result.current).toMatchObject({ data: "recovered", isSuccess: true, isError: false });
  });
});
