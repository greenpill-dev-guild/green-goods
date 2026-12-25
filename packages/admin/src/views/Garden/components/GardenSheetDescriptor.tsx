import { useCurrentChain } from "@green-goods/shared/hooks/blockchain/useChainConfig";
import type { Address } from "@green-goods/shared/types/domain";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { useMemo } from "react";
import { useIntl } from "react-intl";
import { useNavigate, useSearchParams } from "react-router-dom";
import { type LeftSheetConfig, useLeftSheetConfig } from "@/components/Layout";
import HypercertDetail from "@/views/Garden/HypercertDetail";
import { CommitmentDialogPanel } from "@/views/Garden/Pool/CommitmentDialog";
import { parseCommitmentRouteId } from "@/views/Garden/Pool/CommitmentDialog/commitmentDialogPresentation";
import { SeedCommitmentDialog } from "@/views/Garden/Pool/Seed";

interface GardenSheetDescriptorProps {
  hypercertId: string | undefined;
  closeTo: string;
  /** `/garden/pool/seed`: the seeding console, a flow dialog over the Promises tab. */
  poolSeedOpen?: boolean;
  /** `/garden/pool/:commitmentId`: one commitment in the left inspector. */
  poolCommitmentId?: string;
  poolCloseTo?: string;
  gardenAddress?: Address | string;
}

/**
 * Declares the Garden workspace's left sheet: hypercert detail or a pool
 * commitment, both route-backed (deep-linkable) — close navigates to the
 * owning tab. The seeding console is a flow dialog rendered beside it.
 * Membership flows no longer live here; Manage Members / Add Members are
 * community-owned dialogs at /community/members.
 */
export function GardenSheetDescriptor({
  hypercertId,
  closeTo,
  poolSeedOpen = false,
  poolCommitmentId,
  poolCloseTo,
  gardenAddress,
}: GardenSheetDescriptorProps) {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const chainId = useCurrentChain();
  // `/garden/pool/seed?from=<id>`: seed another like that commitment.
  const seedFrom = parseCommitmentRouteId(searchParams.get("from") ?? "");
  // `/garden/pool/<id>?focus=waiting`: open the commitment at its waiting list.
  const poolFocus = searchParams.get("focus") === "waiting" ? "waiting" : undefined;
  // `/garden/pool/<id>?group=<key>`: opened from a promise group dialog; Back reopens that list.
  const poolGroup = searchParams.get("group") ?? undefined;

  const config = useMemo<LeftSheetConfig | null>(() => {
    if (hypercertId) {
      return {
        title: formatMessage({ id: "app.hypercerts.detail.title", defaultMessage: "Hypercert" }),
        content: <HypercertDetail layout="sheet" hypercertId={hypercertId} />,
        onClose: () => navigate(closeTo),
        size: "medium",
        tone: "garden",
      };
    }

    if (poolCommitmentId && gardenAddress && poolCloseTo) {
      return {
        title: formatMessage({
          id: "hub.garden.pool.commitment.title",
          defaultMessage: "Promise",
        }),
        content: (
          <CommitmentDialogPanel
            chainId={chainId}
            garden={gardenAddress as Address}
            commitmentId={poolCommitmentId}
            focus={poolFocus}
            tone="garden"
            onBackToList={
              poolGroup
                ? () =>
                    navigate(
                      adminRoutes.gardenPool({ gardenId: gardenAddress }, { group: poolGroup })
                    )
                : undefined
            }
            onSeedAnother={(from) =>
              navigate(adminRoutes.gardenPoolSeed({ gardenId: gardenAddress }, { from }))
            }
          />
        ),
        onClose: () => navigate(poolCloseTo),
        size: "medium",
        tone: "garden",
      };
    }

    return null;
  }, [
    chainId,
    closeTo,
    formatMessage,
    gardenAddress,
    hypercertId,
    navigate,
    poolCloseTo,
    poolCommitmentId,
    poolFocus,
    poolGroup,
  ]);

  useLeftSheetConfig(config);

  if (poolSeedOpen && gardenAddress && poolCloseTo) {
    return (
      <SeedCommitmentDialog
        open
        chainId={chainId}
        garden={gardenAddress as Address}
        onClose={() => navigate(poolCloseTo)}
        fromCommitmentId={seedFrom}
      />
    );
  }

  return null;
}
