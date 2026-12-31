import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigEnv, Plugin, UserConfig } from "vite";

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

it("embeds only self-contained Hub boot styles and preserves the lazy workspace", async () => {
  const config = await (adminConfig as (env: ConfigEnv) => Promise<UserConfig>)({
    command: "build",
    mode: "production",
  });
  const plugin = (config.plugins as Plugin[]).find((item) => item?.name === "hub-boot-styles");
  const entry = '<link rel="stylesheet" crossorigin href="/assets/hub-xyz.css">';
  const lazy = '<link rel="stylesheet" crossorigin href="/assets/workspace-xyz.css">';
  const transform = plugin?.transformIndexHtml;
  if (!transform || typeof transform !== "object" || !("handler" in transform))
    throw new Error("missing boot styles");
  const render = (source: string) =>
    Reflect.apply(transform.handler, {}, [
      entry + lazy,
      { bundle: { "assets/hub-xyz.css": { type: "asset", source } } },
    ]);
  expect(render("body{color:green}")).toBe("<style data-hub-boot>body{color:green}</style>" + lazy);
  expect(render("a{background:url(../image.png)}")).toBe(entry + lazy);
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

describe("Grove C0b storage fixture (PRD-1657)", () => {
  it.each([
    ["alpha", { VERCEL_GIT_COMMIT_REF: "alpha" }, true],
    ["beta", { VERCEL_GIT_COMMIT_REF: "develop", VERCEL_TARGET_ENV: "staging" }, false],
    ["production", { VERCEL_GIT_COMMIT_REF: "main", VERCEL_TARGET_ENV: "production" }, false],
    ["a local build", {}, false],
  ] as const)("%s Hub build", async (_name, env, ships) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    const config = await (adminConfig as (env: ConfigEnv) => Promise<UserConfig>)({
      command: "build",
      mode: "production",
    });
    const plugin = (config.plugins as Plugin[]).find(
      (candidate) => candidate?.name === "green-goods-grove-c0b-fixture"
    );
    const emitFile = vi.fn();
    (plugin?.generateBundle as (() => void) | undefined)?.call({ emitFile } as never);
    // The client's grove-c0b-fixture.test.ts pins these files' digests.
    const files = ships ? ["index.html", "fixture.js", "offline.js"] : [];
    expect(emitFile.mock.calls.map(([asset]) => [asset.fileName, asset.source])).toEqual(
      files.map((name) => [
        `grove-c0b-v1/${name}`,
        readFileSync(resolve(__dirname, "../../../../shared/fixtures/grove-c0b", name)),
      ])
    );
  });
});
