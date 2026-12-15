/**
 * Green Goods Agent
 *
 * Multi-platform bot supporting:
 * - Telegram (polling and webhook modes)
 * - HTTP API for health checks and webhooks
 *
 * Future platforms: Discord, WhatsApp, SMS
 */

import { dirname } from "node:path";
import { createServer, createThirdwebCheckoutClient, startServer } from "./api/server";
import { resolveAllowedOrigins } from "./api/public-protection";
import { registerTelegramWebhookRoute, TELEGRAM_WEBHOOK_PATH } from "./api/routes/telegram-webhook";
import { getConfig } from "./config";
import { createGroupCaptureHandler, handleMessage, setHandlerContext } from "./handlers";
import {
  createNotifier,
  createPhotoProcessor,
  createTelegramBot,
  createVoiceProcessor,
  registerSlashCommands,
} from "./platforms/telegram";
import { registerTelegramProfile } from "./platforms/telegram-profile";
import { createTelegramReporting, telegramRealm } from "./platforms/telegram-reporting";
import { initAI, isAIModelLoaded } from "./services/ai";
import {
  initAgentAnalytics,
  shutdownAgentAnalytics,
  trackAgentRuntimeStarted,
} from "./services/analytics";
import {
  clearBlockchainCache,
  confirmFundingTupleOnChain,
  initBlockchain,
  readVaultShareBalanceOnChain,
} from "./services/blockchain";
import { closeDB, getDB, initDB } from "./services/db";
import { gnosis } from "viem/chains";
import { createVoucherAwardService } from "./services/voucher-awards";
import { createVoucherAwardChain } from "./services/voucher-awards-chain";
import { createServiceIssuerDeskService } from "./services/service-issuer-desk";
import { createServiceIssuerDeskAuthority } from "./services/service-issuer-desk-authority";
import { resolveAgentRpc, resolveAgentRpcUrl, rpcHost } from "./services/agent-rpc";
import { readBetaSponsorshipConfig } from "./services/beta-sponsorship";
import { createSqliteFundingIntentStore } from "./services/funding-intents";
import { createSqliteProfileAvatarStore } from "./services/profile-avatars";
import {
  createViemAccountSignatureVerifier,
  createViemAccountHashVerifier,
} from "./services/account-signatures";
import {
  createSavedOfferCipher,
  createSqliteSavedOfferStore,
  MemorySavedOffersSessionStore,
} from "./services/saved-offers";
import { logger } from "./services/logger";
import { rateLimiter } from "./services/rate-limiter";
import { captureAgentException, initAgentSentry, shutdownAgentSentry } from "./services/sentry";
import { createResendSubscriptionClient } from "./services/subscriptions";
import { startReporting } from "./runtime/reporting-startup";
import { createShutdownHandler } from "./runtime/shutdown";
import {
  createGardenJoinRequestCipher,
  createSqliteGardenJoinRequestStore,
} from "./services/garden-join-requests";
import { createGardenJoinRequestCountGrants } from "./services/garden-join-request-count-grants";
import { createGardenJoinRequestChainReader } from "./services/garden-join-requests-chain";
import { createGardenJoinRequestSignatureVerifier } from "./services/garden-join-requests-verifier";
import { createPasskeyDirectory } from "./services/passkey-directory";
import { createPasskeyEnsRegistration } from "./services/passkey-ens-registration";
import { createOpenfortRecovery, readOpenfortRecoveryConfig } from "./services/openfort-recovery";
import {
  createHostedPasskeyLookup,
  createSqlitePasskeyDisplayNames,
  createSqlitePasskeyDirectoryStore,
} from "./services/passkey-directory-adapters";
import { PASSKEY_RP_ID, PASSKEY_RP_NAME } from "@green-goods/shared/public-contracts";
import {
  createMemberEmailAccounts,
  createOpenfortKernelAddressDeriver,
  readMemberEmailAccountsConfig,
} from "./services/member-email-accounts";
import { createMemberEmailCipher } from "./services/member-emails";
import { createResendMemberNoticeSender } from "./services/member-email-notice";
import { createGardenRoleChainReader } from "./services/garden-roles-chain";

async function main(): Promise<void> {
  const config = getConfig();
  initAgentSentry({
    dsn: config.sentryDsn,
    enabled: config.sentryEnabled,
    environment: config.nodeEnv,
    release: config.sentryRelease,
    tracesSampleRate: config.sentryTracesSampleRate,
    debug: config.sentryDebug,
  });
  initAgentAnalytics({
    apiKey: config.posthogApiKey,
    enabled: config.analyticsEnabled,
    // The same environment and release the Sentry reports carry (PRD-1560).
    environment: config.nodeEnv,
    release: config.sentryRelease,
  });

  logger.info(
    {
      environment: config.nodeEnv,
      mode: config.telegramRuntimeDisabled ? "api-only" : config.mode,
      chain: config.chain.name,
      chainId: config.chainId,
      database: config.dbPath,
    },
    "🌿 Green Goods Agent starting"
  );
  await trackAgentRuntimeStarted({
    mode: config.mode,
    chainId: config.chainId,
    nodeEnv: config.nodeEnv,
  });

  initDB(config.dbPath);
  const agentRpc = resolveAgentRpc(config.chainId);
  const hostedPasskeys = config.passkeyHostedDirectoryUrl
    ? createHostedPasskeyLookup({
        rpcUrl: config.passkeyHostedDirectoryUrl,
        origin: `https://${PASSKEY_RP_ID}`,
      })
    : undefined;
  // Email sign-in recovery is on only with all four Openfort values; names, never values.
  const openfortRecoveryConfig = readOpenfortRecoveryConfig();
  if (!openfortRecoveryConfig.config && openfortRecoveryConfig.missing.length < 4) {
    logger.warn(
      { missing: openfortRecoveryConfig.missing },
      "Openfort recovery is off: some of its settings are missing"
    );
  }
  const openfortRecovery = openfortRecoveryConfig.config
    ? createOpenfortRecovery(openfortRecoveryConfig.config)
    : undefined;
  // Only the host is logged: a configured address can carry a provider key in its path.
  const rpcLog = {
    chainId: config.chainId,
    host: rpcHost(agentRpc.url),
    source: agentRpc.source,
  };
  if (agentRpc.source === "public") {
    logger.warn(
      rpcLog,
      "No RPC address or Alchemy key is set for this chain; using its public endpoint, which is rate limited"
    );
  } else {
    logger.info(rpcLog, "Chain reads go through the configured RPC");
  }
  initBlockchain(config.chain, agentRpc.url);
  const ai = initAI();
  const subscriptionClient = createResendSubscriptionClient({
    apiKey: config.resendApiKey,
    segmentId: config.resendGreenGoodsSegmentId,
    topicId: config.resendGreenGoodsTopicId,
  });
  const savedOfferCipher = config.savedOffersEncryptionKey
    ? createSavedOfferCipher(config.savedOffersEncryptionKey)
    : undefined;
  const joinRequestCipher = config.joinRequestsEncryptionKey
    ? createGardenJoinRequestCipher(config.joinRequestsEncryptionKey)
    : undefined;
  const gardenJoinRequestStore = joinRequestCipher
    ? createSqliteGardenJoinRequestStore(joinRequestCipher)
    : undefined;
  const agentRpcUrl = agentRpc.url;

  // Adding members by email needs the record key, the four Openfort values and join requests'
  // steward grants; the notice also needs Resend. Missing pieces are logged by name, never value.
  // A malformed key stops startup, as the other record keys do.
  const memberEmailCipher = config.memberEmailsEncryptionKey
    ? createMemberEmailCipher(config.memberEmailsEncryptionKey)
    : undefined;
  const memberEmailAccountsConfig = readMemberEmailAccountsConfig();
  const memberEmailNotices = createResendMemberNoticeSender({
    apiKey: config.resendApiKey,
    from: config.memberNoticeFrom,
  });
  const memberEmailMissing = [
    ...(config.joinRequestsEnabled ? [] : ["JOIN_REQUESTS_ENABLED"]),
    ...(memberEmailCipher ? [] : ["MEMBER_EMAILS_ENCRYPTION_KEY"]),
    ...memberEmailAccountsConfig.missing,
    ...(memberEmailNotices ? [] : ["RESEND_API_KEY or MEMBER_NOTICE_FROM"]),
  ];
  if (memberEmailMissing.length > 0) {
    logger.info({ missing: memberEmailMissing }, "Adding members by email is not fully configured");
  }

  const trustedProxy = {
    hops: config.trustedProxyHops,
    cidrs: config.trustedProxyCidrs?.split(",").map((cidr) => cidr.trim()),
  };
  // Agent reporting stays off without its keys and an available chat channel. It starts before the
  // bot so that the bot can hand it private chats while its Telegram channel is on.
  const reporting = startReporting({
    env: process.env,
    chain: config.chain,
    chainId: config.chainId,
    rpcUrl: agentRpcUrl,
    isProduction: config.isProduction,
    dataDir: dirname(config.dbPath),
    trustedProxy,
  });
  const reportingRealm = telegramRealm(config.telegramToken);
  const telegramReporting =
    reporting?.channels.has("telegram") && reportingRealm
      ? createTelegramReporting(reporting.core, reportingRealm)
      : undefined;

  const groupCapture = createGroupCaptureHandler(config.captureTopics);
  const bot = createTelegramBot(
    { token: config.telegramToken },
    handleMessage,
    groupCapture,
    telegramReporting
  );

  const voiceProcessor = createVoiceProcessor(bot, (audioPath) => ai.transcribe(audioPath));
  const photoProcessor = createPhotoProcessor(bot);
  const notifier = createNotifier(bot);
  setHandlerContext({ voiceProcessor, photoProcessor, notifier });

  if (config.telegramRuntimeDisabled) {
    logger.info("Telegram runtime disabled; starting local HTTP API only");
  } else {
    await registerSlashCommands(bot, Boolean(telegramReporting)).catch((err) => {
      logger.warn({ err }, "Failed to register slash commands; continuing");
    });
    // The intro text describes reporting, so the legacy bot leaves the profile as it is. It is set
    // beside startup, never ahead of it: a slow Bot API must not hold up the server's health check.
    if (telegramReporting) void registerTelegramProfile(bot.telegram);
  }

  // Start HTTP server in both modes (health + API endpoints always available)
  const server = createServer({
    betaSponsorship: readBetaSponsorshipConfig(process.env),
    isAIReady: isAIModelLoaded,
    voucherAwards: createVoucherAwardService({
      store: getDB().voucherAwardStore(),
      chain: createVoucherAwardChain({ rpcUrl: resolveAgentRpcUrl(100) }),
      verify: createViemAccountSignatureVerifier({
        chain: gnosis,
        rpcUrl: resolveAgentRpcUrl(100),
      }),
    }),
    serviceIssuerDesk: createServiceIssuerDeskService({
      store: getDB().serviceIssuerDeskStore(),
      authority: createServiceIssuerDeskAuthority({ rpcUrl: resolveAgentRpcUrl(100) }),
      verify: createViemAccountSignatureVerifier({
        chain: gnosis,
        rpcUrl: resolveAgentRpcUrl(100),
      }),
      verifyApproval: createViemAccountHashVerifier({
        chain: gnosis,
        rpcUrl: resolveAgentRpcUrl(100),
      }),
    }),
    botApiToken: config.botApiToken,
    telegramBot: bot,
    subscriptionClient,
    fundingIntents: createSqliteFundingIntentStore(),
    profileAvatarStore: createSqliteProfileAvatarStore(),
    profileAvatarChainId: config.chainId,
    profileAvatarSignatureVerifier: createViemAccountSignatureVerifier({
      chain: config.chain,
      rpcUrl: resolveAgentRpcUrl(config.chainId),
    }),
    savedOfferStore: savedOfferCipher ? createSqliteSavedOfferStore(savedOfferCipher) : undefined,
    savedOffersSessionStore: savedOfferCipher
      ? new MemorySavedOffersSessionStore({ tokenSecret: config.savedOffersEncryptionKey })
      : undefined,
    savedOffersSignatureVerifier: createViemAccountSignatureVerifier({
      chain: config.chain,
      rpcUrl: resolveAgentRpcUrl(config.chainId),
    }),
    savedOffersAudience: config.savedOffersAudience,
    savedOffersChainIds: [config.chainId],
    passkeyDirectory: createPasskeyDirectory({
      store: createSqlitePasskeyDirectoryStore(),
      displayNames: createSqlitePasskeyDisplayNames(config.chain, agentRpc.url),
      ensRegistration: createPasskeyEnsRegistration(config.chain, agentRpc.url, () =>
        resolveAgentRpcUrl(1)
      ),
      relyingParty: { id: PASSKEY_RP_ID, name: PASSKEY_RP_NAME },
      hostedNameTaken: hostedPasskeys
        ? async (name) => (await hostedPasskeys(name)).length > 0
        : undefined,
      allowLocalDevelopment: config.isDevelopment,
    }),
    openfortRecovery,
    memberEmailStore: memberEmailCipher ? getDB().memberEmailStore(memberEmailCipher) : undefined,
    memberEmailAccounts: memberEmailAccountsConfig.config
      ? createMemberEmailAccounts({
          config: memberEmailAccountsConfig.config,
          deriveKernelAddress: createOpenfortKernelAddressDeriver(config.chain, agentRpcUrl),
        })
      : undefined,
    memberEmailChainReader: createGardenRoleChainReader({
      chain: config.chain,
      rpcUrl: agentRpcUrl,
    }),
    memberEmailNotices,
    gardenJoinRequestsEnabled: config.joinRequestsEnabled,
    gardenJoinRequestStore,
    ...(config.joinRequestsEnabled
      ? {
          gardenJoinRequestChainId: config.chainId,
          gardenJoinRequestChainReader: createGardenJoinRequestChainReader({
            chain: config.chain,
            rpcUrl: agentRpcUrl,
          }),
          gardenJoinRequestSignatureVerifier: createGardenJoinRequestSignatureVerifier({
            chain: config.chain,
            rpcUrl: agentRpcUrl,
          }),
          ...(joinRequestCipher
            ? {
                gardenJoinRequestCountGrants: createGardenJoinRequestCountGrants(joinRequestCipher),
              }
            : {}),
        }
      : {}),
    allowedOrigins: resolveAllowedOrigins(config.publicAllowedOrigins, {
      includeDevelopmentDefaults: config.isDevelopment,
    }),
    trustedProxy,
    ...(reporting ? { messaging: reporting.messaging } : {}),
    uploadSigning: {
      pinataJwt: config.pinataJwt,
      pinataUploadsApiBaseUrl: config.pinataUploadsApiBaseUrl,
      ttlSeconds: config.uploadSignerTtlSeconds,
      maxFileSize: config.uploadSignerMaxFileSize,
      allowedMimeTypes: config.uploadSignerAllowedMimeTypes,
      rateLimit: config.uploadSignerRateLimit,
      rateLimitWindowMs: config.uploadSignerRateLimitWindowMs,
    },
    thirdwebWebhookSecret: config.thirdwebWebhookSecret,
    thirdwebClientId: config.thirdwebClientId,
    thirdwebCheckout: createThirdwebCheckoutClient({
      clientId: config.thirdwebClientId,
      secretKey: config.thirdwebSecretKey,
    }),
    // Card Endow proof verifiers — chain-aware (the funding tx lands on the
    // tuple's chain, e.g. Ethereum mainnet, not the Green Goods chain). The
    // proof route fails closed without them; share balances are read on-chain,
    // never trusted from the client.
    confirmFundingTuple: (txHash, expected) =>
      confirmFundingTupleOnChain(
        txHash as `0x${string}`,
        expected,
        resolveAgentRpcUrl(expected.chainId)
      ),
    readVaultShareBalance: (params) =>
      readVaultShareBalanceOnChain(params, resolveAgentRpcUrl(params.chainId)),
  });

  if (config.telegramRuntimeDisabled) {
    logger.info("Telegram webhook/polling launch skipped for local API-only mode");
  } else if (config.mode === "webhook") {
    await bot.telegram.setWebhook(`${process.env.WEBHOOK_URL}${TELEGRAM_WEBHOOK_PATH}`, {
      secret_token: config.telegramWebhookSecret,
    });

    registerTelegramWebhookRoute(server, {
      secret: config.telegramWebhookSecret,
      isProduction: config.isProduction,
      handleUpdate: (update) => bot.handleUpdate(update as Parameters<typeof bot.handleUpdate>[0]),
    });
  }

  await startServer(server, { port: config.port, host: config.host });

  logger.info(
    {
      mode: config.telegramRuntimeDisabled ? "api-only" : config.mode,
      health: `http://${config.host}:${config.port}/health`,
      api: config.botApiToken ? "enabled" : "disabled (no BOT_API_TOKEN)",
      ...(config.mode === "webhook" && !config.telegramRuntimeDisabled
        ? { webhook: `${process.env.WEBHOOK_URL}${TELEGRAM_WEBHOOK_PATH}` }
        : {}),
    },
    "✅ Agent running"
  );

  const shutdown = createShutdownHandler({
    bot,
    botMode: config.telegramRuntimeDisabled ? "webhook" : config.mode,
    // The reporting worker claims nothing new from the first moment of shutdown; it finishes its
    // unit in hand first among the cleanups, while the services that unit may use are still up.
    quiesce: reporting ? [() => reporting.quiesce()] : [],
    cleanupTasks: [
      ...(reporting ? [() => reporting.stop()] : []),
      () => rateLimiter.destroy(),
      () => clearBlockchainCache(),
      closeDB,
      shutdownAgentAnalytics,
      shutdownAgentSentry,
    ],
    exit: (code) => process.exit(code),
    logger,
    server,
  });

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "Uncaught exception");
    captureAgentException(error, { source: "process.uncaughtException", surface: "runtime" });
    void shutdown("uncaughtException", 1);
  });

  process.on("unhandledRejection", (reason, promise) => {
    logger.error({ reason, promise }, "Unhandled rejection");
    captureAgentException(reason, { source: "process.unhandledRejection", surface: "runtime" });
  });

  if (!config.telegramRuntimeDisabled && config.mode === "polling") {
    // Telegraf's polling launch settles only when polling stops, so it starts after the server
    // and must not be awaited; a failure stops the Agent, as a failed start did before.
    bot
      .launch(() => logger.info("✅ Agent Telegram bot running in polling mode"))
      .catch((error: unknown) => {
        logger.fatal({ err: error }, "Telegram polling stopped");
        captureAgentException(error, { source: "telegram.polling", surface: "runtime" });
        void shutdown("telegramPolling", 1);
      });
  }
}

main().catch((error) => {
  logger.fatal({ err: error }, "Failed to start agent");
  captureAgentException(error, { source: "startup", surface: "runtime" });
  process.exit(1);
});
