import { GardenJoinRequestTransportError } from "@green-goods/shared/modules/garden-join-requests";
import type { Address } from "@green-goods/shared/types/domain";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { IntlProvider } from "react-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadQueue = vi.fn(
  async (
    _options?: unknown
  ): Promise<{
    ok: boolean;
    items: never[];
    countGrant?: { token: string; expiresAt: number };
  } | null> => ({ ok: true, items: [] })
);
// The steward read grant from Hub sign-in (PRD-1694): whether one is kept as the page opens, and
// whether asking for the signature earns one.
let grantAtStart = false;
let grantFromSignature = true;
let grantError: Error | null = null;
let grantErrorFromSignature: Error | null = null;
let setGrantForTest: (hasGrant: boolean) => void = () => {};
const requestStewardGrant = vi.fn();
const resolveRequest = vi.fn(async () => ({ ok: true, pendingOnchainMembership: false }));
let rateLimitedRecently = false;
let mutationError: Error | null = null;
let stewardship = false;
const addGardener = vi.fn(
  async (): Promise<{
    success: boolean;
    hash?: `0x${string}`;
    error?: { name: string; message: string };
  }> => ({ success: true, hash: "0x1234" })
);
const addSteward = vi.fn(
  async (): Promise<{
    success: boolean;
    hash?: `0x${string}`;
    error?: { name: string; message: string };
  }> => ({ success: true, hash: "0x1234" })
);

vi.mock("@green-goods/shared/hooks/garden/useGardenJoinRequests", () => ({
  useAwaitingJoinRequests: () => new Set<string>(),
  useGardenJoinRequestAvailability: (kind?: string) => kind !== "steward_access" || stewardship,
  useStewardReadGrant: () => {
    const [hasGrant, setHasGrant] = useState(grantAtStart);
    const [error, setError] = useState<Error | null>(grantError);
    setGrantForTest = setHasGrant;
    return {
      hasGrant,
      grantExpiresAt: hasGrant ? 4_000_000_000 : undefined,
      isRequesting: false,
      error,
      request: async () => {
        requestStewardGrant();
        setError(null);
        if (grantErrorFromSignature) {
          setHasGrant(false);
          setError(grantErrorFromSignature);
          return false;
        }
        setHasGrant(grantFromSignature);
        return grantFromSignature;
      },
    };
  },
  useGardenJoinRequests: () => {
    // Loading moves as a real read does, so the read the page starts by itself sees it change.
    const [isLoading, setIsLoading] = useState(false);
    return {
      queue: [
        {
          id: "request-1",
          kind: stewardship ? "steward_access" : "garden_membership",
          accountAddress: "0x2222222222222222222222222222222222222222",
          displayName: "Maya",
          note: "I can help with seedlings.",
          state: "pending",
          revision: 0,
          requestedAt: "2026-08-27T12:00:00.000Z",
        },
      ],
      nextCursor: undefined,
      queueState: { isLoading, error: null },
      mutationState: { isLoading: false, error: mutationError },
      rateLimitedRecently,
      loadQueue: async (options?: unknown) => {
        setIsLoading(true);
        try {
          return await loadQueue(options);
        } finally {
          setIsLoading(false);
        }
      },
      resolveRequest,
    };
  },
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenOperations", () => ({
  useGardenOperations: () => ({ addGardener, addSteward, isLoading: false }),
}));

vi.mock("@/components/EnsAddressText", () => ({
  EnsAddressText: ({ address }: { address: string }) => <span>{address}</span>,
}));

import { CommunityJoinRequests } from "./CommunityJoinRequests";

const messages = {
  "app.common.cancel": "Cancel",
  "app.common.refresh": "Refresh",
  "app.garden.joinQueue.membershipAddFailed": "Membership could not be added.",
  "app.garden.joinQueue.rateLimitedNotice":
    "Some people couldn't ask to join recently because of the rate limit.",
  "app.garden.joinRequest.error.conflict":
    "This changed or was already used. Check its status and try again.",
  "hub.community.joinRequests.confirmDecline": "Decline",
  "hub.community.joinRequests.countNotice":
    "Checking also lets this browser show how many wait on the Members tab for 30 days.",
  "hub.community.joinRequests.decline": "Decline",
  "hub.community.joinRequests.declined": "They were declined.",
  "hub.community.joinRequests.declineDescription":
    "Decline {name} and share the reason they can read when they check their status.",
  "hub.community.joinRequests.declineTitle": "Decline Membership",
  "hub.community.joinRequests.description": "Review people who asked to join this garden.",
  "hub.community.joinRequests.empty": "Nobody is asking to join right now.",
  "hub.community.joinRequests.load": "Check Who's Asking",
  "hub.community.joinRequests.membershipPending": "Membership pending.",
  "hub.community.joinRequests.reason": "Reason for declining",
  "hub.community.joinRequests.title": "Asking to Join",
  "hub.community.joinRequests.updateFailed": "That didn't go through. Try again.",
  "hub.community.joinRequests.welcome": "Welcome",
  "hub.community.joinRequests.welcomed": "The gardener was welcomed.",
  "hub.community.stewardRequests.title": "Steward Access Requests",
  "hub.community.stewardRequests.description": "Assign the steward role to the account shown.",
  "hub.community.stewardRequests.approve": "Approve Steward Access",
  "hub.community.stewardRequests.confirmed": "Steward access was confirmed.",
  "hub.community.stewardRequests.pending": "Steward assignment is pending.",
};

const GARDEN = "0x1111111111111111111111111111111111111111";

const onCountGrant = vi.fn();

function queueUi(onRead: (kind: string, waiting: number) => void, gardenAddress: string = GARDEN) {
  return (
    <IntlProvider locale="en" messages={messages}>
      <CommunityJoinRequests
        gardenAddress={gardenAddress as Address}
        onRead={onRead}
        onCountGrant={onCountGrant}
      />
    </IntlProvider>
  );
}

function renderQueue(onRead: (kind: string, waiting: number) => void = () => {}) {
  return render(queueUi(onRead));
}

describe("CommunityJoinRequests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rateLimitedRecently = false;
    mutationError = null;
    stewardship = false;
    grantAtStart = false;
    grantFromSignature = true;
    grantError = null;
    grantErrorFromSignature = null;
  });

  it("renews the account-wide grant when a shown queue has lost it, then reads again", async () => {
    grantAtStart = true;
    const user = userEvent.setup();
    renderQueue();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument()
    );
    expect(loadQueue).toHaveBeenCalledOnce();

    // The grant lapsed or was refused while the queue was on screen.
    act(() => setGrantForTest(false));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(requestStewardGrant).toHaveBeenCalledOnce();
    await waitFor(() => expect(loadQueue).toHaveBeenCalledTimes(2));
  });

  it("shows the renewal error when renewing the grant fails on a loaded queue", async () => {
    grantAtStart = true;
    const user = userEvent.setup();
    renderQueue();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument()
    );
    expect(loadQueue).toHaveBeenCalledOnce();

    // The grant lapsed while the queue was on screen, and renewing it fails.
    grantErrorFromSignature = new GardenJoinRequestTransportError(
      "down",
      503,
      "provider_unavailable"
    );
    act(() => setGrantForTest(false));
    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(requestStewardGrant).toHaveBeenCalledOnce();
    expect(loadQueue).toHaveBeenCalledOnce();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This isn’t available right now. Please try again later."
    );
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it("keeps a cancelled renewal signature quiet on a loaded queue", async () => {
    grantAtStart = true;
    grantFromSignature = false;
    const user = userEvent.setup();
    renderQueue();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument()
    );
    expect(loadQueue).toHaveBeenCalledOnce();

    // The grant lapsed while the queue was on screen, and the steward cancels the signature.
    act(() => setGrantForTest(false));
    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(requestStewardGrant).toHaveBeenCalledOnce();
    expect(loadQueue).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Even if a cancellation error surfaces on stewardGrant.error, keep it quiet.
    grantErrorFromSignature = new Error("User rejected the request.");
    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(requestStewardGrant).toHaveBeenCalledTimes(2);
    expect(loadQueue).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says why the sign-in grant could not be kept, and offers to ask again", () => {
    grantError = new GardenJoinRequestTransportError("down", 503, "provider_unavailable");
    renderQueue();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This isn’t available right now. Please try again later."
    );
    expect(screen.getByRole("button", { name: "Check Who's Asking" })).toBeEnabled();
  });

  it("shows who is asking as the page opens, with no signature, after Hub sign-in (PRD-1694)", async () => {
    grantAtStart = true;
    const onRead = vi.fn();
    renderQueue(onRead);
    await waitFor(() => expect(loadQueue).toHaveBeenCalledWith({ allowSignature: false }));
    await waitFor(() => expect(onRead).toHaveBeenCalledWith("garden_membership", 1));
    expect(requestStewardGrant).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Check Who's Asking" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("reads on its own once, and leaves a refused or failed read to the steward's button", async () => {
    grantAtStart = true;
    loadQueue.mockRejectedValueOnce(new Error("refused"));
    renderQueue();
    await waitFor(() => expect(loadQueue).toHaveBeenCalledOnce());
    // Give a looping read every chance to run again.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(loadQueue).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Check Who's Asking" })).toBeInTheDocument();
  });

  it("reads nothing when the sign-in signature was declined, until the steward asks", async () => {
    grantFromSignature = false;
    const user = userEvent.setup();
    renderQueue();
    await user.click(screen.getByRole("button", { name: "Check Who's Asking" }));
    expect(requestStewardGrant).toHaveBeenCalledOnce();
    expect(loadQueue).not.toHaveBeenCalled();
  });

  it("loads explicitly and welcomes through the on-chain membership operation first", async () => {
    const user = userEvent.setup();
    renderQueue();
    expect(loadQueue).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Check Who's Asking" }));
    // The click asks for the one sign-in signature; the queue reads with the grant it earns.
    expect(requestStewardGrant).toHaveBeenCalledOnce();
    await waitFor(() => expect(loadQueue).toHaveBeenCalledOnce());

    await user.click(screen.getByRole("button", { name: "Welcome" }));
    await waitFor(() => expect(addGardener).toHaveBeenCalledOnce());
    expect(addGardener).toHaveBeenCalledWith("0x2222222222222222222222222222222222222222", {
      trackMemberAnalytics: false,
    });
    await waitFor(() =>
      expect(resolveRequest).toHaveBeenCalledWith("request-1", {
        action: "welcome",
        expectedRevision: 0,
      })
    );
  });

  it("tells the Members tab how many wait only after a finished read (DL-134)", async () => {
    const onRead = vi.fn();
    const user = userEvent.setup();
    renderQueue(onRead);
    // Opening the queue reads nothing: the count never asks for a signature.
    expect(loadQueue).not.toHaveBeenCalled();
    expect(onRead).not.toHaveBeenCalled();

    // A failed read says nothing about how many wait.
    loadQueue.mockRejectedValueOnce(new Error("offline"));
    await user.click(screen.getByRole("button", { name: "Check Who's Asking" }));
    await waitFor(() => expect(loadQueue).toHaveBeenCalledOnce());
    expect(onRead).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Check Who's Asking" }));
    await waitFor(() => expect(onRead).toHaveBeenCalledWith("garden_membership", 1));
  });

  it("says what checking does, then hands over the grant a signed read returns", async () => {
    const user = userEvent.setup();
    renderQueue();
    expect(screen.getByText(/show how many wait on the Members tab/)).toBeInTheDocument();
    expect(onCountGrant).not.toHaveBeenCalled();

    // An older service returns no grant, and a failed read has none to give.
    await user.click(screen.getByRole("button", { name: "Check Who's Asking" }));
    loadQueue.mockRejectedValueOnce(new Error("offline"));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(loadQueue).toHaveBeenCalledTimes(2));
    expect(onCountGrant).not.toHaveBeenCalled();

    const countGrant = { token: "grant.token", expiresAt: 4_000_000_000 };
    loadQueue.mockResolvedValueOnce({ ok: true, items: [], countGrant });
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(onCountGrant).toHaveBeenCalledWith(countGrant));
  });

  it("starts another garden's queue unchecked, so one garden's read never counts for it", async () => {
    const user = userEvent.setup();
    const { rerender } = renderQueue();
    await user.click(screen.getByRole("button", { name: "Check Who's Asking" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument()
    );

    const onRead = vi.fn();
    rerender(queueUi(onRead, "0x3333333333333333333333333333333333333333"));

    expect(screen.getByRole("button", { name: "Check Who's Asking" })).toBeInTheDocument();
    expect(onRead).not.toHaveBeenCalled();
  });

  it("requires and sends a decline reason", async () => {
    const user = userEvent.setup();
    renderQueue();
    await user.click(screen.getByRole("button", { name: "Decline" }));
    const reason = screen.getByLabelText(/Reason for declining/);
    expect(reason).toHaveAttribute("maxlength", "500");
    await user.type(reason, "No capacity this season.");
    await user.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() =>
      expect(resolveRequest).toHaveBeenCalledWith("request-1", {
        action: "decline",
        expectedRevision: 0,
        reason: "No capacity this season.",
      })
    );
  });

  it("resolves an already-held membership after the role operation confirms success", async () => {
    addGardener.mockResolvedValueOnce({
      success: true,
    });
    resolveRequest.mockResolvedValueOnce({ ok: true, pendingOnchainMembership: false });
    const user = userEvent.setup();
    renderQueue();

    await user.click(screen.getByRole("button", { name: "Welcome" }));

    await waitFor(() =>
      expect(resolveRequest).toHaveBeenCalledWith("request-1", {
        action: "welcome",
        expectedRevision: 0,
      })
    );
    expect(await screen.findByText("The gardener was welcomed.")).toBeVisible();
  });

  it("treats a declined signature as a choice, not a failure", async () => {
    resolveRequest.mockRejectedValueOnce(new Error("User rejected the request."));
    const user = userEvent.setup();
    renderQueue();

    await user.click(screen.getByRole("button", { name: "Welcome" }));
    await waitFor(() => expect(resolveRequest).toHaveBeenCalledOnce());

    await waitFor(() => expect(screen.getByRole("button", { name: "Welcome" })).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows decline failures inside the open dialog", async () => {
    resolveRequest.mockRejectedValueOnce(new Error("The request changed. Refresh and retry."));
    const user = userEvent.setup();
    renderQueue();

    await user.click(screen.getByRole("button", { name: "Decline" }));
    const reason = screen.getByLabelText(/Reason for declining/);
    await user.type(reason, "No capacity this season.");
    await user.click(screen.getByRole("button", { name: "Decline" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The request changed. Refresh and retry."
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(reason).toHaveValue("No capacity this season.");
  });

  it("shows aggregate request pressure without exposing applicant details", () => {
    rateLimitedRecently = true;
    renderQueue();

    expect(screen.getByRole("status")).toHaveTextContent(
      "Some people couldn't ask to join recently because of the rate limit."
    );
  });

  it("renders resolution transport errors through locale messages", () => {
    mutationError = new GardenJoinRequestTransportError(
      "The request changed. Refresh and retry.",
      409,
      "resolution_conflict"
    );

    renderQueue();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This changed or was already used. Check its status and try again."
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      "The request changed. Refresh and retry."
    );
  });

  it("assigns the steward role for stewardship requests and never gardener membership", async () => {
    stewardship = true;
    const user = userEvent.setup();
    renderQueue();
    await user.click(screen.getByRole("button", { name: "Approve Steward Access" }));
    await waitFor(() =>
      expect(addSteward).toHaveBeenCalledWith("0x2222222222222222222222222222222222222222", {
        trackMemberAnalytics: false,
      })
    );
    expect(addGardener).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Welcome" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(resolveRequest).toHaveBeenCalledWith("request-1", {
        action: "welcome",
        expectedRevision: 0,
      })
    );
    expect(await screen.findByText("Steward access was confirmed.")).toBeVisible();
  });

  it("keeps a stewardship request pending when the assigned role is not confirmed", async () => {
    stewardship = true;
    resolveRequest.mockResolvedValueOnce({
      ok: true,
      pendingOnchainMembership: false,
      pendingOnchainRole: true,
    } as Awaited<ReturnType<typeof resolveRequest>>);
    const user = userEvent.setup();
    renderQueue();
    await user.click(screen.getByRole("button", { name: "Approve Steward Access" }));
    expect(await screen.findByText("Steward assignment is pending.")).toBeVisible();
    expect(screen.queryByText("Steward access was confirmed.")).not.toBeInTheDocument();
  });

  it("keeps a cancelled steward assignment undecided without an error", async () => {
    stewardship = true;
    addSteward.mockRejectedValueOnce(new Error("User rejected the request."));
    const user = userEvent.setup();
    renderQueue();
    await user.click(screen.getByRole("button", { name: "Approve Steward Access" }));
    await waitFor(() => expect(addSteward).toHaveBeenCalledOnce());
    expect(resolveRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve Steward Access" })).toBeEnabled();
  });

  it.each([
    false,
    true,
  ])("does not sign a resolution when assignment fails (steward=%s)", async (isSteward) => {
    stewardship = isSteward;
    const assign = isSteward ? addSteward : addGardener;
    assign.mockResolvedValueOnce({
      success: false,
      error: { name: "OperationFailed", message: "Role assignment failed." },
    });
    const user = userEvent.setup();
    renderQueue();
    await user.click(
      screen.getByRole("button", { name: isSteward ? "Approve Steward Access" : "Welcome" })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Role assignment failed.");
    expect(resolveRequest).not.toHaveBeenCalled();
    expect(screen.queryByText("Steward access was confirmed.")).not.toBeInTheDocument();
  });

  it.each([
    false,
    true,
  ])("does not sign a resolution after an operation reports cancellation (steward=%s)", async (isSteward) => {
    stewardship = isSteward;
    const assign = isSteward ? addSteward : addGardener;
    assign.mockResolvedValueOnce({
      success: false,
      error: { name: "UserRejected", message: "User rejected the request." },
    });
    const user = userEvent.setup();
    renderQueue();
    await user.click(
      screen.getByRole("button", { name: isSteward ? "Approve Steward Access" : "Welcome" })
    );
    await waitFor(() => expect(assign).toHaveBeenCalledOnce());
    expect(resolveRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
