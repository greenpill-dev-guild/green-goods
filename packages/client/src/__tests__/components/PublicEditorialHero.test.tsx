import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

// The hero only needs `cn` from the shared barrel; mocking the barrel keeps
// this suite off the wallet dependency graph (same pattern as fund.test.tsx).
vi.mock("@green-goods/shared/utils/styles/cn", () => ({
  cn: (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(" "),
}));

import { PublicEditorialHero } from "../../components/Public/PublicEditorialHero";

/**
 * The editorial hero plays its cinematic entrance on the arrival history
 * entry only. Replaying it on every in-app navigation made the hero card
 * blink during the `vt-header` shared-element morph: the incoming card sits
 * at opacity 0 through its animation delay while the browser cross-fades the
 * old hero into it. These tests pin the arrival-only latch.
 */

function HeroStage() {
  return (
    <>
      <Link to="/impact">Go to impact</Link>
      <Routes>
        <Route
          path="/gardens"
          element={
            <PublicEditorialHero
              variant="banner"
              imageSrc="/images/hero-garden.webp"
              titleId="gardens-hero-title"
              title="Gardens hero"
            />
          }
        />
        <Route
          path="/impact"
          element={
            <PublicEditorialHero
              variant="banner"
              imageSrc="/images/hero-impact.webp"
              titleId="impact-hero-title"
              title="Impact hero"
            />
          }
        />
      </Routes>
    </>
  );
}

function renderStage() {
  return render(
    <MemoryRouter initialEntries={["/gardens"]}>
      <HeroStage />
    </MemoryRouter>
  );
}

describe("PublicEditorialHero", () => {
  it("falls back from a failed portrait source to the provided image", () => {
    const { container } = render(
      <MemoryRouter>
        <PublicEditorialHero
          imageSrc="/wide.avif"
          portraitImageSrc="/portrait.avif"
          imageFallbackSrc="/fallback.webp"
          titleId="image-fallback-title"
          title="Readable title"
        />
      </MemoryRouter>
    );
    const image = container.querySelector("img")!;
    fireEvent.error(image);
    expect(image).toHaveAttribute("src", "/fallback.webp");
    expect(container.querySelector("source")).not.toHaveAttribute("srcset");
  });
  // The boot fallback has already drawn this card on a static page, and an entrance that
  // moved it after the page painted read as the hero jumping.
  it("is fully composed on arrival and after an in-app navigation, with no entrance", async () => {
    const user = userEvent.setup();
    const { container } = renderStage();

    const arrival = screen.getByRole("heading", { name: "Gardens hero" });
    expect(arrival.closest("section")?.querySelector("[class*='editorial-fade-up']")).toBeNull();
    expect(container.querySelector(".editorial-hero-in")).toBeNull();

    await user.click(screen.getByRole("link", { name: "Go to impact" }));

    expect(screen.getByRole("heading", { name: "Impact hero" })).toBeInTheDocument();
    expect(container.querySelector(".editorial-hero-in, [class*='editorial-fade-up']")).toBeNull();
  });
});
