import type { Address } from "../../types/domain";
import { usePrimaryAddress } from "../auth/usePrimaryAddress";
import { useGardenRoleHat } from "../roles/useGardenRoleHat";

/**
 * Whether the chain has answered that the viewer is neither Owner nor Steward of this garden.
 *
 * The indexed roster lags, so a viewer missing from it may still be the garden's Steward. Someone
 * on the protocol team acts on an Owner by the team seat alone (PRD-1619), and only this proves it
 * is alone: a read that is pending, failed or being repeated answers false.
 */
export function useOutsideGarden(gardenAddress: Address | undefined, enabled: boolean): boolean {
  const account = usePrimaryAddress();
  const owner = useGardenRoleHat(gardenAddress, account, "owner", { enabled });
  const steward = useGardenRoleHat(gardenAddress, account, "steward", { enabled });
  return (
    enabled &&
    [owner, steward].every((read) => read.wearsHat === false && !read.isError && !read.isFetching)
  );
}
