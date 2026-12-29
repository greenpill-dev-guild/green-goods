import { MetaStrip } from "@green-goods/shared/components/Canvas/MetaStrip";
import { buildGardenHeaderStats } from "@green-goods/shared/hooks/admin-ui/garden/garden.utils";
import { useGardenWorkspaceController } from "@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import { useMemo } from "react";
import { AdminSkeletonLine } from "@/components/AdminCardSkeleton";
import { AdminTabRail } from "@/components/AdminTabRail";
import { AdminViewActions } from "@/components/AdminViewActions";
import { CanvasRouteFrame, CanvasRouteHeader } from "@/components/Layout/CanvasRouteFrame";
import { GardenSheetDescriptor } from "./components/GardenSheetDescriptor";
import { GardenWorkspaceContent } from "./components/GardenWorkspaceContent";
import { useIntl } from "react-intl";

// Paradigm: Data Landscape — health, impact, and activity readouts. Settings opens as a dialog.

export default function GardenView() {
  const { formatMessage } = useIntl();
  const garden = useGardenWorkspaceController();
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  const headerStats = useMemo(
    () =>
      buildGardenHeaderStats({
        hasSelectedGarden: Boolean(garden.selectedGarden),
        gardenerCount: garden.garden?.gardeners.length ?? 0,
        // The garden's own certified output (hypercerts). Pending work is
        // Review's domain, so the header speaks to legacy, not the review queue.
        impactCount: garden.hypercertsLoading ? null : garden.hypercerts.length,
        formatMessage,
      }),
    [
      garden.selectedGarden,
      garden.garden?.gardeners.length,
      garden.hypercertsLoading,
      garden.hypercerts.length,
      formatMessage,
    ]
  );

  return (
    <CanvasRouteFrame
      ref={garden.containerRef}
      data-component="GardenWorkspace"
      data-region="workspace-garden"
    >
      <GardenSheetDescriptor
        hypercertId={garden.hypercertId}
        closeTo={garden.hypercertSheetCloseTo}
        poolSeedOpen={garden.poolSeedOpen}
        poolCommitmentId={garden.poolCommitmentId}
        poolCloseTo={garden.poolSheetCloseTo}
        gardenAddress={garden.selectedGarden?.id}
      />

      <CanvasRouteHeader
        title={formatMessage({ id: "hub.garden.title", defaultMessage: "Garden" })}
        metadata={
          garden.selectedGarden && garden.fetching ? (
            <AdminSkeletonLine size="12/16" className="w-48" />
          ) : headerStats.length > 0 ? (
            <MetaStrip items={headerStats} density="inline" />
          ) : undefined
        }
        actions={
          isDesktop ? (
            garden.selectedGarden && garden.fetching ? (
              <div aria-hidden="true" className="flex items-center gap-2">
                <span className="admin-skeleton-bar block h-8 w-28 rounded-full" />
                <span className="admin-skeleton-bar block h-8 w-28 rounded-full" />
              </div>
            ) : garden.desktopActions.length > 0 ? (
              <AdminViewActions items={garden.desktopActions} />
            ) : undefined
          ) : undefined
        }
        variant="canvas"
        sticky
      >
        <AdminTabRail
          ariaLabel={formatMessage({
            id: "hub.garden.viewSwitcher",
            defaultMessage: "Garden views",
          })}
          activeId={garden.view}
          onChange={garden.handleTabChange}
          tabs={[
            {
              id: "health",
              label: formatMessage({
                id: "hub.garden.health",
                defaultMessage: "Health",
              }),
              count: garden.derived.overviewAlerts.length || undefined,
            },
            // The pool console is the steward's surface (uiux-spec §6.2): a
            // gardener reads the pool in the client, never here.
            ...(garden.canManage
              ? [
                  {
                    id: "pool",
                    label: formatMessage({
                      id: "hub.garden.pool.tab",
                      defaultMessage: "Promises",
                    }),
                  },
                ]
              : []),
            {
              id: "activity",
              label: formatMessage({
                id: "hub.garden.activity",
                defaultMessage: "Activity",
              }),
            },
            {
              id: "impact",
              label: formatMessage({
                id: "hub.garden.impact",
                defaultMessage: "Impact",
              }),
            },
          ]}
        />
      </CanvasRouteHeader>

      <GardenWorkspaceContent workspace={garden} />
    </CanvasRouteFrame>
  );
}
