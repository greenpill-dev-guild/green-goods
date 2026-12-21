/**
 * The email a person gets once a steward's add by email has landed, sent through Resend.
 *
 * Nothing here logs the address it writes to or the Resend key; failures carry a status only.
 */

import { APP_URL, HUB_URL } from "@green-goods/shared/config/app";
import type { MemberEmailLocale, MemberEmailRole } from "@green-goods/shared/public-contracts";
import designTokens from "@green-goods/shared/styles/design-md.generated.json";

const DEFAULT_RESEND_API_BASE_URL = "https://api.resend.com";
const DEFAULT_TIMEOUT_MS = 10_000;

// Role names complete the membership sentence, including the article in English.
const MEMBER_NOTICE_COPY = {
  en: {
    subject: "Welcome to {garden} 🌱",
    unnamedGarden: "your garden",
    membership: "You’re now part of {garden} as {role}.",
    about:
      "Green Goods is where your community shares the work it does, celebrates progress, and supports the land it cares for.",
    signIn: "Sign in with this email address to explore your garden and meet the people behind it.",
    action: "Open my garden",
    gardenerAbout:
      "Use the Green Goods App to share your work, add photos and follow your garden’s progress.",
    gardenerSignIn:
      "On your phone, install the app from the website, then sign in with this email address.",
    stewardSignIn: "Use this email address to sign in to both the Hub and the App.",
    hubGuide:
      "On a computer, open the Green Goods Hub to welcome new members and review the work gardeners submit.",
    hubAction: "Open the Hub",
    appGuide:
      "At the garden, use the Green Goods App on your phone to review work. Install it from the website.",
    appAction: "Open the App",
    closing: "Glad to have you here,",
    team: "The Green Goods team",
    footer: "If you weren’t expecting this email, you can safely ignore it.",
    owner: "an owner",
    steward: "a steward",
    evaluator: "an evaluator",
    gardener: "a gardener",
    funder: "a funder",
    community: "a community member",
  },
  es: {
    subject: "Te damos la bienvenida a {garden} 🌱",
    unnamedGarden: "tu jardín",
    membership: "Ya formas parte de {garden} como {role}.",
    about:
      "En Green Goods, tu comunidad comparte su trabajo, celebra sus avances y cuida la tierra.",
    signIn:
      "Inicia sesión con esta dirección de correo para explorar tu jardín y conocer a quienes lo cuidan.",
    action: "Abrir mi jardín",
    gardenerAbout:
      "Usa la aplicación de Green Goods para compartir tu trabajo, añadir fotos y seguir los avances de tu jardín.",
    gardenerSignIn:
      "En tu teléfono, instala la aplicación desde el sitio web e inicia sesión con esta dirección de correo.",
    stewardSignIn:
      "Usa esta dirección de correo para iniciar sesión tanto en el Hub como en la aplicación.",
    hubGuide:
      "En tu computadora, abre el Hub de Green Goods para dar la bienvenida a nuevos miembros y revisar el trabajo que envían los jardineros.",
    hubAction: "Abrir el Hub",
    appGuide:
      "Cuando estés en el jardín, puedes revisar el trabajo desde tu teléfono con la aplicación de Green Goods. Instálala desde el sitio web.",
    appAction: "Abrir la aplicación",
    closing: "Nos alegra que estés aquí.",
    team: "El equipo de Green Goods",
    footer: "Si no esperabas este correo, puedes ignorarlo.",
    owner: "propietario",
    steward: "responsable",
    evaluator: "evaluador",
    gardener: "jardinero",
    funder: "financiador",
    community: "miembro de la comunidad",
  },
  pt: {
    subject: "Boas-vindas a {garden} 🌱",
    unnamedGarden: "seu jardim",
    membership: "Agora você faz parte de {garden} como {role}.",
    about:
      "No Green Goods, sua comunidade compartilha o trabalho que faz, celebra cada conquista e cuida da terra.",
    signIn:
      "Entre com este endereço de e-mail para explorar seu jardim e conhecer quem cuida dele.",
    action: "Abrir meu jardim",
    gardenerAbout:
      "Use o aplicativo do Green Goods para compartilhar seu trabalho, adicionar fotos e acompanhar o progresso do seu jardim.",
    gardenerSignIn:
      "No celular, instale o aplicativo pelo site e entre com este endereço de e-mail.",
    stewardSignIn: "Use este endereço de e-mail para entrar no Hub e no aplicativo.",
    hubGuide:
      "No computador, abra o Hub do Green Goods para receber novos membros e revisar os trabalhos enviados pelos jardineiros.",
    hubAction: "Abrir o Hub",
    appGuide:
      "Quando estiver no jardim, use o aplicativo do Green Goods no celular para revisar os trabalhos. Instale o aplicativo pelo site.",
    appAction: "Abrir o aplicativo",
    closing: "Que bom ter você aqui!",
    team: "Equipe Green Goods",
    footer: "Se você não esperava este e-mail, pode ignorá-lo.",
    owner: "proprietário",
    steward: "responsável",
    evaluator: "avaliador",
    gardener: "jardineiro",
    funder: "financiador",
    community: "membro da comunidade",
  },
} satisfies Record<
  MemberEmailLocale,
  Record<
    | "subject"
    | "unnamedGarden"
    | "membership"
    | "about"
    | "signIn"
    | "action"
    | "gardenerAbout"
    | "gardenerSignIn"
    | "stewardSignIn"
    | "hubGuide"
    | "hubAction"
    | "appGuide"
    | "appAction"
    | "closing"
    | "team"
    | "footer"
    | MemberEmailRole,
    string
  >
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

function memberGuidance(
  copy: (typeof MEMBER_NOTICE_COPY)[MemberEmailLocale],
  role: MemberEmailRole,
  appUrl: string
) {
  switch (role) {
    case "steward":
      return {
        intro: copy.stewardSignIn,
        links: [
          { guide: copy.hubGuide, action: copy.hubAction, url: HUB_URL },
          { guide: copy.appGuide, action: copy.appAction, url: appUrl },
        ],
      };
    case "gardener":
      return {
        intro: copy.gardenerAbout,
        links: [{ guide: copy.gardenerSignIn, action: copy.appAction, url: appUrl }],
      };
    default:
      return {
        intro: copy.about,
        links: [{ guide: copy.signIn, action: copy.action, url: appUrl }],
      };
  }
}

/** The notice's subject, plain text and HTML for one person, role and locale. */
export function buildMemberNotice(
  notice: Pick<MemberEmailNotice, "gardenName" | "role" | "locale">,
  appUrl: string = APP_URL
): { subject: string; text: string; html: string } {
  const copy = MEMBER_NOTICE_COPY[notice.locale];
  const garden = notice.gardenName?.trim() || copy.unnamedGarden;
  const subject = fill(copy.subject, { garden });
  const membership = fill(copy.membership, { garden, role: copy[notice.role] });
  const { intro, links } = memberGuidance(copy, notice.role, appUrl);
  const text = [
    subject,
    membership,
    intro,
    ...links.flatMap(({ guide, action, url }) => [guide, `${action}: ${url}`]),
    `${copy.closing}\n${copy.team}`,
    copy.footer,
  ].join("\n\n");

  // Inline styles keep the message readable when a mail client strips the head.
  const { colors } = designTokens;
  const html = `<!doctype html>
<html lang="${notice.locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:${colors.neutral};color:${colors.primary};font:16px/1.5 Arial,sans-serif">
  <div style="max-width:520px;margin:0 auto;padding:32px 24px;overflow-wrap:anywhere">
    <div style="font-size:18px;font-weight:bold;color:${colors["on-tertiary"]}">
      <img src="${APP_URL}/icon-192.png" width="44" height="44" alt="" style="vertical-align:middle;border-radius:12px">
      Green Goods
    </div>
    <h1 style="font-size:28px;line-height:1.2;margin:24px 0 16px">${escapeHtml(subject)}</h1>
    <p>${escapeHtml(membership)}</p>
    <p>${escapeHtml(intro)}</p>
    ${links
      .map(
        ({ guide, action, url }) => `<p>${escapeHtml(guide)}</p>
    <a href="${escapeHtml(url)}" style="display:inline-block;background:${colors["tertiary-action"]};color:${colors["on-tertiary-action"]};padding:12px 24px;border-radius:24px;font-weight:bold;text-decoration:none">${escapeHtml(action)}</a>`
      )
      .join("\n")}
    <p style="margin:24px 0">${escapeHtml(copy.closing)}<br>${escapeHtml(copy.team)}</p>
    <p style="border-top:1px solid ${colors["secondary-inverse"]};padding-top:16px;font-size:14px;color:${colors.primary}">${escapeHtml(copy.footer)}</p>
  </div>
</body>
</html>`;
  return { subject, text, html };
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
