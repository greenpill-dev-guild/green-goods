import { WEEKLY_STEWARD_PILOT } from "@green-goods/shared/public-contracts/steward-pilot";
import type {
  CampaignCookieJar,
  CampaignCookieJarMetadata,
} from "@green-goods/shared/types/cookie-jar";

// A direct link may have jar details before its policy. Never offer an ordinary
// claim while a possible pilot jar is still waiting for identification.
export function campaignClaimMode(
  jar: CampaignCookieJar | null,
  metadata: CampaignCookieJarMetadata | null,
  metadataUnavailable: boolean
) {
  const pin = import.meta.env.VITE_STEWARD_PILOT_JAR?.trim().toLowerCase();
  if (pin && jar?.jarAddress.toLowerCase() === pin) return "weekly";
  if (metadata?.operatorPolicy === "weekly-stewards") return pin ? "unresolved" : "weekly";
  if (
    !pin &&
    jar &&
    !jar.metadata &&
    jar.withdrawalType === "fixed" &&
    !jar.oneTimeWithdrawal &&
    jar.withdrawalInterval === WEEKLY_STEWARD_PILOT.interval &&
    (metadataUnavailable || jar.rawMetadata)
  )
    return "unresolved";
  return "ordinary";
}

export type CookieJarStatus =
  | { kind: "for-you-claimable"; bucket: "for-you" }
  | { kind: "for-you-cooldown"; bucket: "for-you"; nextClaimAt: number }
  | { kind: "for-you-claimed"; bucket: "for-you" }
  | { kind: "needs-funding"; bucket: "active" }
  | { kind: "claims-paused"; bucket: "active" }
  | { kind: "active-open"; bucket: "active" }
  | { kind: "active-not-eligible"; bucket: "active" }
  | { kind: "loading"; bucket: "unresolved" }
  | { kind: "error"; bucket: "unresolved" };

interface JarLikeForStatus {
  isPaused: boolean;
  balance: bigint;
  isEligible: boolean;
  canClaimNow: boolean;
  nextClaimAt: number | null;
  oneTimeWithdrawal: boolean;
  totalWithdrawn: bigint;
}

export function classifyCookieJarStatus(
  jar: JarLikeForStatus | null | undefined,
  options: { hasError: boolean; isConnected: boolean; isLoading: boolean }
): CookieJarStatus {
  if (options.hasError) return { kind: "error", bucket: "unresolved" };
  if (!jar) {
    return {
      kind: options.isLoading ? "loading" : "error",
      bucket: "unresolved",
    };
  }

  if (jar.isPaused) return { kind: "claims-paused", bucket: "active" };
  if (jar.balance === 0n) return { kind: "needs-funding", bucket: "active" };

  if (options.isConnected && jar.isEligible) {
    if (jar.canClaimNow) return { kind: "for-you-claimable", bucket: "for-you" };
    if (jar.oneTimeWithdrawal && jar.totalWithdrawn > 0n) {
      return { kind: "for-you-claimed", bucket: "for-you" };
    }
    if (jar.nextClaimAt && jar.nextClaimAt * 1000 > Date.now()) {
      return { kind: "for-you-cooldown", bucket: "for-you", nextClaimAt: jar.nextClaimAt };
    }
  }

  if (options.isConnected && !jar.isEligible) {
    return { kind: "active-not-eligible", bucket: "active" };
  }
  return { kind: "active-open", bucket: "active" };
}
