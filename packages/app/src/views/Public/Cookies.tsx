import { lazy, Suspense } from "react";
import { useIntl } from "react-intl";
import { EditorialHeading, EditorialTitleAccent } from "@/components/Public/atoms";
import { PublicEditorialHero } from "@/components/Public/PublicEditorialHero";
import { PublicFooter } from "@/components/Public/PublicFooter";
import { getPublicHeroImage, publicCuration } from "@/content/publicCuration";

const CampaignJarSurface = lazy(() => import("./CampaignJarSurface"));

function CookiesLoadingPage() {
  const { formatMessage } = useIntl();

  return (
    <>
      <PublicEditorialHero
        variant="banner"
        imageSrc={getPublicHeroImage("cookies")}
        imageFallbackSrc={publicCuration.fallbackImagePaths[0]}
        imageAlt=""
        titleId="public-cookies-hero-title"
        title={formatMessage(
          {
            id: "public.cookies.title",
            defaultMessage: "Shared <accent>cookie jars</accent> for seasonal campaign work",
          },
          { accent: (chunks) => <EditorialTitleAccent>{chunks}</EditorialTitleAccent> }
        )}
        lede={formatMessage({
          id: "public.cookies.description",
          defaultMessage:
            "Campaign jars fund seasonal work and garden rewards. Sign in to check your claims or add funds.",
        })}
      />
      <section className="bg-bg-weak-50 px-6 py-24 sm:px-10 md:py-32">
        <div className="mx-auto max-w-3xl border-t border-stroke-soft-200 pt-8">
          <EditorialHeading>
            {formatMessage({ id: "public.cookies.gridTitle", defaultMessage: "Seasonal jars." })}
          </EditorialHeading>
          <p className="mt-4 text-base leading-[1.6] text-text-sub-600 md:text-lg">
            {formatMessage({
              id: "public.cookies.gridLedeDisconnected",
              defaultMessage: "Use the same account you use for your garden.",
            })}
          </p>
        </div>
      </section>
      <PublicFooter variant="soil" />
    </>
  );
}

export default function CookiesPage() {
  return (
    <Suspense fallback={<CookiesLoadingPage />}>
      <CampaignJarSurface />
    </Suspense>
  );
}
