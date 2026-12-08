import {
  PUBLIC_AGENT_ROUTES,
  rawCommitmentMetadataCid,
} from "@green-goods/shared/public-contracts";
import type { Hono } from "hono";
import { getDB } from "../../services/db";
import { loggers } from "../../services/logger";
import { readBodyWithLimit, readLimitedJsonBody } from "../http/body";
import {
  checkOrigin,
  checkRateLimit,
  publicBrowserCorsPreflight,
  publicBrowserCorsResponse,
} from "../http/public";
import { safeError } from "../http/responses";
import type { ApiRouteContext } from "../http/route-context";

const REQUEST_LIMIT_BYTES = 512;
const METADATA_LIMIT_BYTES = 64 * 1024;
const RAW_SHA256_CID = /^bafkrei[a-z2-7]{52}$/;

export function registerCommitmentMetadataBackupRoute(app: Hono, { deps }: ApiRouteContext): void {
  app.options(PUBLIC_AGENT_ROUTES.commitmentMetadataBackup, (c) =>
    publicBrowserCorsPreflight(c, deps)
  );
  app.post(PUBLIC_AGENT_ROUTES.commitmentMetadataBackup, async (c) => {
    const originError = checkOrigin(c, deps);
    if (originError) return publicBrowserCorsResponse(c, deps, originError, 403);
    const rateError = checkRateLimit(c, deps, "commitment_metadata_backup", "backup");
    if (rateError) return publicBrowserCorsResponse(c, deps, rateError, 429);

    const body = await readLimitedJsonBody<{ cid?: unknown }>(c.req.raw, REQUEST_LIMIT_BYTES);
    if (!body.ok) return publicBrowserCorsResponse(c, deps, body.error, body.status);
    const cid = body.value?.cid;
    if (typeof cid !== "string" || !RAW_SHA256_CID.test(cid)) {
      return publicBrowserCorsResponse(
        c,
        deps,
        safeError("invalid_request", "Invalid metadata CID."),
        400
      );
    }

    try {
      const bytes = await readVerifiedCommitmentMetadata(cid);
      getDB().saveCommitmentMetadataBackup(cid, bytes);
      return publicBrowserCorsResponse(c, deps, { ok: true, cid });
    } catch (error) {
      loggers.api.warn({ cid, err: error }, "Commitment metadata verification or backup failed");
      return publicBrowserCorsResponse(
        c,
        deps,
        safeError(
          "provider_unavailable",
          "Commitment metadata verification or backup is unavailable."
        ),
        503
      );
    }
  });
}

async function readVerifiedCommitmentMetadata(cid: string): Promise<Uint8Array> {
  const gateway = process.env.PINATA_GATEWAY_URL?.trim() || "https://greengoods.mypinata.cloud";
  const response = await fetch(new URL(`/ipfs/${cid}`, gateway), {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Pinata gateway returned ${response.status}`);
  }
  const bytes = await readBodyWithLimit(response.body, METADATA_LIMIT_BYTES);
  if (!bytes || rawCommitmentMetadataCid(bytes) !== cid) {
    throw new Error("The gateway bytes did not match the commitment metadata CID");
  }
  const metadata: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (
    !metadata ||
    typeof metadata !== "object" ||
    !("title" in metadata) ||
    typeof metadata.title !== "string" ||
    !metadata.title.trim()
  ) {
    throw new Error("The gateway did not return commitment metadata");
  }
  return bytes;
}
