import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import type { Address } from "@green-goods/shared/types/domain";
import type { VaultEvent, VaultEventType } from "@green-goods/shared/types/vaults";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import { daysAgo } from "../../../../shared/.storybook/fixtures";
import { withAdminIdentity, withSeededQueryClient } from "../../../../shared/.storybook/decorators";
import { VaultEventHistory } from "./VaultEventHistory";

const GARDEN_ADDRESS = "0x1234567890abcdef1234567890abcdef12345678" as Address;
const WETH_ASSET = (
  DEFAULT_CHAIN_ID === 11155111
    ? "0x7b79995e5f793a07bc00c21412e50ecae098e7f9"
    : "0x82af49447d8a07e3bd95bd0d56f35241523fbab1"
) as Address;
const DAI_ASSET = (
  DEFAULT_CHAIN_ID === 11155111
    ? "0x68194a729c2450ad26072b3d33adacbcef39d574"
    : "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1"
) as Address;
const VAULT = "0x00000000000000000000000000000000000aaaa1" as Address;
const ACTOR_A = "0x1111111111111111111111111111111111111111" as Address;
const ACTOR_B = "0x2222222222222222222222222222222222222222" as Address;

// Must match the `limit` that `VaultEventHistory` passes to
// `useVaultEvents` — the seeded key tuple includes `limit`, so any
// drift silently falls through to the real (mock-transport) query.
const VAULT_EVENTS_STORY_LIMIT = 200;
const eventsKey = queryKeys.vaults.events(
  GARDEN_ADDRESS.toLowerCase(),
  DEFAULT_CHAIN_ID,
  VAULT_EVENTS_STORY_LIMIT
);

function makeEvent(
  id: string,
  eventType: VaultEventType,
  amount: bigint | null,
  daysAgoCount: number,
  actor: Address = ACTOR_A,
  asset: Address = DAI_ASSET
): VaultEvent {
  return {
    id,
    chainId: DEFAULT_CHAIN_ID,
    garden: GARDEN_ADDRESS,
    asset,
    vaultAddress: VAULT,
    eventType,
    actor,
    amount,
    shares: amount,
    txHash: `0x${id.padStart(64, "0")}` as `0x${string}`,
    timestamp: daysAgo(daysAgoCount),
  };
}

const EVENTS: VaultEvent[] = [
  makeEvent("1", "DEPOSIT", 1_000_000_000_000_000_000_000n, 1, ACTOR_A, DAI_ASSET),
  makeEvent("2", "HARVEST", 44_000_000_000_000_000_000n, 3, ACTOR_A, DAI_ASSET),
  makeEvent("3", "DEPOSIT", 1_500_000_000_000_000_000_000n, 5, ACTOR_B, DAI_ASSET),
  makeEvent("4", "WITHDRAW", 100_000_000_000_000_000n, 10, ACTOR_B, WETH_ASSET),
  makeEvent("5", "EMERGENCY_PAUSED", null, 14, ACTOR_A, DAI_ASSET),
];

const meta: Meta<typeof VaultEventHistory> = {
  title: "Admin/Workflows/Vault/VaultEventHistory",
  component: VaultEventHistory,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Real `VaultEventHistory`. Seeds `useVaultEvents` with fixture events; renders the 5-column table (Event, By, When, Amount, Receipt) on desktop and compact receipt-linked rows on phone.",
      },
    },
  },
  args: {
    gardenAddress: GARDEN_ADDRESS,
  },
};

export default meta;
type Story = StoryObj<typeof VaultEventHistory>;

export const WithEvents: Story = {
  tags: ["storybook-ci"],
  decorators: [withAdminIdentity, withSeededQueryClient([[eventsKey, EVENTS]])],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const table = await canvas.findByRole("table");
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent?.trim());
    await expect(headers).toEqual(["Event", "By", "When", "Amount", "Receipt"]);
    await expect(within(table).getByText("+1,000 DAI")).toBeVisible();
    await expect(within(table).getByText("+44 DAI")).toBeVisible();
    await expect(within(table).getByText("-0.1 WETH")).toBeVisible();
    await expect(within(table).getByText("N/A")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Withdrawals" }));
    await expect(within(table).getAllByRole("row")).toHaveLength(2);
    await userEvent.click(canvas.getByRole("button", { name: "All" }));
  },
};

export const PhoneLayout: Story = {
  decorators: [withAdminIdentity, withSeededQueryClient([[eventsKey, EVENTS]])],
  parameters: {
    viewport: { defaultViewport: "mobile1" },
  },
};

export const Empty: Story = {
  decorators: [withAdminIdentity, withSeededQueryClient([[eventsKey, []]])],
};

export const LongList: Story = {
  decorators: [
    withAdminIdentity,
    withSeededQueryClient([
      [
        eventsKey,
        Array.from({ length: 35 }, (_, i) =>
          makeEvent(
            String(i + 1),
            i % 3 === 0 ? "DEPOSIT" : i % 3 === 1 ? "HARVEST" : "WITHDRAW",
            1_000_000_000_000_000_000n * BigInt((i % 9) + 1),
            i,
            i % 2 === 0 ? ACTOR_A : ACTOR_B,
            i % 4 === 0 ? WETH_ASSET : DAI_ASSET
          )
        ),
      ],
    ]),
  ],
};
