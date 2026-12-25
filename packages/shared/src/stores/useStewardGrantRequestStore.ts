import { create } from "zustand";

type GrantRequest = { pending: boolean; error: Error | null };

interface StewardGrantRequestState {
  /** The Hub sign-in signature for a steward read grant, by grant scope: in flight, or why it failed. */
  requestsByScope: Record<string, GrantRequest>;
  start: (scope: string) => void;
  finish: (scope: string, error: Error | null) => void;
}

/**
 * Where every component reads the state of one sign-in request (PRD-1694): the Hub shell may
 * start it while a Community card shows its progress or its failure. Memory only: a failure is
 * worth showing in this page, not after a reload. A declined signature is no failure.
 */
export const useStewardGrantRequestStore = create<StewardGrantRequestState>()((set) => ({
  requestsByScope: {},
  start: (scope) =>
    set((state) => ({
      requestsByScope: { ...state.requestsByScope, [scope]: { pending: true, error: null } },
    })),
  finish: (scope, error) =>
    set((state) => ({
      requestsByScope: { ...state.requestsByScope, [scope]: { pending: false, error } },
    })),
}));
