import type { Address } from "../../types/domain";
import { readGardenRoleHat } from "../../utils/blockchain/garden-role-reads";
import type { GardenRole, GardenRoleRemovalBlock } from "../../utils/blockchain/garden-roles";
import { logger } from "../app/logger";

/**
 * Pre-flight for adds. Granting a role the target already holds is a valid
 * transaction that changes nothing on chain, so the wallet must never be asked
 * for it. "Holds" means wears that exact hat, the test `grantRole` itself uses:
 * a steward without the gardener hat still gets one. Fails open: when the read
 * itself fails, the add continues exactly as it would without this check
 * (the owner-rank check, simulation, then the wallet prompt).
 */
export async function targetAlreadyHoldsRole(
  hatsModuleAddress: Address,
  gardenId: Address,
  targetAddress: Address,
  role: GardenRole,
  chainId: number
): Promise<boolean> {
  try {
    return await readGardenRoleHat(gardenId, targetAddress, role, chainId, hatsModuleAddress);
  } catch (error) {
    logger.warn("Role pre-flight read failed; continuing with the add", {
      error,
      gardenId,
      role,
    });
    return false;
  }
}

interface RoleRow {
  address: Address;
  role: GardenRole;
}

/** Only an owner changes an owner's roles: the same reason a removal is refused for. */
export const OWNER_ONLY: GardenRoleRemovalBlock = "owner-only";

/**
 * The grants a garden's Steward may not sign because the person is an Owner (PRD-1391, PRD-1619).
 *
 * The contract stops a Steward from removing an Owner's roles and not from adding lower ones, and a
 * seat on the protocol team lets it add Steward, so this is read from the chain before each grant:
 * a typed address, a late roster or a second seat never gets past it. The team's own reach is left
 * to the contract, and only once the chain has said the signer is not this garden's Steward.
 *
 * `wearsRole` must throw when it cannot tell. Nothing here turns that into an answer, so a grant
 * with no proof of who owns the garden is not sent.
 */
export async function grantsToOwners<T extends RoleRow>(
  rows: readonly T[],
  signer: Address,
  wearsRole: (row: RoleRow) => Promise<boolean>
): Promise<T[]> {
  if (rows.length === 0 || (await wearsRole({ address: signer, role: "owner" }))) return [];
  const owns = await Promise.all(rows.map(({ address }) => wearsRole({ address, role: "owner" })));
  const toOwners = rows.filter((_, index) => owns[index]);
  if (toOwners.length === 0) return [];
  return (await wearsRole({ address: signer, role: "steward" })) ? toOwners : [];
}
