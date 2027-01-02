/**
 * @vitest-environment happy-dom
 */

import type { Address, Work } from "@green-goods/shared/types/domain";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reviewFormState } from "@/views/Garden/WorkDetail/helpers";
import { ReviewForm } from "@/views/Garden/WorkDetail/ReviewForm";
import { renderWithProviders as render } from "../test-utils";

const {
  mockApprovalMutation,
  mockPrimaryAddress,
  mockProtocolName,
  mockParseAndFormatError,
  mockReviewBatch,
  mockToastError,
  mockUploadFile,
  mockUploadJSON,
} = vi.hoisted(() => ({
  mockApprovalMutation: {
    mutateAsync: vi.fn(),
  },
  mockReviewBatch: {
    available: false,
    isSending: false,
    isSettlingHold: false,
    holdFeedback: null as null | Record<string, unknown>,
    reviewFor: vi.fn(),
    isHeld: vi.fn(),
    stage: vi.fn(),
    unstage: vi.fn(),
  },
  mockUploadFile: vi.fn(),
  mockUploadJSON: vi.fn(),
  mockPrimaryAddress: vi.fn(),
  mockProtocolName: vi.fn(),
  mockParseAndFormatError: vi.fn(),
  mockToastError: vi.fn(),
}));

vi.mock("@green-goods/shared/hooks/hub-ui/useAdminUploadPolicy", () => ({
  useAdminUploadPolicy: () => async () => true,
}));

vi.mock("@green-goods/shared/components/Audio/AudioRecorder", () => ({
  AudioRecorder: ({ onRecordingComplete }: { onRecordingComplete: (file: File) => void }) => (
    <button
      type="button"
      data-testid="audio-recorder"
      onClick={() => onRecordingComplete(new File(["note"], "note.webm"))}
    >
      Record a note
    </button>
  ),
}));

vi.mock("@green-goods/shared/components/ErrorBoundary/ErrorBoundary", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@green-goods/shared/components/Form/ControlPrimitives", () => ({
  Textarea: ({
    surface: _surface,
    ...props
  }: React.ComponentProps<"textarea"> & { surface?: string }) => <textarea {...props} />,
  TextInput: ({
    surface: _surface,
    ...props
  }: React.ComponentProps<"input"> & { surface?: string }) => <input {...props} />,
  NativeSelect: ({
    surface: _surface,
    ...props
  }: React.ComponentProps<"select"> & { surface?: string }) => <select {...props} />,
}));

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: {
    error: mockToastError,
  },
}));

vi.mock("@green-goods/shared/hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => mockPrimaryAddress(),
}));

vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", () => ({
  useEnsName: () => ({ data: undefined }),
}));
vi.mock("@green-goods/shared/hooks/ens/useGreenGoodsEnsName", () => ({
  useGreenGoodsEnsName: (address: Address) => mockProtocolName(address),
}));

vi.mock("@green-goods/shared/hooks/work/useWorkApproval", () => ({
  useWorkApproval: () => mockApprovalMutation,
  useReviewBatch: () => mockReviewBatch,
}));

vi.mock("@green-goods/shared/modules/app/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@green-goods/shared/modules/app/logger")>();
  return {
    ...actual,
    logger: {
      error: vi.fn(),
    },
  };
});

vi.mock("@green-goods/shared/modules/data/ipfs/upload", () => ({
  // The reject reason dialog imports the pooling reason module, whose document store reads it.
  ipfsPinner: {},
  uploadFileToIPFS: mockUploadFile,
  uploadJSONToIPFS: mockUploadJSON,
}));

vi.mock("@green-goods/shared/types/domain", () => ({
  Confidence: {
    NONE: 0,
    LOW: 1,
    MEDIUM: 2,
    HIGH: 3,
  },
  VerificationMethod: {
    HUMAN: 1,
    IOT: 2,
    ONCHAIN: 4,
    AGENT: 8,
  },
}));

vi.mock("@green-goods/shared/utils/blockchain/address", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@green-goods/shared/utils/blockchain/address")>();
  return {
    ...actual,
    compareAddresses: (a?: Address, b?: Address) => a?.toLowerCase() === b?.toLowerCase(),
  };
});

vi.mock("@green-goods/shared/utils/errors/contract-errors", () => ({
  parseAndFormatError: (...args: unknown[]) => mockParseAndFormatError(...args),
}));

const messages = {
  "app.common.optional": "optional",
  "app.errors.contract.selfAttestation.action":
    "Ask another garden steward to approve or reject this work",
  "app.errors.contract.selfAttestation.message": "You cannot review your own work submission",
  "app.work.detail.approve": "Approve",
  "app.work.detail.approving": "Approving...",
  "app.work.detail.audioReviewNote": "Audio review note",
  "app.work.detail.cascade.heading": "Who this affects",
  "app.work.detail.cascade.notice":
    "{gardener} will see this decision. This counts toward {garden}'s impact record.",
  "app.work.detail.confidenceLevel": "Confidence level",
  "app.work.detail.feedback": "Feedback",
  "app.work.detail.feedbackPlaceholder": "Add feedback for the gardener...",
  "app.work.detail.hint.lowConfidence": "Choose a confidence level to approve.",
  "app.work.detail.stewardReview": "Steward Review",
  "app.work.detail.reject": "Reject",
  "app.work.detail.rejecting": "Rejecting...",
  "app.work.detail.requiredForApproval": "required for approval",
  "app.toast.approval.errorDecision.title": "Decision failed",
  "app.work.detail.reviewBlocked.expiredMessage":
    "This action is no longer active, so new approval decisions are blocked.",
  "app.work.detail.reviewBlocked.expiredTitle": "Action expired",
  "app.work.detail.reviewBlocked.stewardMessage":
    "Only garden owners or stewards can approve or reject work for this garden.",
  "app.work.detail.reviewBlocked.stewardTitle": "Owner or steward access required",
  "app.work.detail.reviewBlocked.selfReviewMessage":
    "You submitted this work. Another garden steward must approve or reject it.",
  "app.work.detail.reviewBlocked.selfReviewTitle": "Independent review required",
  "app.work.detail.reviewSummary": "Review Summary",
  "app.work.detail.verificationMethods": "Verification methods",
  "app.work.detail.rejectDialog.title": "Reject Work",
  "app.work.detail.rejectDialog.description":
    "The gardener sees your reason. Rejected work does not count toward {garden}'s record.",
  "app.work.detail.rejectDialog.reasonLabel": "Why are you rejecting this?",
  "app.work.detail.rejectDialog.reasonPlaceholder": "What was missing or wrong, in your own words.",
  "app.work.detail.rejectDialog.suggestion.photos": "Photos don't show the work",
  "app.work.detail.rejectDialog.suggestion.details": "Details are missing",
  "app.work.detail.rejectDialog.suggestion.action": "Wrong action chosen",
  "app.work.detail.rejectDialog.confirm": "Reject Work",
  "app.common.cancel": "Cancel",
  "app.common.remove": "Remove",
  "app.garden.settings.hold.checkAgain": "Check Again",
  "app.garden.settings.hold.moveOn": "Move On",
  "app.work.batch.add": "Add to Batch",
  "app.work.batch.chip.approve": "To approve",
  "app.work.batch.chip.reject": "To reject",
  "app.work.batch.notBatchable": "This review costs too much to send with the others right now.",
  "app.work.batch.remove": "Remove from Batch",
  "app.work.batch.staged.hint": "It goes out when you send your batch from Review.",
  "app.work.detail.reviewFeedback": "Feedback to the gardener",
  "app.work.detail.statusLabel": "Status",
};

const TEST_WORK: Work = {
  id: "0xWork",
  title: "Mulch beds",
  actionUID: 1,
  gardenerAddress: "0x1234567890abcdef1234567890abcdef12345678",
  gardenAddress: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
  feedback: "",
  metadata: "{}",
  media: [],
  createdAt: 1_700_000_000,
  status: "pending",
};

function renderReviewForm(work = TEST_WORK, onSuccess?: () => void, statusUnread = false) {
  return render(
    <IntlProvider locale="en" messages={messages}>
      <ReviewForm
        work={work}
        gardenName="Demo Garden"
        canReview
        canApproveOrReject
        isReviewed={false}
        statusUnread={statusUnread}
        onSuccess={onSuccess}
      />
    </IntlProvider>
  );
}

describe("ReviewForm", () => {
  beforeEach(() => {
    mockApprovalMutation.mutateAsync.mockReset();
    mockApprovalMutation.mutateAsync.mockResolvedValue(undefined);
    mockParseAndFormatError.mockReset();
    mockParseAndFormatError.mockReturnValue({ message: "Failed", parsed: { isKnown: false } });
    mockToastError.mockReset();

    mockPrimaryAddress.mockReturnValue("0x9999999999999999999999999999999999999999");
    mockProtocolName.mockReset().mockReturnValue({ data: null });
    mockUploadFile.mockReset().mockResolvedValue({ cid: "audio-cid" });
    mockUploadJSON.mockReset().mockResolvedValue({ cid: "notes-cid" });
    Object.assign(mockReviewBatch, {
      available: false,
      isSending: false,
      isSettlingHold: false,
      holdFeedback: null,
    });
    mockReviewBatch.reviewFor.mockReset().mockReturnValue(undefined);
    mockReviewBatch.isHeld.mockReset().mockReturnValue(false);
    mockReviewBatch.stage.mockReset();
    mockReviewBatch.unstage.mockReset();
  });

  it("keeps verification method implicit for huma steward reviews", async () => {
    renderReviewForm();

    expect(screen.queryByText("Verification methods")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Human verification" })).not.toBeInTheDocument();
    expect(screen.getByText("Confidence level")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(mockApprovalMutation.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          draft: expect.objectContaining({
            approved: true,
            verificationMethod: 1,
          }),
          work: TEST_WORK,
        })
      );
    });
  });

  it("localizes SelfAttestation errors before showing the review toast", async () => {
    mockApprovalMutation.mutateAsync.mockRejectedValue(new Error("SelfAttestation"));
    mockParseAndFormatError.mockReturnValue({
      message:
        "You cannot review your own work submission. Ask another garden steward to approve or reject this work",
      parsed: {
        isKnown: true,
        message: "You cannot review your own work submission",
        action: "Ask another garden steward to approve or reject this work",
        messageKey: "app.errors.contract.selfAttestation.message",
        actionKey: "app.errors.contract.selfAttestation.action",
      },
    });

    renderReviewForm();

    fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith({
        title: "Decision failed",
        message:
          "You cannot review your own work submission. Ask another garden steward to approve or reject this work",
      });
    });
  });

  it("keeps failed approvals available for retry", async () => {
    const onSuccess = vi.fn();
    mockApprovalMutation.mutateAsync.mockRejectedValue(new Error("Transaction failed"));

    renderReviewForm(TEST_WORK, onSuccess);
    fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    });
    expect(onSuccess).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(mockApprovalMutation.mutateAsync).toHaveBeenCalledTimes(2));
  });

  it("keeps cancelled approvals available for retry", async () => {
    const onSuccess = vi.fn();
    mockApprovalMutation.mutateAsync.mockRejectedValue(new Error("User rejected the request"));

    renderReviewForm(TEST_WORK, onSuccess);
    fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    });
    expect(onSuccess).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(mockApprovalMutation.mutateAsync).toHaveBeenCalledTimes(2));
  });

  it("signals a successful approval exactly once", async () => {
    const onSuccess = vi.fn();

    renderReviewForm(TEST_WORK, onSuccess);
    fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });

  it("does not close whatever inspector is open by the time a closed form's send lands", async () => {
    let land = (_value?: unknown) => {};
    mockApprovalMutation.mutateAsync.mockReturnValue(new Promise((resolve) => (land = resolve)));
    const onSuccess = vi.fn();
    const { unmount } = renderReviewForm(TEST_WORK, onSuccess);
    fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(mockApprovalMutation.mutateAsync).toHaveBeenCalledOnce());

    unmount();
    await act(async () => land());

    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("explains a disabled Approve quietly, without a warning before any choice", () => {
    renderReviewForm();

    expect(screen.getByText("Choose a confidence level to approve.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));

    expect(screen.queryByText("Choose a confidence level to approve.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("does not reopen the reason dialog by itself once a work's status is known again", async () => {
    const form = (statusUnread: boolean) => (
      <IntlProvider locale="en" messages={messages}>
        <ReviewForm
          work={TEST_WORK}
          gardenName="Demo Garden"
          canReview
          canApproveOrReject
          isReviewed={false}
          statusUnread={statusUnread}
        />
      </IntlProvider>
    );
    const { rerender } = render(form(false));
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await screen.findByRole("dialog", { name: "Reject Work" });

    rerender(form(true));
    rerender(form(false));

    expect(screen.queryByRole("dialog", { name: "Reject Work" })).not.toBeInTheDocument();
  });

  it("asks why before rejecting, starting from the feedback, and sends the reason as feedback", async () => {
    renderReviewForm();
    fireEvent.change(screen.getByRole("textbox", { name: /Feedback/ }), {
      target: { value: "Blurry photos" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Reject" }));

    const dialog = await screen.findByRole("dialog", { name: "Reject Work" });
    expect(mockApprovalMutation.mutateAsync).not.toHaveBeenCalled();
    const reason = within(dialog).getByRole("textbox", { name: /Why are you rejecting this/ });
    expect(reason).toHaveValue("Blurry photos");

    const confirm = within(dialog).getByRole("button", { name: "Reject Work" });
    fireEvent.change(reason, { target: { value: "  " } });
    expect(confirm).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Details are missing" }));
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(mockApprovalMutation.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          draft: expect.objectContaining({ approved: false, feedback: "Details are missing" }),
        })
      );
    });
  });

  it("ADM-012 keeps the review and sends nothing when the reason is cancelled and the work closed", async () => {
    const onSuccess = vi.fn();
    const { unmount } = renderReviewForm(TEST_WORK, onSuccess);
    fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
    fireEvent.change(screen.getByRole("textbox", { name: /Feedback/ }), {
      target: { value: "Beds checked" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject Work" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Reject Work" })).not.toBeInTheDocument()
    );
    expect(screen.getByRole("radio", { name: "Medium confidence" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: /Feedback/ })).toHaveValue("Beds checked");
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();

    unmount();
    expect(mockApprovalMutation.mutateAsync).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  describe("with a batch to add to", () => {
    const addToBatch = () => screen.getByRole("button", { name: "Add to Batch" });

    beforeEach(() => {
      mockReviewBatch.available = true;
    });

    it("offers nothing new until a rail is listed", () => {
      mockReviewBatch.available = false;
      renderReviewForm();

      expect(screen.queryByRole("button", { name: "Add to Batch" })).not.toBeInTheDocument();
    });

    it("keeps an approval without sending it, asking for the same confidence", async () => {
      const onSuccess = vi.fn();
      renderReviewForm(TEST_WORK, onSuccess);
      expect(addToBatch()).toBeDisabled();

      fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
      fireEvent.change(screen.getByRole("textbox", { name: /Feedback/ }), {
        target: { value: "Lovely" },
      });
      fireEvent.click(addToBatch());

      await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
      expect(mockReviewBatch.stage).toHaveBeenCalledWith({
        actionUID: 1,
        workUID: "0xWork",
        approved: true,
        feedback: "Lovely",
        confidence: 2,
        verificationMethod: 1,
        reviewNotesCID: undefined,
      });
      expect(mockApprovalMutation.mutateAsync).not.toHaveBeenCalled();
    });

    it("keeps a rejection with its reason from the dialog, and still needs one", async () => {
      renderReviewForm();
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
      const dialog = await screen.findByRole("dialog", { name: "Reject Work" });
      const fromDialog = within(dialog).getByRole("button", { name: "Add to Batch" });
      expect(fromDialog).toBeDisabled();

      fireEvent.change(within(dialog).getByRole("textbox", { name: /Why are you rejecting/ }), {
        target: { value: "No photo" },
      });
      fireEvent.click(fromDialog);

      await waitFor(() => {
        expect(mockReviewBatch.stage).toHaveBeenCalledWith(
          expect.objectContaining({
            approved: false,
            feedback: "No photo",
            confidence: 0,
            verificationMethod: 0,
          })
        );
      });
      expect(mockApprovalMutation.mutateAsync).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it("uploads an audio note when the decision is made, so only its link is kept", async () => {
      renderReviewForm();
      fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
      fireEvent.click(screen.getByTestId("audio-recorder"));
      fireEvent.click(addToBatch());

      await waitFor(() => {
        expect(mockReviewBatch.stage).toHaveBeenCalledWith(
          expect.objectContaining({ reviewNotesCID: "notes-cid" })
        );
      });
      expect(mockUploadFile).toHaveBeenCalledOnce();
    });

    it("sends nothing if the status turns unread while its note uploads", async () => {
      let finishUpload = (_value: { cid: string }) => {};
      mockUploadFile.mockReturnValue(new Promise((resolve) => (finishUpload = resolve)));
      const form = (statusUnread: boolean) => (
        <IntlProvider locale="en" messages={messages}>
          <ReviewForm
            work={TEST_WORK}
            gardenName="Demo Garden"
            canReview
            canApproveOrReject
            isReviewed={false}
            statusUnread={statusUnread}
          />
        </IntlProvider>
      );
      const { rerender } = render(form(false));
      fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
      fireEvent.click(screen.getByTestId("audio-recorder"));
      fireEvent.click(addToBatch());
      await waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce());

      rerender(form(true));
      await act(async () => finishUpload({ cid: "audio-cid" }));

      await waitFor(() => expect(mockUploadJSON).toHaveBeenCalled());
      expect(mockReviewBatch.stage).not.toHaveBeenCalled();
      expect(mockApprovalMutation.mutateAsync).not.toHaveBeenCalled();
    });

    it("sends nothing for a work the form has moved on from while its note uploaded", async () => {
      let finishUpload = (_value: { cid: string }) => {};
      mockUploadFile.mockReturnValue(new Promise((resolve) => (finishUpload = resolve)));
      const form = (work: Work) => (
        <IntlProvider locale="en" messages={messages}>
          <ReviewForm
            work={work}
            gardenName="Demo Garden"
            canReview
            canApproveOrReject
            isReviewed={false}
          />
        </IntlProvider>
      );
      const { rerender } = render(form(TEST_WORK));
      fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
      fireEvent.click(screen.getByTestId("audio-recorder"));
      fireEvent.click(addToBatch());
      await waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce());

      // The inspector now shows another work, whose status is known.
      rerender(form({ ...TEST_WORK, id: "0xOtherWork" }));
      await act(async () => finishUpload({ cid: "audio-cid" }));

      await waitFor(() => expect(mockUploadJSON).toHaveBeenCalled());
      expect(mockReviewBatch.stage).not.toHaveBeenCalled();
      expect(mockApprovalMutation.mutateAsync).not.toHaveBeenCalled();
    });

    it("keeps a decision dropped once, even when its work comes back decidable", async () => {
      let finishUpload = (_value: { cid: string }) => {};
      mockUploadFile.mockReturnValue(new Promise((resolve) => (finishUpload = resolve)));
      const form = (work: Work, statusUnread: boolean) => (
        <IntlProvider locale="en" messages={messages}>
          <ReviewForm
            work={work}
            gardenName="Demo Garden"
            canReview
            canApproveOrReject
            isReviewed={false}
            statusUnread={statusUnread}
          />
        </IntlProvider>
      );
      const { rerender } = render(form(TEST_WORK, false));
      fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
      fireEvent.click(screen.getByTestId("audio-recorder"));
      fireEvent.click(addToBatch());
      await waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce());

      // The work turns unknown, the inspector moves on and comes back once it is known again.
      rerender(form(TEST_WORK, true));
      rerender(form({ ...TEST_WORK, id: "0xOtherWork" }, false));
      rerender(form(TEST_WORK, false));
      await act(async () => finishUpload({ cid: "audio-cid" }));

      await waitFor(() => expect(mockUploadJSON).toHaveBeenCalled());
      expect(mockReviewBatch.stage).not.toHaveBeenCalled();
      expect(mockApprovalMutation.mutateAsync).not.toHaveBeenCalled();
    });

    it("drops the decision of a form that closes while its note uploads", async () => {
      let finishUpload = (_value: { cid: string }) => {};
      mockUploadFile.mockReturnValue(new Promise((resolve) => (finishUpload = resolve)));
      const onSuccess = vi.fn();
      const { unmount } = renderReviewForm(TEST_WORK, onSuccess);
      fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
      fireEvent.click(screen.getByTestId("audio-recorder"));
      fireEvent.click(addToBatch());
      await waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce());

      unmount();
      await act(async () => finishUpload({ cid: "audio-cid" }));

      await waitFor(() => expect(mockUploadJSON).toHaveBeenCalled());
      expect(mockReviewBatch.stage).not.toHaveBeenCalled();
      expect(onSuccess).not.toHaveBeenCalled();
    });

    it("keeps nothing when the note can't upload, and says so", async () => {
      mockUploadFile.mockRejectedValue(new Error("offline"));
      const onSuccess = vi.fn();
      renderReviewForm(TEST_WORK, onSuccess);
      fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));
      fireEvent.click(screen.getByTestId("audio-recorder"));
      fireEvent.click(addToBatch());

      await waitFor(() => expect(mockToastError).toHaveBeenCalledOnce());
      expect(mockReviewBatch.stage).not.toHaveBeenCalled();
      expect(onSuccess).not.toHaveBeenCalled();
    });

    it.each([
      ["learn whether this work is held", { isSettlingHold: true }],
      // They share one lock, which would hand this form the batch's result as its own.
      ["a batch to finish sending", { isSending: true }],
    ])("waits for %s before sending anything", (_name, state) => {
      Object.assign(mockReviewBatch, state);
      renderReviewForm();
      fireEvent.click(screen.getByRole("radio", { name: "Medium confidence" }));

      expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
      expect(addToBatch()).toBeDisabled();
    });
  });

  describe("with this work's decision waiting", () => {
    const staged = (draft: object, note: object = {}) =>
      mockReviewBatch.reviewFor.mockReturnValue({
        draft: {
          actionUID: 1,
          workUID: "0xWork",
          approved: true,
          confidence: 3,
          verificationMethod: 1,
          ...draft,
        },
        ...note,
      });

    beforeEach(() => {
      mockReviewBatch.available = true;
    });

    it("shows the decision in place of the form, with no way to send it twice", () => {
      staged({ approved: false, confidence: 0, verificationMethod: 0, feedback: "No photo" });
      renderReviewForm();

      expect(screen.getByText("To reject")).toBeInTheDocument();
      expect(screen.getByText("No photo")).toBeInTheDocument();
      expect(screen.getByText(/send your batch from Review/)).toBeInTheDocument();
      for (const name of ["Approve", "Reject", "Add to Batch"]) {
        expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      }
    });

    it("hands the words back when it comes out", () => {
      staged({ feedback: "Lovely" });
      const { rerender } = renderReviewForm();

      fireEvent.click(screen.getByRole("button", { name: "Remove from Batch" }));
      expect(mockReviewBatch.unstage).toHaveBeenCalledWith("0xWork");

      mockReviewBatch.reviewFor.mockReturnValue(undefined);
      rerender(
        <IntlProvider locale="en" messages={messages}>
          <ReviewForm
            work={TEST_WORK}
            gardenName="Demo Garden"
            canReview
            canApproveOrReject
            isReviewed={false}
          />
        </IntlProvider>
      );

      expect(screen.getByRole("textbox", { name: /Feedback/ })).toHaveValue("Lovely");
      expect(addToBatch()).toBeEnabled();
    });

    it.each([
      [{ refusal: "This action has ended." }, "This action has ended."],
      [{ notBatchable: true }, /costs too much/],
    ])("says why the last send couldn't take it", (note, words) => {
      staged({}, note);
      renderReviewForm();

      expect(screen.getByText(words)).toBeInTheDocument();
      expect(screen.queryByText(/send your batch from Review/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Remove from Batch" })).toBeEnabled();
    });

    it("outranks who may review now, so it can still come out", () => {
      staged({});
      render(
        <IntlProvider locale="en" messages={messages}>
          <ReviewForm
            work={TEST_WORK}
            gardenName="Demo Garden"
            canReview
            canApproveOrReject={false}
            isReviewed={false}
            actionEndTime={1}
          />
        </IntlProvider>
      );

      expect(screen.getByRole("button", { name: "Remove from Batch" })).toBeInTheDocument();
    });

    function addToBatch() {
      return screen.getByRole("button", { name: "Add to Batch" });
    }
  });

  it("locks a work whose last send is unknown, wherever it's opened, even off the list", () => {
    mockReviewBatch.available = false;
    mockReviewBatch.isHeld.mockReturnValue(true);
    mockReviewBatch.holdFeedback = {
      title: "We couldn’t confirm your last reviews.",
      message: "They could still land.",
      hasUnreadValues: false,
      isSettling: false,
      onCheckAgain: vi.fn(),
      onMoveOn: vi.fn(),
    };

    renderReviewForm();

    expect(screen.getByText("We couldn’t confirm your last reviews.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check Again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  });

  it("blocks a steward from reviewing their own submission", () => {
    mockPrimaryAddress.mockReturnValue(TEST_WORK.gardenerAddress);

    renderReviewForm();

    expect(screen.getByText("Independent review required")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
    expect(mockApprovalMutation.mutateAsync).not.toHaveBeenCalled();
  });

  it("offers no decision on a work whose status could not be read, since it may be decided", () => {
    renderReviewForm(TEST_WORK, undefined, true);

    expect(screen.getByRole("status")).toHaveTextContent("Status not known");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  });

  it("keeps a decided work's summary even when the day could not read its status", () => {
    const decided = {
      isReviewed: true,
      isStatusUnread: true,
      isHeld: false,
      isStaged: false,
      isOwnSubmission: false,
      isActionExpired: false,
      canReview: true,
      canApproveOrReject: true,
    };
    expect(reviewFormState(decided)).toBe("reviewed");
    expect(reviewFormState({ ...decided, isReviewed: false })).toBe("status-unread");
    // A held send keeps its own controls (check again, move on) ahead of the unread notice.
    expect(reviewFormState({ ...decided, isReviewed: false, isHeld: true })).toBe("held");
  });

  it("shows the named submitter’s full account address in both decision surfaces", () => {
    mockProtocolName.mockReturnValue({ data: "river.greengoods.eth" });
    renderReviewForm();

    expect(screen.getByText("river").closest("p")).toHaveTextContent(TEST_WORK.gardenerAddress);
    expect(mockProtocolName).toHaveBeenCalledWith(TEST_WORK.gardenerAddress);

    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("river")).toBeVisible();
    expect(within(dialog).getByText(TEST_WORK.gardenerAddress)).toHaveAttribute("dir", "ltr");
  });
});
