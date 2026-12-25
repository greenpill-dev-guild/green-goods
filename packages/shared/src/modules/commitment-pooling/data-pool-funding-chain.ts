import { BOOLEAN_PAUSED_ABI, GOOD_DOLLAR_ABI } from "../../utils/blockchain/abis/goodDollar";
import type { PublicClient } from "viem";

import { createPublicClientForChain } from "../../config/pimlico";
import type { Address } from "../../types/domain";
import {
  COMMAND_FEE_RESERVE_ABI,
  type CommandFeeReserve,
  readCommandFeeReserve,
} from "./command-fee-reserve";
import {
  allowanceTuple,
  commandRecordExecutor,
  EXECUTOR_ABI,
  type PoolFundingLiveRoute,
  periodSpendTuple,
  ROLES_ALLOWANCE_ABI,
  routePricing,
  routeTuple,
  SETTLEMENT_COMMAND_RECORD_ABI,
  SETTLEMENT_ROUTE_ABI,
  settledRead,
} from "./data-pool-funding-chain-support";
import type { PoolFundingLedger } from "./data-pool-funding-indexed";
import type {
  PoolFundingBalanceRead,
  PoolFundingCommandExecutor,
  PoolFundingFeeQuote,
} from "./pool-funding";
import { calculateEffectiveZodiacAllowance } from "./pool-funding-calculations";

const FEE_QUOTE_CONCURRENCY = 8;

interface DirectReadResult {
  balance: PoolFundingBalanceRead | null;
  sourcePaused: boolean | null;
  executorPaused: boolean | null;
  commandExecutors: PoolFundingCommandExecutor[];
  tokenPaused: boolean | null;
  liveRoute: PoolFundingLiveRoute | null;
  feePolicy: { maxFeeBps: number; maxFeeAmount: bigint } | null;
  feeQuotes: PoolFundingFeeQuote[];
  rolesAllowanceRemaining: bigint | null;
  periodAllowanceRemaining: bigint | null;
  maxTransferAmount: bigint | null;
  maxBatchAmount: bigint | null;
  batchSizeLimit: number | null;
  commandFeeReserve: CommandFeeReserve | null;
  nativeFeeBalance: bigint | null;
  acknowledgmentFeeReserveLow: boolean | null;
}

export async function readPoolFundingChain(
  ledger: PoolFundingLedger,
  garden: Address,
  createClient: (chainId: number) => PublicClient = createPublicClientForChain as (
    chainId: number
  ) => PublicClient,
  now = Math.floor(Date.now() / 1_000)
): Promise<DirectReadResult> {
  const source = ledger.sourceConfiguration;
  const executor = ledger.executorConfiguration;
  const safe = ledger.route?.safe ?? ledger.account?.account ?? null;
  if (!source || !executor || !safe) {
    return {
      balance: null,
      sourcePaused: null,
      executorPaused: null,
      commandExecutors: [],
      tokenPaused: null,
      liveRoute: null,
      feePolicy: null,
      feeQuotes: [],
      rolesAllowanceRemaining: null,
      periodAllowanceRemaining: null,
      maxTransferAmount: null,
      maxBatchAmount: null,
      batchSizeLimit: null,
      commandFeeReserve: null,
      nativeFeeBalance: null,
      acknowledgmentFeeReserveLow: null,
    };
  }
  const sourceClient = createClient(source.chainId);
  const celoClient = createClient(executor.chainId);
  const blockNumber = await settledRead(celoClient.getBlockNumber());
  const block =
    blockNumber === null ? null : await settledRead(celoClient.getBlock({ blockNumber }));
  const [
    balanceValue,
    sourcePaused,
    executorPaused,
    tokenPaused,
    routeValue,
    feeBps,
    feeAmount,
    maxTransfer,
    maxBatch,
    maxBatchSize,
    periodDuration,
    maxPeriod,
    periodSpendValue,
    nativeFeeBalance,
    acknowledgmentFeeReserveLow,
    commandFeeReserve,
  ] = await Promise.all([
    blockNumber === null
      ? Promise.resolve(null)
      : settledRead(
          celoClient.readContract({
            address: executor.gDollarToken,
            abi: GOOD_DOLLAR_ABI,
            functionName: "balanceOf",
            args: [safe],
            blockNumber,
          })
        ),
    settledRead(
      sourceClient.readContract({
        address: source.localContract,
        abi: BOOLEAN_PAUSED_ABI,
        functionName: "paused",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "paused",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.gDollarToken,
        abi: GOOD_DOLLAR_ABI,
        functionName: "paused",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "gardenRouteOf",
        args: [garden],
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "maxFeeBps",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "maxFeeAmount",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "maxTransferAmount",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "maxBatchAmount",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "maxBatchSize",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "periodDuration",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "maxPeriodAmount",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "gardenPeriodSpend",
        args: [garden],
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "nativeFeeBalance",
      })
    ),
    settledRead(
      celoClient.readContract({
        address: executor.localContract,
        abi: EXECUTOR_ABI,
        functionName: "isAcknowledgmentFeeReserveLow",
      })
    ),
    transferToQuote(ledger, safe, (executionKey) =>
      Promise.all([
        settledRead(
          sourceClient.readContract({
            address: source.localContract,
            abi: SETTLEMENT_COMMAND_RECORD_ABI,
            functionName: "commandRecord",
            args: [executionKey],
          })
        ),
        settledRead(
          sourceClient.readContract({
            address: source.localContract,
            abi: SETTLEMENT_ROUTE_ABI,
            functionName: "ccipRoute",
          })
        ),
      ])
    ).then((quoteFor) =>
      readCommandFeeReserve(
        (functionName, args) =>
          sourceClient.readContract({
            address: source.localContract,
            abi: COMMAND_FEE_RESERVE_ABI,
            functionName,
            args,
          }),
        quoteFor
      )
    ),
  ]);
  const liveRoute = routeTuple(routeValue);
  const commandExecutors = await readCommandExecutors({
    ledger,
    safe,
    sourceModule: source.localContract,
    sourceClient,
    celoClient,
    current: {
      executor: executor.localContract,
      paused: typeof executorPaused === "boolean" ? executorPaused : null,
    },
  });
  const allowanceValue = liveRoute
    ? await settledRead(
        celoClient.readContract({
          address: liveRoute.rolesModifier,
          abi: ROLES_ALLOWANCE_ABI,
          functionName: "allowances",
          args: [liveRoute.allowanceKey],
        })
      )
    : null;
  const allowance = allowanceTuple(allowanceValue);
  const spend = periodSpendTuple(periodSpendValue);
  const chainTimestamp = block ? BigInt(block.timestamp) : null;
  const maxPeriodAmount = typeof maxPeriod === "bigint" ? maxPeriod : null;
  const duration = typeof periodDuration === "bigint" ? periodDuration : null;
  const spendExpired = Boolean(
    spend &&
      duration !== null &&
      chainTimestamp !== null &&
      chainTimestamp >= spend.periodStartedAt + duration
  );
  const periodAllowanceRemaining =
    maxPeriodAmount === null || !spend || chainTimestamp === null
      ? null
      : spendExpired
        ? maxPeriodAmount
        : maxPeriodAmount > spend.amount
          ? maxPeriodAmount - spend.amount
          : 0n;
  const feePolicy =
    (typeof feeBps === "number" || typeof feeBps === "bigint") && typeof feeAmount === "bigint"
      ? { maxFeeBps: Number(feeBps), maxFeeAmount: feeAmount }
      : null;

  const openDisbursementIds = new Set(
    ledger.disbursements
      .filter(
        (row) =>
          row.source.toLowerCase() === safe.toLowerCase() &&
          row.state !== "CONFIRMED" &&
          row.state !== "CANCELLED"
      )
      .map((row) => row.disbursementId.toString())
  );
  const indexedDisbursementIds = new Set(
    ledger.disbursements.map((row) => row.disbursementId.toString())
  );
  const knownTransfers = [
    ...ledger.disbursements
      .filter((row) => openDisbursementIds.has(row.disbursementId.toString()))
      .map((row) => ({ id: row.id, amount: row.amount, recipient: row.recipient })),
    ...ledger.payoutPlans
      .filter((plan) => plan.finalized)
      .flatMap((plan) => plan.rows)
      .filter(
        (row) =>
          row.disbursementId === null || !indexedDisbursementIds.has(row.disbursementId.toString())
      )
      .map((row) => ({ id: row.id, amount: row.amount, recipient: row.recipient })),
  ];
  const feeQuotes: PoolFundingFeeQuote[] = [];
  for (let start = 0; start < knownTransfers.length; start += FEE_QUOTE_CONCURRENCY) {
    const batch = await Promise.all(
      knownTransfers
        .slice(start, start + FEE_QUOTE_CONCURRENCY)
        .map(async (row): Promise<PoolFundingFeeQuote> => {
          const value = await settledRead(
            celoClient.readContract({
              address: executor.gDollarToken,
              abi: GOOD_DOLLAR_ABI,
              functionName: "getFees",
              args: [row.amount, safe, row.recipient],
            })
          );
          const tuple = value as readonly [bigint, boolean] | null;
          return {
            id: row.id,
            amount: row.amount,
            fee: tuple ? tuple[0] : null,
            senderPays: tuple ? tuple[1] : null,
            recipient: row.recipient,
          };
        })
    );
    feeQuotes.push(...batch);
  }

  return {
    balance:
      typeof balanceValue === "bigint" && blockNumber !== null && block
        ? {
            value: balanceValue,
            blockNumber,
            blockTimestamp: Number(block.timestamp),
            readAt: now,
          }
        : null,
    sourcePaused: typeof sourcePaused === "boolean" ? sourcePaused : null,
    executorPaused: typeof executorPaused === "boolean" ? executorPaused : null,
    commandExecutors,
    tokenPaused: typeof tokenPaused === "boolean" ? tokenPaused : null,
    liveRoute,
    feePolicy,
    feeQuotes,
    rolesAllowanceRemaining:
      allowance && chainTimestamp !== null
        ? calculateEffectiveZodiacAllowance(allowance, chainTimestamp)
        : null,
    periodAllowanceRemaining,
    maxTransferAmount: typeof maxTransfer === "bigint" ? maxTransfer : null,
    maxBatchAmount: typeof maxBatch === "bigint" ? maxBatch : null,
    batchSizeLimit:
      typeof maxBatchSize === "number" || typeof maxBatchSize === "bigint"
        ? Number(maxBatchSize)
        : null,
    commandFeeReserve,
    nativeFeeBalance: typeof nativeFeeBalance === "bigint" ? nativeFeeBalance : null,
    acknowledgmentFeeReserveLow:
      typeof acknowledgmentFeeReserveLow === "boolean" ? acknowledgmentFeeReserveLow : null,
  };
}

/**
 * The transfer out of this Safe whose command prices the next send; null when none does. One still
 * queued is quoted on today's route. A sent one is quoted on the route it was recorded with, so it
 * stands in only while today's route costs the same. A batch member never prices it: the module
 * quotes a member by its whole batch's command, which costs more.
 */
async function transferToQuote(
  ledger: PoolFundingLedger,
  safe: Address,
  readRoute: (executionKey: `0x${string}`) => Promise<[recorded: unknown, current: unknown]>
): Promise<bigint | null> {
  const own = ledger.disbursements
    .filter((row) => row.source.toLowerCase() === safe.toLowerCase() && !row.batchId)
    .sort((left, right) => (left.disbursementId > right.disbursementId ? -1 : 1));
  const queued = own.find((row) => row.state === "QUEUED");
  if (queued) return queued.disbursementId;
  const sent = own.find((row) => row.executionKey);
  if (!sent?.executionKey) return null;
  const [recorded, current] = (await readRoute(sent.executionKey)).map(routePricing);
  return recorded !== null && recorded === current ? sent.disbursementId : null;
}

/**
 * The executor each transfer dispatched from this Safe was recorded for, and whether
 * it is paused. A resend goes to the recorded executor, so during a route change's
 * grace window it can be the previous one, whose pause flag the current executor's
 * read doesn't show.
 */
async function readCommandExecutors(input: {
  ledger: PoolFundingLedger;
  safe: Address;
  sourceModule: Address;
  sourceClient: PublicClient;
  celoClient: PublicClient;
  current: { executor: Address; paused: boolean | null };
}): Promise<PoolFundingCommandExecutor[]> {
  const safe = input.safe.toLowerCase();
  const executionKeys = [
    ...new Set(
      input.ledger.disbursements.flatMap((row) =>
        row.source.toLowerCase() === safe && row.state === "DISPATCHED" && row.executionKey
          ? [row.executionKey.toLowerCase() as `0x${string}`]
          : []
      )
    ),
  ];
  if (executionKeys.length === 0) return [];
  const executors = await Promise.all(
    executionKeys.map(async (executionKey) =>
      commandRecordExecutor(
        await settledRead(
          input.sourceClient.readContract({
            address: input.sourceModule,
            abi: SETTLEMENT_COMMAND_RECORD_ABI,
            functionName: "commandRecord",
            args: [executionKey],
          })
        )
      )
    )
  );
  const pauses = new Map<string, boolean | null>([
    [input.current.executor.toLowerCase(), input.current.paused],
  ]);
  const others = [...new Set(executors.flatMap((executor) => (executor ? [executor] : [])))].filter(
    (executor) => !pauses.has(executor.toLowerCase())
  );
  await Promise.all(
    others.map(async (executor) => {
      const paused = await settledRead(
        input.celoClient.readContract({
          address: executor,
          abi: EXECUTOR_ABI,
          functionName: "paused",
        })
      );
      pauses.set(executor.toLowerCase(), typeof paused === "boolean" ? paused : null);
    })
  );
  return executionKeys.map((executionKey, index) => {
    const executor = executors[index] ?? null;
    return {
      executionKey,
      executor,
      paused: executor ? (pauses.get(executor.toLowerCase()) ?? null) : null,
    };
  });
}
