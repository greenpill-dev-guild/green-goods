import { WorkUploadConsentContent } from "@green-goods/shared/components/Dialog/WorkUploadConsentDialog";
import { useApp } from "@green-goods/shared/providers/App";
import type { ComponentProps } from "react";
import { AdminDialog } from "./AdminDialog";

type ConsentProps = Pick<ComponentProps<typeof WorkUploadConsentContent>, "prompt" | "kind">;

export function AdminUploadConsentDialog({ prompt, kind }: ConsentProps) {
  const { isLocaleCatalogueLoading } = useApp();
  if (!prompt || isLocaleCatalogueLoading) return null;
  return (
    <WorkUploadConsentContent
      prompt={prompt}
      kind={kind}
      render={({ title, description, actions, content }) => (
        <AdminDialog
          open
          size="small"
          tone="home"
          title={title}
          description={description}
          preventClose={prompt.saving}
          onOpenChange={(open) => !open && prompt.cancel()}
          actions={{
            ...actions,
          }}
        >
          {content}
        </AdminDialog>
      )}
    />
  );
}
