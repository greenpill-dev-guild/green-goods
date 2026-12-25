/**
 * Test Utilities for Client Package
 *
 * Re-exports shared test utilities with client-specific additions.
 */

// Re-export everything from shared testing utilities
export { renderWithQuery as renderWithProviders } from "@green-goods/shared/__tests__/test-utils";
export { createTestQueryClient } from "@green-goods/shared/__tests__/test-utils/query-client";

// Re-export testing library
export * from "@testing-library/react";
export { default as userEvent } from "@testing-library/user-event";
