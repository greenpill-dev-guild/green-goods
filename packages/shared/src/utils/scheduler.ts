/**
 * Scheduler API Utilities
 *
 * Uses browser-native scheduler.postTask when available (Chrome 94+, Firefox 101+)
 * Falls back to setTimeout for older browsers (Safari polyfill ~1KB)
 *
 * This enables "cooperative scheduling" - background tasks yield to user interactions,
 * preventing UI jank during heavy operations like job queue flushing.
 *
 * @module utils/scheduler
 * @see https://developer.mozilla.org/en-US/docs/Web/API/Scheduler
 */

/**
 * Task priority levels (matches W3C Prioritized Task Scheduling spec)
 *
 * - 'user-blocking': Critical for user interaction (highest priority)
 * - 'user-visible': Affects what user sees but not blocking input
 * - 'background': Can be deferred, yields to user activity (lowest priority)
 */
export type TaskPriority = "user-blocking" | "user-visible" | "background";

interface SchedulerPostTaskOptions {
  priority?: TaskPriority;
  signal?: AbortSignal;
  delay?: number;
}

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
};

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function getScheduler(): Scheduler | undefined {
  if (typeof window === "undefined") return undefined;
  return window.scheduler;
}

/**
 * Schedule a task with the given priority
 *
 * Uses native scheduler.postTask when available for optimal scheduling.
 * Falls back to setTimeout-based scheduling for older browsers.
 *
 * @param callback - Function to execute
 * @param options - Scheduling options (priority, signal, delay)
 * @returns Promise resolving to callback result
 *
 * @example
 * ```typescript
 * // Process in background, yielding to user input
 * const result = await scheduleTask(
 *   () => expensiveComputation(),
 *   { priority: 'background' }
 * );
 * ```
 */
export async function scheduleTask<T>(
  callback: () => T | Promise<T>,
  options: SchedulerPostTaskOptions = {}
): Promise<T> {
  const { priority = "background", signal, delay = 0 } = options;

  // Check for abort before starting
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const scheduler = getScheduler();
  if (scheduler) {
    return scheduler.postTask(callback, { priority, signal, delay });
  }

  // Fallback implementation using setTimeout
  const { promise, resolve, reject } = createDeferred<T>();

  // For background priority, add small delay to allow other tasks
  const fallbackDelay = delay + (priority === "background" ? 1 : 0);

  const timeoutId = setTimeout(async () => {
    try {
      const result = await callback();
      resolve(result);
    } catch (error) {
      reject(error as Error);
    }
  }, fallbackDelay);

  signal?.addEventListener("abort", () => {
    clearTimeout(timeoutId);
    reject(new DOMException("Aborted", "AbortError"));
  });

  return promise;
}

/**
 * Yield to the browser's main thread
 *
 * Allows pending user input and rendering to be processed.
 * Uses scheduler.yield() when available (Chrome 115+).
 *
 * @example
 * ```typescript
 * for (const item of items) {
 *   await processItem(item);
 *   await yieldToMain(); // Let browser handle any pending input
 * }
 * ```
 */
export async function yieldToMain(): Promise<void> {
  const scheduler = getScheduler();
  if (typeof scheduler?.yield === "function") {
    return scheduler.yield();
  }

  // Fallback: yield via setTimeout(0)
  // This moves to the back of the task queue
  const { promise, resolve } = createDeferred<void>();
  setTimeout(resolve, 0);
  return promise;
}
