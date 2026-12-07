import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { useIntl } from "react-intl";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useActionTranslation } from "../../hooks/translation/useActionTranslation";
import { storeLanguage } from "../../modules/app/locale-messages";
import { AppProvider, useApp } from "../../providers/App";
import type { Action } from "../../types/domain";

// The Portuguese catalogue never arrives in this file, as on a phone whose offline tier has not landed.
vi.mock("../../i18n/pt.json", () => {
  throw new Error("catalogue not cached");
});

// A template that stores a reviewed translation in both languages, as the live ones do.
const template: Action = {
  id: "1",
  slug: "agro.planting_event",
  title: "Planting Event",
  description: "",
  startTime: 0,
  endTime: 0,
  createdAt: 0,
  capitals: [],
  media: [],
  domain: null,
  inputs: [],
  translations: {
    es: { status: "reviewed", data: { title: "Evento de siembra" } },
    pt: { status: "reviewed", data: { title: "Evento de plantio" } },
  },
};

// What each render showed: the display language, the page copy and the stored template title.
const renders: Array<[language: string, copy: string, title: string]> = [];

/** Renders whose display language or stored translation is not the language of their copy. */
function mixedRenders() {
  return renders.filter(([language, copy, title]) => {
    const spanishCopy = copy === "Cerrar";
    return (language === "es") !== spanishCopy || (title === "Evento de siembra") !== spanishCopy;
  });
}

/** Watches the page's lang from here on: each language it declares, in order, without repeats. */
function trackPageLanguage(): () => string[] {
  const setLanguage = vi.spyOn(document.documentElement, "lang", "set");
  return () =>
    setLanguage.mock.calls
      .map(([language]) => language)
      .filter((language, index, all) => index === 0 || language !== all[index - 1]);
}

function LanguageProbe() {
  const { switchLanguage } = useApp();
  const { locale, formatMessage } = useIntl();
  const copy = formatMessage({ id: "app.common.close", defaultMessage: "fallback copy" });
  const title = useActionTranslation(template).translatedAction?.title ?? "";
  renders.push([locale, copy, title]);
  return (
    <>
      <p>{copy}</p>
      <p>{title}</p>
      <button type="button" onClick={() => switchLanguage("es")}>
        switch to es
      </button>
    </>
  );
}

function renderApp(linkedLanguage?: { locale: "en" | "es" | "pt"; chosenAt: number | null }) {
  return render(
    <AppProvider allowPosthogKeyFallback={false} linkedLanguage={linkedLanguage}>
      <LanguageProbe />
    </AppProvider>
  );
}

describe("AppProvider page language", () => {
  beforeAll(async () => {
    // Transform the catalogues that do arrive once, up front, so a cold transform on a busy
    // machine never eats into a test's wait. A load from the warm cache still lands after the
    // first render, as on a device.
    await Promise.all([import("../../i18n/en.json"), import("../../i18n/es.json")]);
  });

  beforeEach(() => {
    localStorage.clear();
    document.cookie = "gg-language=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
    document.cookie = "gg-language-at=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
    renders.length = 0;
    // What the page says before the app runs where index.html has not declared the reader's
    // language already, as in the admin.
    document.documentElement.lang = "en";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("declares a stored language from the first render and keeps it when its copy lands", async () => {
    localStorage.setItem("gg-language", "es");
    const declared = trackPageLanguage();
    renderApp();

    // The Spanish catalogue is still loading, so the copy on screen is the fallback.
    expect(screen.getByText("fallback copy")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("es");

    expect(await screen.findByText("Cerrar")).toBeInTheDocument();
    expect(declared()).toEqual(["es"]);
  });

  // The choice index.html makes before the app loads: the stored language, else the first browser
  // language the app has copy for, else English.
  it.each([
    { stored: null, browser: ["es-MX", "en"], language: "es" },
    { stored: null, browser: ["fr-FR", "pt-BR"], language: "pt" },
    { stored: "fr", browser: ["es-MX"], language: "en" },
  ])("declares $language from the first render for a stored $stored and a browser on $browser", async ({
    stored,
    browser,
    language,
  }) => {
    if (stored) localStorage.setItem("gg-language", stored);
    vi.spyOn(navigator, "languages", "get").mockReturnValue(browser);
    renderApp();

    expect(document.documentElement.lang).toBe(language);
    await act(() => vi.dynamicImportSettled());
  });

  // PRD-1493: a choice made on another Green Goods site arrives through the shared cookie and
  // wins over this site's older one; a choice made here goes into that cookie for the others.
  it("opens in the language chosen on another Green Goods site and shares a choice made here", async () => {
    localStorage.setItem("gg-language", "en");
    document.cookie = "gg-language=es; Path=/";
    renderApp();

    expect(document.documentElement.lang).toBe("es");
    expect(localStorage.getItem("gg-language")).toBe("es");
    expect(await screen.findByText("Cerrar")).toBeInTheDocument();

    document.cookie = "gg-language=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
    localStorage.setItem("gg-language", "en");
    fireEvent.click(screen.getByRole("button", { name: "switch to es" }));
    expect(document.cookie).toContain("gg-language=es");
    expect(localStorage.getItem("gg-language")).toBe("es");

    // On the Hub's host the cookie goes on the parent domain the App also reads.
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      hostname: "admin.greengoods.app",
      protocol: "https:",
    });
    const written = vi.spyOn(document, "cookie", "set");
    fireEvent.click(screen.getByRole("button", { name: "switch to es" }));
    // The choice and the time it was made both go there, so every site weighs them together.
    expect(written.mock.calls.map(([cookie]) => cookie)).toEqual([
      expect.stringMatching(/^gg-language=es; .*Domain=greengoods\.app; Secure$/),
      expect.stringMatching(/^gg-language-at=\d+; .*Domain=greengoods\.app; Secure$/),
    ]);
  });

  // A choice stored before the cookie existed is shared on the next visit.
  it("shares a choice stored before the shared cookie existed", () => {
    localStorage.setItem("gg-language", "pt");
    renderApp();
    expect(document.cookie).toContain("gg-language=pt");
  });

  // PRD-1494: a chat's link to a reporting page names the chat's language, and when the person
  // chose it there, if they did. A choice beats a guess, and the later choice wins.
  const CHOSE_ON_SITE = Date.now() - 10 * 24 * 60 * 60 * 1000;
  it.each([
    {
      case: "a guess where nothing is stored opens the visit in it and keeps nothing",
      saved: null,
      linked: { locale: "es", chosenAt: null },
      language: "es",
      kept: null,
    },
    {
      case: "a guess yields to a stored choice",
      saved: { locale: "en", at: CHOSE_ON_SITE },
      linked: { locale: "es", chosenAt: null },
      language: "en",
      kept: { locale: "en", at: String(CHOSE_ON_SITE) },
    },
    {
      case: "a later chat choice replaces the stored one, with its own time",
      saved: { locale: "en", at: CHOSE_ON_SITE },
      linked: { locale: "es", chosenAt: CHOSE_ON_SITE + 60_000 },
      language: "es",
      kept: { locale: "es", at: String(CHOSE_ON_SITE + 60_000) },
    },
    {
      case: "a later site choice outranks an older chat choice",
      saved: { locale: "en", at: CHOSE_ON_SITE },
      linked: { locale: "es", chosenAt: CHOSE_ON_SITE - 60_000 },
      language: "en",
      kept: { locale: "en", at: String(CHOSE_ON_SITE) },
    },
    {
      case: "a choice time ahead of the clock counts as a guess",
      saved: { locale: "en", at: CHOSE_ON_SITE },
      linked: { locale: "es", chosenAt: Date.now() + 365 * 24 * 60 * 60 * 1000 },
      language: "en",
      kept: { locale: "en", at: String(CHOSE_ON_SITE) },
    },
  ] as const)("$case", async ({ saved, linked, language, kept }) => {
    if (saved) {
      localStorage.setItem("gg-language", saved.locale);
      localStorage.setItem("gg-language-at", String(saved.at));
      document.cookie = `gg-language=${saved.locale}; Path=/`;
      document.cookie = `gg-language-at=${saved.at}; Path=/`;
    }
    renderApp(linked);

    expect(document.documentElement.lang).toBe(language);
    await waitFor(() =>
      expect({
        locale: localStorage.getItem("gg-language"),
        at: localStorage.getItem("gg-language-at"),
      }).toEqual(kept ? { locale: kept.locale, at: kept.at } : { locale: null, at: null })
    );
    if (kept) expect(document.cookie).toContain(`gg-language-at=${kept.at}`);
    await act(() => vi.dynamicImportSettled());
  });

  it("leaves a choice made elsewhere after the page opened, rather than saving the chat's over it", async () => {
    const chatChoseAt = CHOSE_ON_SITE + 60_000;
    const laterAt = chatChoseAt + 60_000;
    // Another tab saves Portuguese after this page chose the chat's Spanish and before it saves
    // it. A child's effect runs before its provider's, so this one lands in that gap.
    function ChoiceInAnotherTab() {
      useEffect(() => {
        storeLanguage("pt", laterAt);
      }, []);
      return null;
    }
    localStorage.setItem("gg-language", "en");
    localStorage.setItem("gg-language-at", String(CHOSE_ON_SITE));
    render(
      <AppProvider
        allowPosthogKeyFallback={false}
        linkedLanguage={{ locale: "es", chosenAt: chatChoseAt }}
      >
        <ChoiceInAnotherTab />
      </AppProvider>
    );

    expect(document.documentElement.lang).toBe("es");
    expect(localStorage.getItem("gg-language")).toBe("pt");
    expect(localStorage.getItem("gg-language-at")).toBe(String(laterAt));
    expect(document.cookie).toContain(`gg-language-at=${laterAt}`);
    await act(() => vi.dynamicImportSettled());
  });

  it("keeps a language picked on the page over the chat's, on a browser whose clock runs behind", async () => {
    // The chat's clock is two minutes ahead of this browser's, inside the allowed skew.
    const link = { locale: "en", chosenAt: Date.now() + 2 * 60_000 } as const;
    const first = renderApp(link);
    expect(document.documentElement.lang).toBe("en");
    await waitFor(() => expect(localStorage.getItem("gg-language")).toBe("en"));
    // A pick on the page now, by this browser's clock, is still the later choice.
    fireEvent.click(screen.getByRole("button", { name: "switch to es" }));
    expect(Number(localStorage.getItem("gg-language-at"))).toBeGreaterThan(link.chosenAt);
    await act(() => vi.dynamicImportSettled());
    first.unmount();
    // The same link opened again, as a reload does, leaves the page's pick alone.
    renderApp(link);
    expect(document.documentElement.lang).toBe("es");
    await act(() => vi.dynamicImportSettled());
  });

  it("shares a choice kept only in this site's storage with its time, so an older chat choice can't win", async () => {
    const pickedAt = CHOSE_ON_SITE;
    localStorage.setItem("gg-language", "es");
    localStorage.setItem("gg-language-at", String(pickedAt));
    // The shared cookie lapsed; the chat's Portuguese was chosen before the site's Spanish.
    renderApp({ locale: "pt", chosenAt: pickedAt - 60_000 });

    expect(document.documentElement.lang).toBe("es");
    expect(document.cookie).toContain(`gg-language-at=${pickedAt}`);
    expect(localStorage.getItem("gg-language")).toBe("es");
    await act(() => vi.dynamicImportSettled());
  });

  it("stamps a language chosen on the site with when it was chosen", async () => {
    vi.spyOn(Date, "now").mockReturnValue(CHOSE_ON_SITE);
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "switch to es" }));
    expect(localStorage.getItem("gg-language-at")).toBe(String(CHOSE_ON_SITE));
    expect(document.cookie).toContain(`gg-language-at=${CHOSE_ON_SITE}`);
    await act(() => vi.dynamicImportSettled());
  });

  it("keeps the old language until the new copy is on screen", async () => {
    renderApp();
    expect(await screen.findByText("Close")).toBeInTheDocument();
    const declared = trackPageLanguage();

    fireEvent.click(screen.getByRole("button", { name: "switch to es" }));
    // The Spanish catalogue is still loading, so the page still reads English.
    expect(screen.getByText("Close")).toBeInTheDocument();
    expect(screen.getByText("Planting Event")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");

    expect(await screen.findByText("Cerrar")).toBeInTheDocument();
    expect(screen.getByText("Evento de siembra")).toBeInTheDocument();
    await waitFor(() => expect(declared()).toEqual(["es"]));
    // The display language and the stored translation changed in the render the copy did.
    expect(mixedRenders()).toEqual([]);
  });

  it("corrects to English once only English copy can show", async () => {
    localStorage.setItem("gg-language", "pt");
    const declared = trackPageLanguage();
    renderApp();
    // Wait for both the failed Portuguese import and its English fallback.
    await act(() => vi.dynamicImportSettled());

    expect(await screen.findByText("Close")).toBeInTheDocument();
    expect(screen.getByText("Planting Event")).toBeInTheDocument();
    expect(new Set(renders.map(([language]) => language))).toEqual(new Set(["en"]));
    expect(declared()).toEqual(["pt", "en"]);
  });

  it("settles on English when no catalogue can load", async () => {
    localStorage.setItem("gg-language", "pt");
    const importCatalogue = vi.fn(async (_locale: "en" | "pt" | "es"): Promise<never> => {
      throw new Error("offline and not cached");
    });
    const declared = trackPageLanguage();
    render(
      <AppProvider allowPosthogKeyFallback={false} importCatalogue={importCatalogue}>
        <LanguageProbe />
      </AppProvider>
    );

    await waitFor(() => expect(declared()).toEqual(["pt", "en"]));
    expect(importCatalogue.mock.calls.map(([locale]) => locale)).toEqual(["pt", "en"]);
    expect(screen.getByText("fallback copy")).toBeInTheDocument();
  });

  it("uses a surface catalogue and retains the shared English recovery path", async () => {
    localStorage.setItem("gg-language", "pt");
    const importCatalogue = vi.fn(async (locale: "en" | "pt" | "es") => {
      if (locale !== "en") throw new Error("public catalogue not cached");
      return { locale, messages: { "app.common.close": "Public close" } };
    });
    render(
      <AppProvider allowPosthogKeyFallback={false} importCatalogue={importCatalogue}>
        <LanguageProbe />
      </AppProvider>
    );
    expect(await screen.findByText("Public close")).toBeInTheDocument();
    expect(importCatalogue.mock.calls.map(([locale]) => locale)).toEqual(["pt", "en"]);
    await waitFor(() => expect(document.documentElement.lang).toBe("en"));
  });
});
