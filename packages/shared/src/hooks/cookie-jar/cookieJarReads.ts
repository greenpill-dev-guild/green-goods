import type { CookieJar } from "../../types/cookie-jar";
import type { Address } from "../../types/domain";
import { COOKIE_JAR_ABI } from "../../utils/blockchain/abis/cookie-jar";

/** One jar's reads, in the order `decodeJars` and `jarCurrencies` find their results. */
export function jarStateReads(address: Address) {
  return [
    { address, abi: COOKIE_JAR_ABI, functionName: "CURRENCY" as const },
    { address, abi: COOKIE_JAR_ABI, functionName: "currencyHeldByJar" as const },
    { address, abi: COOKIE_JAR_ABI, functionName: "maxWithdrawal" as const },
    { address, abi: COOKIE_JAR_ABI, functionName: "withdrawalInterval" as const },
    { address, abi: COOKIE_JAR_ABI, functionName: "paused" as const },
    { address, abi: COOKIE_JAR_ABI, functionName: "EMERGENCY_WITHDRAWAL_ENABLED" as const },
    { address, abi: COOKIE_JAR_ABI, functionName: "MIN_DEPOSIT" as const },
  ];
}

const FIELDS_PER_JAR = 7;

type ReadResults<T> = readonly ({ result?: T } | undefined)[];

/** Each jar's currency, undefined where its read failed. */
export function jarCurrencies(
  results: ReadResults<unknown> | undefined,
  jarCount: number
): (Address | undefined)[] {
  if (!results) return [];
  return Array.from(
    { length: jarCount },
    (_, index) => results[index * FIELDS_PER_JAR]?.result as Address | undefined
  );
}

/**
 * The jars whose currency and balance were read. `decimals` holds one result for each jar with a
 * currency, so a jar without one takes no place in it.
 */
export function decodeJars(
  jars: readonly Pick<CookieJar, "jarAddress" | "gardenAddress">[],
  results: ReadResults<unknown>,
  decimals: ReadResults<number> | undefined
): CookieJar[] {
  let decimalsIndex = 0;
  return jars.flatMap(({ jarAddress, gardenAddress }, index) => {
    const offset = index * FIELDS_PER_JAR;
    const currency = results[offset]?.result as Address | undefined;
    const balance = results[offset + 1]?.result as bigint | undefined;
    const maxWithdrawal = results[offset + 2]?.result as bigint | undefined;
    const withdrawalInterval = results[offset + 3]?.result as bigint | undefined;
    const isPaused = results[offset + 4]?.result as boolean | undefined;
    const emergencyEnabled = results[offset + 5]?.result as boolean | undefined;
    const minDeposit = results[offset + 6]?.result as bigint | undefined;

    const tokenDecimals = currency !== undefined ? (decimals?.[decimalsIndex++]?.result ?? 18) : 18;

    if (currency === undefined || balance === undefined) return [];

    return [
      {
        jarAddress,
        gardenAddress,
        assetAddress: currency,
        balance,
        currency,
        decimals: tokenDecimals,
        maxWithdrawal: maxWithdrawal ?? 0n,
        withdrawalInterval: withdrawalInterval ?? 0n,
        minDeposit: minDeposit ?? 0n,
        isPaused: isPaused ?? false,
        emergencyWithdrawalEnabled: emergencyEnabled ?? false,
      },
    ];
  });
}
