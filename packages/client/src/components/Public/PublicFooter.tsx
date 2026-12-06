import { NativeSelect } from "@green-goods/shared/components/Form/ControlPrimitives";
import { type Locale, supportedLanguages, useApp } from "@green-goods/shared/providers/App";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { RiArrowDownSLine, RiGlobalLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";

interface FooterLink {
  href: string;
  labelId: string;
  defaultLabel: string;
}

// Site navigation belongs in the header. The footer keeps the project's outside
// homes, each in a new tab, and below them the site's own privacy, contact and
// terms pages.
const OUTSIDE_LINKS: readonly FooterLink[] = [
  {
    href: "https://x.com/greengoodsapp",
    labelId: "public.footer.twitter",
    defaultLabel: "Twitter",
  },
  {
    href: "https://www.linkedin.com/company/greengoodsapp/",
    labelId: "public.footer.linkedin",
    defaultLabel: "LinkedIn",
  },
  {
    href: "https://github.com/greenpill-dev-guild/green-goods",
    labelId: "public.footer.github",
    defaultLabel: "GitHub",
  },
  { href: "https://docs.greengoods.app", labelId: "public.footer.docs", defaultLabel: "Docs" },
];

const SITE_LINKS: readonly FooterLink[] = [
  { href: "/privacy", labelId: "public.footer.privacy", defaultLabel: "Privacy" },
  { href: "/contact", labelId: "public.footer.contact", defaultLabel: "Contact" },
  { href: "/terms", labelId: "public.footer.terms", defaultLabel: "Terms of Use" },
];

const LINK_ROW_CLASS_NAME = "flex flex-wrap items-center gap-x-5 sm:justify-end";

export type PublicFooterVariant = "default" | "soil";

interface PublicFooterProps {
  variant?: PublicFooterVariant;
}

/**
 * PublicFooter — compact utility footer for every public-browser page.
 *
 * A wordmark, the provenance line, and two right-aligned rows of links:
 * Twitter, LinkedIn, GitHub and Docs, then Privacy, Contact and Terms of Use,
 * with the site's language at the end of that second row (PRD-1041), so the
 * language adds no row of its own. The App provider keeps the choice, so it
 * holds on every public page and the next visit.
 * On a phone everything stacks: the wordmark with the language beside it, the
 * two link rows at a finger's height, and the provenance line last so it
 * always ends the page. Schedule-a-Call lives in `PublicGetInTouch` above the
 * footer; the footer stays quiet.
 *
 * Variants:
 * - `default` — light surface, used on Home.
 * - `soil` — deep warm-brown surface (`--neutral-900`), used on sub-pages so
 *   the page lands "in the soil" at the bottom.
 */
export function PublicFooter({ variant = "default" }: PublicFooterProps) {
  const { formatMessage } = useIntl();
  const currentYear = new Date().getFullYear();

  const isSoil = variant === "soil";
  const linkClassName = cn(
    // A finger's height on a phone; from 640px the rows sit at their text height.
    "inline-flex min-h-11 items-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 sm:min-h-0",
    isSoil
      ? "text-static-white/85 hover:text-static-white focus-visible:ring-static-white/60 focus-visible:ring-offset-[rgb(var(--editorial-deep-rgb))]"
      : "text-text-sub-600 hover:text-primary-action-hover focus-visible:ring-primary-action focus-visible:ring-offset-bg-weak-50"
  );

  const renderLink = ({ href, labelId, defaultLabel }: FooterLink) => {
    const label = formatMessage({ id: labelId, defaultMessage: defaultLabel });
    return (
      <li key={href}>
        {href.startsWith("/") ? (
          <Link to={href} viewTransition className={linkClassName}>
            {label}
          </Link>
        ) : (
          <a href={href} target="_blank" rel="noreferrer noopener" className={linkClassName}>
            {label}
          </a>
        )}
      </li>
    );
  };

  return (
    <footer
      // The root reads the variant to match its ground past the page's foot (index.css).
      data-footer-variant={variant}
      className={cn(
        "@container mt-auto border-t px-6 pt-4 pb-6 sm:px-10 sm:py-6",
        isSoil ? "border-static-white/10 bg-editorial-deep" : "border-stroke-soft-200 bg-bg-weak-50"
      )}
    >
      <div className="relative mx-auto grid max-w-7xl grid-cols-1 gap-4 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-x-8 @min-[70rem]:grid-cols-[1fr_auto_1fr]">
        <Link
          to="/"
          viewTransition
          className={cn(
            "inline-flex min-h-11 items-center justify-self-start whitespace-nowrap font-serif text-base font-medium tracking-[-0.01em] sm:min-h-0 sm:text-xl",
            isSoil ? "text-static-white" : "text-text-strong-950"
          )}
        >
          {formatMessage({
            id: "public.footer.wordmark",
            defaultMessage: "Green Goods",
          })}
        </Link>

        <nav
          className={cn(
            "flex flex-col text-[13px] tracking-[0.02em] sm:col-start-2 sm:row-start-1 sm:items-end sm:gap-y-2 sm:justify-self-end sm:text-xs @min-[70rem]:col-start-3",
            isSoil ? "text-static-white/72" : "text-text-sub-600"
          )}
          aria-label={formatMessage({
            id: "public.footer.navLabel",
            defaultMessage: "Footer links",
          })}
        >
          <ul className={LINK_ROW_CLASS_NAME}>{OUTSIDE_LINKS.map(renderLink)}</ul>
          <div className="flex flex-wrap items-center gap-x-5 sm:justify-end">
            <ul className={LINK_ROW_CLASS_NAME}>{SITE_LINKS.map(renderLink)}</ul>
            <span aria-hidden="true" className="hidden h-3 w-px bg-current opacity-30 sm:block" />
            <LanguageSelect isSoil={isSoil} />
          </div>
        </nav>

        {/* Last in the page order, so on a phone the provenance line ends the footer. Wider
            footers place it in the grid, and the widest sets it on two balanced lines between
            the wordmark and the links. */}
        <p
          className={cn(
            "border-t pt-4 text-[13px] leading-normal tracking-[0.02em] sm:col-span-2 sm:row-start-2 sm:border-t-0 sm:pt-0 sm:text-sm @min-[70rem]:col-span-1 @min-[70rem]:col-start-2 @min-[70rem]:row-start-1 @min-[70rem]:max-w-[20rem] @min-[70rem]:justify-self-center @min-[70rem]:text-balance @min-[70rem]:text-center",
            isSoil
              ? "border-static-white/10 text-static-white/72"
              : "border-stroke-soft-200 text-text-sub-600"
          )}
        >
          {formatMessage(
            {
              id: "public.footer.legal",
              defaultMessage:
                "© {year} Green Goods. A living public record, rooted in regenerative work.",
            },
            { year: currentYear }
          )}
        </p>
      </div>
    </footer>
  );
}

/** Language names in their own words, so a visitor finds theirs whatever is on screen. */
function ownName(locale: Locale): string {
  const name = new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale;
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

/**
 * The site's language, as the installed app's settings choose it. It shows the language on
 * screen (`useIntl().locale`) and offers every language the product ships.
 *
 * It reads as one more footer link: a globe, the language in its own words, and a chevron.
 * The native select lies over those, unseen, so the phone's own picker opens and the control
 * keeps its name and keyboard. It is a finger's height tall without adding to the row, and
 * 16px, so tapping it never zooms the page (DL-030). On a phone it sits beside the wordmark.
 */
function LanguageSelect({ isSoil }: { isSoil: boolean }) {
  const { formatMessage, locale } = useIntl();
  const { switchLanguage } = useApp();
  return (
    <span
      className={cn(
        "absolute top-0 right-0 inline-flex h-11 items-center gap-2 font-sans text-base tracking-normal transition-colors has-[select:focus-visible]:ring-2 has-[select:focus-visible]:ring-offset-2 sm:relative sm:h-auto sm:gap-1.5 sm:text-xs sm:tracking-[0.02em]",
        isSoil
          ? "text-static-white/85 hover:text-static-white has-[select:focus-visible]:ring-static-white/60 has-[select:focus-visible]:ring-offset-[rgb(var(--editorial-deep-rgb))]"
          : "text-text-strong-950 hover:text-primary-action-hover has-[select:focus-visible]:ring-primary-action has-[select:focus-visible]:ring-offset-bg-weak-50"
      )}
    >
      <RiGlobalLine aria-hidden="true" className="size-4 sm:size-3.5" />
      <span aria-hidden="true">{ownName(locale as Locale)}</span>
      <RiArrowDownSLine aria-hidden="true" className="size-4 sm:size-3.5" />
      <NativeSelect
        surface="editorial"
        aria-label={formatMessage({ id: "public.footer.language", defaultMessage: "Language" })}
        value={locale}
        onChange={(event) => switchLanguage(event.target.value as Locale)}
        // A finger-tall box on a phone; from 640px exactly the control's box, so it never reaches the row above.
        className="absolute inset-x-0 top-1/2 w-full -translate-y-1/2 cursor-pointer font-sans text-base opacity-0 sm:inset-y-0 sm:top-0 sm:h-full sm:min-h-0 sm:translate-y-0 sm:py-0"
      >
        {supportedLanguages.map((option) => (
          <option key={option} value={option} lang={option}>
            {ownName(option)}
          </option>
        ))}
      </NativeSelect>
    </span>
  );
}
