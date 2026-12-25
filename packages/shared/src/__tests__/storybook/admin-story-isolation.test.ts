/**
 * Storybook isolation tests: state one story leaves that the next must not inherit
 * @vitest-environment happy-dom
 */

import { pauseAnimations } from "storybook/preview-api";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CHAIN_ID } from "../../config";
import { DEV_MOCK_AUTH_STORAGE_KEY } from "../../providers/DevAuthProvider";
import { ADMIN_GARDEN_PREFERENCES_STORAGE_KEY, useAdminStore } from "../../stores/useAdminStore";
import { GARDEN_STATE_STORAGE_KEY, useGardenStateStore } from "../../stores/useGardenStateStore";
import {
  SHEET_STATE_STORAGE_KEY,
  useSheetOrchestratorStore,
} from "../../stores/useSheetOrchestratorStore";
import { resetAdminStoryState } from "../../../.storybook/adminStoryIsolation";
import { releaseLeakedAnimationPause } from "../../../.storybook/animationPauseLeak";

describe("resetAdminStoryState", () => {
  it("clears admin singleton state and persisted story auth/session state", () => {
    useAdminStore.setState({
      selectedChainId: 999,
      selectedGarden: {
        id: "garden-1",
        chainId: 999,
        tokenAddress: "0x1111111111111111111111111111111111111111",
        tokenID: 1n,
        name: "Leaked Garden",
        description: "",
        location: "",
        bannerImage: "",
        createdAt: 0,
        gardeners: [],
        stewards: [],
      },
      lastGardenIdsByScope: { "999:0xabc": "garden-1" },
      pendingTransactions: { "0xhash": { type: "test", status: "pending" } },
      lastAttestationId: "attestation-1",
    });
    useSheetOrchestratorStore.setState({
      activeSheet: "left",
      activeContentId: "action-detail:1",
      viewStates: {
        "/actions": {
          sheetOpen: "left",
          sheetContentId: "action-detail:1",
          formState: { title: "Leaked" },
          scrollPosition: 42,
        },
      },
    });
    useGardenStateStore.getState().setGardenWorkspaceState("__all__", "actions", {
      selectedItem: "action-1",
      sheetOpen: true,
      scrollPosition: 40,
    });
    localStorage.setItem(ADMIN_GARDEN_PREFERENCES_STORAGE_KEY, "{}");
    sessionStorage.setItem(SHEET_STATE_STORAGE_KEY, "{}");
    sessionStorage.setItem(GARDEN_STATE_STORAGE_KEY, "{}");
    sessionStorage.setItem(DEV_MOCK_AUTH_STORAGE_KEY, "steward");

    resetAdminStoryState();

    expect(useAdminStore.getState().selectedChainId).toBe(DEFAULT_CHAIN_ID);
    expect(useAdminStore.getState().selectedGarden).toBeNull();
    expect(useAdminStore.getState().lastGardenIdsByScope).toEqual({});
    expect(useAdminStore.getState().pendingTransactions).toEqual({});
    expect(useAdminStore.getState().lastAttestationId).toBeNull();
    expect(useSheetOrchestratorStore.getState().activeSheet).toBeNull();
    expect(useSheetOrchestratorStore.getState().activeContentId).toBeNull();
    expect(useSheetOrchestratorStore.getState().viewStates).toEqual({});
    expect(useGardenStateStore.getState().gardenStates).toEqual({});
    expect(localStorage.getItem(ADMIN_GARDEN_PREFERENCES_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(SHEET_STATE_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(GARDEN_STATE_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(DEV_MOCK_AUTH_STORAGE_KEY)).toBeNull();
  });
});

const pauseStyles = () =>
  [...document.head.querySelectorAll("style")].filter((style) =>
    style.textContent?.includes("animation-play-state: paused")
  );

describe("releaseLeakedAnimationPause", () => {
  afterEach(() => {
    document.head.replaceChildren();
  });

  it("removes the pause style Storybook leaves when a story's afterEach throws", () => {
    const appStyle = document.createElement("style");
    appStyle.textContent = ".spinner { animation: spin 1s linear infinite; }";
    document.head.appendChild(appStyle);
    // Storybook's own pause, never cleaned up: what a failed afterEach leaves behind.
    pauseAnimations();
    expect(pauseStyles()).toHaveLength(1);

    releaseLeakedAnimationPause();

    expect(pauseStyles()).toHaveLength(0);
    expect(appStyle.isConnected).toBe(true);
  });
});
