/** @vitest-environment happy-dom */

// TEST-QUALITY: allow-small-test-file - ReviewConfirm.test.tsx mocks the queue controller whose visit state this switch exercises.
import {
  commitmentFixture,
  toConfirmFixture,
} from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { expect, it, vi } from "vitest";
import { act, render, screen } from "../test-utils";
import { ReviewStageContent } from "@/views/Review/components/ReviewStageContent";

vi.mock("wagmi", () => ({
  useConfig: () => ({}),
  useWriteContract: () => ({}),
  useAccount: () => ({}),
}));
vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({ useUser: () => ({}) }));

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
        hypercertsRefreshFailed={false}
        hypercertsFetching={false}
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
