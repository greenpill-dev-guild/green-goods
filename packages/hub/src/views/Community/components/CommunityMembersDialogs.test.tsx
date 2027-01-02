import {
  buildCommunityViewActions,
  resolveCommunityMode,
} from "@green-goods/shared/hooks/hub-ui/community/community.utils";
import type { useAddMembersBatch } from "@green-goods/shared/hooks/garden/useGardenOperations";
import type { Address, GardenMemberHistory } from "@green-goods/shared/types/domain";
import type { GardenRole } from "@green-goods/shared/utils/blockchain/garden-roles";
import { createMemoryRouter, RouterProvider, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
  within,
} from "@/__tests__/test-utils";
import { AdminViewActions } from "@/components/AdminViewActions";
import { grantableRoles, rosterForViewer } from "@/components/Garden/manageRoles";
import { CommunityMembersDialogs } from "./CommunityMembersDialogs";
import { storyGarden, storyRoleMembers } from "./communityStoryFixtures";

const addGardener = vi.hoisted(() => vi.fn());
const addSteward = vi.hoisted(() => vi.fn());
const addEvaluator = vi.hoisted(() => vi.fn());
const checkSubRoles = vi.hoisted(() => vi.fn());
const memberHistory = vi.hoisted(() => ({ members: [] as GardenMemberHistory[], isError: false }));
const removeOwner = vi.hoisted(() => vi.fn());
const scheduleBackgroundRefetch = vi.hoisted(() => vi.fn());
type AddMembersBatch = ReturnType<typeof useAddMembersBatch>;
const batchState = vi.hoisted(() => ({ available: false, add: vi.fn<AddMembersBatch["add"]>() }));

// The chain and the wallet are this suite's edges; the action, the URL and the dialogs are real.
vi.mock("@green-goods/shared/hooks/garden/useGardenOperations", () => ({
  useGardenOperations: () => ({
    isLoading: false,
    addGardener,
    addSteward,
    addEvaluator,
    removeOwner,
  }),
  useAddMembersBatch: () => ({
    hold: null,
    saved: [],
    lastReadAt: 0,
    isSettlingHold: false,
    available: batchState.available,
    add: batchState.add,
    signaturesFor: (roles: readonly GardenRole[]) => Math.ceil(roles.length / 10),
  }),
  useRemoveMemberRoles: () => ({ account: null, check: vi.fn(), remove: vi.fn() }),
  useSubRoleCheck: () => checkSubRoles,
}));
vi.mock("@green-goods/shared/hooks/profile/useProfileAvatar", async (importOriginal) => ({
  ...(await importOriginal()),
  useResolvedProfileAvatar: () => ({ avatarUri: null, isLoading: false }),
}));
vi.mock("@green-goods/shared/hooks/garden/useGardenMemberContributions", () => ({
  useGardenMemberContributions: () => ({ canView: false, byAccount: {} }),
  useGardenMemberReadiness: () => ({ canView: false, byAccount: {} }),
}));
// Members' emails come from the agent through the steward read grant; this view keeps none here.
vi.mock("@green-goods/shared/hooks/garden/useGardenJoinRequests", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGardenMemberEmails: () => ({ emails: {}, isLoading: false, isError: false }),
  useMemberEmailEntryAvailable: () => false,
  useMemberEmailAccount: () => ({ resolveEmail: vi.fn(), isResolving: false, reset: vi.fn() }),
  useMemberEmailNotices: () => vi.fn(async () => undefined),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenMemberHistory", () => ({
  useGardenMemberHistory: () => ({
    members: memberHistory.members,
    isLoading: false,
    isError: memberHistory.isError,
    refetch: vi.fn(),
  }),
}));
vi.mock("@green-goods/shared/hooks/blockchain/useEnsAddress", () => ({
  useEnsAddress: () => ({ data: null, isFetching: false }),
}));
vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", () => ({
  useEnsName: () => ({ data: null }),
  useEnsNames: () => new Map(),
}));
vi.mock("@green-goods/shared/hooks/ens/useGreenGoodsEnsName", () => ({
  useGreenGoodsEnsName: () => ({ data: null }),
}));
vi.mock("@green-goods/shared/hooks/roles/useGardenRoleHat", () => ({
  useGardenRoleHat: () => ({ wearsHat: undefined }),
}));

const TAB_URL = `/community/endowment?gardenId=${storyGarden.id}`;
const NEW_MEMBER = "0x7777777777777777777777777777777777777777";

function CommunityRoute({
  canManage,
  canManageStewards,
  isOwner,
  viewerOutsideGarden,
}: {
  canManage: boolean;
  canManageStewards: boolean;
  isOwner: boolean;
  viewerOutsideGarden: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const actions = buildCommunityViewActions(
    resolveCommunityMode(location.pathname),
    canManage,
    true,
    true,
    navigate,
    { gardenAddress: storyGarden.id }
  );
  return (
    <>
      <AdminViewActions items={actions} />
      <CommunityMembersDialogs
        garden={storyGarden}
        canManage={canManage}
        canManageStewards={canManageStewards}
        isOwner={isOwner}
        viewerOutsideGarden={viewerOutsideGarden}
        closeMembersModal={() => navigate(`/community/members?gardenId=${storyGarden.id}`)}
        roleMembers={storyRoleMembers}
        scheduleBackgroundRefetch={scheduleBackgroundRefetch}
        selectedItem={new URLSearchParams(location.search).get("item")}
      />
      <button type="button" data-testid="browser-back" onClick={() => navigate(-1)} />
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
    </>
  );
}

function renderAt(
  path: string,
  {
    before,
    canManage = true,
    canManageStewards = false,
    isOwner = false,
    viewerOutsideGarden = false,
  }: RenderOptions = {}
) {
  // The dialog's close guard uses useBlocker, which needs a data router.
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <CommunityRoute
            canManage={canManage}
            canManageStewards={canManageStewards}
            isOwner={isOwner}
            viewerOutsideGarden={viewerOutsideGarden}
          />
        ),
      },
    ],
    {
      initialEntries: before ? [before, path] : [path],
      initialIndex: before ? 1 : 0,
    }
  );
  return renderWithProviders(<RouterProvider router={router} />);
}

interface RenderOptions {
  before?: string;
  canManage?: boolean;
  canManageStewards?: boolean;
  isOwner?: boolean;
  viewerOutsideGarden?: boolean;
}

const addButton = () => screen.getByRole("button", { name: "Add Member" });
const addDialog = () => screen.queryByRole("dialog", { name: "Add Members" });
const currentUrl = () => screen.getByTestId("location").textContent;
const pressBrowserBack = () => fireEvent.click(screen.getByTestId("browser-back"));
const addressField = () => screen.getByPlaceholderText("0x... or name.eth");

describe("CommunityMembersDialogs: Add Member (DL-140)", () => {
  beforeEach(() => {
    addGardener.mockClear();
    scheduleBackgroundRefetch.mockClear();
    batchState.available = false;
    batchState.add.mockReset();
    addSteward.mockReset().mockResolvedValue({ success: true });
  });

  it("gives Team only Steward for bulk additions without local garden management", async () => {
    renderAt(`${TAB_URL}&item=add-member`, { canManage: false, canManageStewards: true });
    const dialog = await screen.findByRole("dialog", { name: "Add Members" });
    expect(within(dialog).getAllByRole("option")).toHaveLength(1);
    expect(within(dialog).getByRole("option", { name: "Steward" })).toBeInTheDocument();
  });

  // PRD-1391: a Steward never changes an Owner, so an Owner's row offers a Steward nothing.
  it("offers a Steward no role to add on an Owner's row, and an Owner every row", async () => {
    const rowOf = (manage: HTMLElement, address: string) =>
      within(manage)
        .getByText(address, { exact: true })
        .closest<HTMLElement>("[data-component=ManageRolesPersonRow]")!;
    const owner = storyRoleMembers.owner[0];
    const member = storyRoleMembers.steward[0];
    const url = `/community/members?gardenId=${storyGarden.id}&item=manage-members`;

    const steward = renderAt(url, { canManage: true, isOwner: false });
    let manage = await screen.findByRole("dialog", { name: "Manage Roles" });
    expect(
      within(rowOf(manage, owner)).queryByRole("button", { name: /Add role for/ })
    ).not.toBeInTheDocument();
    expect(
      within(rowOf(manage, member)).getByRole("button", { name: /Add role for/ })
    ).toBeInTheDocument();
    steward.unmount();

    // PRD-1619: a seat on the protocol team lifts nothing on the garden's own Owner.
    const both = renderAt(url, { canManage: true, canManageStewards: true, isOwner: false });
    manage = await screen.findByRole("dialog", { name: "Manage Roles" });
    expect(
      within(rowOf(manage, owner)).queryByRole("button", { name: /Add role for/ })
    ).not.toBeInTheDocument();
    for (const role of within(rowOf(manage, owner)).queryAllByRole("checkbox")) {
      expect(role).toBeDisabled();
    }
    expect(
      within(rowOf(manage, member)).getByRole("button", { name: /Add role for/ })
    ).toBeInTheDocument();
    both.unmount();

    renderAt(url, { canManage: true, isOwner: true });
    manage = await screen.findByRole("dialog", { name: "Manage Roles" });
    expect(
      within(rowOf(manage, owner)).getByRole("button", { name: /Add role for/ })
    ).toBeInTheDocument();
  });

  // PRD-1619: typing an Owner's address reaches them no further than their row in Manage Roles.
  it("adds no role to an Owner typed by a Steward, or by the team while their rank is unread", async () => {
    const typeOwner = async () => {
      const dialog = await screen.findByRole("dialog", { name: "Add Members" });
      fireEvent.change(addressField(), { target: { value: storyRoleMembers.owner[0] } });
      return dialog;
    };
    const url = `${TAB_URL}&item=add-member`;
    const asSteward = { canManage: true };
    const asStewardOnTeam = { canManage: true, canManageStewards: true };
    const asTeamRankUnread = { canManage: false, canManageStewards: true };
    for (const viewer of [asSteward, asStewardOnTeam, asTeamRankUnread]) {
      const view = renderAt(url, viewer);
      const dialog = await typeOwner();
      await within(dialog).findByText("Only an owner can change an owner's roles.");
      expect(within(dialog).getByRole("button", { name: "Add to List" })).toBeDisabled();
      fireEvent.submit(document.getElementById("admin-add-members-dialog")!);
      view.unmount();
    }
    expect(addGardener).not.toHaveBeenCalled();
    expect(addSteward).not.toHaveBeenCalled();

    for (const viewer of [
      { canManage: true, isOwner: true },
      { ...asTeamRankUnread, viewerOutsideGarden: true },
    ]) {
      const view = renderAt(url, viewer);
      const dialog = await typeOwner();
      await waitFor(() =>
        expect(within(dialog).getByRole("button", { name: "Add to List" })).toBeEnabled()
      );
      view.unmount();
    }
  });

  it("lets Team add only Steward to an existing member through the new role picker", async () => {
    const user = userEvent.setup();
    renderAt(`/community/members?gardenId=${storyGarden.id}&item=manage-members`, {
      canManage: false,
      canManageStewards: true,
      viewerOutsideGarden: true,
    });
    const manage = await screen.findByRole("dialog", { name: "Manage Roles" });
    const person = storyRoleMembers.owner[0];
    const row = within(manage)
      .getByText(person, { exact: true })
      .closest<HTMLElement>("[data-component=ManageRolesPersonRow]")!;
    await user.click(within(row).getByRole("button", { name: /Add role for/ }));
    const dialog = await screen.findByRole("dialog", { name: "Add role" });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(1);
    await user.click(within(dialog).getByRole("radio", { name: "Steward" }));
    await user.click(within(dialog).getByRole("button", { name: "Add Steward Role" }));
    await waitFor(() => expect(addSteward).toHaveBeenCalledWith(person));
    expect(addGardener).not.toHaveBeenCalled();
  });

  it("keeps browser Back blocked while a role write is pending", async () => {
    const user = userEvent.setup();
    let finish!: (value: { success: boolean }) => void;
    addSteward.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const path = `/community/members?gardenId=${storyGarden.id}&item=manage-members`;
    renderAt(path, { before: TAB_URL, isOwner: true });
    await user.click(screen.getAllByRole("button", { name: /Add role for/ })[0]);
    await user.click(screen.getByRole("radio", { name: "Steward" }));
    await user.click(screen.getByRole("button", { name: "Add Steward Role" }));
    await waitFor(() => expect(addSteward).toHaveBeenCalled());
    pressBrowserBack();
    expect(currentUrl()).toBe(path);
    expect(screen.getByRole("dialog", { name: "Add role" })).toBeInTheDocument();
    await act(async () => finish({ success: true }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Add role" })).not.toBeInTheDocument()
    );
  });

  it("protects an unsaved role choice from browser Back", async () => {
    const user = userEvent.setup();
    const path = `/community/members?gardenId=${storyGarden.id}&item=manage-members`;
    renderAt(path, { before: TAB_URL, isOwner: true });
    await user.click(screen.getAllByRole("button", { name: /Add role for/ })[0]);
    await user.click(screen.getByRole("radio", { name: "Steward" }));
    pressBrowserBack();
    expect(
      await screen.findByRole("alertdialog", { name: "Discard Changes?" })
    ).toBeInTheDocument();
    expect(currentUrl()).toBe(path);
    await user.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(screen.getByRole("button", { name: "Add Steward Role" })).toBeEnabled();
    expect(addSteward).not.toHaveBeenCalled();
  });

  it("adds a role to the selected member and returns to the roster", async () => {
    const user = userEvent.setup();
    renderAt(`/community/members?gardenId=${storyGarden.id}&item=manage-members`, {
      isOwner: true,
    });
    const manage = await screen.findByRole("dialog", { name: "Manage Roles" });
    const person = storyRoleMembers.owner[0];
    const row = within(manage)
      .getByText(person, { exact: true })
      .closest<HTMLElement>("[data-component=ManageRolesPersonRow]")!;
    await user.click(within(row).getByRole("button", { name: /Add role for/ }));
    const roleDialog = await screen.findByRole("dialog", { name: "Add role" });
    expect(within(roleDialog).getByText(person)).toBeInTheDocument();
    await user.click(within(roleDialog).getByRole("radio", { name: "Steward" }));
    await user.click(within(roleDialog).getByRole("button", { name: "Add Steward Role" }));
    await waitFor(() => expect(addSteward).toHaveBeenCalledWith(person));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Add role" })).not.toBeInTheDocument()
    );
    expect(screen.getByRole("dialog", { name: "Manage Roles" })).toBeInTheDocument();
    expect(scheduleBackgroundRefetch).toHaveBeenCalled();
  });

  it.each([
    "members",
    "coordination",
    "endowment",
    "payouts",
  ] as const)("opens over %s and returns there on close", async (tab) => {
    const user = userEvent.setup();
    const tabUrl = `/community/${tab}?gardenId=${storyGarden.id}`;
    renderAt(tabUrl);
    expect(addDialog()).not.toBeInTheDocument();

    const opener = addButton();
    await user.click(opener);

    expect(addDialog()).toBeInTheDocument();
    expect(currentUrl()).toBe(`${tabUrl}&item=add-member`);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(currentUrl()).toBe(tabUrl);
    await waitFor(() => expect(opener).toHaveFocus());

    // The handled item is gone, so the next press opens it again.
    await user.click(addButton());
    expect(addDialog()).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(currentUrl()).toBe(tabUrl);
  });

  it("reopens on the same tab from a direct link or a reload, and closes in place", async () => {
    const user = userEvent.setup();
    renderAt(`${TAB_URL}&item=add-member`);

    expect(addDialog()).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(currentUrl()).toBe(TAB_URL);
  });

  it("leaves no dead Back step behind a press and a close, and Back itself closes it", async () => {
    const user = userEvent.setup();
    const before = `/community/members?gardenId=${storyGarden.id}`;
    renderAt(TAB_URL, { before });

    await user.click(addButton());
    pressBrowserBack();
    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(currentUrl()).toBe(TAB_URL);

    await user.click(addButton());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());

    pressBrowserBack();
    await waitFor(() => expect(currentUrl()).toBe(before));
  });

  it("goes back once for a double click on Cancel", async () => {
    const user = userEvent.setup();
    renderAt(TAB_URL, { before: `/community/members?gardenId=${storyGarden.id}` });

    await user.click(addButton());
    await user.dblClick(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(currentUrl()).toBe(TAB_URL);
  });

  it("stays closed for another route item and for a reader who cannot manage", () => {
    const { unmount } = renderAt(`${TAB_URL}&item=fund-jar`);
    expect(addDialog()).not.toBeInTheDocument();
    unmount();

    renderAt(`${TAB_URL}&item=add-member`, { canManage: false });
    expect(addDialog()).not.toBeInTheDocument();
  });

  it("opens over Manage Roles without an item of its own, and hands back to it", async () => {
    const user = userEvent.setup();
    const manageUrl = `/community/members?gardenId=${storyGarden.id}&item=manage-members`;
    renderAt(manageUrl);

    const manage = await screen.findByRole("dialog", { name: "Manage Roles" });
    await user.click(within(manage).getByRole("button", { name: "Add Members" }));
    const add = await screen.findByRole("dialog", { name: "Add Members" });
    expect(currentUrl()).toBe(manageUrl);

    await user.click(within(add).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Manage Roles" })).toBeInTheDocument();
    expect(currentUrl()).toBe(manageUrl);
  });

  it("asks before Back or the close button drops a draft, and keeps it on Keep Editing", async () => {
    const user = userEvent.setup();
    renderAt(TAB_URL, { before: `/community/members?gardenId=${storyGarden.id}` });

    await user.click(addButton());
    await user.type(addressField(), NEW_MEMBER);

    pressBrowserBack();
    expect(await screen.findByText("Discard Changes?")).toBeVisible();
    expect(currentUrl()).toBe(`${TAB_URL}&item=add-member`);
    await user.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(addressField()).toHaveValue(NEW_MEMBER);

    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(currentUrl()).toBe(TAB_URL);

    // The discarded draft does not come back with the next press.
    await user.click(addButton());
    expect(addressField()).toHaveValue("");
  });

  it("drops a draft on Cancel with no prompt", async () => {
    const user = userEvent.setup();
    renderAt(TAB_URL, { before: `/community/members?gardenId=${storyGarden.id}` });

    await user.click(addButton());
    await user.type(addressField(), NEW_MEMBER);
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(screen.queryByText("Discard Changes?")).not.toBeInTheDocument();
    expect(currentUrl()).toBe(TAB_URL);
  });

  it("holds Back while an add sends, then closes to the tab with no prompt", async () => {
    const user = userEvent.setup();
    let finish: (result: { success: boolean }) => void = () => {};
    addGardener.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    renderAt(TAB_URL, { before: `/community/members?gardenId=${storyGarden.id}` });

    await user.click(addButton());
    await user.type(addressField(), NEW_MEMBER);
    await user.click(screen.getByRole("button", { name: /^Add 1 / }));
    await waitFor(() => expect(addGardener).toHaveBeenCalled());

    pressBrowserBack();
    await act(async () => {
      await Promise.resolve();
    });
    expect(currentUrl()).toBe(`${TAB_URL}&item=add-member`);
    expect(screen.queryByText("Discard Changes?")).not.toBeInTheDocument();
    expect(scheduleBackgroundRefetch).not.toHaveBeenCalled();

    await act(async () => finish({ success: true }));

    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(screen.queryByText("Discard Changes?")).not.toBeInTheDocument();
    expect(currentUrl()).toBe(TAB_URL);
    expect(scheduleBackgroundRefetch).toHaveBeenCalled();
  });

  it("refreshes on a partial batch landing before Back closes the add dialog", async () => {
    const user = userEvent.setup();
    const secondMember = "0x8888888888888888888888888888888888888888";
    let finish: () => void = () => {};
    batchState.available = true;
    batchState.add.mockImplementation(
      (rows, onLanded) =>
        new Promise((resolve) => {
          onLanded?.([rows[0]!]);
          finish = () =>
            resolve({
              added: [{ ...rows[0]!, transactionHash: `0x${"11".repeat(32)}` }],
              alreadyHeld: [],
              refused: [],
              notSent: rows.slice(1),
              notBatchable: [],
              unknown: [],
            });
        })
    );
    renderAt(`/community/members?gardenId=${storyGarden.id}&item=manage-members`, {
      before: TAB_URL,
    });
    const manage = await screen.findByRole("dialog", { name: "Manage Roles" });
    await user.click(within(manage).getByRole("button", { name: "Add Members" }));
    for (const address of [NEW_MEMBER, secondMember]) {
      await user.type(addressField(), address);
      await user.click(screen.getByRole("button", { name: "Add to List" }));
    }
    await user.click(screen.getByRole("button", { name: "Add 2 Gardeners" }));

    await waitFor(() => expect(scheduleBackgroundRefetch).toHaveBeenCalledTimes(1));
    const staged = screen.getByRole("group", { name: "Members to add" });
    expect(within(staged).getAllByRole("listitem")).toHaveLength(1);
    expect(addDialog()).toBeInTheDocument();
    await act(async () => finish());
    pressBrowserBack();
    expect(
      await screen.findByRole("alertdialog", { name: "Discard Changes?" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Discard$/ }));
    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    expect(currentUrl()).toBe(TAB_URL);
    expect(scheduleBackgroundRefetch).toHaveBeenCalledTimes(1);
  });

  it("closes Manage Roles and Add Members over it when Back leaves its item", async () => {
    const user = userEvent.setup();
    renderAt(`/community/members?gardenId=${storyGarden.id}&item=manage-members`, {
      before: TAB_URL,
    });

    const manage = await screen.findByRole("dialog", { name: "Manage Roles" });
    await user.click(within(manage).getByRole("button", { name: "Add Members" }));
    await screen.findByRole("dialog", { name: "Add Members" });

    pressBrowserBack();

    await waitFor(() => expect(addDialog()).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Manage Roles" })).not.toBeInTheDocument()
    );
    expect(currentUrl()).toBe(TAB_URL);
  });
});

describe("CommunityMembersDialogs: restoring a missing sub-role (PRD-979)", () => {
  const steward = storyRoleMembers.steward[0];
  const stewardHistory = (recordedRoles: GardenRole[]): GardenMemberHistory => ({
    garden: storyGarden.id as Address,
    account: steward,
    joinedAt: Date.UTC(2026, 3, 4, 12),
    memberSince: Date.UTC(2026, 3, 4, 12),
    roleSince: { steward: Date.UTC(2026, 3, 4, 12) },
    recordedRoles,
  });

  beforeEach(() => {
    addEvaluator.mockReset().mockResolvedValue({ success: true });
    addGardener.mockReset();
    checkSubRoles.mockReset();
    scheduleBackgroundRefetch.mockClear();
    memberHistory.members = [stewardHistory(["steward"])];
  });
  afterEach(() => {
    memberHistory.members = [];
    memberHistory.isError = false;
    batchState.available = false;
    batchState.add.mockReset();
  });

  it("grants only what the chain lacks, through the add path, from the person's Manage Roles row", async () => {
    // The indexed list shows the steward with neither sub-role; the chain already has Gardener.
    checkSubRoles.mockResolvedValue({
      lacking: ["owner", "evaluator"],
      recordedRoles: ["steward"],
    });
    renderAt(`/community/members?gardenId=${storyGarden.id}&item=manage-members&member=${steward}`);

    await userEvent.click(
      await screen.findByRole("button", { name: "Restore Evaluator and Gardener" })
    );

    await waitFor(() => expect(addEvaluator).toHaveBeenCalledWith(steward));
    expect(checkSubRoles).toHaveBeenCalledWith(steward, [
      "steward",
      "owner",
      "evaluator",
      "gardener",
    ]);
    expect(addGardener).not.toHaveBeenCalled();
    expect(scheduleBackgroundRefetch).toHaveBeenCalled();
  });

  it("leaves an Evaluator that was once granted, and offers only the cascade gap", async () => {
    memberHistory.members = [stewardHistory(["steward", "evaluator"])];
    checkSubRoles.mockResolvedValue({
      lacking: ["owner", "gardener"],
      recordedRoles: ["steward", "evaluator"],
    });
    renderAt(`/community/members?gardenId=${storyGarden.id}&item=manage-members&member=${steward}`);

    await userEvent.click(await screen.findByRole("button", { name: "Restore Gardener" }));

    await waitFor(() =>
      expect(checkSubRoles).toHaveBeenCalledWith(steward, ["steward", "owner", "gardener"])
    );
    expect(screen.queryByRole("button", { name: /Evaluator/ })).not.toBeInTheDocument();
    expect(addEvaluator).not.toHaveBeenCalled();
  });

  it("holds Manage Roles while a restore reads the chain", async () => {
    let settle: (value: unknown) => void = () => undefined;
    checkSubRoles.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    renderAt(`/community/members?gardenId=${storyGarden.id}&item=manage-members&member=${steward}`);

    await userEvent.click(
      await screen.findByRole("button", { name: "Restore Evaluator and Gardener" })
    );
    expect(screen.getByRole("button", { name: "Add Members" })).toBeDisabled();

    settle({ lacking: ["owner"], recordedRoles: ["steward"] });
    await waitFor(() => expect(screen.getByRole("button", { name: "Add Members" })).toBeEnabled());
    expect(addEvaluator).not.toHaveBeenCalled();
  });

  it("offers nothing while the member history could not be read", async () => {
    memberHistory.isError = true;
    renderAt(`/community/members?gardenId=${storyGarden.id}&item=manage-members&member=${steward}`);

    await screen.findByRole("dialog", { name: "Manage Roles" });
    expect(screen.queryByRole("button", { name: /^Restore/ })).not.toBeInTheDocument();
  });

  it("sends nothing once Manage Roles is gone before the chain answers", async () => {
    batchState.available = true;
    let settle: (value: unknown) => void = () => undefined;
    checkSubRoles.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    const { unmount } = renderAt(
      `/community/members?gardenId=${storyGarden.id}&item=manage-members&member=${steward}`
    );

    await userEvent.click(
      await screen.findByRole("button", { name: "Restore Evaluator and Gardener" })
    );
    // A garden change remounts the dialog, and leaving the route unmounts it.
    unmount();
    await act(async () => {
      settle({ lacking: ["owner", "evaluator", "gardener"], recordedRoles: ["steward"] });
    });

    expect(batchState.add).not.toHaveBeenCalled();
    expect(addEvaluator).not.toHaveBeenCalled();
  });

  it("asks for no second signature once Manage Roles is gone between grants", async () => {
    let landEvaluator: (value: { success: boolean }) => void = () => undefined;
    addEvaluator.mockReturnValue(new Promise((resolve) => (landEvaluator = resolve)));
    addGardener.mockResolvedValue({ success: true });
    checkSubRoles.mockResolvedValue({
      lacking: ["owner", "evaluator", "gardener"],
      recordedRoles: ["steward"],
    });
    const { unmount } = renderAt(
      `/community/members?gardenId=${storyGarden.id}&item=manage-members&member=${steward}`
    );

    // Without a batch the restore takes one signature per role, and says so before the press.
    expect(await screen.findByText("Up to 2 signatures")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Restore Evaluator and Gardener" }));
    await waitFor(() => expect(addEvaluator).toHaveBeenCalledWith(steward));
    unmount();
    await act(async () => {
      landEvaluator({ success: true });
    });

    expect(addGardener).not.toHaveBeenCalled();
  });
});

// PRD-1391: the rank rule itself, as the garden's role rule on chain ranks role changes
// (`Hats._requireRoleManager`): an Owner grants any role to anyone, a Steward any role below
// Owner and never changes an Owner, and the protocol team grants Steward.
const RANK_OWNER = "0x1111111111111111111111111111111111111111" as Address;
const RANK_STEWARD = "0x2222222222222222222222222222222222222222" as Address;
const RANK_GARDENER = "0x3333333333333333333333333333333333333333" as Address;

const RANK_ROSTER: Record<GardenRole, Address[]> = {
  owner: [RANK_OWNER],
  steward: [RANK_OWNER, RANK_STEWARD],
  evaluator: [],
  gardener: [RANK_GARDENER],
  funder: [],
  community: [],
};

const asOwner = { address: RANK_OWNER, isOwner: true, canManage: true };
const asSteward = { address: RANK_STEWARD, isOwner: false, canManage: true };
const asTeam = {
  address: null,
  isOwner: false,
  canManage: false,
  canManageStewards: true,
  outsideGarden: true,
};
const asStewardOnTeam = { ...asSteward, canManageStewards: true };

describe("the Hub's rank rule for role changes", () => {
  it("grants an Owner every role, a Steward every role below Owner, and the team only Steward", () => {
    expect(grantableRoles(asOwner)).toContain("owner");
    expect(grantableRoles(asSteward)).not.toContain("owner");
    expect(grantableRoles(asSteward)).toEqual(
      expect.arrayContaining(["steward", "evaluator", "gardener", "funder", "community"])
    );
    expect(grantableRoles(asTeam)).toEqual(["steward"]);
  });

  it("leaves a Steward no row on which to add or restore an Owner's roles", () => {
    const keys = (viewer: Parameters<typeof rosterForViewer>[1]) =>
      [...rosterForViewer(RANK_ROSTER, viewer).addable].sort();
    const all = [RANK_OWNER, RANK_STEWARD, RANK_GARDENER]
      .map((address) => address.toLowerCase())
      .sort();

    expect(keys(asSteward)).toEqual(
      [RANK_STEWARD, RANK_GARDENER].map((a) => a.toLowerCase()).sort()
    );
    expect(keys(asStewardOnTeam)).toEqual(keys(asSteward));
    expect(keys(asOwner)).toEqual(all);
    expect(keys(asTeam)).toEqual(all);
    // Removal stays ranked as before: a Steward can take none of an Owner's roles.
    expect(
      rosterForViewer(RANK_ROSTER, asSteward).blocked.get(RANK_OWNER.toLowerCase())?.get("steward")
    ).toBe("owner-only");
  });

  // A team read that failed or has not answered arrives as no team seat, and a roster that no
  // longer lists the viewer as a Steward arrives as no garden rank: neither widens the other, and
  // only the chain's word that they have no rank here lets the team seat act on an Owner.
  it("narrows to the authority still proven when the team or the garden rank is unread", () => {
    const owner = RANK_OWNER.toLowerCase();
    const teamUnread = { ...asStewardOnTeam, canManageStewards: false };
    expect(rosterForViewer(RANK_ROSTER, teamUnread)).toEqual(
      rosterForViewer(RANK_ROSTER, asSteward)
    );

    const rankUnread = { ...asStewardOnTeam, canManage: false };
    expect(grantableRoles(rankUnread)).toEqual(["steward"]);
    const unread = rosterForViewer(RANK_ROSTER, rankUnread);
    expect(unread.blocked.get(owner)?.get("owner")).toBe("no-access");
    expect(unread.blocked.get(owner)?.get("steward")).toBe("owner-only");
    expect(unread.addable.has(owner)).toBe(false);
    expect(unread.addable.has(RANK_GARDENER.toLowerCase())).toBe(true);

    const nothingRead = { ...asSteward, canManage: false };
    expect(grantableRoles(nothingRead)).toEqual([]);
    expect(rosterForViewer(RANK_ROSTER, nothingRead).addable.size).toBe(0);
  });
});
