import type { Action } from "@green-goods/shared/types/domain";
import enMessages from "@green-goods/shared/i18n/en";
import esMessages from "@green-goods/shared/i18n/es.json";
import ptMessages from "@green-goods/shared/i18n/pt.json";
import type { IntlShape } from "react-intl";
import { describe, expect, it } from "vitest";
import actionsConfig from "../../../../contracts/config/actions.json";
import {
  localizeActionForDisplay,
  localizeWorkActivityTitle,
} from "@/components/Action/actionDisplay";

function createIntl(locale: "en" | "es" | "pt", messages: Record<string, string>) {
  const formatMessage = ((descriptor: { id: string; defaultMessage?: string }) =>
    messages[descriptor.id] ??
    descriptor.defaultMessage ??
    descriptor.id) as IntlShape["formatMessage"];
  return { locale, formatMessage };
}

const canonicalActions = actionsConfig.actions as unknown as Action[];

describe("actionDisplay", () => {
  it("localizes every deployed canonical action title and description", () => {
    expect(canonicalActions).toHaveLength(23);

    for (const action of canonicalActions) {
      const spanish = localizeActionForDisplay(action, createIntl("es", esMessages));
      const portuguese = localizeActionForDisplay(action, createIntl("pt", ptMessages));

      expect(spanish.title, `${action.slug} Spanish title`).not.toBe(action.title);
      expect(spanish.description, `${action.slug} Spanish description`).not.toBe(
        action.description
      );
      expect(portuguese.title, `${action.slug} Portuguese title`).not.toBe(action.title);
      expect(portuguese.description, `${action.slug} Portuguese description`).not.toBe(
        action.description
      );
    }
  });

  it("shows the bucket drop-off by its own name, without the picker's quick-log hint", () => {
    const action = {
      ...canonicalActions[0],
      slug: "waste.bucket_dropoff",
      title: "Food Scrap Drop-Off",
    };

    expect(localizeActionForDisplay(action, createIntl("en", enMessages)).title).toBe(action.title);
    expect(localizeActionForDisplay(action, createIntl("es", esMessages)).title).toBe(
      "Entrega de residuos orgánicos"
    );
    expect(localizeActionForDisplay(action, createIntl("pt", ptMessages)).title).toBe(
      "Entrega de resíduos orgânicos"
    );
  });

  it("preserves custom copy even when an action reuses a canonical slug", () => {
    const source = canonicalActions[0];
    const custom = {
      ...source,
      title: "Community-owned solar readiness",
      description: "A custom description written by this garden.",
    };

    const display = localizeActionForDisplay(custom, createIntl("pt", ptMessages));

    expect(display.title).toBe(custom.title);
    expect(display.description).toBe(custom.description);
  });

  it("prefers reviewed per-action translations over canonical fallbacks", () => {
    const source = canonicalActions[0];
    const reviewed: Action = {
      ...source,
      inputs: [],
      translations: {
        pt: {
          status: "reviewed",
          data: {
            title: "Prontidão solar da comunidade",
            description: "Descrição revisada pela comunidade.",
          },
        },
      },
    };

    const display = localizeActionForDisplay(reviewed, createIntl("pt", ptMessages));

    expect(display.title).toBe("Prontidão solar da comunidade");
    expect(display.description).toBe("Descrição revisada pela comunidade.");
  });
});

describe("Work activity identity", () => {
  it("distinguishes built-in, custom, and unresolved actions sharing a title", () => {
    const canonical = canonicalActions.find((action) => action.slug === "agro.harvest_yield")!;
    const custom = { ...canonical, slug: "custom.harvest", inputs: [] };
    const intl = createIntl("pt", ptMessages);
    expect(localizeWorkActivityTitle(canonical.title, canonical, intl)).toBe(
      "Registro de colheita"
    );
    expect(localizeWorkActivityTitle(canonical.title, custom, intl)).toBe(canonical.title);
    expect(localizeWorkActivityTitle(canonical.title, undefined, intl)).toBe(canonical.title);
    expect(localizeWorkActivityTitle("Our own report", canonical, intl)).toBe("Our own report");
    const placeholder = ptMessages["app.admin.work.untitledWork"];
    expect(localizeWorkActivityTitle(placeholder, canonical, intl, true)).toBe(
      "Registro de colheita"
    );
    expect(localizeWorkActivityTitle(placeholder, canonical, intl, false)).toBe(placeholder);
    expect(localizeWorkActivityTitle(placeholder, undefined, intl, true)).toBe(placeholder);
    const reviewed: Action = {
      ...custom,
      translations: { pt: { status: "reviewed", data: { title: "Nossa colheita" } } },
    };
    expect(localizeWorkActivityTitle(canonical.title, reviewed, intl)).toBe("Nossa colheita");
  });
});
