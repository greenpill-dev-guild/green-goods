import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import {
  useOpenVoucherBookings,
  useServiceAccessReads,
  useWaitingTakeUps,
} from "@green-goods/shared/commitment-pooling";
import { useCommitmentsInbox } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentsInbox";
import { useCommitmentsToConfirm } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentsToConfirm";
import { usePrimaryAddress } from "@green-goods/shared/hooks/auth/usePrimaryAddress";
import { useActiveGarden } from "@green-goods/shared/hooks/garden/useActiveGarden";
import {
  bookingReadKeys,
  bookingReadScope,
  listedToConfirmCount,
  openSettledBookings,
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
  const openBookings = useOpenVoucherBookings({ chainId, viewer });
  // The badge only counts, so it reads again on focus and leaves polling to the page and sheet.
  const bookingReads = useServiceAccessReads(
    bookingReadKeys(
      [...inbox.live, ...waiting, ...openSettledBookings(inbox.settled, openBookings)],
      bookingReadScope(viewer, chainId)
    ),
    { poll: false }
  );
  const booked = withBookingReads(
    { live: inbox.live, waiting, settled: inbox.settled },
    bookingReads
  );

  return (
    <CommitmentsSheetIcon
      onClick={onClick}
      actCount={booked.liveActCount + booked.settledActCount + listedToConfirmCount(toConfirm)}
    />
  );
}
