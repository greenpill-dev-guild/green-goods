import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensKeys } from "../../../config/query-keys/identity";
import { useProfileEnsRegistration } from "../../../hooks/ens/useProfileEnsRegistration";
import { registerTelemetrySink } from "../../../modules/app/telemetry-sink";
import { setEnsRegistrationEnabled } from "../../../modules/ens/registration-rollout";
import type {
  BroadcastReference,
  TransactionSendOptions,
} from "../../../modules/transactions/types";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const { directory, send, reconcile } = vi.hoisted(() => ({
  directory: vi.fn(),
  send: vi.fn(),
  reconcile: vi.fn(),
}));
vi.mock("../../../config/passkeyServer", () => ({ readEnsNameRegistration: directory }));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => ({ sendContractCall: send, reconcileBroadcast: reconcile }),
}));

const ACCOUNT = "0x1234567890abcdef1234567890abcdef12345678";
const REGISTRAR = "0x9999999999999999999999999999999999999999";
const SIGNATURE = ("0x" + "21".repeat(65)) as `0x${string}`;
const OPERATION = {
  kind: "user-operation",
  hash: `0x${"42".repeat(32)}`,
  chainId: 42161,
} as const satisfies BroadcastReference;
const ready = { status: "ready" } as const;

function setup() {
  const queryClient = createTestQueryClient();
  // Preserve cached eligibility between unmount and remount.
  queryClient.setQueryDefaults(ensKeys.memberRegistration(ACCOUNT, "alice"), { gcTime: Infinity });
  return {
    ...renderHookWithQueryClient(() => useProfileEnsRegistration(ACCOUNT, "alice"), {
      queryClient,
    }),
    queryClient,
  };
}

function grant(account = ACCOUNT) {
  return {
    status: "grant",
    grant: {
      chainId: 42161,
      registrar: REGISTRAR,
      account,
      name: "alice",
      deadline: Math.floor(Date.now() / 1000) + 300,
      signature: SIGNATURE,
    },
  };
}

describe("Profile username registration", () => {
  const capture = vi.fn();
  let unregister = () => {};

  beforeEach(() => {
    directory.mockReset().mockResolvedValue(ready);
    send.mockReset();
    reconcile.mockReset().mockResolvedValue({ status: "unresolved" });
    capture.mockClear();
    unregister = registerTelemetrySink({ capture });
    setEnsRegistrationEnabled(true);
  });
  afterEach(() => {
    unregister();
    setEnsRegistrationEnabled(false);
  });

  it("never requests a grant if the runtime flag is off when the user acts", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.status.data).toEqual(ready));
    setEnsRegistrationEnabled(false);
    await act(() => result.current.claim.mutateAsync());
    expect(directory).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("rechecks a cached off result when Profile remounts", async () => {
    directory.mockResolvedValueOnce({ status: "off" });
    const first = setup();
    await waitFor(() => expect(first.result.current.status.data).toEqual({ status: "off" }));
    first.unmount();
    const profile = renderHookWithQueryClient(() => useProfileEnsRegistration(ACCOUNT, "alice"), {
      queryClient: first.queryClient,
    });
    await waitFor(() => expect(profile.result.current.status.data).toEqual(ready));
    expect(directory).toHaveBeenCalledTimes(2);
  });

  it("rejects a grant bound to another account", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.status.data).toEqual(ready));
    directory.mockResolvedValueOnce(grant(REGISTRAR));
    await act(async () => {
      await expect(result.current.claim.mutateAsync()).rejects.toThrow(/matches this account/);
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("stops before broadcasting if the flag turns off during the passkey prompt", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.status.data).toEqual(ready));
    directory.mockResolvedValueOnce(grant());
    const broadcast = vi.fn();
    send.mockImplementation(async (_, options: TransactionSendOptions) => {
      setEnsRegistrationEnabled(false);
      await options.onBeforeBroadcast?.();
      broadcast();
    });
    await act(async () => {
      await expect(result.current.claim.mutateAsync()).rejects.toThrow(/no longer available/);
    });
    expect(broadcast).not.toHaveBeenCalled();
    expect(result.current.stillConfirming).toBe(false);
  });

  it("submits the sponsored call once and keeps waiting when confirmation is uncertain", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.status.data).toEqual(ready));
    directory.mockResolvedValueOnce(grant());
    send.mockImplementation(async (_, options: TransactionSendOptions) => {
      await options.onBeforeBroadcast?.(OPERATION);
      throw new Error("Receipt still pending");
    });
    await act(async () => {
      await expect(result.current.claim.mutateAsync()).rejects.toThrow("Receipt still pending");
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        functionName: "claimName",
        address: REGISTRAR,
        account: ACCOUNT,
        value: 0n,
      }),
      expect.any(Object)
    );
    await waitFor(() => expect(result.current.stillConfirming).toBe(true));
    expect(reconcile).toHaveBeenCalledWith(OPERATION);
    await act(() => result.current.claim.mutateAsync());
    expect(send).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls.map(([event]) => event)).toEqual([
      "send_act_started",
      "send_act_ended",
    ]);
    const ended = capture.mock.calls[1]?.[1];
    expect(ended).toMatchObject({ act: "ens_registration", outcome: "confirming" });
    expect(JSON.stringify(ended)).not.toContain(ACCOUNT);
    expect(JSON.stringify(ended)).not.toContain("alice");
  });

  it("unlocks a retry after an uncertain submission receives a reverted receipt", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.status.data).toEqual(ready));
    directory.mockResolvedValueOnce(grant());
    send.mockImplementation(async (_, options: TransactionSendOptions) => {
      await options.onBeforeBroadcast?.(OPERATION);
      await options.onBroadcastReference?.(OPERATION);
      throw new Error("Receipt still pending");
    });
    await act(async () => {
      await expect(result.current.claim.mutateAsync()).rejects.toThrow("Receipt still pending");
    });
    await waitFor(() => expect(result.current.stillConfirming).toBe(true));
    reconcile.mockResolvedValue({ status: "reverted" });
    await act(async () => {
      await result.current.status.refetch();
    });
    await waitFor(() => expect(result.current.stillConfirming).toBe(false));
    directory.mockResolvedValueOnce({ status: "off" });
    await act(() => result.current.claim.mutateAsync());
    expect(directory).toHaveBeenLastCalledWith({
      account: ACCOUNT,
      userName: "alice",
      requestGrant: true,
    });
  });

  it("unlocks a dropped submission only when the registrar read covers grant expiry", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.status.data).toEqual(ready));
    const issued = grant();
    directory.mockResolvedValueOnce(issued);
    send.mockImplementation(async (_, options: TransactionSendOptions) => {
      await options.onBeforeBroadcast?.(OPERATION);
      throw new Error("No bundler response");
    });
    await act(async () => {
      await expect(result.current.claim.mutateAsync()).rejects.toThrow("No bundler response");
    });
    const beforeExpiry = { ...ready, checkedAt: issued.grant.deadline - 1 };
    directory.mockResolvedValue(beforeExpiry);
    await act(async () => {
      await result.current.status.refetch();
    });
    await waitFor(() => {
      expect(result.current.status.data).toEqual(beforeExpiry);
      expect(result.current.stillConfirming).toBe(true);
    });
    await act(() => result.current.claim.mutateAsync());
    expect(send).toHaveBeenCalledTimes(1);
    directory.mockResolvedValue({ ...ready, checkedAt: issued.grant.deadline });
    await act(async () => {
      await result.current.status.refetch();
    });
    await waitFor(() => expect(result.current.stillConfirming).toBe(false));
  });
});
