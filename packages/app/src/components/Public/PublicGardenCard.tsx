import { cn } from "@green-goods/shared/utils/styles/cn";
import type { PublicGardenSummary } from "@green-goods/shared/hooks/public/usePublicGardens";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";
import { ImageWithFallback } from "@green-goods/shared/components/Display/ImageWithFallback";
import { GardenCoverFallback } from "./GardenCoverFallback";
import { PublicGardenMeta } from "./PublicGardenMeta";
import { getPublicGardenDescription } from "@/content/publicGardenNarrative";

export interface PublicGardenCardProps {
  garden: PublicGardenSummary;
  variant?: "lead" | "default";
  onImageError?: () => void;
}

/**
 * PublicGardenCard — editorial Garden card. `lead` fills more vertical space
 * for the homepage lead-plus-two layout and the Gardens explorer's first row.
 *
 * The dialect prefers rules over chrome, so the card has no border, no rounded
 * corners, and no shadow. Hover scales the image gently and underlines the
 * link affordance — restraint over flash.
 */
export function PublicGardenCard({
  garden,
  variant = "default",
  onImageError,
}: PublicGardenCardProps) {
  const { formatMessage } = useIntl();
  const isLead = variant === "lead";
  const description = getPublicGardenDescription(garden, formatMessage);

  return (
    <Link
      to={`/gardens/${garden.slug}`}
      data-garden-id={garden.id}
      viewTransition
      className={cn(
        "group flex h-full flex-col gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-action focus-visible:ring-offset-2",
        isLead ? "" : "gap-3"
      )}
      aria-label={garden.name}
    >
      <div
        className={cn(
          "relative w-full overflow-hidden bg-editorial-warm",
          isLead ? "aspect-[4/3]" : "aspect-[3/2]"
        )}
      >
        <ImageWithFallback
          src={garden.bannerImage}
          alt={garden.name}
          className="h-full w-full object-cover"
          backgroundFallback={<GardenCoverFallback name={garden.name} slug={garden.slug} />}
          onErrorCallback={onImageError}
        />
      </div>

      <h3
        className={cn(
          "font-serif font-normal leading-[1.1] tracking-[-0.012em] text-text-strong-950 transition-[color,transform] duration-[var(--spring-spatial-fast-duration)] ease-[var(--spring-spatial-fast-easing)] group-hover:text-primary-on-surface motion-safe:group-hover:-translate-y-px",
          isLead ? "text-2xl md:text-3xl" : "text-xl"
        )}
        title={garden.name}
      >
        <span className="line-clamp-2">{garden.name || garden.slug}</span>
      </h3>

      {description ? (
        <p
          className="line-clamp-3 text-sm font-medium leading-[1.55] text-text-sub-600"
          title={description}
        >
          {description}
        </p>
      ) : null}

      <PublicGardenMeta garden={garden} className="mt-auto" />
    </Link>
  );
}
