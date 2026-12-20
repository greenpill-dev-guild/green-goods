/** @vitest-environment happy-dom */

/**
 * The group inspector: one row per person who took a copy, with the facts the
 * pool's activity gives; one row for the copies nobody has taken; filters by
 * count; and Edit Reward beside Seed More Like This only while it is open.
 */

import { groupCommitmentsForDisplay } from "@green-goods/shared/modules/commitment-pooling/display-groups";
import { createIntl } from "react-intl";
import { describe, expect, it, vi } from "vitest";
import type { PoolCommitmentGroup } from "@/views/Garden/Pool/poolCommitmentRows";
import { STORY_PRICE_STATE } from "@/views/Garden/Pool/poolStoryFixtures";
import { STORY_NOW } from "@/views/Garden/Pool/poolStoryActors";
import {
  STORY_GROUP_COPIES,
  STORY_GROUP_EVENTS,
  STORY_GROUP_METADATA,
  STORY_GROUP_TITLES,
} from "@/views/Garden/Pool/poolStoryGroups";
import { GroupInspector } from "@/views/Garden/Pool/Group/GroupInspector";
import { groupSetAt } from "@/views/Garden/Pool/Group/groupInspectorModel";
import { groupReward, groupTerms } from "@/views/Garden/Pool/Group/groupTerms";
import { fireEvent, renderWithProviders, screen, within } from "../test-utils";

// The inspector proves what it lists; names resolve under their own tests.
vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", () => ({
  useEnsName: () => ({ data: null }),
}));
vi.mock("@green-goods/shared/hooks/ens/useGreenGoodsEnsName", () => ({
  useGreenGoodsEnsName: () => ({ data: null }),
}));
vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useGardens: () => ({ data: [] }),
}));

const [GROUP] = groupCommitmentsForDisplay({
  commitments: STORY_GROUP_COPIES,
  metadataByCID: STORY_GROUP_TITLES,
}) as [PoolCommitmentGroup];

function inspector(
  overrides: {
    canEditReward?: boolean;
    canEditConfirmers?: boolean;
    isOnline?: boolean;
    canSeedMore?: boolean;
    waitingOnYou?: ReadonlySet<string>;
  } = {}
) {
  const handlers = {
    onClose: vi.fn(),
    onOpenCommitment: vi.fn(),
    onSeedMore: vi.fn(),
    onEditReward: vi.fn(),
    onEditConfirmers: vi.fn(),
  };
  renderWithProviders(
    <GroupInspector
      open
      group={GROUP}
      title="Household water survey"
      cycleName="Season of First Rains"
      chainId={42161}
      terms={[["Asks for", "1 survey · The pool asks"]]}
      rewarded
      canEditReward={overrides.canEditReward ?? false}
      canEditConfirmers={overrides.canEditConfirmers}
      isOnline={overrides.isOnline}
      canSeedMore={overrides.canSeedMore}
      events={STORY_GROUP_EVENTS}
      waitingOnYou={overrides.waitingOnYou ?? new Set()}
      {...handlers}
    />
  );
  return handlers;
}

const people = () => within(screen.getByTestId("group-people")).getAllByRole("listitem");

describe("GroupInspector", () => {
  it("shows rewarded copies without offering to clone them when deferred", () => {
    inspector({ canSeedMore: false });
    expect(screen.queryByRole("button", { name: "Seed More Like This" })).not.toBeInTheDocument();
    expect(
      screen.getByText("G$ reward promises cannot be copied in this release.")
    ).toBeInTheDocument();
    expect(people()).toHaveLength(7);
  });
  it("leads each taken copy with its person and its facts, and folds the rest into one row", () => {
    inspector();
    const rows = people();
    // Six taken, most in need of attention first, then the four nobody has taken.
    expect(rows).toHaveLength(7);
    expect(rows[0]).toHaveTextContent(/Proof .* · Not confirmed yet · G\$ reward not paid yet/);
    expect(rows[6]).toHaveTextContent("4 not taken up yet");
    // Each of the three took two: the later of each says so.
    expect(screen.getAllByText(/2nd from this group/)).toHaveLength(3);
    expect(screen.getAllByText(/G\$ reward paid/)).toHaveLength(1);
  });

  it("filters by count, offering only the counts that have copies", () => {
    inspector();
    const filters = screen.getByRole("group", { name: "Which promises to show" });
    expect(
      within(filters)
        .getAllByRole("button")
        .map((chip) => chip.textContent)
    ).toEqual(["All (10)", "Available (4)", "In progress (3)", "Kept (2)", "Ended (1)"]);
    fireEvent.click(within(filters).getByRole("button", { name: "Kept (2)" }));
    expect(people()).toHaveLength(2);
    fireEvent.click(within(filters).getByRole("button", { name: "Available (4)" }));
    expect(people().map((row) => row.textContent)).toEqual([
      expect.stringContaining("4 not taken up yet"),
    ]);
  });

  it("opens a copy's own inspector from its row, and an available copy from the not-taken row", () => {
    const { onOpenCommitment } = inspector();
    fireEvent.click(within(people()[6]!).getByRole("button"));
    expect(onOpenCommitment).toHaveBeenCalledWith(STORY_GROUP_COPIES[0]);
    fireEvent.click(within(people()[0]!).getByRole("button"));
    expect(onOpenCommitment).toHaveBeenLastCalledWith(STORY_GROUP_COPIES[4]);
  });

  it("leaves Edit Reward out once a copy is kept, with Seed More Like This still there", () => {
    const { onSeedMore } = inspector();
    expect(screen.queryByRole("button", { name: "Edit Reward" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /seed more like this/i }));
    expect(onSeedMore).toHaveBeenCalled();
  });

  it("marks only the copies waiting on this steward, first in the list", () => {
    const waiting = STORY_GROUP_COPIES.find(
      (copy) => copy.onchainState === "READY_FOR_CONFIRMATION"
    );
    inspector({ waitingOnYou: new Set([waiting!.id]) });
    const rows = people();
    expect(rows[0]).toHaveTextContent(/Needs you.*Waiting to be confirmed/);
    expect(rows.filter((row) => row.textContent?.includes("Needs you"))).toHaveLength(1);
  });

  it("offers Edit Reward while it is open, and says until when", () => {
    const { onEditReward } = inspector({ canEditReward: true });
    fireEvent.click(screen.getByRole("button", { name: "Edit Reward" }));
    expect(onEditReward).toHaveBeenCalled();
    expect(screen.getByText("Edit Reward is open until one of this group is kept.")).toBeVisible();
  });

  it("holds both edits while offline, since they are sent right away, and says why", () => {
    inspector({ canEditReward: true, canEditConfirmers: true, isOnline: false });
    expect(screen.getByRole("button", { name: "Edit Reward" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit Confirmers" })).toBeDisabled();
    expect(
      screen.getByText("Needs a connection. Pool changes are sent right away, not queued.")
    ).toBeVisible();
  });
});

describe("the group's reward line", () => {
  const intl = createIntl({ locale: "en", messages: {} });
  const now = Number(STORY_NOW) * 1000;
  it("keeps exact USDC amounts per copy and distinguishes legacy external terms", () => {
    const request = {
      ...GROUP.children[0]!,
      chainId: 42161,
      direction: "REQUEST",
      claimType: "INDIVIDUAL",
      payerGarden: "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3",
      considerationRail: "ARBITRUM_EXTERNAL",
      considerationSource: "0x6877f57988DA56D64C85d3B14D0a4425e1532Cc8",
      considerationToken: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
      considerationAmount: 20_000_001n,
      metadataCID: "usdc",
    } as const;
    const children = [
      request,
      { ...request, commitmentId: 2n },
      { ...request, commitmentId: 3n, considerationAmount: 8_000_000n },
      { ...request, commitmentId: 4n, metadataCID: "legacy" },
    ];
    const metadata = new Map([["usdc", { ...STORY_GROUP_METADATA, rewardVersion: 2 as const }]]);
    const reward = groupReward(children, metadata);
    expect(reward.currentWei).toBeNull();
    const terms = groupTerms({
      intl,
      children,
      metadata: null,
      reward,
      price: STORY_PRICE_STATE,
      setAt: null,
      now,
    });
    expect(terms.find(([label]) => label === "Reward")?.[1]).toBe(
      "2 × 20.000001 USDC · 1 × 8 USDC · 1 × External payout record"
    );
    expect(groupReward([{ ...request, claimType: "GARDEN" }], metadata).usdcLegs).toBeUndefined();
  });

  it("reads different available rewards from each child's own CID after a partial edit", () => {
    const children = [
      { ...GROUP.children[0]!, metadataCID: "five", considerationAmount: 5n },
      { ...GROUP.children[0]!, metadataCID: "seven", considerationAmount: 7n },
      { ...GROUP.children[0]!, metadataCID: "missing", considerationAmount: null },
    ];
    const metadata = new Map(
      [
        ["five", 5],
        ["seven", 7],
      ].map(
        ([cid, amount]) =>
          [
            String(cid),
            {
              ...STORY_GROUP_METADATA,
              reward: {
                version: 1 as const,
                usdCents: String(Number(amount) * 100),
                goodDollarWei: String(amount),
              },
            },
          ] as const
      )
    );
    const reward = groupReward(children, metadata);
    expect(reward.available).toEqual([
      { wei: 5n, centsAsSet: 500n },
      { wei: 7n, centsAsSet: 700n },
      { wei: null, centsAsSet: null },
    ]);
    const line = groupTerms({
      intl,
      children,
      metadata: null,
      reward,
      price: STORY_PRICE_STATE,
      setAt: null,
      now,
    }).find(([label]) => label === "Reward")?.[1];
    expect(line).toBe("3 available: 1 × $5.00 · 1 × $7.00 · 1 × —");
  });
  it("reads each taken agreement from that child's CID after multiple reward edits", () => {
    const children = [
      {
        ...GROUP.children[0]!,
        onchainState: "ACCEPTED" as const,
        metadataCID: "three",
        considerationAmount: 3n,
      },
      {
        ...GROUP.children[0]!,
        onchainState: "ACCEPTED" as const,
        metadataCID: "four",
        considerationAmount: 4n,
      },
      {
        ...GROUP.children[0]!,
        onchainState: "REQUESTED" as const,
        metadataCID: "five",
        considerationAmount: 5n,
      },
    ];
    const metadata = new Map(
      [3, 4, 5].map(
        (amount) =>
          [
            ["", "", "", "three", "four", "five"][amount]!,
            {
              ...STORY_GROUP_METADATA,
              reward: {
                version: 1 as const,
                usdCents: String(amount * 100),
                goodDollarWei: String(amount),
              },
            },
          ] as const
      )
    );
    const reward = groupReward(children, metadata);
    expect(reward).toEqual({
      currentWei: 5n,
      centsAsSet: 500n,
      available: [{ wei: 5n, centsAsSet: 500n }],
      taken: [
        { wei: 3n, centsAsSet: 300n },
        { wei: 4n, centsAsSet: 400n },
      ],
    });
    const line = groupTerms({
      intl,
      children,
      metadata: null,
      reward,
      price: STORY_PRICE_STATE,
      setAt: null,
      now,
    }).find(([label]) => label === "Reward")?.[1];
    expect(line).toBe("1 available at $5.00 each in G$ · taken rewards: 1 × $3.00 · 1 × $4.00");
    metadata.delete("four");
    expect(groupReward(children, metadata).taken[1]).toEqual({ wei: 4n, centsAsSet: null });
  });
  const rewardOf = (metadata: typeof STORY_GROUP_METADATA | null, setAt: number | null) => {
    const terms = groupTerms({
      intl,
      children: GROUP.children,
      metadata,
      reward: groupReward(
        GROUP.children,
        metadata
          ? new Map(
              GROUP.children.flatMap((child) =>
                child.metadataCID ? [[child.metadataCID, metadata] as const] : []
              )
            )
          : new Map()
      ),
      price: STORY_PRICE_STATE,
      setAt,
      now,
    });
    return terms.find(([label]) => label === "Reward")?.[1];
  };

  it("names the day the G$ amount was fixed while the chain still holds it", () => {
    const setAt = groupSetAt(GROUP.children, STORY_GROUP_EVENTS);
    // The first copy's creation, five days back in the story's activity.
    expect(setAt).toBe(STORY_GROUP_EVENTS[0]!.timestamp * 1000);
    expect(rewardOf(STORY_GROUP_METADATA, setAt)).toMatch(
      /^\$5\.00 each in G\$, paid once it’s kept \([\d,]+ G\$, set [A-Z][a-z]{2} \d{1,2}\)$/
    );
  });

  it("leaves the day out when the activity doesn't reach it or the dollars aren't known as set", () => {
    expect(groupSetAt(GROUP.children, [])).toBeNull();
    expect(rewardOf(STORY_GROUP_METADATA, null)).not.toMatch(/set /);
    // Without the set's reward record, the amount reads at today's rate, with no day.
    expect(rewardOf(null, groupSetAt(GROUP.children, STORY_GROUP_EVENTS))).toMatch(
      /^about \$[\d.,]+ each in G\$, paid once it’s kept \([\d,]+ G\$\)$/
    );
  });
});

describe("the group's confirmers line", () => {
  const intl = createIntl({ locale: "en", messages: {} });
  const ANA = "0x2222222222222222222222222222222222222222" as const;
  const OLD = "0x3333333333333333333333333333333333333333" as const;
  const NEW = "0x4444444444444444444444444444444444444444" as const;
  const copyOf = (onchainState: "REQUESTED" | "ACCEPTED", confirmers: `0x${string}`[]) => ({
    ...GROUP.children[0]!,
    onchainState,
    confirmers,
    confirmationThreshold: 1,
  });
  const line = (children: ReturnType<typeof copyOf>[]) =>
    groupTerms({
      intl,
      children,
      metadata: null,
      reward: groupReward(children, new Map()),
      price: STORY_PRICE_STATE,
      setAt: null,
      now: 0,
    }).find(([label]) => label === "Claim mode · confirmers")?.[1];

  it("reads the accounts, so a swap that reached only some available copies shows", () => {
    // Both read "Named group · 1 of 2", but only one names the new account.
    expect(line([copyOf("REQUESTED", [ANA, NEW]), copyOf("REQUESTED", [ANA, OLD])])).toBe(
      "Open · Not the same on every available one"
    );
  });

  it("names the available copies' rule when only taken ones differ", () => {
    expect(line([copyOf("REQUESTED", [ANA, NEW]), copyOf("ACCEPTED", [ANA, OLD])])).toBe(
      "Open · Named group · 1 of 2 for available ones; taken ones keep theirs"
    );
  });
});
