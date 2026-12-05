import { useEffect, useRef } from "react";

import { track } from "../../modules/app/posthog";
import { useTimeout } from "../utils/useTimeout";

/**
 * How long a signing page may wait on the system (the chain, the Agent, the indexer) before the
 * wait is recorded as stalled. A wait on the person, such as sending a code in the chat, is never
 * passed in as waiting.
 */
export const CEREMONY_STALL_MS = 2 * 60_000;

/** Which signing page: the report and review ceremony, recovery, or permissions. */
export type CeremonyPage = "reporting" | "recovery" | "permissions";

const OPTIONS = { includeSessionId: false };

/**
 * Records a signing page's typed failures and stalls (PRD-1508): each failure the page shows, once
 * when it appears, and a wait on the system that outlasts `CEREMONY_STALL_MS`, once per stage. The
 * records name the page, stage, purpose and failure code only: never the request, its link, the
 * account or what is being signed.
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
  const context = useRef({ page, stage, purpose });
  context.current = { page, stage, purpose };

  useEffect(() => {
    if (!error) return;
    track(
      "agent_ceremony_failed",
      { page, failure: error, stage: context.current.stage, purpose: context.current.purpose },
      OPTIONS
    );
  }, [error, page]);

  // The callbacks are stable; the object holding them is not, and a poll re-renders the page.
  const { set: setStall, clear: clearStall } = useTimeout();
  useEffect(() => {
    clearStall();
    if (!waiting) return;
    const startedAt = Date.now();
    setStall(() => {
      track(
        "agent_ceremony_wait_stalled",
        { ...context.current, waited_ms: Date.now() - startedAt },
        OPTIONS
      );
    }, CEREMONY_STALL_MS);
  }, [waiting, stage, setStall, clearStall]);
}
