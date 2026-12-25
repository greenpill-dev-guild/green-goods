import type { Address } from "@green-goods/shared/types/domain";
import { useAuthState } from "@green-goods/shared/hooks/auth/useAuth";
import { useEnsRegistrationEnabled } from "@green-goods/shared/hooks/ens/useEnsRegistrationEnabled";
import { lazy, Suspense } from "react";
import { usePrimaryAddress } from "@green-goods/shared/hooks/auth/usePrimaryAddress";
import { AccountInfo } from "./AccountInfo";
import { AppSettings } from "./AppSettings";
import { GardensList } from "./GardensList";
import { InstallCta } from "./InstallCta";
import { ServiceAssets } from "./ServiceAssets";

const ProfileEnsRegistration = lazy(() => import("./ProfileEnsRegistration"));

export const ProfileAccount: React.FC = () => {
  const primaryAddress = usePrimaryAddress() as Address | undefined;
  const { authMode, userName } = useAuthState();
  const showRegistration = useEnsRegistrationEnabled();

  return (
    // The tab measures itself, so each card answers the width it actually has (DL-159).
    <div className="@container flex flex-col gap-6">
      <InstallCta />
      <AppSettings />
      <GardensList primaryAddress={primaryAddress} />
      <ServiceAssets />
      {showRegistration && authMode === "passkey" && primaryAddress && userName && (
        <Suspense fallback={null}>
          <ProfileEnsRegistration
            key={primaryAddress + ":" + userName}
            account={primaryAddress}
            userName={userName}
          />
        </Suspense>
      )}
      <AccountInfo />
    </div>
  );
};
