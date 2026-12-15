/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { describe, expect, it, vi, afterEach } from "vitest";
import type { WalletRuntime } from "../../config/reown";
import messages from "../../i18n/en.json";
import { WalletChooser } from "../../providers/WalletChooser";

const mocks = vi.hoisted(() => ({
  login: vi.fn(() => true),
  connectors: [] as { id: string; type: string; name: string }[],
}));
vi.mock("../../providers/Auth", () => ({
  useAuthActions: () => ({ loginWithConnectedWallet: mocks.login }),
}));
vi.mock("wagmi", () => ({ useConnectors: () => mocks.connectors }));
vi.mock("@reown/appkit/core", () => ({ createAppKit: vi.fn() }));
vi.mock("@reown/appkit-adapter-wagmi", () => ({ WagmiAdapter: vi.fn() }));
vi.mock("../../config/wallet-config", () => ({}));
const address = "0x0000000000000000000000000000000000000042";
function picker() {
  vi.stubGlobal("navigator", { userAgent: "Android" });
  const approval = Promise.withResolvers<void>();
  let notify = () => {};
  const kit = {
    subscribeWalletConnectUri: vi.fn((fn: () => void) => {
      notify = fn;
      return vi.fn();
    }),
    getWalletConnectUri: () => ({ wcUri: "wc:fixture" }),
    prefetchWalletConnectUri: vi.fn(() => approval.promise),
    resetWalletConnectUri: vi.fn(),
    resetConnectingWallet: vi.fn(),
    connectWallet: vi.fn(async () => {}),
  };
  const runtime = {
    kit,
    ready: vi.fn(async () => {}),
    connectedWallet: () => address,
    connectBrowser: vi.fn(async () => address),
  };
  const close = vi.fn();
  const view = render(
    <IntlProvider locale="en" messages={messages}>
      <WalletChooser
        runtime={runtime as unknown as WalletRuntime}
        current={() => !close.mock.calls.length}
        close={close}
        report={vi.fn()}
        profile={false}
      />
    </IntlProvider>
  );
  return { kit, runtime, close, view, approval, notify: () => act(() => notify()) };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mocks.connectors.length = 0;
});
describe("Green Goods wallet selection", () => {
  it.each(["Rabby", "Rainbow"])("opens %s once and enters only after approval", async (name) => {
    const { kit, approval, close, notify } = picker();
    await waitFor(() => expect(kit.prefetchWalletConnectUri).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name }));
    notify();
    notify();
    expect(kit.connectWallet).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name, walletInfo: { deepLink: name.toLowerCase() + "://" } }),
      "eip155"
    );
    expect(mocks.login).not.toHaveBeenCalled();
    await act(async () => approval.resolve());
    expect(mocks.login).toHaveBeenCalledExactlyOnceWith(address);
    expect(close).toHaveBeenCalledOnce();
  });
  it("ignores approvals after a cancelled pairing", async () => {
    const { kit, approval, notify } = picker();
    await waitFor(() => expect(kit.prefetchWalletConnectUri).toHaveBeenCalledOnce());
    notify();
    fireEvent.click(screen.getByRole("button", { name: "Rainbow" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => approval.resolve());
    expect(mocks.login).not.toHaveBeenCalled();
  });
  it("uses an installed browser wallet without opening a mobile link", async () => {
    mocks.connectors.push({ id: "io.rabby", type: "injected", name: "Rabby" });
    const { kit, runtime } = picker();
    fireEvent.click(screen.getByRole("button", { name: "Rabby" }));
    await waitFor(() => expect(mocks.login).toHaveBeenCalledWith(address));
    expect(runtime.connectBrowser).toHaveBeenCalledOnce();
    expect(kit.connectWallet).not.toHaveBeenCalled();
  });
});
