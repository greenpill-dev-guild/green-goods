import {
  useGardenMemberContributions,
  useGardenMemberReadiness,
} from "@green-goods/shared/hooks/garden/useGardenMemberContributions";
import type { RoleRemovalApi } from "@green-goods/shared/hooks/garden/useGardenOperations";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type { Address } from "@green-goods/shared/types/domain";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, RouterProvider, useNavigate, useSearchParams } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../__tests__/test-utils";
import { CommunityMembersDialogs } from "./CommunityMembersDialogs";
import { CommunityMembersTab } from "./CommunityMembersTab";
import {
  storyDirectory,
  storyGarden,
  storyRoleMembers,
  storyRoleSummary,
} from "./communityStoryFixtures";

const mockMemberEmails = vi.hoisted(() => ({ current: {} as Record<string, string> }));
const { mockRemoveRoles, mockRemovalAccount, mockToastError } = vi.hoisted(() => ({
  mockRemoveRoles: vi.fn<RoleRemovalApi["remove"]>(),
  mockRemovalAccount: { current: null as Address | null },
  mockToastError: vi.fn(),
}));

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: {
    error: mockToastError,
    info: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenMemberContributions", () => ({
  useGardenMemberContributions: vi.fn(() => ({ canView: false, byAccount: {} })),
  useGardenMemberReadiness: vi.fn(() => ({ canView: false, byAccount: {} })),
}));
// Members' emails come from the agent through the steward read grant; this view keeps none here.
vi.mock("@green-goods/shared/hooks/garden/useGardenJoinRequests", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGardenMemberEmails: () => ({
    emails: mockMemberEmails.current,
    isLoading: false,
    isError: false,
  }),
  useMemberEmailEntryAvailable: () => false,
  useMemberEmailAccount: () => ({ resolveEmail: vi.fn(), isResolving: false, reset: vi.fn() }),
  useMemberEmailNotices: () => vi.fn(async () => undefined),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenMemberHistory", () => ({
  useGardenMemberHistory: () => ({
    members: [
      {
        garden: storyGarden.id,
        account: storyDirectory[0].address,
        joinedAt: Date.UTC(2026, 5, 12, 12),
        memberSince: Date.UTC(2026, 5, 12, 12),
        roleSince: { owner: Date.UTC(2026, 5, 12, 12) },
      },
    ],
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("@green-goods/shared/hooks/garden/useGardenOperations", () => ({
  useGardenOperations: () => ({ isLoading: false }),
  useAddMembersBatch: () => ({
    hold: null,
    saved: [],
    lastReadAt: 0,
    isSettlingHold: false,
    available: false,
  }),
  useRemoveMemberRoles: () => ({
    account: mockRemovalAccount.current,
    check: vi.fn(),
    remove: mockRemoveRoles,
  }),
  useSubRoleCheck: () => vi.fn(),
}));
// The steward has an ENS name; the owner has none, so their row shows a short address.
vi.mock("@green-goods/shared/hooks/ens/useAddressDisplayName", () => ({
  useAddressDisplayName: (address: string) => {
    const name = address === storyDirectory[1]?.address ? "ana-souza.eth" : null;
    return { preferredName: name, display: name ?? `${address.slice(0, 6)}…` };
  },
}));
vi.mock("./CommunityJoinRequests", () => ({
  CommunityJoinRequests: () => null,
}));
vi.mock("@/components/Garden/AddMembersDialog", () => ({
  AddMembersDialog: () => null,
}));
vi.mock("@green-goods/shared/utils/blockchain/ens", () => ({
  resolveEnsName: async () => null,
}));
// Each member is a person row: nobody here has a photo or a Green Goods name, so the row
// reads neither from a wallet nor the network.
vi.mock("@green-goods/shared/hooks/profile/useProfileAvatar", async (importOriginal) => ({
  ...(await importOriginal()),
  useResolvedProfileAvatar: () => ({ avatarUri: null, isLoading: false }),
}));
vi.mock("@green-goods/shared/hooks/ens/useGreenGoodsEnsName", () => ({
  useGreenGoodsEnsName: () => ({ data: null }),
}));

function MembersHarness({
  canManage = true,
  isOwner = true,
  memberCount = storyDirectory.length,
  memberSearch = "",
  roleSummary = storyRoleSummary,
  scheduleBackgroundRefetch,
  visibleDirectory = storyDirectory,
  dropOnRefetchAddress,
}: {
  canManage?: boolean;
  isOwner?: boolean;
  memberCount?: number;
  memberSearch?: string;
  roleSummary?: typeof storyRoleSummary;
  scheduleBackgroundRefetch?: () => void;
  visibleDirectory?: typeof storyDirectory;
  dropOnRefetchAddress?: Address;
}) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [directory, setDirectory] = useState(visibleDirectory);
  const handleRefetch = () => {
    scheduleBackgroundRefetch?.();
    if (dropOnRefetchAddress) {
      setDirectory((current) =>
        current.filter(
          (entry) => entry.address.toLowerCase() !== dropOnRefetchAddress.toLowerCase()
        )
      );
    }
  };

  return (
    <>
      <CommunityMembersDialogs
        garden={storyGarden}
        canManage={canManage}
        canManageStewards={false}
        closeMembersModal={() => navigate(`/community/members?gardenId=${storyGarden.id}`)}
        isOwner={isOwner}
        roleMembers={storyRoleMembers}
        scheduleBackgroundRefetch={handleRefetch}
        selectedItem={searchParams.get("item")}
      />
      <CommunityMembersTab
        garden={storyGarden}
        canManage={canManage}
        isOwner={isOwner}
        memberCount={dropOnRefetchAddress ? directory.length : memberCount}
        memberSearch={memberSearch}
        noteJoinRequestsRead={() => {}}
        keepJoinRequestCountGrant={() => {}}
        roleSummary={roleSummary}
        scheduleBackgroundRefetch={handleRefetch}
        setMemberSearch={() => {}}
        visibleDirectory={dropOnRefetchAddress ? directory : visibleDirectory}
      />
    </>
  );
}

// Manage Roles guards its picks against Back, so the harness runs in a data router.
function renderMembers(props: Parameters<typeof MembersHarness>[0] = {}) {
  const router = createMemoryRouter([{ path: "*", element: <MembersHarness {...props} /> }], {
    initialEntries: [`/community/members?gardenId=${storyGarden.id}`],
  });
  return renderWithProviders(<RouterProvider router={router} />);
}

describe("CommunityMembersTab", () => {
  beforeEach(() => {
    vi.mocked(useGardenMemberContributions).mockReturnValue({ canView: false, byAccount: {} });
    vi.mocked(useGardenMemberReadiness).mockReturnValue({ canView: false, byAccount: {} });
    mockRemoveRoles.mockReset();
    mockRemovalAccount.current = null;
    mockToastError.mockReset();
    mockMemberEmails.current = {};
  });

  it("shows each member's readiness stage, its evidence and a hint, and filters by stage", async () => {
    const user = userEvent.setup();
    const [owner, steward] = storyDirectory;
    vi.mocked(useGardenMemberReadiness).mockReturnValue({
      canView: true,
      byAccount: {
        [owner.address.toLowerCase()]: {
          status: "read",
          stage: "contributing",
          firstSentAt: Date.UTC(2026, 6, 1, 12),
          firstApprovedAt: Date.UTC(2026, 6, 3, 12),
        },
        [steward.address.toLowerCase()]: {
          status: "read",
          stage: "registered",
          firstSentAt: null,
          firstApprovedAt: null,
        },
      },
    });
    renderMembers();
    // Roles until the mode is chosen; the read is asked for only once it is.
    expect(screen.queryByText("Contributing")).not.toBeInTheDocument();
    expect(useGardenMemberReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );
    await user.click(screen.getByRole("button", { name: "Readiness" }));

    expect(useGardenMemberReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true })
    );
    expect(screen.getByText("First work approved Jul 3, 2026")).toBeInTheDocument();
    expect(screen.getByText("Nothing needed now")).toBeInTheDocument();
    expect(screen.getByText("Help them send a first report")).toBeInTheDocument();
    expect(
      screen.getByText(/people who share a phone are not counted separately/)
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Readiness stage"), "registered");
    expect(screen.queryByText("First work approved Jul 3, 2026")).not.toBeInTheDocument();
    expect(screen.getByText("Help them send a first report")).toBeInTheDocument();
  });

  it("offers no readiness mode to a member who may not read the records", () => {
    renderMembers();
    expect(screen.queryByRole("button", { name: "Readiness" })).not.toBeInTheDocument();
  });
  it("keeps contribution first and appends garden membership for roomier rows", () => {
    vi.mocked(useGardenMemberContributions).mockReturnValue({
      canView: true,
      byAccount: {
        [storyDirectory[0].address.toLowerCase()]: {
          status: "recorded",
          at: Date.UTC(2026, 10, 15, 12),
        },
      },
    });
    renderMembers();
    expect(screen.getByText("Contributed Nov 15, 2026")).toBeInTheDocument();
    expect(screen.getByText("Joined Jun 12, 2026")).toBeInTheDocument();
    const facts = screen.getByText("Contributed Nov 15, 2026").closest(".gg-item-row-detail-list");
    expect(facts?.textContent).toMatch(/^Contributed Nov 15, 2026.*Joined Jun 12, 2026$/);
    expect(useGardenMemberContributions).toHaveBeenCalledWith({
      garden: storyGarden,
      accounts: storyDirectory.map((entry) => entry.address),
    });
  });
  it("keeps the membership row fact for non-managers even when cached contributions exist", () => {
    vi.mocked(useGardenMemberContributions).mockReturnValue({
      canView: false,
      byAccount: {
        [storyDirectory[0].address.toLowerCase()]: {
          status: "recorded",
          at: Date.UTC(2026, 10, 15, 12),
        },
      },
    });
    renderMembers();
    expect(screen.queryByText(/Contributed/)).not.toBeInTheDocument();
    expect(screen.getByText("Joined Jun 12, 2026")).toBeInTheDocument();
  });

  it("keeps filters count-free, hides empty roles and puts each role count in the Members rail", () => {
    // The steward also evaluates: three role seats held by two people (DL-049).
    const roleSummary = storyRoleSummary.map((entry) =>
      entry.role === "evaluator" ? { ...entry, count: 1 } : entry
    );
    renderMembers({ memberCount: 2, roleSummary });

    const rail = screen
      .getByRole("heading", { name: "Members" })
      .closest<HTMLElement>('[data-component="AdminCard"]')!;
    for (const entry of roleSummary) {
      const rows = rail.querySelectorAll('[data-component="FactRow"]');
      const row = [...rows][roleSummary.indexOf(entry)] as HTMLElement;
      expect(within(row).getByText(String(entry.count))).toBeInTheDocument();
    }
    const directory = screen.getByRole("heading", { name: "Member Directory" });
    expect(directory.nextElementSibling).toHaveTextContent("2 members");
    expect(screen.getByRole("button", { name: "Evaluators" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /\(\d+\)/ })).not.toBeInTheDocument();
    for (const entry of roleSummary.filter((entry) => entry.count === 0)) {
      expect(
        screen.queryByRole("button", { name: new RegExp(entry.role, "i") })
      ).not.toBeInTheDocument();
    }
  });

  it("opens Manage Roles for everyone from the header, or for one person from their row", async () => {
    const user = userEvent.setup();
    renderMembers();

    const [header, firstRow, secondRow] = screen.getAllByRole("link", { name: "Manage Roles" });
    expect(header).toHaveAttribute("href", expect.not.stringContaining("member="));
    await user.click(secondRow!);

    const dialog = await screen.findByRole("dialog", { name: "Manage Roles" });
    expect(within(dialog).getByRole("button", { name: "Show Everyone" })).toBeInTheDocument();
    expect(dialog.querySelectorAll("[data-component='ManageRolesPersonRow']")).toHaveLength(1);
    expect(within(dialog).getByRole("textbox")).toHaveValue("");
    expect(firstRow).toBeInTheDocument();
  });

  it("names a member by the email stewards may see only while they have no other name", () => {
    mockMemberEmails.current = {
      [storyDirectory[0]!.address.toLowerCase()]: "amara@example.org",
      [storyDirectory[1]!.address.toLowerCase()]: "ana@example.org",
    };
    renderMembers();

    expect(screen.getByText("amara@example.org")).toBeInTheDocument();
    // A Green Goods or ENS name wins: the email is only the name the list holds for them.
    expect(screen.getByText("ana-souza.eth")).toBeInTheDocument();
    expect(screen.queryByText("ana@example.org")).not.toBeInTheDocument();
  });

  it("finds a member by the name their row shows", () => {
    renderMembers({ memberSearch: "ana" });

    expect(screen.getByText("ana-souza.eth")).toBeInTheDocument();
    expect(screen.queryByText(`${storyDirectory[0]!.address.slice(0, 6)}…`)).toBeNull();
  });

  it("renders the directory inside a filling scroll-inside card from sm upward", () => {
    const { container } = renderMembers();

    const directoryCard = screen
      .getByRole("heading", { name: "Member Directory" })
      .closest('[data-component="AdminCard"]');
    expect(directoryCard).toHaveAttribute("data-scrollable", "true");
    expect(directoryCard).toHaveClass("flex-1", "min-h-0");
    const scrollBody = container.querySelector(
      '[data-component="AdminCardBody"][data-scrollable="true"]'
    );
    expect(scrollBody).toBeInTheDocument();
    expect(scrollBody).toHaveClass("sm:absolute", "sm:inset-0");
    expect(screen.queryByRole("link", { name: "Remove Member" })).toBeNull();
  });

  it("shows 10 rows then Show More on phone viewports without a Previous/Next pager", async () => {
    const originalMatchMedia = window.matchMedia;
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 639px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      const user = userEvent.setup();
      const longDirectory = Array.from({ length: 13 }, (_, index) => ({
        address:
          `0x${String(index + 1).padStart(40, "a")}` as (typeof storyDirectory)[number]["address"],
        roles: ["gardener"] as (typeof storyDirectory)[number]["roles"],
      }));
      renderMembers({ memberCount: longDirectory.length, visibleDirectory: longDirectory });

      expect(screen.getAllByRole("listitem")).toHaveLength(10);
      expect(screen.queryByRole("button", { name: /previous|next/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Show More" }));
      expect(screen.getAllByRole("listitem")).toHaveLength(13);
      expect(screen.queryByRole("button", { name: "Show More" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Remove .* from garden/i })).toBeNull();
    } finally {
      vi.stubGlobal("matchMedia", originalMatchMedia);
    }
  });

  describe("inline member removal (PRD-1730)", () => {
    const GARDENER_ADDRESS = "0x3333333333333333333333333333333333333333" as Address;
    const MULTI_ROLE_ADDRESS = "0x4444444444444444444444444444444444444444" as Address;
    const directoryWithGardener = [
      ...storyDirectory,
      { address: GARDENER_ADDRESS, roles: ["gardener"] as const },
    ] as typeof storyDirectory;
    const summaryWithGardener = storyRoleSummary.map((entry) =>
      entry.role === "gardener" ? { ...entry, count: 1 } : entry
    );

    it("walks confirm open -> waiting for wallet -> pending transaction -> removed after refetch", async () => {
      const user = userEvent.setup();
      const scheduleBackgroundRefetch = vi.fn();
      let resolveRemoval!: (outcomes: Awaited<ReturnType<RoleRemovalApi["remove"]>>) => void;
      let capturedEvents: Parameters<RoleRemovalApi["remove"]>[1];
      mockRemoveRoles.mockImplementationOnce((_rows, events) => {
        capturedEvents = events;
        return new Promise((resolve) => {
          resolveRemoval = resolve;
        });
      });

      renderMembers({
        isOwner: true,
        memberCount: directoryWithGardener.length,
        roleSummary: summaryWithGardener,
        visibleDirectory: directoryWithGardener,
        scheduleBackgroundRefetch,
        dropOnRefetchAddress: storyDirectory[1]!.address,
      });

      await user.click(screen.getByRole("button", { name: "Remove ana-souza.eth from garden" }));

      expect(screen.getByText("Remove ana-souza.eth?")).toBeInTheDocument();
      expect(screen.getByText("Their approved work stays on record.")).toBeInTheDocument();

      const removeButton = screen.getByRole("button", { name: "Remove" });
      await user.click(removeButton);

      // Waiting for wallet; clicking again while in flight does not send twice.
      expect(screen.getByText("Confirm in your wallet")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
      expect(removeButton).toHaveAttribute("aria-busy", "true");
      await user.click(removeButton);
      expect(mockRemoveRoles).toHaveBeenCalledTimes(1);
      expect(mockRemoveRoles).toHaveBeenCalledWith(
        [{ address: storyDirectory[1]!.address, role: "steward" }],
        expect.objectContaining({
          onSending: expect.any(Function),
          onPending: expect.any(Function),
        })
      );

      // Broadcast transitions to pending transaction.
      act(() => {
        capturedEvents?.onPending?.({ address: storyDirectory[1]!.address, role: "steward" });
      });
      expect(screen.getByText("Confirming…")).toBeInTheDocument();

      // Confirmed removal triggers refetch and the row leaves the list.
      await act(async () => {
        resolveRemoval([{ status: "removed", transactionHash: `0x${"11".repeat(32)}` }]);
      });
      await waitFor(() => expect(scheduleBackgroundRefetch).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("ana-souza.eth")).not.toBeInTheDocument();
    });

    it("cancels inline confirmation without sending a transaction", async () => {
      const user = userEvent.setup();
      renderMembers({
        isOwner: true,
        memberCount: directoryWithGardener.length,
        roleSummary: summaryWithGardener,
        visibleDirectory: directoryWithGardener,
      });

      await user.click(screen.getByRole("button", { name: "Remove ana-souza.eth from garden" }));
      expect(screen.getByText("Remove ana-souza.eth?")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Cancel" }));

      expect(screen.queryByText("Remove ana-souza.eth?")).not.toBeInTheDocument();
      expect(screen.getByText("ana-souza.eth")).toBeInTheDocument();
      expect(mockRemoveRoles).not.toHaveBeenCalled();
    });

    it("keeps the row on a declined wallet prompt, shows the error, and lets the steward retry", async () => {
      const user = userEvent.setup();
      const scheduleBackgroundRefetch = vi.fn();
      mockRemoveRoles
        .mockResolvedValueOnce([{ status: "declined" }])
        .mockResolvedValueOnce([{ status: "removed", transactionHash: `0x${"22".repeat(32)}` }]);

      renderMembers({
        isOwner: true,
        memberCount: directoryWithGardener.length,
        roleSummary: summaryWithGardener,
        visibleDirectory: directoryWithGardener,
        scheduleBackgroundRefetch,
        dropOnRefetchAddress: storyDirectory[1]!.address,
      });

      await user.click(screen.getByRole("button", { name: "Remove ana-souza.eth from garden" }));
      await user.click(screen.getByRole("button", { name: "Remove" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Transaction canceled. Try again when you're ready.");
      expect(scheduleBackgroundRefetch).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(scheduleBackgroundRefetch).toHaveBeenCalledTimes(1));
      expect(mockRemoveRoles).toHaveBeenCalledTimes(2);
      expect(screen.queryByText("ana-souza.eth")).not.toBeInTheDocument();
    });

    it("surfaces contract errors via parseContractError/formatErrorForToast and retries only remaining roles", async () => {
      const user = userEvent.setup();
      const scheduleBackgroundRefetch = vi.fn();
      const directory = [
        ...storyDirectory,
        { address: MULTI_ROLE_ADDRESS, roles: ["evaluator", "gardener"] as const },
      ] as typeof storyDirectory;
      const summary = storyRoleSummary.map((entry) =>
        entry.role === "evaluator" || entry.role === "gardener" ? { ...entry, count: 1 } : entry
      );

      mockRemoveRoles
        .mockResolvedValueOnce([
          { status: "removed", transactionHash: `0x${"33".repeat(32)}` },
          { status: "failed", reason: "0xd8cae624" },
        ])
        .mockResolvedValueOnce([{ status: "removed", transactionHash: `0x${"44".repeat(32)}` }]);

      renderMembers({
        isOwner: true,
        memberCount: directory.length,
        roleSummary: summary,
        visibleDirectory: directory,
        scheduleBackgroundRefetch,
      });

      await user.click(screen.getByRole("button", { name: /Remove 0x44\.\.\.444 from garden/i }));
      await user.click(screen.getByRole("button", { name: "Remove" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Only the garden owner can perform this action");
      expect(toastService.error).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Not Garden Owner",
          message: "Only the garden owner can perform this action",
        })
      );
      expect(scheduleBackgroundRefetch).toHaveBeenCalledTimes(1);

      // Retrying sends only the unsettled gardener role — never re-sending evaluator.
      await user.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(mockRemoveRoles).toHaveBeenCalledTimes(2));
      expect(mockRemoveRoles).toHaveBeenNthCalledWith(
        2,
        [{ address: MULTI_ROLE_ADDRESS, role: "gardener" }],
        expect.any(Object)
      );
    });

    it("enforces role and self-removal rules: hides Remove for non-managers, self, owner, and other stewards", () => {
      mockRemovalAccount.current = storyDirectory[1]!.address;

      const stewardRender = renderMembers({
        canManage: true,
        isOwner: false,
        memberCount: directoryWithGardener.length,
        roleSummary: summaryWithGardener,
        visibleDirectory: directoryWithGardener,
      });

      // Steward can remove the gardener, but not the owner or themselves (steward).
      expect(
        screen.queryByRole("button", { name: /Remove 0x11\.\.\.111 from garden/i })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Remove ana-souza.eth from garden" })
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Remove 0x33\.\.\.333 from garden/i })
      ).toBeInTheDocument();
      stewardRender.unmount();

      // Non-manager sees no Remove action at all.
      renderMembers({
        canManage: false,
        isOwner: false,
        memberCount: directoryWithGardener.length,
        roleSummary: summaryWithGardener,
        visibleDirectory: directoryWithGardener,
      });
      expect(screen.queryByRole("button", { name: /Remove .* from garden/i })).toBeNull();
    });
  });
});
