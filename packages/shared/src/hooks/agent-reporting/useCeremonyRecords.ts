import { useEffect, useRef, useState } from "react";

import { track } from "../../modules/app/posthog";
import { REPORTING_UNSENT, waitsOnSystem } from "./ceremony-stage";
import { useDocumentEvent } from "../utils/useEventListener";
import { useTimeout } from "../utils/useTimeout";

/**
 * How long a signing page may wait on the system (the chain, the Agent, the indexer) before the
 * wait is recorded as stalled. A wait on the person, such as sending a code in the chat, is never
 * passed in as waiting.
 */
export const CEREMONY_STALL_MS = 2 * 60_000;

/** Which signing page: the report and review ceremony, recovery, or permissions. */
export type CeremonyPage = "reporting" | "recovery" | "permissions";

// The person may be signed in on this browser: these records stay off their identity, like the
// other records of an act that has not reached the app's session.
const OPTIONS = { includeSessionId: false, anonymizeIdentity: true };

function pageVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

/**
 * Records a signing page's typed failures and stalls (PRD-1508): each failure the page shows, once
 * when it appears, with the stage it was in when it failed, and a wait on the system that has been
 * in view for `CEREMONY_STALL_MS`, once per stage, with `waited_ms` since the wait began. The
 * records name the page, stage, purpose and failure code only: never the request, its link, the
 * account or what is signed.
 */
export function useCeremonyRecords(input: {
  page: CeremonyPage;
  stage: string;
  purpose?: string | null;
  error: string | null;
  /**
   * Stages that are themselves a failure, and failures that may already stand when the page opens:
   * either counts only when the page moved there `from` one of `after`.
   */
  unsent?: {
    stages: readonly string[];
    errors?: readonly string[];
    after: readonly string[];
    from: string | null;
  };
  /** True while the page waits on the system rather than on the person. */
  waiting: boolean;
}): void {
  const { page, stage, purpose, waiting, unsent } = input;
  const seenHere = !unsent || unsent.after.includes(unsent.from ?? "");
  const unsentHere = seenHere && unsent?.stages.includes(stage) ? stage : null;
  const standing = !seenHere && input.error !== null && unsent?.errors?.includes(input.error);
  const error = (standing ? null : input.error) ?? unsentHere;
  // A failure moves the page to where it shows the failure; the record names where it failed.
  const lastStageWithoutError = useRef(stage);
  if (!error) lastStageWithoutError.current = stage;
  const context = useRef({ page, stage, purpose });
  context.current = { page, stage, purpose };

  useEffect(() => {
    if (!error) return;
    track(
      "agent_ceremony_failed",
      {
        page,
        failure: error,
        stage: lastStageWithoutError.current,
        purpose: context.current.purpose,
      },
      OPTIONS
    );
  }, [error, page]);

  // A hidden page polls nothing, so its wait is not the system's: it counts only while in view.
  const [visible, setVisible] = useState(pageVisible);
  useDocumentEvent("visibilitychange", () => setVisible(pageVisible()));

  // One wait per stage: hiding the page pauses its clock and coming back resumes it, and once its
  // stall is recorded nothing more is, until the stage changes or the wait ends.
  const wait = useRef<StageWait | null>(null);
  // The callbacks are stable; the object holding them is not, and a poll re-renders the page.
  const { set: setStall, clear: clearStall } = useTimeout();
  useEffect(() => {
    clearStall();
    const now = Date.now();
    if (!waiting) {
      wait.current = null;
      return;
    }
    if (wait.current?.stage !== stage) wait.current = { stage, startedAt: now, inViewMs: 0 };
    const current = wait.current;
    if (current.recorded) return;
    if (!visible) {
      if (current.inViewSince !== undefined) current.inViewMs += now - current.inViewSince;
      current.inViewSince = undefined;
      return;
    }
    current.inViewSince ??= now;
    setStall(
      () => {
        current.recorded = true;
        track(
          "agent_ceremony_wait_stalled",
          { ...context.current, waited_ms: Date.now() - current.startedAt },
          OPTIONS
        );
      },
      Math.max(0, CEREMONY_STALL_MS - current.inViewMs)
    );
  }, [waiting, visible, stage, setStall, clearStall]);
}

/** The report and review page's records: its typed failures, a publish that did not go, stalls. */
export function useReportingCeremonyRecords(
  state: Parameters<typeof waitsOnSystem>[0] & {
    purpose: string | null;
    previousStage: string | null;
  }
): void {
  useCeremonyRecords({
    page: "reporting",
    stage: state.stage,
    purpose: state.purpose,
    error: state.error,
    unsent: { ...REPORTING_UNSENT, from: state.previousStage },
    waiting: waitsOnSystem(state),
  });
}

/** A stage's wait: since when, how long it has been in view, and whether its stall is recorded. */
interface StageWait {
  stage: string;
  startedAt: number;
  inViewMs: number;
  inViewSince?: number;
  recorded?: boolean;
}
