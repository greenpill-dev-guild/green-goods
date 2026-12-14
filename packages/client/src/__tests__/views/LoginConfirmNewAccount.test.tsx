// TEST-QUALITY: allow-small-test-file - Login.test.tsx mocks Splash and runs the real controller; this screen needs the real Splash for focus and a stubbed controller, and Vitest module mocks are per file.
/**
 * The account creation confirmation as the Login view draws it after a username lookup. The controller that decides to ask is tested in
 * Shared; this stubs it and checks the screen itself: the words, where focus lands, and the two
 * ways on.
 */

import en from "@green-goods/shared/i18n/en.json";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HelmetProvider } from "react-helmet-async";
import { createIntl, IntlProvider } from "react-intl";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const controller = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("@green-goods/shared/hooks/client-ui/auth/useLoginScreenController", () => ({
  useLoginScreenController: () => controller.current,
}));

import { Login } from "../../views/Login";

const intl = createIntl({ locale: "en", messages: en });

function renderQuestion(savedAccountName: string | undefined, hasStoredCredential: boolean) {
  const createNamedAccount = vi.fn();
  const goTo = vi.fn();
  controller.current = {
    auth: {
      hasStoredCredential,
      isAuthenticated: false,
      isAuthenticating: false,
      isReady: true,
    },
    showPilotEnrollment: false,
    isNestedRoute: false,
    screen: "confirmNewAccount",
    username: "marja ",
    savedAccountName,
    loadingState: null,
    loadingMessage: undefined,
    loginError: null,
    intl,
    createNamedAccount,
    goTo,
  };
  render(
    <IntlProvider locale="en" messages={en}>
      <HelmetProvider>
        <MemoryRouter initialEntries={["/home/login"]}>
          <Login />
        </MemoryRouter>
      </HelmetProvider>
    </IntlProvider>
  );
  return { createNamedAccount, goTo };
}

afterEach(cleanup);

describe("Login: confirm the username before creating an account", () => {
  it.each([
    {
      saved: "maria",
      hasStoredCredential: true,
      line: "No account is named marja. This phone has the account maria. Create a new account?",
    },
    {
      saved: undefined,
      hasStoredCredential: true,
      line: "No account is named marja. Another account is saved on this phone. Create a new account?",
    },
    {
      saved: undefined,
      hasStoredCredential: false,
      line: "No passkey is registered for marja. Create an account with this name?",
    },
  ])(
    "focuses the account confirmation and offers both actions for $line",
    async ({ saved, hasStoredCredential, line }) => {
      const user = userEvent.setup();
      const { createNamedAccount, goTo } = renderQuestion(saved, hasStoredCredential);

      const question = screen.getByText(line);
      // The pressed Continue is gone; a screen reader reads the question instead of losing focus.
      expect(question).toHaveFocus();

      await user.click(screen.getByRole("button", { name: "Create New Account" }));
      expect(createNamedAccount).toHaveBeenCalledOnce();

      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(goTo).toHaveBeenCalledWith("username");
    }
  );
});

describe("Login: older passkey retry keeps current-domain sign-in available", () => {
  it("keeps Continue primary on the username form while offering Try Older Passkey and Back", async () => {
    const user = userEvent.setup();
    const continueWithUsername = vi.fn();
    const retryOlderPasskey = vi.fn();
    const goTo = vi.fn();
    controller.current = {
      auth: {
        hasStoredCredential: false,
        isAuthenticated: false,
        isAuthenticating: false,
        isReady: true,
        walletReleaseStalled: false,
      },
      codeSignIn: { enabled: false },
      showPilotEnrollment: false,
      isNestedRoute: false,
      screen: "username",
      username: "alice",
      isUsernameValid: true,
      passkeyServerEnabled: true,
      loadingState: null,
      loadingMessage: undefined,
      loginError: "If you signed up on an older Green Goods site, try that passkey.",
      olderPasskeyAction: { label: "Try Older Passkey", onClick: retryOlderPasskey },
      intl,
      continueWithUsername,
      setUsername: vi.fn(),
      goTo,
    };

    render(
      <IntlProvider locale="en" messages={en}>
        <HelmetProvider>
          <MemoryRouter initialEntries={["/home/login"]}>
            <Login />
          </MemoryRouter>
        </HelmetProvider>
      </IntlProvider>
    );

    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(continueWithUsername).toHaveBeenCalledOnce();
    expect(retryOlderPasskey).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try Older Passkey" }));
    expect(retryOlderPasskey).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(goTo).toHaveBeenCalledWith("entry");
  });

  it("keeps Continue as <name> primary on entry while offering Try Older Passkey", async () => {
    const user = userEvent.setup();
    const loginWithPasskey = vi.fn();
    const retryOlderPasskey = vi.fn();
    const walletLogin = vi.fn();
    controller.current = {
      auth: {
        hasStoredCredential: true,
        isAuthenticated: false,
        isAuthenticating: false,
        isReady: true,
        walletReleaseStalled: false,
      },
      codeSignIn: { enabled: false },
      showPilotEnrollment: false,
      isNestedRoute: false,
      screen: "entry",
      username: "",
      personalizedLabel: "Continue as maria",
      passkeyServerEnabled: true,
      loadingState: null,
      loadingMessage: undefined,
      loginError: "If you signed up on an older Green Goods site, try that passkey.",
      olderPasskeyAction: { label: "Try Older Passkey", onClick: retryOlderPasskey },
      intl,
      loginWithPasskey,
      walletLogin,
      goTo: vi.fn(),
    };

    render(
      <IntlProvider locale="en" messages={en}>
        <HelmetProvider>
          <MemoryRouter initialEntries={["/home/login"]}>
            <Login />
          </MemoryRouter>
        </HelmetProvider>
      </IntlProvider>
    );

    await user.click(screen.getByRole("button", { name: "Continue as maria" }));
    expect(loginWithPasskey).toHaveBeenCalledOnce();
    expect(retryOlderPasskey).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try Older Passkey" }));
    expect(retryOlderPasskey).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Sign in with a Wallet" })).toBeInTheDocument();
  });
});
