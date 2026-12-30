import { type Address, type Hex, isAddress, isHex, parseAbi, size } from "viem";

export { ENS_REGISTRATION_FLAG } from "./ens-registration-flag";

export const ENS_NAME_REGISTRATION_METHOD = "pks_getEnsRegistration";

export const memberNameRegistrarAbi = parseAbi([
  "function importOpen() view returns (bool)",
  "function nameAttestor() view returns (address)",
  "function l1Receiver() view returns (address)",
  "function hats() view returns (address)",
  "function protocolHatId() view returns (uint256)",
  "function ownerToSlug(address owner) view returns (string)",
  "function available(string name) view returns (bool)",
  "function sponsoredClaimUsed(address member) view returns (bool)",
  "function sponsoredSendsLeftToday() view returns (uint256 members, uint256 gardens)",
  "function sponsorship() view returns (uint96 maxFee, uint32 day, uint32 memberSendsPerDay, uint32 memberSendsToday, uint32 gardenSendsPerDay, uint32 gardenSendsToday)",
  "function totalPendingRefunds() view returns (uint256)",
  "function getRegistrationFee(string name, address owner, uint8 nameType) view returns (uint256)",
  "function claimName(string slug, uint256 deadline, bytes grant) payable",
]);

export type EnsNameGrant = {
  chainId: number;
  registrar: Address;
  account: Address;
  name: string;
  deadline: number;
  signature: Hex;
};

export type EnsNameRegistration =
  | { status: "off" | "ineligible" | "unavailable" | "confirming" }
  | { status: "ready"; checkedAt?: number }
  | { status: "registered"; name: string }
  | { status: "sponsorship-unavailable"; retryAt?: number }
  | { status: "grant"; grant: EnsNameGrant };

export function parseEnsNameRegistration(value: unknown): EnsNameRegistration {
  const invalid = (): never => {
    throw new Error("Invalid username registration response");
  };
  if (!value || typeof value !== "object" || !("status" in value)) return invalid();
  switch (value.status) {
    case "off":
    case "ineligible":
    case "unavailable":
    case "confirming":
      return { status: value.status };
    case "ready":
      if (!("checkedAt" in value)) return { status: value.status };
      if (typeof value.checkedAt === "number" && Number.isSafeInteger(value.checkedAt)) {
        return { status: value.status, checkedAt: value.checkedAt };
      }
      return invalid();
    case "registered":
      if ("name" in value && typeof value.name === "string" && value.name) {
        return { status: value.status, name: value.name };
      }
      return invalid();
    case "sponsorship-unavailable":
      if (!("retryAt" in value)) return { status: value.status };
      if (typeof value.retryAt === "number" && Number.isSafeInteger(value.retryAt)) {
        return { status: value.status, retryAt: value.retryAt };
      }
      return invalid();
    case "grant": {
      const grant = "grant" in value && value.grant;
      if (!grant || typeof grant !== "object") return invalid();
      const { chainId, registrar, account, name, deadline, signature } = grant as Record<
        string,
        unknown
      >;
      if (
        typeof chainId !== "number" ||
        !Number.isSafeInteger(chainId) ||
        typeof registrar !== "string" ||
        !isAddress(registrar) ||
        typeof account !== "string" ||
        !isAddress(account) ||
        typeof name !== "string" ||
        !name ||
        typeof deadline !== "number" ||
        !Number.isSafeInteger(deadline) ||
        typeof signature !== "string" ||
        !isHex(signature) ||
        size(signature) !== 65
      )
        return invalid();
      return {
        status: value.status,
        grant: { chainId, registrar, account, name, deadline, signature },
      };
    }
    default:
      return invalid();
  }
}
