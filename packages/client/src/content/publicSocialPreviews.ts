export const PUBLIC_SOCIAL_PREVIEW_ORIGIN = "https://www.greengoods.app";

export const PUBLIC_SOCIAL_PREVIEW_ROUTE_KEYS = [
  "home",
  "fund",
  "impact",
  "actions",
  "gardens",
  "cookies",
  "glossary",
  "strategy",
  "contact",
] as const;

export type PublicSocialPreviewRouteKey = (typeof PUBLIC_SOCIAL_PREVIEW_ROUTE_KEYS)[number];

export interface PublicSocialPreview {
  key: PublicSocialPreviewRouteKey;
  path: string;
  title: string;
  description: string;
  cardTitle: string;
  cardTitleAccent?: string;
  cardTitleLines?: readonly string[];
  cardLede: string;
  cardLedeLines?: readonly string[];
  heroImagePath: string;
  socialImagePath: string;
  socialImageAlt: string;
  canonicalUrl: string;
  socialImageUrl: string;
}

interface PublicSocialPreviewInput {
  path: string;
  title: string;
  description: string;
  cardTitle: string;
  cardTitleAccent?: string;
  cardTitleLines?: readonly string[];
  cardLede: string;
  cardLedeLines?: readonly string[];
  heroImagePath: string;
  socialImagePath?: string;
  socialImageAlt: string;
}

function absoluteUrl(path: string): string {
  return `${PUBLIC_SOCIAL_PREVIEW_ORIGIN}${path}`;
}

function definePreview(
  key: PublicSocialPreviewRouteKey,
  input: PublicSocialPreviewInput
): PublicSocialPreview {
  const socialImagePath = input.socialImagePath ?? `/social/${key}.png`;

  return {
    key,
    ...input,
    socialImagePath,
    canonicalUrl: absoluteUrl(input.path),
    socialImageUrl: absoluteUrl(socialImagePath),
  };
}

export const publicSocialPreviews = {
  home: definePreview("home", {
    path: "/",
    title: "Green Goods",
    description:
      "Green Goods helps communities name their needs, make promises, document and review regenerative work, and turn the record into support.",
    cardTitle: "From good intentions to green outcomes",
    cardTitleAccent: "good",
    cardLede: "Document community work, review it locally, and help fund what comes next.",
    heroImagePath: "/images/hero-home.webp",
    socialImagePath: "/social-home.png",
    socialImageAlt: "Green Goods editorial homepage social preview",
  }),
  fund: definePreview("fund", {
    path: "/fund",
    title: "Fund | Green Goods",
    description:
      "Support community-led environmental work through donations or longer-term endowments.",
    cardTitle: "A small gesture, growing over many seasons",
    cardTitleAccent: "growing",
    cardTitleLines: ["A small gesture,", "growing over", "many seasons"],
    cardLede:
      "Choose a garden whose work you want to support. Donate to its shared fund, or explore a longer-term endowment. You can read its approved submissions before contributing.",
    cardLedeLines: [
      "Choose a garden whose work you want to support.",
      "Donate to its shared fund, or explore a longer-term",
      "endowment. You can read its approved submissions",
      "before contributing.",
    ],
    heroImagePath: "/images/hero-fund.webp",
    socialImageAlt: "Green Goods Fund route social preview",
  }),
  impact: definePreview("impact", {
    path: "/impact",
    title: "Impact | Green Goods",
    description:
      "Explore work approved by garden stewards and the assessments supporting its claims.",
    cardTitle: "See how garden work becomes evidence",
    cardTitleAccent: "evidence",
    cardTitleLines: ["See how garden", "work becomes", "evidence"],
    cardLede:
      "See the work communities have documented and the evidence behind it. Local stewards review submissions; assessments record starting conditions and evidence standards.",
    cardLedeLines: [
      "See the work communities have documented and the",
      "evidence behind it. Local stewards review submissions;",
      "assessments record starting conditions and evidence",
      "standards.",
    ],
    heroImagePath: "/images/hero-impact.webp",
    socialImageAlt: "Green Goods Impact route social preview",
  }),
  actions: definePreview("actions", {
    path: "/actions",
    title: "Actions | Green Goods",
    description:
      "Browse the templates gardens use to document work across solar, agroforestry, education, and waste.",
    cardTitle: "A field guide for regenerative work",
    cardTitleAccent: "regenerative work",
    cardTitleLines: ["A field guide for", "regenerative", "work"],
    cardLede:
      "Actions are the templates gardens use to document work across solar, agroforestry, education, and waste. Each one names what to do, what to capture, and what proof comes next.",
    cardLedeLines: [
      "Actions are the templates gardens use to document",
      "work across solar, agroforestry, education, and waste.",
      "Each one names what to do, what to capture, and",
      "what proof comes next.",
    ],
    heroImagePath: "/images/hero-actions.webp",
    socialImageAlt: "Green Goods Actions route social preview",
  }),
  gardens: definePreview("gardens", {
    path: "/gardens",
    title: "Gardens | Green Goods",
    description:
      "Explore community-led projects working on land restoration, waste, education, and clean energy.",
    cardTitle: "Explore the gardens growing the public record",
    cardTitleAccent: "gardens",
    cardTitleLines: ["Explore the", "gardens growing", "the public record"],
    cardLede:
      "Explore community-led projects working on land restoration, waste, education, and clean energy. Meet the people behind each garden and discover how to support their work.",
    cardLedeLines: [
      "Explore community-led projects working on land",
      "restoration, waste, education, and clean energy.",
      "Meet the people behind each garden and discover",
      "how to support their work.",
    ],
    heroImagePath: "/images/hero-garden.webp",
    socialImageAlt: "Green Goods Gardens route social preview",
  }),
  cookies: definePreview("cookies", {
    path: "/cookies",
    title: "Cookie Jars | Green Goods",
    description:
      "Shared cookie jars hold funds for seasonal work, event rewards, and garden cohort budgets.",
    cardTitle: "Shared cookie jars for seasonal campaign work",
    cardTitleAccent: "cookie jars",
    cardTitleLines: ["Shared cookie", "jars for seasonal", "campaign work"],
    cardLede:
      "Campaign jars hold funds for seasonal work, event rewards, and garden cohort budgets. Connect a wallet to claim from jars on your allowlist, or add funds to keep the jar full.",
    cardLedeLines: [
      "Campaign jars hold funds for seasonal work, event",
      "rewards, and garden cohort budgets. Connect a",
      "wallet to claim from jars on your allowlist, or add funds",
      "to keep the jar full.",
    ],
    heroImagePath: "/images/hero-cookie.webp",
    socialImageAlt: "Green Goods Cookie Jars route social preview",
  }),
  glossary: definePreview("glossary", {
    path: "/glossary",
    title: "Glossary | Green Goods",
    description:
      "Plain-language definitions for the words you'll meet here. Click any term to read the canonical entry in the docs glossary.",
    cardTitle: "A field vocabulary",
    cardTitleAccent: "vocabulary",
    cardTitleLines: ["A field", "vocabulary"],
    cardLede:
      "Plain-language definitions for the words you'll meet here. Click any term to read the canonical entry in the docs glossary.",
    cardLedeLines: [
      "Plain-language definitions for the words you'll",
      "meet here. Click any term to read the canonical",
      "entry in the docs glossary.",
    ],
    heroImagePath: "/images/hero-home.webp",
    socialImageAlt: "Green Goods Glossary route social preview",
  }),
  strategy: definePreview("strategy", {
    path: "/strategy",
    title: "Strategy | Green Goods",
    description:
      "Our direction for October through December 2026: make Green Goods easier to use, support real delivery, and grow from what communities teach us.",
    cardTitle: "Growing with care",
    cardTitleLines: ["Growing", "with care"],
    cardLede:
      "Our direction for October through December 2026: make Green Goods easier to use, support real delivery, and grow from what communities teach us.",
    cardLedeLines: [
      "Our direction for October through December 2026:",
      "make Green Goods easier to use, support real",
      "delivery, and grow from what communities teach us.",
    ],
    heroImagePath: "/images/hero-home.webp",
    socialImageAlt: "Green Goods Strategy route social preview",
  }),
  contact: definePreview("contact", {
    path: "/contact",
    title: "Contact | Green Goods",
    description:
      "Questions, partnership ideas, or help with your information: reach the people tending Green Goods.",
    cardTitle: "A person to talk to",
    cardTitleLines: ["A person to", "talk to"],
    cardLede:
      "Questions, partnership ideas, or help with your information: reach the people tending Green Goods.",
    cardLedeLines: [
      "Questions, partnership ideas, or help with your",
      "information: reach the people tending Green Goods.",
    ],
    heroImagePath: "/images/hero-home.webp",
    socialImageAlt: "Green Goods Contact route social preview",
  }),
} as const satisfies Record<PublicSocialPreviewRouteKey, PublicSocialPreview>;
