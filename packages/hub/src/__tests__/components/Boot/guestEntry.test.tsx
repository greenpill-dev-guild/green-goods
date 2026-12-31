/** @vitest-environment happy-dom */
import { act, fireEvent, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bootAdmin, type BootOutcome } from "@/components/Boot/bootAdmin";
import { BootConnect, BootShell } from "@/components/Boot/BootSurface";
import {
  clearPasskeyRequestAtBoot,
  isOtherWaysRequestedAtBoot,
  isPasskeyRequestedAtBoot,
} from "@/components/Boot/bootPasskeyRequest";

const noop = () => {};
let boot: BootOutcome | undefined;
afterEach(() => {
  act(() => boot?.unmount());
  boot = undefined;
  clearPasskeyRequestAtBoot();
  document.body.replaceChildren();
  localStorage.removeItem("greengoods_auth_mode");
  localStorage.removeItem("gg-language");
  vi.unstubAllEnvs();
});

async function open(email = false) {
  vi.stubEnv("VITE_OPENFORT_SIGN_IN_ENABLED", String(email));
  vi.stubEnv("VITE_OPENFORT_PUBLISHABLE_KEY", "test");
  vi.stubEnv("VITE_OPENFORT_SHIELD_PUBLISHABLE_KEY", "test");
  localStorage.setItem("gg-language", "es");
  const container = document.createElement("div");
  document.body.append(container);
  for (const [id, node] of [
    ["opening-es", <BootShell key="shell" locale="es" />],
    ["guest-es-wallet", <BootConnect key="guest" locale="es" onPasskey={noop} onConnect={noop} />],
    [
      "guest-es-otherWays",
      <BootConnect key="email" locale="es" onPasskey={noop} onConnect={noop} onOtherWays={noop} />,
    ],
  ] as const) {
    const template = document.createElement("template");
    template.id = id;
    template.innerHTML = renderToStaticMarkup(node);
    document.body.append(template);
  }
  const loadRoot = vi.fn(async () => ({ default: () => <div>Workspace</div> }));
  await act(async () => {
    boot = await bootAdmin({
      container,
      services: {
        loadRoot,
        initTheme: () => undefined,
        initErrorHandlers: noop,
        initIpfs: async () => undefined,
      },
    });
  });
  return { container, loadRoot };
}

describe("build-rendered Hub entry", () => {
  it.each([
    "wallet",
    "passkey",
    "otherWays",
  ] as const)("hands off %s exactly once", async (choice) => {
    const { container, loadRoot } = await open(choice === "otherWays");
    expect(container.querySelector('[lang="es"] h1')?.textContent).toBe("Conectar para continuar");
    expect(container.querySelectorAll("button")).toHaveLength(2);
    expect(loadRoot).not.toHaveBeenCalled();
    const button = container.querySelector(`[data-hub-entry="${choice}"]`)!;
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await waitFor(() => expect(container.textContent).toBe("Workspace"));
    expect(loadRoot).toHaveBeenCalledExactlyOnceWith(choice === "wallet");
    expect(isPasskeyRequestedAtBoot()).toBe(choice === "passkey");
    expect(isOtherWaysRequestedAtBoot()).toBe(choice === "otherWays");
  });

  it("restores a saved session without offering sign-in", async () => {
    localStorage.setItem("greengoods_auth_mode", "wallet");
    const { container, loadRoot } = await open();
    expect(container.textContent).toBe("Workspace");
    expect(loadRoot).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("restores a session arriving after an unrelated storage event", async () => {
    const { container, loadRoot } = await open();
    window.dispatchEvent(new Event("storage"));
    expect(loadRoot).not.toHaveBeenCalled();
    localStorage.setItem("greengoods_auth_mode", "wallet");
    await act(async () => {
      window.dispatchEvent(new Event("storage"));
    });
    await waitFor(() => expect(container.textContent).toBe("Workspace"));
    expect(loadRoot).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("lets a session that arrives during a click win over a wallet request", async () => {
    const { container, loadRoot } = await open();
    await act(async () => {
      fireEvent.click(container.querySelector('[data-hub-entry="wallet"]')!);
      localStorage.setItem("greengoods_auth_mode", "wallet");
    });
    await waitFor(() => expect(container.textContent).toBe("Workspace"));
    expect(loadRoot).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("cancels a click handoff if unmounted before the runtime is ready", async () => {
    const { container, loadRoot } = await open();
    await act(async () => {
      fireEvent.click(container.querySelector('[data-hub-entry="passkey"]')!);
      boot?.unmount();
      boot = undefined;
    });
    expect(container.childElementCount).toBe(0);
    expect(loadRoot).not.toHaveBeenCalled();
    expect(isPasskeyRequestedAtBoot()).toBe(false);
  });
});
