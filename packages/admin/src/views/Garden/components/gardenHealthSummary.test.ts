import en from "@green-goods/shared/i18n/en.json";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import { createIntl, createIntlCache } from "react-intl";
import { describe, expect, it } from "vitest";
import {
  deriveHealthSeasonSummary,
  formatJoiningStatusDetail,
  formatOpenPromisesNote,
  formatPromisePoolStatusDetail,
  type GardenHealthPoolSummary,
} from "./gardenHealthSummary";

const intl = createIntl({ locale: "en-US", messages: en }, createIntlCache());

function commitment(id: string, overrides: Partial<CommitmentReadModel> = {}): CommitmentReadModel {
  return {
    id,
    chainId: 42161,
    poolId: 1n,
    poolEntityId: "42161-1",
    commitmentId: BigInt(id),
    creationSeen: true,
    cycleId: 12n,
    cycleEntityId: "42161-12",
    commitmentSeriesId: null,
    seriesEntityId: null,
    kind: "OFFER",
    onchainState: "OFFERED",
    derivedState: "OFFERED",
    creator: "0x1111111111111111111111111111111111111111",
    leadProvider: "0x1111111111111111111111111111111111111111",
    counterparty: null,
    confirmers: [],
    metadataCID: null,
    needUID: null,
    actionUID: null,
    dueAt: null,
    acceptanceAt: null,
    fulfilledAt: null,
    cancelledAt: null,
    expiredAt: null,
    disputedAt: null,
    considerationToken: null,
    considerationAmount: null,
    considerationPaid: false,
    claimRequestCount: 0,
    requirements: [],
    requirementsApproved: [],
    updatedAt: 1_760_000_000,
    ...overrides,
  } as CommitmentReadModel;
}

describe("deriveHealthSeasonSummary", () => {
  it("reuses summarizeKeptThisSeason to count fulfilled, reconciled, and made promises in the active season", () => {
    const result = deriveHealthSeasonSummary({
      seasonCycleId: 12n,
      nameResolution: { status: "resolved", name: "Winter 2026" },
      commitments: [
        commitment("1", { onchainState: "FULFILLED", derivedState: "FULFILLED" }),
        commitment("2", { onchainState: "ACCEPTED", derivedState: "RECONCILED" }),
        commitment("3", { onchainState: "ACCEPTED", derivedState: "ACCEPTED" }),
        // Cancelled after acceptance still counts as made.
        commitment("4", {
          onchainState: "CANCELLED",
          derivedState: "CANCELLED",
          acceptanceAt: 1_760_000_100,
        }),
        // Unaccepted offer does not count as made.
        commitment("5", { onchainState: "OFFERED", derivedState: "OFFERED" }),
        // Commitment from another cycle is ignored.
        commitment("6", { cycleId: 99n, onchainState: "FULFILLED", derivedState: "FULFILLED" }),
      ],
    });

    expect(result).toEqual({
      seasonName: "Winter 2026",
      seasonKeptOfMade: { kept: 2, made: 4 },
    });
  });

  it("leaves details undefined while loading or failed instead of fabricating zeros", () => {
    expect(
      deriveHealthSeasonSummary({
        seasonCycleId: 12n,
        commitments: undefined,
        nameResolution: { status: "unavailable", name: null },
      })
    ).toEqual({
      seasonName: undefined,
      seasonKeptOfMade: undefined,
    });

    expect(
      deriveHealthSeasonSummary({
        seasonCycleId: null,
        commitments: [commitment("1", { onchainState: "FULFILLED" })],
        nameResolution: { status: "resolved", name: "Winter 2026" },
      })
    ).toEqual({
      seasonName: undefined,
      seasonKeptOfMade: undefined,
    });
  });
});

describe("formatOpenPromisesNote", () => {
  const basePool: GardenHealthPoolSummary = {
    status: "open",
    hasSeason: true,
    openCount: 14,
    pastDueCount: 0,
    keptCount: 21,
  };

  it("shows pending review count alongside past due, or alone, and hides review when loading or zero", () => {
    expect(
      formatOpenPromisesNote(
        { ...basePool, pendingReviewCount: 2, pastDueCount: 1 },
        intl.formatMessage
      )
    ).toBe("2 to review, 1 past due");

    expect(
      formatOpenPromisesNote(
        { ...basePool, pendingReviewCount: 2, pastDueCount: 0 },
        intl.formatMessage
      )
    ).toBe("2 to review");

    expect(
      formatOpenPromisesNote(
        { ...basePool, pendingReviewCount: undefined, pastDueCount: 1 },
        intl.formatMessage
      )
    ).toBe("1 past due");

    expect(
      formatOpenPromisesNote(
        { ...basePool, pendingReviewCount: 0, pastDueCount: 0 },
        intl.formatMessage
      )
    ).toBe("Offers and requests");

    expect(
      formatOpenPromisesNote(
        { ...basePool, openCount: 0, pendingReviewCount: 0, pastDueCount: 0 },
        intl.formatMessage
      )
    ).toBe("No promises yet");

    expect(formatOpenPromisesNote(null, intl.formatMessage)).toBe("No pool yet");
    expect(formatOpenPromisesNote(undefined, intl.formatMessage)).toBeUndefined();
  });
});

describe("formatPromisePoolStatusDetail", () => {
  const basePool: GardenHealthPoolSummary = {
    status: "open",
    hasSeason: true,
    openCount: 14,
    pastDueCount: 1,
    keptCount: 21,
  };

  it("renders season name and kept-of-made as each query resolves and nothing while both are pending", () => {
    expect(
      formatPromisePoolStatusDetail(
        {
          ...basePool,
          seasonName: "Winter 2026",
          seasonKeptOfMade: { kept: 21, made: 30 },
        },
        intl.formatMessage
      )
    ).toBe("Winter 2026, 21 of 30 kept.");

    expect(
      formatPromisePoolStatusDetail(
        { ...basePool, seasonKeptOfMade: { kept: 21, made: 30 } },
        intl.formatMessage
      )
    ).toBe("21 of 30 kept.");

    expect(
      formatPromisePoolStatusDetail({ ...basePool, seasonName: "Winter 2026" }, intl.formatMessage)
    ).toBe("Winter 2026");

    expect(formatPromisePoolStatusDetail(basePool, intl.formatMessage)).toBeNull();
  });

  it("falls back to open and kept totals when no season is active", () => {
    expect(
      formatPromisePoolStatusDetail({ ...basePool, hasSeason: false }, intl.formatMessage)
    ).toBe("14 open · 21 kept");
  });
});

describe("formatJoiningStatusDetail", () => {
  it("appends the waiting count only when positive", () => {
    expect(formatJoiningStatusDetail(true, 5, intl.formatMessage)).toBe(
      "Anyone can join this garden. 5 are waiting."
    );
    expect(formatJoiningStatusDetail(false, 1, intl.formatMessage)).toBe(
      "Stewards invite or approve new members. 1 is waiting."
    );
    expect(formatJoiningStatusDetail(true, 0, intl.formatMessage)).toBe(
      "Anyone can join this garden."
    );
    expect(formatJoiningStatusDetail(true, undefined, intl.formatMessage)).toBe(
      "Anyone can join this garden."
    );
  });
});
