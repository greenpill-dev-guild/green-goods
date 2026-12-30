/** @vitest-environment happy-dom */
import enMessages from "@green-goods/shared/i18n/en.json";
import esMessages from "@green-goods/shared/i18n/es.json";
import ptMessages from "@green-goods/shared/i18n/pt.json";
import type { ResourceView } from "@green-goods/shared/modules/agent-reporting";
import { render, screen } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { describe, expect, it } from "vitest";
import { PublicationSummary } from "../../views/Public/AgentReporting/PublicationSummary";

const CATALOGUES = { en: enMessages, es: esMessages, pt: ptMessages };
type Locale = keyof typeof CATALOGUES;

const report: ResourceView = {
  ok: true,
  kind: "draft",
  resourceId: "draft-test",
  revision: 1,
  state: "publishing",
  gardenLabel: "Aiyeloja Family Garden",
  title: "Watered seedlings",
  lines: [
    { field: "activity", label: "Activity", value: "Tree planting" },
    { field: "timeSpent", label: "Time spent", value: "3 h" },
    { field: "description", label: "Description", value: "Watered twelve seedlings" },
    { label: "Seedlings planted", value: "12" },
  ],
  evidence: [],
  summaryDigest: null,
  operation: null,
};
const decision: ResourceView = {
  ...report,
  kind: "review",
  lines: [
    { field: "work", label: "Work", value: "0x12" },
    { field: "gardener", label: "Gardener", value: "0x34" },
    { field: "decision", label: "Decision", value: "Approve", answer: "approve" },
    { field: "confidence", label: "Confidence", value: "High", answer: "confidenceHigh" },
    { field: "feedback", label: "Feedback", value: "Well documented" },
    { field: "method", label: "Method", value: "Human review", answer: "humanReview" },
  ],
};

const page = (locale: Locale, resource: ResourceView) => (
  <IntlProvider locale={locale} messages={CATALOGUES[locale]}>
    <PublicationSummary resource={resource} />
  </IntlProvider>
);
const expectShown = (texts: string[]) => {
  for (const text of texts) expect(screen.getByText(text)).toBeInTheDocument();
};
const expectAbsent = (texts: string[]) => {
  for (const text of texts) expect(screen.queryByText(text)).not.toBeInTheDocument();
};

const REPORT_LABELS = {
  en: ["Activity", "Time spent", "Description"],
  es: ["Actividad", "Tiempo dedicado", "Descripción"],
  pt: ["Atividade", "Tempo dedicado", "Descrição"],
};
const DECISION_WORDS = {
  en: ["Work", "Gardener", "Decision", "Approve", "Confidence", "High", "Feedback", "Human review"],
  es: [
    ...["Trabajo", "Jardinero", "Decisión", "Aprobar", "Confianza", "Alta"],
    ...["Comentarios", "Método", "Revisión humana"],
  ],
  pt: [
    ...["Trabalho", "Jardineiro", "Decisão", "Aprovar", "Confiança", "Alta"],
    ...["Comentário", "Método", "Revisão humana"],
  ],
};

describe("publication summary language", () => {
  it.each(["es", "pt"] as const)("names a report's lines in the page's language: %s", (locale) => {
    render(page(locale, report));
    expectShown(REPORT_LABELS[locale]);
    expectAbsent(REPORT_LABELS.en);
    // What the gardener wrote and the activity's own question are shown as written.
    expectShown(["Watered twelve seedlings", "Seedlings planted"]);
  });

  it.each([
    "es",
    "pt",
  ] as const)("names a decision's lines and fixed answers in the page's language: %s", (locale) => {
    render(page(locale, decision));
    expectShown(DECISION_WORDS[locale]);
    expectAbsent(DECISION_WORDS.en);
    expectShown(["Well documented"]);
  });

  it("changes the labels when the page's language changes", () => {
    const { rerender } = render(page("en", report));
    expectShown(REPORT_LABELS.en);
    rerender(page("es", report));
    expectShown(REPORT_LABELS.es);
    expectAbsent(REPORT_LABELS.en);
    rerender(page("pt", report));
    expectShown(REPORT_LABELS.pt);
    expectAbsent(["Actividad", "Tiempo dedicado", "Descripción"]);
  });

  it("shows the words an older Agent sent when a line carries no code", () => {
    render(page("es", { ...report, lines: [{ label: "Activity", value: "Tree planting" }] }));
    expectShown(["Activity", "Tree planting"]);
  });
});
