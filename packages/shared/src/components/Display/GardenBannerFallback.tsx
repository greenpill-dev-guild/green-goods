import * as React from "react";
import { cn } from "../../utils/styles/cn";

/**
 * Curated nature-inspired gradient palette.
 * Each garden deterministically maps to one gradient via a name hash,
 * giving every garden a unique but consistent visual identity.
 */
const GARDEN_GRADIENTS = [
  "var(--garden-banner-forest)",
  "var(--garden-banner-ocean)",
  "var(--garden-banner-meadow)",
  "var(--garden-banner-twilight)",
  "var(--garden-banner-autumn)",
  "var(--garden-banner-sky)",
  "var(--garden-banner-spring)",
  "var(--garden-banner-lavender)",
] as const;

/**
 * Subtle dot-grid pattern overlay for texture depth.
 * Uses radial-gradient to create a repeating dot pattern at low opacity.
 */
const DOT_PATTERN = "var(--banner-dots)";
const DOT_SIZE = "16px 16px";

/** Simple string hash (djb2) for deterministic gradient selection */
function hashName(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 33) ^ str.charCodeAt(i);
  }
  return Math.abs(hash);
}

export interface GardenBannerFallbackProps {
  /** Garden name — used for deterministic gradient selection */
  name: string;
  /** Additional class names for the root container */
  className?: string;
}

/**
 * Deterministic gradient fallback for garden banners.
 *
 * Renders a nature-inspired gradient with a subtle dot-grid texture.
 * The gradient is selected based on a hash
 * of the garden name, so the same garden always gets the same color.
 *
 * Usage:
 * ```tsx
 * <div className="relative h-48">
 *   {bannerImage ? <img ... /> : <GardenBannerFallback name={gardenName} />}
 * </div>
 * ```
 */
export const GardenBannerFallback: React.FC<GardenBannerFallbackProps> = React.memo(
  ({ name, className }) => {
    const gradient = GARDEN_GRADIENTS[hashName(name || "Garden") % GARDEN_GRADIENTS.length];

    return (
      <div className={cn("absolute inset-0", className)}>
        <div className="absolute inset-0" style={{ background: gradient }} />
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: DOT_PATTERN,
            backgroundSize: DOT_SIZE,
          }}
        />
      </div>
    );
  }
);

GardenBannerFallback.displayName = "GardenBannerFallback";
