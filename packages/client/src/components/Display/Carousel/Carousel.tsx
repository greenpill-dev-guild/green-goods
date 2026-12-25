"use client";

import {
  CarouselContext,
  type CarouselProps,
  useCarousel,
} from "@green-goods/shared/hooks/app/useCarousel";
import { cn } from "@green-goods/shared/utils/styles/cn";
import useEmblaCarousel, { type UseEmblaCarouselType } from "embla-carousel-react";
import * as React from "react";
import { ImagePreviewDialog } from "@green-goods/shared/components/Dialog/ImagePreviewDialog";

type CarouselApi = UseEmblaCarouselType[1];

const Carousel = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & CarouselProps
>(
  (
    {
      orientation = "horizontal",
      opts,
      setApi,
      plugins,
      className,
      children,
      enablePreview = false,
      previewImages = [],
      ...props
    },
    ref
  ) => {
    const [carouselRef, api] = useEmblaCarousel(
      {
        ...opts,
        axis: orientation === "horizontal" ? "x" : "y",
      },
      plugins
    );
    const [canScrollPrev, setCanScrollPrev] = React.useState(false);
    const [canScrollNext, setCanScrollNext] = React.useState(false);
    const [previewOpen, setPreviewOpen] = React.useState(false);
    const [previewIndex, setPreviewIndex] = React.useState(0);

    const onSelect = React.useCallback((api: CarouselApi) => {
      if (!api) {
        return;
      }

      setCanScrollPrev(api.canScrollPrev());
      setCanScrollNext(api.canScrollNext());
    }, []);

    const scrollPrev = React.useCallback(() => {
      api?.scrollPrev();
    }, [api]);

    const scrollNext = React.useCallback(() => {
      api?.scrollNext();
    }, [api]);

    const handleKeyDown = React.useCallback(
      (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          scrollPrev();
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          scrollNext();
        }
      },
      [scrollPrev, scrollNext]
    );

    const openPreview = React.useCallback(
      (index: number) => {
        if (enablePreview && previewImages.length > 0) {
          setPreviewIndex(index);
          setPreviewOpen(true);
        }
      },
      [enablePreview, previewImages]
    );

    React.useEffect(() => {
      if (!api || !setApi) {
        return;
      }

      setApi(api);
    }, [api, setApi]);

    React.useEffect(() => {
      if (!api) {
        return;
      }

      onSelect(api);
      api.on("reInit", onSelect);
      api.on("select", onSelect);

      return () => {
        api?.off("select", onSelect);
      };
    }, [api, onSelect]);

    return (
      <CarouselContext.Provider
        value={{
          carouselRef,
          api: api,
          opts,
          orientation: orientation || (opts?.axis === "y" ? "vertical" : "horizontal"),
          scrollPrev,
          scrollNext,
          canScrollPrev,
          canScrollNext,
          enablePreview,
          previewImages,
          openPreview,
        }}
      >
        <div
          ref={ref}
          onKeyDownCapture={handleKeyDown}
          className={cn("relative -mx-4", className)}
          role="region"
          aria-roledescription="carousel"
          {...props}
        >
          {children}
        </div>
        {enablePreview && (
          <ImagePreviewDialog
            isOpen={previewOpen}
            onClose={() => setPreviewOpen(false)}
            images={previewImages}
            initialIndex={previewIndex}
          />
        )}
      </CarouselContext.Provider>
    );
  }
);
Carousel.displayName = "Carousel";

const CarouselContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => {
    const { carouselRef, orientation } = useCarousel();

    return (
      <div ref={carouselRef} className="overflow-hidden">
        <div
          ref={ref}
          className={cn(
            "flex",
            orientation === "horizontal" ? "mr-4" : "-mt-4 flex-col",
            className
          )}
          {...props}
        />
      </div>
    );
  }
);
CarouselContent.displayName = "CarouselContent";

const CarouselItem = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { index?: number }
>(({ className, index, children, onClick, ...props }, ref) => {
  const { orientation, enablePreview, openPreview } = useCarousel();
  // The slide opens its photo's preview only when it knows which photo it holds.
  const previewIndex = enablePreview && openPreview ? index : undefined;

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (previewIndex !== undefined) openPreview?.(previewIndex);
    onClick?.(e);
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- focusable slide; Enter/Space opens the image preview
    <div
      ref={ref}
      role="group"
      aria-roledescription="slide"
      // A photo that opens its preview is a press like any other (DL-041).
      data-pressable={previewIndex !== undefined ? "media" : undefined}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- preview slides must be reachable or the Enter/Space handler below is unreachable
      tabIndex={enablePreview ? 0 : undefined}
      className={cn(
        "min-w-0 shrink-0 grow-0 basis-full max-w-[90%]",
        orientation === "horizontal" ? "pl-4" : "pt-4",
        enablePreview && "cursor-pointer",
        className
      )}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (enablePreview && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          handleClick(e as unknown as React.MouseEvent<HTMLDivElement>);
        }
      }}
      {...props}
    >
      {children}
    </div>
  );
});
CarouselItem.displayName = "CarouselItem";

export { Carousel, CarouselContent, CarouselItem };
