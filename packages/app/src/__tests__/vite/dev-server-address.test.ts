import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigEnv, UserConfig } from "vite";

vi.mock("vite", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vite")>()),
  loadEnv: () => ({ NODE_ENV: "development", SKIP_MKCERT: "true" }),
}));
vi.mock("../../../../../scripts/lib/env-parity.mjs", () => ({
  assertEnvParity: vi.fn(),
  clearAlphaAnalyticsKeys: vi.fn(),
  dropVercelFrameworkVariables: vi.fn(),
}));
import clientConfig from "../../../vite.config";

beforeEach(() => {
  vi.spyOn(process, "chdir").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("client dev server address", () => {
  it.each([
    [undefined, "127.0.0.1"],
    ["false", "127.0.0.1"],
    ["1", "127.0.0.1"],
    ["true", true],
  ] as const)("listens beyond loopback only on request (GREEN_GOODS_DEV_LAN=%s)", async (requested, host) => {
    vi.stubEnv("GREEN_GOODS_DEV_LAN", requested);
    const config = await (clientConfig as (env: ConfigEnv) => Promise<UserConfig>)({
      command: "serve",
      mode: "development",
    });
    expect(config.server?.host).toBe(host);
  });
});
