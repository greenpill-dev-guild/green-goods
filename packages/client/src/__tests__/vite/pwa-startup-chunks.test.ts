import { describe, expect, it } from "vitest";
import { createPwaStartupChunkGroup } from "../../../vite/pwa-startup-chunks";

describe("createPwaStartupChunkGroup", () => {
  const paths = {
    main: "/repo/packages/client/src/main.tsx",
    bootstrapPublic: "/repo/packages/client/src/bootstrapPublic.tsx",
    bootstrapPwa: "/repo/packages/client/src/bootstrapPwa.tsx",
    publicShell: "/repo/packages/client/src/routes/PublicShell.tsx",
    routes: "/repo/packages/client/src/config/routes.tsx",
    publicWallet: "/repo/packages/client/src/components/Public/PublicWalletRuntimeProviders.tsx",
    publicFund: "/repo/packages/client/src/views/Public/Fund.tsx",
    reporting: "/repo/packages/client/src/views/Public/AgentReporting/index.tsx",
    pwaRuntime: "/repo/packages/client/src/routes/PwaRuntime.tsx",
    walletRuntime: "/repo/packages/client/src/routes/WalletRuntimeProviders.tsx",
    sessionGate: "/repo/packages/client/src/routes/SessionGate.tsx",
    appShell: "/repo/packages/client/src/routes/AppShell.tsx",
    home: "/repo/packages/client/src/views/Home/index.tsx",
    login: "/repo/packages/client/src/views/Login/index.tsx",
    profile: "/repo/packages/client/src/views/Profile/index.tsx",
    sharedByAll: "/repo/packages/shared/src/utils/debug.ts",
    sharedWithReporting: "/repo/packages/shared/src/config/default-chain.ts",
    runtimeOnly: "/repo/packages/shared/src/providers/JobQueue.tsx",
    homeOnly: "/repo/packages/shared/src/hooks/garden/useGardenJournal.ts",
    poolingBarrel: "/repo/packages/shared/src/modules/commitment-pooling/index.ts",
    poolingDataBarrel: "/repo/packages/shared/src/modules/commitment-pooling/data.ts",
    voucherModule: "/repo/packages/shared/src/modules/commitment-pooling/service-access.ts",
    lazyBarrelSibling: "/repo/packages/shared/src/modules/commitment-pooling/settlement.ts",
    lazySettlementReader:
      "/repo/packages/shared/src/modules/commitment-pooling/data-gardener-settlement.ts",
    serviceWorkerReg: "/repo/packages/shared/src/modules/app/service-worker-registration.ts",
    posthogBrowser: "/repo/packages/shared/src/modules/app/posthog-browser.ts",
    sharedHomeAndLogin: "/repo/packages/shared/src/components/Branding/Logo.tsx",
    profileOnly: "/repo/packages/shared/src/views/profile-helper.ts",
    vendor: "/repo/node_modules/viem/index.js",
  };

  function makeGroup() {
    return createPwaStartupChunkGroup({
      runtimeRoots: [paths.pwaRuntime, paths.walletRuntime, paths.sessionGate],
      signedInRoots: [paths.appShell, paths.home],
      signedOutRoots: [paths.login],
      excludedEntryRoots: [
        paths.main,
        paths.bootstrapPublic,
        paths.bootstrapPwa,
        paths.publicShell,
        paths.routes,
        paths.publicWallet,
      ],
    });
  }

  function makeGraph() {
    const graphData: Record<string, { importedIds: string[]; dynamicallyImportedIds?: string[] }> =
      {
        [paths.main]: {
          importedIds: [paths.sharedByAll],
          dynamicallyImportedIds: [paths.serviceWorkerReg, paths.posthogBrowser],
        },
        [paths.bootstrapPublic]: { importedIds: [paths.routes] },
        [paths.bootstrapPwa]: { importedIds: [paths.routes] },
        [paths.publicShell]: { importedIds: [paths.sharedByAll] },
        [paths.routes]: {
          importedIds: [],
          dynamicallyImportedIds: [
            paths.publicFund,
            paths.reporting,
            paths.pwaRuntime,
            paths.home,
            paths.profile,
          ],
        },
        [paths.publicFund]: {
          importedIds: [paths.sharedByAll],
          dynamicallyImportedIds: [paths.publicWallet],
        },
        [paths.publicWallet]: { importedIds: [paths.sharedWithReporting] },
        [paths.reporting]: { importedIds: [paths.sharedWithReporting] },
        [paths.pwaRuntime]: {
          importedIds: [
            paths.sharedByAll,
            paths.sharedWithReporting,
            paths.runtimeOnly,
            paths.vendor,
          ],
        },
        [paths.walletRuntime]: { importedIds: [paths.runtimeOnly] },
        [paths.sessionGate]: { importedIds: [] },
        [paths.appShell]: { importedIds: [paths.homeOnly] },
        [paths.home]: {
          importedIds: [
            paths.homeOnly,
            paths.poolingBarrel,
            paths.poolingDataBarrel,
            paths.serviceWorkerReg,
            paths.sharedHomeAndLogin,
          ],
        },
        [paths.poolingBarrel]: { importedIds: [paths.voucherModule, paths.lazyBarrelSibling] },
        [paths.poolingDataBarrel]: { importedIds: [paths.lazySettlementReader] },
        [paths.login]: { importedIds: [paths.sharedHomeAndLogin] },
        [paths.profile]: { importedIds: [paths.profileOnly] },
      };

    return {
      getModuleInfo: (id: string) => graphData[id] ?? { importedIds: [] },
    };
  }

  it("groups runtime-only and home-only first-party startup modules into dedicated chunks", () => {
    const group = makeGroup();
    const graph = makeGraph();

    expect(group.name(paths.pwaRuntime, graph)).toBe("pwa-startup-runtime");
    expect(group.name(paths.runtimeOnly, graph)).toBe("pwa-startup-runtime");
    expect(group.name(paths.appShell, graph)).toBe("pwa-startup-home");
    expect(group.name(paths.homeOnly, graph)).toBe("pwa-startup-home");
  });

  it("does not traverse wide barrels (including commitment-pooling/data.ts) into lazy or voucher modules", () => {
    const group = makeGroup();
    const graph = makeGraph();

    expect(group.name(paths.poolingBarrel, graph)).toBeNull();
    expect(group.name(paths.poolingDataBarrel, graph)).toBeNull();
    expect(group.name(paths.voucherModule, graph)).toBeNull();
    expect(group.name(paths.lazyBarrelSibling, graph)).toBeNull();
    expect(group.name(paths.lazySettlementReader, graph)).toBeNull();
  });

  it("keeps deferred entry modules like service-worker-registration out of startup chunks", () => {
    const group = makeGroup();
    const graph = makeGraph();

    expect(group.name(paths.serviceWorkerReg, graph)).toBeNull();
    expect(group.name(paths.posthogBrowser, graph)).toBeNull();
  });

  it("traverses focused feature entrypoints while refusing lazy-only exclusion paths", () => {
    const jobQueueEntry = "/repo/packages/shared/src/modules/job-queue/index.ts";
    const jobQueueWorker = "/repo/packages/shared/src/modules/job-queue/process-job.ts";
    const vouchersTab = "/repo/packages/client/src/views/Home/WalletSheet/VouchersTab.tsx";
    const group = makeGroup();
    const baseGraph = makeGraph();
    const graph = {
      getModuleInfo: (id: string) => {
        if (id === paths.appShell) {
          return { importedIds: [paths.homeOnly, jobQueueEntry, vouchersTab] };
        }
        if (id === jobQueueEntry) {
          return { importedIds: [jobQueueWorker] };
        }
        return baseGraph.getModuleInfo(id);
      },
    };

    expect(group.name(jobQueueEntry, graph)).toBe("pwa-startup-home");
    expect(group.name(jobQueueWorker, graph)).toBe("pwa-startup-home");
    expect(group.name(vouchersTab, graph)).toBeNull();
  });

  it("excludes entry, public, reporting, shared-with-login, lazy, and vendor modules", () => {
    const group = makeGroup();
    const graph = makeGraph();

    expect(group.name(paths.sharedByAll, graph)).toBeNull();
    expect(group.name(paths.sharedWithReporting, graph)).toBeNull();
    expect(group.name(paths.publicFund, graph)).toBeNull();
    expect(group.name(paths.reporting, graph)).toBeNull();
    expect(group.name(paths.sharedHomeAndLogin, graph)).toBeNull();
    expect(group.name(paths.login, graph)).toBeNull();
    expect(group.name(paths.profile, graph)).toBeNull();
    expect(group.name(paths.profileOnly, graph)).toBeNull();
    expect(group.name(paths.vendor, graph)).toBeNull();
  });
});
