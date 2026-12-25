/** Refresh live steward reads while their review surface is open. */
const REVIEW_REFRESH_MS = 20_000;

export type ReviewRefreshMode = boolean | "paused";

export function reviewRefreshOptions(mode: ReviewRefreshMode) {
  if (mode === "paused") {
    // Covered by a modal overlay: suspend polling and focus/reconnect refetches
    // (wallet/passkey prompts blur and refocus the window) until the overlay closes.
    return {
      refetchInterval: false as const,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: false as const,
      refetchOnReconnect: false as const,
    };
  }
  return {
    // TanStack Query pauses intervals in the background and disposes them when
    // the observer unmounts. Focus/reconnect catches up immediately afterward.
    refetchInterval: mode ? REVIEW_REFRESH_MS : (false as const),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: mode ? ("always" as const) : undefined,
    refetchOnReconnect: mode ? ("always" as const) : undefined,
  };
}
