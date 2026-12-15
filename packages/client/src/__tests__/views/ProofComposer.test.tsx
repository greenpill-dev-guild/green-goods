/**
 * ProofComposer renders the shared controller contract. Draft persistence,
 * commitment authority, payload shaping, the send and its toasts are covered by
 * the controller suite; this file owns the client journey, its copy, and the
 * hand-over to the promise.
 *
 * @vitest-environment happy-dom
 */

import { proofComposerControllerFixture } from "@green-goods/shared/__tests__/test-utils/controller-fixtures";
import type { ProofComposerController } from "@green-goods/shared/hooks/client-ui/commitment/proof-controller.types";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { fireEvent, renderWithProviders, screen, waitFor, within } from "../test-utils";

const VIEWER = "0x1111111111111111111111111111111111111111" as const;
const OTHER = "0x2222222222222222222222222222222222222222" as const;
const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const PROVIDER_GARDEN = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const;

const mockUseController = vi.fn();
let controller: ProofComposerController;

vi.mock("@green-goods/shared/hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => VIEWER,
}));

vi.mock("@green-goods/shared/config/default-chain", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    DEFAULT_CHAIN_ID: 42161,
  };
});

vi.mock(
  "@green-goods/shared/hooks/client-ui/commitment/useProofComposerController",
  async (importOriginal) => {
    return {
      ...(await importOriginal()),
      useProofComposerController: (...args: unknown[]) => mockUseController(...args),
    };
  }
);

vi.mock("@green-goods/shared/hooks/app/useOffline", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOffline: () => ({ isOnline: true, pendingCount: 0, syncStatus: "idle" }),
  };
});

vi.mock("@green-goods/shared/hooks/app/useOnlineStatus", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOnlineStatus: () => true,
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useGardens: () => ({
      data: [
        { id: GARDEN, name: "Riverside Commons", bannerImage: "" },
        { id: PROVIDER_GARDEN, name: "Hilltop Garden", bannerImage: "" },
      ],
    }),
  };
});

const { ProofComposer } = await import("../../views/Home/Garden/Proof");

function PromiseDestination() {
  const navigate = useNavigate();
  const { state } = useLocation();
  return (
    <>
      <p>Back on the promise</p>
      {state?.from === "dashboard" ? <p>Its Back reopens Your Work</p> : null}
      {state?.proofDirectEntry ? <p>Its Back goes to the garden</p> : null}
      <button onClick={() => navigate(-1)}>Native Back</button>
    </>
  );
}

const PROOF = `/home/${GARDEN}/commitments/9/proof`;
const ENTRIES = {
  direct: [PROOF],
  promise: [
    "/origin",
    `/home/${GARDEN}/commitments/9`,
    { pathname: PROOF, state: { proofOrigin: `/home/${GARDEN}/commitments/9` } },
  ],
  dashboard: [{ pathname: PROOF, state: { from: "dashboard" } }],
  home: ["/origin", { pathname: PROOF, state: { from: "home" } }],
};

const render = (openedFrom: keyof typeof ENTRIES = "direct") =>
  renderWithProviders(
    <MemoryRouter initialEntries={ENTRIES[openedFrom]}>
      <Routes>
        <Route path="/origin" element={<p>Real origin</p>} />
        <Route path="/home/:id/commitments/:commitmentId/proof" element={<ProofComposer />} />
        <Route path="/home/:id/commitments/:commitmentId" element={<PromiseDestination />} />
      </Routes>
    </MemoryRouter>
  );

const forward = (name: string) => screen.getByRole("button", { name });
const reachReview = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(forward("Details"));
  await user.click(forward("Review Proof"));
};

describe("ProofComposer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    controller = proofComposerControllerFixture({
      viewer: VIEWER,
      note: "Beds cleared",
      credited: [VIEWER],
      roster: [
        { address: VIEWER, isLead: true },
        { address: OTHER, isLead: false },
      ],
      metadata: { version: 1, title: "Prune the north beds" },
      removeMedia: vi.fn(),
      toggleCredit: vi.fn(),
      setSendToo: vi.fn(),
      submit: vi.fn(async () => true),
    });
    mockUseController.mockImplementation(() => controller);
  });

  it("passes the route identity, and a way to Your Work, to the controller", () => {
    render();

    expect(mockUseController).toHaveBeenCalledWith({
      chainId: 42161,
      commitmentId: 9n,
      routeGarden: GARDEN,
      onOpenYourWork: expect.any(Function),
    });
  });

  // Afo on PRD-1522: adding proof named no garden on any step. The line sits right under Media's
  // info card, above the pinned promise.
  it("names the garden under Media's info card, its first step, and not after it", async () => {
    const user = userEvent.setup();
    const { container } = render();
    const line = screen.getByTestId("submission-garden");
    expect(line).toHaveTextContent("Adding proof in Riverside Commons");
    expect(line.previousElementSibling).toBe(
      container.querySelector('[data-component="FormInfo"]')
    );

    await user.click(forward("Details"));
    expect(screen.queryByTestId("submission-garden")).toBeNull();
    await user.click(forward("Review Proof"));
    expect(screen.queryByTestId("submission-garden")).toBeNull();
  });

  // Review of #1731: a provider can open the promise from the payer's garden page, and the proof
  // goes to the provider's garden.
  it("names the garden the proof is sent to, not the page it was opened from", () => {
    controller = {
      ...controller,
      commitment: controller.commitment && {
        ...controller.commitment,
        providerGarden: PROVIDER_GARDEN,
      },
    };
    render();
    expect(screen.getByTestId("submission-garden")).toHaveTextContent(
      "Adding proof in Hilltop Garden"
    );
  });

  it("renders controller states without exposing the form", () => {
    controller = proofComposerControllerFixture({ status: "notYours", commitment: null });
    render();

    expect(screen.getByText("Nothing for you to add here")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Details" })).not.toBeInTheDocument();
  });

  it.each([
    { state: "ready to send", canSendForConfirmation: true },
    { state: "the confirmation send is queued", canSendForConfirmation: false },
  ])("opens the promise after proof is in when $state", async ({ canSendForConfirmation }) => {
    const user = userEvent.setup();
    controller = proofComposerControllerFixture({ status: "proofIn", canSendForConfirmation });
    render();

    expect(screen.getByRole("heading", { name: "Your proof is in" })).toBeInTheDocument();
    const instruction = screen.queryByText(
      "When the team is done, choose Send for Confirmation on the promise."
    );
    if (canSendForConfirmation) {
      expect(instruction).toBeInTheDocument();
    } else {
      expect(instruction).not.toBeInTheDocument();
    }
    await user.click(forward("Open Promise"));
    expect(screen.getByText("Back on the promise")).toBeInTheDocument();
    expect(screen.getByText("Its Back goes to the garden")).toBeInTheDocument();
  });

  it("offers restoration retry without showing an editable empty proof", async () => {
    const user = userEvent.setup();
    controller = proofComposerControllerFixture({
      status: "draftRestoreFailed",
      retryDraftRestore: vi.fn(),
      retryDraftSave: vi.fn(),
    });
    render();
    expect(screen.getByText("Couldn’t restore your proof")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your saved draft has not been replaced. Try restoring it again before you continue."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Details" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Restore draft" }));
    expect(controller.retryDraftRestore).toHaveBeenCalledOnce();
    expect(controller.retryDraftSave).not.toHaveBeenCalled();
  });

  it("shows retained media and save-latest retry while advance stays disabled", async () => {
    const user = userEvent.setup();
    const file = new File(["jpeg-bytes"], "beds.jpg", { type: "image/jpeg" });
    controller = proofComposerControllerFixture({
      media: [file],
      draftPersistence: "failed",
      retryDraftSave: vi.fn(),
      retryDraftRestore: vi.fn(),
      removeMedia: vi.fn(),
      submit: vi.fn(),
    });
    render();
    expect(screen.getByRole("button", { name: "Remove media 1" })).toBeVisible();
    expect(forward("Details")).toBeDisabled();
    expect(forward("Details")).toHaveAccessibleDescription(
      "Save your latest changes before continuing."
    );
    expect(
      screen.getByText(/Your latest changes are not saved on this device/)
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save latest changes" }));
    expect(controller.retryDraftSave).toHaveBeenCalledOnce();
    expect(controller.retryDraftRestore).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove media 1" }));
    expect(controller.removeMedia).toHaveBeenCalledWith(0);
    expect(controller.submit).not.toHaveBeenCalled();
  });

  it("names loading restoration and saving as pending, without a false saved claim", () => {
    controller = proofComposerControllerFixture({ status: "restoringDraft" });
    const { unmount } = render();
    expect(screen.getByRole("status")).toHaveTextContent("Restoring your proof…");
    expect(screen.queryByRole("button", { name: "Details" })).not.toBeInTheDocument();
    unmount();
    controller = proofComposerControllerFixture({ draftPersistence: "saving" });
    render();
    expect(forward("Details")).toBeDisabled();
    expect(forward("Details")).toHaveAccessibleDescription("Saving this proof on your device…");
    expect(screen.queryByRole("button", { name: "Save latest changes" })).not.toBeInTheDocument();
  });

  it("says what the proof holds as it is added, and removes a photo", async () => {
    const user = userEvent.setup();
    controller = { ...controller, note: "", contents: { ...controller.contents, words: false } };
    const { unmount } = render();
    expect(screen.getByRole("status")).toHaveTextContent("Nothing added yet");
    expect(
      screen.getByRole("button", { name: /Proof for · 3 hours Prune the north beds/ })
    ).toBeVisible();
    unmount();

    const file = new File(["jpeg-bytes"], "beds.jpg", { type: "image/jpeg" });
    controller = proofComposerControllerFixture({
      note: "",
      media: [file],
      imageUrls: ["blob:beds.jpg"],
      removeMedia: vi.fn(),
    });
    render();

    expect(screen.getByRole("status")).toHaveTextContent("Proof added: 1 photo");
    await user.click(screen.getByRole("button", { name: "Remove media 1" }));
    expect(controller.removeMedia).toHaveBeenCalledWith(0);
  });

  it("gives one toast for a pick that leaves files out for a limit and as unsupported", async () => {
    const info = vi.spyOn(toastService, "info").mockImplementation(() => "toast");
    controller = {
      ...controller,
      pick: vi.fn(async () => ({ rejectedCount: 1, droppedCount: 2 })),
    };
    render();

    const photos = ["a", "b", "c"].map(
      (name) => new File(["x"], `${name}.jpg`, { type: "image/jpeg" })
    );
    const input = document.getElementById("proof-media-upload") as HTMLInputElement;
    fireEvent.change(input, { target: { files: photos } });

    await waitFor(() => expect(info).toHaveBeenCalledTimes(1));
    const [toast] = info.mock.calls[0];
    expect(toast.title).toBe("3 files not added");
    expect(toast.message).toMatch(/^Check attachment formats and sizes\./);
    expect(toast.message).toMatch(/That file is not a supported photo, video or document\.$/);
    info.mockRestore();
  });

  it("shows visible credit choices and tells the truth about the note", async () => {
    const user = userEvent.setup();
    controller = { ...controller, contents: { ...controller.contents, links: 1, words: true } };
    render();
    await user.click(forward("Details"));

    expect(screen.getByRole("checkbox", { name: "Credit 0x1111...1111" })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "Credit 0x2222...2222" }));
    expect(controller.toggleCredit).toHaveBeenCalledWith(OTHER);
    expect(screen.getByText("Optional: your link is enough.")).toBeInTheDocument();
  });

  it("explains why an empty proof cannot go to Review", async () => {
    const user = userEvent.setup();
    controller = proofComposerControllerFixture({ note: "", credited: [VIEWER] });
    render();
    await user.click(forward("Details"));

    expect(forward("Review Proof")).toBeDisabled();
    expect(
      screen.getByText("Add media, a voice note, a link or a few words first.")
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Needed if you add nothing else. Or add a link below, or go back to add media."
      )
    ).toBeInTheDocument();
  });

  it("offers Add and Send to the lead, with what it costs", async () => {
    const user = userEvent.setup();
    controller = { ...controller, canSendToo: true, sendToo: true };
    render();
    await reachReview(user);

    const send = screen.getByRole("switch", { name: "Send for confirmation too" });
    expect(send).toBeChecked();
    expect(
      screen.getByText("You'll be asked to sign twice: once for the proof, once to send it.")
    ).toBeInTheDocument();
    await user.click(send);
    expect(controller.setSendToo).toHaveBeenCalledWith(false);
    await user.click(forward("Add and Send"));
    expect(controller.submit).toHaveBeenCalledTimes(1);
  });

  it("says one signature when the proof and confirmation send together", async () => {
    const user = userEvent.setup();
    controller = {
      ...controller,
      canSendToo: true,
      sendToo: true,
      sendsProofWithItsSend: true,
    };
    render();
    await reachReview(user);

    expect(
      screen.getByText("Sign once to add the proof and send it for confirmation.")
    ).toBeVisible();
    expect(screen.queryByText(/sign twice/)).not.toBeInTheDocument();
  });

  it("tells a teammate who sends it, with no switch", async () => {
    const user = userEvent.setup();
    controller = {
      ...controller,
      leads: false,
      seat: "contributor",
      roster: [
        { address: OTHER, isLead: true },
        { address: VIEWER, isLead: false },
      ],
    };
    render();
    await reachReview(user);

    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByText(/leads this one and sends it/)).toBeInTheDocument();
  });

  it("says an offline proof waits on the phone, and still adds it", async () => {
    const user = userEvent.setup();
    controller = { ...controller, isOnline: false };
    render();
    await reachReview(user);

    expect(screen.getByText(/Your media and notes stay on this phone/)).toBeInTheDocument();
    await user.click(forward("Add This Proof"));
    expect(controller.submit).toHaveBeenCalledTimes(1);
  });

  it("stays on Review while nothing is admitted", async () => {
    const user = userEvent.setup();
    controller = { ...controller, submit: vi.fn(async () => false) };
    render();
    await reachReview(user);
    await user.click(forward("Add This Proof"));

    expect(controller.submit).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Review Proof", { selector: "h6" })).toBeInTheDocument();
  });

  it("hands over to the promise it came from, so Back reaches the promise's origin", async () => {
    const user = userEvent.setup();
    controller = { ...controller, landing: "sending" };
    render("promise");

    expect(await screen.findByText("Back on the promise")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Native Back" }));
    expect(screen.getByText("Real origin")).toBeInTheDocument();
  });

  it("replaces a proof link opened directly with its promise", async () => {
    const user = userEvent.setup();
    controller = { ...controller, landing: "queued" };
    render();

    expect(await screen.findByText("Back on the promise")).toBeInTheDocument();
    expect(screen.getByText("Its Back goes to the garden")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Native Back" }));
    expect(screen.queryByText("Nothing added yet")).not.toBeInTheDocument();
  });

  it("hands a draft reopened from Home to its promise, whose Back returns Home", async () => {
    const user = userEvent.setup();
    controller = { ...controller, landing: "queued" };
    render("home");

    expect(await screen.findByText("Back on the promise")).toBeInTheDocument();
    expect(screen.queryByText("Its Back goes to the garden")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Native Back" }));
    expect(screen.getByText("Real origin")).toBeInTheDocument();
  });

  it("hands a draft reopened from Your Work to its promise, whose Back reopens Your Work", async () => {
    controller = { ...controller, landing: "queued" };
    render("dashboard");

    expect(await screen.findByText("Back on the promise")).toBeInTheDocument();
    expect(screen.getByText("Its Back reopens Your Work")).toBeInTheDocument();
  });

  it("opens on Media under the four step markers, with Start already checked (DL-153)", () => {
    render();

    const [start, media, details, review] = within(
      screen.getByRole("list", { name: "Steps" })
    ).getAllByRole("listitem");
    expect(start).not.toHaveAttribute("aria-current");
    // A done step trades its number for a tick, and says so to a screen reader.
    expect(start).toHaveTextContent(/^Start, Done$/);
    expect(start.querySelector("svg")).not.toBeNull();
    expect(media).toHaveAttribute("aria-current", "step");
    expect(details).toHaveTextContent("3");
    expect(review).toHaveTextContent("4");
    expect(screen.getByText("Show What Was Done", { selector: "h6" })).toBeInTheDocument();
  });

  it("goes back a step with Back, and leaves for the promise from Media", async () => {
    const user = userEvent.setup();
    render("promise");
    await user.click(forward("Details"));
    expect(screen.getByText("Enter Details", { selector: "h6" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(screen.getByText("Show What Was Done", { selector: "h6" })).toBeInTheDocument();
    expect(forward("Details")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(await screen.findByText("Back on the promise")).toBeInTheDocument();
  });

  it("opens the promise from the pinned card and returns to the same step", async () => {
    const user = userEvent.setup();
    render();
    await user.click(forward("Details"));
    await user.click(
      screen.getByRole("button", { name: /Proof for · 3 hours Prune the north beds/ })
    );

    const sheet = await screen.findByRole("dialog", { name: "Prune the north beds" });
    expect(sheet).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(forward("Review Proof")).toBeInTheDocument();
  });
});
