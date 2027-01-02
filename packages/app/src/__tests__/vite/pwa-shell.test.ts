import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it, vi } from "vitest";
import {
  createPwaShellAssetsPlugin,
  createPwaShellDigest,
  type PwaShellAssetsManifest,
} from "../../../vite/pwa-shell";

interface EmittedAsset {
  fileName: string;
  source: string;
  type: "asset";
}

function createShellBundle({
  indexHtml = '<div id="root"></div>',
  pwaCode = "export const bootstrap = true",
}: {
  indexHtml?: string;
  pwaCode?: string;
} = {}): Record<string, unknown> {
  return {
    "assets/pwa.js": {
      type: "chunk",
      fileName: "assets/pwa.js",
      code: pwaCode,
      imports: ["assets/react.js"],
      dynamicImports: ["assets/lazy-proof.js"],
      modules: { "/repo/packages/app/src/bootstrapPwa.tsx": {} },
      viteMetadata: { importedCss: new Set(["assets/app.css"]) },
    },
    "assets/react.js": {
      type: "chunk",
      fileName: "assets/react.js",
      code: "export const react = true",
      imports: [],
      dynamicImports: [],
      modules: { "/repo/node_modules/react/index.js": {} },
    },
    "assets/lazy-proof.js": {
      type: "chunk",
      fileName: "assets/lazy-proof.js",
      code: "export const proof = true",
      imports: [],
      dynamicImports: [],
      modules: { "/repo/packages/app/src/views/Home/Garden/Proof.tsx": {} },
    },
    "assets/standalone.css": {
      type: "asset",
      fileName: "assets/standalone.css",
      source: "body{}",
    },
    "assets/app.css": {
      type: "asset",
      fileName: "assets/app.css",
      source: ":root{color:green}",
    },
    "index.html": {
      type: "asset",
      fileName: "index.html",
      source: indexHtml,
    },
  };
}

function generateShellManifest({
  indexHtml = '<div id="root"></div>',
  pwaCode = "export const bootstrap = true",
}: {
  indexHtml?: string;
  pwaCode?: string;
} = {}) {
  const emitFile = vi.fn();
  const plugin = createPwaShellAssetsPlugin();
  const generateBundle = plugin.generateBundle;
  if (typeof generateBundle !== "function") throw new Error("generateBundle hook missing");

  const bundle = createShellBundle({ indexHtml, pwaCode });
  generateBundle.call({ emitFile } as never, {} as never, bundle as never, false);

  return emitFile.mock.calls.map(([asset]) => asset as EmittedAsset);
}

describe("PWA shell asset manifest", () => {
  it("caches route facades, drawers, and wizard dependencies without public or wallet-only chunks", async () => {
    const emitFile = vi.fn();
    const plugin = createPwaShellAssetsPlugin();
    const generateBundle = plugin.generateBundle;
    if (typeof generateBundle !== "function") throw new Error("generateBundle hook missing");

    const bundle = createShellBundle();
    // Use the actual lazy entry inventory so adding a signed-in route cannot
    // silently leave it outside the first-install shell.
    const routes = await readFile(new URL("../../config/routes.tsx", import.meta.url), "utf8");
    const viewPaths = [...routes.matchAll(/import\("@\/(views\/[^"\n]+)"\)/g)].map(
      (match) => match[1]
    );
    const signedInViews = viewPaths.filter((path) => !path.startsWith("views/Public/"));
    const lazyModules = [
      ...viewPaths,
      "views/Home/GardenFilters/index",
      "views/Home/WalletSheet/index",
      "views/Home/CommitmentsSheet/index",
      "views/Garden/Media",
      "routes/Root",
      "routes/SessionGate",
      "routes/WalletRuntimeProviders",
    ];
    for (const moduleId of lazyModules) {
      const fileName = `assets/${moduleId.replaceAll("/", "-")}.js`;
      bundle[fileName] = {
        type: "chunk",
        fileName,
        code: "export default true",
        imports: ["assets/react.js"],
        dynamicImports: ["assets/wallet-connect.js"],
        modules: {},
        facadeModuleId: `/repo/packages/app/src/${moduleId}${moduleId.startsWith("views/") && moduleId.split("/").length === 2 ? "/index" : ""}.tsx`,
      };
    }
    bundle["assets/wallet-connect.js"] = {
      type: "chunk",
      fileName: "assets/wallet-connect.js",
      code: "export default true",
      imports: [],
      dynamicImports: [],
      modules: { "/repo/node_modules/wallet/connect.js": {} },
    };
    generateBundle.call({ emitFile } as never, {} as never, bundle as never, false);
    const shell = JSON.parse(
      (
        emitFile.mock.calls.find(
          ([asset]) => asset.fileName === "pwa-shell-assets.json"
        )?.[0] as EmittedAsset
      ).source
    ) as {
      assets: string[];
      criticalAssets: string[];
      priorityAssets: string[];
      tailAssets: string[];
    };

    expect(signedInViews.length).toBeGreaterThan(0);
    for (const moduleId of lazyModules) {
      const asset = `/assets/${moduleId.replaceAll("/", "-")}.js`;
      if (moduleId.startsWith("views/Public/")) expect(shell.assets).not.toContain(asset);
      else expect(shell.assets).toContain(asset);
    }
    expect(shell.assets).toContain("/assets/react.js");
    expect(shell.assets).not.toContain("/assets/wallet-connect.js");
  });

  it("precaches the media step's on-demand image compressor with its facade", () => {
    const emitFile = vi.fn();
    const plugin = createPwaShellAssetsPlugin();
    const generateBundle = plugin.generateBundle;
    if (typeof generateBundle !== "function") throw new Error("generateBundle hook missing");

    const bundle = createShellBundle();
    bundle["assets/Garden.js"] = {
      type: "chunk",
      fileName: "assets/Garden.js",
      code: "export default true",
      imports: ["assets/react.js"],
      // Rolldown emits the dynamic entry as an empty facade over the code chunk.
      dynamicImports: ["assets/image-compression.js", "assets/wallet-connect.js"],
      modules: { "/repo/packages/app/src/views/Garden/Media.tsx": {} },
      facadeModuleId: "/repo/packages/app/src/views/Garden/index.tsx",
    };
    bundle["assets/image-compression.js"] = {
      type: "chunk",
      fileName: "assets/image-compression.js",
      code: "export * from './image-compression-impl.js'",
      imports: ["assets/image-compression-impl.js"],
      dynamicImports: [],
      modules: {},
      facadeModuleId: "/repo/packages/shared/src/utils/work/image-compression.ts",
    };
    bundle["assets/image-compression-impl.js"] = {
      type: "chunk",
      fileName: "assets/image-compression-impl.js",
      code: "export const imageCompressor = true",
      imports: [],
      dynamicImports: [],
      modules: {
        "/repo/node_modules/browser-image-compression/dist/browser-image-compression.mjs": {},
        "/repo/packages/shared/src/utils/work/image-compression.ts": {},
      },
    };
    bundle["assets/wallet-connect.js"] = {
      type: "chunk",
      fileName: "assets/wallet-connect.js",
      code: "export default true",
      imports: [],
      dynamicImports: [],
      modules: { "/repo/node_modules/wallet/connect.js": {} },
    };
    generateBundle.call({ emitFile } as never, {} as never, bundle as never, false);
    const shell = JSON.parse(
      (
        emitFile.mock.calls.find(
          ([asset]) => asset.fileName === "pwa-shell-assets.json"
        )?.[0] as EmittedAsset
      ).source
    ) as {
      assets: string[];
      criticalAssets: string[];
      priorityAssets: string[];
      tailAssets: string[];
    };

    expect(shell.assets).toContain("/assets/Garden.js");
    expect(shell.assets).toContain("/assets/image-compression.js");
    expect(shell.assets).toContain("/assets/image-compression-impl.js");
    expect(shell.assets).not.toContain("/assets/wallet-connect.js");
  });

  it("caches offline dynamic imports and leaves public, wallet and telemetry entries lazy", () => {
    const emitFile = vi.fn();
    const plugin = createPwaShellAssetsPlugin();
    const generateBundle = plugin.generateBundle;
    if (typeof generateBundle !== "function") throw new Error("generateBundle hook missing");

    const bundle = createShellBundle();
    const chunk = (
      fileName: string,
      modules: string[],
      extra: Partial<{ imports: string[]; dynamicImports: string[]; facadeModuleId: string }> = {}
    ) => {
      bundle[fileName] = {
        type: "chunk",
        fileName,
        code: `export default "${fileName}"`,
        imports: extra.imports ?? [],
        dynamicImports: extra.dynamicImports ?? [],
        modules: Object.fromEntries(modules.map((moduleId) => [moduleId, {}])),
        ...(extra.facadeModuleId ? { facadeModuleId: extra.facadeModuleId } : {}),
      };
    };
    (bundle["assets/pwa.js"] as { dynamicImports: string[] }).dynamicImports.push(
      "assets/job-queue.js",
      "assets/es.js",
      "assets/Impact.js",
      "assets/wallet-ui.js",
      "assets/wallet-submission.js",
      "assets/simulate.js",
      "assets/heic-to.js"
    );
    // The queue barrel is an empty facade over code that a second facade,
    // reached only through it, still has to bring along.
    chunk("assets/job-queue.js", [], {
      facadeModuleId: "/repo/packages/shared/src/modules/job-queue/index.ts",
      dynamicImports: ["assets/work-submission.js"],
    });
    chunk("assets/work-submission.js", [], {
      facadeModuleId: "/repo/packages/shared/src/modules/work/work-submission.ts",
      imports: ["assets/work-submission-impl.js"],
    });
    chunk("assets/work-submission-impl.js", [
      "/repo/packages/shared/src/modules/work/work-submission.ts",
    ]);
    chunk("assets/es.js", ["/repo/packages/shared/src/i18n/es.json"]);
    chunk("assets/Impact.js", [
      "/repo/packages/app/src/components/Public/PublicCommitmentsBand.tsx",
      "/repo/packages/app/src/views/Public/Impact.tsx",
    ]);
    chunk("assets/wallet-ui.js", ["/repo/node_modules/@reown/appkit/dist/modal.js"]);
    // HEIC decoding is vendor-only code the media step needs offline.
    chunk("assets/heic-to.js", ["/repo/node_modules/heic-to/dist/csp/heic-to.js"]);
    // Send-time code is first-party too, so the shell carries it and the EAS
    // SDK behind it: a reconnect send must not depend on fetching a chunk.
    chunk("assets/wallet-submission.js", [], {
      facadeModuleId: "/repo/packages/shared/src/modules/work/wallet-submission/index.ts",
      imports: ["assets/encoders.js"],
    });
    chunk("assets/simulate.js", ["/repo/packages/shared/src/modules/work/simulate.ts"], {
      imports: ["assets/encoders.js"],
    });
    chunk("assets/encoders.js", [
      "/repo/node_modules/@ethereum-attestation-service/eas-sdk/dist/index.js",
      "/repo/packages/shared/src/utils/eas/encoders.ts",
    ]);
    generateBundle.call({ emitFile } as never, {} as never, bundle as never, false);
    const shell = JSON.parse(
      (
        emitFile.mock.calls.find(
          ([asset]) => asset.fileName === "pwa-shell-assets.json"
        )?.[0] as EmittedAsset
      ).source
    ) as {
      assets: string[];
      criticalAssets: string[];
      priorityAssets: string[];
      tailAssets: string[];
    };

    for (const needed of [
      "/assets/job-queue.js",
      "/assets/work-submission.js",
      "/assets/work-submission-impl.js",
      "/assets/wallet-submission.js",
      "/assets/simulate.js",
      "/assets/encoders.js",
      "/assets/es.js",
      "/assets/heic-to.js",
    ]) {
      expect(shell.assets).toContain(needed);
    }
    for (const critical of [
      "/assets/job-queue.js",
      "/assets/work-submission.js",
      "/assets/work-submission-impl.js",
    ]) {
      expect(shell.criticalAssets).toContain(critical);
      expect(shell.tailAssets).not.toContain(critical);
    }
    // Needed to compose work with no signal, so they ride the tier an
    // installed app fetches straight away rather than the send-time tail.
    for (const offlineReady of ["/assets/es.js", "/assets/heic-to.js"]) {
      expect(shell.priorityAssets).toContain(offlineReady);
      expect(shell.criticalAssets).not.toContain(offlineReady);
      expect(shell.tailAssets).not.toContain(offlineReady);
    }
    for (const sendTime of [
      "/assets/wallet-submission.js",
      "/assets/simulate.js",
      "/assets/encoders.js",
    ]) {
      expect(shell.tailAssets).toContain(sendTime);
      expect(shell.criticalAssets).not.toContain(sendTime);
      expect(shell.priorityAssets).not.toContain(sendTime);
    }
    for (const optional of ["/assets/Impact.js", "/assets/wallet-ui.js"]) {
      expect(shell.assets).not.toContain(optional);
    }
  });

  it("includes signed-in lazy views before their first visit", () => {
    const emitted = generateShellManifest();
    const shell = JSON.parse(
      emitted.find((asset) => asset.fileName === "pwa-shell-assets.json")?.source ?? "{}"
    ) as {
      version: number;
      digest: string;
      assets: string[];
      criticalDigest: string;
      criticalAssets: string[];
      priorityDigest: string;
      priorityAssets: string[];
      tailDigest: string;
      tailAssets: string[];
    };

    expect(shell.version).toBe(3);
    expect(shell.digest).toMatch(/^[a-f0-9]{16}$/);
    expect(shell.criticalDigest).toMatch(/^[a-f0-9]{16}$/);
    expect(shell.priorityDigest).toMatch(/^[a-f0-9]{16}$/);
    expect(shell.tailDigest).toMatch(/^[a-f0-9]{16}$/);
    expect(shell.priorityAssets).toEqual([]);
    expect(shell.tailAssets).toEqual([]);
    expect(shell.criticalAssets).toEqual(shell.assets);
    expect(shell.assets).toEqual([
      "/assets/app.css",
      "/assets/lazy-proof.js",
      "/assets/pwa.js",
      "/assets/react.js",
      "/assets/standalone.css",
      "/index.html",
    ]);
  });

  it("includes pure vendor facades and their static closure when an offline chunk loads them", () => {
    const emitFile = vi.fn();
    const plugin = createPwaShellAssetsPlugin();
    const generateBundle = plugin.generateBundle;
    if (typeof generateBundle !== "function") throw new Error("generateBundle hook missing");
    const bundle = createShellBundle();
    (bundle["assets/pwa.js"] as { dynamicImports: string[] }).dynamicImports.push(
      "assets/work-confirmation.js"
    );
    bundle["assets/work-confirmation.js"] = {
      type: "chunk",
      fileName: "assets/work-confirmation.js",
      code: "export const confirm = true",
      imports: [],
      dynamicImports: ["assets/viem-facade.js"],
      modules: { "/repo/packages/shared/src/modules/work/work-confirmation.ts": {} },
    };
    bundle["assets/viem-facade.js"] = {
      type: "chunk",
      fileName: "assets/viem-facade.js",
      code: "export * from './ccip.js'",
      imports: ["assets/ccip.js", "assets/secp256k1.js"],
      dynamicImports: [],
      modules: {},
    };
    bundle["assets/ccip.js"] = {
      type: "chunk",
      fileName: "assets/ccip.js",
      code: "export const ccip = true",
      imports: [],
      dynamicImports: [],
      modules: { "/repo/node_modules/viem/utils/ccip.js": {} },
    };
    bundle["assets/secp256k1.js"] = {
      type: "chunk",
      fileName: "assets/secp256k1.js",
      code: "export const secp = true",
      imports: [],
      dynamicImports: [],
      modules: { "/repo/node_modules/@noble/curves/secp256k1.js": {} },
    };

    generateBundle.call({ emitFile } as never, {} as never, bundle as never, false);
    const shell = JSON.parse(
      (
        emitFile.mock.calls.find(
          ([asset]) => asset.fileName === "pwa-shell-assets.json"
        )?.[0] as EmittedAsset
      ).source
    ) as { criticalAssets: string[] };

    expect(shell.criticalAssets).toEqual(
      expect.arrayContaining([
        "/assets/work-confirmation.js",
        "/assets/viem-facade.js",
        "/assets/ccip.js",
        "/assets/secp256k1.js",
      ])
    );
  });

  it("emits the same digest for the same shell graph", () => {
    const readDigest = () => {
      const asset = generateShellManifest().find(
        (candidate) => candidate.fileName === "pwa-shell-assets.json"
      );
      return (JSON.parse(asset?.source ?? "{}") as { digest?: string }).digest;
    };

    expect(readDigest()).toBe(readDigest());
  });

  it("changes the digest when shell contents change without changing filenames", () => {
    const readDigest = (options: Parameters<typeof generateShellManifest>[0]) => {
      const asset = generateShellManifest(options).find(
        (candidate) => candidate.fileName === "pwa-shell-assets.json"
      );
      return (JSON.parse(asset?.source ?? "{}") as { digest?: string }).digest;
    };

    const original = readDigest({});
    expect(readDigest({ pwaCode: "export const bootstrap = false" })).not.toBe(original);
    expect(readDigest({ indexHtml: '<main id="root"></main>' })).not.toBe(original);
    expect(createPwaShellDigest(["/index.html"], new Map([["/index.html", "release-b"]]))).not.toBe(
      createPwaShellDigest(["/index.html"], new Map([["/index.html", "release-a"]]))
    );
  });

  it("rewrites the manifest digest from the final files written to disk", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gg-pwa-shell-"));
    try {
      const emitFile = vi.fn();
      const plugin = createPwaShellAssetsPlugin();
      const generateBundle = plugin.generateBundle;
      const writeBundle = plugin.writeBundle;
      const writeBundleHandler =
        typeof writeBundle === "function" ? writeBundle : writeBundle?.handler;
      if (typeof generateBundle !== "function") throw new Error("generateBundle hook missing");
      if (typeof writeBundleHandler !== "function") throw new Error("writeBundle hook missing");

      const bundle = createShellBundle();
      delete bundle["index.html"];
      generateBundle.call({ emitFile } as never, {} as never, bundle as never, false);
      const provisionalManifest = JSON.parse(
        (
          emitFile.mock.calls.find(
            ([asset]) => (asset as EmittedAsset).fileName === "pwa-shell-assets.json"
          )?.[0] as EmittedAsset | undefined
        )?.source ?? "{}"
      ) as { digest?: string };

      const finalFiles = new Map<string, string>([
        ["/assets/app.css", ":root{color:green}"],
        ["/assets/lazy-proof.js", "export const proof = true"],
        ["/assets/pwa.js", "export const bootstrap = true"],
        ["/assets/react.js", "export const react = true"],
        ["/assets/standalone.css", "body{}"],
        ["/index.html", '<main id="root">final</main>'],
      ]);
      await mkdir(join(directory, "assets"), { recursive: true });
      await Promise.all(
        [...finalFiles].map(([asset, contents]) =>
          writeFile(join(directory, asset.replace(/^\/+/, "")), contents)
        )
      );

      await writeBundleHandler.call({} as never, { dir: directory } as never, {} as never);
      const manifest = JSON.parse(
        await readFile(join(directory, "pwa-shell-assets.json"), "utf8")
      ) as { digest: string; assets: string[] };

      expect(manifest.digest).toBe(createPwaShellDigest(manifest.assets, finalFiles));
      expect(manifest.digest).not.toBe(provisionalManifest.digest);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

const compressor = fileURLToPath(
  new URL("../../../../shared/src/utils/work/image-compression.ts", import.meta.url)
);
const pinnedLibrary = createRequire(compressor).resolve(
  "browser-image-compression/dist/browser-image-compression.js"
);
const ENTRY = "/virtual/src/main.tsx";

/** A real build of the photo compressor, reached on demand as the media step reaches it. */
async function buildCompressor(base: string) {
  const result = await build({
    configFile: false,
    root: fileURLToPath(new URL("../../../", import.meta.url)),
    base,
    logLevel: "silent",
    plugins: [
      {
        name: "photo-worker-entry",
        enforce: "pre",
        resolveId: (id) => {
          if (id === ENTRY) return ENTRY;
          return id === "virtual:photo-compressor" ? compressor : undefined;
        },
        // Fixed source: no path is written into code (CodeQL js/bad-code-sanitization).
        load: (id) =>
          id === ENTRY
            ? 'globalThis.loadCompressor = () => import("virtual:photo-compressor")'
            : undefined,
      },
      createPwaShellAssetsPlugin(),
    ],
    build: {
      write: false,
      minify: false,
      rolldownOptions: { input: ENTRY, external: [/modules\/app\/posthog/] },
    },
  });
  const { output } = (Array.isArray(result) ? result[0] : result) as {
    output: Array<{ type: string; fileName: string; code?: string; source?: string | Uint8Array }>;
  };
  const worker = output.find(
    ({ type, fileName }) =>
      type === "asset" && /^assets\/browser-image-compression-[\w-]{8}\.js$/.test(fileName)
  );
  const shell = JSON.parse(
    String(output.find(({ fileName }) => fileName === "pwa-shell-assets.json")?.source)
  ) as PwaShellAssetsManifest;
  return { output, worker, shell };
}

describe("photo compression worker", () => {
  it("ships the pinned library as a file of this site and keeps it for offline use", async () => {
    const { worker, shell } = await buildCompressor("/");

    expect(worker).toBeDefined();
    expect(Buffer.from(worker?.source ?? "").equals(await readFile(pinnedLibrary))).toBe(true);
    expect(shell.priorityAssets).toContain(`/${worker?.fileName}`);
    expect(shell.criticalAssets).not.toContain(`/${worker?.fileName}`);
  });

  it("finds the file beside its own chunk in a build served from any folder", async () => {
    const { output, worker, shell } = await buildCompressor("./");

    const chunk = output.find(({ code }) => code?.includes("WORKER_LIBRARY_URL ="));
    const name = worker?.fileName.replace("assets/", "");
    expect(chunk?.code).toContain(`new URL("${name}", import.meta.url)`);
    expect(shell.priorityAssets).toContain(`/${worker?.fileName}`);
  });
});
