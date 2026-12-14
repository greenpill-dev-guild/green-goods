/**
 * @vitest-environment happy-dom
 */

import { normalizeAddress } from "@green-goods/shared/utils/blockchain/address";
import { QueryClientProvider } from "@tanstack/react-query";
import { clear as clearDraftStorage } from "idb-keyval";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { IntlProvider } from "react-intl";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import {
  AuthContext,
  AuthStateContext,
  AuthActionsContext,
} from "@green-goods/shared/providers/Auth";
import { useWalletReconnectPrompt } from "@green-goods/shared/hooks/auth/useAuth";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { useAdminStore } from "@green-goods/shared/stores/useAdminStore";
import { useHypercertWizardStore } from "@green-goods/shared/stores/useHypercertWizardStore";
import type { Garden } from "@green-goods/shared/types/domain";
import { createTestQueryClient } from "@green-goods/shared/__tests__/test-utils/query-client";
// Loaded up front, so the flow's lazy boundary resolves at once.
import "@/views/Review/CreateHypercert";
import { ReviewFlowHarness } from "../reviewFlowHarness";

const OPERATOR = "0x9999999999999999999999999999999999999999";
type AuthContextValue = NonNullable<ComponentProps<typeof AuthContext.Provider>["value"]>;

const SELECTED_GARDEN: Garden = {
  id: "0x1111111111111111111111111111111111111111",
  chainId: DEFAULT_CHAIN_ID,
  tokenAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  tokenID: 1n,
  name: "Role-Proven Garden",
  description: "",
  location: "",
  bannerImage: "",
  gardeners: [],
  stewards: [OPERATOR],
  owners: [],
  evaluators: [],
  funders: [],
  communities: [],
  openJoining: false,
  domainMask: 1,
  assessments: [],
  works: [],
  createdAt: 1,
};

// The wizard's attestations: loaded and empty unless a test says otherwise.
const attestationsState = vi.hoisted(() => ({
  isLoading: false,
  hasError: false,
  attestations: [] as unknown[],
}));
vi.mock("@green-goods/shared/hooks/admin-ui/useAdminUploadPolicy", () => ({
  useAdminUploadPolicy: () => async () => true,
}));

vi.mock("@green-goods/shared/hooks/hypercerts/useAttestations", () => ({
  useAttestations: () => ({
    attestations: attestationsState.attestations,
    isLoading: attestationsState.isLoading,
    error: null,
    hasError: attestationsState.hasError,
    refetch: async () => [],
  }),
}));

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: OPERATOR, isConnected: true, isConnecting: false }),
  useReadContract: () => ({ data: 1 }),
}));

const authContextValue: AuthContextValue = {
  authMode: "wallet",
  isReady: true,
  isAuthenticated: true,
  isAuthenticating: false,
  error: null,
  credential: null,
  smartAccountAddress: null,
  smartAccountClient: null,
  resolveSmartAccountClient: null,
  userName: null,
  hasStoredCredential: false,
  walletAddress: OPERATOR,
  eoaAddress: OPERATOR,
  embeddedAddress: null,
  externalWalletConnected: true,
  externalWalletAddress: OPERATOR,
  createAccount: vi.fn(),
  loginWithPasskey: vi.fn(),
  loginWithWallet: vi.fn(),
  signOut: vi.fn(),
  switchToWallet: vi.fn(),
  switchToPasskey: vi.fn(),
  retry: vi.fn(),
  dismissError: vi.fn(),
  clearPasskey: vi.fn(),
  disconnectWallet: vi.fn(),
};

const FLOW_SEARCH = `?gardenId=${SELECTED_GARDEN.id}&item=create-hypercert`;
const FLOW_URL = `/review/certify${FLOW_SEARCH}`;

function ReconnectPrompt() {
  useWalletReconnectPrompt();
  return null;
}

function renderCreateHypercert({
  seedGarden = true,
  entry = FLOW_URL,
}: {
  seedGarden?: boolean;
  entry?: string;
} = {}) {
  const queryClient = createTestQueryClient();
  // The first render waits on the flow's lazy chunk, with no observer on the seeded reads yet.
  queryClient.setDefaultOptions({ queries: { gcTime: Number.POSITIVE_INFINITY } });
  queryClient.setQueryData(
    queryKeys.gardens.byChain(DEFAULT_CHAIN_ID),
    seedGarden ? [SELECTED_GARDEN] : []
  );
  queryClient.setQueryData(
    queryKeys.role.stewardGardens(normalizeAddress(OPERATOR), DEFAULT_CHAIN_ID),
    seedGarden ? [{ id: SELECTED_GARDEN.id, name: SELECTED_GARDEN.name }] : []
  );
  queryClient.setQueryData(
    queryKeys.role.deploymentPermissions(OPERATOR.toLowerCase(), DEFAULT_CHAIN_ID),
    {
      isOwner: false,
      isInAllowlist: false,
      canDeploy: false,
    }
  );
  const router = createMemoryRouter(
    [
      { path: "/review/*", element: <ReviewFlowHarness /> },
      { path: "/garden/*", element: <div /> },
    ],
    {
      initialEntries: [entry],
    }
  );

  render(
    <QueryClientProvider client={queryClient}>
      <IntlProvider locale="en" messages={{}} onError={() => {}}>
        <AuthContext.Provider value={authContextValue}>
          <AuthStateContext.Provider value={authContextValue}>
            <AuthActionsContext.Provider value={authContextValue}>
              <ReconnectPrompt />
              <RouterProvider router={router} />
            </AuthActionsContext.Provider>
          </AuthStateContext.Provider>
        </AuthContext.Provider>
      </IntlProvider>
    </QueryClientProvider>
  );

  return router;
}

describe("CreateHypercert dialog", () => {
  beforeEach(async () => {
    vi.spyOn(toastService, "dismiss").mockImplementation(() => {});
    // Real autosave must not restore a previous test case's draft.
    await clearDraftStorage();
    Object.assign(attestationsState, { isLoading: false, hasError: false, attestations: [] });
    useAdminStore.setState({
      selectedChainId: DEFAULT_CHAIN_ID,
      selectedGarden: null,
      lastGardenIdsByScope: {},
    });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === "(min-width: 600px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    useHypercertWizardStore.getState().reset();
    useAdminStore.setState({ selectedGarden: null, lastGardenIdsByScope: {} });
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens the wizard from the route garden id without a Zustand selected garden", async () => {
    await act(async () => {
      renderCreateHypercert();
      await Promise.resolve();
    });

    expect(
      await screen.findByRole("heading", { name: "app.hypercerts.wizard.step.attestations.title" })
    ).toBeInTheDocument();
    expect(screen.getByText("Role-Proven Garden")).toBeInTheDocument();
    expect(screen.queryByText("app.hypercerts.create.notFound")).not.toBeInTheDocument();
  });

  it("asks for an attestation only after Next is pressed with none selected", async () => {
    await act(async () => {
      renderCreateHypercert();
      await Promise.resolve();
    });

    const next = await screen.findByRole("button", { name: "Next" });
    expect(
      screen.queryByText("app.hypercerts.wizard.validation.selectAttestation")
    ).not.toBeInTheDocument();

    fireEvent.click(next);

    expect(
      await screen.findByText("app.hypercerts.wizard.validation.selectAttestation")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "app.hypercerts.wizard.step.attestations.title" })
    ).toBeInTheDocument();
  });

  it("keeps Next waiting while attestations load or fail to load", async () => {
    for (const state of [
      { isLoading: true, hasError: false },
      { isLoading: false, hasError: true },
    ]) {
      Object.assign(attestationsState, state);
      await act(async () => {
        renderCreateHypercert();
        await Promise.resolve();
      });
      // Nothing to pick yet, so Next cannot claim nothing was picked.
      expect(await screen.findByRole("button", { name: "Next" })).toBeDisabled();
      cleanup();
    }
  });

  it("lets Next go on from loaded attestations when a later refresh fails", async () => {
    const attestation = {
      id: "0xattestation-1",
      workUid: "0xwork-1",
      gardenId: "0xgarden",
      title: "Planting day",
      workScope: ["planting"],
      gardenerAddress: OPERATOR,
      mediaUrls: [],
      createdAt: 1,
      approvedAt: 2,
    };
    Object.assign(attestationsState, { hasError: true, attestations: [attestation] });
    await act(async () => {
      renderCreateHypercert();
      await Promise.resolve();
    });
    act(() => useHypercertWizardStore.setState({ selectedAttestationIds: [attestation.id] }));

    expect(await screen.findByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("asks for an attestation when a restored draft's picks no longer exist", async () => {
    await act(async () => {
      renderCreateHypercert();
      await Promise.resolve();
    });
    const next = await screen.findByRole("button", { name: "Next" });
    // A restored draft loads its picks after the wizard resets; picks that match
    // no loaded attestation select nothing.
    act(() => useHypercertWizardStore.setState({ selectedAttestationIds: ["0xattestation-gone"] }));

    fireEvent.click(next);

    expect(
      await screen.findByText("app.hypercerts.wizard.validation.selectAttestation")
    ).toBeInTheDocument();
  });

  it("closes straight back to Review while the hypercert wizard is pristine", async () => {
    let router: ReturnType<typeof renderCreateHypercert> | undefined;
    await act(async () => {
      router = renderCreateHypercert();
      await Promise.resolve();
    });

    const dialog = await screen.findByRole("dialog", { name: "app.hypercerts.create.title" });
    await act(async () => {
      fireEvent.keyDown(dialog, { key: "Escape" });
      await Promise.resolve();
    });

    await waitFor(() => expect(router?.state.location.search).not.toContain("item="));
    expect(screen.queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
  });

  it("opens over the stage it was pressed from and returns there on close (DL-140)", async () => {
    const user = userEvent.setup();
    const stageUrl = `/review/work?gardenId=${SELECTED_GARDEN.id}`;
    let router: ReturnType<typeof renderCreateHypercert> | undefined;
    await act(async () => {
      router = renderCreateHypercert({ entry: stageUrl });
      await Promise.resolve();
    });
    const url = () => `${router?.state.location.pathname}${router?.state.location.search}`;
    const opener = await screen.findByRole("button", { name: /create hypercert/i });

    await user.click(opener);
    await screen.findByRole("dialog", { name: "app.hypercerts.create.title" });
    expect(url()).toBe(`${stageUrl}&item=create-hypercert`);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(url()).toBe(stageUrl));
    await waitFor(() => expect(opener).toHaveFocus());

    // The handled item is gone, so the next press opens it again.
    await user.click(opener);
    expect(
      await screen.findByRole("dialog", { name: "app.hypercerts.create.title" })
    ).toBeInTheDocument();
  });

  it("prompts before closing a dirty hypercert wizard and discards on confirmation", async () => {
    let router: ReturnType<typeof renderCreateHypercert> | undefined;
    await act(async () => {
      router = renderCreateHypercert();
      await Promise.resolve();
    });

    await act(async () => {
      useHypercertWizardStore.getState().setSelectedAttestations(["attestation-1"]);
      await Promise.resolve();
    });

    const dialog = await screen.findByRole("dialog", { name: "app.hypercerts.create.title" });
    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(await screen.findByRole("button", { name: "Discard" })).toBeInTheDocument();
    expect(router?.state.location.search).toBe(FLOW_SEARCH);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      await Promise.resolve();
    });

    await waitFor(() => expect(router?.state.location.search).not.toContain("item="));
    expect(useHypercertWizardStore.getState().selectedAttestationIds).toEqual([]);
  });

  it("blocks route navigation while hypercert minting is pending", async () => {
    let router: ReturnType<typeof renderCreateHypercert> | undefined;
    await act(async () => {
      router = renderCreateHypercert();
      await Promise.resolve();
    });

    await act(async () => {
      useHypercertWizardStore.getState().setMintingState({ status: "pending" });
      await Promise.resolve();
    });

    await act(async () => {
      void router?.navigate("/review/work");
      await Promise.resolve();
    });

    expect(router?.state.location.search).toBe(FLOW_SEARCH);
  });

  it("locks the shell close path while hypercert minting is pending", async () => {
    let router: ReturnType<typeof renderCreateHypercert> | undefined;
    await act(async () => {
      router = renderCreateHypercert();
      await Promise.resolve();
    });

    await act(async () => {
      useHypercertWizardStore.getState().setMintingState({ status: "pending" });
      await Promise.resolve();
    });

    const dialog = await screen.findByRole("dialog", {
      name: "app.hypercerts.create.title",
    });

    expect(screen.getByLabelText(/close/i)).toBeDisabled();

    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(router?.state.location.search).toBe(FLOW_SEARCH);
    expect(dialog).toBeInTheDocument();
  });

  it("locks the shell close path while restored pending mint state waits for garden data", async () => {
    let router: ReturnType<typeof renderCreateHypercert> | undefined;
    await act(async () => {
      useHypercertWizardStore.getState().setMintingState({ status: "pending" });
      router = renderCreateHypercert({ seedGarden: false });
      await Promise.resolve();
    });

    const dialog = await screen.findByRole("dialog", {
      name: "app.hypercerts.create.title",
    });

    expect(screen.getAllByText("app.hypercerts.create.notFound").length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/close/i)).toBeDisabled();

    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(router?.state.location.search).toBe(FLOW_SEARCH);
    expect(dialog).toBeInTheDocument();

    await act(async () => {
      void router?.navigate("/review/work");
      await Promise.resolve();
    });

    expect(router?.state.location.search).toBe(FLOW_SEARCH);
  });

  // DL-080: the flow ends on its Review, where the mint shows in the status row
  // and a confirmed mint leaves Done; nothing asks to discard after it.
  describe("the Review's mint", () => {
    const HYPERCERT_ID = "0xhypercert-1";

    async function onReview() {
      attestationsState.attestations = [
        {
          id: "0xattestation-1",
          workUid: "0xwork-1",
          gardenId: SELECTED_GARDEN.id,
          title: "Planting day",
          workScope: ["planting"],
          gardenerAddress: OPERATOR,
          mediaUrls: [],
          createdAt: 1,
          approvedAt: 2,
        },
      ];
      let router: ReturnType<typeof renderCreateHypercert> | undefined;
      await act(async () => {
        router = renderCreateHypercert();
        await Promise.resolve();
      });
      await act(async () => {
        const store = useHypercertWizardStore.getState();
        store.setSelectedAttestations(["0xattestation-1"]);
        store.setStep(4);
        await Promise.resolve();
      });
      expect(
        await screen.findByRole("heading", { name: "app.hypercerts.wizard.step.preview.title" })
      ).toBeInTheDocument();
      return router;
    }

    it("shows what the mint will do on the Review before anything is sent", async () => {
      await onReview();

      expect(screen.getByText("Mints this hypercert on-chain")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "app.hypercerts.mint.submit" })).toBeEnabled();
    });

    it("ends a confirmed mint on the Review with Done, and never asks to discard", async () => {
      const router = await onReview();

      await act(async () => {
        useHypercertWizardStore
          .getState()
          .setMintingState({ status: "confirmed", hypercertId: HYPERCERT_ID, txHash: "0xabc" });
        await Promise.resolve();
      });

      expect(await screen.findByText("Hypercert minted")).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: "app.hypercerts.wizard.step.preview.title" })
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
      expect(router?.state.location.search).toBe(FLOW_SEARCH);

      const dialog = screen.getByRole("dialog", { name: "app.hypercerts.create.title" });
      await act(async () => {
        fireEvent.keyDown(dialog, { key: "Escape" });
        await Promise.resolve();
      });

      // Closing a minted hypercert opens its record, as Done does, with no prompt.
      await waitFor(() =>
        expect(router?.state.location.pathname).toBe(`/garden/impact/hypercerts/${HYPERCERT_ID}`)
      );
      expect(screen.queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
    });

    it("opens the minted hypercert's record from Done", async () => {
      const router = await onReview();
      await act(async () => {
        useHypercertWizardStore
          .getState()
          .setMintingState({ status: "confirmed", hypercertId: HYPERCERT_ID });
        await Promise.resolve();
      });

      await act(async () => {
        fireEvent.click(await screen.findByRole("button", { name: "Done" }));
        await Promise.resolve();
      });

      await waitFor(() =>
        expect(router?.state.location.pathname).toBe(`/garden/impact/hypercerts/${HYPERCERT_ID}`)
      );
      expect(router?.state.location.state).toMatchObject({
        optimisticData: { id: HYPERCERT_ID },
      });
      expect(screen.queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
    });

    it("keeps a failed mint on the Review with its error, Try Again and Back", async () => {
      const router = await onReview();

      await act(async () => {
        useHypercertWizardStore
          .getState()
          .setMintingState({ status: "failed", error: "User rejected the request." });
        await Promise.resolve();
      });

      expect(await screen.findByRole("button", { name: "Try Again" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
      // A declined request reads as a warning, in the row that held the mint's progress.
      const row = document.querySelector('[data-component="FlowStatusRow"]');
      expect(row).toHaveAttribute("data-tone", "warning");
      expect(row).toHaveTextContent("Transaction was canceled");
      expect(
        screen.getByRole("heading", { name: "app.hypercerts.wizard.step.preview.title" })
      ).toBeInTheDocument();
      expect(screen.queryByText("Hypercert minted")).not.toBeInTheDocument();
      expect(router?.state.location.search).toBe(FLOW_SEARCH);
    });

    it.each(["idle", "failed"] as const)(
      "offers Reconnect without another generic failure from %s",
      async (status) => {
        authContextValue.walletRestore = "restoring";
        const info = vi.spyOn(toastService, "info").mockReturnValue("wallet-reconnect");
        try {
          await onReview();
          if (status === "failed") {
            act(() =>
              useHypercertWizardStore
                .getState()
                .setMintingState({ status, error: "Upload unavailable" })
            );
          }
          await act(async () => {
            fireEvent.click(
              screen.getByRole("button", {
                name: status === "failed" ? "Try Again" : "app.hypercerts.mint.submit",
              })
            );
            await Promise.resolve();
          });
          await waitFor(() =>
            expect(info).toHaveBeenCalledWith(
              expect.objectContaining({
                id: "wallet-reconnect",
                title: "app.wallet.reconnect.needed.title",
              })
            )
          );
          expect(
            screen.queryByText("app.hypercerts.mint.error.generic.title")
          ).not.toBeInTheDocument();
        } finally {
          authContextValue.walletRestore = null;
          info.mockRestore();
        }
      }
    );

    it("keeps a mint refused before the wallet on the Review with its error and Try Again", async () => {
      await onReview();

      // No allowlist is set, so the mint is refused before the wallet is asked.
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "app.hypercerts.mint.submit" }));
        await Promise.resolve();
      });

      const row = document.querySelector('[data-component="FlowStatusRow"]');
      await waitFor(() => expect(row).toHaveAttribute("data-tone", "error"));
      expect(row).toHaveTextContent("app.hypercerts.mint.error.generic.title");
      expect(screen.getByRole("button", { name: "Try Again" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
    });

    it("opens the record as it was minted, even if the wizard's answers change after", async () => {
      const router = await onReview();
      await act(async () => {
        const store = useHypercertWizardStore.getState();
        store.updateMetadata({ title: "As minted" });
        store.setMintingState({ status: "confirmed", hypercertId: HYPERCERT_ID });
        await Promise.resolve();
      });
      await screen.findByText("Hypercert minted");
      await act(async () => {
        useHypercertWizardStore.getState().updateMetadata({ title: "Changed later" });
        await Promise.resolve();
      });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
        await Promise.resolve();
      });

      await waitFor(() =>
        expect(router?.state.location.pathname).toBe(`/garden/impact/hypercerts/${HYPERCERT_ID}`)
      );
      expect(router?.state.location.state).toMatchObject({
        optimisticData: { title: "As minted" },
      });
    });

    it("keeps Try Again for a failed mint whose work the list now shows as bundled", async () => {
      await onReview();
      await act(async () => {
        useHypercertWizardStore
          .getState()
          .setMintingState({ status: "failed", error: "Receipt polling timed out" });
        await Promise.resolve();
      });
      // The mint may have landed: the work no longer reads as selectable.
      act(() => useHypercertWizardStore.getState().setSelectedAttestations([]));

      expect(await screen.findByRole("button", { name: "Try Again" })).toBeEnabled();
    });

    it("holds every button while the mint works", async () => {
      await onReview();

      await act(async () => {
        useHypercertWizardStore.getState().setMintingState({ status: "awaiting_signature" });
        await Promise.resolve();
      });

      expect(await screen.findByText("Approve in your wallet")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
      expect(
        screen.getByText("The dialog stays open until your wallet answers.")
      ).toBeInTheDocument();
    });
  });
});
