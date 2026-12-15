import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function packageScopedAliasPlugin(adminSrc: string, clientSrc: string): Plugin {
  const adminRoot = resolve(adminSrc, "..");
  const clientRoot = resolve(clientSrc, "..");

  return {
    name: "storybook-test-package-scoped-alias",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!source.startsWith("@/") || !importer) return null;

      const relative = source.slice(2);
      let rewritten: string | null = null;

      if (importer.includes(adminRoot)) {
        rewritten = resolve(adminSrc, relative);
      } else if (importer.includes(clientRoot)) {
        rewritten = resolve(clientSrc, relative);
      }

      if (!rewritten) return null;

      const resolved = await this.resolve(rewritten, importer, { skipSelf: true });
      return resolved || null;
    },
  };
}

const adminSrc = resolve(__dirname, "../admin/src");
const clientSrc = resolve(__dirname, "../client/src");
const sharedSrc = resolve(__dirname, "src");
const contractsDir = resolve(__dirname, "../contracts");
const storybookTestPath = resolve(__dirname, "node_modules/storybook/dist/test/index.js");
const storybookBrowserOptimizerIncludes = [
  "@ethereum-attestation-service/eas-sdk",
  "@hookform/resolvers/zod",
  "@hypercerts-org/contracts",
  "@hypercerts-org/marketplace-sdk",
  "@hypercerts-org/sdk",
  "@radix-ui/react-dialog",
  "@radix-ui/react-popover",
  "@radix-ui/react-select",
  "@remixicon/react",
  "@tanstack/react-query",
  "@use-gesture/react",
  "@wagmi/core",
  "@xstate/react",
  "browser-image-compression",
  "clsx",
  "embla-carousel-react",
  "ethers",
  "gql.tada",
  "graphql-request",
  "idb",
  "idb-keyval",
  "permissionless",
  "permissionless/accounts",
  "permissionless/clients/pimlico",
  "posthog-js",
  "posthog-js/react",
  "react-day-picker",
  "react-hook-form",
  "react-hot-toast",
  "react-intl",
  "react-router-dom",
  "react-select",
  "tailwind-merge",
  "tailwind-variants",
  "viem",
  "viem/account-abstraction",
  "viem/chains",
  "wagmi",
  "wagmi/chains",
  "xstate",
  "zod",
  "zustand",
  "zustand/middleware",
  "zustand/react/shallow",
];

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          tailwindcss(),
          react({ jsxRuntime: "automatic" }),
          packageScopedAliasPlugin(adminSrc, clientSrc),
          storybookTest({
            configDir: resolve(__dirname, ".storybook"),
            storybookScript: "bun run storybook -- --no-open",
            tags: {
              include: ["storybook-ci"],
              exclude: ["visual-harness"],
            },
          }),
        ],
        optimizeDeps: { include: storybookBrowserOptimizerIncludes },
        resolve: {
          alias: {
            "@green-goods/shared/commitment-pooling": resolve(
              sharedSrc,
              "commitment-pooling",
            ),
            "@green-goods/shared/public": resolve(
              sharedSrc,
              "hooks/public/publicSurfaceState.ts",
            ),
            "@green-goods/shared": sharedSrc,
            "@green-goods/shared/components": resolve(sharedSrc, "components"),
            "@green-goods/shared/hooks": resolve(sharedSrc, "hooks"),
            "@green-goods/shared/providers": resolve(sharedSrc, "providers"),
            "@green-goods/shared/modules": resolve(sharedSrc, "modules"),
            "@green-goods/shared/utils": resolve(sharedSrc, "utils"),
            "@green-goods/shared/config": resolve(sharedSrc, "config"),
            "@green-goods/shared/types": resolve(sharedSrc, "types"),
            "@green-goods/shared/stores": resolve(sharedSrc, "stores"),
            "@green-goods/shared/mocks": resolve(sharedSrc, "mocks"),
            "@green-goods/shared/i18n": resolve(sharedSrc, "i18n"),
            "@green-goods/shared/workflows": resolve(sharedSrc, "workflows"),
            "@green-goods/shared/constants": resolve(sharedSrc, "constants"),
            "@green-goods/contracts/deployments": resolve(contractsDir, "deployments"),
            "@green-goods/contracts/abis": resolve(contractsDir, "abis"),
            "storybook/test": storybookTestPath,
          },
          dedupe: ["react", "react-dom"],
        },
        test: {
          name: "storybook",
          // CI keeps Vitest's limits (60 s to connect, 15 s a story), so a hang fails fast there. The dev
          // machine serves the module graph over the shared mount: on a cold cache its page took about
          // 130 s to connect, and a file's first story compiles its graph close to 15 s.
          ...(process.env.CI ? {} : { testTimeout: 60_000 }),
          browser: {
            enabled: true,
            provider: playwright({}),
            headless: true,
            instances: [{ browser: "chromium" }],
            ...(process.env.CI ? {} : { connectTimeout: 300_000 }),
          },
          isolate: false,
        },
      },
    ],
  },
});
