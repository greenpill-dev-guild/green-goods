import type { GardenRole } from "../../utils/blockchain/garden-roles";

// HatsRoleSync forwards this much to the observer. Estimation can succeed if the observer ran
// out of gas and Hats caught it, so the caller reserves the full limit plus call-frame overhead.
export const STEWARD_OBSERVER_GAS_LIMIT = 800_000n;
export const STEWARD_OBSERVER_CALLER_ALLOWANCE = 1_000_000n;

export const roleNotifiesStewardObserver = (role: GardenRole) =>
  role === "owner" || role === "steward";

export function gardenRoleGasHeadroom(observerCalls: number) {
  return {
    gasHeadroomPercent: 10,
    ...(observerCalls > 0
      ? { gasBuffer: STEWARD_OBSERVER_CALLER_ALLOWANCE * BigInt(observerCalls) }
      : {}),
  };
}
