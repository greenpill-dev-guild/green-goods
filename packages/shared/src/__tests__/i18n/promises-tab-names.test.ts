import { describe, expect, it } from "vitest";
import en from "../../i18n/en.json";
import es from "../../i18n/es.json";
import pt from "../../i18n/pt.json";

type LocaleCatalog = Record<string, string>;

/**
 * DL-077: the Garden workspace's Pool tab is called Promises, the name the app
 * already gives a garden's tab, and its card for asks is Review Promises.
 * "Waiting for approval" read from the asker's side, so the Hub no longer
 * says it anywhere.
 *
 * A dozen Hub messages also send a steward to that tab by name ("finish
 * from the Promises tab"). Rather than pin each string, this scans every
 * Hub message, so one that names the tab or the card the old way fails
 * wherever it is written.
 */
const locales: Array<{ locale: string; messages: LocaleCatalog; retired: RegExp }> = [
  { locale: "en", messages: en, retired: /\bpool tab\b|waiting for approval/i },
  { locale: "es", messages: es, retired: /pestaña del fondo común|esperando aprobación/i },
  { locale: "pt", messages: pt, retired: /separador do fundo comum|à espera de aprovação/i },
];

describe("the Hub's Promises tab names (DL-077)", () => {
  describe.each(locales)("$locale", ({ messages, retired }) => {
    it("calls the tab what the app calls a garden's Promises tab", () => {
      expect(messages["hub.garden.pool.tab"]).toBe(messages["app.garden.pool"]);
    });

    it("has no Hub message that uses a retired name", () => {
      const offenders = Object.entries(messages)
        .filter(([key, value]) => key.startsWith("hub.") && retired.test(value))
        .map(([key, value]) => `${key}: ${value}`);

      expect(offenders).toEqual([]);
    });

    it("provides localized titles for the Promises detail dialogs and Health endowment status", () => {
      for (const key of [
        "hub.garden.pool.details.title",
        "hub.garden.pool.cycle.dialog.title",
        "hub.garden.pool.voucher.reserve.detailsTitle",
        "hub.garden.health.status.depositsPaused",
      ]) {
        expect(messages[key]?.trim().length ?? 0).toBeGreaterThan(0);
      }
    });
  });
});
