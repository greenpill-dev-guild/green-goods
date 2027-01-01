import { PUBLIC_AGENT_ROUTES } from "@green-goods/shared/public-contracts/routes";
import {
  WEEKLY_STEWARD_PILOT,
  describeStewardAudio,
  parseStewardReflection,
  reflectionPurpose,
} from "@green-goods/shared/public-contracts/steward-pilot";
import { getCampaignCookieJarPayoutAsset } from "@green-goods/shared/utils/cookie-jar-campaign";
import type { Hono } from "hono";
import {
  createPublicClient,
  erc20Abi,
  http,
  isAddress,
  isAddressEqual,
  isHash,
  parseEventLogs,
  parseUnits,
  decodeFunctionData,
  encodeFunctionData,
  parseAbi,
  type Hash,
} from "viem";
import { arbitrum } from "viem/chains";
import { entryPoint07Address, entryPoint07Abi } from "viem/account-abstraction";
import type { Address } from "@green-goods/shared/types/domain";
import { captureAgentException } from "../../services/analytics";
import { loggers } from "../../services/logger";
import { decodeKernelCalls } from "../../services/beta-sponsorship";
import { resolveAgentRpcUrl } from "../../services/agent-rpc";
import { getDB } from "../../services/db";
import { readBodyWithLimit, readLimitedJsonBody } from "../http/body";
import {
  checkOrigin,
  checkRateLimit,
  publicBrowserCorsPreflight,
  publicBrowserCorsResponse,
} from "../http/public";
import { safeError } from "../http/responses";
import type { ApiRouteContext } from "../http/route-context";

// The deployed jar emits no withdrawal event. For a bundled Kernel withdrawal
// verify the exact call and restrict the transfer to that operation's log window.
async function claimTime(hash: Hash, jar: Address, account: Address, purpose: string) {
  const client = createPublicClient({
    chain: arbitrum,
    transport: http(resolveAgentRpcUrl(arbitrum.id)),
  });
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 15000 });
  if (receipt.status !== "success" || receipt.transactionHash.toLowerCase() !== hash) return null;
  const usdc = getCampaignCookieJarPayoutAsset(arbitrum.id, "usdc");
  if (!usdc?.address) return null;
  const currency = usdc.address;
  const amount = parseUnits(WEEKLY_STEWARD_PILOT.amount, usdc.decimals);
  const withdrawal = encodeFunctionData({
    abi: parseAbi(["function withdraw(uint256,string)"]),
    functionName: "withdraw",
    args: [amount, purpose],
  });
  const tx = await client.getTransaction({ hash });
  if (!tx.to || tx.blockHash !== receipt.blockHash || tx.value !== 0n) return null;
  let logs = receipt.logs;
  if (isAddressEqual(tx.to, jar)) {
    if (!isAddressEqual(tx.from, account) || tx.input !== withdrawal) return null;
  } else if (isAddressEqual(tx.to, account)) {
    // Safe proposals reconcile to the relayer's execution transaction. Accept
    // only a successful direct CALL from that Safe to this exact jar.
    try {
      const execution = decodeFunctionData({
        abi: parseAbi([
          "function execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
        ]),
        data: tx.input,
      });
      const [target, value, payload, operation] = execution.args;
      if (!isAddressEqual(target, jar) || value !== 0n || operation !== 0 || payload !== withdrawal)
        return null;
      const success = [true, false]
        .flatMap((indexed) =>
          parseEventLogs({
            abi: parseAbi([
              indexed
                ? "event ExecutionSuccess(bytes32 indexed txHash,uint256 payment)"
                : "event ExecutionSuccess(bytes32 txHash,uint256 payment)",
            ]),
            eventName: "ExecutionSuccess",
            logs: receipt.logs,
          })
        )
        .filter((event) => isAddressEqual(event.address, account));
      if (success.length !== 1) return null;
      logs = logs.filter((log) => log.logIndex < success[0].logIndex);
    } catch {
      return null;
    }
  } else {
    if (!isAddressEqual(tx.to, entryPoint07Address)) return null;
    try {
      const bundle = decodeFunctionData({ abi: entryPoint07Abi, data: tx.input });
      if (bundle.functionName !== "handleOps") return null;
      const ops = bundle.args[0].filter((op) => isAddressEqual(op.sender, account));
      if (ops.length !== 1) return null;
      const calls = decodeKernelCalls(ops[0].callData);
      if (
        calls.length !== 1 ||
        !isAddressEqual(calls[0].target, jar) ||
        calls[0].value !== 0n ||
        calls[0].callData !== withdrawal
      )
        return null;
      const events = parseEventLogs({
        abi: entryPoint07Abi,
        eventName: "UserOperationEvent",
        logs: receipt.logs,
      }).filter((log) => isAddressEqual(log.address, entryPoint07Address));
      const index = events.findIndex(
        (log) => isAddressEqual(log.args.sender, account) && log.args.nonce === ops[0].nonce
      );
      if (index < 0 || !events[index].args.success) return null;
      const start = events[index - 1]?.logIndex ?? -1;
      logs = logs.filter((log) => log.logIndex > start && log.logIndex < events[index].logIndex);
    } catch {
      return null;
    }
  }
  const transfers = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs });
  if (
    !transfers.some(
      (log) =>
        isAddressEqual(log.address, currency) &&
        isAddressEqual(log.args.from, jar) &&
        isAddressEqual(log.args.to, account) &&
        log.args.value === amount
    )
  )
    return null;
  return Number((await client.getBlock({ blockHash: receipt.blockHash })).timestamp);
}

// Text and readiness checks keep their small JSON limit. Bound the stream before
// parsing a multipart recording, even when there is no Content-Length header.
async function readSubmission(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("multipart/form-data;")) {
    const body = await readLimitedJsonBody<Record<string, unknown>>(request, 8192);
    return body.ok ? { ...body, audioBytes: undefined } : body;
  }
  const invalid = {
    ok: false,
    error: safeError("invalid_request", "Invalid recording."),
    status: 400,
  } as const;
  if (!request.body) return invalid;
  const bytes = await readBodyWithLimit(request.body, WEEKLY_STEWARD_PILOT.recordingBytes + 8192);
  if (!bytes) return { ...invalid, status: 413 };
  try {
    const form = await new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": type },
    }).formData();
    const payload = form.get("submission");
    const audio = form.get("audio");
    if (
      typeof payload !== "string" ||
      payload.length > 4096 ||
      !audio ||
      typeof audio === "string" ||
      audio.size > WEEKLY_STEWARD_PILOT.recordingBytes ||
      form.getAll("audio").length !== 1
    )
      return invalid;
    const value: Record<string, unknown> = JSON.parse(payload);
    if (!value || typeof value !== "object" || value.check) return invalid;
    return { ok: true as const, value, audioBytes: new Uint8Array(await audio.arrayBuffer()) };
  } catch {
    return invalid;
  }
}

export function registerStewardReflectionRoute(app: Hono, { deps }: ApiRouteContext) {
  app.options(PUBLIC_AGENT_ROUTES.stewardReflection, (c) => publicBrowserCorsPreflight(c, deps));
  app.post(PUBLIC_AGENT_ROUTES.stewardReflection, async (c) => {
    const origin = checkOrigin(c, deps);
    if (origin) return publicBrowserCorsResponse(c, deps, origin, 403);
    const limited = checkRateLimit(c, deps, "steward_reflection", "submit");
    if (limited) return publicBrowserCorsResponse(c, deps, limited, 429);
    const body = await readSubmission(c.req.raw);
    if (!body.ok) return publicBrowserCorsResponse(c, deps, body.error, body.status);
    const { account, jar, txHash, reflection } = body.value ?? {};
    const configuredJar = process.env.STEWARD_PILOT_JAR?.trim();
    if (body.value?.check === true) {
      return publicBrowserCorsResponse(c, deps, {
        ready:
          typeof jar === "string" &&
          isAddress(jar) &&
          jar.toLowerCase() === configuredJar?.toLowerCase(),
      });
    }
    const answers = parseStewardReflection(reflection);
    const invalid = () =>
      publicBrowserCorsResponse(
        c,
        deps,
        safeError("invalid_request", "No matching weekly claim."),
        400
      );
    if (
      !answers ||
      typeof jar !== "string" ||
      !isAddress(jar) ||
      jar.toLowerCase() !== configuredJar?.toLowerCase() ||
      typeof account !== "string" ||
      !isAddress(account) ||
      typeof txHash !== "string" ||
      !isHash(txHash)
    )
      return invalid();
    let stage = "receipt";
    try {
      if (body.audioBytes) {
        const note = describeStewardAudio(body.audioBytes);
        if (!note || note.digest !== answers.audio?.digest || note.mime !== answers.audio.mime)
          return invalid();
      } else if (answers.audio) return invalid();
      const purpose = reflectionPurpose(answers, jar, account);
      const hash = txHash.toLowerCase() as Hash;
      const claimedAt = await claimTime(hash, jar, account, purpose);
      if (!claimedAt) return invalid();
      stage = "storage";
      if (
        !getDB().saveStewardReflection({
          ...answers,
          audioBytes: body.audioBytes,
          claimedAt,
          purpose,
          jar: jar.toLowerCase() as Address,
          account: account.toLowerCase() as Address,
          txHash: hash,
        })
      )
        return invalid();
      return publicBrowserCorsResponse(c, deps, { ok: true });
    } catch (error) {
      // RPC and SQLite messages can contain the request or bound values.
      const source = "stewardReflection." + stage;
      const failure = new Error("Weekly claim verification failed");
      if (error instanceof Error) failure.name = error.name;
      loggers.api.error({ source, errorType: failure.name }, failure.message);
      captureAgentException(failure, {
        source,
        surface: "api",
        route: PUBLIC_AGENT_ROUTES.stewardReflection,
        method: "POST",
        status: 503,
      });
      return publicBrowserCorsResponse(
        c,
        deps,
        safeError("provider_unavailable", "Could not confirm the claim."),
        503
      );
    }
  });
}
