import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { useServiceAccessReads, useWaitingTakeUps } from "@green-goods/shared/commitment-pooling";
import { useCommitmentsInbox } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentsInbox";
import { useCommitmentsToConfirm } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentsToConfirm";
import { usePrimaryAddress } from "@green-goods/shared/hooks/auth/usePrimaryAddress";
import { useActiveGarden } from "@green-goods/shared/hooks/garden/useActiveGarden";
import {
  bookingReadKeys,
  bookingReadScope,
  listedToConfirmCount,
  withBookingReads,
} from "./grouping";
import { CommitmentsSheetIcon } from "./Icon";

/**
 * The badge sums the sheet's tab counts, read in the same active garden (DL-129). The Live count
 * is the sheet's own: the same rows, with each booking read as its promise page reads it, so the
 * badge counts a booking exactly when its row says Needs you (PRD-1600, section 4).
 */
export function CommitmentsSheetLauncher({ onClick }: { onClick: () => void }) {
  const chainId = DEFAULT_CHAIN_ID;
  const viewer = usePrimaryAddress();
  const { gardenId, inScope } = useActiveGarden();
  const inbox = useCommitmentsInbox({ chainId, viewer: viewer ?? undefined, inScope });
  const toConfirm = useCommitmentsToConfirm({ chainId, viewer: viewer ?? undefined, inScope });
  const waiting = useWaitingTakeUps({ chainId, viewer, gardenId, live: inbox.live }).rows;
  const bookingReads = useServiceAccessReads(
    bookingReadKeys([...inbox.live, ...waiting], bookingReadScope(viewer, chainId))
  );
  const live = withBookingReads({ live: inbox.live, waiting }, bookingReads);

  return (
    <CommitmentsSheetIcon
      onClick={onClick}
      actCount={live.actCount + inbox.settledActCount + listedToConfirmCount(toConfirm)}
    />
  );
}
