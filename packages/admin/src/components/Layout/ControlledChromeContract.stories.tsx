import { AppBar } from "@green-goods/shared/components/Canvas/AppBar";
import { GardenChip } from "@green-goods/shared/components/Canvas/GardenChip";
import { MainSheet } from "@green-goods/shared/components/Canvas/MainSheet";
import {
  NavigationBar,
  type ToolbarSlot,
} from "@green-goods/shared/components/Canvas/NavigationBar";
import { RiAppsLine, RiHammerLine, RiSeedlingLine, RiTeamLine } from "@remixicon/react";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import { withCanvasFrame } from "../../../../shared/.storybook/decorators";
import { expectAdminShellDarkPalette } from "../../views/storybookPaletteAssertions";

interface ControlledChromeContractProps {
  theme: "light" | "dark";
}

const slots: ToolbarSlot[] = [
  {
    id: "review",
    label: "Review",
    labelId: "hub.nav.review",
    icon: RiAppsLine,
    path: "/review",
    visible: true,
  },
  {
    id: "garden",
    label: "Garden",
    labelId: "hub.nav.garden",
    icon: RiSeedlingLine,
    path: "/garden",
    visible: true,
  },
  {
    id: "community",
    label: "Community",
    labelId: "hub.nav.community",
    icon: RiTeamLine,
    path: "/community",
    visible: true,
  },
  {
    id: "actions",
    label: "Actions",
    labelId: "app.admin.nav.actions",
    icon: RiHammerLine,
    path: "/actions",
    visible: true,
  },
];

function chromeBackdropValue(element: Element): string {
  const styles = window.getComputedStyle(element);
  return (
    styles.getPropertyValue("backdrop-filter") ||
    styles.getPropertyValue("-webkit-backdrop-filter") ||
    "none"
  );
}

function expectTransparentAppBar(element: Element) {
  const styles = window.getComputedStyle(element);
  expect(styles.backgroundImage).toBe("none");
  expect(styles.backgroundColor === "transparent" || styles.backgroundColor.endsWith(", 0)")).toBe(
    true
  );
  expect(styles.borderBottomWidth).toBe("0px");
  expect(styles.boxShadow).toBe("none");
  expect(chromeBackdropValue(element)).toBe("none");
}

function ControlledChromeContract({ theme }: ControlledChromeContractProps) {
  const garden = { id: "rio", name: "Rio Rainforest Lab" };

  return (
    <div
      className="admin-m3 workspace-canvas workspace-canvas-grid h-full min-h-[680px]"
      data-theme={theme}
      data-tone="review"
      data-workspace="review"
    >
      <div className="canvas-area-top">
        <AppBar
          gardenChip={
            <GardenChip
              gardens={[garden]}
              selectedGarden={garden}
              onSelectGarden={fn()}
              onCreateGarden={fn()}
            />
          }
          onOpenSearch={fn()}
          onOpenNotifications={fn()}
          onOpenSettings={fn()}
          onOpenProfile={fn()}
        />
      </div>

      <MainSheet>
        <main className="main-scroll-area mx-auto h-full w-full max-w-[960px] overflow-y-auto px-5 pt-4">
          <section className="canvas-route-card surface-section p-5" data-testid="solid-content">
            <div className="flex flex-col gap-4">
              <div>
                <p className="type-label-sm text-text-soft">Dense route surface</p>
                <h1 className="type-title-md font-semibold text-text-strong">
                  Controlled Chrome Boundary
                </h1>
                <p className="mt-2 max-w-2xl type-body text-text-sub">
                  Route cards, form panels, records, and tables stay solid while persistent chrome
                  carries the subtle liquid material.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="surface-card p-4">
                  <p className="type-label-sm text-text-soft">Record panel</p>
                  <p className="mt-1 type-title-sm text-text-strong">Solid material</p>
                </div>
                <div className="surface-card p-4">
                  <p className="type-label-sm text-text-soft">Form panel</p>
                  <p className="mt-1 type-title-sm text-text-strong">No glass wash</p>
                </div>
              </div>
            </div>
          </section>
        </main>
      </MainSheet>

      <div className="canvas-area-bottom">
        <NavigationBar
          slots={slots}
          activePath="/review"
          onNavigate={fn()}
          fab={{
            actions: [
              {
                id: "edit-garden",
                icon: RiSeedlingLine,
                label: "Edit Garden",
                labelId: "hub.garden.action.editGarden",
              },
              {
                id: "view-public",
                icon: RiTeamLine,
                label: "View Public",
                labelId: "hub.garden.action.viewPublic",
              },
            ],
            onAction: fn(),
          }}
        />
      </div>
    </div>
  );
}

const meta = {
  title: "Admin/Shell/ControlledChromeContract",
  component: ControlledChromeContract,
  tags: ["autodocs"],
  args: {
    theme: "light",
  },
  argTypes: {
    theme: {
      control: "inline-radio",
      options: ["light", "dark"],
    },
  },
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Executable admin material contract: AppBar root stays transparent, Navigation/FAB carry Controlled Chrome, and dense route content stays solid in light and dark themes (side sheets are retired — the AdminDialog inspector owns its own scrim).",
      },
    },
  },
  decorators: [
    withCanvasFrame({
      className: "p-0",
      heightClassName: "h-[720px]",
      workspace: "review",
    }),
  ],
} satisfies Meta<typeof ControlledChromeContract>;

export default meta;
type Story = StoryObj<typeof meta>;

export const LightContract: Story = {
  tags: ["storybook-ci"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const appBar = await canvas.findByRole("banner");
    const nav = await canvas.findByRole("navigation");
    const content = await canvas.findByTestId("solid-content");

    await expect(appBar).toHaveAttribute("data-component", "AppBar");
    expectTransparentAppBar(appBar);
    expectAdminShellDarkPalette(canvasElement);
    expect(chromeBackdropValue(nav)).toContain("blur");
    expect(chromeBackdropValue(content)).toBe("none");
    expect(content.className).not.toMatch(/glass|backdrop/i);
  },
};

export const DarkContract: Story = {
  tags: ["storybook-ci"],
  // The document root carries the theme too, as in the Hub, so every token the
  // panels read resolves dark rather than only the ones redefined on the frame.
  globals: { theme: "dark" },
  args: {
    theme: "dark",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const appBar = await canvas.findByRole("banner");
    const nav = await canvas.findByRole("navigation");
    const content = await canvas.findByTestId("solid-content");

    await expect(appBar).toHaveAttribute("data-component", "AppBar");
    expectTransparentAppBar(appBar);
    expectAdminShellDarkPalette(canvasElement);
    expect(chromeBackdropValue(nav)).toContain("blur");
    expect(chromeBackdropValue(content)).toBe("none");
    expect(content.className).not.toMatch(/glass|backdrop/i);
  },
};
