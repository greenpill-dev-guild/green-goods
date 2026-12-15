import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  type RenderHookOptions,
  act,
  renderHook as baseRenderHook,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  GardenJoinRequestQueueResponse,
  GardenJoinRequestSelfResponse,
} from "../../public-contracts/join-requests";
import type { Address } from "../../types/domain";
import { createTestQueryClient } from "../test-utils/query-client";

const mocks = vi.hoisted(() => ({
  sign: vi.fn(),
  accountAddress: "0x2222222222222222222222222222222222222222" as Address,
  mine: vi.fn(),
  create: vi.fn(),
  withdraw: vi.fn(),
  list: vi.fn(),
  listWithStewardGrant: vi.fn(),
  stewardGrant: vi.fn(),
  resolve: vi.fn(),
  trackFailed: vi.fn(),
  availability: vi.fn(),
  authMode: "wallet" as "wallet" | "passkey",
  smartAccount: {
    address: "0x2222222222222222222222222222222222222222",
    signMessage: vi.fn(),
    getFactoryArgs: vi.fn(),
  },
  hasSmartClient: true,
  resolveSmartClient: vi.fn(),
  signerInput: vi.fn(),
  chainId: 42161,
}));

vi.mock("wagmi", () => ({
  useSignMessage: () => ({ signMessageAsync: vi.fn(async () => "0x1234") }),
}));

vi.mock("../../hooks/auth/useAuth", () => ({
  useAuth: () => ({
    authMode: mocks.authMode,
    smartAccountClient: mocks.hasSmartClient
      ? { account: mocks.smartAccount, chain: { id: 42161 } }
      : null,
    resolveSmartAccountClient: mocks.resolveSmartClient,
    isReady: true,
  }),
}));

vi.mock("../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => mocks.accountAddress,
}));

vi.mock("../../hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => mocks.chainId,
}));

vi.mock("../../modules/auth/account-message-signer", () => ({
  createAccountMessageSigner: (input: unknown) => {
    mocks.signerInput(input);
    return mocks.sign;
  },
  resolveAccountFactoryArgs: vi.fn(async () => undefined),
}));

vi.mock("../../modules/garden-join-requests/analytics", () => ({
  trackGardenJoinRequestFailed: (...args: unknown[]) => mocks.trackFailed(...args),
}));

vi.mock("../../modules/garden-join-requests/transport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/garden-join-requests/transport")>()),
  gardenJoinRequestTransport: {
    mine: (...args: unknown[]) => mocks.mine(...args),
    create: (...args: unknown[]) => mocks.create(...args),
    withdraw: (...args: unknown[]) => mocks.withdraw(...args),
    list: (...args: unknown[]) => mocks.list(...args),
    listWithStewardGrant: (...args: unknown[]) => mocks.listWithStewardGrant(...args),
    stewardGrant: (...args: unknown[]) => mocks.stewardGrant(...args),
    resolve: (...args: unknown[]) => mocks.resolve(...args),
    availability: (...args: unknown[]) => mocks.availability(...args),
  },
}));

import {
  useAwaitingJoinRequests,
  useGardenJoinRequestAvailability,
  useGardenJoinRequestAvailabilityState,
  useGardenJoinRequests,
  useStewardReadGrant,
} from "../../hooks/garden/useGardenJoinRequests";
import {
  joinRequestCountGrantScope,
  useJoinRequestCountGrantStore,
} from "../../stores/useJoinRequestCountGrantStore";
import { useStewardGrantRequestStore } from "../../stores/useStewardGrantRequestStore";
import { GardenJoinRequestTransportError } from "../../modules/garden-join-requests";
import { pendingJoinGardenIds } from "../../modules/garden/pending-joins";
import {
  AWAITING_JOIN_REQUESTS_STORAGE_KEY,
  awaitingJoinRequestScope,
  useAwaitingJoinRequestsStore,
} from "../../stores/useAwaitingJoinRequestsStore";

let testClient: QueryClient;
function renderHook<Result, Props>(
  callback: (props: Props) => Result,
  options: RenderHookOptions<Props> = {}
) {
  return baseRenderHook(callback, {
    ...options,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={testClient}>{children}</QueryClientProvider>
    ),
  });
}

const GARDEN_A = "0x1111111111111111111111111111111111111111" as const;
const GARDEN_B = "0x3333333333333333333333333333333333333333" as const;
const STEWARD_GRANT = { token: "steward.grant", expiresAt: 4_000_000_000 };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const selfResponse: GardenJoinRequestSelfResponse = {
  ok: true,
  request: {
    id: "request-a",
    kind: "garden_membership",
    state: "pending",
    revision: 0,
    requestedVia: "garden_detail",
    requestedAt: "2026-08-27T12:00:00.000Z",
    expiresAt: "2026-09-26T12:00:00.000Z",
    canAskAgain: false,
  },
};

const queueResponse: GardenJoinRequestQueueResponse = {
  ok: true,
  items: [
    {
      ...selfResponse.request!,
      accountAddress: "0x4444444444444444444444444444444444444444",
      displayName: "Maya",
    },
  ],
  rateLimitedRecently: false,
};

describe("useGardenJoinRequests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAwaitingJoinRequestsStore.setState({ requestsByScope: {} });
    testClient = createTestQueryClient();
    // Remount tests need the normal cache lifetime; the helper otherwise collects immediately.
    testClient.setDefaultOptions({
      ...testClient.getDefaultOptions(),
      queries: { ...testClient.getDefaultOptions().queries, gcTime: 5 * 60 * 1000 },
    });
    mocks.accountAddress = "0x2222222222222222222222222222222222222222";
    mocks.sign.mockResolvedValue("0x1234");
    mocks.mine.mockResolvedValue(selfResponse);
    mocks.create.mockResolvedValue(selfResponse);
    mocks.withdraw.mockResolvedValue({ ok: true });
    mocks.list.mockResolvedValue(queueResponse);
    mocks.resolve.mockResolvedValue({ ok: true, request: queueResponse.items[0] });
    mocks.authMode = "wallet";
    mocks.hasSmartClient = true;
    mocks.chainId = 42161;
    mocks.resolveSmartClient.mockResolvedValue({
      account: mocks.smartAccount,
      chain: { id: 42161 },
    });
    mocks.availability.mockResolvedValue({ ok: true, enabled: true });
    mocks.listWithStewardGrant.mockResolvedValue(queueResponse);
    mocks.stewardGrant.mockResolvedValue(STEWARD_GRANT);
    useJoinRequestCountGrantStore.setState({ grantsByScope: {}, stewardGrantByScope: {} });
    useStewardGrantRequestStore.setState({ requestsByScope: {} });
  });

  describe("steward read grant (PRD-1694)", () => {
    const scope = () => joinRequestCountGrantScope(42161, mocks.accountAddress)!;

    it("reads the queue with the sign-in grant and asks for no signature", async () => {
      useJoinRequestCountGrantStore.getState().keepStewardGrant(scope(), STEWARD_GRANT);
      const { result } = renderHook(() =>
        useGardenJoinRequests(GARDEN_A, { kind: "steward_access" })
      );
      await act(async () => {
        await result.current.loadQueue({ allowSignature: false });
      });
      expect(mocks.listWithStewardGrant).toHaveBeenCalledWith(
        GARDEN_A,
        { limit: 25, kind: "steward_access" },
        STEWARD_GRANT.token
      );
      expect(mocks.sign).not.toHaveBeenCalled();
      expect(mocks.list).not.toHaveBeenCalled();
      expect(result.current.queue).toEqual(queueResponse.items);
    });

    it("reads nothing and signs nothing without a grant when no signature is allowed", async () => {
      const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
      let response: unknown;
      await act(async () => {
        response = await result.current.loadQueue({ allowSignature: false });
      });
      expect(response).toBeNull();
      expect(mocks.listWithStewardGrant).not.toHaveBeenCalled();
      expect(mocks.sign).not.toHaveBeenCalled();
      expect(result.current.queueState).toEqual({ isLoading: false, error: null });
    });

    it("forgets a grant the service refuses as expired, and falls back to a signature only on request", async () => {
      useJoinRequestCountGrantStore.getState().keepStewardGrant(scope(), STEWARD_GRANT);
      mocks.listWithStewardGrant.mockRejectedValue(
        new GardenJoinRequestTransportError("expired", 401, "signature_invalid")
      );
      const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
      let response: unknown;
      await act(async () => {
        response = await result.current.loadQueue({ allowSignature: false });
      });
      expect(response).toBeNull();
      expect(useJoinRequestCountGrantStore.getState().stewardGrantByScope[scope()]).toBeUndefined();
      expect(mocks.sign).not.toHaveBeenCalled();

      useJoinRequestCountGrantStore.getState().keepStewardGrant(scope(), STEWARD_GRANT);
      await act(async () => {
        await result.current.loadQueue();
      });
      expect(mocks.sign).toHaveBeenCalledOnce();
      expect(mocks.list).toHaveBeenCalledOnce();
    });

    it("shows a refused role, and keeps the grant: it names no garden", async () => {
      useJoinRequestCountGrantStore.getState().keepStewardGrant(scope(), STEWARD_GRANT);
      mocks.listWithStewardGrant.mockRejectedValue(
        new GardenJoinRequestTransportError("no role", 403, "garden_role_required")
      );
      const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
      await act(async () => {
        await result.current.loadQueue({ allowSignature: false }).catch(() => undefined);
      });
      expect(result.current.queue).toEqual([]);
      expect(result.current.queueState.error).toBeInstanceOf(GardenJoinRequestTransportError);
      expect(useJoinRequestCountGrantStore.getState().stewardGrantByScope[scope()]).toEqual(
        STEWARD_GRANT
      );
      expect(mocks.sign).not.toHaveBeenCalled();
    });

    it("shows every component the request in flight, and a failed exchange after a signature", async () => {
      let failExchange: (error: Error) => void = () => {};
      mocks.stewardGrant.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failExchange = reject;
          })
      );
      const starter = renderHook(() => useStewardReadGrant());
      const card = renderHook(() => useStewardReadGrant());
      let settled: Promise<boolean> | undefined;
      act(() => {
        settled = starter.result.current.request();
      });
      await waitFor(() => expect(card.result.current.isRequesting).toBe(true));
      // Asking again joins the same request rather than signing twice.
      let again: Promise<boolean> | undefined;
      act(() => {
        again = card.result.current.request();
      });
      await act(async () => {
        failExchange(new GardenJoinRequestTransportError("down", 503, "provider_unavailable"));
        await expect(settled).resolves.toBe(false);
        await expect(again).resolves.toBe(false);
      });
      expect(mocks.sign).toHaveBeenCalledOnce();
      expect(card.result.current.isRequesting).toBe(false);
      expect(card.result.current.error).toBeInstanceOf(GardenJoinRequestTransportError);
      expect(card.result.current.hasGrant).toBe(false);
    });

    it("treats a declined sign-in signature as a choice, with nothing to show", async () => {
      mocks.sign.mockRejectedValueOnce(
        Object.assign(new Error("User rejected the request."), { code: 4001 })
      );
      const { result } = renderHook(() => useStewardReadGrant());
      await act(async () => {
        await expect(result.current.request()).resolves.toBe(false);
      });
      expect(result.current.error).toBeNull();
      expect(result.current.isRequesting).toBe(false);
      expect(mocks.stewardGrant).not.toHaveBeenCalled();
    });

    it("asks for the one sign-in signature once, and keeps the grant it earns", async () => {
      const first = renderHook(() => useStewardReadGrant({ requestOnSignIn: true }));
      await waitFor(() => expect(first.result.current.hasGrant).toBe(true));
      expect(mocks.sign).toHaveBeenCalledOnce();
      // Sign-In with Ethereum shape, naming the page's own origin (PRD-1694).
      const message = String(mocks.sign.mock.calls[0][0]);
      expect(message).toMatch(
        new RegExp(
          `^${new URL(window.location.origin).host} wants you to sign in with your Ethereum account:\n`
        )
      );
      expect(message).toContain(`URI: ${window.location.origin}`);
      expect(message).toContain("Green Goods Hub sign-in");
      expect(mocks.stewardGrant.mock.calls[0][0]).toMatchObject({
        version: 1,
        chainId: 42161,
        origin: window.location.origin,
        accountAddress: mocks.accountAddress,
        signature: "0x1234",
      });
      // Another mount with the grant kept asks for nothing.
      renderHook(() => useStewardReadGrant({ requestOnSignIn: true }));
      expect(mocks.sign).toHaveBeenCalledOnce();
    });
  });

  it("does not advertise steward support from a legacy membership-only API", async () => {
    const { result } = renderHook(() => useGardenJoinRequestAvailability("steward_access"));
    await waitFor(() => expect(mocks.availability).toHaveBeenCalledOnce());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(false);
    const membership = renderHook(() => useGardenJoinRequestAvailability());
    await waitFor(() => expect(membership.result.current).toBe(true));
  });

  it("advertises stewardship only when the enabled API lists it", async () => {
    mocks.availability.mockResolvedValue({
      ok: true,
      enabled: true,
      supportedKinds: ["steward_access"],
    });
    const { result } = renderHook(() => useGardenJoinRequestAvailability("steward_access"));
    await waitFor(() => expect(result.current).toBe(true));
    const membership = renderHook(() => useGardenJoinRequestAvailability());
    expect(membership.result.current).toBe(false);
  });

  it("distinguishes an initial capability check from a failed service", async () => {
    let reject!: (error: Error) => void;
    mocks.availability.mockReturnValueOnce(
      new Promise((_resolve, rejectPromise) => {
        reject = rejectPromise;
      })
    );
    const { result } = renderHook(() => useGardenJoinRequestAvailabilityState("steward_access"));
    expect(result.current).toEqual({
      available: false,
      memberEmails: false,
      isLoading: true,
      error: null,
    });
    const failure = new GardenJoinRequestTransportError("The service could not be reached.");
    await act(async () => {
      reject(failure);
    });
    await waitFor(() =>
      expect(result.current).toEqual({
        available: false,
        memberEmails: false,
        isLoading: false,
        error: failure,
      })
    );
  });

  it("signs steward intent with the primary passkey account and retains a kind-bound status grant", async () => {
    mocks.authMode = "passkey";
    const stewardResponse = {
      ...selfResponse,
      request: {
        ...selfResponse.request!,
        kind: "steward_access" as const,
        requestedVia: "admin_access" as const,
      },
    };
    mocks.create.mockResolvedValue(stewardResponse);
    const { result } = renderHook(() =>
      useGardenJoinRequests(GARDEN_A, { kind: "steward_access" })
    );
    await act(async () => {
      await result.current.submitRequest({ displayName: "Maya", requestedVia: "admin_access" });
    });
    expect(mocks.signerInput).toHaveBeenCalledWith(
      expect.objectContaining({ authMode: "passkey", account: mocks.smartAccount })
    );
    expect(mocks.create).toHaveBeenCalledWith(
      GARDEN_A,
      expect.objectContaining({ kind: "steward_access", requestedVia: "admin_access" }),
      expect.objectContaining({
        accountAddress: mocks.accountAddress,
        kind: "steward_access",
        readSelf: {
          audience: window.location.origin,
          content: expect.objectContaining({ kind: "steward_access" }),
        },
      })
    );
    expect(mocks.sign).toHaveBeenCalledWith(
      expect.stringContaining("Requested role: Steward (Operator)")
    );
  });

  it("keeps membership status and authorization separate from steward status for the same account and garden", async () => {
    const member = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await member.result.current.checkStatus();
    });
    const steward = renderHook(() => useGardenJoinRequests(GARDEN_A, { kind: "steward_access" }));
    expect(steward.result.current.request).toBeNull();
    expect(steward.result.current.canRefreshStatus).toBe(false);
    expect(steward.result.current.scopeKey).not.toBe(member.result.current.scopeKey);
    mocks.mine.mockResolvedValue({ ok: true, request: null });
    await act(async () => {
      await steward.result.current.checkStatus();
    });
    expect(mocks.mine.mock.calls[1][1]).toMatchObject({
      action: "read_self",
      kind: "steward_access",
    });
    expect(member.result.current.request).toEqual(selfResponse.request);
  });

  it("does not hold a steward status read behind a membership write", async () => {
    const pendingCreate = deferred<GardenJoinRequestSelfResponse>();
    mocks.create.mockReturnValueOnce(pendingCreate.promise);
    const member = renderHook(() => useGardenJoinRequests(GARDEN_A));
    const steward = renderHook(() => useGardenJoinRequests(GARDEN_A, { kind: "steward_access" }));
    let sending!: Promise<unknown>;
    let checking!: Promise<unknown>;
    await act(async () => {
      sending = member.result.current.submitRequest({
        displayName: "Maya",
        requestedVia: "garden_detail",
      });
    });
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    await act(async () => {
      checking = steward.result.current.checkStatus();
    });
    try {
      expect(mocks.mine).toHaveBeenCalledOnce();
    } finally {
      await act(async () => {
        pendingCreate.resolve(selfResponse);
        await Promise.all([sending, checking]);
      });
    }
  });

  it("rejects a mismatched kind passed to the membership hook before signing", async () => {
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await expect(
        result.current.submitRequest({
          kind: "steward_access",
          displayName: "Maya",
          requestedVia: "admin_access",
        })
      ).rejects.toMatchObject({ errorCode: "invalid_request" });
    });
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("lazily resolves a restored passkey account before signing a steward request", async () => {
    mocks.authMode = "passkey";
    mocks.hasSmartClient = false;
    const { result } = renderHook(() =>
      useGardenJoinRequests(GARDEN_A, { kind: "steward_access" })
    );
    await act(async () => {
      await result.current.submitRequest({ displayName: "Maya", requestedVia: "admin_access" });
    });
    expect(mocks.resolveSmartClient).toHaveBeenCalledWith(42161);
    expect(mocks.signerInput).toHaveBeenCalledWith(
      expect.objectContaining({ authMode: "passkey", account: mocks.smartAccount })
    );
    expect(mocks.create.mock.calls[0][2].accountAddress).toBe(mocks.accountAddress);
  });

  it("rejects a passkey signer belonging to a different primary account", async () => {
    mocks.authMode = "passkey";
    mocks.hasSmartClient = false;
    mocks.resolveSmartClient.mockResolvedValue({
      account: { ...mocks.smartAccount, address: GARDEN_B },
      chain: { id: 42161 },
    });
    const { result } = renderHook(() =>
      useGardenJoinRequests(GARDEN_A, { kind: "steward_access" })
    );
    await act(async () => {
      await expect(
        result.current.submitRequest({ displayName: "Maya", requestedVia: "admin_access" })
      ).rejects.toThrow();
    });
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects a restored passkey resolution after its account scope changes", async () => {
    mocks.authMode = "passkey";
    mocks.hasSmartClient = false;
    const resolving = deferred<unknown>();
    mocks.resolveSmartClient.mockReturnValueOnce(resolving.promise);
    const { result, rerender } = renderHook(() =>
      useGardenJoinRequests(GARDEN_A, { kind: "steward_access" })
    );
    let sending!: Promise<unknown>;
    await act(async () => {
      sending = result.current
        .submitRequest({ displayName: "Maya", requestedVia: "admin_access" })
        .catch((error) => error);
    });
    await act(async () => {
      await Promise.resolve();
    });
    mocks.accountAddress = GARDEN_B;
    rerender();
    await act(async () => {
      resolving.resolve({ account: mocks.smartAccount, chain: { id: 42161 } });
      expect(await sending).toBeInstanceOf(Error);
    });
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("keeps steward requests in the review queue until the target on-chain role is confirmed", async () => {
    const steward = {
      ...queueResponse.items[0],
      kind: "steward_access" as const,
      requestedVia: "admin_access" as const,
    };
    mocks.list.mockResolvedValue({ ...queueResponse, items: [steward] });
    mocks.resolve.mockResolvedValueOnce({ ok: true, request: steward, pendingOnchainRole: true });
    const { result } = renderHook(() =>
      useGardenJoinRequests(GARDEN_A, { kind: "steward_access" })
    );
    await act(async () => {
      await result.current.loadQueue();
    });
    await act(async () => {
      await result.current.resolveRequest(steward.id, {
        action: "welcome",
        expectedRevision: steward.revision,
      });
    });
    expect(result.current.queue).toEqual([steward]);
    expect(mocks.resolve.mock.calls[0][3]).toMatchObject({
      action: "welcome",
      kind: "steward_access",
      requestId: steward.id,
    });
    mocks.resolve.mockResolvedValueOnce({ ok: true, request: { ...steward, state: "welcomed" } });
    await act(async () => {
      await result.current.resolveRequest(steward.id, {
        action: "welcome",
        expectedRevision: steward.revision,
      });
    });
    expect(result.current.queue).toEqual([]);
  });

  it("retains pending status and its authorization when the dialog remounts", async () => {
    const first = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await first.result.current.submitRequest({
        displayName: "Maya",
        requestedVia: "garden_detail",
      });
    });
    first.unmount();
    const second = renderHook(() => useGardenJoinRequests(GARDEN_A));
    expect(second.result.current.request?.state).toBe("pending");
    expect(second.result.current.hasCheckedStatus).toBe(true);
    await act(async () => {
      await second.result.current.checkStatus();
    });
    expect(mocks.mine.mock.calls[0][1]).toMatchObject({
      action: "create",
      readSelf: { audience: window.location.origin },
    });
  });

  it("reuses an independently signed status proof until expiry", async () => {
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await result.current.checkStatus();
      await result.current.checkStatus();
    });
    expect(mocks.mine.mock.calls[0][1]).toBe(mocks.mine.mock.calls[1][1]);
  });

  it("reconciles a lost create response using its retained grant after remount", async () => {
    mocks.create.mockRejectedValueOnce(
      new GardenJoinRequestTransportError("Lost response", undefined, undefined, true)
    );
    const first = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await expect(
        first.result.current.submitRequest({ displayName: "Maya", requestedVia: "garden_detail" })
      ).rejects.toThrow();
    });
    first.unmount();
    const second = renderHook(() => useGardenJoinRequests(GARDEN_A));
    expect(second.result.current.outcomeUnknown).toBe(true);
    expect(second.result.current.hasCheckedStatus).toBe(false);
    await act(async () => {
      await second.result.current.checkStatus();
    });
    expect(mocks.sign).toHaveBeenCalledOnce();
    expect(second.result.current.outcomeUnknown).toBe(false);
    expect(second.result.current.request?.state).toBe("pending");
  });

  it("does not reuse authorization after logout removes the private query", async () => {
    const first = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await first.result.current.checkStatus();
    });
    first.unmount();
    // Real QueryCache removal with the namespace rule used by Auth.signOut.
    testClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== "greengoods" });
    const second = renderHook(() => useGardenJoinRequests(GARDEN_A));
    expect(second.result.current.request).toBeNull();
    await act(async () => {
      await second.result.current.checkStatus();
    });
    expect(mocks.sign).toHaveBeenCalledTimes(2);
  });

  it("ignores a read held across logout and same-account login", async () => {
    const pending = deferred<GardenJoinRequestSelfResponse>();
    mocks.mine.mockReturnValueOnce(pending.promise);
    const first = renderHook(() => useGardenJoinRequests(GARDEN_A));
    let response!: Promise<unknown>;
    act(() => {
      response = first.result.current.checkStatus();
    });
    await waitFor(() => expect(mocks.mine).toHaveBeenCalledOnce());
    first.unmount();
    testClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== "greengoods" });
    const second = renderHook(() => useGardenJoinRequests(GARDEN_A));
    pending.resolve(selfResponse);
    await act(async () => {
      expect(await response).toBeNull();
    });
    expect(second.result.current.request).toBeNull();
    expect(second.result.current.canRefreshStatus).toBe(false);
  });

  it("does not dispatch a late signature after account A changes to B and back", async () => {
    const pending = deferred<`0x${string}`>();
    mocks.sign.mockReturnValueOnce(pending.promise);
    const { result, rerender } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    let sending!: Promise<unknown>;
    act(() => {
      sending = result.current.submitRequest({
        displayName: "Maya",
        requestedVia: "garden_detail",
      });
    });
    await waitFor(() => expect(mocks.sign).toHaveBeenCalledOnce());
    mocks.accountAddress = "0x4444444444444444444444444444444444444444";
    rerender();
    mocks.accountAddress = "0x2222222222222222222222222222222222222222";
    rerender();
    pending.resolve("0x1234");
    await act(async () => {
      expect(await sending).toBeNull();
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(result.current.canRefreshStatus).toBe(false);
  });

  it("requests fresh status authorization after expiry and rejects an expired signing result", async () => {
    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
      await act(async () => {
        await result.current.checkStatus();
      });
      clock += 301_000;
      await act(async () => {
        await result.current.checkStatus();
      });
      expect(mocks.sign).toHaveBeenCalledTimes(2);
      mocks.sign.mockImplementationOnce(async () => {
        clock += 301_000;
        return "0x1234";
      });
      await act(async () => {
        await expect(
          result.current.submitRequest({ displayName: "Maya", requestedVia: "garden_detail" })
        ).rejects.toMatchObject({ errorCode: "signature_expired" });
      });
      expect(mocks.create).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it("keeps private status out of the actual persistence policy and credentials out of query data", async () => {
    const { createShouldDehydrateQuery } = await import("../../config/query-persistence");
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await result.current.checkStatus();
    });
    const query = testClient
      .getQueryCache()
      .getAll()
      .find((q) => q.queryKey[0] === "garden-join-requests")!;
    expect(createShouldDehydrateQuery()(query)).toBe(false);
    expect(JSON.stringify(query.state.data)).not.toContain("signature");
    expect(JSON.stringify(query.state.data)).not.toContain("nonce");
  });

  it("does not expose a late status response after the garden changes", async () => {
    const pendingMine = deferred<GardenJoinRequestSelfResponse>();
    mocks.mine.mockReturnValueOnce(pendingMine.promise);
    const { result, rerender } = renderHook(
      ({ gardenAddress }) => useGardenJoinRequests(gardenAddress),
      { initialProps: { gardenAddress: GARDEN_A as Address } }
    );

    let statusPromise!: Promise<unknown>;
    act(() => {
      statusPromise = result.current.checkStatus();
    });
    await waitFor(() => expect(mocks.mine).toHaveBeenCalledOnce());

    rerender({ gardenAddress: GARDEN_B });
    pendingMine.resolve(selfResponse);
    await act(async () => {
      await statusPromise;
    });

    expect(result.current.request).toBeNull();
    expect(result.current.hasCheckedStatus).toBe(false);
    expect(result.current.statusState).toEqual({ isLoading: false, error: null });
  });

  it("invalidates an earlier absent result after an uncertain send until a signed read reconciles it", async () => {
    mocks.mine.mockResolvedValueOnce({ ok: true, request: null });
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await result.current.checkStatus();
    });
    expect(result.current.hasCheckedStatus).toBe(true);
    mocks.create.mockRejectedValueOnce(
      new GardenJoinRequestTransportError("Lost response", 503, "provider_unavailable", true)
    );
    await act(async () => {
      await expect(
        result.current.submitRequest({ displayName: "Maya", requestedVia: "garden_detail" })
      ).rejects.toMatchObject({ outcomeUnknown: true });
    });
    expect(result.current.hasCheckedStatus).toBe(false);
    mocks.mine.mockRejectedValueOnce(new Error("Temporary status failure"));
    await act(async () => {
      await expect(result.current.checkStatus()).rejects.toThrow();
    });
    expect(result.current.hasCheckedStatus).toBe(false);
    await act(async () => {
      await result.current.checkStatus();
    });
    expect(result.current.request).toEqual(selfResponse.request);
    expect(result.current.hasCheckedStatus).toBe(true);
    expect(mocks.mine).toHaveBeenLastCalledWith(
      GARDEN_A,
      expect.objectContaining({
        action: "create",
        signature: "0x1234",
        readSelf: expect.any(Object),
      })
    );
  });

  it("clears a loaded queue when the signed-in account changes", async () => {
    const { result, rerender } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await result.current.loadQueue();
    });
    expect(result.current.queue).toHaveLength(1);

    mocks.accountAddress = "0x5555555555555555555555555555555555555555";
    rerender();

    expect(result.current.queue).toEqual([]);
    expect(result.current.nextCursor).toBeUndefined();
  });

  it("does not let an older status read replace a newly submitted request", async () => {
    const pendingMine = deferred<GardenJoinRequestSelfResponse>();
    mocks.mine.mockReturnValueOnce(pendingMine.promise);
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));

    let statusPromise!: Promise<unknown>;
    act(() => {
      statusPromise = result.current.checkStatus();
    });
    await waitFor(() => expect(mocks.mine).toHaveBeenCalledOnce());

    await act(async () => {
      await result.current.submitRequest({ displayName: "Maya", requestedVia: "garden_detail" });
    });
    pendingMine.resolve({ ok: true, request: null });
    await act(async () => {
      await statusPromise;
    });

    expect(result.current.request).toEqual(selfResponse.request);
    expect(result.current.hasCheckedStatus).toBe(true);
  });

  it("waits for an in-flight submission before starting a later status check", async () => {
    const pendingCreate = deferred<GardenJoinRequestSelfResponse>();
    let submissionSettled = false;
    mocks.create.mockReturnValueOnce(pendingCreate.promise);
    mocks.mine.mockImplementationOnce(async () => {
      expect(submissionSettled).toBe(true);
      return selfResponse;
    });
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));

    let submitPromise!: Promise<unknown>;
    let statusPromise!: Promise<unknown>;
    act(() => {
      submitPromise = result.current.submitRequest({
        displayName: "Maya",
        requestedVia: "garden_detail",
      });
    });
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());

    act(() => {
      statusPromise = result.current.checkStatus();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.mine).not.toHaveBeenCalled();

    submissionSettled = true;
    pendingCreate.resolve(selfResponse);
    await act(async () => {
      await Promise.all([submitPromise, statusPromise]);
    });

    expect(mocks.mine).toHaveBeenCalledOnce();
    expect(result.current.request).toEqual(selfResponse.request);
    expect(result.current.hasCheckedStatus).toBe(true);
  });

  it("shares the in-flight write barrier with a remounted status reader", async () => {
    const pendingCreate = deferred<GardenJoinRequestSelfResponse>();
    mocks.create.mockReturnValueOnce(pendingCreate.promise);
    const first = renderHook(() => useGardenJoinRequests(GARDEN_A));
    let submitting!: Promise<unknown>;
    await act(async () => {
      submitting = first.result.current.submitRequest({
        displayName: "Maya",
        requestedVia: "garden_detail",
      });
    });
    first.unmount();
    const second = renderHook(() => useGardenJoinRequests(GARDEN_A));
    let checking!: Promise<unknown>;
    await act(async () => {
      checking = second.result.current.checkStatus();
    });
    expect(mocks.mine).not.toHaveBeenCalled();
    await act(async () => {
      pendingCreate.resolve(selfResponse);
      await Promise.all([submitting, checking]);
    });
    expect(mocks.sign).toHaveBeenCalledOnce();
    expect(second.result.current.request).toEqual(selfResponse.request);
  });

  it("ignores an older empty status response after a newer create succeeds", async () => {
    const pendingRead = deferred<GardenJoinRequestSelfResponse>();
    mocks.mine.mockReturnValueOnce(pendingRead.promise);
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    let checking!: Promise<unknown>;
    await act(async () => {
      checking = result.current.checkStatus();
    });
    await act(async () => {
      await result.current.submitRequest({ displayName: "Maya", requestedVia: "garden_detail" });
    });
    await act(async () => {
      pendingRead.resolve({ ok: true, request: null });
      expect(await checking).toBeNull();
    });
    expect(result.current.request).toEqual(selfResponse.request);
  });

  it("clears a superseded status spinner when withdrawing", async () => {
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await result.current.checkStatus();
    });
    const pendingRead = deferred<GardenJoinRequestSelfResponse>();
    mocks.mine.mockReturnValueOnce(pendingRead.promise);
    let checking!: Promise<unknown>;
    await act(async () => {
      checking = result.current.checkStatus();
    });
    expect(result.current.statusState.isLoading).toBe(true);
    await act(async () => {
      await result.current.withdrawRequest();
    });
    await act(async () => {
      pendingRead.resolve(selfResponse);
      await checking;
    });
    expect(result.current.request).toBeNull();
    expect(result.current.statusState.isLoading).toBe(false);
  });

  it("never prompts for a signature during automatic status reconciliation", async () => {
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await result.current.checkStatus({ allowSignature: false });
    });
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.mine).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.submitRequest({ displayName: "Maya", requestedVia: "garden_detail" });
    });
    const clock = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(clock + 301_000);
    try {
      await act(async () => {
        await result.current.checkStatus({ allowSignature: false });
      });
      expect(mocks.sign).toHaveBeenCalledOnce();
      expect(mocks.mine).not.toHaveBeenCalled();
      expect(result.current.request).toEqual(selfResponse.request);
      expect(result.current.hasCheckedStatus).toBe(true);
    } finally {
      now.mockRestore();
    }
  });

  it("does not wait for a logged-out session's unfinished signature", async () => {
    const signing = deferred<`0x${string}`>();
    mocks.sign.mockReturnValueOnce(signing.promise);
    const first = renderHook(() => useGardenJoinRequests(GARDEN_A));
    let submitting!: Promise<unknown>;
    await act(async () => {
      submitting = first.result.current.submitRequest({
        displayName: "Maya",
        requestedVia: "garden_detail",
      });
    });
    act(() => testClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "greengoods" }));
    first.unmount();
    const second = renderHook(() => useGardenJoinRequests(GARDEN_A));
    let checking!: Promise<unknown>;
    await act(async () => {
      checking = second.result.current.checkStatus();
    });
    try {
      await waitFor(() => expect(mocks.mine).toHaveBeenCalledOnce());
    } finally {
      await act(async () => {
        signing.resolve("0x1234");
        await Promise.all([submitting, checking]);
      });
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("shows and records a failed request, but not a declined signature", async () => {
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    const input = { displayName: "Maya", requestedVia: "garden_detail" as const };

    mocks.create.mockRejectedValueOnce(
      new GardenJoinRequestTransportError("unavailable", 503, "provider_unavailable", true)
    );
    await act(async () => {
      await result.current.submitRequest(input).catch(() => undefined);
    });
    expect(result.current.mutationState.error).toBeInstanceOf(GardenJoinRequestTransportError);
    expect(mocks.trackFailed).toHaveBeenCalledWith({
      operation: "create",
      status: 503,
      errorCode: "provider_unavailable",
    });

    mocks.trackFailed.mockClear();
    mocks.create.mockRejectedValueOnce(
      Object.assign(new Error("User rejected the request."), { code: 4001 })
    );
    await act(async () => {
      await result.current.submitRequest(input).catch(() => undefined);
    });
    expect(result.current.mutationState.error).toBeNull();
    expect(mocks.trackFailed).not.toHaveBeenCalled();
  });

  it("binds a withdrawal proof to the loaded request and revision", async () => {
    const { result } = renderHook(() => useGardenJoinRequests(GARDEN_A));
    await act(async () => {
      await result.current.checkStatus();
    });

    await act(async () => {
      await result.current.withdrawRequest();
    });

    expect(mocks.withdraw).toHaveBeenCalledWith(
      GARDEN_A,
      expect.objectContaining({
        action: "withdraw",
        requestId: "request-a",
        expectedRevision: 0,
      })
    );
    expect(result.current.request).toBeNull();
  });
});

// Home's switcher, Explore and the no-garden Home mark a garden the member asked to join.
describe("useAwaitingJoinRequests", () => {
  // A request still open: the service answers it with an expiry a month out.
  const openResponse: GardenJoinRequestSelfResponse = {
    ok: true,
    request: {
      ...selfResponse.request!,
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    },
  };
  const scope = () => awaitingJoinRequestScope(mocks.chainId, mocks.accountAddress)!;

  function newQueryClient() {
    testClient = createTestQueryClient();
    testClient.setDefaultOptions({
      ...testClient.getDefaultOptions(),
      queries: { ...testClient.getDefaultOptions().queries, gcTime: 5 * 60 * 1000 },
    });
  }

  // A relaunch: the session's cache is gone, and the device's records come back from storage.
  // The store persists its reset too, so storage is restored to what the last launch wrote.
  async function relaunch() {
    newQueryClient();
    const saved = localStorage.getItem(AWAITING_JOIN_REQUESTS_STORAGE_KEY);
    useAwaitingJoinRequestsStore.setState({ requestsByScope: {} });
    if (saved === null) localStorage.removeItem(AWAITING_JOIN_REQUESTS_STORAGE_KEY);
    else localStorage.setItem(AWAITING_JOIN_REQUESTS_STORAGE_KEY, saved);
    await useAwaitingJoinRequestsStore.persist.rehydrate();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAwaitingJoinRequestsStore.setState({ requestsByScope: {} });
    newQueryClient();
    mocks.accountAddress = "0x2222222222222222222222222222222222222222";
    mocks.authMode = "wallet";
    mocks.hasSmartClient = true;
    mocks.chainId = 42161;
    mocks.sign.mockResolvedValue("0x1234");
    mocks.create.mockResolvedValue(openResponse);
    mocks.mine.mockResolvedValue(openResponse);
    mocks.withdraw.mockResolvedValue({ ok: true });
  });

  async function sendRequest(garden: Address) {
    const dialog = renderHook(() => useGardenJoinRequests(garden));
    await act(async () => {
      await dialog.result.current.submitRequest({
        displayName: "Maya",
        requestedVia: "garden_detail",
      });
    });
    return dialog;
  }

  it("marks a garden whose request waits for a steward, without asking for a signature", async () => {
    const dialog = await sendRequest(GARDEN_A);
    dialog.unmount();
    mocks.sign.mockClear();

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A, GARDEN_B]));

    expect([...result.current]).toEqual([GARDEN_A.toLowerCase()]);
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.mine).not.toHaveBeenCalled();
  });

  it("drops the mark once the request is withdrawn", async () => {
    const dialog = await sendRequest(GARDEN_A);
    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));
    expect(result.current.has(GARDEN_A.toLowerCase())).toBe(true);

    await act(async () => {
      await dialog.result.current.withdrawRequest();
    });

    // The query cache tells its observers on its own schedule.
    await waitFor(() => expect(result.current.size).toBe(0));
  });

  // The session forgets a request five minutes after the garden's page closes; a list that
  // shows the mark keeps it for as long as it is on screen.
  it("keeps the mark while a list shows it, after the garden's page closes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const dialog = await sendRequest(GARDEN_A);
      const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));
      dialog.unmount();

      await act(async () => {
        vi.advanceTimersByTime(6 * 60 * 1000);
      });

      expect(result.current.has(GARDEN_A.toLowerCase())).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never marks another account's request", async () => {
    const dialog = await sendRequest(GARDEN_A);
    dialog.unmount();
    mocks.accountAddress = "0x5555555555555555555555555555555555555555";

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));

    expect(result.current.size).toBe(0);
  });

  it("never marks a request sent on another chain", async () => {
    const dialog = await sendRequest(GARDEN_A);
    dialog.unmount();
    mocks.chainId = 11155111;

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));

    expect(result.current.size).toBe(0);
  });

  it("marks nothing without a signed-in account", () => {
    mocks.accountAddress = null as unknown as Address;

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));

    expect(result.current.size).toBe(0);
  });

  // The service shows a request only to the account's signature, so what this device sent is
  // kept on the device: Waiting for approval survives a relaunch without a signature prompt.
  it("keeps the mark through a relaunch from the record the device kept, with no signature", async () => {
    const dialog = await sendRequest(GARDEN_A);
    dialog.unmount();
    await relaunch();
    mocks.sign.mockClear();

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A, GARDEN_B]));

    expect([...result.current]).toEqual([GARDEN_A.toLowerCase()]);
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.mine).not.toHaveBeenCalled();
  });

  it("records only the garden and the request's expiry: no proof, nonce or signature", async () => {
    await sendRequest(GARDEN_A);

    const saved = localStorage.getItem(AWAITING_JOIN_REQUESTS_STORAGE_KEY) ?? "null";
    expect(JSON.parse(saved).state).toEqual({
      requestsByScope: {
        [scope()]: {
          [GARDEN_A.toLowerCase()]: { expiresAt: Date.parse(openResponse.request!.expiresAt) },
        },
      },
    });
    expect(saved).not.toMatch(/0x1234|nonce|signature|request-a/);
  });

  it("forgets the record once the request is withdrawn", async () => {
    const dialog = await sendRequest(GARDEN_A);
    await act(async () => {
      await dialog.result.current.withdrawRequest();
    });
    dialog.unmount();
    await relaunch();

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));

    expect(result.current.size).toBe(0);
  });

  it("forgets the record once a check finds the request answered", async () => {
    const dialog = await sendRequest(GARDEN_A);
    mocks.mine.mockResolvedValue({
      ok: true,
      request: { ...openResponse.request!, state: "welcomed" },
    });
    await act(async () => {
      await dialog.result.current.checkStatus();
    });
    dialog.unmount();
    await relaunch();

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));

    expect(result.current.size).toBe(0);
  });

  // A welcome is on chain before the indexer lists the account (PRD-1209): for a request this
  // device was waiting on, it stands in for the gardener role from the moment the steward gave
  // it, as an open join does. A decline, a welcome older than the stand-in's limit, or a welcome
  // read again once the wait ended (the member may have left since) grants nothing.
  it.each([
    { answer: "a welcome just given", state: "welcomed", age: 0, waiting: true, standsIn: true },
    {
      answer: "an older welcome",
      state: "welcomed",
      age: 16 * 60_000,
      waiting: true,
      standsIn: false,
    },
    { answer: "a decline", state: "declined", age: 0, waiting: true, standsIn: false },
    { answer: "a welcome read again", state: "welcomed", age: 0, waiting: false, standsIn: false },
  ] as const)("lets $answer stand in for the gardener role: $standsIn", async ({
    state,
    age,
    waiting,
    standsIn,
  }) => {
    const dialog = await sendRequest(GARDEN_A);
    if (!waiting) useAwaitingJoinRequestsStore.getState().forgetRequests(scope(), [GARDEN_A]);
    mocks.mine.mockResolvedValue({
      ok: true,
      request: {
        ...openResponse.request!,
        state,
        resolvedAt: new Date(Date.now() - age).toISOString(),
      },
    });

    await act(async () => {
      await dialog.result.current.checkStatus();
    });

    expect(pendingJoinGardenIds(mocks.accountAddress).has(GARDEN_A.toLowerCase())).toBe(standsIn);
  });

  it("lets a check made this session outrank a record the device kept", async () => {
    const dialog = await sendRequest(GARDEN_A);
    mocks.mine.mockResolvedValue({ ok: true, request: null });
    await act(async () => {
      await dialog.result.current.checkStatus();
    });
    // A record that outlived its answer: a refused storage write, or an older launch's note.
    useAwaitingJoinRequestsStore
      .getState()
      .noteRequest(scope(), GARDEN_A, openResponse.request!, Date.now());

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));

    expect(result.current.size).toBe(0);
  });

  it("drops the mark once the recorded request expires", () => {
    useAwaitingJoinRequestsStore.setState({
      requestsByScope: { [scope()]: { [GARDEN_A.toLowerCase()]: { expiresAt: Date.now() - 1 } } },
    });

    const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));

    expect(result.current.size).toBe(0);
  });

  // A request lapses a month after it is sent, past the 32-bit timer limit (about 24.8 days), so
  // the list on screen must wait in steps and still drop the mark on the day it lapses.
  it("drops the mark while the list is on screen, on the day the request lapses", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const day = 86_400_000;
      useAwaitingJoinRequestsStore.setState({
        requestsByScope: {
          [scope()]: { [GARDEN_A.toLowerCase()]: { expiresAt: Date.now() + 30 * day } },
        },
      });
      const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));
      expect(result.current.has(GARDEN_A.toLowerCase())).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(25 * day);
      });
      expect(result.current.has(GARDEN_A.toLowerCase())).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(5 * day);
      });
      expect(result.current.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  // The session's own answer lapses too: a list kept open past its expiry drops the mark.
  it("drops a pending answer from this session once it lapses", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const lapsing = new Date(Date.now() + 60_000).toISOString();
      mocks.create.mockResolvedValue({
        ok: true,
        request: { ...openResponse.request!, expiresAt: lapsing },
      });
      await sendRequest(GARDEN_A);
      const { result } = renderHook(() => useAwaitingJoinRequests([GARDEN_A]));
      expect(result.current.has(GARDEN_A.toLowerCase())).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(61_000);
      });
      expect(result.current.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
