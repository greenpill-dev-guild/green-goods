import type { JobQueueLifecycle } from "./ports";

/**
 * Owns the queue's single browser-lifecycle listener.
 *
 * The cleanup drops every queue listener, so it waits until the page is gone. `beforeunload` is
 * too early: it also fires when the member chooses to stay at the browser's leave prompt, and a
 * page that stayed would hear of nothing queued after it. A page kept for the back button goes on
 * too, and says so with `persisted`.
 */
export function createBrowserJobQueueLifecycle(): JobQueueLifecycle {
  let detach: (() => void) | null = null;

  return {
    attach(cleanup) {
      if (detach || typeof window === "undefined") return detach ?? (() => undefined);
      const handlePageHide = (event: PageTransitionEvent) => {
        if (!event.persisted) cleanup();
      };
      window.addEventListener("pagehide", handlePageHide);
      detach = () => {
        window.removeEventListener("pagehide", handlePageHide);
        detach = null;
      };
      return detach;
    },
  };
}
