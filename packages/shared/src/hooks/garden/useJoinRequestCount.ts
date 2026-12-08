/**
 * useJoinRequestCount Hook
 *
 * How many join requests wait in one garden, read with the count grant the account's last signed
 * queue read left in this browser, or else the steward read grant from Hub sign-in (PRD-1694)
 * (`useJoinRequestCountGrantStore`), so no read here ever asks for a signature. Without a grant
 * nothing is read. A count grant the service refuses, because it lapsed or the account lost its
 * role, is forgotten, since only a new signed check can bring it back. The steward grant is
 * forgotten only when it lapsed: it names no garden, so a refused role here says nothing about the
 * account's other gardens. Any other failure says nothing about the grant and keeps it.
 *
 * The admin's Members tab badge (DL-134, `useJoinRequestsWaiting`) counts both queues, as that
 * tab lists both. Home's Needs Your Attention row and bell (PRD-1381) count requests to join
 * alone (`kind`), since the installed app's Gardeners sheet lists only those; an older service
 * ignores the kind and answers with the total. The queues that read signed hand over the grant
 * each read returns, and ask for the counts again once they answer a request
 * (`useJoinRequestCountUpdates`). Each count is read on arrival, after those updates, and when the
 * app comes back into view or online with an answer more than a minute old; never on a timer.
 * Offline the read waits instead of failing, so the installed app reads it once it is back.
 *
 * @module hooks/garden/useJoinRequestCount
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { gardenJoinRequestKeys } from "../../config/query-keys/garden-join-requests";
import type {
  GardenJoinRequestCountGrant,
  GardenJoinRequestKind,
} from "../../public-contracts/join-requests";
import {
  joinRequestCountGrantScope,
  usableStewardGrant,
  useJoinRequestCountGrantStore,
} from "../../stores/useJoinRequestCountGrantStore";
import type { Address } from "../../types/domain";
import { usePrimaryAddress } from "../auth/usePrimaryAddress";
import { useCurrentChain } from "../blockchain/useChainConfig";

export interface JoinRequestCount {
  /** How many requests wait in the queue read; undefined without a grant and until it answers. */
  waiting: number | undefined;
  /** This browser holds a grant for the garden and account, whether or not it is read here. */
  hasGrant: boolean;
  /** The grant's read has not answered yet. */
  isLoading: boolean;
  /** The grant's read failed and kept the grant, so requests may wait unseen. */
  isError: boolean;
  /** The grant's read is running, the first one or a read again. */
  isFetching: boolean;
  /** Read the count again; without a grant there is nothing to read. */
  refetch: () => void;
}

type CountToken = { token: string; grant: "count" | "steward" };

/** The garden's count grant, or else a steward read grant that has not lapsed. */
function countToken(
  state: ReturnType<typeof useJoinRequestCountGrantStore.getState>,
  grantScope: string | null,
  garden: string
): CountToken | undefined {
  if (!grantScope) return undefined;
  // A lapsed garden grant gives way to a steward grant that still reads.
  const gardenGrant = state.grantsByScope[grantScope]?.[garden];
  if (gardenGrant && gardenGrant.expiresAt > Math.floor(Date.now() / 1000)) {
    return { token: gardenGrant.token, grant: "count" };
  }
  const steward = usableStewardGrant(state.stewardGrantByScope, grantScope);
  return steward ? { token: steward.token, grant: "steward" } : undefined;
}

/** Whose count it is: the garden, lowercased, and the chain and account its grant belongs to. */
function useCountSubject(gardenId: string) {
  const chainId = useCurrentChain();
  const account = usePrimaryAddress();
  return {
    chainId,
    garden: gardenId.toLowerCase(),
    accountKey: account ?? "none",
    grantScope: joinRequestCountGrantScope(chainId, account),
  };
}

/**
 * The garden's waiting total, or one queue's (`kind`), read with this browser's grant.
 * `enabled: false` reads nothing.
 */
export function useJoinRequestCount(
  gardenId: string,
  options: { enabled?: boolean; kind?: GardenJoinRequestKind } = {}
): JoinRequestCount {
  const { chainId, garden, accountKey, grantScope } = useCountSubject(gardenId);
  const { kind } = options;
  const token = useJoinRequestCountGrantStore(
    (state) => countToken(state, grantScope, garden)?.token
  );
  const canRead = Boolean(token) && options.enabled !== false;

  const read = useQuery({
    queryKey: gardenJoinRequestKeys.count(chainId, garden, accountKey, kind),
    queryFn: async ({ signal }) => {
      const transport = await import("../../modules/garden-join-requests/transport");
      signal.throwIfAborted();
      const { GardenJoinRequestTransportError, gardenJoinRequestTransport } = transport;
      // The grant kept last, read as the request leaves: a signed check can replace it after this
      // render and ask for the count again before the next one.
      const current = countToken(useJoinRequestCountGrantStore.getState(), grantScope, garden);
      if (!current) return null;
      try {
        return (
          await gardenJoinRequestTransport.count(garden as Address, current.token, {
            kind,
            grant: current.grant,
          })
        ).waiting;
      } catch (error) {
        // The grant lapsed or the account lost the role, so only a new signed check can bring it
        // back. Any other failure says nothing about the grant, and keeps the last answer.
        if (
          error instanceof GardenJoinRequestTransportError &&
          (error.status === 401 || error.status === 403)
        ) {
          const store = useJoinRequestCountGrantStore.getState();
          if (current.grant === "count") store.forgetGrant(grantScope!, garden, current.token);
          else if (error.status === 401) store.forgetStewardGrant(grantScope!, current.token);
          return null;
        }
        throw error;
      }
    },
    enabled: canRead,
    // Offline it waits rather than failing, and goes once the connection is back.
    networkMode: "online",
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  // A refetch runs even when a query is disabled, so it waits for a grant to read with.
  const { refetch } = read;
  const readAgain = useCallback(() => {
    if (canRead) void refetch();
  }, [canRead, refetch]);

  // A disabled read still hands back what it answered before; without a grant it says nothing.
  return {
    waiting: canRead ? (read.data ?? undefined) : undefined,
    hasGrant: Boolean(token),
    isLoading: canRead && read.isLoading,
    isError: canRead && read.isError,
    isFetching: canRead && read.isFetching,
    refetch: readAgain,
  };
}

/**
 * What a signed queue read does for the count: keep the grant it returned, so the count can be
 * read on arrival without a signature, and ask for the garden's counts again, the total and each
 * queue's, once a request is answered.
 */
export function useJoinRequestCountUpdates(gardenId: string) {
  const queryClient = useQueryClient();
  const { chainId, garden, accountKey, grantScope } = useCountSubject(gardenId);
  const grantGeneration = useJoinRequestCountGrantStore((state) => state.generation);

  const readCountAgain = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: gardenJoinRequestKeys.counts(chainId, garden, accountKey),
    });
  }, [queryClient, chainId, garden, accountKey]);

  const keepCountGrant = useCallback(
    (grant: GardenJoinRequestCountGrant) => {
      const store = useJoinRequestCountGrantStore.getState();
      // A queue read can outlive the session that started it; sign-out has the last word.
      if (!grantScope || store.generation !== grantGeneration) return;
      store.keepGrant(grantScope, garden, grant);
      readCountAgain();
    },
    [grantScope, garden, grantGeneration, readCountAgain]
  );

  return { keepCountGrant, readCountAgain };
}
