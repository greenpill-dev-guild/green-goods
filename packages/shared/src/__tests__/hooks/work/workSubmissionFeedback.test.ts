import { createIntl, createIntlCache } from "react-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginWorkSubmissionAttempt,
  pressedByCurrentAccount,
  recordWorkSubmissionFailure,
  recordWorkSubmissionOutcome,
  recordWorkSubmissionStart,
  showWorkSubmissionFailure,
} from "../../../hooks/work/workSubmissionFeedback";
import { createOfflineTxHash } from "../../../modules/job-queue/queue-policy";
import { WorkSendCancelledError } from "../../../modules/work/send-outcome";
import { UploadPolicyCancelledError } from "../../../modules/work/upload-policy";
import { WorkSubmissionError } from "../../../modules/work/wallet-submission/types";
import { ConnectionNeededError } from "../../../utils/errors/unsent-failures";
import { toastService, walletProgressToasts } from "../../../components/toast";
import { trackContractError } from "../../../modules/app/error-tracking";
import {
  trackWorkSubmissionCancelled,
  trackWorkSubmissionFailed,
  trackWorkSubmissionOffline,
  trackWorkSubmissionQueued,
  trackWorkSubmissionStarted,
  trackWorkSubmissionStopped,
  trackWorkSubmissionSuccess,
} from "../../../modules/app/analytics-events";
import { connectivityStore } from "../../../stores/connectivity";
import type { Address } from "../../../types/domain";

vi.mock("../../../components/toast", () => ({
  toastService: { info: vi.fn(), error: vi.fn() },
  walletProgressToasts: { dismiss: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../modules/app/error-tracking", () => ({
  trackContractError: vi.fn(),
  trackUploadError: vi.fn(),
}));
vi.mock("../../../modules/app/analytics-events", () => ({
  trackWorkSubmissionCancelled: vi.fn(),
  trackWorkSubmissionFailed: vi.fn(),
  trackWorkSubmissionOffline: vi.fn(),
  trackWorkSubmissionQueued: vi.fn(),
  trackWorkSubmissionStarted: vi.fn(),
  trackWorkSubmissionStopped: vi.fn(),
  trackWorkSubmissionSuccess: vi.fn(),
  trackWorkWalletRequestExpired: vi.fn(),
  trackWorkWalletRequestFailed: vi.fn(),
}));
// The account signed in now, whether or not analytics has connected, and how many times sign-in
// or sign-out has placed it: a test changes them to stand for an account switch or a sign-out.
const signedIn = vi.hoisted(() => ({
  account: `0x${"a".repeat(40)}` as string | null,
  generation: 0,
}));
vi.mock("../../../modules/app/telemetry-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../modules/app/telemetry-context")>()),
  getTelemetryAccount: () => signedIn.account,
  getTelemetryAccountGeneration: () => signedIn.generation,
}));

const context = {
  allowOfflineQueue: true,
  intl: createIntl(
    {
      locale: "en",
      messages: {
        "app.errors.blockchain.userRejected.message": "The request was declined.",
        "app.work.sendCancelled.title": "Upload cancelled",
        "app.work.sendCancelled.message": "Nothing was sent. Your work is saved in To Uploads.",
        "app.home.work.retryError": "Try again",
        "app.home.work.retryFailedMessage": "Work saved",
        "app.toast.queue.jobFailed.title": "Didn't send",
      },
    },
    createIntlCache()
  ),
  attemptId: "attempt-1",
  authMode: "passkey" as const,
  actionUID: 1,
  gardenAddress: "0x2222222222222222222222222222222222222222" as const,
  chainId: 42161,
  imageCount: 1,
  workSubmissionJourneyId: "test-journey",
};

describe("showWorkSubmissionFailure", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    "passkey",
    "wallet",
  ] as const)("explains a known %s cancellation without a contract error", (authMode) => {
    showWorkSubmissionFailure(new WorkSendCancelledError(), { ...context, authMode });
    expect(toastService.info).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Upload cancelled",
        message: expect.stringContaining("To Uploads"),
      })
    );
    // A decline is a cancellation, never a technical failure (PRD-1561).
    expect(trackWorkSubmissionCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "signature_declined", submissionPhase: "transaction" })
    );
    expect(trackWorkSubmissionFailed).not.toHaveBeenCalled();
    expect(trackContractError).not.toHaveBeenCalled();
    expect(toastService.error).not.toHaveBeenCalled();
    expect(walletProgressToasts.error).not.toHaveBeenCalled();
  });

  it("recognizes a wrapped wallet refusal but not an upload abort", () => {
    const refusal = Object.assign(new Error("Declined"), { code: 4001 });
    showWorkSubmissionFailure(
      new WorkSubmissionError("Wallet stopped", "transaction", undefined, refusal),
      { ...context, authMode: "wallet" }
    );
    expect(toastService.info).toHaveBeenCalledOnce();
    vi.clearAllMocks();
    showWorkSubmissionFailure(
      new WorkSubmissionError(
        "Upload stopped",
        "upload",
        undefined,
        new DOMException("Aborted", "AbortError")
      ),
      context
    );
    expect(toastService.info).not.toHaveBeenCalled();
    expect(toastService.error).toHaveBeenCalled();
  });

  it.each([
    [
      "wallet",
      new WorkSubmissionError(
        "Wallet stopped",
        "transaction",
        undefined,
        Object.assign(new Error("Declined"), { code: 4001 })
      ),
    ],
    ["passkey", new WorkSendCancelledError()],
  ] as const)("does not promise queued recovery for a declined %s send when offline admission is disabled", (authMode, error) => {
    showWorkSubmissionFailure(error, { ...context, authMode, allowOfflineQueue: false });
    expect(toastService.info).toHaveBeenCalledWith(
      expect.objectContaining({ message: "The request was declined." })
    );
  });

  const nothingSent = "Nothing was sent. Check your connection, then try again.";
  it.each([
    ["the refusal of a send without the queue", false, new ConnectionNeededError(), nothingSent],
    ["any offline failure without the queue", false, new Error("You are offline"), nothingSent],
    [
      "an offline failure the queue holds",
      true,
      new Error("You are offline"),
      expect.stringContaining("saved"),
    ],
  ])("says of %s only what a queue holds", (_case, allowOfflineQueue, error, message) => {
    showWorkSubmissionFailure(error, { ...context, allowOfflineQueue });
    expect(toastService.error).toHaveBeenCalledWith(expect.objectContaining({ message }));
  });

  it("never tells a passkey account to reconnect a wallet it does not have", () => {
    const sessionLost = new Error("Wallet session expired");
    showWorkSubmissionFailure(sessionLost, context);
    const [shown] = vi.mocked(toastService.error).mock.calls[0];
    // The failure has the app's one name for it, and its words never mention a wallet.
    expect(shown).toMatchObject({ title: "Didn't send", message: "Try again" });
    expect(`${shown.title} ${shown.message} ${shown.description ?? ""}`).not.toMatch(/wallet/i);

    vi.clearAllMocks();
    showWorkSubmissionFailure(sessionLost, { ...context, authMode: "wallet" });
    // A wallet account still gets the wallet's own advice.
    expect(walletProgressToasts.error).toHaveBeenCalledWith(
      expect.stringContaining("reconnect your wallet"),
      true
    );
  });

  it("keeps an unclassified failure out of the cancellation branch", () => {
    showWorkSubmissionFailure(new Error("Unknown send outcome"), context);
    expect(toastService.info).not.toHaveBeenCalled();
    expect(trackContractError).toHaveBeenCalled();
    expect(toastService.error).toHaveBeenCalled();
  });
});

// PRD-1495: every Submit ends on record, whoever is still looking at it.
const GARDEN = "0x2222222222222222222222222222222222222222" as const;
const ACCOUNT_A = `0x${"a".repeat(40)}`;
const ACCOUNT_B = `0x${"b".repeat(40)}`;

// The press's own session names its account, as the signed-in place does by default.
function press(journeyId = "test-journey", actionUID = 1, account = signedIn.account) {
  return beginWorkSubmissionAttempt(
    { journeyId, authMode: "passkey", actionUID, gardenAddress: GARDEN },
    account as Address | null
  );
}

describe("a Submit's attempt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signedIn.account = ACCOUNT_A;
    signedIn.generation = 0;
  });

  it("gets one id per press, and a press after it in the journey names it as its retry", () => {
    const first = press("journey-retry");
    const second = press("journey-retry");
    const elsewhere = press("journey-other");

    expect(second.attemptId).not.toBe(first.attemptId);
    expect(first.retryOfAttemptId).toBeUndefined();
    expect(second.retryOfAttemptId).toBe(first.attemptId);
    expect(elsewhere.retryOfAttemptId).toBeUndefined();

    // The Hub keeps one journey for a whole visit: another action there is a new Submit, and
    // another account's press is never a retry of this one.
    expect(press("journey-retry", 2).retryOfAttemptId).toBeUndefined();
    signedIn.account = ACCOUNT_B;
    expect(press("journey-retry").retryOfAttemptId).toBeUndefined();

    recordWorkSubmissionStart(second, { imageCount: 2 });
    expect(trackWorkSubmissionStarted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        attemptId: second.attemptId,
        retryOfAttemptId: first.attemptId,
        gardenAddress: GARDEN,
        actionUID: 1,
        imageCount: 2,
      })
    );
  });
});

describe("recording a Submit's ending", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signedIn.account = ACCOUNT_A;
    signedIn.generation = 0;
  });
  const options = { allowOfflineQueue: true };

  it("records a failure nobody is watching any more, with what its press was for, and shows nothing", () => {
    const attempt = press();
    recordWorkSubmissionFailure(new Error("Unknown send outcome"), options, attempt, {
      images: [new File(["x"], "photo.jpg")],
    });
    expect(trackWorkSubmissionFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptId: attempt.attemptId,
        actionUID: 1,
        gardenAddress: GARDEN,
        imageCount: 1,
        workSubmissionJourneyId: "test-journey",
      })
    );
    expect(trackContractError).toHaveBeenCalled();
    expect(toastService.error).not.toHaveBeenCalled();
    expect(walletProgressToasts.error).not.toHaveBeenCalled();
  });

  it("never lets a record that fails reach the Submit it records", () => {
    const broken = () => {
      throw new Error("record failed");
    };
    const attempt = press();
    // Each throw is set just before its call, so a failure here cannot leak into the next test.
    vi.mocked(trackWorkSubmissionCancelled).mockImplementationOnce(broken);
    const terms = new UploadPolicyCancelledError();
    expect(() =>
      recordWorkSubmissionFailure(terms, options, attempt, { images: [] })
    ).not.toThrow();
    vi.mocked(trackWorkSubmissionSuccess).mockImplementationOnce(broken);
    expect(() => recordWorkSubmissionOutcome(attempt, undefined, "0xsent")).not.toThrow();
    expect(trackWorkSubmissionCancelled).toHaveBeenCalledOnce();
    expect(trackWorkSubmissionSuccess).toHaveBeenCalledOnce();
  });

  it.each([
    ["a declined Terms prompt", new UploadPolicyCancelledError(), "terms_declined"],
    [
      "accepted Terms in a flow the person then left",
      new UploadPolicyCancelledError("flow-left"),
      "flow_left",
    ],
  ])("records %s as a Submit the person cancelled, not a failure", (_case, stopped, reason) => {
    recordWorkSubmissionFailure(stopped, options, press(), { images: [] });
    expect(trackWorkSubmissionCancelled).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason, submissionPhase: "review" })
    );
    expect(trackWorkSubmissionFailed).not.toHaveBeenCalled();
    expect(trackContractError).not.toHaveBeenCalled();
  });

  it("records a stop before admission, such as a take-up that did not go, as stopped: not a failure or a cancel", () => {
    const stopped = new UploadPolicyCancelledError("before-admission");
    recordWorkSubmissionFailure(stopped, options, press(), { images: [] });
    expect(trackWorkSubmissionStopped).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "before_admission", submissionPhase: "review" })
    );
    expect(trackWorkSubmissionFailed).not.toHaveBeenCalled();
    expect(trackWorkSubmissionCancelled).not.toHaveBeenCalled();
  });

  it("records a Submit's ending only under the account its press was made under, analytics connected or not", () => {
    const sent = {
      kind: "direct",
      txHash: `0x${"ef".repeat(32)}`,
      sponsored: false,
      clientWorkId: "work-2",
    } as const;

    // The account changed while the Submit was still out: its ending is not recorded at all.
    const switched = press("switched");
    signedIn.account = ACCOUNT_B;
    recordWorkSubmissionOutcome(switched, sent, sent.txHash);
    recordWorkSubmissionFailure(new Error("late"), options, switched, { images: [] });
    expect(trackWorkSubmissionSuccess).not.toHaveBeenCalled();
    expect(trackWorkSubmissionFailed).not.toHaveBeenCalled();

    // The same account: recorded. The check reads the account signed in, not analytics'
    // own id, so a press made before analytics connected is held to it too.
    const same = press("same");
    recordWorkSubmissionOutcome(same, sent, sent.txHash);
    expect(trackWorkSubmissionSuccess).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ attemptId: same.attemptId })
    );
  });

  it("holds a press made before sign-in placed the account to the account that pressed", () => {
    // Auth is not ready yet: nothing is placed, but the press's session already has its account.
    signedIn.account = null;
    const early = press("early", 1, ACCOUNT_A);
    expect(pressedByCurrentAccount(early)).toBe(true);

    signedIn.account = ACCOUNT_A;
    signedIn.generation += 1;
    expect(pressedByCurrentAccount(early)).toBe(true);
    signedIn.account = ACCOUNT_B;
    signedIn.generation += 1;
    expect(pressedByCurrentAccount(early)).toBe(false);
  });

  it("holds a Submit's ending back once the account that pressed signed out", () => {
    const sent = {
      kind: "direct",
      txHash: `0x${"ef".repeat(32)}`,
      sponsored: false,
      clientWorkId: "work-3",
    } as const;
    const pressed = press("signed-out");
    // Signing out empties the place; the next person to sign in would inherit the record.
    signedIn.account = null;
    signedIn.generation += 1;
    expect(pressedByCurrentAccount(pressed)).toBe(false);
    recordWorkSubmissionOutcome(pressed, sent, sent.txHash);
    expect(trackWorkSubmissionSuccess).not.toHaveBeenCalled();
  });

  it("starts new work, not a retry, once the press before it went out", () => {
    const sent = {
      kind: "direct",
      txHash: `0x${"ef".repeat(32)}`,
      sponsored: false,
      clientWorkId: "work-4",
    } as const;
    // The Hub keeps one journey for the visit: Submit Another on the same action is new work.
    const first = press("hub-visit");
    recordWorkSubmissionOutcome(first, sent, sent.txHash);
    const next = press("hub-visit");
    expect(next.retryOfAttemptId).toBeUndefined();

    // A press that failed is still the one the next press retries.
    recordWorkSubmissionFailure(new Error("Unknown send outcome"), options, next, { images: [] });
    expect(press("hub-visit").retryOfAttemptId).toBe(next.attemptId);
  });

  it("records a send whose check has not answered as awaiting confirmation, never as a success", () => {
    const awaiting = {
      kind: "awaiting-confirmation",
      reason: "connection-unconfirmed",
      txHash: `0x${"ab".repeat(32)}`,
      sponsored: true,
      jobId: "job-1",
      clientWorkId: "work-1",
    } as const;
    recordWorkSubmissionOutcome(press(), awaiting, awaiting.txHash);
    expect(trackWorkSubmissionQueued).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: "awaiting-confirmation", reason: "connection-unconfirmed" })
    );
    expect(trackWorkSubmissionSuccess).not.toHaveBeenCalled();
  });

  it("records work saved for later as saved, not as a success, and says why it was not sent", () => {
    const queued = {
      kind: "queued",
      txHash: createOfflineTxHash("job-1"),
      sponsored: false,
      jobId: "job-1",
      clientWorkId: "work-1",
    } as const;
    const attempt = press();
    const online = vi.spyOn(connectivityStore, "getSnapshot");
    try {
      online.mockReturnValue(false);
      recordWorkSubmissionOutcome(attempt, queued, queued.txHash);
      online.mockReturnValue(true);
      recordWorkSubmissionOutcome(attempt, queued, queued.txHash);
      const unconfirmed = { ...queued, reason: "connection-unconfirmed" } as const;
      recordWorkSubmissionOutcome(attempt, unconfirmed, queued.txHash);
    } finally {
      online.mockRestore();
    }
    expect(vi.mocked(trackWorkSubmissionOffline).mock.calls.map(([saved]) => saved.reason)).toEqual(
      ["offline", "not-sent", "connection-unconfirmed"]
    );
    expect(trackWorkSubmissionSuccess).not.toHaveBeenCalled();

    // Only a send that reached the chain is a success.
    const sent = {
      kind: "direct",
      txHash: `0x${"cd".repeat(32)}`,
      sponsored: false,
      clientWorkId: "work-1",
    } as const;
    recordWorkSubmissionOutcome(attempt, sent, sent.txHash);
    expect(trackWorkSubmissionSuccess).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ wasOffline: false, submissionPhase: "success" })
    );
  });
});
