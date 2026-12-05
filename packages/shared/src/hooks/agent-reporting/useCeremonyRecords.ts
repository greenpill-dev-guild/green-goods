import { useEffect, useRef, useState } from "react";

import { track } from "../../modules/app/posthog";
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
 * when it appears, with the stage it was in when it failed, and a wait on the system that outlasts
 * `CEREMONY_STALL_MS` while the page is in view, once per stage. The records name the page, stage,
 * purpose and failure code only: never the request, its link, the account or what is signed.
 */
export function useCeremonyRecords(input: {
  page: CeremonyPage;
  stage: string;
  purpose?: string | null;
  error: string | null;
  /** True while the page waits on the system rather than on the person. */
  waiting: boolean;
}): void {
  const { page, stage, purpose, error, waiting } = input;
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

  // The callbacks are stable; the object holding them is not, and a poll re-renders the page.
  const { set: setStall, clear: clearStall } = useTimeout();
  useEffect(() => {
    clearStall();
    if (!waiting || !visible) return;
    const startedAt = Date.now();
    setStall(() => {
      track(
        "agent_ceremony_wait_stalled",
        { ...context.current, waited_ms: Date.now() - startedAt },
        OPTIONS
      );
    }, CEREMONY_STALL_MS);
  }, [waiting, visible, stage, setStall, clearStall]);
}
