/**
 * PublicGetInTouch Component Tests
 *
 * Covers the public-browser contact section contract:
 * - Email signup remains the primary action.
 * - Consent is communicated as microcopy, not a checkbox.
 * - The public subscribe API still receives consent=true.
 * - Schedule-a-call uses the configured appointment URL without card chrome.
 *
 * @vitest-environment happy-dom
 */

import messages from "@green-goods/shared/i18n/en";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { IntlProvider } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockToastSuccess, mockLoggerWarn } = vi.hoisted(() => ({
  mockToastSuccess: vi.fn(),
  mockLoggerWarn: vi.fn(),
}));

vi.mock("@green-goods/shared/modules/app/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@green-goods/shared/modules/app/logger")>();
  return { ...actual, logger: { ...actual.logger, warn: mockLoggerWarn } };
});

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: { success: mockToastSuccess },
}));

vi.mock("@green-goods/shared/hooks/ui/useInViewReveal", () => ({
  useInViewReveal: () => ({ ref: () => undefined, revealed: true }),
}));

vi.mock("@/content/publicCuration", () => ({
  publicCuration: {
    featuredGardens: [],
    heroImagePath: "/images/hero.webp",
    fallbackImagePaths: ["/images/no-image-placeholder.png"],
    subscribeRoute: "/public/subscribe",
    appointmentUrl: "https://calendar.example/schedule",
  },
}));

import { PublicGetInTouch } from "../../components/Public/PublicGetInTouch";

let fetchMock: ReturnType<typeof vi.fn>;

function renderGetInTouch() {
  return render(
    createElement(IntlProvider, { locale: "en", messages }, createElement(PublicGetInTouch))
  );
}

describe("PublicGetInTouch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, status: "subscribed" }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders consent as microcopy rather than a checkbox", () => {
    renderGetInTouch();

    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(
      screen.getByText(
        "By subscribing, you agree to receive seasonal Green Goods updates. Unsubscribe any time."
      )
    ).toBeInTheDocument();
  });

  it("submits consent=true to the public subscription route", async () => {
    renderGetInTouch();

    fireEvent.change(screen.getByLabelText("Your email"), {
      target: { value: "person@example.org" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/public/subscribe",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "person@example.org",
          consent: true,
          source: "homepage_get_in_touch",
        }),
      })
    );
  });

  it("links schedule-a-call to the configured appointment URL", () => {
    renderGetInTouch();

    const scheduleLink = screen.getByRole("link", { name: /schedule a call/i });
    expect(scheduleLink).toHaveAttribute("href", "https://calendar.example/schedule");
    // The shared Button keeps the label on one line; the link must not shrink.
    expect(scheduleLink).toHaveClass("gg-button", "shrink-0");
  });

  it("does not render schedule-a-call as a separate card", () => {
    renderGetInTouch();

    expect(screen.queryByText("Prefer a conversation?")).toBeNull();
    const scheduleLink = screen.getByRole("link", { name: /schedule a call/i });
    expect(scheduleLink.closest(".rounded-3xl")).toBeNull();
  });

  it("PUB-042 validates the email and keeps a failed retry distinct from the earlier signup", async () => {
    renderGetInTouch();
    const email = screen.getByLabelText("Your email");
    const submit = screen.getByRole("button", { name: "Subscribe" });
    fireEvent.change(email, { target: { value: "missing-at-sign" } });
    fireEvent.click(submit);
    expect(email).toBeInvalid();
    expect(fetchMock).not.toHaveBeenCalled();

    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementationOnce(async () => {
      await pending;
      return Response.json({ ok: true, status: "subscribed" });
    });
    const address = "seasonal-qa@example.invalid";
    fireEvent.change(email, { target: { value: address } });
    fireEvent.click(submit);
    try {
      expect(submit).toHaveAttribute("aria-busy", "true");
      expect(submit).toHaveTextContent("Subscribing");
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      release();
    }
    expect(await screen.findByRole("status")).toHaveTextContent("Thanks. You're on the list.");
    expect(email).toHaveValue("");

    fetchMock.mockRejectedValueOnce(new TypeError("connection lost"));
    fireEvent.change(email, { target: { value: address } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't reach the server. Please try again."
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("link", { name: /schedule a call/i })).toHaveAttribute(
      "href",
      "https://calendar.example/schedule"
    );
    expect(email).toHaveValue(address);
    expect(submit).toBeEnabled();
    expect(mockToastSuccess).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("clears the email field after a successful subscribe", async () => {
    renderGetInTouch();

    const email = screen.getByLabelText("Your email") as HTMLInputElement;
    fireEvent.change(email, { target: { value: "person@example.org" } });
    expect(email.value).toBe("person@example.org");

    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());

    expect(email.value).toBe("");
  });

  it("stacks the email input above the submit button on mobile", () => {
    renderGetInTouch();

    const email = screen.getByLabelText("Your email");
    const wrapper = email.parentElement as HTMLElement;

    // Mobile baseline is `flex-col`; the row layout only kicks in at `sm:`.
    expect(wrapper.className).toMatch(/\bflex-col\b/);
    expect(wrapper.className).toMatch(/\bsm:flex-row\b/);

    const submitButton = screen.getByRole("button", { name: "Subscribe" });
    // Submit button must span the full width on mobile to avoid the
    // 375px placeholder-truncation regression called out in the plan.
    expect(submitButton.className).toMatch(/\bw-full\b/);
    expect(submitButton.className).toMatch(/\bsm:w-auto\b/);
  });
});
