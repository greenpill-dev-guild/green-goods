import type { KnipConfig } from "knip";

const config: KnipConfig = {
  workspaces: {
    ".": {
      // Scripts are entry points at every depth: their durable callers are
      // shell scripts, CI workflow steps, .mcp.json, and Claude skills, none
      // of which knip can resolve. Script deadness is gated by the
      // durable-caller rule in CLAUDE.md § Scripts plus the required
      // scripts/README.md entry, not by import analysis.
      entry: [
        "scripts/**/*.{ts,js,mjs,cjs}",
        "playwright.config.ts",
        // The production QA suites keep their own Playwright configs, run on the QA machines
        // by the runner's approved suites and the Automated QA runbook, never imported.
        "tests/installed-pwa/playwright.config.ts",
        "tests/production-qa/playwright.config.ts",
        "tests/production-qa/playwright.writes.config.ts",
        // Its write cases, which that config selects by name (knip reads only playwright.config.*).
        "tests/production-qa/*.writes.ts",
        "tests/production-qa/playwright.lane-c.config.ts",
        "tests/production-qa/*.lane-c.ts",
        "tests/production-qa/playwright.controlled.config.ts",
        "tests/production-qa/*.controlled.ts",
        "tests/production-qa/playwright.withdrawal.config.ts",
        "tests/production-qa/vault.withdrawal.ts",
        // The suite's injected-state registries and request handlers, which qa-test.ts loads by
        // file and export name (tests/fixtures/qa-registries.ts), never by an import knip can see.
        "tests/production-qa/qa-scenarios*.ts",
        "tests/fixtures/qa-injection-*.ts",
      ],
      // PM2 loads ecosystem.config.cjs directly. Disable Knip's PM2 plugin so
      // dead-code analysis never executes that config's root-env bootstrap.
      pm2: false,
      ignore: [
        // PM2 remains this external config's durable caller; the disabled plugin
        // above keeps Knip from executing it during analysis.
        "ecosystem.config.cjs",
        // Ambient type declarations for env-parity.mjs, which both Vite configs
        // import. Consumed by tsc, never by a runtime import.
        "scripts/lib/env-parity.d.mts",
      ],
      ignoreDependencies: [
        // PM2 runtime dependency
        "pm2",
        // Invoked as CLI binaries from package.json scripts or shell scripts,
        // never imported: upload-sourcemaps.js, agentic:guidance,
        // per-package `lint`, and scripts/dev/open-urls.sh respectively.
        "@posthog/cli",
        "modern-web-guidance",
        "oxlint",
        "wait-port",
        // Imported by packages/client/vite.config.ts but declared here, so the
        // importer and the declaration sit in different workspaces.
        "vite-plugin-mkcert",
        // Pinned for version alignment with the tools that resolve them:
        // graphql arrives through gql.tada, lighthouse through @lhci/cli.
        "graphql",
        "lighthouse",
      ],
    },
    "packages/shared": {
      ignore: [
        // Passed to vitest as `--config` by scripts/dev/run-storybook-vitest-ci.mjs
        "vitest.storybook.config.ts",
        // Manually invoked by the Commitment Pooling walk's capture instructions (closed plan hub,
        // in Git history at 2ab7d3cab: .plans/active/commitment-pooling/commitment-walk-artifact.build.ts).
        ".storybook/capture-admin-stories.mjs",
      ],
      entry: [
        "src/index.ts",
        "src/commitment-pooling/index.ts",
        "src/components/index.ts",
        "src/ontology/index.ts",
        "src/hooks/index.ts",
        "src/modules/index.ts",
        "src/providers/index.ts",
        "src/stores/index.ts",
        "src/types/index.ts",
        "src/__mocks__/index.ts",
        "src/__mocks__/browser/index.ts",
        ".storybook/main.ts",
        ".storybook/preview.ts",
        // The browser loads these two; the fixture's Vite plugin copies them into alpha builds.
        "fixtures/grove-c0b/{fixture,offline}.js",
      ],
    },
    "packages/client": {
      // VitePWA bundles the worker from src/sw/sw.ts; no import graph reaches it.
      entry: ["src/main.tsx", "src/sw/sw.ts"],
      ignore: [
        // Staged card on-ramp for vault crowdfunding — deliberately not wired
        // into the live (wallet-only) checkout until card funding ships. Each
        // file documents the park and its unpark condition in its header.
        // Listed here so dead-code sweeps stop re-reporting a deliberate park.
        "src/components/Public/VaultCardEndowFlow.tsx",
        "src/components/Public/VaultCardPaymentPanel.tsx",
        "src/components/Public/VaultCardWalletManage.calls.ts",
        "src/components/Public/VaultCardWalletManage.tsx",
      ],
      ignoreDependencies: [
        // Card on-ramp SDK — only consumed by the staged card flow above
        "thirdweb",
        // Declared in packages/shared, resolved here through workspace hoisting
        "@storybook/react",
        "storybook",
      ],
    },
    "packages/admin": {
      entry: ["src/main.tsx"],
      ignoreDependencies: [
        // Declared in packages/shared, resolved here through workspace hoisting
        "@storybook/react",
        "storybook",
      ],
    },
    "packages/extension": {
      // WXT discovers entrypoints by convention; the g0 rig is run by hand from the package
      // (`bun run --cwd packages/extension g0`), never imported.
      entry: ["entrypoints/**/*.{ts,tsx}", "wxt.config.ts", "g0/*.mjs"],
      ignoreDependencies: [
        // Transitive companions Pi Durable requires at matching versions (prototype decision 17).
        "@earendil-works/chord",
        "@earendil-works/pi-ai",
      ],
    },
    "packages/qa": {
      // The build script and the Vercel function are both entry points reached
      // by platform convention (vercel.json buildCommand, the api/ directory),
      // never by an import from elsewhere in the monorepo.
      entry: ["build.mjs", "dev.mjs", "api/*.ts"],
    },
    "packages/agent": {
      entry: ["src/index.ts"],
      ignore: [
        // Types for chat-copy.mjs, which the copy tests import. Consumed by tsc, never by a
        // runtime import.
        "scripts/chat-copy.d.mts",
      ],
      ignoreDependencies: [
        // Referenced as a pino transport `target` string in services/logger.ts,
        // which is resolved at runtime rather than imported.
        "pino-pretty",
      ],
    },
    "packages/indexer": {
      entry: [
        "src/EventHandlers.ts",
        "src/handlers/*.ts",
      ],
      ignoreDependencies: [
        // Envio runtime provides these
        "generated",
      ],
    },
    "packages/contracts": {
      // Solidity-only package — no TypeScript entry points
      // Deploy/test/upgrade scripts are standalone
      entry: [
        "script/*.{ts,mjs}",
        "script/utils/*.{ts,mjs}",
        // Run by path from script/cli/operations.mjs.
        "script/deploy/conviction-sync.ts",
        "script/deploy/steward-safe-execution.ts",
        "script/deploy/voucher-golive-endpoints.ts",
      ],
      ignoreDependencies: [
        // Consumed by Solidity through remappings.txt, which TS analysis
        // cannot resolve. Verify against remappings.txt before removing any.
        "@chainlink/contracts-ccip",
        "@ethereum-attestation-service/eas-contracts",
        "@openzeppelin/contracts-5.0.2",
        "@openzeppelin/contracts-upgradeable",
      ],
    },
    docs: {
      // Docusaurus site — skip TS analysis
      entry: ["src/**/*.{ts,tsx}"],
      ignoreDependencies: [
        // Re-exported by @docusaurus/preset-classic, not declared directly
        "@docusaurus/plugin-content-docs",
      ],
    },
  },
  ignore: [
    // Plan hubs are sanctioned scratch space, not shipped source
    ".plans/**",
    // Foundry git submodules
    "packages/contracts/lib/**",
    // Build outputs
    "packages/*/dist/**",
    "packages/contracts/.generated/**",
    "packages/contracts/out/**",
    // Envio generated code
    "packages/indexer/generated/**",
    // Contract deployment artifacts (consumed as JSON imports, not TS)
    "packages/contracts/deployments/**",
  ],
  ignoreDependencies: [
    // Biome handles formatting/linting (invoked via CLI, not imported)
    "@biomejs/biome",
  ],
};

export default config;
