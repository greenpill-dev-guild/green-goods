import type { BotMode } from "../config";

type ShutdownLogger = {
  info: (objOrMessage?: unknown, message?: string) => void;
  warn: (objOrMessage?: unknown, message?: string) => void;
  error: (objOrMessage?: unknown, message?: string) => void;
};

type StoppableBot = {
  stop: (reason?: string) => void;
};

type ClosableServer = {
  close: () => Promise<void>;
};

export type CleanupTask = () => void | Promise<void>;

export type ShutdownHandler = (signal: string, exitCode?: number) => Promise<void>;

export interface ShutdownDeps {
  bot: StoppableBot;
  botMode: BotMode;
  /**
   * Synchronous steps that stop background work from claiming anything new. They run first, so
   * no new work starts while the server and the other cleanup tasks are still being awaited.
   */
  quiesce?: Array<() => void>;
  cleanupTasks: CleanupTask[];
  exit: (code: number) => void;
  logger: ShutdownLogger;
  server: ClosableServer;
}

// One shared deadline inside Fly's 30 s kill, so a hung step cannot stop later cleanups or exit.
const SHUTDOWN_DEADLINE_MS = 25_000;

type StepOutcome =
  | { status: "settled" }
  | { status: "rejected"; error: unknown }
  | { status: "timeout" };

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function startDeadline(ms: number): { deadline: Promise<"timeout">; clear: () => void } {
  let expire: (() => void) | undefined;
  const deadline = new Promise<"timeout">((resolve) => {
    expire = () => resolve("timeout");
  });
  const timer = setTimeout(() => expire?.(), ms);
  return { deadline, clear: () => clearTimeout(timer) };
}

export function createShutdownHandler({
  bot,
  botMode,
  quiesce = [],
  cleanupTasks,
  exit,
  logger,
  server,
}: ShutdownDeps): ShutdownHandler {
  let shuttingDown = false;

  return async function shutdown(signal: string, exitCode = 0): Promise<void> {
    if (shuttingDown) {
      logger.warn({ signal }, "Shutdown already in progress");
      return;
    }

    shuttingDown = true;
    logger.info({ signal }, "Shutting down gracefully");

    const logCleanupFailure = (cleanup: string, error: unknown) => {
      logger.error({ cleanup, err: error, signal }, "Shutdown cleanup failed");
    };

    const logCleanupTimeout = (cleanup: string) => {
      logger.warn(
        { cleanup, deadlineMs: SHUTDOWN_DEADLINE_MS, signal },
        "Shutdown cleanup timed out"
      );
    };

    const { deadline, clear: clearDeadline } = startDeadline(SHUTDOWN_DEADLINE_MS);
    try {
      const awaitWithinDeadline = async (cleanup: string, step: CleanupTask): Promise<void> => {
        let work: Promise<unknown>;
        try {
          const result = step();
          if (!isPromiseLike(result)) return;
          work = Promise.resolve(result);
        } catch (error) {
          logCleanupFailure(cleanup, error);
          return;
        }

        // Observe rejections on the work promise so an abandoned step cannot cause an unhandled
        // rejection later, and chain on both branches so an already-settled step still wins if the
        // deadline has already passed.
        const settled: Promise<StepOutcome> = work.then(
          () => ({ status: "settled" }),
          (error: unknown) => ({ status: "rejected", error })
        );
        const expired: Promise<StepOutcome> = deadline.then(() => ({ status: "timeout" }));
        const outcome = await Promise.race([settled, expired]);

        if (outcome.status === "rejected") {
          logCleanupFailure(cleanup, outcome.error);
        } else if (outcome.status === "timeout") {
          logCleanupTimeout(cleanup);
        }
      };

      for (const [index, step] of quiesce.entries()) {
        try {
          step();
        } catch (error) {
          logCleanupFailure(`quiesce[${index}]`, error);
        }
      }

      if (botMode === "polling") {
        try {
          bot.stop(signal);
        } catch (error) {
          logger.warn({ err: error, signal }, "Telegram bot stop failed during shutdown");
        }
      }

      await awaitWithinDeadline("server.close", () => server.close());

      for (const [index, cleanupTask] of cleanupTasks.entries()) {
        await awaitWithinDeadline(`cleanupTasks[${index}]`, cleanupTask);
      }
    } finally {
      clearDeadline();
    }

    logger.info("Agent shutdown complete");
    exit(exitCode);
  };
}
