/**
 * The page shell's hero copy (vite/boot-hero-copy.ts): the catalogue ids and images it names
 * are the ones each view's own hero renders, so the hero index.html paints before the app
 * loads is the hero the app then draws.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ENDOWMENT_DEPOSITS_ENABLED } from "@green-goods/shared/config/app";
import en from "@green-goods/shared/i18n/en.json";
import es from "@green-goods/shared/i18n/es.json";
import pt from "@green-goods/shared/i18n/pt.json";
import type { ResolvedConfig } from "vite";
import { describe, expect, it } from "vitest";
import {
  BOOT_HERO_COPY_TOKEN,
  BOOT_NAV_ITEMS,
  bootHeroPages,
  buildBootHeroCopy,
  createBootHeroCopyPlugin,
  fundLedeId,
  parseHeroTitle,
  readEndowmentDepositsEnabled,
} from "../../../vite/boot-hero-copy";
import { getPublicHeroImage, publicCuration } from "../../content/publicCuration";

const catalogues = { en, es, pt } as Record<"en" | "es" | "pt", Record<string, string>>;
const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("the page shell's hero copy", () => {
  it("writes a title's authored lines and green words as the app's title tags draw them", () => {
    expect(
      parseHeroTitle(
        "<line>From <accent>good</accent></line> <line>intentions to</line> <line><accent>green</accent> outcomes</line>"
      )
    ).toEqual([
      [{ text: "From " }, { text: "good", accent: true }],
      [{ text: "intentions to" }],
      [{ text: "green", accent: true }, { text: " outcomes" }],
    ]);
    // A title with no authored lines is one line that wraps on its own.
    expect(parseHeroTitle("Growing with care")).toEqual([[{ text: "Growing with care" }]]);
  });

  it("fails the build on a title the shell cannot draw", () => {
    expect(() => parseHeroTitle("Welcome, {name}")).toThrow(/no arguments/);
    expect(() => parseHeroTitle("A <b>bold</b> claim")).toThrow(/cannot draw/);
    expect(() => parseHeroTitle("Loose <line>and lined</line>")).toThrow(/mixes lines/);
  });

  it("builds every listed page in all three languages from the app's own catalogues", () => {
    const copy = buildBootHeroCopy(catalogues, ENDOWMENT_DEPOSITS_ENABLED);
    for (const [path, page] of Object.entries(copy.pages)) {
      for (const locale of ["en", "es", "pt"] as const) {
        expect(page.copy[locale].title.length, `${path} ${locale}`).toBeGreaterThan(0);
        expect(page.copy[locale].lede, `${path} ${locale}`).toBeTruthy();
      }
    }
    expect(copy.pages["/"].copy.en.actions).toEqual({
      desktop: [
        { href: "/gardens", emphasis: "primary", label: "Explore Gardens" },
        { href: "/fund", emphasis: "secondary", label: "Support a Garden" },
      ],
      mobile: [
        { emphasis: "primary", label: "Install App" },
        { href: "/gardens", emphasis: "secondary", label: "Explore Gardens" },
      ],
    });
    expect(copy.header.pt.nav.map((item) => item.href)).toEqual(
      BOOT_NAV_ITEMS.map((item) => item.href)
    );
  });

  it("names the ids each view's own hero renders", () => {
    for (const [path, page] of Object.entries(bootHeroPages(ENDOWMENT_DEPOSITS_ENABLED))) {
      const view = source(`src/views/Public/${page.view}`);
      for (const id of [page.kicker, page.title, page.lede]) {
        if (id) expect(view, `${path} renders ${id}`).toContain(`"${id}"`);
      }
      for (const action of [...(page.actions?.desktop ?? []), ...(page.actions?.mobile ?? [])]) {
        // The install action's label is PublicInstallAction's, not the view's.
        if (action.href) expect(view, `${path} renders ${action.label}`).toContain(action.label);
      }
    }
    const header = source("src/components/Navigation/SiteHeader.tsx");
    for (const item of BOOT_NAV_ITEMS) {
      expect(header).toContain(`{ path: "${item.href}", labelId: "${item.label}"`);
    }
  });

  it("shows each page the photograph its view shows", () => {
    const views: Record<string, string> = {
      "/": publicCuration.heroImagePath,
      "/gardens": getPublicHeroImage("gardens"),
      "/impact": getPublicHeroImage("impact"),
      "/fund": getPublicHeroImage("fund"),
      "/actions": getPublicHeroImage("actions"),
    };
    const pages = bootHeroPages(ENDOWMENT_DEPOSITS_ENABLED);
    for (const [path, page] of Object.entries(pages)) {
      expect(`/${page.image}`, path).toBe(views[path] ?? publicCuration.heroImagePath);
    }
    expect(source("src/views/Public/Home.tsx")).toContain(`"/${pages["/"].portraitImage}"`);
  });

  it("follows the endowment pause to /fund's lede, as Fund.tsx does", () => {
    expect(fundLedeId(true)).toBe("public.fund.heroLede");
    expect(fundLedeId(false)).toBe("public.fund.heroDonationLede");
    expect(readEndowmentDepositsEnabled(source("../shared/src/config/app.ts"))).toBe(
      ENDOWMENT_DEPOSITS_ENABLED
    );
    expect(() => readEndowmentDepositsEnabled("export const OTHER = true;")).toThrow();
  });

  it("writes the copy where index.html leaves its token, safe inside a script element", () => {
    const plugin = createBootHeroCopyPlugin();
    if (typeof plugin.configResolved !== "function") throw new Error("config hook missing");
    plugin.configResolved.call({} as never, { root: process.cwd() } as ResolvedConfig);
    if (typeof plugin.transformIndexHtml !== "function") throw new Error("html hook missing");
    const html = source("index.html");
    expect(html.split(BOOT_HERO_COPY_TOKEN)).toHaveLength(2);
    const out = (plugin.transformIndexHtml as (html: string) => string)(
      `<script type="application/json">${BOOT_HERO_COPY_TOKEN}</script>`
    );
    const json = out.slice(out.indexOf(">") + 1, out.lastIndexOf("</script>"));
    expect(json).not.toContain("<");
    expect(JSON.parse(json).pages["/"].copy.es.lede).toBe(es["public.home.hero.lede"]);
  });
});
