/**
 * The email a person gets once a steward's add by email has landed, sent through Resend.
 *
 * Nothing here logs the address it writes to or the Resend key; failures carry a status only.
 */

import { APP_URL } from "@green-goods/shared/config/app";
import type { MemberEmailLocale, MemberEmailRole } from "@green-goods/shared/public-contracts";

const DEFAULT_RESEND_API_BASE_URL = "https://api.resend.com";
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * The notice in each locale. `{garden}` is the garden's name, or `unnamedGarden` when it has none;
 * `{role}` is the role word below, written as it reads mid-sentence; `{appUrl}` is the app.
 * English role words carry their article, so "an owner" and "an evaluator" read right.
 */
const MEMBER_NOTICE_COPY = {
  en: {
    subject: "You've been added to {garden} on Green Goods",
    body: "A steward added you to {garden} as {role}. Sign in with this email at {appUrl} to see your garden. If you weren't expecting this, you can ignore this email.",
    unnamedGarden: "a garden",
    owner: "an owner",
    steward: "a steward",
    evaluator: "an evaluator",
    gardener: "a gardener",
    funder: "a funder",
    community: "a community member",
  },
  es: {
    subject: "Te agregaron a {garden} en Green Goods",
    body: "Un responsable te agregó a {garden} como {role}. Inicia sesión con este correo en {appUrl} para ver tu jardín. Si no esperabas este mensaje, puedes ignorarlo.",
    unnamedGarden: "un jardín",
    owner: "propietario",
    steward: "responsable",
    evaluator: "evaluador",
    gardener: "jardinero",
    funder: "financiador",
    community: "miembro de la comunidad",
  },
  pt: {
    subject: "Você foi adicionado a {garden} no Green Goods",
    body: "Um responsável adicionou você a {garden} como {role}. Entre com este e-mail em {appUrl} para ver seu jardim. Se você não esperava esta mensagem, pode ignorá-la.",
    unnamedGarden: "um jardim",
    owner: "proprietário",
    steward: "responsável",
    evaluator: "avaliador",
    gardener: "jardineiro",
    funder: "financiador",
    community: "membro da comunidade",
  },
} satisfies Record<
  MemberEmailLocale,
  Record<"subject" | "body" | "unnamedGarden" | MemberEmailRole, string>
>;

export type MemberEmailNotice = {
  to: string;
  gardenName: string | null;
  role: MemberEmailRole;
  locale: MemberEmailLocale;
  /** The same key for every attempt at one notice, so Resend sends it once. */
  idempotencyKey: string;
};

export interface MemberEmailNoticeSender {
  send(notice: MemberEmailNotice): Promise<void>;
}

export class MemberEmailNoticeError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "MemberEmailNoticeError";
  }
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);

/** The notice's subject, plain text and HTML for one person, role and locale. */
export function buildMemberNotice(
  notice: Pick<MemberEmailNotice, "gardenName" | "role" | "locale">,
  appUrl: string = APP_URL
): { subject: string; text: string; html: string } {
  const copy = MEMBER_NOTICE_COPY[notice.locale];
  const garden = notice.gardenName ?? copy.unnamedGarden;
  const values = { garden, role: copy[notice.role], appUrl };
  const text = fill(copy.body, values);
  const html = fill(escapeHtml(copy.body), {
    garden: escapeHtml(garden),
    role: escapeHtml(values.role),
    appUrl: `<a href="${escapeHtml(appUrl)}">${escapeHtml(appUrl)}</a>`,
  });
  return {
    subject: fill(copy.subject, values),
    text,
    html: `<!doctype html><html><body><p>${html}</p></body></html>`,
  };
}

/** Undefined without a Resend key and a sender address: the notice route then says unavailable. */
export function createResendMemberNoticeSender(config: {
  apiKey?: string;
  from?: string;
  appUrl?: string;
  apiBaseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}): MemberEmailNoticeSender | undefined {
  const apiKey = config.apiKey?.trim();
  const from = config.from?.trim();
  if (!apiKey || !from) return undefined;
  const request = config.fetch ?? fetch;
  const apiBaseUrl = (config.apiBaseUrl?.trim() || DEFAULT_RESEND_API_BASE_URL).replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async send(notice) {
      const message = buildMemberNotice(notice, config.appUrl);
      let response: Response;
      try {
        response = await request(`${apiBaseUrl}/emails`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
            "idempotency-key": notice.idempotencyKey,
          },
          body: JSON.stringify({ from, to: [notice.to], ...message }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new MemberEmailNoticeError("Resend did not answer");
      }
      if (!response.ok) {
        throw new MemberEmailNoticeError("Resend refused the notice", response.status);
      }
    },
  };
}
