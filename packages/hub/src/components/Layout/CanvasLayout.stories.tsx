import { GardenChip } from "@green-goods/shared/components/Canvas/GardenChip";
import type { ToolbarSlot } from "@green-goods/shared/components/Canvas/NavigationBar";
import { RiAppsLine, RiHammerLine, RiSeedlingLine, RiTeamLine } from "@remixicon/react";
import type { Meta, StoryObj } from "@storybook/react";
import { type ComponentProps, useMemo, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { AdminDialog } from "@/components/AdminDialog";
import { AppBar, MainSheet, NavigationBar } from "@/components/Shell";
import {
  STORYBOOK_ADMIN_DEPLOYER_SEEDS,
  STORYBOOK_ADMIN_SHELL_SEEDS,
} from "../../../../shared/.storybook/adminFixtures";
import {
  withAdminIdentity,
  withAdminIdentityRole,
  withCanvasFrame,
  withRouter,
  withSeededQueryClient,
} from "../../../../shared/.storybook/decorators";
import {
  expectAdminShellDarkPalette,
  withTemporaryDocumentTheme,
} from "../../views/storybookPaletteAssertions";
import { CanvasLayout } from "./CanvasLayout";

const gardens = [
  { id: "garden-1", name: "Comunidad Verde" },
  { id: "garden-2", name: "Jardim Botafogo" },
];

interface MockCanvasLayoutProps extends ComponentProps<typeof CanvasLayout> {
  empty?: boolean;
  activePath: string;
}

function CanvasLayoutVisualHarness({ empty = false, activePath, grove }: MockCanvasLayoutProps) {
  const [selectedGarden, setSelectedGarden] = useState(gardens[0]);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const slots = useMemo<ToolbarSlot[]>(
    () => [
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
        visible: !empty,
      },
      {
        id: "community",
        label: "Community",
        labelId: "hub.nav.community",
        icon: RiTeamLine,
        path: "/community",
        visible: !empty,
      },
      {
        id: "actions",
        label: "Actions",
        labelId: "app.admin.nav.actions",
        icon: RiHammerLine,
        path: "/actions",
        visible: true,
      },
    ],
    [empty]
  );

  const gardenChip = (
    <GardenChip
      gardens={empty ? [] : gardens}
      selectedGarden={empty ? null : selectedGarden}
      onSelectGarden={(garden) => garden && setSelectedGarden(garden)}
      onCreateGarden={fn()}
    />
  );

  return (
    <>
      <div className="canvas-area-top">
        <AppBar
          gardenChip={gardenChip}
          grove={grove}
          onOpenSearch={fn()}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenProfile={fn()}
        />
      </div>
      <MainSheet>
        <main className="h-full overflow-y-auto p-6">
          {empty ? (
            <section className="flex min-h-full items-center justify-center text-center">
              <div>
                <h2 className="type-title-md text-text-strong">No garden access yet</h2>
                <p className="mt-2 type-body text-text-sub">
                  Create a garden or ask an owner to add your wallet.
                </p>
              </div>
            </section>
          ) : (
            <section className="space-y-4">
              <h2 className="type-title-md text-text-strong">Review workbench</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl bg-bg-soft p-4 shadow-[var(--edge-rest)]">
                  Pending review
                </div>
                <div className="rounded-xl bg-bg-soft p-4 shadow-[var(--edge-rest)]">
                  Ready to certify
                </div>
              </div>
            </section>
          )}
        </main>
      </MainSheet>
      <div className="canvas-area-bottom">
        <NavigationBar slots={slots} activePath={activePath} onNavigate={fn()} />
      </div>
      <AdminDialog
        open={settingsOpen}
        onOpenChange={(next) => {
          if (!next) setSettingsOpen(false);
        }}
        title="Settings"
        tone="review"
        size="medium"
      >
        <div className="p-5 type-body text-text-sub">Account settings and network details.</div>
      </AdminDialog>
    </>
  );
}

function StorybookRouteContent({ title }: { title: string }) {
  return (
    <section className="space-y-4 p-6" data-testid="storybook-route-content">
      <div>
        <p className="type-meta-sm text-text-soft">Storybook route</p>
        <h1 className="type-title-md font-semibold text-text-strong">{title}</h1>
      </div>
      <div className="surface-section p-4">
        <p className="type-body text-text-sub">
          Real CanvasLayout shell content rendered through React Router outlet.
        </p>
      </div>
    </section>
  );
}

function RealCanvasLayoutStory({ grove }: ComponentProps<typeof CanvasLayout>) {
  return (
    <Routes>
      <Route element={<CanvasLayout grove={grove} />}>
        <Route path="/review/*" element={<StorybookRouteContent title="Review workbench" />} />
        <Route path="/garden/*" element={<StorybookRouteContent title="Garden overview" />} />
        <Route
          path="/community/*"
          element={<StorybookRouteContent title="Community operations" />}
        />
        <Route path="/actions/*" element={<StorybookRouteContent title="Action registry" />} />
        <Route path="/profile/*" element={<StorybookRouteContent title="Profile" />} />
      </Route>
    </Routes>
  );
}

type CanvasLayoutStoryArgs = MockCanvasLayoutProps;
type AdminWorkspaceTone = "review" | "garden" | "community" | "actions";

function getCanvasLayoutRoot(canvasElement: HTMLElement): HTMLElement {
  const root = canvasElement.querySelector<HTMLElement>('[data-component="CanvasLayout"]');
  expect(root).not.toBeNull();
  return root as HTMLElement;
}

// Hub M3 1a: the dark canvas ground is constant (the m3 floor); workspace
// identity is the faint wash overlay. The contract per route is (a) the
// [data-tone] attribute lands, and (b) the registered wash color
// (--tone-surface-tint-color) resolves to a real, per-tone color — collected
// by the caller to also prove the four workspaces resolve distinct washes.
function expectDarkCanvasWash(
  root: HTMLElement,
  tone: AdminWorkspaceTone,
  washes: Map<AdminWorkspaceTone, string>
) {
  expect(root).toHaveAttribute("data-tone", tone);
  const wash = window.getComputedStyle(root).getPropertyValue("--tone-surface-tint-color").trim();
  expect(wash).not.toBe("");
  expect(wash).not.toBe("transparent");

  // --tone-surface-tint-color is an @property custom property that cross-fades
  // between workspaces, while data-tone flips synchronously on click. A sample
  // taken the instant the attribute lands can still be the outgoing tone's
  // color. Reject a value another tone already claimed so waitFor keeps
  // polling until the transition has actually settled on this tone.
  for (const [recordedTone, recordedWash] of washes) {
    if (recordedTone !== tone) expect(wash).not.toBe(recordedWash);
  }

  washes.set(tone, wash);
}

const meta: Meta<CanvasLayoutStoryArgs> = {
  title: "Admin/Shell/CanvasLayout",
  component: CanvasLayout,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Admin canvas shell coverage. The CI story renders the real CanvasLayout through router, auth, wagmi, and seeded React Query providers; the visual harness stories keep focused shell state catalogs available without satisfying CI coverage.",
      },
    },
  },
  args: {
    empty: false,
    activePath: "/review",
  },
  argTypes: {
    empty: {
      control: "boolean",
      description: "Show the no-garden state inside the canvas.",
    },
    activePath: {
      control: "select",
      options: ["/review", "/garden", "/community", "/actions"],
    },
  },
};

export default meta;
type Story = StoryObj<CanvasLayoutStoryArgs>;

export const RealProviderShell: Story = {
  tags: ["storybook-ci"],
  render: ({ grove }) => <RealCanvasLayoutStory grove={grove} />,
  decorators: [
    withAdminIdentity,
    withSeededQueryClient(STORYBOOK_ADMIN_SHELL_SEEDS),
    withRouter(["/review/work"]),
    withCanvasFrame({
      className: "p-0",
      heightClassName: "h-[760px]",
      workspace: "review",
    }),
  ],
  parameters: {
    docs: {
      description: {
        story:
          "CI-covered real CanvasLayout composition. It exercises auth, router outlet rendering, garden selection, navigation chrome, the AdminDialog account inspector (the right sheet is retired), and the real CommandPalette entry point against deterministic Storybook seeds.",
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("banner")).toHaveAttribute("data-component", "AppBar");
    await expect(await canvas.findByRole("heading", { name: "Review workbench" })).toBeVisible();
    await expect(await canvas.findByRole("button", { name: "Botanic Commons" })).toBeVisible();

    const searchButton = canvas.queryByRole("button", { name: "Open Search" });
    if (searchButton) {
      await userEvent.click(searchButton);
      const body = within(document.body);
      const palette = await body.findByRole("dialog", { name: "Command palette" });
      const paletteCanvas = within(palette);
      const searchInput = await paletteCanvas.findByPlaceholderText(
        /search pages, gardens, actions/i
      );
      await expect(searchInput).toBeInTheDocument();
      await userEvent.type(searchInput, "rain");
      const rioMatches = await paletteCanvas.findAllByText("Rio Rainforest Lab");
      await expect(rioMatches.length).toBeGreaterThan(0);
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(palette).not.toBeInTheDocument());
      await waitFor(() => expect(canvasElement).not.toHaveAttribute("aria-hidden"));
    }

    const settingsTrigger = canvas.queryByRole("button", { name: "Open Settings" });
    const sheetHeading = settingsTrigger ? "Settings" : "Notifications";
    await userEvent.click(settingsTrigger ?? canvas.getByRole("button", { name: "Notifications" }));
    // The right sheet is retired — account/notification content now renders in
    // the AdminDialog inspector, which portals to document.body (role="dialog").
    // Scope by accessible name: the shell can leave other portaled dialogs mounted,
    // so target the inspector whose title matches, not just the first dialog.
    const body = within(document.body);
    const inspector = await body.findByRole("dialog", { name: sheetHeading });
    await expect(within(inspector).getByRole("heading", { name: sheetHeading })).toBeVisible();
    await userEvent.click(within(inspector).getByRole("button", { name: "Close" }));
  },
};

export const DarkRouteToneContract: Story = {
  tags: ["storybook-ci"],
  render: ({ grove }) => <RealCanvasLayoutStory grove={grove} />,
  decorators: [
    withAdminIdentityRole("deployer"),
    withSeededQueryClient(STORYBOOK_ADMIN_DEPLOYER_SEEDS),
    withRouter(["/review"]),
    withCanvasFrame({
      className: "p-0",
      heightClassName: "h-[760px]",
      workspace: "review",
    }),
  ],
  parameters: {
    docs: {
      description: {
        story:
          "Browser-level dark canvas contract for the canonical admin routes. Proves document-level [data-theme='dark'] still reaches the CanvasLayout [data-tone] root and that each workspace resolves a distinct wash color over the constant dark ground.",
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("banner");
    const root = getCanvasLayoutRoot(canvasElement);
    const washes = new Map<AdminWorkspaceTone, string>();

    await withTemporaryDocumentTheme("dark", async () => {
      await waitFor(() => expectDarkCanvasWash(root, "review", washes));
      await waitFor(() => expectAdminShellDarkPalette(canvasElement));

      const routeCases = [
        { label: "Garden", tone: "garden" },
        { label: "Community", tone: "community" },
        { label: "Actions", tone: "actions" },
        { label: "Review", tone: "review" },
      ] as const;

      for (const route of routeCases) {
        await userEvent.click(canvas.getByRole("button", { name: route.label }));
        await waitFor(() => expectDarkCanvasWash(root, route.tone, washes));
        await waitFor(() => expectAdminShellDarkPalette(canvasElement));
      }

      // Four workspaces, four distinct washes — tone identity survives dark.
      // expectDarkCanvasWash already rejects a wash another tone claimed, so
      // this also proves every route was actually recorded.
      expect(new Set(washes.values()).size).toBe(4);
    });
  },
};

export const Populated: Story = {
  tags: ["visual-harness"],
  render: (args) => <CanvasLayoutVisualHarness {...args} />,
  decorators: [
    withCanvasFrame({
      className: "admin-m3 workspace-canvas-grid",
      heightClassName: "h-[680px]",
      workspace: "review",
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("banner")).toHaveAttribute("data-component", "AppBar");
    await userEvent.click(canvas.getByRole("button", { name: /open settings/i }));
    // Settings opens the AdminDialog inspector (right sheet retired) — it portals
    // to document.body with role="dialog".
    const body = within(document.body);
    const inspector = await body.findByRole("dialog");
    await expect(within(inspector).getByRole("heading", { name: "Settings" })).toBeVisible();
    await userEvent.click(within(inspector).getByRole("button", { name: "Close" }));
  },
};

export const Empty: Story = {
  tags: ["visual-harness"],
  render: (args) => <CanvasLayoutVisualHarness {...args} />,
  decorators: [
    withCanvasFrame({
      className: "admin-m3 workspace-canvas-grid",
      heightClassName: "h-[680px]",
      workspace: "review",
    }),
  ],
  args: {
    empty: true,
  },
};

export const Mobile: Story = {
  tags: ["visual-harness"],
  render: (args) => <CanvasLayoutVisualHarness {...args} />,
  decorators: [
    withCanvasFrame({
      className: "admin-m3 workspace-canvas-grid",
      heightClassName: "h-[680px]",
      workspace: "review",
    }),
  ],
  args: {
    activePath: "/garden",
  },
  globals: { viewport: { value: "mobile" } },
};
