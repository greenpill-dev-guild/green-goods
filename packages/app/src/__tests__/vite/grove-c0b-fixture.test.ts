import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigEnv, Plugin, UserConfig } from "vite";

vi.mock("vite", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vite")>()),
  loadEnv: () => ({ SKIP_MKCERT: "true" }),
}));
vi.mock("../../../../../scripts/lib/env-parity.mjs", () => ({
  assertEnvParity: vi.fn(),
  clearAlphaAnalyticsKeys: vi.fn(),
  dropVercelFrameworkVariables: vi.fn(),
}));
import clientConfig from "../../../vite.config";

beforeEach(() => vi.spyOn(process, "chdir").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// The storage test compares runs by these bytes: a changed file needs a new digest and a new run.
const DIGESTS = {
  "app-link.html": "e35dae034446623a2efa0a811e651486aa2fe001761ca927a09ffbed5ce239b9",
  "fixture.js": "018bfb6ff33ed368ed76b889b1e2b7daebe8bc43083332b4cdd98c41c122a515",
  "index.html": "d4ab3f739c7251d43f64e2640fc5d7539cec5705344babe1b9ebcf7d8a3204b6",
  "manifest.json": "078bb3ea68427c9ea5837a4557f8806cf65b46e624a51c3e54fff7aeab4ee176",
  "offline.js": "597641f084581eef9c811bbf57e20f9b0cd4c23967c81c7c0b59be51244a8cd2",
  "package.py": "ce1378d1f05500c2ec96c575e201d30c29491766010aec9c0c6f08f1b792d56a",
};
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const readFixture = (name: string) =>
  readFileSync(resolve(__dirname, "../../../../shared/fixtures/grove-c0b", name));

describe("Grove C0b storage fixture (PRD-1657)", () => {
  const buildPlugin = async (env: Record<string, string>) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    const config = await (clientConfig as (env: ConfigEnv) => Promise<UserConfig>)({
      command: "build",
      mode: "production",
    });
    return (config.plugins as Plugin[]).find(
      (plugin) => plugin?.name === "green-goods-grove-c0b-fixture"
    );
  };

  it.each([
    ["beta", { VERCEL_GIT_COMMIT_REF: "develop", VERCEL_TARGET_ENV: "staging" }],
    ["production", { VERCEL_GIT_COMMIT_REF: "main", VERCEL_TARGET_ENV: "production" }],
    ["a local build", {}],
  ])("stays out of %s", async (_name, env) => {
    expect(await buildPlugin(env)).toBeUndefined();
  });

  it("ships unchanged in alpha, with its link hidden outside the installed App", async () => {
    const plugin = await buildPlugin({ VERCEL_GIT_COMMIT_REF: "alpha" });
    const emitFile = vi.fn();
    (plugin?.generateBundle as () => void).call({ emitFile } as never);
    expect(
      Object.fromEntries(
        emitFile.mock.calls.map(([asset]) => [asset.fileName, sha256(asset.source)])
      )
    ).toEqual({
      "home/grove-c0b-v1/index.html": DIGESTS["index.html"],
      "home/grove-c0b-v1/fixture.js": DIGESTS["fixture.js"],
      "home/grove-c0b-v1/offline.js": DIGESTS["offline.js"],
    });

    const [style, link] = (plugin?.transformIndexHtml as unknown as () => { children: string }[])();
    expect(sha256(Buffer.from(link.children))).toBe(DIGESTS["app-link.html"]);
    expect(style.children).toContain("#grove-c0b-link { display: none; }");
    expect(style.children).toContain(
      'html[data-boot-presentation="pwa"]:not(:has([role="dialog"], [role="alertdialog"]))'
    );
  });

  it("keeps the packaged files and the extension id the operator records", () => {
    for (const [name, digest] of Object.entries(DIGESTS)) {
      expect(sha256(readFixture(name)), name).toBe(digest);
    }
    const key = Buffer.from(
      JSON.parse(readFixture("manifest.json").toString("utf8")).key,
      "base64"
    );
    const extensionId = [...sha256(key).slice(0, 32)]
      .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)))
      .join("");
    expect(extensionId).toBe("bmbfkmhpkibfadjfefdooodiogedkbnk");
  });
});
