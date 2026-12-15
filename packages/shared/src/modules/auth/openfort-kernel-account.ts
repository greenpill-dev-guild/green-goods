/**
 * The Kernel account an email wallet owns, and nothing that needs a browser.
 *
 * The account is Kernel 0.3.3 with the ECDSA validator, the account logic the pilot passkey
 * profile uses, so its address is the same on every chain the factory serves. Sign-in builds it
 * around the embedded wallet (`openfort-account.ts`); the agent builds it around an owner address
 * alone to work out the account of someone a steward adds by email, so the two always agree.
 */

import { toKernelSmartAccount } from "permissionless/accounts";
import type { Hex, LocalAccount } from "viem";
import { entryPoint07Address } from "viem/account-abstraction";

/** Pinned addresses, so a library default can never move anyone's account. */
const OPENFORT_KERNEL_RECIPE = {
  version: "0.3.3",
  index: 0n,
  useMetaFactory: true,
  validatorAddress: "0x845ADb2C711129d4f3966735eD98a9F09fC4cE57",
  factoryAddress: "0x2577507b78c2008Ff367261CB6285d44ba5eF2E9",
  accountLogicAddress: "0xd6CEDDe84be40893d153Be9d467CD6aD37875b28",
  metaFactoryAddress: "0xd703aaE79538628d27099B8c4f621bE4CCd142d5",
} as const;

export function createOpenfortKernelAccount({
  client,
  owner,
  knownAddress,
}: {
  client: Parameters<typeof toKernelSmartAccount>[0]["client"];
  owner: LocalAccount;
  knownAddress?: Hex;
}) {
  return toKernelSmartAccount({
    client,
    ...OPENFORT_KERNEL_RECIPE,
    owners: [owner],
    entryPoint: { address: entryPoint07Address, version: "0.7" },
    address: knownAddress,
  });
}
