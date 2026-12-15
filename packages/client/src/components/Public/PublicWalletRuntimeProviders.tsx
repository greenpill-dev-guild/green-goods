import { APP_DESCRIPTION } from "@green-goods/shared/config/app";
import { WalletProvider } from "@green-goods/shared/providers/WalletProvider";
import type { ReactNode } from "react";
import { WalletRuntimeEffects } from "@/routes/WalletRuntimeEffects";
import { WalletModalFocusRelease } from "./WalletModalFocusRelease";

export default function PublicWalletRuntimeProviders({
  children,
  analyticsIdentity = true,
}: {
  children: ReactNode;
  /** Chat ceremonies do not tie the connected account to analytics. */
  analyticsIdentity?: boolean;
}) {
  return (
    <WalletProvider
      projectId={import.meta.env.VITE_WALLETCONNECT_PROJECT_ID}
      metadata={{
        name: "Green Goods",
        description: APP_DESCRIPTION,
        // WalletConnect verifies the origin that starts the pairing.
        url: typeof window !== "undefined" ? window.location.origin : "https://greengoods.app",
        icons: ["https://www.greengoods.app/icon-512.png"],
      }}
    >
      <WalletRuntimeEffects analyticsIdentity={analyticsIdentity} />
      {children}
      {/* After the panels: it mounts when Reown opens over one and pauses that panel's focus trap. */}
      <WalletModalFocusRelease />
    </WalletProvider>
  );
}
