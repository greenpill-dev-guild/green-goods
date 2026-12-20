/** @vitest-environment happy-dom */

import { waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BarcodeScannerPort } from "@green-goods/shared/modules/wallet/barcode-scanner";
import { renderWithProviders as render, screen } from "../test-utils";
import { QRScanner } from "../../views/Home/WalletSheet/Send/QRScanner";

describe("QRScanner", () => {
  it("reads a wallet address through an injected scanner port", async () => {
    const onResult = vi.fn();
    const scannerPort: BarcodeScannerPort = {
      isSupported: () => true,
      scan: vi.fn().mockResolvedValue("ethereum:0x1111111111111111111111111111111111111111@42161"),
    };

    render(<QRScanner scannerPort={scannerPort} onResult={onResult} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(onResult).toHaveBeenCalledWith("0x1111111111111111111111111111111111111111")
    );
    expect(scannerPort.scan).toHaveBeenCalledWith(
      expect.any(HTMLVideoElement),
      expect.any(AbortSignal)
    );
  });

  it("refuses a deposit QR that names a different network", async () => {
    const onResult = vi.fn();
    const scannerPort: BarcodeScannerPort = {
      isSupported: () => true,
      scan: vi.fn().mockResolvedValue("ethereum:0x1111111111111111111111111111111111111111@1"),
    };

    render(
      <QRScanner
        deposit={{ chainId: 42161, invalidMessage: "Use a deposit address on Arbitrum." }}
        scannerPort={scannerPort}
        onResult={onResult}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Use a deposit address on Arbitrum."
    );
    expect(onResult).not.toHaveBeenCalled();
  });
});
