import type { ActionsRouteState } from "@green-goods/shared/hooks/admin-ui/actions/actions.workspaceModel";
import type { Action } from "@green-goods/shared/types/domain";
import { localizeAction } from "@green-goods/shared/utils/action/translations";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { useMemo } from "react";
import { useIntl } from "react-intl";
import { useNavigate } from "react-router-dom";
import { useRouteBackedLeftSheetConfig } from "@/components/Layout";
import { ActionDetailPanel } from "./ActionDetailPanel";
import CreateAction from "./CreateAction";
import EditAction from "./EditAction";

interface ActionsSheetDescriptorProps {
  routeState: ActionsRouteState;
  actions: Action[];
  isLoading: boolean;
  canManageActions: boolean;
}

export function ActionsSheetDescriptor({
  routeState,
  actions,
  isLoading,
  canManageActions,
}: ActionsSheetDescriptorProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const navigate = useNavigate();

  const sheetDescriptor = useMemo(() => {
    // Create is a full-surface stepped wizard — it self-hosts its own
    // `AdminDialog variant="flow"` (returned below), so it does not flow through
    // the shared route-backed dialog channel like detail/edit do.
    if (routeState.kind === "detail") {
      const action = actions.find((record) => record.id === routeState.actionId);
      const displayAction = action ? localizeAction(action, intl.locale) : null;
      return {
        title:
          displayAction?.title ??
          formatMessage({
            id: "app.admin.nav.actions",
            defaultMessage: "Actions",
          }),
        content: (
          <ActionDetailPanel
            actionId={routeState.actionId}
            actions={actions}
            isLoading={isLoading}
            canManageActions={canManageActions}
            onClose={() => navigate(routeState.closeTo)}
            onEdit={() =>
              navigate(adminRoutes.actionEdit(routeState.actionId, routeState.listSearch))
            }
          />
        ),
      };
    }

    if (routeState.kind === "edit") {
      const action = actions.find((record) => record.id === routeState.actionId);
      return {
        title: action
          ? formatMessage({ id: "app.actions.edit.title" }, { name: action.title })
          : formatMessage({
              id: "app.actions.edit",
              defaultMessage: "Edit",
            }),
        content: action ? (
          <EditAction layout="sheet" />
        ) : (
          <ActionDetailPanel
            actionId={routeState.actionId}
            actions={actions}
            isLoading={isLoading}
            canManageActions={canManageActions}
            onClose={() => navigate(routeState.closeTo)}
            onEdit={() => undefined}
          />
        ),
      };
    }

    return null;
  }, [actions, canManageActions, formatMessage, intl.locale, isLoading, navigate, routeState]);

  const routeBackedSheetConfig = useMemo(
    () =>
      sheetDescriptor && routeState.contentId
        ? {
            title: sheetDescriptor.title,
            content: sheetDescriptor.content,
            closeTo: routeState.closeTo,
            // Action create/detail/edit inspectors carry forms — render at the
            // richer `lg` dialog tier with the Actions workspace tone.
            size: "medium" as const,
            tone: "actions" as const,
          }
        : null,
    [routeState.closeTo, routeState.contentId, sheetDescriptor]
  );

  useRouteBackedLeftSheetConfig(routeBackedSheetConfig);

  // Create renders as its own centered flow dialog over the still-mounted list.
  if (routeState.kind === "create") {
    return <CreateAction />;
  }

  return null;
}
