import {
  queryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { recordedSendAct, type SendActContext } from "../../modules/app/sendActAnalytics";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { unavailableServiceAccess } from "../../modules/commitment-pooling/data-service-access";
import { isDemoPoolingActive } from "../../modules/commitment-pooling/demo/demo-mode";
import { createServiceAccessReadRepository } from "../../modules/commitment-pooling/service-access-read-repository";
import type {
  ServiceAccessAction,
  ServiceAccessKey,
  ServiceAccessSnapshot,
} from "../../modules/commitment-pooling/service-access-types";
import { greenGoodsIndexer } from "../../modules/data/graphql-client";
import type { Address } from "../../types/domain";
import { createLiveServiceAccessAdapter } from "../../modules/commitment-pooling/service-access-live";
import { createMutationErrorHandler } from "../../utils/errors/mutation-error-handler";
import { useOnlineStatus } from "../app/useOnlineStatus";
import { useUser } from "../auth/useUser";
import { useTransactionSender } from "../blockchain/useTransactionSender";

const EMPTY_ADDRESS = `0x${"0".repeat(40)}` as Address;
const serviceReads = createServiceAccessReadRepository(greenGoodsIndexer);

/** Fallback for remote arrivals: local transaction events alone cannot observe the other chain. */
function waitingForServiceUpdate(snapshot: ServiceAccessSnapshot | undefined): boolean {
  if (!snapshot) return false;
  if (
    snapshot.coreState === "FULFILLED" &&
    snapshot.acceptancePolicy.earned.status === "bound" &&
    snapshot.earnedReward?.status !== "received"
  )
    return true;
  return snapshot.voucherSetups.some((setup) => {
    const destination = setup.destination;
    if (
      Object.values(setup.acknowledgments).some(
        (ack) =>
          ack.pending === true ||
          (ack.destinationSequence !== null && ack.sourceObservedSequence < ack.destinationSequence)
      )
    )
      return true;
    if (destination?.finalAllocation?.financiallyClosed) return false;
    if (destination?.result.phase === "aborted") return false;
    if (
      !destination ||
      ["none", "authorized", "deposited", "abort-refund-pending"].includes(destination.result.phase)
    )
      return true;
    return (
      (setup.source.decisionDispatched && destination.result.decision !== setup.source.decision) ||
      !!destination.finalAllocation
    );
  });
}

function rehearsalEnabled(key: ServiceAccessKey): boolean {
  return (
    import.meta.env.DEV &&
    isDemoPoolingActive() &&
    key.sourceChainId === 42161 &&
    [1022n, 1023n, 1024n, 1025n, 1026n].includes(key.commitmentId)
  );
}

function queryKey(key: ServiceAccessKey | null, session: string) {
  return [
    ...commitmentPoolingKeys.serviceAccess(
      key?.sourceChainId ?? 0,
      key?.coreModule ?? EMPTY_ADDRESS,
      key?.commitmentId ?? 0n,
      key?.buyer ?? EMPTY_ADDRESS,
      key ? rehearsalEnabled(key) : false
    ),
    session,
  ];
}

/** Signers whose account's service reads were already refreshed, so mounted readers ask once. */
const refreshedSigners = new WeakSet<object>();

function useLiveServiceAdapter() {
  const client = useQueryClient();
  const user = useUser();
  const sender = useTransactionSender();
  const online = useOnlineStatus();
  const identity = `${user.authMode}:${user.primaryAddress}:${user.passkeyAccountProfile ?? ""}`;
  const state = useRef({ identity, generation: 0, user, sender, online });
  if (state.current.identity !== identity || state.current.sender !== sender)
    state.current.generation += 1;
  Object.assign(state.current, { identity, user, sender, online });
  const adapter = useMemo(
    () =>
      createLiveServiceAccessAdapter({
        session: () => ({
          address: state.current.user.primaryAddress,
          authMode: state.current.user.authMode,
          profile: state.current.user.passkeyAccountProfile ?? null,
          generation: state.current.generation,
          online: state.current.online && (typeof navigator === "undefined" || navigator.onLine),
        }),
        sender: () => state.current.sender,
        readSnapshot: (key) => serviceReads.getServiceAccess(key),
      }),
    []
  );
  // Reads are keyed by the account alone, so the promise page, the sheet and Home's badge share
  // one read and an act's result reaches all of them. The generation stays in the session an act
  // checks, so an act still stops when the signer changes under it. A new signer for the same
  // account reads that account's bookings again, cancelling any read the old signer started.
  const seen = useRef({ identity, sender });
  useEffect(() => {
    const before = seen.current;
    seen.current = { identity, sender };
    if (before.identity !== identity || before.sender === sender || !sender) return;
    if (refreshedSigners.has(sender)) return;
    refreshedSigners.add(sender);
    void client.invalidateQueries({
      predicate: (query) =>
        query.queryKey.includes("service-access") && query.queryKey.at(-1) === identity,
    });
  }, [client, identity, sender]);
  return { adapter, session: identity };
}

/** One promise's service read: the DEV rehearsal's for its fixtures, the live adapter's otherwise. */
async function readServiceAccess(
  key: ServiceAccessKey,
  live: ReturnType<typeof useLiveServiceAdapter>
) {
  if (rehearsalEnabled(key)) {
    const { serviceRehearsalAdapter } = await import(
      "../../modules/commitment-pooling/demo/demo-service-access"
    );
    if (!rehearsalEnabled(key)) return unavailableServiceAccess(key);
    return serviceRehearsalAdapter.read(key);
  }
  return live.adapter.read(key);
}

export function useServiceAccess(key: ServiceAccessKey | null) {
  const client = useQueryClient();
  const online = useOnlineStatus();
  const live = useLiveServiceAdapter();
  const query = useQuery({
    queryKey: queryKey(key, live.session),
    enabled: key !== null,
    retry: false,
    refetchInterval: (query) =>
      online && waitingForServiceUpdate(query.state.data) ? 30_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    queryFn: async () => {
      if (!key) throw new Error("Service context required");
      return readServiceAccess(key, live);
    },
  });
  const deliveredReward =
    query.data?.earnedReward?.status === "received" ? query.data.earnedReward.id : null;
  const sourceChainId = key?.sourceChainId;
  const buyer = key?.buyer;
  useEffect(() => {
    if (deliveredReward && sourceChainId && buyer)
      void client.invalidateQueries({
        queryKey: commitmentPoolingKeys.voucherWallets(sourceChainId),
      });
  }, [client, sourceChainId, buyer, deliveredReward]);
  const data = useMemo(() => {
    if (!query.data || online) return query.data;
    return {
      ...query.data,
      availableActions: [],
      voucherSetups: query.data.voucherSetups.map((setup) => ({ ...setup, availableActions: [] })),
      capabilities: {
        ...query.data.capabilities,
        reasons: [...query.data.capabilities.reasons, "offline" as const],
      },
    };
  }, [query.data, online]);
  return { ...query, data };
}

/**
 * Many promises' service reads at once, for a garden's list of promises (PRD-1299 surface 5).
 * Each shares its promise page's cached read under the same key; a list only reads, never acts.
 * A reader that only counts (`poll: false`, Home's badge) leaves the 30-second wait for another
 * chain to the page and the list, and still reads again on focus.
 */
export function useServiceAccessReads(
  keys: readonly ServiceAccessKey[],
  { poll = true }: { poll?: boolean } = {}
) {
  const online = useOnlineStatus();
  const live = useLiveServiceAdapter();
  return useQueries({
    queries: keys.map((key) =>
      queryOptions({
        queryKey: queryKey(key, live.session),
        retry: false,
        refetchInterval: (query) =>
          poll && online && waitingForServiceUpdate(query.state.data) ? 30_000 : false,
        refetchIntervalInBackground: false,
        queryFn: () => readServiceAccess(key, live),
      })
    ),
  });
}

/** Online-only explicit acts. No financial action is admitted to the legacy offline claim queue. */
export function useServiceAccessMutation(key: ServiceAccessKey | null) {
  const client = useQueryClient();
  const live = useLiveServiceAdapter();
  const { authMode } = useUser();
  const act = ({ action }: ServiceAccessAction): SendActContext => ({
    act: "pool_service_access",
    operation: action,
    authMode,
    chainId: key?.sourceChainId,
  });
  const handleError = createMutationErrorHandler({
    source: "useServiceAccessMutation",
    toastContext: "service access",
  });
  const online = useOnlineStatus();
  const identity = key
    ? `${key.sourceChainId}:${key.coreModule.toLowerCase()}:${key.commitmentId}:${key.buyer.toLowerCase()}`
    : null;
  const current = useRef(identity);
  current.current = identity;
  const connectivity = useRef(online);
  connectivity.current = online;
  return useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: recordedSendAct(act, async (action: ServiceAccessAction) => {
      if (!key)
        throw new Error(
          "Service access unavailable: reviewed deployment, chain and signer configuration required"
        );
      if (!connectivity.current || (typeof navigator !== "undefined" && !navigator.onLine))
        throw new Error("Service actions require an online connection");
      if (!rehearsalEnabled(key)) return live.adapter.execute(key, action);
      const { serviceRehearsalAdapter } = await import(
        "../../modules/commitment-pooling/demo/demo-service-access"
      );
      await serviceRehearsalAdapter.read(key);
      if (current.current !== identity || !rehearsalEnabled(key) || !connectivity.current)
        throw new Error("Service account or rehearsal context changed; review again");
      return serviceRehearsalAdapter.execute(key, action);
    }),
    onSuccess: async (result) => {
      if (current.current === identity && key) {
        // A poll started before this action must not replace its confirmed result when it lands.
        await client.cancelQueries({ queryKey: queryKey(key, live.session), exact: true });
        if (current.current !== identity) return;
        client.setQueryData(queryKey(key, live.session), result.snapshot);
        if (result.snapshot.pilot) {
          for (const commitmentId of [1023n, 1025n, 1026n]) {
            if (commitmentId !== key.commitmentId)
              void client.invalidateQueries({
                queryKey: queryKey({ ...key, commitmentId }, live.session),
                exact: true,
              });
          }
        }
      }
    },
    onError: (error) => {
      handleError(error);
      if (key)
        void client.invalidateQueries({ queryKey: queryKey(key, live.session), exact: true });
    },
    // Holdings, escrow and returns move with any service act, on this promise or another.
    onSettled: () => {
      if (key)
        void client.invalidateQueries({
          queryKey: commitmentPoolingKeys.voucherWallets(key.sourceChainId),
        });
    },
  });
}
