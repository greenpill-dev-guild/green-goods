import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { logger } from "../modules/app/logger";
import type { GardenJoinRequestCountGrant } from "../public-contracts/join-requests";

/** Where a steward's browser keeps the grants that read how many join requests wait. */
export const JOIN_REQUEST_COUNT_GRANTS_STORAGE_KEY = "green-goods:join-request-count-grants";

type GrantsByScope = Record<string, Record<string, GardenJoinRequestCountGrant>>;
type StewardGrantByScope = Record<string, GardenJoinRequestCountGrant>;

/** The scope a grant belongs to, one chain and one account; none without an account. */
export function joinRequestCountGrantScope(
  chainId: number,
  account: string | null | undefined
): string | null {
  return account ? `${chainId}:${account.toLowerCase()}` : null;
}

/** The scope's steward read grant, if one is kept and has not lapsed. */
export function usableStewardGrant(
  stewardGrantByScope: Record<string, GardenJoinRequestCountGrant>,
  scope: string | null,
  nowSeconds = Math.floor(Date.now() / 1000)
): GardenJoinRequestCountGrant | undefined {
  const grant = scope ? stewardGrantByScope[scope] : undefined;
  return grant && grant.expiresAt > nowSeconds ? grant : undefined;
}

interface JoinRequestCountGrantState {
  /** The grants still usable, by scope (`joinRequestCountGrantScope`) and lowercase garden id. */
  grantsByScope: GrantsByScope;
  /**
   * The steward read grant from Hub sign-in (PRD-1694), by scope: it reads any garden's queue and
   * count, names and notes included, where the service finds the account is a steward.
   */
  stewardGrantByScope: StewardGrantByScope;
  /** Moves at every `clearAll`, so a queue read that began before one cannot bring a grant back. */
  generation: number;
  /** Keep the grant a signed queue read returned. It replaces the garden's last one. */
  keepGrant: (scope: string, gardenId: string, grant: GardenJoinRequestCountGrant) => void;
  /** Forget a grant the service refused, unless a newer one has already replaced it. */
  forgetGrant: (scope: string, gardenId: string, token: string) => void;
  /** Keep the steward read grant the sign-in signature earned. It replaces the scope's last one. */
  keepStewardGrant: (scope: string, grant: GardenJoinRequestCountGrant) => void;
  /** Forget a steward read grant the service refused, unless a newer one replaced it. */
  forgetStewardGrant: (scope: string, token: string) => void;
  /** Forget every grant: the session ended, or another account signed in. */
  clearAll: () => void;
}

/**
 * Local storage read at call time, so a refused write (a full quota, blocked storage) is logged
 * and the grant lasts for this session instead of breaking the queue read that returned it. The
 * saved record goes with a refused write: it is out of date, and it may hold a grant that write was
 * clearing. If storage refuses the removal too, that record stays, and the log is all that is left.
 */
const deviceStorage: StateStorage = {
  getItem: (name) => {
    try {
      return localStorage.getItem(name);
    } catch (error) {
      logger.warn("Could not read the join-request count grants", {
        source: "useJoinRequestCountGrantStore",
        error,
      });
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      localStorage.setItem(name, value);
    } catch (error) {
      logger.warn("Could not save the join-request count grant", {
        source: "useJoinRequestCountGrantStore",
        error,
      });
      void deviceStorage.removeItem(name);
    }
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name);
    } catch (error) {
      logger.warn("Could not remove the join-request count grants", {
        source: "useJoinRequestCountGrantStore",
        error,
      });
    }
  },
};

function parseGrant(value: unknown, nowSeconds: number): GardenJoinRequestCountGrant | null {
  const { token, expiresAt } = (value ?? {}) as Partial<GardenJoinRequestCountGrant>;
  return typeof token === "string" && typeof expiresAt === "number" && expiresAt > nowSeconds
    ? { token, expiresAt }
    : null;
}

function parseStewardGrantByScope(value: unknown, nowSeconds: number): StewardGrantByScope {
  if (!value || typeof value !== "object") return {};
  const records: StewardGrantByScope = {};
  for (const [scope, grant] of Object.entries(value)) {
    const usable = parseGrant(grant, nowSeconds);
    if (usable) records[scope] = usable;
  }
  return records;
}

/** Saved records are untrusted input: a grant keeps only a token and a future expiry, or goes. */
function parseGrantsByScope(value: unknown, nowSeconds: number): GrantsByScope {
  if (!value || typeof value !== "object") return {};
  const records: GrantsByScope = {};
  for (const [scope, grants] of Object.entries(value)) {
    if (!grants || typeof grants !== "object") continue;
    const usable: Record<string, GardenJoinRequestCountGrant> = {};
    for (const [gardenId, grant] of Object.entries(grants)) {
      const parsed = parseGrant(grant, nowSeconds);
      if (parsed) usable[gardenId.toLowerCase()] = parsed;
    }
    if (Object.keys(usable).length > 0) records[scope] = usable;
  }
  return records;
}

/**
 * The grants that let this browser read join requests without asking for a signature. A count
 * grant comes from a signed queue read and reads one garden's waiting total, for the Members tab's
 * badge (DL-134). The steward read grant comes from the one signature a steward makes at Hub
 * sign-in (PRD-1694) and reads any garden's queue, names and notes included, where the service
 * finds the account is a steward; the service checks that role on every read. A signed proof is
 * still never stored. Keyed by `chainId:address`, and cleared at sign-out as well as when another
 * account signs in.
 */
export const useJoinRequestCountGrantStore = create<JoinRequestCountGrantState>()(
  persist(
    (set, get, api) => {
      // Tabs share storage, not memory, and a write replaces the whole record, so each write starts
      // from what is saved. Local storage is synchronous, and so is rehydrating from it.
      const latestGrants = () => {
        void api.persist.rehydrate();
        return get().grantsByScope;
      };
      const latestStewardGrants = () => {
        void api.persist.rehydrate();
        return get().stewardGrantByScope;
      };
      return {
        grantsByScope: {},
        stewardGrantByScope: {},
        generation: 0,
        keepGrant: (scope, gardenId, grant) => {
          const current = latestGrants();
          set({
            grantsByScope: {
              ...current,
              [scope]: { ...current[scope], [gardenId.toLowerCase()]: grant },
            },
          });
        },
        forgetGrant: (scope, gardenId, token) => {
          const current = latestGrants();
          const id = gardenId.toLowerCase();
          const grants = current[scope];
          if (grants?.[id]?.token !== token) return;
          const kept = Object.entries(grants).filter(([key]) => key !== id);
          const next = { ...current };
          if (kept.length > 0) next[scope] = Object.fromEntries(kept);
          else delete next[scope];
          set({ grantsByScope: next });
        },
        keepStewardGrant: (scope, grant) => {
          set({ stewardGrantByScope: { ...latestStewardGrants(), [scope]: grant } });
        },
        forgetStewardGrant: (scope, token) => {
          const current = latestStewardGrants();
          if (current[scope]?.token !== token) return;
          const next = { ...current };
          delete next[scope];
          set({ stewardGrantByScope: next });
        },
        // Always writes, even from an empty store: another tab may have saved a grant since this one
        // loaded, and the persist layer touches storage only on a `set`. The empty record stays
        // rather than going, because it tells another tab's next save to drop the grants it holds.
        clearAll: () =>
          set({ grantsByScope: {}, stewardGrantByScope: {}, generation: get().generation + 1 }),
      };
    },
    {
      name: JOIN_REQUEST_COUNT_GRANTS_STORAGE_KEY,
      storage: createJSONStorage(() => deviceStorage),
      partialize: (state) => ({
        grantsByScope: state.grantsByScope,
        stewardGrantByScope: state.stewardGrantByScope,
      }),
      // Nothing to read, as with blocked storage, leaves this session's grants in place.
      merge: (persisted, current) =>
        persisted
          ? {
              ...current,
              grantsByScope: parseGrantsByScope(
                (persisted as { grantsByScope?: unknown }).grantsByScope,
                Math.floor(Date.now() / 1000)
              ),
              stewardGrantByScope: parseStewardGrantByScope(
                (persisted as { stewardGrantByScope?: unknown }).stewardGrantByScope,
                Math.floor(Date.now() / 1000)
              ),
            }
          : current,
    }
  )
);
