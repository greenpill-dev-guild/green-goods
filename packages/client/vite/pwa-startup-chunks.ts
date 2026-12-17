interface ModuleGraph {
  getModuleInfo(
    id: string
  ): { importedIds: readonly string[]; dynamicallyImportedIds?: readonly string[] } | null;
}

export interface PwaStartupChunkOptions {
  /** Modules always loaded by both signed-in and signed-out installed startup. */
  runtimeRoots: readonly string[];
  /** Modules loaded only by signed-in installed startup (AppShell, Home). */
  signedInRoots: readonly string[];
  /** Modules loaded only by signed-out installed startup (Login). */
  signedOutRoots: readonly string[];
  /** Entry, website frame, and router roots whose static or public-dynamic closures must stay excluded. */
  excludedEntryRoots: readonly string[];
}

const FIRST_PARTY_SOURCE = /\/packages\/(?:client|shared)\/src\/.*\.[cm]?[jt]sx?$/;
const WIDE_BARREL_FILE =
  /\/packages\/(?:shared\/src\/(?:(?:hooks|modules|components|utils|stores|config)\/)?index|(?:shared\/src\/(?:hooks\/|modules\/)?commitment-pooling|client\/src\/components\/(?:Cards|Features\/Commitments))\/index|shared\/src\/modules\/commitment-pooling\/data)\.[cm]?[jt]sx?$/;
const LAZY_ONLY_STARTUP_EXCLUSIONS =
  /\/(?:modules\/commitment-pooling\/(?:service-access|service-issuer|data-voucher-service|data-earned-voucher)|views\/(?:Garden|Profile|Public)\/|views\/Home\/Garden\/|views\/Home\/WalletSheet\/(?:VouchersTab|voucherWallet))/;
const PUBLIC_OR_DEFERRED_ENTRY_MODULE =
  /\/packages\/(?:client\/src\/(?:views\/Public|components\/Public|routes\/(?:PublicShell|Root)|components\/Navigation\/FocusedSiteHeader|config\/publicStartup|PublicApp|bootstrapPublic)|shared\/src\/modules\/app\/(?:service-worker-registration|sentry|posthog-browser))\b/;

/**
 * Walks static imports from `roots`.
 *
 * When `skipBarrels` is true (used for inclusion sets), wide re-export barrels are not
 * expanded because Rolldown's `importedIds` include every re-exported sibling before
 * tree-shaking, which would otherwise pull lazy-only or voucher modules into startup chunks.
 */
function collectStaticClosure(
  graph: ModuleGraph,
  roots: readonly string[],
  { skipBarrels }: { skipBarrels: boolean }
): Set<string> {
  const rootSet = new Set(roots);
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const id = queue.pop() as string;
    if (!id || seen.has(id) || id.includes("/node_modules/") || id.startsWith("\0")) continue;
    if (skipBarrels && !rootSet.has(id) && WIDE_BARREL_FILE.test(id)) continue;
    seen.add(id);
    const info = graph.getModuleInfo(id);
    if (!info) continue;
    for (const imported of info.importedIds) queue.push(imported);
  }
  return seen;
}

/**
 * Collects every module statically reachable from the website entry, installed entry, website
 * frame, and every public or reporting route. Grouping excludes these modules so public pages,
 * reporting pages, and the installed entry never pull in PWA runtime or Home modules.
 */
function collectExcludedModules(
  graph: ModuleGraph,
  excludedEntryRoots: readonly string[]
): Set<string> {
  const seen = new Set<string>();
  const queue = [...excludedEntryRoots];
  while (queue.length) {
    const id = queue.pop() as string;
    if (!id || seen.has(id) || id.includes("/node_modules/") || id.startsWith("\0")) continue;
    seen.add(id);
    const info = graph.getModuleInfo(id);
    if (!info) continue;
    for (const imported of info.importedIds) queue.push(imported);
    for (const dynamicImport of info.dynamicallyImportedIds ?? []) {
      if (PUBLIC_OR_DEFERRED_ENTRY_MODULE.test(dynamicImport)) {
        queue.push(dynamicImport);
      }
    }
  }
  return seen;
}

/**
 * Consolidates first-party modules that installed startup already loads unconditionally into two
 * shared chunks (`pwa-startup-runtime` and `pwa-startup-home`) instead of scattering them across
 * hundreds of tiny entry-combination chunks.
 *
 * Beyond cutting gzip and HTTP/Cache-API overhead on cold installed startup, fewer first-party
 * startup chunks prevent staging PostHog source-map chunk-ID injection from blowing past the
 * `installed startup` byte ceiling.
 */
export function createPwaStartupChunkGroup(options: PwaStartupChunkOptions) {
  let sets: {
    excluded: Set<string>;
    runtime: Set<string>;
    signedIn: Set<string>;
    signedOut: Set<string>;
  } | null = null;

  const ensureSets = (graph: ModuleGraph) => {
    sets ??= {
      excluded: collectExcludedModules(graph, options.excludedEntryRoots),
      runtime: collectStaticClosure(graph, options.runtimeRoots, { skipBarrels: true }),
      signedIn: collectStaticClosure(graph, options.signedInRoots, { skipBarrels: true }),
      signedOut: collectStaticClosure(graph, options.signedOutRoots, { skipBarrels: false }),
    };
    return sets;
  };

  return {
    debugName: "pwa-startup-first-party",
    test: (id: string) => FIRST_PARTY_SOURCE.test(id) && !LAZY_ONLY_STARTUP_EXCLUSIONS.test(id),
    name: (id: string, graph: ModuleGraph) => {
      if (!FIRST_PARTY_SOURCE.test(id) || LAZY_ONLY_STARTUP_EXCLUSIONS.test(id)) return null;
      const { excluded, runtime, signedIn, signedOut } = ensureSets(graph);
      if (excluded.has(id)) return null;
      if (runtime.has(id)) return "pwa-startup-runtime";
      if (signedIn.has(id) && !signedOut.has(id)) return "pwa-startup-home";
      return null;
    },
    priority: 5,
    includeDependenciesRecursively: false,
  };
}
