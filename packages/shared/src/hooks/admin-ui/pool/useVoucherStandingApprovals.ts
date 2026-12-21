/**
 * useVoucherStandingApprovals Hook
 *
 * The issuer's standing approval behind each voucher ask (PRD-1598), read fresh from the Gnosis
 * escrow: how many bookings of the ask's offer are approved, used and left, and this member's share.
 * Published through `useVoucherConsole`.
 *
 * @module hooks/admin-ui/pool/useVoucherStandingApprovals
 */

import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import type { VoucherAsk } from "../../../modules/commitment-pooling/voucher-console";
import {
  readVoucherStandingApproval,
  type VoucherStandingApproval,
} from "../../../modules/commitment-pooling/voucher-standing-approval";
import type { Address } from "../../../types/domain";

/** An ask's standing approval: undefined while it reads, null when it can't be read. */
export type StandingApprovalLookup = (
  ask: VoucherAsk
) => VoucherStandingApproval | null | undefined;

export function useVoucherStandingApprovals(input: {
  chainId: number;
  garden: Address;
  asks: readonly VoucherAsk[];
  paused?: boolean;
}): StandingApprovalLookup {
  const { chainId, garden, asks, paused = false } = input;
  const readable = useMemo(
    () =>
      asks.filter((ask) => ask.setup?.setupId !== undefined && ask.issuer.kind === "collective"),
    [asks]
  );
  const approvals = useQueries({
    queries: readable.map((ask) => ({
      queryKey: [
        ...commitmentPoolingKeys.voucherConsole(chainId, garden),
        "standing-approval",
        ask.setup?.setupId ?? "",
      ] as const,
      queryFn: () => readVoucherStandingApproval({ chainId, garden }, ask),
      enabled: !paused,
      staleTime: 15_000,
      refetchInterval: paused ? false : 30_000,
      refetchOnWindowFocus: paused ? false : undefined,
      refetchOnReconnect: paused ? false : undefined,
      retry: false,
    })),
    combine: (results) =>
      results.map((result) => (result.isError ? null : (result.data ?? undefined))),
  });
  return useMemo(() => {
    const bySetup = new Map<string, VoucherStandingApproval | null | undefined>(
      readable.map((ask, index) => [ask.setup?.setupId ?? "", approvals[index]])
    );
    return (ask) => (ask.setup?.setupId ? bySetup.get(ask.setup.setupId) : null);
  }, [readable, approvals]);
}
