import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import en from "../../i18n/en.json";
import es from "../../i18n/es.json";
import pt from "../../i18n/pt.json";

// TEST-QUALITY: allow-small-test-file - one vocabulary rule (vaults withdraw, vouchers redeem) checked in each locale and in what the vault hooks throw

/** Decision 4 of the voucher pilot design: Redeem belongs to vouchers alone, in every language. */
const VAULT_KEYS = /^(public\.vaults|app\.treasury|public\.fund\.endowments)\./;
const VOUCHER_VERB: Record<string, RegExp> = {
  en: /redeem|redemption/i,
  es: /canje|redim|redenci/i,
  pt: /resgat|resgate/i,
};
const VAULT_HOOKS = "src/hooks/vault";

describe("vault copy keeps the voucher verb out", () => {
  it.each([
    ["en", en],
    ["es", es],
    ["pt", pt],
  ] as const)("says withdraw, never redeem, for a vault in %s", (locale, catalog) => {
    const offending = Object.entries(catalog as Record<string, string>).filter(
      ([key, text]) => VAULT_KEYS.test(key) && VOUCHER_VERB[locale]!.test(text)
    );
    expect(offending).toEqual([]);
  });

  it.each([
    ["en", en],
    ["es", es],
    ["pt", pt],
  ] as const)("defines endowment history kind filter labels in %s", (_locale, catalog) => {
    const messages = catalog as Record<string, string>;
    for (const key of [
      "app.treasury.filterAll",
      "app.treasury.filterAria",
      "app.treasury.filterDeposits",
      "app.treasury.filterHarvests",
      "app.treasury.filterWithdrawals",
      "app.treasury.eventsCount",
      "app.treasury.eventsEmptyFiltered",
    ]) {
      expect(messages[key]?.trim().length).toBeGreaterThan(0);
    }
  });

  // A vault form shows a hook's raw guard message as it is (`useTxErrorMessages`), in English.
  it("says withdraw, never redeem, in the guard messages a vault hook throws", () => {
    const thrown = readdirSync(VAULT_HOOKS)
      .filter((file) => file.endsWith(".ts"))
      .flatMap((file) =>
        [
          ...readFileSync(`${VAULT_HOOKS}/${file}`, "utf8").matchAll(
            /new Error\(\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g
          ),
        ].map((match) => ({ file, message: match[2]! }))
      );
    expect(thrown.length).toBeGreaterThan(0);
    expect(thrown.filter(({ message }) => VOUCHER_VERB.en!.test(message))).toEqual([]);
  });
});
