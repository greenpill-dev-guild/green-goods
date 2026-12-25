import { DEFAULT_CHAIN_ID } from "../../../config/default-chain";
import { readPublishedWorkDocuments } from "../../../modules/work/work-attachments";
import type { Garden, Work } from "../../../types/domain";
import { compareAddresses } from "../../../utils/blockchain/address";
import { useActions, useGardens } from "../../blockchain/useBaseLists";
import { useAdminGardenContext } from "../../garden/useAdminGardenContext";
import { useGardenPermissions } from "../../garden/useGardenPermissions";
import { useWorkMetadata } from "../../work/useWorkMetadata";
import { useWorks } from "../../work/useWorks";
import { useWorkVisibility } from "../../work/useWorkVisibility";
import { useDirectWorkRead } from "./useDirectWorkRead";
import { replaceEqualDeep } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

export type WorkDetailResolutionStatus =
  | "loading"
  | "resolved"
  | "temporarily-absent"
  | "not-found"
  | "error";

interface ResolvedWorkSnapshot {
  workId: string;
  garden: Garden;
  work: Work;
}

/** Whether two reads carry the same record, whichever objects hold it. */
function isSameRecord<T>(known: T, next: T): boolean {
  return known === next || replaceEqualDeep(known, next) === known;
}

export function useResolvedWorkDetail(workId: string | undefined) {
  const visibility = useWorkVisibility(DEFAULT_CHAIN_ID);
  const gardenPermissions = useGardenPermissions();
  const {
    activeGarden,
    activeGardenId,
    isError: gardenContextError,
    selectGarden,
  } = useAdminGardenContext();

  const {
    data: gardens = [],
    error: gardensError,
    isError: gardensQueryError,
    isFetching: gardensFetching,
    isLoading: gardensLoading,
  } = useGardens();
  const matchedGarden = useMemo(
    () =>
      workId
        ? (gardens.find((garden) =>
            garden.works?.some((candidateWork) => candidateWork.id === workId)
          ) ?? null)
        : null,
    [gardens, workId]
  );
  const gardenId = matchedGarden?.id ?? activeGardenId;
  const liveGarden =
    gardens.find((candidateGarden) => compareAddresses(candidateGarden.id, gardenId)) ??
    matchedGarden ??
    (activeGarden && compareAddresses(activeGarden.id, gardenId) ? activeGarden : null);

  const {
    error: worksError,
    isError: worksQueryError,
    isFetching: worksFetching,
    isLoading: worksLoading,
    works,
    unknownIds,
    readThisSession,
  } = useWorks(gardenId ?? "");
  const listedWork = works.find((candidateWork) => candidateWork.id === workId);
  // The list read holds the garden's newest page. Whatever it leaves out, or lists without its
  // decisions, is read on its own once the list settles.
  const listSaysStatus = Boolean(listedWork && !unknownIds?.has(listedWork.id));
  const [lastResolved, setLastResolved] = useState<ResolvedWorkSnapshot | null>(null);
  const direct = useDirectWorkRead({
    workId,
    gardenId,
    chainId: DEFAULT_CHAIN_ID,
    visibility: visibility.snapshot,
    known: lastResolved?.workId === workId ? lastResolved?.work : undefined,
    enabled: visibility.isReady && !listSaysStatus && !worksLoading && !worksFetching,
  });
  const candidateWork =
    (listSaysStatus ? undefined : direct.work) ??
    listedWork ??
    matchedGarden?.works?.find((candidateWork) => candidateWork.id === workId);
  const liveWork =
    candidateWork && visibility.isVisible(candidateWork.id) ? candidateWork : undefined;

  useEffect(() => {
    if (!workId || !liveGarden || !liveWork) {
      setLastResolved((current) => (current?.workId === workId ? current : null));
      return;
    }

    // Kept by content, not by object. A collection that hands back an equal
    // copy must not be stored again: the state update re-renders, the next copy
    // arrives, and the open detail never settles or closes.
    setLastResolved((current) =>
      current?.workId === workId &&
      isSameRecord(current.garden, liveGarden) &&
      isSameRecord(current.work, liveWork)
        ? current
        : { workId, garden: liveGarden, work: liveWork }
    );
  }, [liveGarden, liveWork, workId]);

  const retained =
    lastResolved && lastResolved.workId === workId && visibility.isVisible(lastResolved.work.id)
      ? lastResolved
      : null;
  const hasLiveRecord = Boolean(liveGarden && liveWork);
  const garden = hasLiveRecord ? liveGarden : (retained?.garden ?? null);
  const work = hasLiveRecord ? liveWork : retained?.work;
  const hasQueryError =
    gardenContextError ||
    gardensQueryError ||
    worksQueryError ||
    direct.isUnread ||
    (!visibility.isReady && !visibility.isLoading);
  const isSettling =
    gardensLoading ||
    gardensFetching ||
    (gardenId ? worksLoading || worksFetching : false) ||
    direct.isLoading ||
    (!visibility.isReady && visibility.isLoading);
  const resolutionStatus: WorkDetailResolutionStatus = hasLiveRecord
    ? "resolved"
    : retained
      ? "temporarily-absent"
      : hasQueryError
        ? "error"
        : isSettling
          ? "loading"
          : "not-found";

  const { data: actions = [] } = useActions(DEFAULT_CHAIN_ID);
  const action = useMemo(
    () => actions.find((candidateAction) => work && Number(candidateAction.id) === work.actionUID),
    [actions, work]
  );

  const canReview = garden ? gardenPermissions.canReviewGarden(garden) : false;
  const canApproveOrReject = garden
    ? gardenPermissions.isStewardOfGarden(garden) || gardenPermissions.isOwnerOfGarden(garden)
    : false;
  const isReviewed = work?.status === "approved" || work?.status === "rejected";
  // No decision is offered on a work whose status is not current. The list's word counts once this
  // session has read the garden and that read did not fail (a restored copy may be old, online or
  // off). A work the list cannot speak for, such as one newer work pushed out of it, waits for its
  // own read.
  const statusUnread = Boolean(
    work && (listSaysStatus ? worksQueryError || readThisSession === false : !direct.statusKnown)
  );

  useEffect(() => {
    if (matchedGarden && !compareAddresses(matchedGarden.id, activeGardenId)) {
      selectGarden(matchedGarden, { replace: true });
    }
  }, [activeGardenId, matchedGarden, selectGarden]);

  // Published work names its metadata by CID; work confirmed on this device carries it
  // inline. The shared reader takes both, so voice notes and documents show either way.
  const {
    metadata,
    status: metadataStatus,
    retryFetch: retryMetadata,
  } = useWorkMetadata(work?.metadata);
  const documents = useMemo(() => readPublishedWorkDocuments(metadata?.documents), [metadata]);

  return {
    garden,
    gardenId: garden?.id ?? gardenId,
    work,
    action,
    canReview,
    canApproveOrReject,
    isReviewed,
    statusUnread,
    metadata,
    audioNoteCids: metadata?.audioNoteCids,
    documents,
    /** Whether the metadata file, and so the voice notes and documents, has been read. */
    metadataStatus,
    retryMetadata,
    resolutionStatus,
    isLoading: resolutionStatus === "loading",
    isTemporarilyAbsent: resolutionStatus === "temporarily-absent",
    isNotFound: resolutionStatus === "not-found",
    isError: resolutionStatus === "error",
    error: visibility.error ?? gardensError ?? worksError ?? direct.error ?? null,
  };
}
