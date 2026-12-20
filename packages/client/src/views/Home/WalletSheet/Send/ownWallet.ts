import { CELO_G_DOLLAR_TOKEN } from "@green-goods/shared/config/tokens";
import type { Address, Garden } from "@green-goods/shared/types/domain";
import { isAddressEqual } from "viem";
import { arbitrum, celo } from "viem/chains";
import { outsideAddress, readSavedAddress, saveAddress } from "./guidedSend";

// Token 2 is the Tech and Sun hub's garden in the Arbitrum deployment (PRD-1785).
const TECH_AND_SUN_GARDEN_TOKEN_ID = 2n;
const SAVED_PURPOSE = "own-wallet:celo-gdollar";

export const OWN_WALLET_NETWORK = celo;

/**
 * Contracts a person may paste by mistake. G$ sent straight to them belongs to nobody: the token
 * itself, and the GoodCash router, which only takes G$ through its own site. An address with code
 * is not refused in general, because some personal wallets are contracts.
 */
const REFUSED_CONTRACTS: readonly Address[] = [
  CELO_G_DOLLAR_TOKEN.address,
  "0x546698368a246539Df5e641EdC2b79c5782ea359",
];

export function isTechAndSunGardener(gardens: readonly Garden[] | undefined, account: Address) {
  return Boolean(
    gardens?.some(
      (garden) =>
        garden.chainId === arbitrum.id &&
        garden.tokenID === TECH_AND_SUN_GARDEN_TOKEN_ID &&
        garden.gardeners.some((gardener) => isAddressEqual(gardener, account))
    )
  );
}

/** The wallet G$ may go to, or null when the address can't be the person's own outside wallet. */
export function ownWalletAddress(input: string, account: Address): Address | null {
  const address = outsideAddress(input, account);
  return address && !REFUSED_CONTRACTS.some((contract) => isAddressEqual(contract, address))
    ? address
    : null;
}

export function readOwnWallet(account: Address): Address | null {
  return ownWalletAddress(readSavedAddress(SAVED_PURPOSE, account), account);
}

export function saveOwnWallet(account: Address, address: Address) {
  return saveAddress(SAVED_PURPOSE, account, address);
}
