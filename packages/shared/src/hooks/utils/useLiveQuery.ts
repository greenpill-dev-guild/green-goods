import type { Observable } from "dexie";
import { useCallback, useEffect, useRef, useState } from "react";

export interface LiveQueryState<T> {
  data: T | undefined;
  error: unknown;
  isLoading: boolean;
  isSuccess: boolean;
  /** The last subscription failed, and nothing has answered since. */
  isError: boolean;
  /** Subscribe again, as after a failed read; a later subscription gets a fresh attempt. */
  retry: () => void;
}

type LiveQueryAnswer<T> = Omit<LiveQueryState<T>, "retry">;

const IDLE: LiveQueryAnswer<never> = {
  data: undefined,
  error: undefined,
  isLoading: false,
  isSuccess: false,
  isError: false,
};
const LOADING = { ...IDLE, isLoading: true };

/**
 * Subscribe to a Dexie live query for as long as the component is mounted.
 * `key` identifies what is being watched, an account for instance; the
 * subscription restarts when it changes, or on `retry`, and stops while it is
 * null. The latest `source` is used whenever a subscription starts.
 */
export function useLiveQuery<T>(
  key: string | null,
  source: () => Observable<T>
): LiveQueryState<T> {
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ key: string; answer: LiveQueryAnswer<T> } | null>(null);

  useEffect(() => {
    // `attempt` restarts the subscription; nothing else in it reads the counter.
    void attempt;
    setRead(null);
    if (key === null) return;
    let active = true;
    const subscription = sourceRef.current().subscribe({
      next: (data) => {
        if (active) setRead({ key, answer: { ...IDLE, data, isSuccess: true } });
      },
      error: (error: unknown) => {
        if (!active) return;
        setRead((previous) => ({
          key,
          answer: {
            ...IDLE,
            data: previous?.key === key ? previous.answer.data : undefined,
            error,
            isError: true,
          },
        }));
      },
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [key, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  // A new reader renders before the previous subscription's cleanup runs.
  const answer = key === null ? IDLE : read?.key === key ? read.answer : LOADING;
  return { ...answer, retry };
}
