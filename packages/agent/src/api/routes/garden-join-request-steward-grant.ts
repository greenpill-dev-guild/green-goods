import {
  buildGardenJoinStewardGrantMessage,
  validateGardenJoinStewardGrantProof,
} from "@green-goods/shared/public-contracts/join-requests";
import type { Context } from "hono";
import { checkOrigin, checkRateLimit, publicBrowserCorsResponse } from "../http/public";
import {
  type GardenJoinRequestRouteContext,
  gardenJoinRequestFailure,
  gardenJoinRequestsUnavailable,
  reportGardenJoinRequestUnavailable,
} from "./garden-join-request-auth";

/**
 * Trade a steward's Hub sign-in signature for a steward read grant (PRD-1694), so the Community
 * page lists who is asking without a signature of its own. The grant names no garden and no role:
 * the queue and count routes ask the chain whether the account stewards the garden on every read,
 * so an account that stewards nothing gets a grant that reads nothing. Each proof is used once.
 */
export async function handleGardenJoinRequestStewardGrant(
  c: Context,
  ctx: GardenJoinRequestRouteContext
) {
  const originError = checkOrigin(c, ctx.deps);
  if (originError) return publicBrowserCorsResponse(c, ctx.deps, originError, 403);
  const rateError = checkRateLimit(c, ctx.deps, "join_request_read", "steward-grant");
  if (rateError) return publicBrowserCorsResponse(c, ctx.deps, rateError, 429);
  const chainId = ctx.deps.gardenJoinRequestChainId;
  const verifier = ctx.deps.gardenJoinRequestSignatureVerifier;
  const grants = ctx.deps.gardenJoinRequestCountGrants;
  const store = ctx.store;
  if (!chainId || !verifier || !grants || !store) return gardenJoinRequestsUnavailable(c, ctx);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return gardenJoinRequestFailure(c, ctx, "invalid_request", "Invalid sign-in proof.", 400);
  }
  const now = ctx.deps.now?.() ?? Date.now();
  const validation = validateGardenJoinStewardGrantProof(
    body && typeof body === "object" && "proof" in body ? body.proof : undefined,
    { nowSeconds: Math.floor(now / 1000), allowedChainIds: [chainId] }
  );
  if (!validation.ok) {
    const status = validation.error.errorCode === "signature_expired" ? 401 : 400;
    return publicBrowserCorsResponse(c, ctx.deps, validation.error, status);
  }
  const proof = validation.value;
  // The signed origin must be the one sending it, which `checkOrigin` has already allowed. A page
  // on another origin that collects the signature cannot redeem it from there.
  if (proof.origin !== c.req.header("origin")) {
    return gardenJoinRequestFailure(
      c,
      ctx,
      "signature_invalid",
      "The sign-in origin does not match.",
      401
    );
  }
  const { signature, factory, factoryData, ...message } = proof;
  let stage = "signature_verification";
  try {
    const verified = await verifier({
      chainId: proof.chainId,
      address: proof.accountAddress,
      message: buildGardenJoinStewardGrantMessage(message),
      signature,
      ...(factory && factoryData ? { factory, factoryData } : {}),
    });
    if (!verified) {
      return gardenJoinRequestFailure(
        c,
        ctx,
        "signature_invalid",
        "The sign-in signature is invalid.",
        401
      );
    }
    stage = "proof_claim";
    if (!(await store.claimProof(proof.nonce, new Date(proof.expiresAt * 1000).toISOString()))) {
      return gardenJoinRequestFailure(
        c,
        ctx,
        "signature_invalid",
        "This sign-in proof was already used.",
        401
      );
    }
    const grant = grants.issueStewardRead(
      { chainId: proof.chainId, accountAddress: proof.accountAddress },
      now
    );
    return publicBrowserCorsResponse(c, ctx.deps, { ok: true, grant });
  } catch (error) {
    reportGardenJoinRequestUnavailable("steward_grant", stage, error);
    return gardenJoinRequestsUnavailable(c, ctx);
  }
}
