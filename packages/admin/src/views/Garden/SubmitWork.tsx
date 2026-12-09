import type { SubmitWorkAuthSnapshot } from "@green-goods/shared/hooks/admin-ui/garden/useSubmitWorkController";
import { useDirtyClose } from "@green-goods/shared/hooks/admin-ui/useDirtyClose";
import { useUser } from "@green-goods/shared/hooks/auth/useUser";
import { useRouteItemClose } from "@green-goods/shared/hooks/navigation/useCanvasSearchParams";
import { useAuthState } from "@green-goods/shared/providers/Auth";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { useCallback, useState } from "react";
import { useIntl } from "react-intl";
import { useLocation, useNavigate } from "react-router-dom";
import { AdminDialog, ADMIN_FLOW_DIALOG_CLASS } from "@/components/AdminDialog";
import { DiscardChangesDialog } from "@/components/DiscardChangesDialog";
import { SubmitWorkFlow, type SubmitWorkLayout } from "./components/SubmitWorkFlow";

function parseReviewContext(search: string) {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const sort = params.get("sort");
  return {
    gardenId: params.get("gardenId") ?? params.get("gardenAddress") ?? undefined,
    view: view === "work" || view === "assess" || view === "certify" ? view : undefined,
    sort: sort === "newest" || sort === "oldest" ? sort : undefined,
  } as const;
}

export interface SubmitWorkPanelProps {
  layout?: SubmitWorkLayout;
  /** The steward leaves the done state the flow ends on. */
  onDone?: () => void;
  onCancel?: () => void;
  auth?: SubmitWorkAuthSnapshot;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}

export function SubmitWorkPanel({ auth, ...props }: SubmitWorkPanelProps) {
  if (auth) return <SubmitWorkFlow {...props} auth={auth} />;
  return <SubmitWorkPanelWithAuth {...props} />;
}

function SubmitWorkPanelWithAuth(props: Omit<SubmitWorkPanelProps, "auth">) {
  const { isAuthenticated, authMode } = useAuthState();
  const { primaryAddress } = useUser();
  return <SubmitWorkFlow {...props} auth={{ authMode, isAuthenticated, primaryAddress }} />;
}

export default function SubmitWork() {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const location = useLocation();
  // Mounted only while its route item is in the URL. Closing returns to the stage
  // the flow opened over (DL-140).
  const close = useRouteItemClose(true);
  // A finished send lands on Work, which lists it, and replaces the flow's entry
  // so Back cannot reopen it.
  const finish = useCallback(
    () => navigate(adminRoutes.review(parseReviewContext(location.search)), { replace: true }),
    [navigate, location.search]
  );
  const [panelDirty, setPanelDirty] = useState(false);
  const [panelBusy, setPanelBusy] = useState(false);
  const dirtyClose = useDirtyClose({
    isDirty: panelDirty,
    onClose: close,
    blockRouteChange: true,
    preventRouteChange: panelBusy,
  });

  return (
    <>
      <AdminDialog
        open
        size="flow"
        variant="flow"
        tone="garden"
        className={ADMIN_FLOW_DIALOG_CLASS}
        onOpenChange={dirtyClose.onOpenChange}
        preventClose={panelBusy}
        title={formatMessage({ id: "app.admin.work.submit.title" })}
        description={formatMessage({ id: "app.admin.work.submit.description" })}
        bodyClassName="flex min-h-0 flex-col !overflow-hidden"
      >
        <SubmitWorkPanel
          layout="dialog"
          onDone={finish}
          onCancel={close}
          onDirtyChange={setPanelDirty}
          onBusyChange={setPanelBusy}
        />
      </AdminDialog>
      <DiscardChangesDialog
        open={dirtyClose.confirmOpen}
        onKeepEditing={dirtyClose.cancelClose}
        onDiscard={dirtyClose.confirmClose}
        tone="garden"
      />
    </>
  );
}
