import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { HypercertRecord } from "@green-goods/shared/types/hypercerts";
import { fireEvent, render, screen } from "../test-utils";
import HypercertDetail from "@/views/Garden/HypercertDetail";

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@green-goods/shared/hooks/hypercerts/useHypercerts", () => ({ useHypercerts: read }));
vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useGardens: () => ({ data: [{ id: "fixture-garden", chainId: 11155111 }] }),
}));
vi.mock("@green-goods/shared/hooks/garden/useAdminGardenWorkspaceSelection", () => ({
  useAdminGardenWorkspaceSelection: () => ({ selectedGarden: { id: "fixture-garden" } }),
}));
vi.mock("@green-goods/shared/hooks/garden/useGardenPermissions", () => ({
  useGardenPermissions: () => ({ canManageGarden: () => false }),
}));
vi.mock("@/components/EnsAddressText", () => ({ EnsAddressText: () => "Certificate issuer" }));

const certificate: HypercertRecord = {
  id: "fixture-certificate",
  tokenId: 1n,
  gardenId: "fixture-garden",
  metadataUri: "",
  mintedAt: 1,
  mintedBy: "0x",
  txHash: "0x",
  totalUnits: 100n,
  claimedUnits: 0n,
  title: "Recorded planting",
  attestationCount: 2,
  attestations: [],
  allowlistEntries: [],
};

/** What the hook answers for a certificate read in full, until a test changes part of it. */
const settled = {
  hypercert: certificate,
  hypercertUnread: false,
  isLoading: false,
  isFetching: false,
  evidenceLoading: false,
  evidenceUnread: false,
  syncStatus: "synced",
  refetch: vi.fn(),
};

function open() {
  render(
    <MemoryRouter>
      <HypercertDetail layout="sheet" hypercertId="fixture-certificate" />
    </MemoryRouter>
  );
}

describe("certificate evidence visibility", () => {
  beforeEach(() => {
    settled.refetch.mockReset().mockResolvedValue(null);
    read.mockReturnValue(settled);
  });

  it("keeps issued facts visible and reports unavailable evidence", () => {
    read.mockReturnValue({ ...settled, evidenceUnread: true });
    open();
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to load attestations.");
    expect(screen.getByText("Recorded planting")).toBeInTheDocument();
    expect(screen.getByText("2", { exact: true })).toBeInTheDocument();
  });

  it("shows a settled visible certificate without an unavailable notice", () => {
    open();
    expect(screen.getByText("Recorded planting")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps issued facts visible while linked evidence is loading", () => {
    read.mockReturnValue({ ...settled, evidenceLoading: true });
    open();
    expect(screen.getByText("Recorded planting")).toBeInTheDocument();
    expect(screen.getByText("2", { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading attestations...");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a missing certificate distinct from unavailable evidence", () => {
    read.mockReturnValue({ ...settled, hypercert: null });
    open();
    expect(screen.getByRole("alert")).toHaveTextContent("Hypercert not found.");
    expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
  });

  it("says a certificate that could not be read was not loaded, and reads it again", () => {
    read.mockReturnValue({ ...settled, hypercert: null, hypercertUnread: true });
    open();
    expect(screen.getByRole("alert")).toHaveTextContent("This hypercert could not be loaded.");
    expect(screen.queryByText("Hypercert not found.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(settled.refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the certificate under a notice when a refresh fails, blaming nothing on its evidence", () => {
    read.mockReturnValue({ ...settled, hypercertUnread: true });
    open();
    expect(screen.getByText("Recorded planting")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("This hypercert could not be refreshed");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(settled.refetch).toHaveBeenCalledTimes(1);
  });

  it("takes no second retry while one is running", () => {
    read.mockReturnValue({ ...settled, hypercertUnread: true, isFetching: true });
    open();
    fireEvent.click(screen.getByRole("button", { name: /Try Again/ }));
    expect(settled.refetch).not.toHaveBeenCalled();
  });

  it("gives no count and no empty claims list for what could not be read", () => {
    read.mockReturnValue({
      ...settled,
      hypercert: { ...certificate, attestationCount: undefined, allowlistEntries: undefined },
    });
    open();
    expect(screen.getByRole("alert")).toHaveTextContent("Claims could not be loaded.");
    expect(screen.queryByText("No claims yet.")).not.toBeInTheDocument();
    expect(screen.getByText("—", { exact: true })).toBeInTheDocument();
  });
});
