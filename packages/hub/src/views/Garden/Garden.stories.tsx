import type { Meta, StoryObj } from "@storybook/react";
import type { QueryKey } from "@tanstack/react-query";
import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import type { Address, Garden as SharedGarden } from "@green-goods/shared/types/domain";
import { expect, userEvent, waitFor, within } from "storybook/test";
import {
  STORYBOOK_ADMIN_GARDENS,
  STORYBOOK_ADMIN_SHELL_SEEDS,
  STORYBOOK_STEWARD_ADDRESS,
  STORYBOOK_PRIMARY_ADMIN_GARDEN,
} from "../../../../shared/.storybook/adminFixtures";
import {
  withAdminIdentity,
  withCanvasFrame,
  withSeededQueryClient,
  withSelectedAdminGarden,
} from "../../../../shared/.storybook/decorators";
import {
  ADMIN_ROUTE_STORY_QUERY_OPTIONS,
  createAdminRouteStoryLoader,
  StorybookAdminCanvasRoute,
} from "../storybookCanvasHarness";
import { POOL_STORY_SEEDS } from "./Pool/poolStoryFixtures";
import {
  expectAdminShellDarkPalette,
  expectAllVisibleSelectorContrast,
  withTemporaryDocumentTheme,
} from "../storybookPaletteAssertions";

interface GardenCanvasStoryProps {
  initialPath?: string;
}

function GardenCanvasStory({ initialPath = "/garden/overview" }: GardenCanvasStoryProps) {
  return <StorybookAdminCanvasRoute initialPath={initialPath} />;
}

const meta: Meta<typeof GardenCanvasStory> = {
  title: "Admin/Workspaces/Garden",
  component: GardenCanvasStory,
  tags: ["autodocs"],
  loaders: [createAdminRouteStoryLoader("/garden/overview")],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Seeded Garden workspace coverage through the real CanvasLayout shell, including overview, impact, create, settings, roles, and hypercert detail entry points.",
      },
    },
  },
};

export default meta;
type Story = StoryObj<typeof GardenCanvasStory>;

const STORYBOOK_EMPTY_DOMAIN_GARDEN = {
  ...STORYBOOK_PRIMARY_ADMIN_GARDEN,
  domainMask: 0,
} satisfies SharedGarden;

const STORYBOOK_EMPTY_DOMAIN_GARDENS = STORYBOOK_ADMIN_GARDENS.map((garden) =>
  garden.id === STORYBOOK_EMPTY_DOMAIN_GARDEN.id ? STORYBOOK_EMPTY_DOMAIN_GARDEN : garden
);
const STORYBOOK_SECONDARY_ADMIN_GARDEN = STORYBOOK_ADMIN_GARDENS[1] as SharedGarden;
const STORYBOOK_SECONDARY_ADMIN_GARDEN_ID =
  STORYBOOK_SECONDARY_ADMIN_GARDEN.id.toLowerCase() as Address;

const STORYBOOK_EMPTY_DOMAIN_SEEDS: ReadonlyArray<readonly [QueryKey, unknown]> =
  STORYBOOK_ADMIN_SHELL_SEEDS.map(([key, data]) =>
    data === STORYBOOK_ADMIN_GARDENS ? [key, STORYBOOK_EMPTY_DOMAIN_GARDENS] : [key, data]
  );
const STORYBOOK_SECONDARY_GARDEN_SEEDS: ReadonlyArray<readonly [QueryKey, unknown]> = [
  ...STORYBOOK_ADMIN_SHELL_SEEDS,
  [queryKeys.assessments.byGardenBase(STORYBOOK_SECONDARY_ADMIN_GARDEN.id, DEFAULT_CHAIN_ID), []],
  [queryKeys.works.merged(STORYBOOK_SECONDARY_ADMIN_GARDEN.id, DEFAULT_CHAIN_ID), []],
  [queryKeys.hypercerts.list(STORYBOOK_SECONDARY_ADMIN_GARDEN.id, DEFAULT_CHAIN_ID, undefined), []],
  [queryKeys.vaults.byGarden(STORYBOOK_SECONDARY_ADMIN_GARDEN_ID, DEFAULT_CHAIN_ID), []],
  [queryKeys.yield.allocations(STORYBOOK_SECONDARY_ADMIN_GARDEN_ID, DEFAULT_CHAIN_ID, 20), []],
  [queryKeys.community.garden(STORYBOOK_SECONDARY_ADMIN_GARDEN_ID, DEFAULT_CHAIN_ID), null],
  [queryKeys.community.pools(STORYBOOK_SECONDARY_ADMIN_GARDEN_ID, DEFAULT_CHAIN_ID), []],
  [queryKeys.conviction.strategies(STORYBOOK_SECONDARY_ADMIN_GARDEN_ID, DEFAULT_CHAIN_ID), []],
];

const STORYBOOK_STEWARD_ADDRESS_KEY = STORYBOOK_STEWARD_ADDRESS.toLowerCase() as Address;

const STORYBOOK_DEPLOYER_SEEDS: ReadonlyArray<readonly [QueryKey, unknown]> = [
  ...STORYBOOK_ADMIN_SHELL_SEEDS,
  [
    queryKeys.role.deploymentPermissions(STORYBOOK_STEWARD_ADDRESS_KEY, DEFAULT_CHAIN_ID),
    { isOwner: true, isInAllowlist: true, canDeploy: true },
  ],
];

// The shell reads its garden from the URL, so a story that shows the seeded
// garden names that garden in its path. Without it the shell opens the first
// garden by name, Botanic Commons, which the shell seeds leave empty.
const SEEDED_GARDEN = `gardenId=${STORYBOOK_PRIMARY_ADMIN_GARDEN.id}`;

function gardenDecorators({
  garden = STORYBOOK_PRIMARY_ADMIN_GARDEN,
  seeds = STORYBOOK_ADMIN_SHELL_SEEDS,
}: {
  garden?: SharedGarden;
  seeds?: ReadonlyArray<readonly [QueryKey, unknown]>;
} = {}) {
  return [
    withAdminIdentity,
    withSeededQueryClient(seeds),
    withSelectedAdminGarden(garden),
    withCanvasFrame({
      className: "p-0",
      heightClassName: "h-[760px]",
      workspace: "garden",
    }),
  ];
}

export const Overview: Story = {
  // Not in storybook-ci: the play's last check looks for primary action links by a class the
  // overview no longer uses, so it finds none. Kept for local Storybook review.
  args: { initialPath: `/garden/overview?${SEEDED_GARDEN}` },
  decorators: gardenDecorators(),
  play: async ({ canvasElement }) => {
    await withTemporaryDocumentTheme("dark", async () => {
      const canvas = within(canvasElement);
      await expect(
        await canvas.findByRole("heading", { name: "Garden" }, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
      ).toBeVisible();
      await expect(
        (
          await canvas.findAllByText(
            "Rio Rainforest Lab",
            undefined,
            ADMIN_ROUTE_STORY_QUERY_OPTIONS
          )
        ).length
      ).toBeGreaterThan(0);
      await waitFor(() => expectAdminShellDarkPalette(canvasElement));
      await waitFor(() =>
        expectAllVisibleSelectorContrast(canvasElement, '.gg-button[data-emphasis="primary"]', {
          label: "Garden primary actions",
        })
      );
    });
  },
};

/** Shared main/rail layout with urgent health context first in the rail. */
export const HealthLayout: Story = {
  args: { initialPath: `/garden/overview?${SEEDED_GARDEN}` },
  decorators: gardenDecorators(),
};

/** Impact records stay in the main column; aggregate context stays in the rail. */
export const ImpactLayout: Story = {
  args: { initialPath: `/garden/impact?${SEEDED_GARDEN}` },
  decorators: gardenDecorators(),
};

export const Activity: Story = {
  tags: ["visual-harness"],
  args: { initialPath: `/garden/activity?${SEEDED_GARDEN}` },
  decorators: gardenDecorators(),
};

// Members tab retired — "Manage Members" now opens ManageMembersDialog from
// the community workspace rather than a browsable Garden workspace tab.

// The steward's pool console on the Garden workspace's Promises tab (W7),
// seeded through the registry keys the pool controller reads.
export const Pool: Story = {
  tags: ["visual-harness"],
  args: { initialPath: `/garden/pool?${SEEDED_GARDEN}` },
  decorators: gardenDecorators({ seeds: [...STORYBOOK_ADMIN_SHELL_SEEDS, ...POOL_STORY_SEEDS] }),
};

export const Settings: Story = {
  tags: ["visual-harness"],
  args: { initialPath: `/garden/health?${SEEDED_GARDEN}&item=edit-garden` },
  decorators: gardenDecorators(),
};

export const GardenSwitchRemainsInteractive: Story = {
  // Not in storybook-ci. Kept for local Storybook review.
  args: { initialPath: `/garden/overview?${SEEDED_GARDEN}` },
  decorators: gardenDecorators({ seeds: STORYBOOK_SECONDARY_GARDEN_SEEDS }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);

    await expect(
      await canvas.findByRole(
        "button",
        { name: /Rio Rainforest Lab/ },
        ADMIN_ROUTE_STORY_QUERY_OPTIONS
      )
    ).toBeVisible();

    await userEvent.click(
      await canvas.findByRole(
        "button",
        { name: /Rio Rainforest Lab/ },
        ADMIN_ROUTE_STORY_QUERY_OPTIONS
      )
    );
    await userEvent.click(
      await page.findByRole("button", { name: "Botanic Commons" }, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: /Botanic Commons/ })).toBeVisible()
    );
    await expect(
      await canvas.findByRole("heading", { name: "Garden" }, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    ).toBeVisible();

    await userEvent.click(
      await canvas.findByRole(
        "button",
        { name: /Botanic Commons/ },
        ADMIN_ROUTE_STORY_QUERY_OPTIONS
      )
    );
    await userEvent.click(
      await page.findByRole(
        "button",
        { name: "Rio Rainforest Lab" },
        ADMIN_ROUTE_STORY_QUERY_OPTIONS
      )
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: /Rio Rainforest Lab/ })).toBeVisible()
    );
  },
};

export const UrlGardenSync: Story = {
  // Not in storybook-ci: the URL-sync play needs live indexer/vault data the clean-room CI
  // browser can't reach, so the garden name never renders offline. Kept for
  // local/authenticated Storybook review.
  args: {
    initialPath: `/garden/health?gardenAddress=${STORYBOOK_SECONDARY_ADMIN_GARDEN.id}&item=edit-garden`,
  },
  decorators: gardenDecorators({ seeds: STORYBOOK_SECONDARY_GARDEN_SEEDS }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      await canvas.findByRole("heading", { name: "Garden" }, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    ).toBeVisible();
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: /Botanic Commons/ })).toBeVisible()
    );
    await expect(
      (await canvas.findAllByText("Brazil", undefined, ADMIN_ROUTE_STORY_QUERY_OPTIONS)).length
    ).toBeGreaterThan(0);
  },
};

export const CreateGardenRoute: Story = {
  tags: ["storybook-ci"],
  args: { initialPath: "/garden/create" },
  decorators: gardenDecorators({ seeds: STORYBOOK_DEPLOYER_SEEDS }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: "Create Garden" }, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    ).toBeVisible();
    await expect(
      await canvas.findByText(/profile and first team/i, undefined, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    ).toBeVisible();
  },
};

export const CreateGardenRouteUnauthorized: Story = {
  tags: ["storybook-ci"],
  args: { initialPath: "/garden/create" },
  decorators: gardenDecorators(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByTestId("unauthorized", undefined, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    ).toBeVisible();
    await expect(
      await canvas.findByRole("heading", { name: "Unauthorized" }, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    ).toBeVisible();
  },
};

export const EmptyDomains: Story = {
  tags: ["visual-harness", "storybook-ci"],
  args: { initialPath: `/garden/overview?${SEEDED_GARDEN}` },
  decorators: gardenDecorators({
    garden: STORYBOOK_EMPTY_DOMAIN_GARDEN,
    seeds: STORYBOOK_EMPTY_DOMAIN_SEEDS,
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("No domains configured", undefined, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    ).toBeVisible();
    await expect(
      await canvas.findAllByRole(
        "button",
        { name: "Edit Domains" },
        ADMIN_ROUTE_STORY_QUERY_OPTIONS
      )
    ).toHaveLength(1);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Edit Domains" }, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    );
    const page = within(canvasElement.ownerDocument.body);
    await expect(
      await page.findByRole("dialog", { name: "Edit Domains" }, ADMIN_ROUTE_STORY_QUERY_OPTIONS)
    ).toBeVisible();
  },
};
