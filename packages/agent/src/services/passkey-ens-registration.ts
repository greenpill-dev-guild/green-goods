import {
  ENS_REGISTRATION_FLAG,
  memberNameRegistrarAbi,
  type EnsNameRegistration,
} from "@green-goods/shared/public-contracts/ens-registration";
import { normalizePasskeyName } from "@green-goods/shared/public-contracts";
import { validateSlug } from "@green-goods/shared/modules/ens/slug";
import { getNetworkContracts } from "@green-goods/shared/utils/blockchain/contracts";
import {
  createPublicClient,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  isHex,
  namehash,
  parseAbi,
  size,
  zeroAddress,
  type Chain,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { loggableErrorName } from "./loggable-error";
import { loggers } from "./logger";
import {
  createPasskeyAddressDeriver,
  createSqlitePasskeyDirectoryStore,
} from "./passkey-directory-adapters";

const DISABLED = { status: "off" } as const;
const UNAVAILABLE = { status: "unavailable" } as const;
const CONFIRMING = { status: "confirming" } as const;
const INELIGIBLE = { status: "ineligible" } as const;
const GRANT_LIFETIME_SECONDS = 300;
const DAY_SECONDS = 86_400;

async function isRegistrationEnabled(projectToken: string): Promise<boolean> {
  try {
    const response = await fetch("https://us.i.posthog.com/flags?v=2", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: projectToken,
        distinct_id: "green-goods-ens-registration",
        flag_keys_to_evaluate: [ENS_REGISTRATION_FLAG],
        geoip_disable: true,
      }),
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return false;
    const evaluation = (await response.json()) as {
      errorsWhileComputingFlags?: boolean;
      quotaLimited?: string[];
      flags?: Record<string, { enabled?: boolean; variant?: string | null }>;
    };
    const flag = evaluation.flags?.[ENS_REGISTRATION_FLAG];
    return (
      evaluation.errorsWhileComputingFlags === false &&
      !evaluation.quotaLimited?.includes("feature_flags") &&
      flag?.enabled === true &&
      (flag.variant === null || flag.variant === undefined)
    );
  } catch (error) {
    loggers.api.warn(
      { errorName: loggableErrorName(error) },
      "ENS registration flag could not be read; registration stays off"
    );
    return false;
  }
}

const chainReads = parseAbi([
  "function l2Sender() view returns (address)",
  "function ensModule() view returns (address)",
  "function ENS_REGISTRY() view returns (address)",
  "function resolver(bytes32 node) view returns (address)",
  "function addr(bytes32 node) view returns (address)",
  "function isWearerOfHat(address wearer, uint256 hatId) view returns (bool)",
  "function ownerToSlug(address owner) view returns (string)",
  "function available(string name) view returns (bool)",
  "function resolve(string name) view returns (address)",
]);

type RegistrationInput = { userName: unknown; account: unknown; requestGrant: boolean };
export type PasskeyEnsRegistration = (input: RegistrationInput) => Promise<EnsNameRegistration>;

export function createPasskeyEnsRegistration(
  chain: Chain,
  rpcUrl: string,
  ethereumRpcUrl: () => string,
  env = process.env
): PasskeyEnsRegistration | undefined {
  const registrar = env.ENS_MEMBER_REGISTRAR_ADDRESS;
  const { gardenToken: garden } = getNetworkContracts(chain.id);
  const receiver = env.ENS_ETHEREUM_RECEIVER_ADDRESS;
  const key = env.ENS_NAME_GRANT_SIGNING_KEY;
  const posthogToken = env.ENS_REGISTRATION_POSTHOG_KEY?.trim();
  const reserved = env.ENS_APPROVED_GARDEN_NAMES;
  if (
    chain.id !== 42161 ||
    !registrar ||
    !isAddress(registrar) ||
    !garden ||
    isAddressEqual(garden, zeroAddress) ||
    !receiver ||
    !isAddress(receiver) ||
    !key ||
    !isHex(key) ||
    size(key) !== 32 ||
    !posthogToken ||
    !reserved
  )
    return undefined;
  // An explicit roster (including an explicitly empty roster) is required before any grant.
  let reservedNames: Set<string>;
  let signer: ReturnType<typeof privateKeyToAccount>;
  try {
    const names: unknown = JSON.parse(reserved);
    if (
      !Array.isArray(names) ||
      !names.every((name) => typeof name === "string" && validateSlug(name).valid)
    )
      return undefined;
    reservedNames = new Set<string>(names);
    signer = privateKeyToAccount(key);
  } catch {
    return undefined;
  }
  const l2 = createPublicClient({
    chain,
    transport: http(rpcUrl, { timeout: 5_000, retryCount: 0 }),
  });
  const store = createSqlitePasskeyDirectoryStore();
  const derive = createPasskeyAddressDeriver(chain, rpcUrl);
  const registrarRead = { address: registrar, abi: memberNameRegistrarAbi } as const;
  const receiverRead = { address: receiver, abi: chainReads } as const;

  return async ({ userName, account, requestGrant }) => {
    if (typeof userName !== "string" || typeof account !== "string" || !isAddress(account)) {
      return INELIGIBLE;
    }
    const name = normalizePasskeyName(userName);
    if (!name || name.length > 64) return UNAVAILABLE;
    const stored = await store.findByName(name);
    const boundAccount = stored && (await derive(stored));
    if (!boundAccount || !isAddressEqual(boundAccount, account)) return INELIGIBLE;
    if (!(await isRegistrationEnabled(posthogToken))) return DISABLED;

    const l1 = createPublicClient({
      chain: mainnet,
      transport: http(ethereumRpcUrl(), { timeout: 5_000, retryCount: 0 }),
    });
    const [importOpen, attestor, recordedReceiver, activeSender, activeGarden, block] =
      await Promise.all([
        l2.readContract({ ...registrarRead, functionName: "importOpen" }),
        l2.readContract({ ...registrarRead, functionName: "nameAttestor" }),
        l2.readContract({ ...registrarRead, functionName: "l1Receiver" }),
        l1.readContract({ ...receiverRead, functionName: "l2Sender" }),
        l2.readContract({ address: garden, abi: chainReads, functionName: "ensModule" }),
        l2.getBlock(),
      ]);
    if (
      importOpen ||
      !isAddressEqual(attestor, signer.address) ||
      !isAddressEqual(receiver, recordedReceiver) ||
      !isAddressEqual(registrar, activeSender) ||
      !isAddressEqual(registrar, activeGarden)
    )
      return DISABLED;

    const [l2Name, l1Name] = await Promise.all([
      l2.readContract({
        ...registrarRead,
        functionName: "ownerToSlug",
        args: [boundAccount],
        blockNumber: block.number,
      }),
      l1.readContract({ ...receiverRead, functionName: "ownerToSlug", args: [boundAccount] }),
    ]);
    if (l2Name || l1Name) {
      if (l2Name !== l1Name) return CONFIRMING;
      const [holder, registry] = await Promise.all([
        l1.readContract({ ...receiverRead, functionName: "resolve", args: [l1Name] }),
        l1.readContract({ ...receiverRead, functionName: "ENS_REGISTRY" }),
      ]);
      const node = namehash(l1Name + ".greengoods.eth");
      const resolver = await l1.readContract({
        address: registry,
        abi: chainReads,
        functionName: "resolver",
        args: [node],
      });
      if (!isAddressEqual(holder, boundAccount) || isAddressEqual(resolver, zeroAddress)) {
        return CONFIRMING;
      }
      const resolved = await l1.readContract({
        address: resolver,
        abi: chainReads,
        functionName: "addr",
        args: [node],
      });
      return isAddressEqual(resolved, boundAccount)
        ? { status: "registered", name: l1Name }
        : CONFIRMING;
    }
    if (!validateSlug(name).valid || reservedNames.has(name)) return UNAVAILABLE;

    const [availableL2, availableL1, hats, hatId] = await Promise.all([
      l2.readContract({ ...registrarRead, functionName: "available", args: [name] }),
      l1.readContract({ ...receiverRead, functionName: "available", args: [name] }),
      l2.readContract({ ...registrarRead, functionName: "hats" }),
      l2.readContract({ ...registrarRead, functionName: "protocolHatId" }),
    ]);
    if (!availableL1 || !availableL2) return UNAVAILABLE;
    if (isAddressEqual(hats, zeroAddress)) return DISABLED;
    const member = await l2.readContract({
      address: hats,
      abi: chainReads,
      functionName: "isWearerOfHat",
      args: [boundAccount, hatId],
    });
    if (!member) return INELIGIBLE;

    const [used, [left], [cap, , dailyLimit], fee, refunds, balance] = await Promise.all([
      l2.readContract({
        ...registrarRead,
        functionName: "sponsoredClaimUsed",
        args: [boundAccount],
      }),
      l2.readContract({ ...registrarRead, functionName: "sponsoredSendsLeftToday" }),
      l2.readContract({ ...registrarRead, functionName: "sponsorship" }),
      l2.readContract({
        ...registrarRead,
        functionName: "getRegistrationFee",
        args: [name, boundAccount, 0],
      }),
      l2.readContract({ ...registrarRead, functionName: "totalPendingRefunds" }),
      l2.getBalance({ address: registrar }),
    ]);
    if (used || dailyLimit === 0 || cap === 0n || fee > cap || balance < fee + refunds) {
      return { status: "sponsorship-unavailable" };
    }
    if (left === 0n) {
      const retryAt = (Math.floor(Number(block.timestamp) / DAY_SECONDS) + 1) * DAY_SECONDS;
      return { status: "sponsorship-unavailable", retryAt };
    }
    if (!requestGrant) return { status: "ready", checkedAt: Number(block.timestamp) };

    const deadline = Number(block.timestamp) + GRANT_LIFETIME_SECONDS;
    const signature = await signer.signTypedData({
      domain: {
        name: "Green Goods Names",
        version: "1",
        chainId: chain.id,
        verifyingContract: registrar,
      },
      types: {
        NameGrant: [
          { name: "account", type: "address" },
          { name: "name", type: "string" },
          { name: "deadline", type: "uint256" },
        ],
      },
      primaryType: "NameGrant",
      message: { account: boundAccount, name, deadline: BigInt(deadline) },
    });
    return {
      status: "grant",
      grant: {
        chainId: chain.id,
        registrar: getAddress(registrar),
        account: boundAccount,
        name,
        deadline,
        signature,
      },
    };
  };
}
