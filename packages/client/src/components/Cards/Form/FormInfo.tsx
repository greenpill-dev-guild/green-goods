import { cn } from "@green-goods/shared/utils/styles/cn";
import type { RemixiconComponentType } from "@remixicon/react";
import type { ReactNode } from "react";
import { Card } from "../Card";

interface FormInfoProps {
  title: string;
  /** Usually words; a sentence that names someone renders the name as its own element. */
  info: ReactNode;
  variant?: "primary" | "secondary" | "tertiary";
  Icon?: RemixiconComponentType;
  /**
   * Merged last, so a page whose explanation runs long (the public reporting pages, in any
   * language and at any text size) can lift the card's 9rem cap with `max-h-none`.
   */
  className?: string;
  /** `h1` when the card heads a page of its own, as on the public reporting pages. */
  titleAs?: "h1" | "h6";
  /**
   * Lets the page name itself by the card's title. A title the page names itself by can also be
   * given focus by the page, as when its step changes, though never by the Tab key.
   */
  headingId?: string;
  /**
   * `line` keeps the card one height across a step's contexts (DL-131, decision 30): the title
   * stays on one line, the info clips at two, and the card never drops below its one-line height.
   */
  fit?: "content" | "line";
}

const variants = {
  primary: "bg-bg-weak-50 text-text-strong-950",
  secondary: "bg-success-lighter text-success-dark border border-success-light",
  tertiary: "bg-warning-lighter text-warning-dark border border-warning-light",
};

export const FormInfo = ({
  title,
  info,
  variant = "primary",
  Icon,
  className = "",
  titleAs: Title = "h6",
  headingId,
  fit = "content",
  ...props
}: FormInfoProps) => {
  const variantClasses = variants[variant];
  const oneLine = fit === "line";

  return (
    <Card
      className={cn(
        variantClasses,
        "p-4 rounded-lg flex gap-4 max-h-36",
        oneLine && "items-center min-h-20",
        className
      )}
      variant="primary"
      mode="filled"
      data-component="FormInfo"
      data-fit={fit}
      {...props}
    >
      {Icon && (
        <div className="grid size-12 shrink-0 place-items-center rounded-full border border-stroke-soft-200 bg-bg-white-0">
          <Icon size={24} className="text-primary-on-surface" />
        </div>
      )}
      <div
        className={cn(
          "flex min-w-0 flex-col gap-0.5 grow",
          oneLine ? "justify-center" : "[overflow-wrap:anywhere]"
        )}
      >
        <Title
          id={headingId}
          tabIndex={headingId ? -1 : undefined}
          title={oneLine ? title : undefined}
          className={cn(
            "text-base font-semibold text-text-strong-950 scroll-mt-24 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-action",
            oneLine && "truncate"
          )}
        >
          {title}
        </Title>
        <div
          className={cn("text-xs leading-tight text-text-sub-600", oneLine && "line-clamp-2")}
          title={oneLine && typeof info === "string" ? info : undefined}
        >
          {info}
        </div>
      </div>
    </Card>
  );
};
