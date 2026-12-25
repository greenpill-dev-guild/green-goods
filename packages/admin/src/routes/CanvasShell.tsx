import { useAdminAccessState } from "@green-goods/shared/hooks/admin-ui/useAdminAccessState";
import { ensureBaseLists } from "@green-goods/shared/hooks/blockchain/prefetch";
import { useStewardReadGrant } from "@green-goods/shared/hooks/garden/useGardenJoinRequests";
import { useRole } from "@green-goods/shared/hooks/gardener/useRole";
import { useCommitmentCompletionRefresh } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentCompletionRefresh";
import { useEffect } from "react";
import { ScrollRestoration } from "react-router-dom";
import { AdminAccessStateRenderer } from "@/components/Layout/AdminAccessStateRenderer";
import { CanvasLayout } from "@/components/Layout/CanvasLayout";

export default function CanvasShell() {
  const accessState = useAdminAccessState();

  useEffect(() => {
    ensureBaseLists();
  }, []);

  // The admin mounts no queue provider, so the shell carries the refresh that
  // follows a sent commitment act: it outlives the dialog the act was sent from.
  useCommitmentCompletionRefresh();

  // A steward signs once as the Hub opens, so join requests show without a signature of their
  // own (PRD-1694). Gardeners are never asked; the service checks the role in each garden on
  // every read.
  // `isSteward` rather than the primary role: a deployer who also stewards a garden is asked too.
  const { isSteward, isProtocolTeam, isProductLead, loading } = useRole();
  const canSteward = isSteward === true || isProtocolTeam === true || isProductLead === true;
  useStewardReadGrant({ requestOnSignIn: !loading && canSteward });

  return (
    <AdminAccessStateRenderer
      state={accessState}
      ready={
        <>
          <CanvasLayout />
          <ScrollRestoration />
        </>
      }
    />
  );
}
