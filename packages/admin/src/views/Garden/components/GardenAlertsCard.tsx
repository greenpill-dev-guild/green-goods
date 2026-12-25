import { Button } from "@green-goods/shared/components/Button";
import type { TabBadgeSeverity } from "@green-goods/shared/types/garden-detail";
import { useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { AlertRow } from "./GardenDetailHelpers";

export interface GardenAlert {
  key: string;
  severity: Exclude<TabBadgeSeverity, "none">;
  label: string;
  onAction: () => void;
}

export interface GardenAlertsCardProps {
  alerts: GardenAlert[];
  title?: string;
  emptyText?: string;
  maxItems?: number;
}

/**
 * Attention Needed / What Needs You: what the garden needs from its steward next.
 * Bounded preview on the Health tab (Main.dc.html) with "Show All N" when more wait.
 */
export function GardenAlertsCard({ alerts, title, emptyText, maxItems }: GardenAlertsCardProps) {
  const { formatMessage } = useIntl();
  const [expanded, setExpanded] = useState(false);
  const canExpand = maxItems !== undefined && alerts.length > maxItems && !expanded;
  const visibleAlerts = canExpand ? alerts.slice(0, maxItems) : alerts;

  return (
    <AdminCard density="none" data-component="GardenAlertsCard">
      <AdminCardHeader>
        <AdminCardTitle as="h2">
          {title ?? formatMessage({ id: "app.garden.detail.alerts.title" })}
        </AdminCardTitle>
      </AdminCardHeader>
      <AdminCardBody>
        {visibleAlerts.length === 0 ? (
          <p className="type-body text-text-soft">
            {emptyText ?? formatMessage({ id: "app.garden.detail.alerts.none" })}
          </p>
        ) : (
          <div className="space-y-2">
            {visibleAlerts.map((alert) => (
              <AlertRow
                key={alert.key}
                severity={alert.severity}
                label={alert.label}
                actionLabel={formatMessage({ id: "app.actions.view" })}
                onAction={alert.onAction}
              />
            ))}
            {canExpand ? (
              <Button
                type="button"
                emphasis="tertiary"
                size="compact"
                className="self-start"
                onClick={() => setExpanded(true)}
              >
                {formatMessage(
                  { id: "hub.garden.health.alerts.showAll", defaultMessage: "Show All {count}" },
                  { count: alerts.length }
                )}
              </Button>
            ) : null}
          </div>
        )}
      </AdminCardBody>
    </AdminCard>
  );
}
