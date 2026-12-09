import type { CommunityWorkspace } from "@green-goods/shared/hooks/admin-ui/community/useCommunityWorkspaceController";
import { useIntl } from "react-intl";
import { AdminCard } from "@/components/AdminCard";
import {
  AdminCardSkeleton,
  AdminSkeletonItemRow,
  AdminSkeletonLine,
} from "@/components/AdminCardSkeleton";

export type CommunityTabSkeletonProps = Pick<CommunityWorkspace, "mode">;

function SkeletonFactRows({ count }: { count: number }) {
  return (
    <div className="flex flex-col divide-y divide-stroke-soft">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center justify-between gap-4 py-2.5">
          <AdminSkeletonLine size="12/16" className="w-28" />
          <AdminSkeletonLine size="14/20" className="w-16" />
        </div>
      ))}
    </div>
  );
}

function SkeletonRequestBlocks({ count }: { count: number }) {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: count }, (_, index) => (
        <AdminCard
          key={index}
          variant="filled"
          density="compact"
          aria-hidden="true"
          className="flex flex-col gap-3"
        >
          <div className="flex items-center gap-3">
            <span className="admin-skeleton-bar block h-10 w-10 shrink-0 rounded-full" />
            <div className="flex flex-1 flex-col gap-1">
              <AdminSkeletonLine size="14/20" barClassName="w-3/5" />
              <AdminSkeletonLine size="12/16" barClassName="w-2/5" />
            </div>
          </div>
          <div className="flex gap-2">
            <span className="admin-skeleton-bar block h-8 flex-1 rounded-full" />
            <span className="admin-skeleton-bar block h-8 flex-1 rounded-full" />
          </div>
        </AdminCard>
      ))}
    </div>
  );
}

export function CommunityTabSkeleton({ mode }: CommunityTabSkeletonProps) {
  const { formatMessage } = useIntl();

  const mainSkeleton =
    mode === "members" ? (
      <AdminCardSkeleton className="@container flex-1" showHeaderAction>
        <div aria-hidden="true" className="flex flex-wrap items-center gap-2">
          <span className="admin-skeleton-bar block h-8 w-16 rounded-full" />
          <span className="admin-skeleton-bar block h-8 w-24 rounded-full" />
          <span className="admin-skeleton-bar block h-8 w-20 rounded-full" />
          <span className="admin-skeleton-bar ml-auto block h-10 w-56 rounded-lg" />
        </div>
        <div className="grid grid-cols-1 gap-(--gg-list-gap) @[600px]:grid-cols-2">
          {Array.from({ length: 10 }, (_, index) => (
            <AdminSkeletonItemRow key={index} lead="avatar" />
          ))}
        </div>
      </AdminCardSkeleton>
    ) : mode === "endowment" ? (
      <>
        <AdminCardSkeleton rows={2} rowLead="icon" rowAmount />
        <AdminCardSkeleton className="flex-1">
          <div aria-hidden="true" className="flex flex-wrap gap-2">
            <span className="admin-skeleton-bar block h-8 w-14 rounded-full" />
            <span className="admin-skeleton-bar block h-8 w-20 rounded-full" />
            <span className="admin-skeleton-bar block h-8 w-24 rounded-full" />
            <span className="admin-skeleton-bar block h-8 w-20 rounded-full" />
          </div>
          <SkeletonFactRows count={6} />
        </AdminCardSkeleton>
      </>
    ) : mode === "coordination" ? (
      <>
        <AdminCardSkeleton rows={3} rowLead="icon" />
        <AdminCardSkeleton rows={2} rowLead="avatar" />
      </>
    ) : (
      <AdminCardSkeleton rows={4} rowLead="icon" rowAmount />
    );

  const railSkeleton =
    mode === "members" ? (
      <>
        <AdminCardSkeleton>
          <SkeletonRequestBlocks count={3} />
        </AdminCardSkeleton>
        <AdminCardSkeleton>
          <SkeletonFactRows count={4} />
        </AdminCardSkeleton>
      </>
    ) : mode === "endowment" ? (
      <>
        <AdminCardSkeleton>
          <SkeletonFactRows count={3} />
        </AdminCardSkeleton>
        <AdminCardSkeleton rows={4} rowLead="avatar" />
      </>
    ) : (
      <>
        <AdminCardSkeleton>
          <SkeletonFactRows count={3} />
        </AdminCardSkeleton>
        <AdminCardSkeleton>
          <SkeletonFactRows count={2} />
        </AdminCardSkeleton>
      </>
    );

  return (
    <div className="garden-tab-shell" aria-busy="true">
      <span className="sr-only" role="status">
        {formatMessage({ id: "app.garden.detail.community.loading" })}
      </span>
      {mode === "endowment" ? (
        <AdminCard variant="elevated" density="none" aria-hidden="true">
          <div className="grid grid-cols-1 divide-y divide-stroke-soft sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {[0, 1, 2].map((index) => (
              <div key={index} className="flex flex-col gap-1 p-4 sm:px-6 sm:py-5">
                <AdminSkeletonLine size="12/16" barClassName="w-20" />
                <AdminSkeletonLine size="22/28" barClassName="w-24" />
                <AdminSkeletonLine size="12/16" barClassName="w-28" />
              </div>
            ))}
          </div>
        </AdminCard>
      ) : null}
      <div className="garden-tab-layout">
        <div className="garden-tab-main @container">{mainSkeleton}</div>
        <aside className="garden-tab-rail">
          <div className="garden-tab-rail-sticky">{railSkeleton}</div>
        </aside>
      </div>
    </div>
  );
}
