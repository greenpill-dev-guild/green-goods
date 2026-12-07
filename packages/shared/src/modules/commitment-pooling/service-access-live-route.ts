import EscrowABI from "@green-goods/contracts/abis/GnosisVoucherEscrow.json";
import ServiceOffersABI from "@green-goods/contracts/abis/ICommitmentServiceOffers.json";
import AcceptanceABI from "@green-goods/contracts/abis/ICommitmentVoucherAcceptance.json";
import SourceABI from "@green-goods/contracts/abis/VoucherRedemptionModule.json";
import {
  type Abi,
  decodeEventLog,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getContractAddress,
  type Hex,
  keccak256,
  parseAbi,
} from "viem";
import type { Address } from "../../types/domain";
import type { ServiceChainRead } from "./service-access-chain";
import { serviceAddress as address, serviceUint as uint } from "./service-access-chain-values";
import type { ServiceDeploymentPin, ServiceLiveRoute } from "./service-access-live-config";
import { ERC1967_IMPLEMENTATION_SLOT, implementationMatchesPin } from "./proxy-implementation-pin";

const OWNER = parseAbi(["function owner() view returns (address)"]);
const TOKEN = [...OWNER, ...erc20Abi];
const SAFE_UPGRADE = parseAbi([
  "function execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,bytes signatures) returns (bool)",
  "event ExecutionSuccess(bytes32 txHash,uint256 payment)",
  "event ExecutionFailure(bytes32 txHash,uint256 payment)",
  "event Upgraded(address indexed implementation)",
]);
const UPGRADE = parseAbi(["function upgradeTo(address implementation)"]);
// The keyless deterministic deployer takes salt ‖ init code and leaves contractAddress empty.
const CREATE2_DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
const CREATE2_DEPLOYER_RUNTIME =
  "0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The pinned owner, or the access manager the pin names beside it. */
const pinnedOwner = (owner: Address, pin: Pick<ServiceDeploymentPin, "owner" | "accessManager">) =>
  same(owner, pin.owner) || (pin.accessManager !== undefined && same(owner, pin.accessManager));

/**
 * The chain answered, and a reviewed contract no longer matches its pin: an upgrade, a new owner
 * or a changed peer. Retrying cannot clear it; only a reviewed re-pin can. Read failures stay
 * plain errors, so callers can tell the two apart.
 */
export class ServiceRouteChangedError extends Error {
  override name = "ServiceRouteChangedError";
}

export interface ServiceLiveChain {
  read: ServiceChainRead;
  code(chainId: number, account: Address): Promise<Hex>;
  storage(chainId: number, account: Address, slot: Hex): Promise<Hex>;
  receipt(
    chainId: number,
    transactionHash: Hex
  ): Promise<{
    status: string;
    transactionHash: Hex;
    blockNumber: bigint;
    blockHash: Hex;
    to: Address | null;
    contractAddress?: Address | null;
    logs?: readonly { address: Address; topics: readonly Hex[]; data: Hex }[];
  }>;
  transaction(
    chainId: number,
    transactionHash: Hex
  ): Promise<{ from: Address; to: Address | null; input: Hex; value: bigint }>;
  balance(chainId: number, account: Address): Promise<bigint>;
  /**
   * Whether the escrow ever emitted `RedemptionReturnAuthorized` for a setup, from `fromBlock`.
   * The escrow keeps only the ceiling, so a return authorized at zero reads like none without it.
   * Optional: a reader without it leaves that unknown.
   */
  returnAuthorized?(escrow: Address, setupId: Hex, fromBlock: bigint): Promise<boolean>;
}

export async function verifyServiceDeploymentState(
  pin: Omit<ServiceDeploymentPin, "receipt">,
  chainId: number,
  chain: ServiceLiveChain
) {
  const [code, slot, implementation, owner] = await Promise.all([
    chain.code(chainId, pin.address),
    chain.storage(chainId, pin.address, ERC1967_IMPLEMENTATION_SLOT),
    chain.code(chainId, pin.implementation.address),
    chain.read({ chainId, address: pin.address, abi: OWNER, functionName: "owner" }),
  ]);
  if (
    code === "0x" ||
    !same(keccak256(code), pin.runtimeCodeHash) ||
    !implementationMatchesPin(
      slot,
      implementation === "0x" ? null : keccak256(implementation),
      pin.implementation
    ) ||
    !pinnedOwner(address(owner), pin)
  )
    throw new ServiceRouteChangedError(
      "Service deployment receipt, implementation or owner changed"
    );
}
export async function verifyServiceDeployment(
  pin: ServiceDeploymentPin,
  chainId: number,
  chain: ServiceLiveChain
) {
  const [receipt] = await Promise.all([
    chain.receipt(chainId, pin.receipt.transactionHash),
    verifyServiceDeploymentState(pin, chainId, chain),
  ]);
  let targetMatches = [receipt.to, receipt.contractAddress].some(
    (value) => value && same(value, pin.address)
  );
  if (pin.receipt.kind === "create2") {
    const [transaction, deployer] = await Promise.all([
      chain.transaction(chainId, pin.receipt.transactionHash),
      chain.code(chainId, CREATE2_DEPLOYER),
    ]);
    const input = transaction.input;
    targetMatches =
      !receipt.contractAddress &&
      !!receipt.to &&
      same(receipt.to, CREATE2_DEPLOYER) &&
      !!transaction.to &&
      same(transaction.to, CREATE2_DEPLOYER) &&
      transaction.value === 0n &&
      deployer !== "0x" &&
      same(keccak256(deployer), CREATE2_DEPLOYER_RUNTIME) &&
      /^0x(?:[a-f0-9]{2}){33,}$/i.test(input) &&
      same(
        getContractAddress({
          opcode: "CREATE2",
          from: CREATE2_DEPLOYER,
          salt: input.slice(0, 66) as Hex,
          bytecode: `0x${input.slice(66)}`,
        }),
        pin.address
      ) &&
      // The created proxy itself logged in this receipt, so the creation ran here.
      (receipt.logs ?? []).some((log) => same(log.address, pin.address));
  }
  if (pin.receipt.kind === "safe-upgrade") {
    targetMatches = false;
    const transaction = await chain.transaction(chainId, pin.receipt.transactionHash);
    if (
      receipt.to &&
      transaction.to &&
      same(receipt.to, pin.owner) &&
      same(transaction.to, pin.owner) &&
      transaction.value === 0n
    ) {
      const decoded = decodeFunctionData({ abi: SAFE_UPGRADE, data: transaction.input });
      if (decoded.functionName === "execTransaction") {
        const [to, value, data, operation, , baseGas, gasPrice, gasToken, refundReceiver] =
          decoded.args;
        const directUpgrade = encodeFunctionData({
          abi: UPGRADE,
          functionName: "upgradeTo",
          args: [pin.implementation.address as `0x${string}`],
        });
        let successful = false;
        let failed = false;
        let upgraded = false;
        for (const log of receipt.logs ?? []) {
          if (!log.topics[0]) continue;
          try {
            const event = decodeEventLog({
              abi: SAFE_UPGRADE,
              topics: [log.topics[0], ...log.topics.slice(1)],
              data: log.data,
            });
            if (
              same(log.address, pin.owner) &&
              event.eventName === "ExecutionSuccess" &&
              event.args.payment === 0n
            )
              successful = true;
            if (same(log.address, pin.owner) && event.eventName === "ExecutionFailure")
              failed = true;
            if (
              same(log.address, pin.address) &&
              event.eventName === "Upgraded" &&
              same(event.args.implementation, pin.implementation.address)
            )
              upgraded = true;
          } catch {
            /* Other receipt events do not establish this upgrade. */
          }
        }
        targetMatches =
          same(to, pin.address) &&
          value === 0n &&
          same(data, directUpgrade) &&
          operation === 0 &&
          baseGas === 0n &&
          gasPrice === 0n &&
          /^0x0{40}$/i.test(gasToken) &&
          /^0x0{40}$/i.test(refundReceiver) &&
          successful &&
          !failed &&
          upgraded;
      }
    }
  }
  if (
    receipt.status !== "success" ||
    !same(receipt.transactionHash, pin.receipt.transactionHash) ||
    receipt.blockNumber !== pin.receipt.blockNumber ||
    !same(receipt.blockHash, pin.receipt.blockHash) ||
    !targetMatches
  )
    throw new ServiceRouteChangedError(
      "Service deployment receipt, implementation or owner changed"
    );
}

/** Proxy bytecode alone does not identify its implementation or authority. */
export async function verifyServiceLiveRoute(route: ServiceLiveRoute, chain: ServiceLiveChain) {
  if (
    route.sourceChainId !== 42161 ||
    !route.id ||
    !Number.isSafeInteger(route.revision) ||
    route.revision < 1 ||
    !route.assets.length ||
    !route.buyerGardens.length
  )
    throw new ServiceRouteChangedError("Invalid reviewed service route");
  await Promise.all([
    verifyServiceDeployment(route.core, 42161, chain),
    verifyServiceDeployment(route.source, 42161, chain),
    verifyServiceDeployment(route.destination, 100, chain),
  ]);
  const read = (chainId: number, account: Address, abi: Abi, functionName: string) =>
    chain.read({ chainId, address: account, abi, functionName });
  const [service, voucher, module, core] = await Promise.all([
    read(42161, route.core.address, ServiceOffersABI as Abi, "serviceOfferProtocolVersion"),
    read(42161, route.core.address, AcceptanceABI as Abi, "voucherAcceptanceProtocolVersion"),
    read(42161, route.core.address, AcceptanceABI as Abi, "voucherServiceSetupModule"),
    read(42161, route.source.address, SourceABI as Abi, "commitmentPooling"),
  ]);
  if (
    service !== 1 ||
    voucher !== 1 ||
    !same(address(module), route.source.address) ||
    !same(address(core), route.core.address)
  )
    throw new ServiceRouteChangedError("Service protocol or core pin changed");
  await Promise.all(
    [
      {
        pin: route.source,
        local: 42161,
        remote: 100,
        peer: route.destination.address,
        abi: SourceABI,
      },
      {
        pin: route.destination,
        local: 100,
        remote: 42161,
        peer: route.source.address,
        abi: EscrowABI,
      },
    ].map(async ({ pin, local, remote, peer, abi }) => {
      const [guardian, router, localChain, remoteChain, remotePeer, selector] = await Promise.all(
        [
          "guardian",
          "CCIP_ROUTER",
          "LOCAL_CHAIN_ID",
          "remoteChainId",
          "remotePeer",
          "remoteChainSelector",
        ].map((fn) => read(local, pin.address, abi as Abi, fn))
      );
      if (
        same(pin.owner, pin.guardian) ||
        !same(address(guardian), pin.guardian) ||
        !same(address(router), pin.router) ||
        uint(localChain) !== BigInt(local) ||
        uint(remoteChain) !== BigInt(remote) ||
        !same(address(remotePeer), peer) ||
        uint(selector, 64) !== pin.remoteSelector
      )
        throw new ServiceRouteChangedError("Service peer or recovery authority changed");
    })
  );
  await Promise.all(
    route.assets.map(async (asset) => {
      const token = (functionName: string) =>
        chain.read({ chainId: 100, address: asset.token, abi: TOKEN, functionName });
      const [code, slot, implementation, issuer, symbol, decimals] = await Promise.all([
        chain.code(100, asset.token),
        chain.storage(100, asset.token, ERC1967_IMPLEMENTATION_SLOT),
        chain.code(100, asset.implementation.address),
        token("owner"),
        token("symbol"),
        token("decimals"),
      ]);
      if (
        code === "0x" ||
        !same(keccak256(code), asset.runtimeCodeHash) ||
        !implementationMatchesPin(
          slot,
          implementation === "0x" ? null : keccak256(implementation),
          asset.implementation
        ) ||
        // Snapshots show the route's issuer, symbol and decimals, so the token must still agree.
        !same(address(issuer), asset.issuer) ||
        symbol !== asset.symbol ||
        decimals !== asset.decimals
      )
        throw new ServiceRouteChangedError("Service voucher token changed");
    })
  );
}
