/// <reference types="vitest" />

import babel from "@rolldown/plugin-babel";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { existsSync, readdirSync, readFileSync, rmSync } from "fs";
import { resolve } from "path";
import { defineConfig, loadEnv, type Plugin, type UserConfig } from "vite";
import mkcert from "vite-plugin-mkcert";
import { VitePWA } from "vite-plugin-pwa";
import {
  browserMinimumGatePlugin,
  SUPPORTED_BROWSER_TARGETS,
} from "../../scripts/lib/browser-support.mjs";
import {
  assertEnvParity,
  assertSentryDsnResolvable,
  clearAlphaAnalyticsKeys,
  dropVercelFrameworkVariables,
} from "../../scripts/lib/env-parity.mjs";
import { stagingPostHogSourceMaps } from "../../scripts/ops/staging-posthog-sourcemaps";
import { telemetryBuildDefines } from "../../scripts/lib/telemetry-build";
import { resolveTunnelHmrConfig } from "../../scripts/lib/vite-tunnel-hmr.js";
import {
  createPwaManifestBranding,
  type PwaManifestBranding,
  resolvePwaManifestFlavor,
} from "./src/config/pwaManifest";
import { APP_ROUTES, createPwaRoutingConfig } from "./src/config/pwaRouting";
import { createChainImportsPlugin } from "./vite/chain-imports";
import { createIconLeaves } from "./vite/icon-leaves";
import { createPwaShellAssetsPlugin } from "./vite/pwa-shell";
import { createPublicSocialPreviewPlugin } from "./vite/social-preview";
import { createBootHeroCopyPlugin } from "./vite/boot-hero-copy";
import { createPublicLocalesPlugin } from "./vite/public-locales";
import { createLocaleCataloguesPlugin } from "./vite/locale-catalogues";
import { resolveViteWatchOptions } from "./vite/watch";

const CLIENT_VERCEL_PROJECT_ID = "prj_AFl9rmdB5VJFKcpK4Art9had9DmG";
const CLIENT_REACT_MODULES = /[\\/]node_modules[\\/](?:react|react-dom|react-is|scheduler)[\\/]/;
const CLIENT_QUERY_MODULES =
  /[\\/]node_modules[\\/]@tanstack[\\/](?:query-core|react-query|react-query-persist-client|query-sync-storage-persister)[\\/]/;
const CLIENT_VIEM_MODULES = /[\\/]node_modules[\\/](?:viem|ox|abitype)[\\/]/;
const CLIENT_WALLET_MODULES =
  /[\\/]node_modules[\\/](?:wagmi|permissionless|@wagmi|@walletconnect|@reown|@safe-global|@coinbase)[\\/]/;
const CLIENT_VITE_RUNTIME_MODULES = /\0vite\/(?:preload-helper|modulepreload-polyfill)\.js/;
const CLIENT_POSTHOG_MODULES = /[\\/]node_modules[\\/]posthog-js[\\/]/;
const CLIENT_SENTRY_MODULES = /[\\/]node_modules[\\/]@sentry[\\/]/;
// The installed app's startup, as scripts/check-pwa-precache-budget.mjs measures it, plus the
// session gate it passes on the way in. The icons their modules draw share one chunk.
const CLIENT_STARTUP_ROOTS = [
  "src/main.tsx",
  "src/bootstrapPwa.tsx",
  "src/routes/PwaRuntime.tsx",
  "src/routes/WalletRuntimeProviders.tsx",
  "src/routes/SessionGate.tsx",
  "src/routes/AppShell.tsx",
  "src/views/Home/index.tsx",
  "src/views/Login/index.tsx",
];

function envValue(key: string): string | undefined {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
}

function projectScopedSentryDsn(vercelProjectId: string): string | undefined {
  const sentryDsn = envValue("SENTRY_DSN");
  if (!sentryDsn) return undefined;

  return envValue("VERCEL_PROJECT_ID") === vercelProjectId ? sentryDsn : undefined;
}

function resolveClientSentryDsn(): string | undefined {
  return (
    envValue("VITE_SENTRY_CLIENT_DSN") ||
    envValue("VITE_SENTRY_DSN") ||
    envValue("SENTRY_CLIENT_DSN") ||
    envValue("NEXT_PUBLIC_SENTRY_CLIENT_DSN") ||
    envValue("NEXT_PUBLIC_SENTRY_DSN") ||
    envValue("PUBLIC_SENTRY_CLIENT_DSN") ||
    envValue("PUBLIC_SENTRY_DSN") ||
    projectScopedSentryDsn(CLIENT_VERCEL_PROJECT_ID)
  );
}

function normalizeSentryEnvironment(value: string | undefined): string | undefined {
  const environment = value?.trim().toLowerCase();
  if (!environment) return undefined;
  if (environment === "prod") return "production";
  return environment;
}

function resolveAppVersion(): string {
  const vercelCommitSha = envValue("VERCEL_GIT_COMMIT_SHA");

  if (envValue("VERCEL") && vercelCommitSha) {
    return vercelCommitSha;
  }

  return envValue("VITE_APP_VERSION") || vercelCommitSha || envValue("GITHUB_SHA") || "dev";
}

function resolveSentryEnvironment(mode: string): string {
  return (
    normalizeSentryEnvironment(envValue("SENTRY_ENVIRONMENT")) ||
    normalizeSentryEnvironment(envValue("VITE_SENTRY_ENVIRONMENT")) ||
    normalizeSentryEnvironment(envValue("VERCEL_TARGET_ENV")) ||
    normalizeSentryEnvironment(envValue("VITE_VERCEL_TARGET_ENV")) ||
    normalizeSentryEnvironment(envValue("VERCEL_ENV")) ||
    normalizeSentryEnvironment(envValue("VITE_VERCEL_ENV")) ||
    normalizeSentryEnvironment(envValue("APP_ENV")) ||
    normalizeSentryEnvironment(mode) ||
    "development"
  );
}

function deleteSourceMapsInDirectory(directory: string): void {
  if (!existsSync(directory)) return;

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      deleteSourceMapsInDirectory(path);
    } else if (entry.isFile() && entry.name.endsWith(".map")) {
      rmSync(path, { force: true });
    }
  }
}

function deleteSentrySourceMapsPlugin(outDir: string): Plugin {
  let registeredExitCleanup = false;
  const cleanup = () => deleteSourceMapsInDirectory(outDir);

  return {
    name: "green-goods-delete-sentry-source-maps",
    apply: "build",
    enforce: "post",
    buildStart() {
      if (registeredExitCleanup) return;
      registeredExitCleanup = true;
      process.once("beforeExit", cleanup);
      process.once("exit", cleanup);
    },
    writeBundle() {
      cleanup();
    },
    closeBundle() {
      cleanup();
    },
  };
}

function pwaHtmlMetadataPlugin(branding: PwaManifestBranding): Plugin {
  const appleIcon = (sizes: string) => {
    const icon = branding.appleTouchIcons.find((candidate) => candidate.sizes === sizes);
    if (!icon) throw new Error(`Missing ${sizes} apple touch icon for ${branding.flavor} PWA`);
    return icon.src;
  };

  const replacements = {
    "%PWA_APP_NAME%": branding.name,
    "%PWA_APP_SHORT_NAME%": branding.shortName,
    "%PWA_APPLE_ICON_57%": appleIcon("57x57"),
    "%PWA_APPLE_ICON_60%": appleIcon("60x60"),
    "%PWA_APPLE_ICON_72%": appleIcon("72x72"),
    "%PWA_APPLE_ICON_120%": appleIcon("120x120"),
    "%PWA_APPLE_ICON_144%": appleIcon("144x144"),
    "%PWA_APPLE_ICON_180%": appleIcon("180x180"),
    "%PWA_BROWSER_ICON%": branding.browserIcon,
    "%PWA_MS_TILE_COLOR%": branding.msTileColor,
    "%PWA_MS_TILE_IMAGE%": branding.msTileImage,
    "%PWA_THEME_COLOR_LIGHT%": branding.htmlThemeColorLight,
    "%PWA_THEME_COLOR_DARK%": branding.htmlThemeColorDark,
    "%PWA_APP_THEME_COLOR_LIGHT%": branding.appThemeColorLight,
    "%PWA_APP_THEME_COLOR_DARK%": branding.appThemeColorDark,
  };

  return {
    name: "green-goods-pwa-html-metadata",
    transformIndexHtml(html) {
      let transformedHtml = html;
      for (const [token, value] of Object.entries(replacements)) {
        transformedHtml = transformedHtml.split(token).join(value);
      }
      return transformedHtml;
    },
  };
}

export default defineConfig(async ({ command, mode }): Promise<UserConfig> => {
  const rootDir = resolve(__dirname, "../../");
  // Resolve .env from monorepo root even when this package script runs with a package cwd.
  process.chdir(rootDir);

  // Load .env from monorepo root (all keys, regardless of VITE_ prefix) into process.env
  // so vite.config.ts can read VITE_* and SKIP_* values directly.
  const rootEnv = loadEnv(mode, rootDir, "");
  for (const [key, value] of Object.entries(rootEnv)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }

  const watch = resolveViteWatchOptions(process.env);
  if (command === "serve") {
    const polling = watch.usePolling === true;
    console.info(
      `[vite-watch] checkout=${rootDir} clientRoot=${__dirname} ` +
        `watcher=${polling ? "polling" : "native"} polling=${polling} ` +
        `interval=${polling ? `${watch.interval}ms` : "n/a"}`
    );
  }

  // Use relative paths for IPFS builds
  const isIPFSBuild = process.env.VITE_USE_HASH_ROUTER === "true";
  const pwaRouting = createPwaRoutingConfig(isIPFSBuild);
  const appVersion = resolveAppVersion();
  const shortAppVersion = appVersion.slice(0, 12);
  const versionedUrl = (url: string) =>
    shortAppVersion && shortAppVersion !== "dev"
      ? `${url}${url.includes("?") ? "&" : "?"}gg_v=${encodeURIComponent(shortAppVersion)}`
      : url;
  const pwaStartUrl = versionedUrl(pwaRouting.startUrl);
  const pwaBranding = createPwaManifestBranding(resolvePwaManifestFlavor(process.env));

  // Skip mkcert in devcontainer, CI, or when SKIP_MKCERT is set
  // SKIP_MKCERT is useful when sudo is broken (e.g., "you do not exist in passwd database")
  const isDevContainer = process.env.DEVCONTAINER === "true";
  const isCI = process.env.CI === "true";
  const skipMkcert = process.env.SKIP_MKCERT === "true";
  const nodeEnv = command === "build" ? "production" : "development";
  const sentryAuthToken = envValue("SENTRY_AUTH_TOKEN");
  const shouldUploadSentrySourceMaps = command === "build" && Boolean(sentryAuthToken);
  // The PostHog upload lane (scripts/ops/upload-sourcemaps.js) sets
  // GG_ENABLE_SOURCEMAPS so a production build emits maps for server-side upload
  // even when Sentry is not configured — that is the current production path.
  // Staging Vercel builds upload the emitted maps in place. Sentry builds also emit
  // maps for their existing upload whenever configured.
  const posthogSourceMaps = stagingPostHogSourceMaps(
    command,
    rootDir,
    "client",
    appVersion,
    shouldUploadSentrySourceMaps
  );
  const requestedSourceMaps = process.env.GG_ENABLE_SOURCEMAPS === "true";
  const enableSourceMaps =
    command === "build" &&
    (requestedSourceMaps || shouldUploadSentrySourceMaps || Boolean(posthogSourceMaps));
  const sentryDsn = resolveClientSentryDsn();
  const sentryEnvironment = resolveSentryEnvironment(mode);
  // The PWA flavor and the Sentry environment above are the last readers of Vercel's
  // VITE_-prefixed copies. Vite collects what it exposes after this function returns.
  dropVercelFrameworkVariables(process.env);
  if (command === "build") {
    assertEnvParity({
      app: "client",
      env: process.env,
      schemaPath: resolve(rootDir, "env.schema"),
    });
    assertSentryDsnResolvable({ app: "client", sentryDsn, env: process.env });
  }
  // After the parity check, which would warn about the keys it empties: alpha sends no
  // product analytics.
  clearAlphaAnalyticsKeys(process.env);
  const sentryRelease = `green-goods-client@${shortAppVersion}`;
  const indexerProxyTarget =
    process.env.VITE_ENVIO_INDEXER_URL?.trim() || "http://localhost:3006/v1/graphql";
  if (command === "build") {
    process.env.NODE_ENV = "production";
  }

  // Dev-only plugin: serves tunnel URL at /__dev/tunnel for the landing page QR code
  function devTunnelPlugin(): Plugin {
    const tunnelUrlFile = resolve(rootDir, ".tunnel-url");
    return {
      name: "dev-tunnel",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== "/__dev/tunnel") return next();

          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");

          try {
            if (!existsSync(tunnelUrlFile)) {
              res.end(JSON.stringify({ url: null }));
              return;
            }
            const url = readFileSync(tunnelUrlFile, "utf-8").trim();
            res.end(JSON.stringify({ url: url || null }));
          } catch {
            res.end(JSON.stringify({ url: null }));
          }
        });
      },
    };
  }

  const tunnelHmr = resolveTunnelHmrConfig(rootDir);
  const iconLeaves = createIconLeaves(CLIENT_STARTUP_ROOTS.map((path) => resolve(__dirname, path)));

  const plugins = [
    posthogSourceMaps,
    devTunnelPlugin(),
    pwaHtmlMetadataPlugin(pwaBranding),
    // The page shell paints each static page's real hero before the app loads.
    createBootHeroCopyPlugin(),
    // Below the browser minimum the installed App and the reporting pages show an update screen.
    browserMinimumGatePlugin({
      surface: "client",
      logo: `${pwaRouting.assetBasePath}icon.png`,
      posthogKey: process.env.VITE_POSTHOG_KEY,
    }),
    // Only use mkcert for HTTPS when not in devcontainer, CI, or explicitly skipped
    ...(isDevContainer || isCI || skipMkcert ? [] : [mkcert()]),
    tailwindcss(),
    // React Compiler: Automatically optimizes components with memoization
    // Eliminates need for manual useMemo/useCallback in most cases
    // @see https://react.dev/learn/react-compiler
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    createPublicSocialPreviewPlugin(isIPFSBuild),
    createPublicLocalesPlugin(),
    createLocaleCataloguesPlugin(),
    createPwaShellAssetsPlugin(),
    createChainImportsPlugin(),
    iconLeaves.plugin,
    VitePWA({
      includeAssets: [
        ...pwaBranding.includeAssets,
        "images/avatar.png",
        "fonts/pwa.css",
        "fonts/jakarta-*.woff2",
      ],
      injectRegister: false,
      registerType: "prompt",
      // The worker is TypeScript in src/sw, bundled by Vite with the precache
      // manifest injected; Workbox behaviour lives in that source, not here.
      strategies: "injectManifest",
      srcDir: "src/sw",
      filename: "sw.ts",
      injectManifest: {
        rollupFormat: "iife",
        // The plugin's default is build.target; naming the same list keeps a plugin
        // upgrade from moving the worker off the supported minimum.
        target: [...SUPPORTED_BROWSER_TARGETS],
        minify: nodeEnv === "production",
        sourcemap: false,
        // Build-time VITE_ flags come from the same env files.
        envOptions: { envDir: rootDir, envPrefix: ["VITE_"] },
        maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
        // No JavaScript is precached here: the worker installs it from the
        // shell tiers listed in pwa-shell-assets.json.
        globPatterns: ["index.html", "assets/*.css", "pwa-shell-assets.json"],
        globIgnores: [
          "**/*.map",
          "social/**",
          "social-*.png",
          "actions/index.html",
          "cookies/index.html",
          "fund/index.html",
          "gardens/index.html",
          "glossary/index.html",
          "impact/index.html",
          "landing/index.html",
        ],
      },
      manifest: {
        id: pwaBranding.manifestId,
        name: pwaBranding.name,
        short_name: pwaBranding.shortName,
        ...(pwaBranding.description ? { description: pwaBranding.description } : {}),
        // Window Controls Overlay: Native desktop app feel (removes browser titlebar)
        // Falls back to standalone on mobile or unsupported browsers
        display_override: ["window-controls-overlay", "standalone"],
        icons: pwaBranding.manifestIcons,
        start_url: pwaStartUrl,
        scope: pwaRouting.manifestScope,
        launch_handler: {
          client_mode: "navigate-existing",
        },
        related_applications: [
          {
            platform: "webapp",
            url: pwaRouting.relatedApplicationManifestUrl,
          },
        ],
        share_target: {
          action: "/home/share",
          method: "POST",
          enctype: "multipart/form-data",
          params: {
            title: "title",
            text: "text",
            url: "url",
            files: [
              {
                name: "images",
                accept: [
                  "image/jpeg",
                  "image/png",
                  "image/webp",
                  "image/heic",
                  "image/heif",
                  ".heic",
                  ".heif",
                ],
              },
            ],
          },
        },
        display: "standalone",
        orientation: "portrait-primary",
        theme_color: pwaBranding.themeColor,
        background_color: pwaBranding.backgroundColor,
        shortcuts: [
          {
            name: "Home",
            description: "View Gardens",
            url: pwaRouting.shortcutUrl(APP_ROUTES.home),
            icons: [{ src: pwaBranding.shortcutIcon, sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Garden",
            description: "Upload your work",
            url: pwaRouting.shortcutUrl(APP_ROUTES.garden),
            icons: [{ src: pwaBranding.shortcutIcon, sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Profile",
            description: "View your profile",
            url: pwaRouting.shortcutUrl(APP_ROUTES.profile),
            icons: [{ src: pwaBranding.shortcutIcon, sizes: "192x192", type: "image/png" }],
          },
        ],
        categories: [],
      },
      // The dev worker is served as a module from /dev-sw.js?dev-sw with only
      // the entry document precached; main.tsx registers that URL in dev.
      devOptions: {
        enabled: process.env.VITE_ENABLE_SW_DEV === "true",
        type: "module",
        navigateFallback: "index.html",
      },
    }),
    ...(shouldUploadSentrySourceMaps
      ? [
          ...sentryVitePlugin({
            authToken: sentryAuthToken,
            errorHandler(error) {
              throw error;
            },
            org: process.env.SENTRY_ORG || "greenpill",
            project:
              process.env.SENTRY_CLIENT_PROJECT ||
              process.env.SENTRY_PROJECT ||
              "green-goods-client",
            release: {
              name: sentryRelease,
            },
            sourcemaps: {
              filesToDeleteAfterUpload: [resolve(__dirname, "dist/**/*.map")],
            },
            telemetry: false,
          }),
          deleteSentrySourceMapsPlugin(resolve(__dirname, "dist")),
        ]
      : []),
  ];

  return {
    root: __dirname,
    base: pwaRouting.assetBasePath,
    envDir: rootDir,
    envPrefix: ["VITE_", "SKIP_"],
    build: {
      // The supported minimum, named so a Vite upgrade cannot move it; the CSS target follows it.
      target: [...SUPPORTED_BROWSER_TARGETS],
      // 'hidden' emits .map files for server-side upload (PostHog / Sentry) but
      // omits the sourceMappingURL comment, so the maps are never referenced from
      // — or served to — browsers. The upload lane deletes them after upload.
      sourcemap: enableSourceMaps ? "hidden" : false,
      chunkSizeWarningLimit: 2000,
      manifest: true,
      rolldownOptions: {
        treeshake: {
          // AppKit's React barrel re-exports unused Lit button wrappers. Their
          // module only creates those wrappers, but its imports register the
          // entire modal UI eagerly. Keep that UI on AppKit's dynamic path when
          // none of the wrapper exports are used by the client.
          moduleSideEffects: [
            {
              test: /[\\/]@reown[\\/]appkit[\\/]dist[\\/]esm[\\/]src[\\/]library[\\/]react[\\/]components\.js$/,
              sideEffects: false,
            },
            // Attestation encoding uses only SchemaEncoder. The SDK and generated contracts
            // declare classes, ABIs and constants; importing their barrels must not retain
            // unused clients, decorated methods and contract factories in the offline shell.
            {
              test: /[\\/]node_modules[\\/]@ethereum-attestation-service[\\/](?:eas-sdk|eas-contracts)[\\/]/,
              sideEffects: false,
            },
            // The commitment-pooling barrels and the client's promise-row and card barrels
            // only re-export. Startup reads a few pooling helpers and rows through them;
            // without this, every module behind them joined the installed startup budget,
            // so code only the promise page uses loaded at startup. Keep these barrels free
            // of side effects.
            {
              test: /[\\/]packages[\\/](?:shared[\\/]src[\\/](?:hooks[\\/]|modules[\\/])?commitment-pooling|client[\\/]src[\\/]components[\\/](?:Cards|Features[\\/]Commitments))[\\/]index\.ts$/,
              sideEffects: false,
            },
            // The pooling read modules declare GraphQL documents, ABI fragments and mappers,
            // and run nothing at import time. One hook module on the startup path imports a
            // reader for every pooling screen through `modules/commitment-pooling/data`, and
            // Rolldown cannot tell a document declaration from an effect, so without this the
            // settlement, funding, credit and voucher readers stayed in the installed startup
            // budget for screens that never read them.
            {
              test: /[\\/]packages[\\/]shared[\\/]src[\\/]modules[\\/]commitment-pooling[\\/](?:data-[^\\/]+|service-access-[^\\/]+|settlement)\.ts$/,
              sideEffects: false,
            },
          ],
        },
        output: {
          // Keep lazy chunk URLs opaque, as admin does. Privacy filters block a
          // site's own files by name under Brave's Aggressive blocking and in
          // uBlock Origin: EasyPrivacy's `/analytics-events-` rule blocks the
          // chunk every auth-importing lazy route loads, and the browser reports
          // that against the route's chunk. Keep the `-<hash>` suffix: the worker
          // reuses an unchanged shell file only when its name is content-addressed.
          // scripts/check-pwa-precache-budget.mjs fails a build that drifts and
          // expects exactly this 8-character hash.
          chunkFileNames: "assets/chunk-[hash:8].js",
          codeSplitting: {
            groups: [
              // Keep Vite's dynamic-import helper neutral. If it is assigned to a feature
              // vendor chunk, every lazy import accidentally preloads that whole feature.
              { name: "vite-runtime", test: CLIENT_VITE_RUNTIME_MODULES, priority: 50 },
              { name: "vendor-react", test: CLIENT_REACT_MODULES, priority: 40 },
              { name: "vendor-query", test: CLIENT_QUERY_MODULES, priority: 30 },
              // The website's responsive hook must not fetch the PWA sheet that uses it.
              {
                name: "responsive-hook",
                test: /\/packages\/shared\/src\/hooks\/ui\/useMediaQuery\.ts$/,
                priority: 45,
                includeDependenciesRecursively: false,
              },
              // The entry loads its error reporting before any route. A route that reaches only
              // part of it, as the reporting pages reach the categories, must not split it into
              // one more file the page preloads. Keep its recovery state and worker protocol
              // together too: the preload-error handler reaches both before any route loads.
              // The external-error rules and the telemetry context (PRD-1560) are reached from
              // here and from the lazy Sentry and PostHog loaders, so they stay in this file.
              {
                name: "error-reporting",
                test: /\/packages\/shared\/src\/(?:modules\/app\/(?:error-(?:breadcrumbs|categories|events)|cache-recovery|service-worker-protocol|external-errors|telemetry-context)|public-contracts\/telemetry-segmentation)\.ts$/,
                priority: 45,
                includeDependenciesRecursively: false,
              },
              // Public read paths use viem without needing Reown/Wagmi UI.
              {
                name: "vendor-viem",
                test: CLIENT_VIEM_MODULES,
                priority: 25,
                entriesAware: true,
                includeDependenciesRecursively: false,
              },
              // Group by actual consumers so offline routes do not inherit the
              // SDK's online-only modal and connector dependencies.
              {
                name: "vendor-wallet",
                test: CLIENT_WALLET_MODULES,
                priority: 20,
                entriesAware: true,
              },
              // One module per icon (vite/icon-leaves.ts); the startup screens' icons share a chunk.
              iconLeaves.startupChunkGroup,
              { name: "vendor-posthog", test: CLIENT_POSTHOG_MODULES, priority: 10 },
              { name: "vendor-sentry", test: CLIENT_SENTRY_MODULES, priority: 10 },
            ],
          },
          strictExecutionOrder: true,
        },
      },
    },
    define: {
      "import.meta.env.DEV": JSON.stringify(nodeEnv !== "production"),
      "import.meta.env.PROD": JSON.stringify(nodeEnv === "production"),
      "import.meta.env.VITE_APP_VERSION": JSON.stringify(shortAppVersion),
      "import.meta.env.VITE_SENTRY_CLIENT_DSN": JSON.stringify(sentryDsn ?? ""),
      "import.meta.env.VITE_SENTRY_ENVIRONMENT": JSON.stringify(sentryEnvironment),
      ...telemetryBuildDefines({ surface: "app", release: sentryRelease }),
      "process.env.NODE_ENV": JSON.stringify(nodeEnv),
    },
    oxc: {
      jsx: {
        development: command !== "build",
      },
    },
    plugins,
    // Deduplicate React, PostHog, and Sentry to prevent multiple instances
    resolve: {
      dedupe: ["react", "react-dom", "posthog-js", "@sentry/react"],
      alias: {
        "@": resolve(__dirname, "./src"),
        "@green-goods/shared/sentry": resolve(__dirname, "../shared/src/modules/app/sentry.ts"),
        "@green-goods/shared/service-worker": resolve(
          __dirname,
          "../shared/src/modules/app/service-worker-registration.ts"
        ),
        "@green-goods/shared/commitment-pooling/demo-mode": resolve(
          __dirname,
          "../shared/src/modules/commitment-pooling/demo/demo-mode.ts"
        ),
        "@green-goods/shared/commitment-pooling": resolve(
          __dirname,
          "../shared/src/commitment-pooling"
        ),
        "@green-goods/shared/public": resolve(
          __dirname,
          "../shared/src/hooks/public/publicSurfaceState.ts"
        ),
        "@green-goods/shared": resolve(__dirname, "../shared/src"),
        "@green-goods/shared/components": resolve(__dirname, "../shared/src/components"),
        "@green-goods/shared/hooks": resolve(__dirname, "../shared/src/hooks"),
        "@green-goods/shared/providers": resolve(__dirname, "../shared/src/providers"),
        "@green-goods/shared/public-contracts": resolve(
          __dirname,
          "../shared/src/public-contracts"
        ),
        "@green-goods/shared/modules": resolve(__dirname, "../shared/src/modules"),
        "@green-goods/shared/utils": resolve(__dirname, "../shared/src/utils"),
        "@green-goods/shared/config": resolve(__dirname, "../shared/src/config"),
        "@green-goods/shared/types": resolve(__dirname, "../shared/src/types"),
        "@green-goods/shared/stores": resolve(__dirname, "../shared/src/stores"),
        "@green-goods/shared/mocks": resolve(__dirname, "../shared/src/mocks"),
        "@green-goods/shared/i18n": resolve(__dirname, "../shared/src/i18n"),
        "@green-goods/shared/workflows": resolve(__dirname, "../shared/src/workflows"),
        "@green-goods/shared/constants": resolve(__dirname, "../shared/src/constants"),
        "@green-goods/contracts/deployments": resolve(__dirname, "../contracts/deployments"),
        "@green-goods/contracts/abis": resolve(__dirname, "../contracts/abis"),
      },
      // Add conditions for proper module resolution on Vercel
      conditions: [nodeEnv, "import", "module", "browser", "default"],
    },
    // Optimize dependency pre-bundling
    optimizeDeps: {
      // `@green-goods/shared` is excluded (served as source for HMR), so Vite's
      // startup scanner never crawls its bare imports. Pre-bundle shared's
      // runtime dep surface up front — otherwise a cold cache discovers these
      // at request time and broadcasts "optimized dependencies changed.
      // reloading", a full-page reload that kills in-flight lazy-route
      // navigation, and in a browser run takes the page from every other
      // case on the server. Keep in sync with packages/admin/vite.config.ts.
      // To check after adding a bare import to shared: delete
      // node_modules/.vite, start the server with DEBUG=vite:deps and load
      // the routes; "new dependencies found" names what this list lacks.
      include: [
        "@hookform/resolvers/zod",
        "react",
        "react-dom",
        "react-hook-form",
        "zod",
        "posthog-js",
        "@sentry/react",
        // ── @green-goods/shared runtime surface ──
        "@ethereum-attestation-service/eas-sdk",
        // Vite 8 resolves dependencies installed only under the linked shared
        // package through its `>` include syntax.
        "@green-goods/shared > @hypercerts-org/contracts",
        "@green-goods/shared > @hypercerts-org/marketplace-sdk",
        "@green-goods/shared > @hypercerts-org/sdk",
        "@green-goods/shared > @openfort/openfort-js",
        "@green-goods/shared > @openfort/react",
        "@green-goods/shared > @openfort/react/wagmi",
        "@green-goods/shared > @radix-ui/react-popover",
        "@radix-ui/react-select",
        "@green-goods/shared > @reown/appkit-adapter-wagmi",
        "@reown/appkit/react",
        "@green-goods/shared > @tanstack/query-persist-client-core",
        "@green-goods/shared > @use-gesture/react",
        "@green-goods/shared > @wagmi/core",
        "@green-goods/shared > @xstate/react",
        "@green-goods/shared > @zerodev/permissions",
        "@green-goods/shared > @zerodev/permissions/policies",
        "@green-goods/shared > @zerodev/permissions/signers",
        "@green-goods/shared > @zerodev/sdk",
        "@green-goods/shared > @zerodev/sdk/constants",
        "@green-goods/shared > browser-image-compression",
        "@green-goods/shared > clsx",
        "@green-goods/shared > dexie",
        "ethers",
        "gql.tada",
        "@green-goods/shared > graphql-request",
        "@green-goods/shared > heic-to/csp",
        "idb",
        "idb-keyval",
        "multiformats/cid",
        "@green-goods/shared > permissionless",
        "@green-goods/shared > qrcode.react",
        "@green-goods/shared > permissionless/accounts",
        "@green-goods/shared > permissionless/clients/passkeyServer",
        "@green-goods/shared > permissionless/clients/pimlico",
        "@green-goods/shared > react-day-picker",
        "react-hot-toast",
        "@green-goods/shared > react-select",
        "tailwind-merge",
        "tailwind-variants",
        "viem/account-abstraction",
        "viem/accounts",
        "viem/chains",
        "@green-goods/shared > xstate",
        "zustand",
        "zustand/middleware",
        "zustand/react/shallow",
        // ── @green-goods/shared imports the startup scan misses (checked by vite/prebundle.test.ts) ──
        "@radix-ui/react-dialog",
        "@remixicon/react",
        "@tanstack/react-query",
        "@green-goods/shared > @wagmi/core/query",
        "@green-goods/shared > permissionless/actions/passkeyServer",
        "@green-goods/shared > permissionless/utils",
        "react-intl",
        "react-router-dom",
        "viem",
        "viem/actions",
        "wagmi",
        "wagmi/actions",
        "wagmi/connectors",
        // ── the service worker (src/sw/sw.ts) ──
        // It is not reached from index.html, so the scan misses its imports too. A page that
        // registers the dev worker, as the browser suite's do, asks for them at request time.
        "workbox-background-sync",
        "workbox-cacheable-response",
        "workbox-expiration",
        "workbox-precaching",
        "workbox-routing",
        "workbox-strategies",
      ],
      // Exclude local packages and ESM-only packages
      exclude: ["@green-goods/shared"],
    },
    server: {
      port: 3001,
      strictPort: true,
      host: true,
      open: false,
      // cloudflared quick tunnels change hostname each run; allow remote Host headers in dev.
      allowedHosts: tunnelHmr ? true : undefined,
      hmr: tunnelHmr ? { overlay: true, ...tunnelHmr } : { overlay: true },
      watch,
      proxy: {
        // Reporting ceremony API, as the Vercel rewrite serves it in production. Locally it
        // reaches the loopback reporting driver (packages/agent reporting:driver), or, with
        // REPORTING_AGENT_URL set, a running Agent, which serves the API under /messaging.
        "/api/messaging": process.env.REPORTING_AGENT_URL
          ? {
              target: process.env.REPORTING_AGENT_URL,
              changeOrigin: false,
              rewrite: (path) => path.replace(/^\/api\/messaging/, "/messaging"),
            }
          : {
              target: process.env.REPORTING_DRIVER_URL || "http://127.0.0.1:8787",
              changeOrigin: false,
            },
        "/api/graphql": {
          target: indexerProxyTarget,
          changeOrigin: true,
          secure: false,
          rewrite: (path) => path.replace(/^\/api\/graphql/, ""),
        },
      },
    },
  };
});
