// TEST-QUALITY: allow-small-test-file - verifies the dialog stays closed during the initial catalogue request.

import es from "@green-goods/shared/i18n/es.json";
import { AppProvider } from "@green-goods/shared/providers/App";
import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AdminUploadConsentDialog } from "@/components/AdminUploadConsentDialog";

it("waits for the catalogue before showing the sign-in consent dialog", async () => {
  let resolveCatalogue!: (catalogue: { locale: "es"; messages: typeof es }) => void;
  const catalogue = new Promise<{ locale: "es"; messages: typeof es }>((resolve) => {
    resolveCatalogue = resolve;
  });
  render(
    <AppProvider allowPosthogKeyFallback={false} importCatalogue={() => catalogue}>
      <AdminUploadConsentDialog
        kind="admin-file"
        prompt={{
          reason: "sign-in",
          checked: false,
          saving: false,
          saveFailed: false,
          setChecked: vi.fn(),
          accept: vi.fn(async () => {}),
          cancel: vi.fn(),
        }}
      />
    </AppProvider>
  );

  expect(screen.queryByRole("dialog")).toBeNull();

  await act(async () => resolveCatalogue({ locale: "es", messages: es }));

  expect(screen.getByRole("dialog", { name: "Antes de Compartir" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Aceptar y Continuar" })).toBeDisabled();
});
