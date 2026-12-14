/**
 * The login screen controller decides three things before or after a passkey ceremony: a display
 * name under three characters never starts one, a recovery that signs in to a different account
 * says which account it got, and a finished login goes to the right place.
 */

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toastService } from "../../../components/Toast/toast.service";
import { useLoginScreenController } from "../../../hooks/client-ui/auth/useLoginScreenController";
import enMessages from "../../../i18n/en.json";
import { setStoredUsername } from "../../../modules/auth/session";
import {
  LegacyPasskeyRetryError,
  PasskeyNotFoundError,
} from "../../../workflows/auth-passkey-errors";

const auth = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  serverEnabled: true,
  locale: "en",
}));

vi.mock("../../../hooks/auth/useAuth", () => ({ useAuth: () => auth.current }));
vi.mock("../../../providers/App", () => ({
  useApp: () => ({
    platform: "unknown",
    isMobile: false,
    isInstalling: false,
    wasInstalled: false,
    installedAppEvidence: null,
    deferredPrompt: null,
  }),
}));
vi.mock("../../../config/passkeyServer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../config/passkeyServer")>()),
  classifyPasskeyCeremonyContext: () => ({ supported: true }),
  isPasskeyServerEnabled: () => auth.serverEnabled,
}));

const routes = { login: "/login", home: "/home" };

function renderController(entry: string | { pathname: string; state?: unknown } = "/login") {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[entry]}>
      <IntlProvider locale={auth.locale} messages={enMessages}>
        {children}
      </IntlProvider>
    </MemoryRouter>
  );
  return renderHook(() => useLoginScreenController(routes), { wrapper });
}

beforeEach(() => {
  localStorage.clear();
  auth.locale = "en";
  auth.serverEnabled = true;
  auth.current = {
    isAuthenticated: false,
    isAuthenticating: false,
    userName: undefined,
    error: null,
    hasStoredCredential: false,
    loginWithPasskey: vi.fn(async () => undefined),
    createAccount: vi.fn(async () => undefined),
    loginWithWallet: vi.fn(),
    retry: vi.fn(),
  };
});

it("explains stalled-wallet reload recovery while keeping passkey entry available", async () => {
  auth.current.walletReleaseStalled = true;
  const { result } = renderController();
  expect(result.current.loginError).toContain("Reload to retry, or sign in with a passkey");
  act(() => result.current.walletLogin());
  expect(auth.current.loginWithWallet).toHaveBeenCalledOnce();
  await act(async () => result.current.loginWithPasskey());
  expect(auth.current.loginWithPasskey).toHaveBeenCalledOnce();
});

it.each([
  {
    failure: "timeout",
    message: "Your wallet app didn't open. Try again, or sign in with a passkey.",
  },
  {
    failure: "connect_error",
    message: "We couldn't connect your wallet. Try again, or sign in with a passkey.",
  },
])("offers passkey sign-in when a wallet sign-in ends in $failure", ({ failure, message }) => {
  // The machine can still hold the passkey error from before the wallet attempt.
  auth.current.error = new Error("No passkey found for that username.");
  auth.current.walletConnectFailure = failure;
  const { result } = renderController();
  expect(result.current.loginError).toBe(message);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useLoginScreenController", () => {
  it.each(["kernel-0.3.3", "kernel-0.3.3-pilot"])(
    "keeps %s accounts out of the legacy pilot enrollment flow",
    (profile) => {
      auth.current = {
        ...auth.current,
        isAuthenticated: true,
        authMode: "passkey",
        passkeyAccountProfile: profile,
        preparePilotAccount: vi.fn(),
      };
      const { result } = renderController("/login?pilot=1");
      expect(result.current.showPilotEnrollment).toBe(false);
    }
  );

  it("rejects a two-letter username before sign-in or registration", async () => {
    const { result } = renderController();
    act(() => result.current.setUsername(" ab "));
    await act(async () => result.current.continueWithUsername());
    expect(result.current.loginError).toBe("Display name must be at least 3 characters.");
    expect(auth.current.loginWithPasskey).not.toHaveBeenCalled();
    expect(auth.current.createAccount).not.toHaveBeenCalled();
  });

  it("says no account was created when the prompt closes on a new account, and only then", async () => {
    const closed = Object.assign(new Error("The operation was not allowed."), {
      name: "NotAllowedError",
    });
    auth.serverEnabled = false;
    const { result, rerender } = renderController();

    act(() => result.current.setUsername("ada"));
    await act(async () => result.current.continueWithUsername());
    auth.current = { ...auth.current, error: closed };
    rerender();
    expect(result.current.loginError).toBe("No account was created. Try again.");

    // The next attempt is a sign-in: the same dismissal reads as a cancelled sign-in again.
    await act(async () => result.current.loginWithPasskey());
    auth.current = { ...auth.current, error: Object.assign(new Error(closed.message), closed) };
    rerender();
    expect(result.current.loginError).toBe("Sign in was canceled.");
  });

  it("tells the user when recovery signed in to a different account than the one they named", async () => {
    const show = vi.spyOn(toastService, "show").mockReturnValue("fallback");
    const { result, rerender } = renderController();

    act(() => result.current.setUsername("alice"));
    await act(async () => result.current.continueWithUsername());
    expect(auth.current.loginWithPasskey).toHaveBeenCalledWith("alice");
    auth.current = { ...auth.current, isAuthenticated: true, userName: "bob" };
    rerender();

    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0]).toMatchObject({
      status: "info",
      description: expect.stringMatching(/alice.*bob/),
    });
  });

  it("stays quiet when recovery signs in to the named account, however it was typed", async () => {
    const show = vi.spyOn(toastService, "show").mockReturnValue("fallback");
    const { result, rerender } = renderController();

    act(() => result.current.setUsername("@Alice "));
    await act(async () => result.current.continueWithUsername());
    auth.current = { ...auth.current, isAuthenticated: true, userName: "alice" };
    rerender();

    expect(show).not.toHaveBeenCalled();
  });

  it("waits for the person to try an older passkey and clears that choice when the name changes", async () => {
    const { result, rerender } = renderController();
    act(() => result.current.goTo("username"));
    act(() => result.current.setUsername("older-gardener"));
    await act(async () => result.current.continueWithUsername());
    auth.current = {
      ...auth.current,
      error: new LegacyPasskeyRetryError(
        ["beta.greengoods.app"],
        new DOMException("The operation either timed out or was not allowed.", "NotAllowedError")
      ),
    };
    rerender();

    expect(result.current.olderPasskeyAction?.label).toBe("Try Older Passkey");
    expect(auth.current.retry).not.toHaveBeenCalled();
    act(() => result.current.olderPasskeyAction?.onClick());
    expect(auth.current.retry).toHaveBeenCalledOnce();

    auth.current = {
      ...auth.current,
      error: new LegacyPasskeyRetryError(["www.greengoods.app"], new Error()),
    };
    rerender();
    expect(result.current.olderPasskeyAction).toBeDefined();
    act(() => result.current.setUsername("different-gardener"));
    expect(result.current.olderPasskeyAction).toBeUndefined();
  });

  it("offers creation for an unused name on a fresh device and waits for confirmation", async () => {
    const { result, rerender } = renderController();
    act(() => result.current.goTo("username"));
    act(() => result.current.setUsername("new-gardener"));

    await act(async () => result.current.continueWithUsername());

    expect(auth.current.loginWithPasskey).toHaveBeenCalledExactlyOnceWith("new-gardener");
    expect(result.current.screen).toBe("username");
    auth.current = { ...auth.current, error: new PasskeyNotFoundError("name") };
    rerender();
    expect(result.current.screen).toBe("confirmNewAccount");
    expect(auth.current.createAccount).not.toHaveBeenCalled();
    expect(auth.current.loginWithPasskey).toHaveBeenCalledOnce();

    await act(async () => result.current.createNamedAccount());
    expect(auth.current.loginWithPasskey).toHaveBeenLastCalledWith("new-gardener", {
      createIfMissing: true,
    });
  });

  describe("on a phone that already has an account saved", () => {
    beforeEach(() => {
      setStoredUsername("maria");
      auth.current = { ...auth.current, hasStoredCredential: true };
    });

    /** Types a name the phone does not hold, and the directory answers that nobody holds it. */
    async function askAbout(name: string) {
      const view = renderController();
      act(() => view.result.current.setUsername(name));
      await act(async () => view.result.current.continueWithUsername());
      auth.current = { ...auth.current, error: new PasskeyNotFoundError("name") };
      view.rerender();
      return view;
    }

    it("asks before a name nobody holds becomes a second account, and goes back with the name kept", async () => {
      const { result, rerender } = await askAbout("marja");

      // A sign-in only: nothing is created while the name might be a typo.
      expect(auth.current.loginWithPasskey).toHaveBeenCalledExactlyOnceWith("marja");
      expect(auth.current.createAccount).not.toHaveBeenCalled();
      expect(result.current.screen).toBe("confirmNewAccount");
      expect(result.current.loginError).toBeNull();
      expect(result.current.savedAccountName).toBe("maria");

      // The machine still holds the error; a language change must not turn the question into it.
      auth.locale = "es";
      rerender();
      expect(result.current.screen).toBe("confirmNewAccount");
      expect(result.current.loginError).toBeNull();

      act(() => result.current.goTo("username"));
      expect(result.current.screen).toBe("username");
      expect(result.current.username).toBe("marja");
    });

    it("creates the named account only on a yes, and returns to the form if the prompt closes", async () => {
      const { result, rerender } = await askAbout("marja");

      await act(async () => result.current.createNamedAccount());
      expect(auth.current.loginWithPasskey).toHaveBeenLastCalledWith("marja", {
        createIfMissing: true,
      });
      auth.current = {
        ...auth.current,
        error: Object.assign(new Error("The operation was not allowed."), {
          name: "NotAllowedError",
        }),
      };
      rerender();
      expect(result.current.loginError).toBe("No account was created. Try again.");
      // Back on the form with the name, so trying again asks again.
      expect(result.current.screen).toBe("username");
      expect(result.current.username).toBe("marja");
    });

    it("signs the saved name in without asking, however it was typed", async () => {
      const { result } = renderController();

      act(() => result.current.setUsername("@Maria "));
      await act(async () => result.current.continueWithUsername());

      expect(auth.current.loginWithPasskey).toHaveBeenCalledExactlyOnceWith("@Maria");
      expect(result.current.screen).not.toBe("confirmNewAccount");
    });

    it.each([
      { failure: "the directory not answering", error: new Error("The directory did not answer.") },
      {
        failure: "a closed passkey prompt",
        error: Object.assign(new Error("not allowed"), { name: "NotAllowedError" }),
      },
      { failure: "no passkey on the device", error: new PasskeyNotFoundError("device") },
      { failure: "a passkey the device cannot open", error: new Error("No passkey available") },
    ])("shows $failure as an error instead of offering a new account", async ({ error }) => {
      const { result, rerender } = renderController();

      act(() => result.current.setUsername("marja"));
      await act(async () => result.current.continueWithUsername());
      auth.current = { ...auth.current, error };
      rerender();

      expect(result.current.screen).not.toBe("confirmNewAccount");
      expect(result.current.loginError).toBeTruthy();
    });

    it("asks before the ceremony when there is no directory, never naming a generated account", async () => {
      auth.serverEnabled = false;
      setStoredUsername("user_1712345678");
      const { result } = renderController();

      act(() => result.current.setUsername("marja"));
      await act(async () => result.current.continueWithUsername());
      expect(result.current.screen).toBe("confirmNewAccount");
      expect(result.current.savedAccountName).toBeUndefined();
      expect(auth.current.createAccount).not.toHaveBeenCalled();

      await act(async () => result.current.createNamedAccount());
      expect(auth.current.createAccount).toHaveBeenCalledExactlyOnceWith("marja");
    });
  });

  it.each([
    { entry: "/login?redirectTo=/gardens/7", redirectTo: "/gardens/7" },
    { entry: "/login", redirectTo: "/home" },
    // Coming back from a sign-out never returns to the page the user just left.
    { entry: { pathname: "/login", state: { fromLogout: true } }, redirectTo: "/home" },
  ])("sends a finished login to $redirectTo", ({ entry, redirectTo }) => {
    const { result } = renderController(entry);

    expect(result.current.redirectTo).toBe(redirectTo);
  });
});
