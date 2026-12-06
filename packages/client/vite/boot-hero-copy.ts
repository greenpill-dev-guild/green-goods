import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

/**
 * The hero each static public page opens on, handed to the page shell at build time.
 *
 * `index.html` paints before the app loads. With this copy it paints the page's real hero
 * card (title, lede, home's two actions) and photograph where the app will draw them, so
 * nothing is swapped or moved when the app takes over. The copy is read from the same
 * catalogues the app reads, so the shell and the app cannot say different things.
 *
 * Only pages whose hero is fixed copy are listed. A garden's page takes its title from the
 * garden, and `/vaults` and `/cookies` pick their hero from live data, so those keep the
 * shell's placeholder bars.
 */
export const BOOT_HERO_COPY_TOKEN = "%BOOT_HERO_COPY%";

export const BOOT_HERO_LOCALES = ["en", "es", "pt"] as const;
export type BootHeroLocale = (typeof BOOT_HERO_LOCALES)[number];

interface BootHeroAction {
  label: string;
  /** A site path the action opens. Left out for the install action, which the app wires. */
  href?: string;
  emphasis: "primary" | "secondary";
}

export interface BootHeroPage {
  /** The view that renders this hero, relative to `src/views/Public`. A test holds the ids to it. */
  view: string;
  kicker?: string;
  title: string;
  lede: string;
  /** Site-relative image paths, as `publicCuration` names them without the leading slash. */
  image: string;
  portraitImage?: string;
  /** Home's actions: a desktop visitor explores and funds, a phone visitor installs first. */
  actions?: { desktop: readonly BootHeroAction[]; mobile: readonly BootHeroAction[] };
}

const HOME_IMAGE = "images/hero-home-optimized.avif";

const EXPLORE = "public.home.hero.exploreGardens";

/** Chooses `/fund`'s lede as `Fund.tsx` does: the donation-only lede while deposits are paused. */
export function fundLedeId(endowmentDepositsEnabled: boolean): string {
  return endowmentDepositsEnabled ? "public.fund.heroLede" : "public.fund.heroDonationLede";
}

export function bootHeroPages(endowmentDepositsEnabled: boolean): Record<string, BootHeroPage> {
  return {
    "/": {
      view: "Home.tsx",
      title: "public.home.hero.title",
      lede: "public.home.hero.lede",
      image: HOME_IMAGE,
      portraitImage: "images/hero-home-portrait.avif",
      actions: {
        desktop: [
          { label: EXPLORE, href: "/gardens", emphasis: "primary" },
          { label: "public.home.hero.support", href: "/fund", emphasis: "secondary" },
        ],
        mobile: [
          { label: "public.nav.installApp", emphasis: "primary" },
          { label: EXPLORE, href: "/gardens", emphasis: "secondary" },
        ],
      },
    },
    "/gardens": {
      view: "Gardens.tsx",
      title: "public.gardens.heroTitle",
      lede: "public.gardens.heroLede",
      image: "images/hero-garden.webp",
    },
    "/impact": {
      view: "Impact.tsx",
      title: "public.impact.heroTitle",
      lede: "public.impact.heroLede",
      image: "images/hero-impact.webp",
    },
    "/fund": {
      view: "Fund.tsx",
      title: "public.fund.heroTitle",
      lede: fundLedeId(endowmentDepositsEnabled),
      image: "images/hero-fund.webp",
    },
    "/actions": {
      view: "Actions.tsx",
      title: "public.actions.heroTitle",
      lede: "public.actions.heroLede",
      image: "images/hero-actions.webp",
    },
    "/glossary": {
      view: "Glossary.tsx",
      title: "public.glossary.heroTitle",
      lede: "public.glossary.heroLede",
      image: HOME_IMAGE,
    },
    "/strategy": {
      view: "Strategy.tsx",
      kicker: "public.strategy.kicker",
      title: "public.strategy.title",
      lede: "public.strategy.lede",
      image: HOME_IMAGE,
    },
    "/privacy": {
      view: "Privacy.tsx",
      kicker: "public.privacy.kicker",
      title: "public.privacy.title",
      lede: "public.privacy.lede",
      image: HOME_IMAGE,
    },
    "/terms": {
      view: "Terms.tsx",
      kicker: "public.footer.terms",
      title: "public.terms.title",
      lede: "public.terms.lede",
      image: HOME_IMAGE,
    },
    "/contact": {
      view: "Contact.tsx",
      kicker: "public.contact.people.title",
      title: "public.contact.title",
      lede: "public.contact.lede",
      image: HOME_IMAGE,
    },
  };
}

/** The header's four links, in `SiteHeader`'s order. */
export const BOOT_NAV_ITEMS = [
  { href: "/gardens", label: "public.nav.gardens" },
  { href: "/impact", label: "public.nav.impact" },
  { href: "/fund", label: "public.nav.fund" },
  { href: "/actions", label: "public.nav.actions" },
] as const;

export const BOOT_NAV_CTA = "public.nav.installApp";

/** One run of a title line: its words, and whether they are the green italic or kept together. */
export interface TitleRun {
  text: string;
  accent?: true;
  noBreak?: true;
}

const TITLE_TAG = /<(\/?)(line|accent|noBreak)>/g;

/**
 * A hero title as its authored lines. The catalogue writes a title with `<line>`, `<accent>`
 * and `<noBreak>` (`editorialTitleTags`); a title with no `<line>` is one line that wraps on
 * its own. Anything else in a title (another tag, an argument) fails the build, so a title
 * the shell cannot draw is caught here and not on a visitor's screen.
 */
export function parseHeroTitle(message: string): TitleRun[][] {
  if (/[{}]/.test(message)) throw new Error(`Hero title takes no arguments: ${message}`);
  const lines: TitleRun[][] = [];
  let current: TitleRun[] = [];
  let inLine = false;
  let accent = false;
  let noBreak = false;
  let cursor = 0;
  const push = (text: string) => {
    // Between two authored lines the catalogue leaves a space, which is not part of either.
    if (!text || (!inLine && lines.length > 0 && !text.trim())) return;
    if (!inLine && lines.length > 0) throw new Error(`Hero title mixes lines and loose text: ${message}`);
    current.push({ text, ...(accent ? { accent } : {}), ...(noBreak ? { noBreak } : {}) });
  };
  for (const match of message.matchAll(TITLE_TAG)) {
    push(message.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const closing = match[1] === "/";
    if (match[2] === "accent") accent = !closing;
    else if (match[2] === "noBreak") noBreak = !closing;
    else if (closing) {
      lines.push(current);
      current = [];
      inLine = false;
    } else {
      if (current.length > 0) throw new Error(`Hero title mixes lines and loose text: ${message}`);
      inLine = true;
    }
  }
  push(message.slice(cursor));
  if (/[<>]/.test(message.replace(TITLE_TAG, ""))) {
    throw new Error(`Hero title uses a tag the page shell cannot draw: ${message}`);
  }
  if (current.length > 0) lines.push(current);
  if (lines.length === 0) throw new Error(`Hero title is empty: ${message}`);
  return lines;
}

type Catalogue = Record<string, string>;

function read(catalogue: Catalogue, id: string, locale: string): string {
  const message = catalogue[id];
  if (!message) throw new Error(`Missing "${id}" in the ${locale} catalogue for the page shell's hero`);
  if (/[{}<>]/.test(message)) {
    throw new Error(`"${id}" (${locale}) takes arguments or tags, which the page shell cannot draw`);
  }
  return message;
}

/** The JSON the page shell reads: per page its images and each language's hero, plus the header. */
export function buildBootHeroCopy(
  catalogues: Record<BootHeroLocale, Catalogue>,
  endowmentDepositsEnabled: boolean
) {
  const pages = Object.fromEntries(
    Object.entries(bootHeroPages(endowmentDepositsEnabled)).map(([path, page]) => [
      path,
      {
        image: page.image,
        ...(page.portraitImage ? { portraitImage: page.portraitImage } : {}),
        copy: Object.fromEntries(
          BOOT_HERO_LOCALES.map((locale) => {
            const catalogue = catalogues[locale];
            const title = catalogue[page.title];
            if (!title) throw new Error(`Missing "${page.title}" in the ${locale} catalogue`);
            const actions = (list: readonly BootHeroAction[]) =>
              list.map(({ label, ...action }) => ({
                ...action,
                label: read(catalogue, label, locale),
              }));
            return [
              locale,
              {
                ...(page.kicker ? { kicker: read(catalogue, page.kicker, locale) } : {}),
                title: parseHeroTitle(title),
                lede: read(catalogue, page.lede, locale),
                ...(page.actions
                  ? {
                      actions: {
                        desktop: actions(page.actions.desktop),
                        mobile: actions(page.actions.mobile),
                      },
                    }
                  : {}),
              },
            ];
          })
        ),
      },
    ])
  );
  const header = Object.fromEntries(
    BOOT_HERO_LOCALES.map((locale) => [
      locale,
      {
        nav: BOOT_NAV_ITEMS.map(({ href, label }) => ({
          href,
          label: read(catalogues[locale], label, locale),
        })),
        cta: read(catalogues[locale], BOOT_NAV_CTA, locale),
      },
    ])
  );
  return { pages, header };
}

/** `Fund.tsx` picks its lede from this flag, so the shell reads the same line of the same file. */
export function readEndowmentDepositsEnabled(appConfigSource: string): boolean {
  const match = /export const ENDOWMENT_DEPOSITS_ENABLED = (true|false);/.exec(appConfigSource);
  if (!match) throw new Error("ENDOWMENT_DEPOSITS_ENABLED is no longer a literal in shared config/app.ts");
  return match[1] === "true";
}

/** Writes the hero copy into the page shell where `index.html` leaves `%BOOT_HERO_COPY%`. */
export function createBootHeroCopyPlugin(): Plugin {
  let clientRoot = "";
  return {
    name: "green-goods-boot-hero-copy",
    configResolved(config) {
      clientRoot = config.root;
    },
    transformIndexHtml(html) {
      const shared = resolve(clientRoot, "../shared/src");
      const catalogues = Object.fromEntries(
        BOOT_HERO_LOCALES.map((locale) => [
          locale,
          JSON.parse(readFileSync(resolve(shared, `i18n/${locale}.json`), "utf8")) as Catalogue,
        ])
      ) as Record<BootHeroLocale, Catalogue>;
      const copy = buildBootHeroCopy(
        catalogues,
        readEndowmentDepositsEnabled(readFileSync(resolve(shared, "config/app.ts"), "utf8"))
      );
      // The JSON sits in a script element: keep any "<" from ending it early. The function
      // form keeps a "$" in the copy from reading as a replacement pattern.
      const json = JSON.stringify(copy).replace(/</g, "\\u003c");
      return html.replace(BOOT_HERO_COPY_TOKEN, () => json);
    },
  };
}
