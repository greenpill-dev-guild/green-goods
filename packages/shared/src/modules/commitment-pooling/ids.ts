const hex = (value: string) => value.toLowerCase();

export const getCommitmentPoolId = (chainId: number, poolId: bigint) => `${chainId}-${poolId}`;
export const getCommitmentCycleId = (chainId: number, cycleId: bigint) => `${chainId}-${cycleId}`;
export const getCommitmentId = (chainId: number, commitmentId: bigint) =>
  `${chainId}-${commitmentId}`;
export const getCommitmentPayoutPlanId = (chainId: number, payoutPlanId: bigint) =>
  `${chainId}-${payoutPlanId}`;
export const getCommitmentSeriesId = (chainId: number, seriesId: bigint) =>
  `${chainId}-${seriesId}`;
export const getNeedCommitmentIndexId = (chainId: number, needUID: string) =>
  `${chainId}-${hex(needUID)}`;
export const getCommitmentExchangeId = (
  chainId: number,
  poolId: bigint,
  commitmentIdA: bigint,
  commitmentIdB: bigint
) => `${chainId}-EXCHANGE-${poolId}-${commitmentIdA}-${commitmentIdB}`;
