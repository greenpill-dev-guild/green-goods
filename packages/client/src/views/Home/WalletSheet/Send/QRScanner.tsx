import { IconButton } from "@green-goods/shared/components/IconButton";
import type { Address } from "@green-goods/shared/types/domain";
import {
  type BarcodeScannerPort,
  browserBarcodeScanner,
} from "@green-goods/shared/modules/wallet/barcode-scanner";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { RiCloseLine } from "@remixicon/react";
import { useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { isAddress } from "viem";

/**
 * Whether in-browser QR scanning is available. Native `BarcodeDetector` + camera
 * access — absent on iOS Safari, where manual/paste entry remains the path.
 */
export function isQrScanSupported(
  scannerPort: BarcodeScannerPort = browserBarcodeScanner
): boolean {
  return scannerPort.isSupported();
}

interface QRScannerProps {
  onResult: (address: Address) => void;
  onClose: () => void;
  scannerPort?: BarcodeScannerPort;
  /** Reads a deposit address on one network, and says so when the code is anything else. */
  deposit?: { chainId: number; invalidMessage: string };
}

/** Reads `0x…` or `ethereum:0x…` QR payloads and resolves them to an address. */
function extractAddress(raw: string, depositChainId?: number): Address | null {
  const target = raw.trim().replace(/^ethereum:/i, "");
  // A deposit QR may name its network. Payment requests and other networks are not deposits.
  if (depositChainId !== undefined) {
    const match = /^(0x[\da-f]{40})(?:@(\d+))?$/i.exec(target);
    if (!match || (match[2] && match[2] !== String(depositChainId))) return null;
    return isAddress(match[1]) ? match[1] : null;
  }
  const address = target.split(/[?@]/)[0];
  return isAddress(address) ? address : null;
}

export function QRScanner({
  onResult,
  onClose,
  scannerPort = browserBarcodeScanner,
  deposit,
}: QRScannerProps) {
  const depositChainId = deposit?.chainId;
  const invalidMessage = deposit?.invalidMessage;
  const { formatMessage } = useIntl();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!scannerPort.isSupported()) {
      setError(formatMessage({ id: "app.send.qr.unsupported" }));
      return;
    }

    const controller = new AbortController();

    (async () => {
      try {
        if (!videoRef.current) return;
        const rawValue = await scannerPort.scan(videoRef.current, controller.signal);
        if (controller.signal.aborted) return;
        const address = extractAddress(rawValue, depositChainId);
        if (address) onResult(address);
        else if (invalidMessage) setError(invalidMessage);
      } catch {
        if (controller.signal.aborted) return;
        setError(formatMessage({ id: "app.send.qr.permissionDenied" }));
      }
    })();

    return () => controller.abort();
  }, [depositChainId, formatMessage, invalidMessage, onResult, scannerPort]);

  return (
    <div className="space-y-3 rounded-lg border border-stroke-soft-200 bg-bg-white-0 p-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-text-strong-950">
          {formatMessage({ id: "app.send.qr.title" })}
        </p>
        <IconButton
          onClick={onClose}
          aria-label={formatMessage({ id: "app.common.close" })}
          icon={<RiCloseLine aria-hidden="true" />}
        />
      </div>
      {error ? (
        <p className="text-sm text-warning-dark" role="alert">
          {error}
        </p>
      ) : (
        // biome-ignore lint/a11y/useMediaCaption: live camera preview has no caption track
        <video
          ref={videoRef}
          aria-label={formatMessage({
            id: "app.send.qr.videoLabel",
            defaultMessage: "Live camera preview for scanning a wallet QR code",
          })}
          className={cn("aspect-square w-full rounded-md bg-bg-weak-50 object-cover")}
          muted
          playsInline
        />
      )}
    </div>
  );
}
