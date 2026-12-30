import enMessages from "@green-goods/shared/i18n/en";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "react-intl";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import {
  ReviewAssessmentList,
  type ReviewAssessmentListProps,
  ReviewHypercertList,
  type ReviewHypercertListProps,
} from "./ReviewRecordLists";

type SharedListProps = Pick<ReviewAssessmentListProps, "hasDataError" | "onRetry">;

function renderAssessmentList(overrides: Partial<ReviewAssessmentListProps> = {}) {
  return render(
    <IntlProvider locale="en" messages={enMessages}>
      <MemoryRouter>
        <ReviewAssessmentList
          items={[]}
          isLoading={false}
          hasDataError={false}
          searchQuery=""
          selectedAssessmentId={undefined}
          onClearSearch={vi.fn()}
          onOpenAssessment={vi.fn()}
          {...overrides}
        />
      </MemoryRouter>
    </IntlProvider>
  );
}

function renderHypercertList(overrides: Partial<ReviewHypercertListProps> = {}) {
  return render(
    <IntlProvider locale="en" messages={enMessages}>
      <MemoryRouter>
        <ReviewHypercertList
          items={[]}
          isLoading={false}
          hasDataError={false}
          searchQuery=""
          onClearSearch={vi.fn()}
          onOpenHypercert={vi.fn()}
          {...overrides}
        />
      </MemoryRouter>
    </IntlProvider>
  );
}

const RECORD_LISTS: ReadonlyArray<(props: SharedListProps) => ReturnType<typeof render>> = [
  renderAssessmentList,
  renderHypercertList,
];

describe("ReviewRecordLists retry action", () => {
  it("shows a Try Again button on load error when onRetry is provided", () => {
    for (const renderList of RECORD_LISTS) {
      const { unmount } = renderList({ hasDataError: true, onRetry: vi.fn() });

      expect(screen.getByRole("alert")).toHaveTextContent("Review data could not be loaded");
      const button = screen.getByRole("button", { name: "Try Again" });
      expect(button).toBeVisible();
      expect(button).toHaveAttribute("type", "button");
      expect(button).toHaveAttribute("data-emphasis", "secondary");
      expect(button).toHaveAttribute("data-size", "compact");

      unmount();
    }
  });

  it("calls onRetry when the Try Again button is clicked", async () => {
    const user = userEvent.setup();

    for (const renderList of RECORD_LISTS) {
      const onRetry = vi.fn();
      const { unmount } = renderList({ hasDataError: true, onRetry });

      await user.click(screen.getByRole("button", { name: "Try Again" }));

      expect(onRetry).toHaveBeenCalledTimes(1);

      unmount();
    }
  });

  it("omits Try Again on load error when onRetry is not provided", () => {
    for (const renderList of RECORD_LISTS) {
      const { unmount } = renderList({ hasDataError: true });

      expect(screen.getByRole("alert")).toHaveTextContent("Review data could not be loaded");
      expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();

      unmount();
    }
  });

  it("omits Try Again when not in error even if onRetry is provided", () => {
    for (const renderList of RECORD_LISTS) {
      const { unmount } = renderList({ hasDataError: false, onRetry: vi.fn() });

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();

      unmount();
    }
  });
});
