/**
 * AddressDisplay Tests
 *
 * @vitest-environment happy-dom
 */

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "../../types";
import { createTestWrapper } from "../test-utils/render-helpers";

const mockUseEnsName = vi.fn();

vi.mock("../../hooks/blockchain/useEnsName", () => ({
  useEnsName: (...args: unknown[]) => mockUseEnsName(...args),
}));

import { AddressDisplay } from "../../components/AddressDisplay";

const TEST_ADDRESS = "0x1234567890abcdef1234567890abcdef12345678" as Address;
const SHORT_TEST_ADDRESS = "0x12...678";

function renderAddressDisplay(ui: React.ReactElement) {
  return render(ui, { wrapper: createTestWrapper() });
}

describe("AddressDisplay", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseEnsName.mockReturnValue({ data: null });
  });

  it("renders a resolved Green Goods ENS name as the display label", () => {
    mockUseEnsName.mockReturnValue({ data: "river.greengoods.eth" });

    renderAddressDisplay(<AddressDisplay address={TEST_ADDRESS} showCopyButton={false} />);

    expect(screen.getByRole("button", { name: "river" })).toBeInTheDocument();
    expect(mockUseEnsName).toHaveBeenCalledWith(TEST_ADDRESS);
    expect(screen.queryByRole("button", { name: SHORT_TEST_ADDRESS })).not.toBeInTheDocument();
  });

  it("keeps the shortened raw address fallback when no ENS name resolves", () => {
    renderAddressDisplay(<AddressDisplay address={TEST_ADDRESS} showCopyButton={false} />);

    expect(screen.getByRole("button", { name: SHORT_TEST_ADDRESS })).toBeInTheDocument();
    expect(mockUseEnsName).toHaveBeenCalledWith(TEST_ADDRESS);
  });

  it("keeps the shortened raw address fallback when ENS lookup errors", () => {
    mockUseEnsName.mockReturnValue({ data: null, error: new Error("RPC timeout"), isError: true });

    renderAddressDisplay(<AddressDisplay address={TEST_ADDRESS} showCopyButton={false} />);

    expect(screen.getByRole("button", { name: SHORT_TEST_ADDRESS })).toBeInTheDocument();
    expect(mockUseEnsName).toHaveBeenCalledWith(TEST_ADDRESS);
  });

  it("gives the full address as the name's title where the browser has no Popover API", () => {
    // happy-dom has the API; removing it stands in for Chrome before 114 and Safari before 17.
    const popover = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "popover");
    expect(popover).toBeDefined();
    delete (HTMLElement.prototype as { popover?: unknown }).popover;
    try {
      const { container } = renderAddressDisplay(<AddressDisplay address={TEST_ADDRESS} />);

      expect(screen.queryByRole("button", { name: SHORT_TEST_ADDRESS })).not.toBeInTheDocument();
      expect(screen.getByText(SHORT_TEST_ADDRESS)).toHaveAttribute("title", TEST_ADDRESS);
      expect(container.querySelector("[popover]")).toBeNull();
      expect(screen.getByTitle("Copy Address")).toBeInTheDocument();
    } finally {
      if (popover) Object.defineProperty(HTMLElement.prototype, "popover", popover);
    }
  });

  it("keeps the copy button usable", async () => {
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execCommand,
    });

    const user = userEvent.setup();
    const { container } = renderAddressDisplay(<AddressDisplay address={TEST_ADDRESS} />);

    await user.click(screen.getByTitle("Copy Address"));

    await waitFor(() => {
      expect(execCommand).toHaveBeenCalledWith("copy");
    });
    expect(container.querySelector(".text-success-dark")).toBeTruthy();
  });

  it("does not claim a copy that failed", async () => {
    const execCommand = vi.fn(() => false);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execCommand,
    });

    const user = userEvent.setup();
    const { container } = renderAddressDisplay(<AddressDisplay address={TEST_ADDRESS} />);

    await user.click(screen.getByTitle("Copy Address"));

    await waitFor(() => {
      expect(execCommand).toHaveBeenCalledWith("copy");
    });
    expect(container.querySelector(".text-success-dark")).toBeNull();
  });
});
