import type { TabBadgeSeverity } from "@green-goods/shared/types/garden-detail";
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
 * Bounded preview on the Health tab (Main.dc.html).
 */
export function GardenAlertsCard({ alerts, title, emptyText, maxItems }: GardenAlertsCardProps) {
  const { formatMessage } = useIntl();
  const visibleAlerts = maxItems !== undefined ? alerts.slice(0, maxItems) : alerts;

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
          </div>
        )}
      </AdminCardBody>
    </AdminCard>
  );
}
