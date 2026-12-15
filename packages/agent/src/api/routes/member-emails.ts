import {
  type Address,
  MEMBER_EMAIL_READ_LIMIT,
  MEMBER_EMAIL_ROLES,
  type MemberEmailApiError,
  type MemberEmailLocale,
  normalizeMemberEmail,
  PUBLIC_AGENT_ROUTES,
} from "@green-goods/shared/public-contracts";
import { decodeGardenJoinStewardAuthorization } from "@green-goods/shared/public-contracts/join-requests";
import type { Context, Hono } from "hono";
import { MemberEmailAccountError } from "../../services/member-email-accounts";
import { memberEmailGraceCutoff } from "../../services/member-emails";
import { MemberEmailNoticeError } from "../../services/member-email-notice";
import { loggers } from "../../services/logger";
import type { PublicRouteClass } from "../public-protection";
import { readLimitedJsonBody } from "../http/body";
import {
  checkMaterialRateLimit,
  checkOrigin,
  checkRateLimit,
  publicBrowserCorsPreflight,
  publicBrowserCorsResponse,
} from "../http/public";
import type { ApiRouteContext } from "../http/route-context";
import type { ServerDeps } from "../http/server.types";

const log = loggers.api;
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const LOCALES: readonly MemberEmailLocale[] = ["en", "es", "pt"];
/** An email, a garden and a role fit in a few hundred bytes. */
const SMALL_BODY_LIMIT_BYTES = 2 * 1024;
/** A full page of addresses is about 9 KB. */
const READ_BODY_LIMIT_BYTES = 16 * 1024;
/** A node a block behind the Hub's can miss the role an add just gave, so it is read again. */
const ROLE_READ_RETRY_DELAYS_MS = [1_000, 2_000] as const;

type Route = {
  name: "account" | "notice" | "read";
  path: string;
  ipClass: PublicRouteClass;
  stewardClass: PublicRouteClass;
  bodyLimit: number;
};

/** What every route reads before its own work: the garden, the chain and the steward. */
type Authorized<T> = { body: T; chainId: number; garden: Address; steward: Address; now: number };

function refusal(
  errorCode: MemberEmailApiError["errorCode"],
  message: string
): MemberEmailApiError {
  return { ok: false, errorCode, message };
}

function normalizeAddress(value: unknown): Address | null {
  return typeof value === "string" && ADDRESS_PATTERN.test(value)
    ? (value.toLowerCase() as Address)
    : null;
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : typeof error);

/**
 * The steps every member-email route takes before its own work, in order: origin (403), the
 * per-address budget (429), the feature's pieces (503 `provider_unavailable`), the body (413, or
 * 400 `invalid_request` or the parser's own refusal), the chain (400 `chain_unsupported`), the
 * steward read grant (401 `grant_required`), the steward's own budget (429), and the chain's word
 * that the garden is a Green Goods garden and that the grant's account stewards or owns it (403
 * `garden_role_required`). The garden is proven first: a contract anyone deploys can answer its
 * role views however it likes.
 */
async function authorize<T>(
  c: Context,
  deps: ServerDeps,
  route: Route,
  ready: boolean,
  parse: (raw: Record<string, unknown>) => T | MemberEmailApiError
): Promise<{ ok: true; value: Authorized<T> } | { ok: false; response: Response }> {
  const fail = (body: unknown, status: number) => ({
    ok: false as const,
    response: publicBrowserCorsResponse(c, deps, body, status),
  });
  const originError = checkOrigin(c, deps);
  if (originError) return fail(originError, 403);
  const rateError = checkRateLimit(c, deps, route.ipClass, route.name);
  if (rateError) return fail(rateError, 429);
  const chainId = deps.gardenJoinRequestChainId;
  const grants = deps.gardenJoinRequestCountGrants;
  const stewardship = deps.gardenJoinRequestChainReader;
  const gardens = deps.memberEmailChainReader;
  if (!ready || !chainId || !grants || !stewardship || !gardens || !deps.memberEmailStore) {
    return fail(refusal("provider_unavailable", "Adding members by email is unavailable."), 503);
  }

  const read = await readLimitedJsonBody<unknown>(c.req.raw, route.bodyLimit);
  if (!read.ok) return fail(read.error, read.status);
  const raw = read.value;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return fail(refusal("invalid_request", "Invalid request."), 400);
  }
  const fields = raw as Record<string, unknown>;
  const garden = normalizeAddress(fields.garden);
  if (!garden || typeof fields.chainId !== "number" || !Number.isSafeInteger(fields.chainId)) {
    return fail(refusal("invalid_request", "Invalid request."), 400);
  }
  const body = parse(fields);
  if (body && typeof body === "object" && "ok" in body && body.ok === false) return fail(body, 400);
  if (fields.chainId !== chainId) {
    return fail(refusal("chain_unsupported", "Unsupported chain."), 400);
  }

  const now = deps.now?.() ?? Date.now();
  const token = decodeGardenJoinStewardAuthorization(c.req.header("authorization"));
  const subject = token ? grants.verify(token, now, "steward_read") : undefined;
  if (subject?.scope !== "steward_read" || subject.chainId !== chainId) {
    return fail(refusal("grant_required", "Sign in to the Hub again."), 401);
  }
  const steward = subject.accountAddress.toLowerCase() as Address;
  const stewardRateError = checkMaterialRateLimit(deps, route.stewardClass, steward);
  if (stewardRateError) return fail(stewardRateError, 429);
  try {
    if (
      !(await gardens.isGreenGoodsGarden(garden)) ||
      !(await stewardship.canManage(garden, steward))
    ) {
      return fail(refusal("garden_role_required", "A steward or owner role is required."), 403);
    }
  } catch (error) {
    log.warn(
      { route: route.name, stage: "steward_role", errorName: errorName(error) },
      "Member email route unavailable"
    );
    return fail(refusal("provider_unavailable", "Adding members by email is unavailable."), 503);
  }
  return { ok: true, value: { body: body as T, chainId, garden, steward, now } };
}

const ROUTES = {
  account: {
    name: "account",
    path: PUBLIC_AGENT_ROUTES.memberEmailAccount,
    ipClass: "member_email_account",
    stewardClass: "member_email_account_steward",
    bodyLimit: SMALL_BODY_LIMIT_BYTES,
  },
  notice: {
    name: "notice",
    path: PUBLIC_AGENT_ROUTES.memberEmailNotice,
    ipClass: "member_email_notice",
    stewardClass: "member_email_notice_steward",
    bodyLimit: SMALL_BODY_LIMIT_BYTES,
  },
  read: {
    name: "read",
    path: PUBLIC_AGENT_ROUTES.memberEmailRead,
    ipClass: "member_email_read",
    stewardClass: "member_email_read_steward",
    bodyLimit: READ_BODY_LIMIT_BYTES,
  },
} as const satisfies Record<Route["name"], Route>;

/**
 * Adding a garden member by email, from the Hub (contract: `public-contracts/member-emails`).
 * The routes are always mounted so the Hub gets a typed refusal while the feature is off.
 */
export function registerMemberEmailRoutes(app: Hono, ctx: ApiRouteContext): void {
  const { deps } = ctx;
  const unavailable = () =>
    refusal("provider_unavailable", "Adding members by email is unavailable.");
  // Each path is named where it is mounted, so the generated API reference can read it.
  app.options(PUBLIC_AGENT_ROUTES.memberEmailAccount, (c) => publicBrowserCorsPreflight(c, deps));
  app.options(PUBLIC_AGENT_ROUTES.memberEmailNotice, (c) => publicBrowserCorsPreflight(c, deps));
  app.options(PUBLIC_AGENT_ROUTES.memberEmailRead, (c) => publicBrowserCorsPreflight(c, deps));

  // 200 { address, created }; 400 `invalid_email`; 409 `account_not_ready`.
  app.post(PUBLIC_AGENT_ROUTES.memberEmailAccount, async (c) => {
    const accounts = deps.memberEmailAccounts;
    // No one is added by email unless they can be told: the notice sender is part of the feature.
    const ready = Boolean(accounts && deps.memberEmailNotices);
    const auth = await authorize(c, deps, ROUTES.account, ready, (raw) => {
      if (typeof raw.email !== "string") return refusal("invalid_request", "Invalid request.");
      return normalizeMemberEmail(raw.email) ?? refusal("invalid_email", "Enter a valid email.");
    });
    if (!auth.ok) return auth.response;
    const { body: email, chainId, garden, steward, now } = auth.value;
    const respond = (body: unknown, status = 200) =>
      publicBrowserCorsResponse(c, deps, body, status);
    try {
      const account = await accounts!.resolve(email);
      deps.memberEmailStore!.saveEmailLink({
        address: account.address,
        email,
        chainId,
        garden,
        addedBy: steward,
        now: new Date(now).toISOString(),
      });
      return respond({ ok: true, address: account.address, created: account.created });
    } catch (error) {
      if (error instanceof MemberEmailAccountError && error.code === "account_not_ready") {
        return respond(
          refusal(
            "account_not_ready",
            "This email's account is not ready yet. Try again after its first sign-in."
          ),
          409
        );
      }
      log.warn(
        {
          route: "account",
          errorName: errorName(error),
          reason: error instanceof MemberEmailAccountError ? error.message : undefined,
          status: error instanceof MemberEmailAccountError ? error.status : undefined,
        },
        "Member email route unavailable"
      );
      return respond(unavailable(), 503);
    }
  });

  // 200 { sent }; 409 `role_not_held` (the add has not landed); 404 `not_found` (no email here).
  app.post(PUBLIC_AGENT_ROUTES.memberEmailNotice, async (c) => {
    const roles = deps.memberEmailChainReader;
    const notices = deps.memberEmailNotices;
    const auth = await authorize(c, deps, ROUTES.notice, Boolean(notices), (raw) => {
      const address = normalizeAddress(raw.address);
      const role = MEMBER_EMAIL_ROLES.find((candidate) => candidate === raw.role);
      const locale = LOCALES.find((candidate) => candidate === raw.locale);
      return address && role && locale
        ? { address, role, locale }
        : refusal("invalid_request", "Invalid request.");
    });
    if (!auth.ok) return auth.response;
    const { body, chainId, garden, now } = auth.value;
    const respond = (payload: unknown, status = 200) =>
      publicBrowserCorsResponse(c, deps, payload, status);
    const store = deps.memberEmailStore!;
    let stage = "role_read";
    try {
      const retryDelays = deps.memberEmailRoleRetryDelaysMs ?? ROLE_READ_RETRY_DELAYS_MS;
      let held = await roles!.holdsRole(garden, body.address, body.role);
      for (const delay of retryDelays) {
        if (held) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        held = await roles!.holdsRole(garden, body.address, body.role);
      }
      if (!held) {
        return respond(refusal("role_not_held", "This person does not hold that role yet."), 409);
      }
      stage = "email_read";
      const [linked] = store.linkedEmails(chainId, garden, [body.address]);
      if (!linked?.email) return respond(refusal("not_found", "No email for this member."), 404);
      const claim = { address: body.address, chainId, garden, role: body.role };
      if (!store.claimNotice({ ...claim, now: new Date(now).toISOString() })) {
        return respond({ ok: true, sent: false });
      }
      stage = "send";
      try {
        await notices!.send({
          to: linked.email,
          gardenName: await roles!.gardenName(garden),
          role: body.role,
          locale: body.locale,
          idempotencyKey: `member-notice:${chainId}:${garden}:${body.address}:${body.role}`,
        });
      } catch (error) {
        store.releaseNotice(claim);
        throw error;
      }
      return respond({ ok: true, sent: true });
    } catch (error) {
      log.warn(
        {
          route: "notice",
          stage,
          errorName: errorName(error),
          status: error instanceof MemberEmailNoticeError ? error.status : undefined,
        },
        "Member email route unavailable"
      );
      return respond(unavailable(), 503);
    }
  });

  // 200 { emails }: only accounts that hold a role here and were added here by email.
  app.post(PUBLIC_AGENT_ROUTES.memberEmailRead, async (c) => {
    const roles = deps.memberEmailChainReader;
    const auth = await authorize(c, deps, ROUTES.read, true, (raw) => {
      const list = raw.addresses;
      if (!Array.isArray(list) || list.length > MEMBER_EMAIL_READ_LIMIT) {
        return refusal("invalid_request", "Invalid request.");
      }
      const addresses = list.map(normalizeAddress);
      return addresses.every((address) => address !== null)
        ? [...new Set(addresses as Address[])]
        : refusal("invalid_request", "Invalid request.");
    });
    if (!auth.ok) return auth.response;
    const { body: addresses, chainId, garden, now } = auth.value;
    const respond = (payload: unknown, status = 200) =>
      publicBrowserCorsResponse(c, deps, payload, status);
    const store = deps.memberEmailStore!;
    try {
      const linked = store.linkedEmails(chainId, garden, addresses);
      if (linked.length === 0) return respond({ ok: true, emails: {} });
      const holding = await roles!.holdingAnyRole(
        garden,
        linked.map((link) => link.address)
      );
      const emails: Record<string, string> = {};
      const unheld: Address[] = [];
      linked.forEach((link, index) => {
        if (holding[index] === true && link.email) emails[link.address] = link.email;
        if (holding[index] === false) unheld.push(link.address);
      });
      const unreadable = linked.filter((link) => link.email === null).length;
      if (unreadable > 0) log.warn({ unreadable }, "Member emails that no longer decrypt");
      // The person holds no role: once the add has had its grace period, the link goes.
      store.dropLinks(chainId, garden, unheld, memberEmailGraceCutoff(now));
      return respond({ ok: true, emails });
    } catch (error) {
      log.warn({ route: "read", errorName: errorName(error) }, "Member email route unavailable");
      return respond(unavailable(), 503);
    }
  });
}
