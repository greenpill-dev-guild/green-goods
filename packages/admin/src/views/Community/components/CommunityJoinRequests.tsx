import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import {
  useGardenJoinRequestAvailability,
  useGardenJoinRequests,
  useStewardReadGrant,
} from "@green-goods/shared/hooks/garden/useGardenJoinRequests";
import { useAsyncEffect } from "@green-goods/shared/hooks/utils/useAsyncEffect";
import { useGardenOperations } from "@green-goods/shared/hooks/garden/useGardenOperations";
import {
  gardenJoinRequestErrorMessage,
  welcomeGardenJoinRequest,
} from "@green-goods/shared/modules/garden-join-requests";
import {
  GARDEN_JOIN_REQUEST_REASON_MAX_LENGTH,
  type GardenJoinRequestCountGrant,
  type GardenJoinRequestKind,
  type GardenJoinRequestQueueItem,
} from "@green-goods/shared/public-contracts/join-requests";
import type { Address } from "@green-goods/shared/types/domain";
import { formatEnsNameForDisplay } from "@green-goods/shared/utils/app/text";
import { isCancelledTxError } from "@green-goods/shared/utils/errors/tx-error-classifier";
import { RiCheckLine, RiCloseLine, RiInbox2Line } from "@remixicon/react";
import { Fragment, useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import { AdminReasonDialog } from "@/components/AdminReasonDialog";
import { EnsAddressText } from "@/components/EnsAddressText";

type JoinRequestsReadHandler = (kind: GardenJoinRequestKind, waiting: number) => void;
type CountGrantHandler = (grant: GardenJoinRequestCountGrant) => void;

function requesterInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return displayName.trim().slice(0, 2).toUpperCase() || "?";
}

export function CommunityJoinRequests({
  gardenAddress,
  onRead,
  onCountGrant,
}: {
  gardenAddress: Address;
  /** Told how many wait in a queue after each read, for the Members tab's badge (DL-134). */
  onRead: JoinRequestsReadHandler;
  /** Handed the grant a signed read returns, so the badge can read the count on arrival. */
  onCountGrant: CountGrantHandler;
}) {
  // Keyed by garden: one garden's check never stands for another garden's queue.
  return (
    <Fragment key={gardenAddress}>
      <CommunityJoinRequestQueue
        gardenAddress={gardenAddress}
        kind="garden_membership"
        onRead={onRead}
        onCountGrant={onCountGrant}
      />
      <CommunityJoinRequestQueue
        gardenAddress={gardenAddress}
        kind="steward_access"
        onRead={onRead}
        onCountGrant={onCountGrant}
      />
    </Fragment>
  );
}

function CommunityJoinRequestQueue({
  gardenAddress,
  kind,
  onRead,
  onCountGrant,
}: {
  gardenAddress: Address;
  kind: GardenJoinRequestKind;
  onRead: JoinRequestsReadHandler;
  onCountGrant: CountGrantHandler;
}) {
  const { formatDate, formatMessage } = useIntl();
  const stewardRequest = kind === "steward_access";
  const isAvailable = useGardenJoinRequestAvailability(kind);
  const join = useGardenJoinRequests(gardenAddress, { kind });
  const stewardGrant = useStewardReadGrant();
  const queue = join.queue.filter((request) => (request.kind ?? "garden_membership") === kind);
  const operations = useGardenOperations(gardenAddress);
  const [loaded, setLoaded] = useState(false);
  const [activeId, setActiveId] = useState<string>();
  const [declining, setDeclining] = useState<GardenJoinRequestQueueItem>();
  const [declineError, setDeclineError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [localError, setLocalError] = useState<string>();
  const error = join.queueState.error ?? join.mutationState.error;
  const waiting = queue.length;

  // Only a finished read can say how many wait. With another page left to load,
  // this is how many the steward has seen so far.
  useEffect(() => {
    if (loaded) onRead(kind, waiting);
  }, [kind, loaded, onRead, waiting]);

  async function load(cursor?: string) {
    await join
      .loadQueue({ cursor, append: Boolean(cursor) })
      .then((response) => {
        if (!response) return;
        setLoaded(true);
        if (response.countGrant) onCountGrant(response.countGrant);
      })
      .catch(() => undefined);
  }

  // With a usable grant, read. Without one (declined, lapsed or refused), renew the one
  // account-wide grant rather than signing for this garden alone. A queue already on screen is
  // read again once the grant arrives; an unread one is read by the effect below.
  async function readOrRenew() {
    if (stewardGrant.hasGrant) return load();
    const renewed = await stewardGrant.request();
    if (renewed && loaded) await load();
  }

  // The steward signed once at Hub sign-in (PRD-1694), so who is asking shows as the page opens.
  // Without that grant nothing is read here until the steward asks. The page reads on its own
  // once per garden, queue and grant: a refused or failed read waits for the steward's button.
  const autoReadKey =
    isAvailable && stewardGrant.grantExpiresAt !== undefined
      ? `${gardenAddress.toLowerCase()}:${kind}:${stewardGrant.grantExpiresAt}`
      : null;
  const autoReadTried = useRef<string | null>(null);
  // The latest read and handler, so a new function identity never restarts or drops the read.
  const latest = useRef({ loadQueue: join.loadQueue, onCountGrant });
  latest.current = { loadQueue: join.loadQueue, onCountGrant };
  useAsyncEffect(
    async ({ isMounted }) => {
      if (!autoReadKey || loaded || autoReadTried.current === autoReadKey) return;
      autoReadTried.current = autoReadKey;
      const response = await latest.current.loadQueue({ allowSignature: false }).catch(() => null);
      // Unmounted, or another garden, queue or grant since: this answer is not theirs.
      if (!isMounted() || !response) return;
      setLoaded(true);
      if (response.countGrant) latest.current.onCountGrant(response.countGrant);
    },
    [autoReadKey, loaded]
  );

  async function welcome(request: GardenJoinRequestQueueItem) {
    setActiveId(request.id);
    setNotice(undefined);
    setLocalError(undefined);
    try {
      const resolution = await welcomeGardenJoinRequest({
        request,
        assignRole: stewardRequest ? operations.addSteward : operations.addGardener,
        resolveRequest: join.resolveRequest,
        failureMessage: formatMessage({
          id: stewardRequest
            ? "hub.community.stewardRequests.assignFailed"
            : "app.garden.joinQueue.membershipAddFailed",
        }),
      });
      const pendingRole = stewardRequest
        ? resolution.pendingOnchainRole === true
        : resolution.pendingOnchainMembership;
      setNotice(
        formatMessage({
          id: stewardRequest
            ? pendingRole
              ? "hub.community.stewardRequests.pending"
              : "hub.community.stewardRequests.confirmed"
            : pendingRole
              ? "hub.community.joinRequests.membershipPending"
              : "hub.community.joinRequests.welcomed",
        })
      );
    } catch (caught) {
      // Declining the signature is a choice, not a failure; the request stays in the queue.
      if (isCancelledTxError(caught)) return;
      setLocalError(
        caught instanceof Error
          ? caught.message
          : formatMessage({ id: "hub.community.joinRequests.updateFailed" })
      );
    } finally {
      setActiveId(undefined);
    }
  }

  async function decline(reason: string) {
    if (!declining) return;
    setActiveId(declining.id);
    setNotice(undefined);
    setLocalError(undefined);
    try {
      await join.resolveRequest(declining.id, {
        action: "decline",
        expectedRevision: declining.revision,
        reason,
      });
      setDeclineError(undefined);
      setDeclining(undefined);
      setNotice(formatMessage({ id: "hub.community.joinRequests.declined" }));
    } finally {
      setActiveId(undefined);
    }
  }

  if (!isAvailable) return null;

  return (
    <>
      <AdminCard
        variant="elevated"
        className="@container space-y-4"
        data-testid={stewardRequest ? "community-steward-requests" : "community-join-requests"}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <AdminCardTitle>
              {formatMessage({
                id: stewardRequest
                  ? "hub.community.stewardRequests.title"
                  : "hub.community.joinRequests.title",
              })}
            </AdminCardTitle>
            <p className="mt-1 type-body text-text-sub">
              {formatMessage({
                id: stewardRequest
                  ? "hub.community.stewardRequests.description"
                  : "hub.community.joinRequests.description",
              })}
            </p>
            {stewardRequest ? null : (
              <p className="mt-1 type-meta text-text-sub">
                {formatMessage({ id: "hub.community.joinRequests.countNotice" })}
              </p>
            )}
          </div>
          {/* With the grant from Hub sign-in this reads, or reads again, with no signature. Without
              it (the signature was declined or lapsed) it asks for that same one signature, and
              the queue reads once the grant arrives. */}
          <Button
            type="button"
            className="ml-auto"
            emphasis="secondary"
            size="compact"
            loading={join.queueState.isLoading || stewardGrant.isRequesting}
            onClick={() => void readOrRenew()}
          >
            {formatMessage({
              id: loaded ? "app.common.refresh" : "hub.community.joinRequests.load",
            })}
          </Button>
        </div>

        <div aria-live="polite" className="space-y-2">
          {notice ? <Alert variant="success">{notice}</Alert> : null}
          {/* The sign-in or renewal grant could not be kept (a declined signature is no failure):
              the button asks again. */}
          {stewardGrant.error && !isCancelledTxError(stewardGrant.error) ? (
            <Alert variant="error">
              {formatMessage(gardenJoinRequestErrorMessage(stewardGrant.error))}
            </Alert>
          ) : null}
          {join.rateLimitedRecently ? (
            <Alert variant="warning">
              {formatMessage({ id: "app.garden.joinQueue.rateLimitedNotice" })}
            </Alert>
          ) : null}
          {error || localError ? (
            <Alert variant="error">
              {error ? formatMessage(gardenJoinRequestErrorMessage(error)) : localError}
              {localError ? (
                <p className="mt-2">
                  {formatMessage({ id: "hub.community.joinRequests.assignmentRecovery" })}
                </p>
              ) : null}
            </Alert>
          ) : null}
        </div>

        {loaded && queue.length === 0 && !join.queueState.isLoading ? (
          <EmptyState
            placement="list"
            icon={<RiInbox2Line />}
            title={formatMessage({
              id: stewardRequest
                ? "hub.community.stewardRequests.empty"
                : "hub.community.joinRequests.empty",
            })}
          />
        ) : null}

        {queue.length > 0 ? (
          <div className="flex flex-col gap-2">
            {queue.map((request) => {
              const displayName =
                formatEnsNameForDisplay(request.displayName) ?? request.displayName;
              return (
                <AdminCard
                  key={request.id}
                  role="article"
                  variant="filled"
                  density="compact"
                  className="flex flex-col gap-3"
                >
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bg-white type-label-sm font-semibold text-text-strong"
                    >
                      {requesterInitials(displayName)}
                    </span>
                    <div className="min-w-0 flex-1">
                      {/* A request sent under a Green Goods name reads as the username alone. */}
                      <h4
                        className="truncate type-body font-semibold text-text-strong"
                        title={displayName}
                      >
                        {displayName}
                      </h4>
                      <EnsAddressText address={request.accountAddress} />
                      <time
                        dateTime={request.requestedAt}
                        className="mt-0.5 block type-meta text-text-sub"
                      >
                        {formatMessage(
                          { id: "hub.community.joinRequests.requestedAt" },
                          {
                            date: formatDate(new Date(request.requestedAt), {
                              dateStyle: "medium",
                              timeStyle: "short",
                            }),
                          }
                        )}
                      </time>
                    </div>
                  </div>
                  {request.note ? (
                    <p className="whitespace-pre-wrap type-body text-text-strong">{request.note}</p>
                  ) : null}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      emphasis="secondary"
                      size="sm"
                      className="flex-1"
                      leadingIcon={<RiCloseLine className="h-4 w-4" aria-hidden="true" />}
                      disabled={Boolean(activeId)}
                      onClick={() => {
                        setDeclineError(undefined);
                        setDeclining(request);
                      }}
                    >
                      {formatMessage({ id: "hub.community.joinRequests.decline" })}
                    </Button>
                    <Button
                      type="button"
                      emphasis="primary"
                      size="sm"
                      className="flex-1"
                      leadingIcon={<RiCheckLine className="h-4 w-4" aria-hidden="true" />}
                      loading={activeId === request.id || operations.isLoading}
                      onClick={() => void welcome(request)}
                    >
                      {formatMessage({
                        id: stewardRequest
                          ? "hub.community.stewardRequests.approve"
                          : "hub.community.joinRequests.welcome",
                      })}
                    </Button>
                  </div>
                </AdminCard>
              );
            })}
          </div>
        ) : null}

        {join.nextCursor ? (
          <Button
            type="button"
            emphasis="tertiary"
            size="compact"
            loading={join.queueState.isLoading}
            onClick={() => void load(join.nextCursor)}
          >
            {formatMessage({ id: "app.common.loadMore" })}
          </Button>
        ) : null}
      </AdminCard>

      <AdminReasonDialog
        isOpen={Boolean(declining)}
        onClose={() => {
          setDeclineError(undefined);
          setDeclining(undefined);
        }}
        onConfirm={decline}
        onError={(caught) => {
          if (isCancelledTxError(caught)) return;
          setDeclineError(
            caught instanceof Error
              ? caught.message
              : formatMessage({ id: "hub.community.joinRequests.updateFailed" })
          );
        }}
        title={formatMessage({
          id: stewardRequest
            ? "hub.community.stewardRequests.declineTitle"
            : "hub.community.joinRequests.declineTitle",
        })}
        description={formatMessage(
          { id: "hub.community.joinRequests.declineDescription" },
          { name: formatEnsNameForDisplay(declining?.displayName) ?? "" }
        )}
        confirmLabel={formatMessage({ id: "hub.community.joinRequests.confirmDecline" })}
        reasonLabel={formatMessage({ id: "hub.community.joinRequests.reason" })}
        maxReasonLength={GARDEN_JOIN_REQUEST_REASON_MAX_LENGTH}
        variant="danger"
        tone="community"
        isLoading={Boolean(activeId)}
      >
        {declineError ? <Alert variant="error">{declineError}</Alert> : null}
      </AdminReasonDialog>
    </>
  );
}
