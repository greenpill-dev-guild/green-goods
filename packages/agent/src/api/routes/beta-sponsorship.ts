import { timingSafeEqual } from "node:crypto";
import {
  BETA_SPONSORSHIP_ORIGIN as betaOrigin,
  BETA_SPONSORSHIP_PROOF_LIFETIME as proofLifetimeSeconds,
  buildBetaSponsorshipMessage,
} from "@green-goods/shared/public-contracts";
import type { Handler, Hono } from "hono";
import { isAddress, isAddressEqual, isHex } from "viem";
import { arbitrum } from "viem/chains";
import {
  createViemAccountSignatureVerifier,
  type AccountSignatureVerifier,
} from "../../services/account-signatures";
import {
  type readBetaSponsorshipConfig,
  requestBetaPaymasterData,
  validateBetaSponsorshipRequest,
} from "../../services/beta-sponsorship";
import { readLimitedJsonBody } from "../http/body";
import { jsonNoStore } from "../http/responses";
import { reportUnavailable } from "../http/unavailable";
import { InMemoryPublicRateLimiter } from "../public-protection";

const sponsorshipPath = "/api/beta/sponsorship";
const challengePath = `${sponsorshipPath}/challenge`;

export function registerBetaSponsorshipRoute(
  app: Hono,
  config: NonNullable<ReturnType<typeof readBetaSponsorshipConfig>>,
  verifySignature: AccountSignatureVerifier | undefined = config.testWallet
    ? createViemAccountSignatureVerifier({
        chain: arbitrum,
        rpcUrl: arbitrum.rpcUrls.default.http[0],
      })
    : undefined
) {
  const expectedAuthorization = Buffer.from(`Bearer ${config.operatorToken}`);
  const limiter = new InMemoryPublicRateLimiter();

  const preflight: Handler = (c) => {
    if (!config.testWallet || c.req.header("Origin") !== betaOrigin) return c.body(null, 403);
    c.header("Access-Control-Allow-Origin", betaOrigin);
    c.header("Access-Control-Allow-Methods", "POST");
    c.header("Access-Control-Allow-Headers", "Content-Type");
    c.header("Vary", "Origin");
    return c.body(null, 204);
  };

  const handleSponsorship: Handler = async (c) => {
    const error = (
      status: number,
      code: number,
      message: string,
      id: string | number | null = null
    ) => jsonNoStore(c, { jsonrpc: "2.0", id, error: { code, message } }, status);

    const wallet = config.testWallet;
    const browserRequest = Boolean(
      wallet && verifySignature && c.req.header("Origin") === betaOrigin
    );
    const challenge = c.req.path === challengePath;
    if (browserRequest) {
      c.header("Access-Control-Allow-Origin", betaOrigin);
      c.header("Vary", "Origin");
    }
    const authorization = Buffer.from(c.req.header("Authorization") ?? "");
    const operator =
      !challenge &&
      authorization.length === expectedAuthorization.length &&
      timingSafeEqual(authorization, expectedAuthorization);
    if (!operator && !browserRequest) {
      return error(401, -32001, "Unauthorized");
    }
    const rate = limiter.check(operator ? "operator" : "beta-wallet", {
      limit: 30,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      c.header("Retry-After", String(rate.retryAfterSeconds));
      return error(429, -32029, "Rate limit exceeded");
    }
    if (c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return error(415, -32600, "Expected application/json");
    }
    const body = await readLimitedJsonBody<unknown>(c.req.raw, 32 * 1024);
    if (!body.ok) return error(body.status, -32600, "Request body is too large");

    const parsed = validateBetaSponsorshipRequest(body.value);
    if (!parsed.ok) {
      return parsed.denied
        ? error(403, -32003, "Operation is outside the beta sponsorship policy", parsed.id)
        : error(400, -32602, "Invalid sponsorship request", parsed.id);
    }

    const { request } = parsed;
    if (!operator && wallet && verifySignature) {
      const operation = request.userOperation;
      if (!isAddressEqual(operation.sender, wallet)) {
        return error(403, -32003, "Operation is outside the beta sponsorship policy", request.id);
      }
      const now = Math.floor(Date.now() / 1000);
      if (challenge) {
        const expiresAt = now + proofLifetimeSeconds;
        return jsonNoStore(c, {
          expiresAt,
          message: buildBetaSponsorshipMessage(operation, expiresAt),
        });
      }
      const input = body.value as { walletProof?: { expiresAt?: unknown; signature?: unknown } };
      const { expiresAt, signature } = input.walletProof ?? {};
      if (
        typeof expiresAt !== "number" ||
        !Number.isSafeInteger(expiresAt) ||
        expiresAt <= now ||
        expiresAt > now + proofLifetimeSeconds ||
        typeof signature !== "string" ||
        !isHex(signature) ||
        signature.length <= 2 ||
        signature.length > 8194 ||
        signature.length % 2 !== 0
      ) {
        return error(401, -32001, "Valid beta wallet proof required", request.id);
      }
      const { factory, factoryData } = operation;
      try {
        const valid = await verifySignature({
          chainId: arbitrum.id,
          address: wallet,
          message: buildBetaSponsorshipMessage(operation, expiresAt),
          signature,
          ...(typeof factory === "string" &&
          isAddress(factory, { strict: false }) &&
          typeof factoryData === "string" &&
          isHex(factoryData)
            ? { factory, factoryData }
            : {}),
        });
        if (!valid) return error(401, -32001, "Valid beta wallet proof required", request.id);
      } catch (cause) {
        reportUnavailable("beta-sponsorship", "wallet_proof", cause);
        return error(503, -32004, "Beta wallet proof could not be verified", request.id);
      }
    }

    try {
      const result = await requestBetaPaymasterData(config, request);
      if (result) return jsonNoStore(c, { jsonrpc: "2.0", id: request.id, result });
    } catch {
      // Transport errors can contain the upstream URL and its credential.
    }
    return error(502, -32002, "Paymaster request failed", request.id);
  };

  for (const path of [sponsorshipPath, challengePath]) {
    app.options(path, preflight);
    app.post(path, handleSponsorship);
  }
}
