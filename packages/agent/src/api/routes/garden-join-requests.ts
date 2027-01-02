import type { Address } from "@green-goods/shared/public-contracts";
import {
  decodeGardenJoinCountAuthorization,
  decodeGardenJoinStewardAuthorization,
  GARDEN_JOIN_REQUEST_DEFAULT_PAGE_SIZE,
  GARDEN_JOIN_REQUEST_MAX_PAGE_SIZE,
  GARDEN_JOIN_REQUEST_ROUTES,
  type GardenJoinRequestKind,
} from "@green-goods/shared/public-contracts/join-requests";
import type { Context, Hono } from "hono";
import { toGardenJoinRequestSelfRecord } from "../../services/garden-join-requests";
import {
  checkRateLimit,
  publicBrowserCorsPreflight,
  publicBrowserCorsResponse,
} from "../http/public";
import {
  authenticateGardenJoinRequest,
  claimGardenJoinRequestProof,
  type GardenJoinRequestRouteContext,
  gardenJoinRequestFailure,
  gardenJoinRequestsUnavailable,
  reportGardenJoinRequestUnavailable,
  prepareGardenJoinRequest,
} from "./garden-join-request-auth";
import { createGardenJoinRequestBudget } from "./garden-join-request-budget";
import { handleCreateGardenJoinRequest } from "./garden-join-request-create";
import { handleGardenJoinRequestResolution } from "./garden-join-request-resolution";
import { handleGardenJoinRequestStewardGrant } from "./garden-join-request-steward-grant";
import { trackGardenJoinRequestEvent } from "../../services/analytics";

export function registerGardenJoinRequestRoutes(
  app: Hono,
  ctx: GardenJoinRequestRouteContext
): void {
  app.options(GARDEN_JOIN_REQUEST_ROUTES.collection, (c) =>
    publicBrowserCorsPreflight(c, ctx.deps)
  );
  app.options(GARDEN_JOIN_REQUEST_ROUTES.count, (c) => publicBrowserCorsPreflight(c, ctx.deps));
  app.options(GARDEN_JOIN_REQUEST_ROUTES.mine, (c) => publicBrowserCorsPreflight(c, ctx.deps));
  app.options(GARDEN_JOIN_REQUEST_ROUTES.resolve, (c) => publicBrowserCorsPreflight(c, ctx.deps));
  app.options(GARDEN_JOIN_REQUEST_ROUTES.stewardGrant, (c) =>
    publicBrowserCorsPreflight(c, ctx.deps)
  );
  app.post(GARDEN_JOIN_REQUEST_ROUTES.stewardGrant, (c) =>
    handleGardenJoinRequestStewardGrant(c, ctx)
  );
  app.post(GARDEN_JOIN_REQUEST_ROUTES.collection, (c) => handleCreateGardenJoinRequest(c, ctx));
  app.get(GARDEN_JOIN_REQUEST_ROUTES.collection, (c) => handleList(c, ctx));
  app.get(GARDEN_JOIN_REQUEST_ROUTES.count, (c) => handleCount(c, ctx));
  app.get(GARDEN_JOIN_REQUEST_ROUTES.mine, (c) => handleMine(c, ctx));
  app.delete(GARDEN_JOIN_REQUEST_ROUTES.mine, (c) => handleWithdraw(c, ctx));
  app.post(GARDEN_JOIN_REQUEST_ROUTES.resolve, (c) => handleGardenJoinRequestResolution(c, ctx));
}

async function handleMine(c: Context, ctx: GardenJoinRequestRouteContext) {
  ctx = {
    ...ctx,
    budget: createGardenJoinRequestBudget(ctx.deps.now ?? Date.now, c.req.raw.signal),
  };
  const preflight = prepareGardenJoinRequest(c, ctx);
  if (!preflight.ok) return preflight.response;
  const rateError = checkRateLimit(c, ctx.deps, "join_request_read", preflight.garden);
  if (rateError) return publicBrowserCorsResponse(c, ctx.deps, rateError, 429);
  const authenticated = await authenticateGardenJoinRequest(c, ctx, "read_self");
  if (!authenticated.ok) return authenticated.response;
  const store = ctx.store;
  const chain = ctx.deps.gardenJoinRequestChainReader;
  if (!store || !chain) return gardenJoinRequestsUnavailable(c, ctx);
  const kind = authenticated.proof.kind ?? "garden_membership";
  // Which dependency the request was waiting on, so a 503 names its cause.
  let stage = "store_read";
  try {
    const nowIso = new Date(ctx.deps.now?.() ?? Date.now()).toISOString();
    let request = await ctx.budget!.run(() =>
      store.getMine(preflight.garden, authenticated.proof.accountAddress, nowIso, kind)
    );
    if (request && request.state !== "welcomed") {
      stage = kind === "steward_access" ? "steward_read" : "membership_read";
      if (
        await ctx.budget!.run(() =>
          kind === "steward_access"
            ? chain.isSteward(preflight.garden, authenticated.proof.accountAddress)
            : chain.isMember(preflight.garden, authenticated.proof.accountAddress)
        )
      ) {
        stage = "store_reconcile";
        request = await store.reconcileWelcomed(preflight.garden, request.id, nowIso, kind);
      }
    }
    void trackGardenJoinRequestEvent(
      "join_request_status_checked",
      {
        state: request?.state ?? "none",
        kind,
        is_counterfactual: authenticated.proof.factory !== undefined,
      },
      { garden: preflight.garden, account: authenticated.proof.accountAddress }
    );
    return publicBrowserCorsResponse(c, ctx.deps, {
      ok: true,
      request: request ? toGardenJoinRequestSelfRecord(request) : null,
    });
  } catch (error) {
    reportGardenJoinRequestUnavailable("read_self", stage, error);
    return gardenJoinRequestsUnavailable(c, ctx);
  }
}

async function handleWithdraw(c: Context, ctx: GardenJoinRequestRouteContext) {
  const preflight = prepareGardenJoinRequest(c, ctx);
  if (!preflight.ok) return preflight.response;
  const rateError = checkRateLimit(c, ctx.deps, "join_request_resolve", preflight.garden);
  if (rateError) return publicBrowserCorsResponse(c, ctx.deps, rateError, 429);
  const authenticated = await authenticateGardenJoinRequest(c, ctx, "withdraw");
  if (!authenticated.ok) return authenticated.response;
  const store = ctx.store;
  if (!store) return gardenJoinRequestsUnavailable(c, ctx);
  let stage = "proof_claim";
  try {
    const { requestId, expectedRevision } = authenticated.proof;
    if (!requestId || expectedRevision === undefined) {
      return gardenJoinRequestFailure(
        c,
        ctx,
        "invalid_request",
        "The signed request identity is required.",
        400
      );
    }
    if (!(await claimGardenJoinRequestProof(store, authenticated.proof))) {
      return gardenJoinRequestFailure(
        c,
        ctx,
        "idempotency_conflict",
        "This signed request was already used.",
        409
      );
    }
    stage = "store_withdraw";
    const withdrawn = await store.withdraw({
      gardenAddress: preflight.garden,
      accountAddress: authenticated.proof.accountAddress,
      requestId,
      expectedRevision,
      kind: authenticated.proof.kind ?? "garden_membership",
    });
    if (!withdrawn)
      return gardenJoinRequestFailure(
        c,
        ctx,
        "request_not_found",
        "No pending request was found.",
        404
      );
    void trackGardenJoinRequestEvent(
      "join_request_withdrawn",
      {
        kind: authenticated.proof.kind ?? "garden_membership",
        is_counterfactual: authenticated.proof.factory !== undefined,
      },
      { garden: preflight.garden, account: authenticated.proof.accountAddress }
    );
    return publicBrowserCorsResponse(c, ctx.deps, { ok: true });
  } catch (error) {
    reportGardenJoinRequestUnavailable("withdraw", stage, error);
    return gardenJoinRequestsUnavailable(c, ctx);
  }
}

async function handleList(c: Context, ctx: GardenJoinRequestRouteContext) {
  const preflight = prepareGardenJoinRequest(c, ctx);
  if (!preflight.ok) return preflight.response;
  const rateError = checkRateLimit(c, ctx.deps, "join_request_read", preflight.garden);
  if (rateError) return publicBrowserCorsResponse(c, ctx.deps, rateError, 429);
  if (c.req.query("state") !== "pending") {
    return gardenJoinRequestFailure(
      c,
      ctx,
      "invalid_request",
      "Only pending join requests can be listed.",
      400
    );
  }
  const limitValue = Number(c.req.query("limit") ?? GARDEN_JOIN_REQUEST_DEFAULT_PAGE_SIZE);
  const limit = Number.isSafeInteger(limitValue)
    ? Math.min(Math.max(limitValue, 1), GARDEN_JOIN_REQUEST_MAX_PAGE_SIZE)
    : 0;
  if (!limit) {
    return gardenJoinRequestFailure(c, ctx, "invalid_request", "Invalid page size.", 400);
  }
  const cursor = c.req.query("cursor");
  const reader = await authenticateQueueReader(c, ctx, limit, cursor);
  if (!reader.ok) return reader.response;
  const store = ctx.store;
  const chain = ctx.deps.gardenJoinRequestChainReader;
  if (!store || !chain) return gardenJoinRequestsUnavailable(c, ctx);
  const { kind, chainId, accountAddress } = reader;
  let stage = "role_read";
  try {
    if (!(await chain.canManage(preflight.garden, accountAddress))) {
      return gardenJoinRequestFailure(
        c,
        ctx,
        "garden_role_required",
        "An operator or owner role is required.",
        403
      );
    }
    stage = "store_list";
    const page = await store.listPending(preflight.garden, {
      ...(cursor ? { cursor } : {}),
      limit,
      kind,
      nowIso: new Date(ctx.deps.now?.() ?? Date.now()).toISOString(),
    });
    const items = [];
    const resolvedAt = new Date(ctx.deps.now?.() ?? Date.now()).toISOString();
    stage = kind === "steward_access" ? "steward_read" : "membership_read";
    const readMany =
      kind === "steward_access" ? chain.areStewards?.bind(chain) : chain.areMembers?.bind(chain);
    const readOne =
      kind === "steward_access" ? chain.isSteward.bind(chain) : chain.isMember.bind(chain);
    const membership = readMany
      ? await readMany(
          preflight.garden,
          page.items.map((request) => request.accountAddress)
        )
      : await Promise.all(
          page.items.map((request) => readOne(preflight.garden, request.accountAddress))
        );
    stage = "store_reconcile";
    for (const [index, request] of page.items.entries()) {
      if (membership[index]) {
        await store.reconcileWelcomed(preflight.garden, request.id, resolvedAt, kind);
      } else {
        items.push(request);
      }
    }
    const countGrant = ctx.deps.gardenJoinRequestCountGrants?.issue(
      { chainId, gardenAddress: preflight.garden, accountAddress },
      ctx.deps.now?.() ?? Date.now()
    );
    return publicBrowserCorsResponse(c, ctx.deps, {
      ok: true,
      items,
      rateLimitedRecently:
        ctx.deps.gardenJoinRequestRateLimitPressure?.hasRecent(
          preflight.garden,
          ctx.deps.now?.() ?? Date.now()
        ) ?? false,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      ...(countGrant ? { countGrant } : {}),
    });
  } catch (error) {
    reportGardenJoinRequestUnavailable("list", stage, error);
    return gardenJoinRequestsUnavailable(c, ctx);
  }
}

/**
 * Who reads a garden's queue: a steward read grant from Hub sign-in (PRD-1694), or a signed list
 * proof from a browser without one. Either way the caller still checks the account's role in this
 * garden before anything is read. A grant reads the kind the query names; a proof, the kind and
 * cursor it signed. A count grant never reads the queue: it was issued to read one number.
 */
async function authenticateQueueReader(
  c: Context,
  ctx: GardenJoinRequestRouteContext,
  limit: number,
  cursor: string | undefined
): Promise<
  | { ok: true; kind: GardenJoinRequestKind; chainId: number; accountAddress: Address }
  | { ok: false; response: Response }
> {
  const stewardToken = decodeGardenJoinStewardAuthorization(c.req.header("authorization"));
  if (stewardToken !== null) {
    const queryKind = c.req.query("kind");
    if (
      queryKind !== undefined &&
      queryKind !== "garden_membership" &&
      queryKind !== "steward_access"
    ) {
      return {
        ok: false,
        response: gardenJoinRequestFailure(c, ctx, "invalid_request", "Invalid request kind.", 400),
      };
    }
    const grants = ctx.deps.gardenJoinRequestCountGrants;
    if (!grants) return { ok: false, response: gardenJoinRequestsUnavailable(c, ctx) };
    const subject = grants.verify(stewardToken, ctx.deps.now?.() ?? Date.now(), "steward_read");
    if (
      subject?.scope !== "steward_read" ||
      subject.chainId !== ctx.deps.gardenJoinRequestChainId
    ) {
      return {
        ok: false,
        response: gardenJoinRequestFailure(
          c,
          ctx,
          "signature_invalid",
          "This sign-in authorization is invalid or expired.",
          401
        ),
      };
    }
    return {
      ok: true,
      kind: queryKind ?? "garden_membership",
      chainId: subject.chainId,
      accountAddress: subject.accountAddress,
    };
  }
  const authenticated = await authenticateGardenJoinRequest(c, ctx, "list", {
    state: "pending",
    limit,
  });
  if (!authenticated.ok) return authenticated;
  if ((authenticated.proof.cursor ?? undefined) !== cursor) {
    return {
      ok: false,
      response: gardenJoinRequestFailure(
        c,
        ctx,
        "invalid_request",
        "The signed cursor does not match this page.",
        400
      ),
    };
  }
  return {
    ok: true,
    kind: authenticated.proof.kind ?? "garden_membership",
    chainId: authenticated.proof.chainId,
    accountAddress: authenticated.proof.accountAddress,
  };
}

/**
 * How many requests wait in a garden, for a steward's badge: no signature, no decryption, and no
 * name, note or address in the answer. A row added to the garden by hand counts until a signed
 * queue read returns it and reconciles it, since matching it here would mean decrypting.
 *
 * Without `kind` it is the garden's total, the Members tab's badge; with one, that queue's alone,
 * as the installed app's Gardeners sheet lists only requests to join (PRD-1381). The filter only
 * narrows the same grant's answer, and a kind it does not know is refused, never answered with
 * the total.
 */
async function handleCount(c: Context, ctx: GardenJoinRequestRouteContext) {
  const preflight = prepareGardenJoinRequest(c, ctx);
  if (!preflight.ok) return preflight.response;
  const rateError = checkRateLimit(c, ctx.deps, "join_request_read", preflight.garden);
  if (rateError) return publicBrowserCorsResponse(c, ctx.deps, rateError, 429);
  const kind = c.req.query("kind");
  if (kind !== undefined && kind !== "garden_membership" && kind !== "steward_access") {
    return gardenJoinRequestFailure(c, ctx, "invalid_request", "Invalid request kind.", 400);
  }
  const store = ctx.store;
  const chain = ctx.deps.gardenJoinRequestChainReader;
  const grants = ctx.deps.gardenJoinRequestCountGrants;
  if (!store || !chain || !grants) return gardenJoinRequestsUnavailable(c, ctx);
  const now = ctx.deps.now?.() ?? Date.now();
  const authorization = c.req.header("authorization");
  const stewardToken = decodeGardenJoinStewardAuthorization(authorization);
  const subject =
    stewardToken !== null
      ? grants.verify(stewardToken, now, "steward_read")
      : grants.verify(decodeGardenJoinCountAuthorization(authorization), now, "count");
  // Every bad token gets one answer, before any read, so it says nothing about the garden. A
  // steward grant names no garden; a count grant reads only the garden it was issued for.
  if (
    !subject ||
    (subject.scope === "count" && subject.gardenAddress !== preflight.garden) ||
    subject.chainId !== ctx.deps.gardenJoinRequestChainId
  ) {
    return gardenJoinRequestFailure(
      c,
      ctx,
      "signature_invalid",
      "This count authorization is invalid or expired.",
      401
    );
  }
  const budget = createGardenJoinRequestBudget(ctx.deps.now ?? Date.now, c.req.raw.signal);
  let stage = "role_read";
  try {
    if (!(await budget.run(() => chain.canManage(preflight.garden, subject.accountAddress)))) {
      return gardenJoinRequestFailure(
        c,
        ctx,
        "garden_role_required",
        "An operator or owner role is required.",
        403
      );
    }
    stage = "store_count";
    const waiting = await store.countPending(preflight.garden, new Date(now).toISOString(), kind);
    return publicBrowserCorsResponse(c, ctx.deps, { ok: true, waiting });
  } catch (error) {
    reportGardenJoinRequestUnavailable("count", stage, error);
    return gardenJoinRequestsUnavailable(c, ctx);
  }
}
