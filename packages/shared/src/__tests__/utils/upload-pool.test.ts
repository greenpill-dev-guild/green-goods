import { afterEach, describe, expect, it, vi } from "vitest";
import type { NetworkInformationLike } from "../../utils/app/network-information";
import { getUploadConcurrency } from "../../utils/eas/upload-pool";

const originalConnection =
  typeof navigator !== "undefined"
    ? Object.getOwnPropertyDescriptor(navigator, "connection")
    : undefined;

function setConnection(connection: Partial<NetworkInformationLike> | undefined) {
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    writable: true,
    value: connection,
  });
}

describe("getUploadConcurrency", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    if (typeof navigator === "undefined") return;
    if (originalConnection) {
      Object.defineProperty(navigator, "connection", originalConnection);
    } else {
      Reflect.deleteProperty(navigator, "connection");
    }
  });

  it("caps parallel uploads at 3 when the connection type is unknown", () => {
    setConnection(undefined);
    expect(getUploadConcurrency(8)).toBe(3);

    setConnection({});
    expect(getUploadConcurrency(8)).toBe(3);

    setConnection({ effectiveType: "unknown" });
    expect(getUploadConcurrency(8)).toBe(3);

    vi.stubGlobal("navigator", undefined);
    expect(getUploadConcurrency(8)).toBe(3);
  });

  it("caps parallel uploads at 1 under Data Saver, even on a fast connection", () => {
    setConnection({ saveData: true });
    expect(getUploadConcurrency(8)).toBe(1);

    setConnection({ saveData: true, effectiveType: "4g" });
    expect(getUploadConcurrency(8)).toBe(1);
  });

  it("returns the file count when fewer files than the limit are queued", () => {
    setConnection(undefined);
    expect(getUploadConcurrency(2)).toBe(2);
    expect(getUploadConcurrency(0)).toBe(0);

    setConnection({ effectiveType: "3g" });
    expect(getUploadConcurrency(1)).toBe(1);

    setConnection({ saveData: true });
    expect(getUploadConcurrency(0)).toBe(0);
  });

  it("keeps full concurrency on a known fast connection", () => {
    setConnection({ effectiveType: "4g" });
    expect(getUploadConcurrency(8)).toBe(8);

    setConnection({ effectiveType: "4g", saveData: false });
    expect(getUploadConcurrency(10)).toBe(10);
  });

  it("keeps existing caps for slow-2g, 2g, and 3g connections", () => {
    setConnection({ effectiveType: "slow-2g" });
    expect(getUploadConcurrency(5)).toBe(1);

    setConnection({ effectiveType: "2g" });
    expect(getUploadConcurrency(5)).toBe(1);

    setConnection({ effectiveType: "3g" });
    expect(getUploadConcurrency(5)).toBe(2);
  });
});
