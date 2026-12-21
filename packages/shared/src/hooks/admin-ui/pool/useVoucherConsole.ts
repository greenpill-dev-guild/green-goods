/**
 * useVoucherConsole Hook
 *
 * The voucher bookings beside a garden's pool console (PRD-1297 surface 6), published through the
 * `usePoolConsoleController` leaf: what the console reads, the clock its acceptance checks run on,
 * and the issuer's reviewed Safe transaction files.
 *
 * @module hooks/admin-ui/pool/useVoucherConsole
 */

import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useIntl } from "react-intl";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import { getCommitmentDetail } from "../../../modules/commitment-pooling/data-commitments";
import type { CommitmentReadModel } from "../../../modules/commitment-pooling/types-core";
import {
  clearVisitReport,
  queuedVisitReport,
  ReportAddedNotSent,
  visitReportEvidenceId,
} from "../../../modules/commitment-pooling/visit-report-jobs";
import {
  UNAVAILABLE_VOUCHER_CONSOLE,
  type VoucherBooking,
  type VoucherConsoleSnapshot,
  type VoucherVisitReportEntry,
} from "../../../modules/commitment-pooling/voucher-console";
import {
  prepareVoucherAllowanceSafeFile,
  prepareVoucherSafeFile,
  readLiveVoucherConsole,
  type VoucherSafeFile,
} from "../../../modules/commitment-pooling/voucher-console-live";
import { prepareStandingApprovalSafeFile } from "../../../modules/commitment-pooling/voucher-standing-approval";
import { voucherVisitReportRecord } from "../../../modules/commitment-pooling/voucher-visit-report";
import { jobQueue } from "../../../modules/job-queue/default-instance";
import { claimActKey } from "../../../modules/transactions/act-phase";
import type { Address } from "../../../types/domain";
import { createMutationErrorHandler } from "../../../utils/errors/mutation-error-handler";
import {
  type CommitmentSendReport,
  useCommitmentJobs,
} from "../../commitment-pooling/useCommitmentJobs";
import { useExpiryClock } from "../../commitment-pooling/useExpiryClock";
import { useUploadPolicy } from "../../work/useUploadPolicy";
import type { VoucherConsoleActs, VoucherConsoleView } from "./controller.types";
import { useVoucherStandingApprovals } from "./useVoucherStandingApprovals";

/**
 * The voucher console's clock ticks past its asks' deadlines; never at a promise's due date.
 */
const NO_PROMISES: readonly CommitmentReadModel[] = [];
const NO_CYCLE_ENDS: ReadonlyMap<string, bigint | null> = new Map();

/** Downloaded proposals never change observed approval, custody or final delivery. */
function downloadSafeFile(file: VoucherSafeFile) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(file, null, 2)], { type: "application/json" })
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `voucher-${file.meta.createdFromSafeAddress}-${file.createdAt}.json`;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** Thrown on transient voucher read errors so TanStack Query retries and keeps prior good data. */
class VoucherConsoleTransientError extends Error {
  readonly snapshot: VoucherConsoleSnapshot;
  constructor(snapshot: VoucherConsoleSnapshot) {
    super(`Voucher console temporarily unavailable (${snapshot.reason ?? "unknown"})`);
    this.name = "VoucherConsoleTransientError";
    this.snapshot = snapshot;
  }
}

/** Canonical voucher reads and reviewed Safe files; execution remains with the Safe signers. */
export function useVoucherConsole(input: {
  chainId: number;
  garden: Address;
  /** Pause background refreshes while a modal overlays the Promises tab. */
  paused?: boolean;
}): VoucherConsoleView {
  const { chainId, garden, paused = false } = input;
  const { formatMessage, locale } = useIntl();
  // Report Visit is the promise's Add and Send, from the steward's own account on the pool's chain.
  const jobs = useCommitmentJobs({ chainId, execution: "foreground" });
  const { request: requestUploadPolicy, prompt: uploadPolicy } = useUploadPolicy(
    jobs.viewer,
    locale
  );
  const { enqueue, sendQueued, viewer } = jobs;
  const reportVisit = useCallback(
    async (booking: VoucherBooking, entry?: VoucherVisitReportEntry) => {
      const visit = booking.service.kind === "visit" ? booking.service : null;
      if (!visit) throw new Error("Only a hub day's visit is reported");
      if (visit.sent) throw new Error("This visit was already sent for confirmation");
      if (!viewer) throw new Error("Sign in before reporting a visit");
      const { commitmentId } = booking;
      const queued = () => queuedVisitReport(jobQueue, viewer, chainId, commitmentId);
      // Sends the queued send for confirmation; anything short of landing is not done.
      const send = async (jobId: string) => {
        let outcome: "landed" | "queued";
        try {
          // `sendQueued` sets its outcome in a callback, so its inferred type loses "landed".
          outcome = (await sendQueued({ jobId, commitmentId })) as "landed" | "queued";
        } catch (error) {
          throw new ReportAddedNotSent("failed", { cause: error });
        }
        if (outcome !== "landed") throw new ReportAddedNotSent("queued");
      };
      // A report already on the promise whose send didn't go: send that, nothing more. The send
      // Add and Send queued is the one to resend; a second one for the promise would be refused.
      if (visit.report) {
        const { send: waiting } = await queued();
        if (waiting) return send(waiting.id);
        let landed = false;
        await enqueue({
          act: "sendForConfirmation",
          commitmentId,
          gardenAddress: garden,
          report: (event) => {
            if (event.stage === "landed") landed = true;
          },
        });
        if (!landed) throw new ReportAddedNotSent("queued");
        return;
      }
      if (!entry) throw new Error("Enter the visit's report first");
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const visitRecord = voucherVisitReportRecord(entry, visit.hours, today);
      // The report credits the promise's lead provider, a service offer's only contributor.
      const promise = await getCommitmentDetail(chainId, commitmentId);
      const provider = promise?.commitment.leadProvider ?? promise?.commitment.creator ?? null;
      if (!provider) throw new Error("The visit's promise can't be read; try again");
      // An earlier press whose proof never went (declined, failed, or left from another visit)
      // holds this report's identity: it is replaced by this one, unless some of it may land.
      if (!(await clearVisitReport(jobQueue, await queued())))
        throw new Error("An earlier report of this visit is still on its way; check back shortly");
      const uploadConsent = await requestUploadPolicy();
      let sendJobId: string | null = null;
      let proof: CommitmentSendReport["stage"] | null = null;
      try {
        await enqueue({
          act: "evidence",
          sendToo: true,
          payload: {
            clientEvidenceId: visitReportEvidenceId(chainId, commitmentId),
            commitmentId,
            gardenAddress: garden,
            creditedContributors: [provider],
            uploadConsent,
            visit: visitRecord,
            ...(entry.note?.trim() ? { note: entry.note.trim() } : {}),
            ...(entry.photos.length > 0 ? { media: [...entry.photos] } : {}),
          },
          report: (event) => {
            if (event.stage === "admitted") sendJobId = event.followUpJobId ?? null;
            else proof = event.stage;
          },
        });
      } finally {
        // Anything short of landing leaves nothing behind for the next press to trip over.
        if (proof !== "landed") await clearVisitReport(jobQueue, await queued()).catch(() => false);
      }
      if (proof !== "landed") throw new Error("The visit's report wasn't added");
      // Add and Send is one request only from a passkey account (kernel 0.3.3 on Arbitrum,
      // `batch-enablement.ts`); there the send went with the proof and is no longer queued. A
      // wallet steward signs twice, so its send goes here: a normal path, not only a recovery.
      const waiting = (await queued()).send;
      if (waiting) return send(waiting.id);
      if (!sendJobId) throw new ReportAddedNotSent("not-queued");
    },
    [chainId, enqueue, garden, requestUploadPolicy, sendQueued, viewer]
  );
  const query = useQuery({
    queryKey: commitmentPoolingKeys.voucherConsole(chainId, garden),
    queryFn: async () => {
      const next = await readLiveVoucherConsole({ chainId, garden });
      // Transient index/chain failures throw so TanStack Query retries automatically and keeps
      // any previously observed snapshot intact instead of flashing "unavailable" until the next tick.
      // Unsupported chains (`reason === undefined`) and `route-changed` settle immediately.
      if (next.status === "unavailable" && next.reason && next.reason !== "route-changed") {
        throw new VoucherConsoleTransientError(next);
      }
      return next;
    },
    enabled: !paused,
    staleTime: (query) =>
      query.state.data?.evidence === "local-rehearsal" ? Number.POSITIVE_INFINITY : 15_000,
    refetchInterval: (query) =>
      paused || query.state.data?.evidence === "local-rehearsal" ? false : 30_000,
    refetchOnWindowFocus: paused ? false : undefined,
    refetchOnReconnect: paused ? false : undefined,
    retry: (failureCount, error) =>
      error instanceof VoucherConsoleTransientError && failureCount < 2,
    retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 4_000),
  });
  const snapshot =
    query.data ??
    (query.error instanceof VoucherConsoleTransientError
      ? query.error.snapshot
      : UNAVAILABLE_VOUCHER_CONSOLE);
  // Acceptance deadlines are in source time, the pool's chain, whose clock ticks past each one.
  // Hub days are undated passes: a visit's report is due once its booking starts, with no clock.
  const deadlines = useMemo(
    () => snapshot.asks.flatMap((ask) => (ask.setup ? [BigInt(ask.setup.acceptBy)] : [])),
    [snapshot.asks]
  );
  const standingApprovalFor = useVoucherStandingApprovals({
    chainId,
    garden,
    asks: snapshot.asks,
    paused,
  });
  const clock = useExpiryClock({
    chainId,
    commitments: NO_PROMISES,
    cycleEndTimes: NO_CYCLE_ENDS,
    deadlines,
  });
  const lookups = useMemo(() => {
    const asks = new Map(
      snapshot.asks.map((ask) => [claimActKey(ask.commitmentId, ask.buyer), ask] as const)
    );
    const bookings = new Map(
      snapshot.bookings.map((booking) => [booking.commitmentId.toString(), booking] as const)
    );
    return {
      askFor: (commitmentId: bigint, buyer: Address) => asks.get(claimActKey(commitmentId, buyer)),
      bookingFor: (commitmentId: bigint) => bookings.get(commitmentId.toString()),
    };
  }, [snapshot]);
  const acts = useMemo((): VoucherConsoleActs => {
    // Retry Transfer is one tap from its row, with no dialog to say it failed: the shared toast
    // does, in the steward's language.
    const reportRetryError = createMutationErrorHandler({
      source: "useVoucherConsole",
      toastContext: "voucher transfer",
      formatMessage,
      getFallbackTitle: () =>
        formatMessage({
          id: "hub.garden.pool.voucher.retry.failedTitle",
          defaultMessage: "The transfer wasn’t retried",
        }),
      getFallbackMessage: () =>
        formatMessage({
          id: "hub.garden.pool.voucher.retry.failedBody",
          defaultMessage: "Nothing changed. You can retry the same transfer.",
        }),
    });
    return {
      // One approval covers the offer's bookings up to its capacity (PRD-1598).
      approveOffer: async (ask, terms) =>
        downloadSafeFile(await prepareStandingApprovalSafeFile({ chainId, garden }, ask, terms)),
      proposeReturn: async (booking, ceiling) =>
        downloadSafeFile(
          await prepareVoucherSafeFile({ chainId, garden }, { kind: "return", booking, ceiling })
        ),
      reportVisit,
      // Prepared only within the issuer's published ceiling; the reserve is read again first.
      raiseAllowance: async (reserve, allowance) =>
        downloadSafeFile(
          await prepareVoucherAllowanceSafeFile({ chainId, garden }, reserve, allowance)
        ),
      // A failed retry leaves its row as it was, to try again; the toast says it failed.
      retryTransfer: async (booking) => {
        try {
          downloadSafeFile(
            await prepareVoucherSafeFile({ chainId, garden }, { kind: "retry", booking })
          );
        } catch (error) {
          reportRetryError(error, {
            gardenAddress: garden,
            metadata: { act: "retryTransfer", commitmentId: booking.commitmentId.toString() },
          });
        }
      },
    };
  }, [chainId, formatMessage, garden, reportVisit]);
  return {
    snapshot,
    isLoading: query.isLoading,
    refreshFailed: Boolean(query.data) && query.isError,
    // The chain's time, never before the read's own: a deadline passes between reads too.
    now: Math.max(snapshot.observedAt, Number(clock)),
    ...lookups,
    standingApprovalFor,
    acts,
    uploadPolicy,
  };
}
