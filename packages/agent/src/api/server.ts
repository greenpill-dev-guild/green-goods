/**
 * HTTP API Server
 *
 * Composition root for the Hono server, public routes, and funding transport.
 */

import { publicProviderProofRegistry } from "@green-goods/shared/public-contracts";
import { Hono } from "hono";
import * as db from "../services/db";
import { withFundingAttemptAnalytics } from "../services/funding-attempt-analytics";
import { MemoryFundingIntentStore, sweepFundingIntents } from "../services/funding-intents";
import { loggers } from "../services/logger";
import { captureAgentException, trackGardenJoinRequestEvent } from "../services/analytics";
import { requireApiAuth } from "./http/auth";
import type { ApiRouteContext } from "./http/route-context";
import type { AgentServer, ServerConfig, ServerDeps } from "./http/server.types";
import { hasReceiptTokenBody } from "./funding/records";
import { registerFundingRoutes, type FundingRouteContext } from "./funding/routes";
import {
  createThirdwebCheckoutClient,
  type ThirdwebCheckoutClient,
  type ThirdwebCheckoutClientConfig,
  type ThirdwebCheckoutResult,
} from "./funding/thirdweb";
import { registerHealthRoutes } from "./routes/health";
import { registerMessageRoutes } from "./routes/messages";
import { registerSubscribeRoutes } from "./routes/subscribe";
import { registerUploadSignRoutes } from "./routes/upload-sign";
import { registerCommitmentMetadataBackupRoute } from "./routes/commitment-metadata-backup";
import { registerProfileAvatarRoutes } from "./routes/profile-avatars";
import { createSqliteProfileAvatarStore } from "../services/profile-avatars";
import { registerSavedOfferRoutes } from "./routes/saved-offers";
import { bindPublicRequestPeerIp } from "./public-protection";
import { registerGardenJoinRequestRoutes } from "./routes/garden-join-requests";
import { publicBrowserCorsPreflight, publicBrowserCorsResponse } from "./http/public";
import { GardenJoinRequestRateLimitPressure } from "../services/garden-join-requests";
import { registerPublicGardenImpactRoutes } from "./routes/public-garden-impact";
import { registerMessagingRoutes } from "./routes/messaging";
import { registerReportingOpsRoutes } from "./routes/reporting-ops";
import { registerPublicCommitmentImpactRoutes } from "./routes/public-commitment-impact";
import { registerPasskeyDirectoryRoutes } from "./routes/passkey-directory";
import { registerOpenfortRecoveryRoutes } from "./routes/openfort-recovery";
import { registerVoucherAwardRoutes } from "./routes/voucher-awards";
import { registerServiceIssuerDeskRoutes } from "./routes/service-issuer-desk";
import { registerBetaSponsorshipRoute } from "./routes/beta-sponsorship";
import { registerMemberEmailRoutes } from "./routes/member-emails";
import { sweepMemberEmailLinks } from "../services/member-emails";

const log = loggers.api;

export type {
  AgentServer,
  ServerConfig,
  ServerDeps,
  UploadSigningConfig,
} from "./http/server.types";

export { createThirdwebCheckoutClient, hasReceiptTokenBody };
export type { ThirdwebCheckoutClient, ThirdwebCheckoutClientConfig, ThirdwebCheckoutResult };

const runningServers = new WeakMap<AgentServer, ReturnType<typeof Bun.serve>>();

/** Create and configure the Hono server. */
export function createServer(deps: ServerDeps, _config?: Partial<ServerConfig>): AgentServer {
  const app = new Hono() as AgentServer;
  if (deps.betaSponsorship) registerBetaSponsorshipRoute(app, deps.betaSponsorship);
  app.onError((err, c) => {
    // The matched pattern, not the requested path: paths carry record and challenge ids.
    const route = c.req.routePath;
    log.error({ err, route, method: c.req.method }, "Unhandled API error");
    captureAgentException(err, {
      source: "hono.onError",
      surface: "api",
      route,
      method: c.req.method,
      status: 500,
    });
    return c.json({ error: "Internal server error" }, 500);
  });

  // Each funding intent records one attempt and its ending (PRD-1561).
  const fundingIntents = withFundingAttemptAnalytics(
    deps.fundingIntents ?? new MemoryFundingIntentStore()
  );
  const providerProofRegistry = deps.providerProofRegistry ?? publicProviderProofRegistry;
  const fundingSweepIntervalMs =
    deps.fundingSweepIntervalMs === undefined ? 5 * 60 * 1000 : deps.fundingSweepIntervalMs;
  let sweepTimer: ReturnType<typeof setInterval> | null = null;
  if (fundingSweepIntervalMs > 0) {
    sweepTimer = setInterval(() => {
      void sweepFundingIntents(fundingIntents, deps.now ?? Date.now).catch((err) => {
        log.warn({ err }, "Scheduled funding intent sweep failed");
      });
    }, fundingSweepIntervalMs);
    if (typeof sweepTimer === "object" && sweepTimer && "unref" in sweepTimer) {
      (sweepTimer as { unref?: () => void }).unref?.();
    }
  }

  const chatSweepIntervalMs =
    deps.chatMessageSweepIntervalMs === undefined
      ? 24 * 60 * 60 * 1000
      : deps.chatMessageSweepIntervalMs;
  const chatRetentionMs =
    deps.chatMessageRetentionMs === undefined
      ? 30 * 24 * 60 * 60 * 1000
      : deps.chatMessageRetentionMs;
  let chatSweepTimer: ReturnType<typeof setInterval> | null = null;
  if (chatSweepIntervalMs > 0) {
    chatSweepTimer = setInterval(() => {
      const cutoff = (deps.now?.() ?? Date.now()) - chatRetentionMs;
      void db
        .sweepStaleChatMessages(cutoff)
        .then((result) => {
          if (result.pruned > 0 || result.staleNew > 0 || result.staleProcessing > 0) {
            log.info(result, "chat_messages sweep complete");
          }
        })
        .catch((err) => {
          log.warn({ err }, "Scheduled chat_messages sweep failed");
        });
    }, chatSweepIntervalMs);
    if (typeof chatSweepTimer === "object" && chatSweepTimer && "unref" in chatSweepTimer) {
      (chatSweepTimer as { unref?: () => void }).unref?.();
    }
  }

  const joinRequestSweepIntervalMs =
    deps.gardenJoinRequestSweepIntervalMs === undefined
      ? 24 * 60 * 60 * 1000
      : deps.gardenJoinRequestSweepIntervalMs;
  let joinRequestSweepTimer: ReturnType<typeof setInterval> | null = null;
  const joinRequestsEnabled = deps.gardenJoinRequestsEnabled === true;
  const joinRequestsAvailable = Boolean(
    joinRequestsEnabled &&
      deps.gardenJoinRequestStore &&
      deps.gardenJoinRequestChainId &&
      deps.gardenJoinRequestChainReader &&
      deps.gardenJoinRequestSignatureVerifier
  );
  const gardenJoinRequestRateLimitPressure =
    deps.gardenJoinRequestRateLimitPressure ?? new GardenJoinRequestRateLimitPressure();
  const sweepJoinRequests = () =>
    deps
      .gardenJoinRequestStore!.sweep(new Date(deps.now?.() ?? Date.now()).toISOString())
      .then((result) => {
        if (result.expiredPending > 0) {
          void trackGardenJoinRequestEvent("join_request_expired", {
            count: result.expiredPending,
          });
        }
      })
      .catch((err) => log.warn({ err }, "Garden join-request retention sweep failed"));
  if (deps.gardenJoinRequestStore && joinRequestSweepIntervalMs > 0) {
    void sweepJoinRequests();
    joinRequestSweepTimer = setInterval(() => void sweepJoinRequests(), joinRequestSweepIntervalMs);
    if (
      typeof joinRequestSweepTimer === "object" &&
      joinRequestSweepTimer &&
      "unref" in joinRequestSweepTimer
    ) {
      (joinRequestSweepTimer as { unref?: () => void }).unref?.();
    }
  }

  const memberEmailSweepIntervalMs =
    deps.memberEmailSweepIntervalMs === undefined
      ? 24 * 60 * 60 * 1000
      : deps.memberEmailSweepIntervalMs;
  let memberEmailSweepTimer: ReturnType<typeof setInterval> | null = null;
  const memberEmailStore = deps.memberEmailStore;
  const memberEmailChainReader = deps.memberEmailChainReader;
  const memberEmailChainId = deps.gardenJoinRequestChainId;
  if (
    memberEmailStore &&
    memberEmailChainReader &&
    memberEmailChainId &&
    memberEmailSweepIntervalMs > 0
  ) {
    // Links whose person never joined or has left go once their grace period ends. The sweep
    // runs at start as well: a deploy restarts the interval, so it alone could never come round.
    const sweepMemberEmails = () =>
      sweepMemberEmailLinks({
        store: memberEmailStore,
        chain: memberEmailChainReader,
        chainId: memberEmailChainId,
        now: deps.now?.() ?? Date.now(),
      })
        .then((result) => {
          if (result.droppedLinks > 0 || result.failed > 0) {
            log.info(result, "Member email link sweep complete");
          }
        })
        .catch((err) => log.warn({ err }, "Member email link sweep failed"));
    void sweepMemberEmails();
    memberEmailSweepTimer = setInterval(() => void sweepMemberEmails(), memberEmailSweepIntervalMs);
    if (
      typeof memberEmailSweepTimer === "object" &&
      memberEmailSweepTimer &&
      "unref" in memberEmailSweepTimer
    ) {
      (memberEmailSweepTimer as { unref?: () => void }).unref?.();
    }
  }

  app.close = async () => {
    if (sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
    if (chatSweepTimer) {
      clearInterval(chatSweepTimer);
      chatSweepTimer = null;
    }
    if (joinRequestSweepTimer) {
      clearInterval(joinRequestSweepTimer);
      joinRequestSweepTimer = null;
    }
    if (memberEmailSweepTimer) {
      clearInterval(memberEmailSweepTimer);
      memberEmailSweepTimer = null;
    }
    const server = runningServers.get(app);
    if (server) {
      server.stop(true);
      runningServers.delete(app);
    }
  };

  const routeContext: ApiRouteContext = { deps, auth: requireApiAuth(deps) };
  registerHealthRoutes(app, routeContext);
  registerUploadSignRoutes(app, routeContext);
  registerCommitmentMetadataBackupRoute(app, routeContext);
  registerMessageRoutes(app, routeContext);
  registerSubscribeRoutes(app, routeContext);
  registerVoucherAwardRoutes(app, routeContext);
  registerServiceIssuerDeskRoutes(app, routeContext);
  registerPublicGardenImpactRoutes(app, routeContext);
  registerPublicCommitmentImpactRoutes(app, routeContext);
  registerProfileAvatarRoutes(app, {
    ...routeContext,
    profileAvatarStore: deps.profileAvatarStore ?? createSqliteProfileAvatarStore(),
  });
  registerSavedOfferRoutes(app, {
    ...routeContext,
    savedOfferStore: deps.savedOfferStore,
    savedOffersSessionStore: deps.savedOffersSessionStore,
  });
  const joinRequestAvailabilityRoute = "/public/features/garden-join-requests";
  app.options(joinRequestAvailabilityRoute, (c) => publicBrowserCorsPreflight(c, deps));
  app.get(joinRequestAvailabilityRoute, (c) =>
    publicBrowserCorsResponse(c, deps, {
      ok: true,
      enabled: joinRequestsAvailable,
      supportedKinds: joinRequestsAvailable ? ["garden_membership", "steward_access"] : [],
      // Every piece the member-email routes need, so the Hub offers email entry only when it works.
      memberEmails: Boolean(
        joinRequestsAvailable &&
          deps.gardenJoinRequestCountGrants &&
          deps.memberEmailStore &&
          deps.memberEmailAccounts &&
          deps.memberEmailChainReader &&
          deps.memberEmailNotices
      ),
    })
  );
  if (joinRequestsAvailable) {
    registerGardenJoinRequestRoutes(app, {
      ...routeContext,
      deps: { ...routeContext.deps, gardenJoinRequestRateLimitPressure },
      store: deps.gardenJoinRequestStore,
    });
  }

  registerOpenfortRecoveryRoutes(app, routeContext);
  registerMemberEmailRoutes(app, routeContext);

  if (deps.passkeyDirectory) {
    registerPasskeyDirectoryRoutes(app, {
      ...routeContext,
      passkeyDirectory: deps.passkeyDirectory,
    });
  }

  const fundingRouteContext: FundingRouteContext = {
    deps,
    fundingIntents,
    providerProofRegistry,
    now: deps.now ?? Date.now,
    thirdwebCheckout: deps.thirdwebCheckout,
    confirmationDeps: {
      confirmFundingTransaction: deps.confirmFundingTransaction,
      confirmFundingTuple: deps.confirmFundingTuple,
      readVaultShareBalance: deps.readVaultShareBalance,
    },
  };
  registerFundingRoutes(app, fundingRouteContext);
  // Agent reporting ceremonies exist only when the reporting runtime is configured.
  if (deps.messaging) {
    registerMessagingRoutes(app, deps.messaging);
    registerReportingOpsRoutes(app, deps, deps.messaging.core);
  }
  return app;
}

/** Start the server with Bun's HTTP runtime. */
export async function startServer(app: AgentServer, config: ServerConfig): Promise<void> {
  try {
    const server = Bun.serve({
      // Public impact snapshots have a 20-second budget; allow time to return their fallback.
      idleTimeout: 30,
      port: config.port,
      hostname: config.host || "0.0.0.0",
      fetch(request, bunServer) {
        const peerIp = bunServer.requestIP(request)?.address;
        if (peerIp) bindPublicRequestPeerIp(request, peerIp);
        return app.fetch(request);
      },
    });
    runningServers.set(app, server);
    log.info({ port: config.port, host: config.host }, "Server listening");
  } catch (err) {
    log.error({ err }, "Server failed to start");
    throw err;
  }
}
