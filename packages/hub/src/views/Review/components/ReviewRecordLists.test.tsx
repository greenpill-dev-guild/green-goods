import enMessages from "@green-goods/shared/i18n/en";
import esMessages from "@green-goods/shared/i18n/es";
import ptMessages from "@green-goods/shared/i18n/pt";
import { fireEvent, render, screen } from "@testing-library/react";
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

interface LocaleCase {
  locale: string;
  messages: Record<string, string>;
  tryAgain: string;
  /** What the Assessments tab says to do once its read has failed for good. */
  loadFailed: string;
}

const LOCALES: readonly LocaleCase[] = [
  {
    locale: "en",
    messages: enMessages,
    tryAgain: "Try Again",
    loadFailed: "Choose Try Again to load this garden's assessments.",
  },
  {
    locale: "es",
    messages: esMessages,
    tryAgain: "Intentar de nuevo",
    loadFailed: "Elige Intentar de nuevo para cargar las evaluaciones de este jardín.",
  },
  {
    locale: "pt",
    messages: ptMessages,
    tryAgain: "Tentar novamente",
    loadFailed: "Escolha Tentar novamente para carregar as avaliações deste jardim.",
  },
];

type SharedListProps = Pick<ReviewAssessmentListProps, "hasDataError" | "onRetry">;

function renderAssessmentList(
  overrides: Partial<ReviewAssessmentListProps> = {},
  { locale, messages }: Pick<LocaleCase, "locale" | "messages"> = LOCALES[0]
) {
  return render(
    <IntlProvider locale={locale} messages={messages}>
      <MemoryRouter>
        <ReviewAssessmentList
          items={[]}
          isLoading={false}
          hasDataError={false}
          searchQuery=""
          selectedAssessmentId={undefined}
          refreshFailed={false}
          isRefreshing={false}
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
          refreshFailed={false}
          isRefreshing={false}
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

describe("ReviewAssessmentList once its read has failed for good", () => {
  it.each(LOCALES)("points at its own Try Again, not a workspace refresh ($locale)", (language) => {
    const onRetry = vi.fn();
    renderAssessmentList({ hasDataError: true, onRetry }, language);

    const error = screen.getByRole("alert");
    expect(error).toHaveTextContent(language.loadFailed);
    expect(error).not.toHaveTextContent(language.messages["hub.review.error.description"]);
    fireEvent.click(screen.getByRole("button", { name: language.tryAgain }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("names no action when it has none to offer", () => {
    renderAssessmentList({ hasDataError: true });

    expect(screen.getByRole("alert")).not.toHaveTextContent(/try again/i);
  });
});

describe("a record list after a failed refresh", () => {
  type RefreshProps = Pick<ReviewAssessmentListProps, "refreshFailed" | "isRefreshing" | "onRetry">;
  const assessment = {
    id: "0xa",
    title: "Ridge baseline",
    description: "",
    domain: 1,
    startDate: null,
    endDate: null,
    createdAt: 1_760_000_000,
  };
  const hypercert = {
    id: "42161-1",
    title: "Ridge planting",
    description: "",
    workScopes: [],
    mintedAt: 1_760_000_000,
    attestationCount: 2,
  };
  const TABS = [
    {
      tab: "Assessments",
      renderHeld: (props: Partial<RefreshProps>) =>
        renderAssessmentList({ items: [assessment], refreshFailed: true, ...props }),
      row: "Ridge baseline",
      notice: "These assessments could not be refreshed",
    },
    {
      tab: "Hypercerts",
      renderHeld: (props: Partial<RefreshProps>) =>
        renderHypercertList({ items: [hypercert], refreshFailed: true, ...props }),
      row: "Ridge planting",
      notice: "These hypercerts could not be refreshed",
    },
  ];

  it.each(TABS)("keeps the last read listed under a notice, and retries from it ($tab)", ({
    renderHeld,
    row,
    notice,
  }) => {
    const onRetry = vi.fn();
    renderHeld({ onRetry });

    expect(screen.getByText(row)).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(notice);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(LOCALES[0].loadFailed)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it.each(
    TABS
  )("keeps both while the retry runs, and a second press does not start it over ($tab)", ({
    renderHeld,
    row,
  }) => {
    const onRetry = vi.fn();
    renderHeld({ isRefreshing: true, onRetry });

    expect(screen.getByText(row)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(onRetry).not.toHaveBeenCalled();
  });
});
