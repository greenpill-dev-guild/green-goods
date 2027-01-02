/** @vitest-environment happy-dom */

// TEST-QUALITY: allow-small-test-file - ReviewConfirm.test.tsx mocks the queue controller whose visit state this switch exercises.
import {
  commitmentFixture,
  toConfirmFixture,
} from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import type { CommitmentsToConfirm } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentsToConfirm";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { act, render, screen, within } from "../test-utils";
import ReviewView from "@/views/Review";
import { ReviewStageContent } from "@/views/Review/components/ReviewStageContent";

const reads = vi.hoisted(() => ({
  header: null as { id: string; name: string } | null,
  everyGarden: null as CommitmentsToConfirm | null,
}));

vi.mock("wagmi", () => ({
  useConfig: () => ({}),
  useWriteContract: () => ({}),
  useAccount: () => ({}),
}));
vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({ useUser: () => ({}) }));
// The reads at the edge of the Review view: the garden in the header, its records, and the one
// queue the indexer answers for every garden the reader stewards.
vi.mock("@green-goods/shared/hooks/garden/useAdminGardenWorkspaceSelection", () => ({
  useAdminGardenWorkspaceSelection: () => ({
    selectedGarden: reads.header,
    gardenOptions: [],
    handleSelectGarden: vi.fn(),
  }),
}));
vi.mock("@green-goods/shared/hooks/garden/useGardenDetailData", () => {
  const pages = { hasOlder: false, loadOlder: vi.fn(), reread: vi.fn(), readAt: 1 };
  return {
    useGardenDetailData: () => ({
      canManage: true,
      canReview: true,
      works: [],
      worksComplete: true,
      workPages: pages,
      assessments: [],
      hypercerts: [],
      hypercertPages: pages,
      allocations: [],
      gardenVaults: [],
      roleMembers: {
        owner: [],
        steward: [],
        evaluator: [],
        gardener: [],
        funder: [],
        community: [],
      },
    }),
  };
});
vi.mock("@green-goods/shared/hooks/work/useGardenWorkRange", () => ({
  useGardenWorkRange: () => ({ works: [], complete: true, hasRead: false, isLoading: false }),
}));
vi.mock("@green-goods/shared/hooks/work/useReviewBatch", () => ({ useReviewBatch: () => ({}) }));
vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useActions: () => ({ data: [] }),
  useGardens: () => ({ data: [] }),
}));
vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentsToConfirm", () => ({
  useCommitmentsToConfirm: () => reads.everyGarden,
}));

it("starts a fresh Confirm visit when the selected garden changes", async () => {
  const first = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const second = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  function stage(garden: typeof first | typeof second, id?: bigint) {
    const disputed = id
      ? [
          {
            garden,
            gardenName: "Garden",
            commitment: commitmentFixture({
              id: String(id),
              metadataCID: null,
              commitmentId: id,
              onchainState: "DISPUTED",
            }),
          },
        ]
      : [];
    const props = {
      selectedGardenId: garden,
      toConfirm: toConfirmFixture({ groups: [], fallback: [], disputed, count: disputed.length }),
    };
    return (
      <ReviewStageContent
        {...props}
        stage="confirm"
        chainId={42161}
        works={[]}
        workScope="pending"
        assessments={[]}
        hypercerts={[]}
        actionsMap={new Map()}
        worksLoading={false}
        fetchingAssessments={false}
        assessmentsRefreshFailed={false}
        assessmentsFetching={false}
        hypercertsLoading={false}
        hasDataError={false}
        normalizedSearch=""
        debouncedSearch=""
        selectedWorkId={undefined}
        selectedCertificationId={undefined}
        selectedCommitmentId={undefined}
        onOpenCommitment={vi.fn()}
        onCloseCommitment={vi.fn()}
        onOpenWorkDetail={vi.fn()}
        onClearSearch={vi.fn()}
        onOpenCertification={vi.fn()}
        onOpenHypercert={vi.fn()}
      />
    );
  }
  const { rerender } = render(stage(first, 9n));
  expect(screen.getByTestId("review-confirm-9")).toBeInTheDocument();
  await act(async () => rerender(stage(second)));
  expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  await act(async () => rerender(stage(second, 10n)));
  expect(screen.getAllByRole("listitem")).toEqual([screen.getByTestId("review-confirm-10")]);
});

// The local half of ADM-144, on fixture gardens. It is not that case's verdict: a live steward
// of two gardens still has to see the same.
it("counts and lists only the header garden's confirmations, and nothing for a garden only the Green Goods team confirms for", async () => {
  const busy = { id: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "Rocinha" } as const;
  const quiet = { id: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", name: "Aiyeloja" } as const;
  const ready = (commitmentId: bigint) =>
    commitmentFixture({
      id: String(commitmentId),
      commitmentId,
      metadataCID: null,
      onchainState: "READY_FOR_CONFIRMATION",
    });
  reads.everyGarden = toConfirmFixture({
    groups: [
      {
        garden: busy.id,
        gardenName: busy.name,
        rows: [{ commitment: ready(1n), seat: "confirmer", needsYou: true, poolGarden: busy.id }],
      },
    ],
    own: [{ commitment: ready(2n), garden: busy.id, gardenName: busy.name }],
    // The quiet garden acts for the protocol here, yet its row belongs to Coordination.
    fallback: [
      {
        commitment: ready(3n),
        path: "PROTOCOL_FALLBACK",
        garden: quiet.id,
        gardenName: quiet.name,
        activeContributors: [],
      },
    ],
    disputed: [],
    count: 3,
  });
  reads.header = busy;
  const view = () => (
    <MemoryRouter initialEntries={["/review/confirm"]}>
      <Routes>
        <Route path="/review/:stage" element={<ReviewView />} />
      </Routes>
    </MemoryRouter>
  );
  const { rerender } = render(view());
  const tab = () => screen.getByRole("tab", { name: /confirm/i });
  const queue = () => within(screen.getByRole("tabpanel"));

  expect(tab()).toHaveTextContent("2 waiting");
  expect(queue().getByTestId("review-confirm-1")).toBeInTheDocument();
  expect(queue().getByTestId("review-confirm-2")).toBeInTheDocument();
  expect(queue().queryByTestId("review-confirm-3")).not.toBeInTheDocument();

  reads.header = quiet;
  await act(async () => rerender(view()));
  // A count of zero shows as no number on the tab.
  expect(tab()).toHaveTextContent(/^Confirm$/);
  expect(queue().getByText(/nothing to confirm/i)).toBeInTheDocument();
  expect(queue().queryByText("Needs the Green Goods team")).not.toBeInTheDocument();
  expect(queue().queryAllByTestId(/^review-confirm-/)).toHaveLength(0);
});
