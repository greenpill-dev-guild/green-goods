import { usePublicCommitmentImpact } from "@green-goods/shared/hooks/public/usePublicCommitmentImpact";
import { usePublicStats } from "@green-goods/shared/hooks/public/usePublicStats";
import { PublicFeaturedGardens } from "@/components/Public/PublicFeaturedGardens";
import { PublicProofBand } from "@/components/Public/PublicProofBand";

/** The homepage can paint its reading content before the evidence transports load. */
export default function PublicHomeEvidence() {
  const stats = usePublicStats();
  const commitments = usePublicCommitmentImpact();
  return (
    <>
      <PublicFeaturedGardens />
      <PublicProofBand
        gardens={stats.data?.gardenCount ?? null}
        contributors={stats.data?.contributorCount ?? null}
        works={stats.data?.fieldNoteCount ?? null}
        assessments={stats.data?.attestationCount ?? null}
        commitmentsKept={commitments.data?.commitmentsFulfilled ?? null}
        isLoading={stats.isLoading}
        isCommitmentsLoading={commitments.isLoading}
      />
    </>
  );
}
