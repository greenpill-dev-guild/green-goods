/**
 * Chain Configuration Hooks and Functions
 *
 * Provides access to chain-specific configuration. These are pure functions
 * that don't use React state/effects, wrapped in hook-named exports for
 * consistency with the hook-based architecture.
 *
 * @module hooks/blockchain/useChainConfig
 */

import { getNetworkConfig } from "../../config/blockchain";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";

// Pure Functions (preferred for non-React contexts)

/**
 * Get the current chain ID (constant value from build configuration)
 *
 * @returns The chain ID from VITE_CHAIN_ID environment variable
 *
 * @example
 * ```typescript
 * // In non-React context
 * import { getCurrentChain } from '@green-goods/shared';
 * const chainId = getCurrentChain();
 * ```
 */
export function getCurrentChain(): number {
  return DEFAULT_CHAIN_ID;
}

/**
 * Get network configuration for a specific chain
 *
 * @param chainId - The chain ID to get configuration for
 * @returns Network configuration including RPC URLs and block explorer
 *
 * @example
 * ```typescript
 * // In non-React context
 * import { getCurrentChain, getNetworkConfigForChain } from '@green-goods/shared';
 * const network = getNetworkConfigForChain(getCurrentChain());
 * ```
 */
export function getNetworkConfigForChain(chainId: number) {
  return getNetworkConfig(chainId);
}

// Hook Wrappers (for React component consistency)

/**
 * Hook to get the current chain ID from build configuration.
 * Falls back to Sepolia if not configured.
 *
 * Note: This is a pure function wrapper - no React state is used.
 * Prefer `getCurrentChain()` in non-component contexts.
 *
 * @returns The current chain ID
 *
 * @example
 * ```typescript
 * function MyComponent() {
 *   const chainId = useCurrentChain();
 *   // ...
 * }
 * ```
 */
export function useCurrentChain(): number {
  return getCurrentChain();
}
