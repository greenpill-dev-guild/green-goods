import { useRewardSafeSweep } from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import { type RefObject, useState } from "react";
import { useIntl } from "react-intl";
import type { PoolWriteTarget } from "./PoolTarget";
import { RewardSafeMoveDialog } from "./RewardSafeMoveDialog";
import { toastRewardSafeMoveOutcome } from "./rewardSafeMoveToasts";

export interface RewardSafeMoveModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chainId: number;
  garden: Address;
  /** The retired Safe to empty. */
  safe: Address;
  target?: PoolWriteTarget;
  tone?: "garden" | "community";
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/** Reads the move and sends the steward's step, mounted only while the dialog is open. */
export function RewardSafeMoveModal({
  open,
  onOpenChange,
  chainId,
  garden,
  safe,
  target,
  tone = "garden",
  returnFocusRef,
}: RewardSafeMoveModalProps) {
  const { formatMessage, locale } = useIntl();
  const sweep = useRewardSafeSweep({ chainId, garden, safe, enabled: open });
  const [moved, setMoved] = useState<bigint | null>(null);

  const move = async () => {
    const outcome = await sweep.move();
    toastRewardSafeMoveOutcome(outcome, { formatMessage, locale, decimals: sweep.decimals });
    if (outcome.status === "moved") setMoved(outcome.amount);
    if (outcome.status === "unconfirmed") onOpenChange(false);
  };

  return (
    <RewardSafeMoveDialog
      open={open}
      onOpenChange={onOpenChange}
      target={target}
      tone={tone}
      returnFocusRef={returnFocusRef}
      chainId={chainId}
      from={safe}
      to={sweep.destination}
      decimals={sweep.decimals}
      account={sweep.account}
      isOnline={sweep.isOnline}
      read={sweep.read}
      isReading={sweep.isReading}
      readFailed={sweep.readFailed}
      isMoving={sweep.isMoving}
      step={sweep.step}
      moved={moved}
      onMove={() => void move()}
      onRecheck={sweep.recheck}
    />
  );
}
