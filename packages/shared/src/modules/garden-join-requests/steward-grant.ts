import type {
  GardenJoinRequestKind,
  GardenJoinRequestQueueResponse,
} from "../../public-contracts/join-requests";
import {
  usableStewardGrant,
  useJoinRequestCountGrantStore,
} from "../../stores/useJoinRequestCountGrantStore";
import type { Address } from "../../types/domain";
import { GardenJoinRequestTransportError, gardenJoinRequestTransport } from "./transport";

/**
 * Read one queue page with the steward read grant kept from Hub sign-in (PRD-1694), with no
 * signature. `none`: no usable grant is kept. `refused`: the service refused the grant as invalid
 * or expired, so it is forgotten. A refused role or any other failure is thrown, and keeps the
 * grant: it names no garden, so one garden's answer says nothing about the others.
 */
export async function readQueueWithStewardGrant(
  scope: string | null,
  gardenAddress: Address,
  page: { limit: number; cursor?: string; kind: GardenJoinRequestKind }
): Promise<GardenJoinRequestQueueResponse | "none" | "refused"> {
  const grant = usableStewardGrant(
    useJoinRequestCountGrantStore.getState().stewardGrantByScope,
    scope
  );
  if (!scope || !grant) return "none";
  try {
    return await gardenJoinRequestTransport.listWithStewardGrant(gardenAddress, page, grant.token);
  } catch (error) {
    if (!(error instanceof GardenJoinRequestTransportError) || error.status !== 401) throw error;
    useJoinRequestCountGrantStore.getState().forgetStewardGrant(scope, grant.token);
    return "refused";
  }
}
