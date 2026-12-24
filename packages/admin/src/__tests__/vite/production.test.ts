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
import adminConfig from "../../../vite.config";

beforeEach(() => vi.spyOn(process, "chdir").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("admin build runtime", () => {
  it.each([
    ["build", "production", true],
    ["build", "staging", true],
    ["serve", "development", false],
    ["serve", "production", false],
  ] as const)("%s in %s mode enforces production runtime only for builds", async (command, mode, building) => {
    vi.stubEnv("NODE_ENV", "development");
    expect(typeof adminConfig).toBe("function");
    const config = await (adminConfig as (env: ConfigEnv) => Promise<UserConfig>)({
      command,
      mode,
    });
    expect(process.env.NODE_ENV).toBe(building ? "production" : "development");
    expect(config.oxc).toMatchObject({ jsx: { development: !building } });
    if (building) {
      expect(config.define).toMatchObject({
        "process.env.NODE_ENV": '"production"',
        "import.meta.env.DEV": "false",
        "import.meta.env.PROD": "true",
      });
    } else {
      expect(config.define).not.toHaveProperty("process.env.NODE_ENV");
    }
  });
});

describe("admin dev server address", () => {
  it.each([
    [undefined, "127.0.0.1"],
    ["false", "127.0.0.1"],
    ["1", "127.0.0.1"],
    ["true", true],
  ] as const)("listens beyond loopback only on request (GREEN_GOODS_DEV_LAN=%s)", async (requested, host) => {
    vi.stubEnv("GREEN_GOODS_DEV_LAN", requested);
    const config = await (adminConfig as (env: ConfigEnv) => Promise<UserConfig>)({
      command: "serve",
      mode: "development",
    });
    expect(config.server?.host).toBe(host);
  });
});

describe("admin telemetry segmentation", () => {
  it.each([
    ["", false],
    ["true", "hidden"],
  ] as const)("emits source maps only on request (GG_ENABLE_SOURCEMAPS=%s)", async (requested, expected) => {
    vi.stubEnv("SENTRY_AUTH_TOKEN", "unused-token-from-previous-builds");
    vi.stubEnv("GG_ENABLE_SOURCEMAPS", requested);
    vi.stubEnv("VERCEL_ENV", "production");

    const config = await (adminConfig as (env: ConfigEnv) => Promise<UserConfig>)({
      command: "build",
      mode: "production",
    });
    expect(config.build?.sourcemap).toBe(expected);
  });

  it("hands the bundle its surface and release, and no test-traffic lists", async () => {
    vi.stubEnv("VITE_APP_VERSION", "3ee6594ef3e5");

    const config = await (adminConfig as (env: ConfigEnv) => Promise<UserConfig>)({
      command: "serve",
      mode: "development",
    });

    expect(config.define).toMatchObject({
      "import.meta.env.VITE_APP_SURFACE": '"admin"',
      "import.meta.env.VITE_TELEMETRY_RELEASE": '"green-goods-admin@3ee6594ef3e5"',
    });
    expect(Object.keys(config.define ?? {}).some((key) => key.includes("TELEMETRY_TEST"))).toBe(
      false
    );
  });
});
