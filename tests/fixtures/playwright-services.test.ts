import { chromium } from "@playwright/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import globalSetup from "../global-setup";
import {
  REPORTING_DRIVER_PORT,
  REPORTING_DRIVER_URL,
  resolvePlaywrightApps,
  selectedProjectNames,
  selectsProject,
  shouldUsePlaywrightIndexer,
} from "./playwright-services";

describe("Playwright service selection", () => {
  it("parses repeated and inline project flags", () => {
    expect(
      selectedProjectNames([
        "node",
        "playwright",
        "test",
        "--project=app-ci",
        "--project",
        "hub-ci",
      ])
    ).toEqual(["app-ci", "hub-ci"]);
  });

  it.each([
    ["passkey-mock", true],
    ["PASSKEY-MOCK", true],
    ["passkey-*", true],
    ["*mock", true],
    ["pass*key*mock", true],
    ["*", true],
    ["passkey", false],
    ["passkey-mock-2", false],
    ["client-*", false],
    ["*-mock-*", false],
  ])("reads the selection %s as Playwright does for passkey-mock: %s", (selector, selected) => {
    expect(selectsProject([selector], "passkey-mock")).toBe(selected);
    expect(selectsProject([], "passkey-mock")).toBe(false);
  });

  it("starts only the app required by an exact project selection", () => {
    expect(resolvePlaywrightApps({ argv: ["--project=app-ci"] })).toEqual({
      hub: false,
      app: true,
    });
    expect(resolvePlaywrightApps({ argv: ["--project", "hub-ci"] })).toEqual({
      hub: true,
      app: false,
    });
  });

  it("unions multi-project app requirements", () => {
    expect(resolvePlaywrightApps({ argv: ["--project=app-ci", "--project=hub-ci"] })).toEqual({
      hub: true,
      app: true,
    });
  });

  it("uses PLAYWRIGHT_APP only without CLI projects and keeps unknown selectors safe", () => {
    expect(resolvePlaywrightApps({ argv: [], playwrightApp: "app" })).toEqual({
      hub: false,
      app: true,
    });
    expect(
      resolvePlaywrightApps({
        argv: ["--project=client-*"],
        playwrightApp: "app",
      })
    ).toEqual({ hub: true, app: true });
  });

  it("keeps the indexer explicit in CI and honors skip overrides", () => {
    expect(shouldUsePlaywrightIndexer({ CI: "true" })).toBe(false);
    expect(shouldUsePlaywrightIndexer({ CI: "true", REQUIRE_INDEXER: "true" })).toBe(true);
    expect(
      shouldUsePlaywrightIndexer({
        CI: "true",
        REQUIRE_INDEXER: "true",
        SKIP_INDEXER: "true",
      })
    ).toBe(false);
    expect(shouldUsePlaywrightIndexer({})).toBe(true);
  });
});

// Global setup compiles each selected app before a spec's 30 seconds start. It reads the selection
// by key, and nothing typechecks tests/, so a renamed key once skipped every warm-up in silence.
describe("global setup warm-up", () => {
  const originalArgv = process.argv;
  afterEach(() => {
    process.argv = originalArgv;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    { project: "mobile-safari", preview: "false", paths: [":3001/home/login", ":3001/home"] },
    { project: "pwa-preview", preview: "true", paths: [":3001/home/login"] },
    { project: "hub-ci", preview: "false", paths: [":3002/", ":3002/review"] },
  ])("boots what $project opens", async ({ project, preview, paths }) => {
    process.argv = ["node", "playwright", "test", `--project=${project}`];
    vi.stubEnv("CI", "true");
    vi.stubEnv("SKIP_INDEXER", "true");
    vi.stubEnv("SKIP_HEALTH_CHECK", "false");
    vi.stubEnv("PLAYWRIGHT_PWA_PREVIEW", preview);
    const visited: string[] = [];
    const locator = { waitFor: async () => {}, count: async () => 0 };
    const context = { newPage: async () => page, setStorageState: async () => {} };
    const page = {
      goto: async (url: string) => {
        const { port, pathname } = new URL(url);
        visited.push(`:${port}${pathname}`);
      },
      context: () => context,
      getByTestId: () => locator,
      locator: () => locator,
      addInitScript: async () => {},
      route: async () => {},
      waitForFunction: async () => {},
    };
    vi.spyOn(chromium, "launch").mockResolvedValue({
      newContext: async () => context,
      close: async () => {},
    } as never);
    vi.spyOn(console, "log").mockImplementation(() => {});

    await globalSetup();

    expect(visited).toEqual(paths);
  });
});

// The config is executable: inspect the resolved servers, not its source text.
describe("Playwright test server ownership", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    "true",
    "false",
  ])("pins the test profile with CI=%s and refuses external servers", async (ci) => {
    vi.stubEnv("CI", ci);
    vi.stubEnv("PLAYWRIGHT_APP", "app");
    vi.stubEnv("SKIP_WEBSERVER", "false");
    vi.stubEnv("SKIP_INDEXER", "true");
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("VITE_CHAIN_ID", "42161");
    const { default: config } = await import("../../playwright.config");
    const servers = [config.webServer].flat();
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({
      command: "bun ../../scripts/dev/node-cli.js vite --mode test",
      cwd: "./packages/app",
      reuseExistingServer: false,
      env: { APP_ENV: "test", NODE_ENV: "test", VITE_CHAIN_ID: "11155111" },
    });
  });
});

describe("production preview profile", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it("builds fresh production assets with no dev auth or worker and owns its port", async () => {
    vi.stubEnv("PLAYWRIGHT_PWA_PREVIEW", "true");
    vi.stubEnv("PLAYWRIGHT_APP", "app");
    vi.stubEnv("SKIP_WEBSERVER", "false");
    vi.stubEnv("SKIP_INDEXER", "true");
    const { default: config } = await import("../../playwright.config");
    const servers = [config.webServer].flat();
    expect(servers).toHaveLength(1);
    for (const project of config.projects ?? []) {
      if (["passkey-mock", "work-exploration", "pwa-preview"].includes(project.name ?? "")) {
        expect(project.use?.channel).toBe("chromium");
      }
    }
    expect(servers[0]).toMatchObject({
      command: expect.stringContaining("bun run build &&"),
      reuseExistingServer: false,
      env: {
        APP_ENV: "production",
        NODE_ENV: "production",
        VITE_ENABLE_SW_DEV: "false",
        VITE_PASSKEY_SERVER_ENABLED: "true",
        GG_ENABLE_SOURCEMAPS: "false",
      },
    });
  });
});

// The account-step spec walks the reporting ceremony, so its project owns the Agent's driver too.
describe("passkey project", () => {
  const originalArgv = process.argv;
  afterEach(() => {
    process.argv = originalArgv;
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it.each([
    "passkey-mock",
    "passkey-*",
  ])("owns a reporting driver on the App's origin for --project=%s", async (selection) => {
    process.argv = ["node", "playwright", "test", `--project=${selection}`];
    vi.stubEnv("CI", "true");
    vi.stubEnv("SKIP_WEBSERVER", "false");
    vi.stubEnv("SKIP_INDEXER", "true");
    const { default: config } = await import("../../playwright.config");
    // One case at a time, as the project's own limit, so that --workers cannot lift it: a
    // route's first load can make the dev server reload every open page.
    expect(config.projects?.find((project) => project.name === "passkey-mock")?.workers).toBe(1);
    expect(config.workers).toBe(2);
    const servers = [config.webServer].flat();
    const driver = servers.find((server) => server?.cwd === "./packages/agent");
    const client = servers.find((server) => server?.cwd === "./packages/app");
    // A wildcard is an unfamiliar selector to the app resolver, so the Hub starts as well.
    expect(servers).toHaveLength(selection === "passkey-mock" ? 2 : 3);
    expect(client?.url).toBe("http://localhost:3001");
    expect(driver).toMatchObject({
      command: "bun src/__tests__/reporting/driver/server.ts",
      cwd: "./packages/agent",
      url: `${REPORTING_DRIVER_URL}/__driver/outbox`,
      reuseExistingServer: false,
      // A killed driver cannot remove its data directory, so it is asked to stop.
      gracefulShutdown: { signal: "SIGTERM" },
      env: {
        REPORTING_DRIVER_PORT: String(REPORTING_DRIVER_PORT),
        // The driver refuses a page on any origin but this one.
        REPORTING_DRIVER_ORIGIN: client?.url,
      },
    });
    expect(client).toMatchObject({
      cwd: "./packages/app",
      // An empty Agent address keeps a root .env from putting a running Agent behind the test.
      env: { VITE_PASSKEY_SERVER_ENABLED: "true", REPORTING_AGENT_URL: "", REPORTING_DRIVER_URL },
    });
  });
});

describe("caller-managed fork profile", () => {
  const originalArgv = process.argv;
  afterEach(() => {
    process.argv = originalArgv;
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it("does not start or warm a Sepolia server for the fork project", async () => {
    process.argv = ["node", "playwright", "test", "--project=anvil-fork"];
    vi.stubEnv("SKIP_WEBSERVER", "false");
    vi.stubEnv("SKIP_INDEXER", "false");
    vi.stubEnv("RUN_FORK_TESTS", "true");
    const { default: config } = await import("../../playwright.config");
    expect(config.webServer).toBeUndefined();
    expect(config.globalSetup).toBeUndefined();
  });
  it("loads fork config in a worker without runner CLI arguments", async () => {
    process.argv = ["node", "playwright/lib/common/process.js"];
    vi.stubEnv("TEST_WORKER_INDEX", "0");
    vi.stubEnv("RUN_FORK_TESTS", "true");
    vi.stubEnv("SKIP_WEBSERVER", "true");
    const { default: config } = await import("../../playwright.config");
    expect(config.webServer).toBeUndefined();
    expect(config.projects?.some((project) => project.name === "anvil-fork")).toBe(true);
  });
  it("still rejects an unselected fork in the runner", async () => {
    process.argv = ["node", "playwright", "test", "--project=app-ci"];
    vi.stubEnv("RUN_FORK_TESTS", "true");
    await expect(import("../../playwright.config")).rejects.toThrow(/fork.*separately/i);
  });
  it("rejects mixing fork and owned Sepolia projects", async () => {
    process.argv = ["node", "playwright", "test", "--project=anvil-fork", "--project=app-ci"];
    vi.stubEnv("RUN_FORK_TESTS", "true");
    await expect(import("../../playwright.config")).rejects.toThrow(/fork.*separately/i);
  });
});
