import type { Address } from "../../types/domain";

export const gardenersKeys = {
  all: ["greengoods", "gardeners"] as const,
  byAddress: (address: Address) => ["greengoods", "gardeners", "byAddress", address] as const,
} as const;

export const gardenerProfileKeys = {
  all: ["greengoods", "gardener-profile"] as const,
  byAddress: (address: Address, chainId: number) =>
    ["greengoods", "gardener-profile", address, chainId] as const,
} as const;

export const profileAvatarKeys = {
  all: ["greengoods", "profile-avatars"] as const,
  record: (chainId: number, address: Address | string) =>
    ["greengoods", "profile-avatars", chainId, address.toLowerCase()] as const,
} as const;

export const ensKeys = {
  all: ["greengoods", "ens"] as const,
  name: (address: Address | string) => ["greengoods", "ens", "name", address] as const,
  address: (name: string) => ["greengoods", "ens", "address", name] as const,
  avatar: (address: Address | string) => ["greengoods", "ens", "avatar", address] as const,
  registrationStatus: (slug: string) => ["greengoods", "ens", "registration", slug] as const,
  memberRegistration: (account: Address, username: string) =>
    ["greengoods", "ens", "memberRegistration", account.toLowerCase(), username] as const,
  memberRegistrationSubmission: (account: Address, username: string) =>
    [
      "greengoods",
      "ens",
      "memberRegistration",
      account.toLowerCase(),
      username,
      "submitted",
    ] as const,
  availability: (slug: string) => ["greengoods", "ens", "availability", slug] as const,
  protocolName: (address: Address | string) =>
    ["greengoods", "ens", "protocolName", address] as const,
  passkeyName: (chainId: number, address: Address | string) =>
    ["greengoods", "ens", "passkeyName", chainId, address.toLowerCase()] as const,
  protocolMembership: (address: Address | string) =>
    ["greengoods", "ens", "protocolMembership", address] as const,
} as const;

export const roleKeys = {
  all: ["greengoods", "role"] as const,
  protocolRoles: (address?: Address, chainId?: number) =>
    ["greengoods", "role", "protocolRoles", address?.toLowerCase(), chainId] as const,
  stewardGardens: (address?: Address, chainId?: number) =>
    ["greengoods", "role", "stewardGardens", address, chainId] as const,
  // Saved on the device: a new shape takes a new name, so an older app never reads it.
  gardenRoles: (gardenId?: string, address?: Address) =>
    ["greengoods", "role", "gardenRoleChecks", gardenId, address] as const,
  hasRole: (gardenId?: string, address?: Address, role?: string) =>
    ["greengoods", "role", "hasRole", gardenId, address, role] as const,
  /** Any of the six roles, read strictly: a failed read is an error, not "no". */
  membership: (gardenId?: string, address?: Address, chainId?: number) =>
    ["greengoods", "role", "membership", gardenId, address, chainId] as const,
  /**
   * Prefix of every exact-hat answer cached for one person in one garden.
   * Both exact-hat keys take lowercased addresses, so they type them as strings.
   */
  roleHatsOf: (gardenId?: string, address?: string) =>
    ["greengoods", "role", "roleHat", gardenId, address] as const,
  roleHat: (gardenId?: string, address?: string, role?: string, chainId?: number) =>
    ["greengoods", "role", "roleHat", gardenId, address, role, chainId] as const,
  deploymentPermissions: (address?: string, chainId?: number) =>
    ["greengoods", "role", "deploymentPermissions", address, chainId] as const,
  allowlist: (chainId?: number) => ["greengoods", "role", "allowlist", chainId] as const,
  allowlistManager: (address?: string, chainId?: number) =>
    ["greengoods", "role", "allowlistManager", address, chainId] as const,
} as const;

export const communityKeys = {
  all: ["greengoods", "community"] as const,
  garden: (gardenAddress: string, chainId: number) =>
    ["greengoods", "community", "garden", gardenAddress, chainId] as const,
  pools: (gardenAddress: string, chainId: number) =>
    ["greengoods", "community", "signal-pools", gardenAddress, chainId] as const,
} as const;
