import { afterEach, describe, expect, it, vi } from "vitest";
import type { NetworkInformationLike } from "../../utils/app/network-information";
import { UploadTimeoutError } from "../../modules/data/ipfs/pinata";
import { getUploadConcurrency, settleUploads } from "../../utils/eas/upload-pool";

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

  it("caps parallel uploads at 2 when the connection type is unknown", () => {
    setConnection(undefined);
    expect(getUploadConcurrency(8)).toBe(2);

    setConnection({});
    expect(getUploadConcurrency(8)).toBe(2);

    setConnection({ effectiveType: "unknown" });
    expect(getUploadConcurrency(8)).toBe(2);

    vi.stubGlobal("navigator", undefined);
    expect(getUploadConcurrency(8)).toBe(2);
  });

  it("caps parallel uploads at 1 under Data Saver, even on a fast connection", () => {
    setConnection({ saveData: true });
    expect(getUploadConcurrency(8)).toBe(1);

    setConnection({ saveData: true, effectiveType: "4g" });
    expect(getUploadConcurrency(8)).toBe(1);
  });

  it("returns the file count when fewer files than the limit are queued", () => {
    setConnection(undefined);
    expect(getUploadConcurrency(1)).toBe(1);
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

describe("settleUploads", () => {
  const timeout = new UploadTimeoutError("Media upload timed out.");
  /** An upload that fails with each of `failures` in turn, then succeeds. */
  const upload = (name: string, ...failures: Error[]) =>
    vi.fn(async () => {
      const failure = failures.shift();
      if (failure) throw failure;
      return name;
    });

  it("tries uploads that timed out side by side again, one at a time, and keeps their order", async () => {
    const tasks = [upload("a", timeout), upload("b"), upload("c", timeout)];
    await expect(settleUploads(tasks, 3)).resolves.toEqual(
      ["a", "b", "c"].map((value) => ({ status: "fulfilled", value }))
    );
    expect(tasks.map((task) => task.mock.calls.length)).toEqual([2, 1, 2]);
  });

  it("stops at the first upload that fails alone, so a stalled link is reported", async () => {
    const tasks = [upload("a", timeout, timeout), upload("b", timeout), upload("c", timeout)];
    const results = await settleUploads(tasks, 3);
    expect(results.map(({ status }) => status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(tasks.map((task) => task.mock.calls.length)).toEqual([2, 1, 1]);
  });

  it("leaves other failures, and uploads that already went alone, to the next try", async () => {
    const offline = upload("a", new TypeError("Failed to fetch"));
    await settleUploads([offline, upload("b")], 2);
    expect(offline).toHaveBeenCalledTimes(1);

    const alone = upload("a", timeout);
    await settleUploads([alone, upload("b")], 1);
    expect(alone).toHaveBeenCalledTimes(1);
  });
});
