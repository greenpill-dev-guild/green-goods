import { parse } from "@babel/parser";
import traverse from "@babel/traverse";
import type { JSXAttribute, Node, ObjectExpression } from "@babel/types";
import fs from "node:fs";
import path from "node:path";
import { createIntl, createIntlCache } from "react-intl";
import { describe, expect, it } from "vitest";

import en from "../../i18n/en.json";
import es from "../../i18n/es.json";
import pt from "../../i18n/pt.json";

type LocaleCatalog = Record<string, string>;
type SourceMessageRef = {
  id: string;
  file: string;
  line: number;
  /**
   * The literal fallback paired with a literal id. Absent when the fallback is computed, or
   * when it cannot be tied to one id, such as a single fallback beside a ternary id.
   */
  defaultMessage?: string;
};

const repoRoot = path.resolve(process.cwd(), "../..");
const sourceRoots = [
  path.join(repoRoot, "packages/shared/src"),
  path.join(repoRoot, "packages/client/src"),
  path.join(repoRoot, "packages/admin/src"),
];
const knownDynamicMessageIds = [
  ...["approved", "rejected", "pending", "syncing", "uploading", "sync_failed", "offline"].map(
    (status) => `app.admin.work.filter.${status}`
  ),
  ...[
    "activity",
    "assessments",
    "cookie-jars",
    "decisions",
    "governance",
    "health",
    "history",
    "hypercerts",
    "members",
    "metadata",
    "payouts",
    "pools",
    "queue",
    "reporting",
    "roles",
    "treasury",
    "yield",
  ].flatMap((section) => [
    `app.garden.detail.section.${section}.title`,
    `app.garden.detail.section.${section}.description`,
  ]),
  ...[
    "expired",
    "failed",
    "funded",
    "funded_late",
    "pending_onchain",
    "pending_provider",
    "refunded",
    "started",
  ].map((status) => `public.fund.receipt.status.${status}`),
  ...["donate", "endow"].map((intent) => `public.fund.receipt.intent.${intent}`),
];
const sourceFilePattern = /\.tsx?$/;
const ignoredSourcePattern =
  /(__tests__|\.test\.|\.spec\.|\.stories\.|\.d\.ts$|storybook-static|generated)/;
const descriptorIdPropNames = new Set([
  "labelId",
  "titleId",
  "descriptionId",
  "ledeId",
  "routesId",
  "bestForId",
  "learnMoreId",
  "placeholderId",
  "messageId",
  "helpId",
  "emptyId",
  "errorId",
  "successId",
  "ariaLabelId",
  "actionLabelId",
]);
const sourceMessageTriggerTokens = [
  "formatMessage",
  "defineMessage",
  "defineMessages",
  "FormattedMessage",
  "defaultMessage",
  ...descriptorIdPropNames,
];
const allowedIdenticalLocalizedKeys = new Set([
  "app.admin.nav.cookieJars",
  // Token symbol and network proper name have no words to translate.
  "app.celoWallet.asset",
  "app.community.weightScheme.linear",
  "hub.community.stats.pools",
  // The G$ symbol, alone or beside an amount, has no words to translate.
  "app.commitment.reward.goodDollars",
  "hub.garden.pool.reward.inGoodDollars",
  "app.voucher.rw.gd",
  "app.voucher.rw.sh.gd",
  "public.fund.vaults.vaultCount",
  // Portuguese keeps "Offline" as the product uses it elsewhere ("Offline · Salvo {when}"),
  // and the compact line Your Work and a garden's Promises share drops "Saved" in every
  // language, English included.
  "app.offline.savedAt",
]);
const allowedIdenticalProductValues = new Set([
  "%",
  "0x...",
  "Admin",
  "APR",
  "Cookie Jar",
  "Cookie Jars",
  "Cookie jar",
  "Cookies",
  "DAI",
  "Decentral Park",
  "Docs",
  "EAS",
  "Email",
  "ENS",
  "ETH",
  "Feedback",
  // GoodDollar's token symbol, like USDC and WETH below.
  "G$",
  "GitHub",
  "Green Goods",
  // The steward surface's name, kept as a name in every language (PRD-1485).
  "Green Goods Hub",
  // The product noun the team already uses untranslated in Spanish and
  // Portuguese copy ("las pools", "as pools").
  "Pool",
  "Greenpill Network",
  "GreenWill",
  "ha",
  "Hub",
  "Hypercert",
  "Hypercert {id}",
  "Hypercerts",
  "IoT",
  "IPFS",
  "Karma GAP",
  "kg",
  "kWh",
  "Linear (1-2-3)",
  "LinkedIn",
  "m²",
  "ManeNet DAO",
  "Marketplace",
  "Offline",
  "Onchain",
  "Order ID",
  "Pools",
  "Protocol Guild",
  "Slug",
  "Solar",
  "Stablecoin",
  "Telegram",
  "Thirdweb Bridge",
  "Token",
  "Tokens",
  "tokens",
  "Tx",
  "Twitter",
  "USDC",
  "Vault",
  "Vaults",
  "WETH",
  "§ 01 Cookie jars",
  "§ 01: Cookie jars",
]);
// "{hours} h" / "{hours}h" — the hour symbol "h" is identical across en/es/pt, so a
// compact "{n} h" value is legitimately locale-identical (the optional space matches
// the actual en.json formatting).
const allowedIdenticalValuePatterns = [/^[\d\W]+$/, /^\d+d$/, /^\{[^}]+\}$/, /^\{[^}]+\} ?h$/];

/**
 * A value made only of ICU placeholders and whitespace, like `{count} {unit}`.
 *
 * These carry no words to translate, so every locale is legitimately identical;
 * the letters the has-letters check sees are inside the braces.
 *
 * Written as a linear scan rather than `(?:\s*\{[^}]+\}\s*)+`, which CodeQL
 * flagged: whitespace between repetitions can be matched by either the trailing
 * or the leading `\s*`, and that ambiguity backtracks exponentially on input
 * like `{{|}}` repeated. Stripping the tokens has no such shape.
 */
function isPlaceholderOnlyValue(value: string): boolean {
  if (!value.includes("{")) return false;
  // Symbols and punctuation outside the placeholders (`× {count}`, `{start} – {end}`)
  // are no more translatable than the whitespace; only letters are words.
  return !/\p{L}/u.test(value.replace(/\{[^}]*\}/g, ""));
}
const localeAllowedIdenticalValues: Record<string, Set<string>> = {
  es: new Set([
    " - Error",
    "Actor",
    "Cultural",
    "Error",
    "Error:",
    "Material",
    "No",
    "Roles",
    "Social",
    "Variable",
    "Video",
    "error",
  ]),
  // Brazilian Portuguese says "Links" for web links (the catalog's own "cole um link");
  // Spanish translates it ("Enlaces"), so only Portuguese may keep the English word.
  pt: new Set(["Cultural", "Links", "Material", "Social", "Status", "hubs"]),
};

function isAllowedIdenticalLocalizedValue(locale: string, key: string, value: string): boolean {
  return (
    allowedIdenticalLocalizedKeys.has(key) ||
    allowedIdenticalProductValues.has(value) ||
    allowedIdenticalValuePatterns.some((pattern) => pattern.test(value)) ||
    isPlaceholderOnlyValue(value) ||
    (localeAllowedIdenticalValues[locale]?.has(value) ?? false)
  );
}

function propName(name: Node | undefined): string | undefined {
  if (!name) return undefined;
  if (name.type === "Identifier") return name.name;
  if (name.type === "StringLiteral" || name.type === "NumericLiteral") {
    return String(name.value);
  }
  return undefined;
}

function stringLiteral(node: Node | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? node.quasis[0]?.value.raw;
  }
  return undefined;
}

function getObjectProp(obj: ObjectExpression, name: string): Node | undefined {
  for (const property of obj.properties) {
    if (property.type === "ObjectProperty" && propName(property.key) === name) {
      return property.value;
    }
  }
  return undefined;
}

function calleeName(node: Node): string | undefined {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && node.property.type === "Identifier") {
    return node.property.name;
  }
  return undefined;
}

function jsxTagName(node: Node): string | undefined {
  if (node.type === "JSXIdentifier") return node.name;
  if (node.type === "JSXMemberExpression") return node.property.name;
  return undefined;
}

function jsxString(attr: JSXAttribute): string | undefined {
  if (!attr.value) return undefined;
  if (attr.value.type === "StringLiteral") return attr.value.value;
  if (attr.value.type === "JSXExpressionContainer") return stringLiteral(attr.value.expression);
  return undefined;
}

function lineOf(node: Node): number {
  return node.loc?.start.line ?? 1;
}

function walkSourceFiles(dir: string, files: string[] = []): string[] {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const filePath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!["node_modules", "dist", "build", "coverage"].includes(entry.name)) {
        walkSourceFiles(filePath, files);
      }
      continue;
    }
    if (sourceFilePattern.test(entry.name) && !ignoredSourcePattern.test(filePath)) {
      files.push(filePath);
    }
  }
  return files;
}

function containsSourceMessageTrigger(source: string): boolean {
  return sourceMessageTriggerTokens.some((token) => source.includes(token));
}

function collectMessageRefsFromSource(contents: string, file: string): SourceMessageRef[] {
  const refs = new Map<string, SourceMessageRef>();
  const sourceText = (node: Node) => contents.slice(node.start ?? 0, node.end ?? 0);

  const add = (id: string | undefined, node: Node, defaultMessage?: string) => {
    if (!id?.includes(".")) return;
    const line = lineOf(node);
    const key = `${id}:${line}`;
    refs.set(key, {
      id,
      file: path.relative(repoRoot, file),
      line,
      defaultMessage: defaultMessage ?? refs.get(key)?.defaultMessage,
    });
  };

  /**
   * `formatMessage({ id: cond ? "a" : "b" })` used to hide both ids from this scan,
   * so a stale id in either branch rendered its English defaultMessage in every
   * locale with nothing failing. Following the branches puts them back in scope;
   * genuinely dynamic template ids stay covered by knownDynamicMessageIds.
   *
   * A fallback written as the same ternary (`defaultMessage: cond ? "A" : "B"`) pairs
   * branch by branch. Any other fallback beside a ternary id stays unpaired.
   */
  const literalPairs = (
    id: Node | undefined,
    fallback: Node | undefined
  ): Array<{ id: string; defaultMessage?: string }> => {
    if (!id) return [];
    const direct = stringLiteral(id);
    if (direct !== undefined) return [{ id: direct, defaultMessage: stringLiteral(fallback) }];
    if (id.type !== "ConditionalExpression") return [];
    const pairedFallback =
      fallback?.type === "ConditionalExpression" &&
      sourceText(fallback.test) === sourceText(id.test)
        ? fallback
        : undefined;
    return [
      ...literalPairs(id.consequent, pairedFallback?.consequent),
      ...literalPairs(id.alternate, pairedFallback?.alternate),
    ];
  };

  const addAll = (id: Node | undefined, fallback: Node | undefined, anchor: Node) => {
    for (const pair of literalPairs(id, fallback)) add(pair.id, id ?? anchor, pair.defaultMessage);
  };

  const source = parse(contents, {
    sourceFilename: file,
    sourceType: "unambiguous",
    plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
  });

  traverse(source, {
    CallExpression(path) {
      const name = calleeName(path.node.callee);
      const firstArg = path.node.arguments[0];
      if (
        (name === "formatMessage" || name === "defineMessage") &&
        firstArg?.type === "ObjectExpression"
      ) {
        addAll(getObjectProp(firstArg, "id"), getObjectProp(firstArg, "defaultMessage"), firstArg);
      }
      if (name === "defineMessages" && firstArg?.type === "ObjectExpression") {
        for (const property of firstArg.properties) {
          if (property.type !== "ObjectProperty" || property.value.type !== "ObjectExpression") {
            continue;
          }
          const id = getObjectProp(property.value, "id");
          const fallback = getObjectProp(property.value, "defaultMessage");
          add(stringLiteral(id), id ?? property.value, stringLiteral(fallback));
        }
      }
    },
    ObjectExpression(path) {
      const id = getObjectProp(path.node, "id");
      const fallback = getObjectProp(path.node, "defaultMessage");
      if (stringLiteral(id) && fallback) {
        add(stringLiteral(id), id ?? path.node, stringLiteral(fallback));
      }

      for (const property of path.node.properties) {
        if (property.type !== "ObjectProperty") continue;
        const name = propName(property.key);
        if (name && descriptorIdPropNames.has(name)) {
          add(stringLiteral(property.value), property);
        }
      }
    },
    JSXOpeningElement(path) {
      if (jsxTagName(path.node.name) !== "FormattedMessage") return;
      const attributes = new Map<string, JSXAttribute>();
      for (const attribute of path.node.attributes) {
        if (attribute.type === "JSXAttribute" && attribute.name.type === "JSXIdentifier") {
          attributes.set(attribute.name.name, attribute);
        }
      }
      const id = attributes.get("id");
      const fallback = attributes.get("defaultMessage");
      if (id) add(jsxString(id), id, fallback ? jsxString(fallback) : undefined);
    },
  });

  return [...refs.values()];
}

function collectSourceMessageRefs(): SourceMessageRef[] {
  return sourceRoots
    .flatMap((root) => walkSourceFiles(root))
    .flatMap((file) => {
      const contents = fs.readFileSync(file, "utf8");
      return containsSourceMessageTrigger(contents)
        ? collectMessageRefsFromSource(contents, file)
        : [];
    })
    .sort((a, b) => a.id.localeCompare(b.id) || a.file.localeCompare(b.file));
}

let sourceMessageRefsCache: SourceMessageRef[] | undefined;

/** Parsing every source file takes seconds, so the tests that read the scan share one pass. */
function sourceMessageRefs(): SourceMessageRef[] {
  sourceMessageRefsCache ??= collectSourceMessageRefs();
  return sourceMessageRefsCache;
}

function getSuspiciousEnglishFallbacks(locale: string, catalog: LocaleCatalog) {
  return Object.entries(en as LocaleCatalog)
    .filter(([key, value]) => {
      const hasLetters = /[A-Za-z]/.test(value);
      return (
        catalog[key] === value &&
        hasLetters &&
        !isAllowedIdenticalLocalizedValue(locale, key, value)
      );
    })
    .map(([key, value]) => `${locale}:${key} -> ${value}`);
}

/**
 * Translation coverage tests to ensure all locales have parity with English.
 *
 * These tests verify:
 * 1. Key parity — all keys in en.json exist in es.json and pt.json
 * 2. No extra keys — no keys in es.json or pt.json that don't exist in en.json
 * 3. No empty values — all translated values are non-empty strings
 */
describe("i18n locale coverage", () => {
  const enKeys = Object.keys(en).sort();
  const esKeys = Object.keys(es).sort();
  const ptKeys = Object.keys(pt).sort();

  describe("Spanish (es) coverage", () => {
    it("should have all English keys", () => {
      const missingKeys = enKeys.filter((key) => !esKeys.includes(key));
      expect(missingKeys, `Missing keys in es.json: ${missingKeys.join(", ")}`).toHaveLength(0);
    });

    it("should not have extra keys beyond English", () => {
      const extraKeys = esKeys.filter((key) => !enKeys.includes(key));
      expect(extraKeys, `Extra keys in es.json: ${extraKeys.join(", ")}`).toHaveLength(0);
    });

    it("should not have empty translation values", () => {
      const emptyKeys = Object.entries(es)
        .filter(([, value]) => typeof value === "string" && value.trim() === "")
        .map(([key]) => key);
      expect(emptyKeys, `Empty values in es.json: ${emptyKeys.join(", ")}`).toHaveLength(0);
    });
  });

  describe("Portuguese (pt) coverage", () => {
    it("should have all English keys", () => {
      const missingKeys = enKeys.filter((key) => !ptKeys.includes(key));
      expect(missingKeys, `Missing keys in pt.json: ${missingKeys.join(", ")}`).toHaveLength(0);
    });

    it("should not have extra keys beyond English", () => {
      const extraKeys = ptKeys.filter((key) => !enKeys.includes(key));
      expect(extraKeys, `Extra keys in pt.json: ${extraKeys.join(", ")}`).toHaveLength(0);
    });

    it("should not have empty translation values", () => {
      const emptyKeys = Object.entries(pt)
        .filter(([, value]) => typeof value === "string" && value.trim() === "")
        .map(([key]) => key);
      expect(emptyKeys, `Empty values in pt.json: ${emptyKeys.join(", ")}`).toHaveLength(0);
    });
  });

  describe("English (en) baseline", () => {
    it("should not have empty translation values", () => {
      const emptyKeys = Object.entries(en)
        .filter(([, value]) => typeof value === "string" && value.trim() === "")
        .map(([key]) => key);
      expect(emptyKeys, `Empty values in en.json: ${emptyKeys.join(", ")}`).toHaveLength(0);
    });

    it("should have a reasonable number of keys", () => {
      // Sanity check — if key count drops significantly, something is wrong
      expect(enKeys.length).toBeGreaterThan(400);
    });
  });

  describe("Key count parity", () => {
    it("should have equal key counts across all locales", () => {
      expect(esKeys.length).toBe(enKeys.length);
      expect(ptKeys.length).toBe(enKeys.length);
    });
  });

  describe("Source usage coverage", () => {
    it("recognizes every direct source message form before parsing", () => {
      const directForms = [
        'intl.formatMessage({ id: "app.direct.format" })',
        'defineMessage({ id: "app.direct.define" })',
        'defineMessages({ direct: { id: "app.direct.group" } })',
        'const descriptor = { id: "app.direct.descriptor", defaultMessage: "Direct" }',
        'const config = { titleId: "app.direct.title" }',
        '<FormattedMessage id="app.direct.component" />',
      ];

      expect(directForms.every(containsSourceMessageTrigger)).toBe(true);
    });

    it("should include every source message id — including ternary branches — in all locales", () => {
      const refs = sourceMessageRefs();
      const catalogs: Record<string, LocaleCatalog> = { en, es, pt };
      const missing = refs.flatMap((ref) =>
        Object.entries(catalogs)
          .filter(([, catalog]) => !(ref.id in catalog))
          .map(([locale]) => `${locale}:${ref.id} at ${ref.file}:${ref.line}`)
      );

      expect(missing, `Missing source message ids:\n${missing.join("\n")}`).toHaveLength(0);
      // The first caller parses every Client, Admin and Shared source file for message ids (the
      // result is cached for the rest), which takes 10 s on a quiet machine and 50 to 140 s while
      // parallel sessions' gates share the CPU; the limit allows for that and still stops a hang.
    }, 180_000);

    it("pairs each literal id with its literal defaultMessage in every message form", () => {
      const fixture = `
        intl.formatMessage({ id: "app.fixture.format", defaultMessage: "Format" });
        defineMessage({ id: "app.fixture.define", defaultMessage: \`Define\` });
        defineMessages({ grouped: { id: "app.fixture.group", defaultMessage: "Group" } });
        const descriptor = { id: "app.fixture.descriptor", defaultMessage: "Descriptor" };
        intl.formatMessage({
          id: ready ? "app.fixture.ready" : "app.fixture.waiting",
          defaultMessage: ready ? "Ready" : "Waiting",
        });
        intl.formatMessage({
          id: ready ? "app.fixture.left" : "app.fixture.right",
          defaultMessage: other ? "Left" : "Right",
        });
        intl.formatMessage({ id: "app.fixture.computed", defaultMessage: computedLabel });
        const element = <FormattedMessage id="app.fixture.component" defaultMessage="Component" />;
      `;
      const file = path.join(repoRoot, "packages/client/src/Fixture.tsx");
      const pairs = collectMessageRefsFromSource(fixture, file)
        .map((ref) => [ref.id, ref.defaultMessage])
        .sort(([a], [b]) => String(a).localeCompare(String(b)));

      expect(pairs).toStrictEqual([
        ["app.fixture.component", "Component"],
        // Nothing ties a computed fallback, or one on a different condition, to one id.
        ["app.fixture.computed", undefined],
        ["app.fixture.define", "Define"],
        ["app.fixture.descriptor", "Descriptor"],
        ["app.fixture.format", "Format"],
        ["app.fixture.group", "Group"],
        ["app.fixture.left", undefined],
        ["app.fixture.ready", "Ready"],
        ["app.fixture.right", undefined],
        ["app.fixture.waiting", "Waiting"],
      ]);
    });

    it("should keep every literal defaultMessage equal to its en.json value", () => {
      // View tests often render without a message bundle, so they read the fallback. When it
      // drifts from en.json, a missing bundle shows retired copy and those tests pass on it.
      const catalog = en as LocaleCatalog;
      const drift = sourceMessageRefs()
        .filter(
          (ref) =>
            ref.defaultMessage !== undefined &&
            ref.id in catalog &&
            catalog[ref.id] !== ref.defaultMessage
        )
        .map(
          (ref) =>
            `${ref.id} at ${ref.file}:${ref.line}\n` +
            `  defaultMessage: ${JSON.stringify(ref.defaultMessage)}\n` +
            `  en.json:        ${JSON.stringify(catalog[ref.id])}`
        );

      expect(drift, `defaultMessage drifted from en.json:\n${drift.join("\n")}`).toHaveLength(0);
    }, 180_000);

    it("should include known dynamic message id families in all locales", () => {
      const catalogs: Record<string, LocaleCatalog> = { en, es, pt };
      const missing = knownDynamicMessageIds.flatMap((id) =>
        Object.entries(catalogs)
          .filter(([, catalog]) => !(id in catalog))
          .map(([locale]) => `${locale}:${id}`)
      );

      expect(missing, `Missing dynamic message ids:\n${missing.join("\n")}`).toHaveLength(0);
    });
  });

  describe("Localized value quality", () => {
    it("should not leave Spanish or Portuguese multi-word strings identical to English", () => {
      const suspicious = [
        ...getSuspiciousEnglishFallbacks("es", es),
        ...getSuspiciousEnglishFallbacks("pt", pt),
      ];

      expect(
        suspicious,
        `Likely English fallbacks in localized catalogs:\n${suspicious.join("\n")}`
      ).toHaveLength(0);
    });

    // Endowment is provisión and provisão across the product (#1026, 5 Oct 2026). Two days
    // later a polish commit brought "dotación" back on /fund and Home, and nothing caught it.
    it("should say provisión and provisão for endowment, never dotación or dotação", () => {
      const strays = Object.entries({ ...prefixKeys("es", es), ...prefixKeys("pt", pt) })
        .filter(([, value]) => /dotaci[oó]n|dotaç[aã]o/i.test(value))
        .map(([key]) => key);

      expect(strays, `Use provisión / provisão instead:\n${strays.join("\n")}`).toEqual([]);
    });

    // Promise is promesa and promessa on every surface (18 Oct 2026). Compromiso and compromisso
    // stay right where English still says commitment, so each message is held to its English
    // source instead of banning a word.
    it("should say promesa and promessa wherever English says promise", () => {
      const icuArguments = /\{\s*\w+\s*[,}]/g;
      const promise = /\bpromis(?:e|es|ed|ing)\b/i;
      const localized = [
        { locale: "es", catalog: es as LocaleCatalog, word: /\bprome(?:sa|t)/i },
        { locale: "pt", catalog: pt as LocaleCatalog, word: /\bprome(?:ssa|t)/i },
      ];
      const promised = Object.entries(en as LocaleCatalog).filter(([, value]) =>
        promise.test(value.replace(icuArguments, " "))
      );
      const strays = promised.flatMap(([key]) =>
        localized
          .filter(
            ({ catalog, word }) => !word.test((catalog[key] ?? "").replace(icuArguments, " "))
          )
          .map(({ locale }) => `${locale}:${key}`)
      );

      expect(promised.length).toBeGreaterThan(100);
      expect(strays, `Use promesa / promessa (or prometer):\n${strays.join("\n")}`).toEqual([]);
    });

    it("formats app.treasury.eventsCount singular and plural across en, es, and pt", () => {
      const locales: Array<[string, LocaleCatalog, string, string]> = [
        ["en", en, "1 event", "4 events"],
        ["es", es, "1 evento", "4 eventos"],
        ["pt", pt, "1 evento", "4 eventos"],
      ];
      for (const [locale, messages, singular, plural] of locales) {
        const errors: string[] = [];
        const intl = createIntl(
          { locale, messages, onError: (error) => errors.push(error.message) },
          createIntlCache()
        );
        expect(intl.formatMessage({ id: "app.treasury.eventsCount" }, { count: 1 })).toBe(singular);
        expect(intl.formatMessage({ id: "app.treasury.eventsCount" }, { count: 4 })).toBe(plural);
        expect(errors).toEqual([]);
      }
    });
  });
});

function prefixKeys(locale: string, catalog: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(catalog).map(([key, value]) => [`${locale}:${key}`, value])
  );
}
