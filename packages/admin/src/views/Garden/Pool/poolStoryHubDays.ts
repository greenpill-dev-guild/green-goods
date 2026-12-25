/**
 * Hub-day bookings at each of their queue states (PRD-1669), on Mara's visit: reported in full and
 * sent, reported but not sent, and reported cut short with no return yet.
 */

import type { VoucherBooking } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { STORY_NOW } from "./poolStoryActors";
import { STORY_MARA_VISIT, STORY_VISIT_DAY } from "./poolStoryVouchers";

const MARA_REPORT = {
  visitedOn: STORY_VISIT_DAY,
  checkedIn: true,
  usableHours: 4,
  ofHours: 4,
  photos: 2,
};

/** Mara's report is attached but its send didn't go: it waits on Send for Confirmation. */
export const STORY_MARA_NOT_SENT: VoucherBooking = {
  ...STORY_MARA_VISIT,
  commitmentId: 44n,
  service: { ...STORY_MARA_VISIT.service, report: MARA_REPORT } as VoucherBooking["service"],
};

/** Mara's day was reported cut short, 2 of 4 hours, with no return yet; its promise is past due. */
export const STORY_MARA_CUT_SHORT: VoucherBooking = {
  ...STORY_MARA_VISIT,
  commitmentId: 45n,
  service: {
    ...STORY_MARA_VISIT.service,
    sent: true,
    report: { ...MARA_REPORT, usableHours: 2, photos: 1 },
  } as VoucherBooking["service"],
  dueAt: Number(STORY_NOW) - 86_400,
  expirable: true,
};

/** Tech and Sun reported Mara's whole day yesterday: it waits on Mara to confirm. */
export const STORY_MARA_REPORTED: VoucherBooking = {
  ...STORY_MARA_VISIT,
  service: {
    ...STORY_MARA_VISIT.service,
    sent: true,
    report: MARA_REPORT,
  } as VoucherBooking["service"],
};
