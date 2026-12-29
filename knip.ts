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
      ignoreFiles: [
        // Types for browser-support.mjs, which both Vite configs and the client's
        // browserMinimumGate test import. Consumed by tsc, never by a runtime import.
        "scripts/lib/browser-support.d.mts",
      ],
      // Programs from outside npm, each checked for before use: forge (Foundry, in
      // check-foundry-version.mjs), anvil (Foundry, in tests/fixtures/anvil-fork.ts), op (the
      // 1Password CLI, in env-sync.js), cloudflared (in tunnel.js), jq (the hook tests' optional
      // filter) and mise (the toolchain manager brave-devtools.mjs asks for node).
      ignoreBinaries: ["forge", "anvil", "op", "cloudflared", "jq", "mise"],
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
        // Run by path, never imported: scripts/dev/browser.js runs node_modules/@lhci/cli/src/cli.js
        // and scripts/dev/test.js runs node_modules/.bin/turbo for `bun run test --cache`.
        "@lhci/cli",
        "turbo",
        // Its `design.md lint` binary is a command in scripts/data/validation-policy.json.
        "@google/design.md",
        // scripts/docs/mermaid-parse.test.mjs resolves the docs site's own copy through
        // @docusaurus/theme-mermaid on purpose, so the parse matches the published page.
        "mermaid",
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
      // VitePWA bundles the worker from src/sw/sw.ts; no import graph reaches it. The
      // check:pwa-precache script runs the precache budget by path in every client build.
      entry: ["src/main.tsx", "src/sw/sw.ts", "scripts/check-pwa-precache-budget.mjs"],
      ignoreFiles: [
        // Compile-only address contract: tsconfig.app.json includes it, runtime code never imports it.
        "src/config/address.typecheck.ts",
      ],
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
      ignoreFiles: [
        // Compile-only address contract: tsconfig.app.json includes it, runtime code never imports it.
        "src/components/Hypercerts/address.typecheck.ts",
      ],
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
      // scripts/dev/package-commands.mjs runs scripts/run-coverage.mjs by path for `test --coverage`.
      entry: ["src/index.ts", "scripts/run-coverage.mjs"],
      // The audio test runs the real ffmpeg and ffprobe only where they are installed.
      ignoreBinaries: ["ffmpeg"],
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
        // scripts/dev/package-commands.mjs runs it for `test --coverage`; .c8rc.json configures it.
        "c8",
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
        "script/deploy/clc-release.ts",
        "script/deploy/hats-delegation-release.ts",
        "script/deploy/live-pilot-package.ts",
        "script/deploy/single-attestation-policy.ts",
        "script/deploy/source-upgrade-release.ts",
        "script/deploy/steward-safe-release.ts",
        "script/settlement/dual-chain-courier.ts",
        "script/cli/open-minting.mjs",
        "script/cli/read-cache.mjs",
        // Its settlement table runs these as `script/deploy/${handler}.ts`.
        "script/deploy/garden-account-relay.ts",
        "script/deploy/garden-roles.ts",
        "script/deploy/garden-routes.ts",
        "script/deploy/garden-safe-owners.ts",
        // script/utils/package-commands.mjs passes every script/cli/*.node-check.mjs to `node --test`.
        "script/cli/*.node-check.mjs",
      ],
      ignoreFiles: [
        // Types for the .mjs files beside them, which TypeScript scripts and tests import
        // (cli/execute.mjs, cli/operations.mjs, utils/fork-shards.mjs, utils/package-commands.mjs).
        // Consumed by tsc, never by a runtime import.
        "script/cli/execute.d.mts",
        "script/cli/operations.d.mts",
        "script/utils/fork-shards.d.mts",
        "script/utils/package-commands.d.mts",
      ],
      // Foundry's programs, installed by foundryup rather than npm. dual-chain-courier.ts respawns
      // itself as `bun <its own path> worker`, and knip reads that subcommand as a program.
      ignoreBinaries: ["forge", "cast", "anvil", "worker"],
      // Scripts named relative to the package root, where they exist: spawned as `bun script/...`,
      // or asserted as such a command by operations.node-check.mjs. knip resolves the path from the
      // calling file's folder instead.
      ignoreUnresolved: [
        "script/deploy.ts",
        "script/deploy/live-pilot-package.ts",
        "script/release-verify.ts",
        "script/upgrade.ts",
        "script/utils/build-target.ts",
        "script/utils/envio-integration.ts",
      ],
      ignoreDependencies: [
        // Consumed by Solidity through remappings.txt, which TS analysis
        // cannot resolve. Verify against remappings.txt before removing any.
        "@chainlink/contracts-ccip",
        "@ethereum-attestation-service/eas-contracts",
        "@openzeppelin/contracts-5.0.2",
        "@openzeppelin/contracts-upgradeable",
        // Run by path (node_modules/solhint/solhint.js) from check-solhint-baseline.mjs and
        // script/utils/package-commands.mjs.
        "solhint",
      ],
    },
    docs: {
      // Docusaurus site: skip TS analysis. docs/vercel.json's buildCommand runs
      // scripts/vercel-build.mjs, and the tinacms CLI loads tina/config.ts by convention.
      entry: ["src/**/*.{ts,tsx}", "scripts/vercel-build.mjs", "tina/config.ts"],
      ignoreDependencies: [
        // Re-exported by @docusaurus/preset-classic, not declared directly
        "@docusaurus/plugin-content-docs",
        // Their binaries run through scripts/dev/node-cli.js in this package's scripts
        // (`docusaurus start|build`, `tinacms dev|build`), which knip cannot follow.
        "@docusaurus/core",
        "@tinacms/cli",
        // Loaded by @docusaurus/core because docusaurus.config.ts turns on future.v4.fasterByDefault.
        "@docusaurus/faster",
        // A theme alias @docusaurus/core provides to src/theme, not a package.
        "@docusaurus/ErrorBoundary",
        // tina/collections.test.ts resolves the copy @tinacms/graphql uses, on purpose.
        "@tinacms/mdx",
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
