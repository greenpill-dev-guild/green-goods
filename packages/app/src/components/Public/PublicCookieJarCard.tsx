import { WeeklyStewardClaim } from "./WeeklyStewardClaim";
import { Button } from "@green-goods/shared/components/Button";
import { ImageWithFallback } from "@green-goods/shared/components/Display/ImageWithFallback";
import {
  FormattedAmountInput,
  useFormattedAmountInput,
} from "@green-goods/shared/components/Form/FormattedAmountInput";
import { TransactionSuccessAffordance } from "@green-goods/shared/components/feedback/TransactionSuccessAffordance";
import {
  TxHoldFeedback,
  TxInlineFeedback,
} from "@green-goods/shared/components/feedback/TxInlineFeedback";
import { useAuth } from "@green-goods/shared/hooks/auth/useAuth";
import { useUser } from "@green-goods/shared/hooks/auth/useUser";
import { useCurrentChain } from "@green-goods/shared/hooks/blockchain/useChainConfig";
import { useErc20Balance } from "@green-goods/shared/hooks/blockchain/useErc20Balance";
import {
  useCampaignCookieJar,
  useCampaignCookieJarDeposit,
  useCampaignCookieJarWithdraw,
} from "@green-goods/shared/hooks/cookie-jar/useCampaignCookieJar";
import type { PublicGardenSummary } from "@green-goods/shared/hooks/public/usePublicGardens";
import { useTxErrorMessages } from "@green-goods/shared/hooks/utils/useTxErrorMessages";
import { useDepositPlan } from "@green-goods/shared/hooks/vault/useVaultDeposit";
import { resolveIPFSUrl } from "@green-goods/shared/modules/data/ipfs/resolve";
import type { CampaignCookieJarCampaign } from "@green-goods/shared/types/cookie-jar";
import type { Address } from "@green-goods/shared/types/domain";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { formatUnits } from "viem";
import { WalletConnectButton } from "@/components/Actions/WalletConnectButton";
import {
  EDITORIAL_COOKIE_JAR_CARD_FRAME,
  EditorialCookieJarActionsSkeleton,
  EditorialSkeleton,
  EditorialStatSkeleton,
} from "@/components/Public/atoms";
import { ClaimEligibilityNote } from "@/components/Public/ClaimEligibilityNote";
import {
  type CookieJarStatus,
  classifyCookieJarStatus,
  campaignClaimMode,
} from "@/components/Public/cookieJarStatus";
const STRICT_PURPOSE_MIN_LENGTH = 27;
const FALLBACK_CAMPAIGN_COOKIE_JAR_CLAIM_PURPOSE = "Green Goods campaign cookie claim";

function formatDisplayAmount(value: bigint, decimals: number, symbol: string): string {
  return `${formatTokenAmount(value, decimals, 4)} ${symbol}`;
}

function resolveCampaignCookieJarClaimPurpose(
  formatMessage: ReturnType<typeof useIntl>["formatMessage"],
  strictPurpose: boolean
): string {
  const localizedPurpose = formatMessage({
    id: "public.cookies.defaultPurpose",
    defaultMessage: FALLBACK_CAMPAIGN_COOKIE_JAR_CLAIM_PURPOSE,
  });

  if (!strictPurpose || localizedPurpose.trim().length >= STRICT_PURPOSE_MIN_LENGTH) {
    return localizedPurpose;
  }

  return FALLBACK_CAMPAIGN_COOKIE_JAR_CLAIM_PURPOSE;
}

function formatSourceGardens(
  sourceGardens: readonly Address[],
  gardensByAddress: Map<Address, PublicGardenSummary> | undefined
): string {
  if (sourceGardens.length === 0) return "";
  const names = sourceGardens
    .map((addr) => gardensByAddress?.get(addr.toLowerCase() as Address)?.name)
    .filter((name): name is string => Boolean(name && name.trim().length > 0));
  if (names.length === 0)
    return `${sourceGardens.length} Garden${sourceGardens.length === 1 ? "" : "s"}`;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names[0]} + ${names.length - 1} more`;
}

function formatDate(seconds: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(seconds * 1000);
}

function formatClaimWindow(seconds: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(seconds * 1000));
}

function getClaimableAmount(
  jar: NonNullable<ReturnType<typeof useCampaignCookieJar>["jar"]>
): bigint {
  if (jar.withdrawalType === "fixed") return jar.fixedAmount;
  if (jar.withdrawalType === "variable") {
    return jar.balance < jar.maxWithdrawal ? jar.balance : jar.maxWithdrawal;
  }
  return 0n;
}

const STATUS_PILL_CLASSES: Record<CookieJarStatus["kind"], string> = {
  "for-you-claimable": "bg-domain-agro-soft text-domain-agro",
  "for-you-cooldown": "bg-domain-education-soft text-domain-education",
  "for-you-claimed": "bg-bg-weak-50 text-text-soft-400",
  "needs-funding": "bg-domain-solar-soft text-domain-solar",
  "claims-paused": "bg-warning-lighter text-warning-dark",
  "active-open": "bg-domain-solar-soft text-domain-solar",
  "active-not-eligible": "bg-bg-weak-50 text-text-soft-400",
  loading: "bg-bg-weak-50 text-text-soft-400",
  error: "bg-error-lighter text-error-dark",
};

export interface PublicCookieJarCardProps {
  campaign: CampaignCookieJarCampaign;
  gardensByAddress?: Map<Address, PublicGardenSummary>;
  isConnected: boolean;
  isHighlighted?: boolean;
}

export function PublicCookieJarCard({
  campaign,
  gardensByAddress,
  isConnected,
  isHighlighted = false,
}: PublicCookieJarCardProps) {
  const intl = useIntl();
  const { primaryAddress: account } = useUser();
  const rootRef = useRef<HTMLElement>(null);
  const { jar, isLoading, error, hasDetailReadFailure, hasMetadataReadFailure, moduleConfigured } =
    useCampaignCookieJar(campaign.address);
  const status = classifyCookieJarStatus(jar, {
    hasError: Boolean(error),
    isConnected,
    isLoading,
  });

  const metadata = jar?.metadata ?? campaign.metadata;
  const mode = campaignClaimMode(
    jar,
    metadata,
    isLoading || hasMetadataReadFailure || moduleConfigured === false
  );
  const title = metadata?.title ?? campaign.title ?? campaign.label;
  const description = metadata?.description;
  const image = metadata?.image ? resolveIPFSUrl(metadata.image) : null;
  const externalUrl = metadata?.externalUrl;
  const decimals = jar?.decimals ?? 18;
  const symbol = jar?.symbol ?? "TOKEN";
  const sourceGardens = metadata?.sourceGardens ?? [];
  const sourceLabel = formatSourceGardens(sourceGardens, gardensByAddress);

  useEffect(() => {
    if (!isHighlighted) return;
    rootRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    rootRef.current?.focus({ preventScroll: true });
  }, [isHighlighted]);

  const statusLabel = (() => {
    switch (status.kind) {
      case "for-you-claimable":
        return intl.formatMessage({
          id: "public.cookies.status.forYouClaimable",
          defaultMessage: "Ready to claim",
        });
      case "for-you-cooldown":
        return intl.formatMessage({
          id: "public.cookies.status.forYouCooldown",
          defaultMessage: "Claim window pending",
        });
      case "for-you-claimed":
        return intl.formatMessage({
          id: "public.cookies.status.forYouClaimed",
          defaultMessage: "Already claimed",
        });
      case "needs-funding":
        return intl.formatMessage({
          id: "public.cookies.status.needsFunding",
          defaultMessage: "Needs funding",
        });
      case "claims-paused":
        return intl.formatMessage({
          id: "public.cookies.status.claimsPaused",
          defaultMessage: "Claims paused",
        });
      case "active-open":
        return intl.formatMessage({
          id: "public.cookies.status.activeOpen",
          defaultMessage: "Open jar",
        });
      case "active-not-eligible":
        return intl.formatMessage({
          id: "public.cookies.status.activeNotEligible",
          defaultMessage: "Not on this list",
        });
      case "loading":
        return null;
      case "error":
        return intl.formatMessage({
          id: "public.cookies.status.error",
          defaultMessage: "Needs link check",
        });
    }
  })();

  const heroAmount: { value: ReactNode; label: ReactNode } = (() => {
    if (status.kind === "for-you-claimable" && jar) {
      return {
        value: formatTokenAmount(getClaimableAmount(jar), decimals, 4),
        label: intl.formatMessage(
          { id: "public.cookies.metric.readyToClaim", defaultMessage: "{symbol} ready to claim" },
          { symbol }
        ),
      };
    }
    if (status.kind === "for-you-cooldown") {
      return {
        value: formatDate(status.nextClaimAt, intl.locale),
        label: intl.formatMessage({
          id: "public.cookies.metric.nextClaim",
          defaultMessage: "Next claim window",
        }),
      };
    }
    if (status.kind === "for-you-claimed" && jar) {
      return {
        value: formatTokenAmount(jar.totalWithdrawn, decimals, 4),
        label: intl.formatMessage(
          { id: "public.cookies.metric.youClaimed", defaultMessage: "{symbol} you've claimed" },
          { symbol }
        ),
      };
    }
    if (jar) {
      return {
        value: formatTokenAmount(jar.balance, decimals, 4),
        label: intl.formatMessage(
          { id: "public.cookies.metric.available", defaultMessage: "{symbol} in the jar" },
          { symbol }
        ),
      };
    }
    return {
      value: isLoading ? <EditorialStatSkeleton className="h-[1lh] w-24" /> : "?",
      label: isLoading ? (
        <EditorialSkeleton className="h-[1lh] w-32" />
      ) : (
        intl.formatMessage({
          id: "public.cookies.metric.unknown",
          defaultMessage: "balance unavailable",
        })
      ),
    };
  })();

  const accessLabel = (() => {
    if (!jar) return null;
    if (jar.accessType === "allowlist") {
      return intl.formatMessage({
        id: "public.cookies.access.allowlist",
        defaultMessage: "Steward allowlist",
      });
    }
    if (jar.accessType === "erc721" || jar.accessType === "erc1155") {
      return intl.formatMessage({
        id: "public.cookies.access.gated",
        defaultMessage: "NFT-gated",
      });
    }
    return null;
  })();

  const partialReadHint = hasDetailReadFailure
    ? intl.formatMessage({
        id: "public.cookies.partialReadCard",
        defaultMessage: "Some details unavailable.",
      })
    : null;

  return (
    <article
      ref={rootRef}
      tabIndex={-1}
      id={`cookie-jar-${campaign.slug}`}
      aria-label={title}
      className={cn(
        EDITORIAL_COOKIE_JAR_CARD_FRAME,
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-action focus-visible:ring-offset-2",
        isHighlighted && "ring-2 ring-primary-action ring-offset-2"
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <span
          className={cn(
            "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.16em]",
            STATUS_PILL_CLASSES[status.kind]
          )}
        >
          {isLoading ? <EditorialSkeleton className="h-[1lh] w-20 rounded-full" /> : statusLabel}
        </span>
        {campaign.createdAt ? (
          <span className="text-xs text-text-soft-400">
            {formatDate(campaign.createdAt, intl.locale)}
          </span>
        ) : null}
      </div>

      <div className="relative aspect-[4/3] w-full overflow-hidden bg-bg-weak-50">
        {image ? (
          <ImageWithFallback
            src={image}
            alt={intl.formatMessage(
              {
                id: "public.cookies.campaignImageAlt",
                defaultMessage: "{title} campaign artwork",
              },
              { title }
            )}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center px-6 text-center">
            <p className="font-serif text-lg italic leading-snug text-text-soft-400">
              {intl.formatMessage({
                id: "public.cookies.imageFallback",
                defaultMessage: "Cookie jar",
              })}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h3
          className="font-serif text-xl font-normal leading-[1.15] text-text-strong-950"
          title={title}
        >
          <span className="line-clamp-2">{title}</span>
        </h3>
        {description ? (
          <p className="text-sm leading-[1.55] text-text-sub-600" title={description}>
            <span className="line-clamp-3">{description}</span>
          </p>
        ) : null}
        {sourceLabel ? (
          <p className="text-sm font-medium leading-[1.4] text-text-strong-950" title={sourceLabel}>
            <span className="line-clamp-1">{sourceLabel}</span>
          </p>
        ) : null}
      </div>

      <div className="grid gap-1">
        <p className="font-serif text-3xl font-normal leading-none text-text-strong-950">
          {heroAmount.value}
        </p>
        <p className="text-xs leading-relaxed text-text-soft-400">{heroAmount.label}</p>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-soft-400">
        {isLoading && <EditorialSkeleton className="h-4 w-24" />}
        {accessLabel ? <span>{accessLabel}</span> : null}
        {accessLabel && partialReadHint ? (
          <span
            aria-hidden="true"
            className="inline-block h-0.5 w-0.5 rounded-full bg-current opacity-50"
          />
        ) : null}
        {partialReadHint ? <span className="italic">{partialReadHint}</span> : null}
        {externalUrl ? (
          <>
            {accessLabel || partialReadHint ? (
              <span
                aria-hidden="true"
                className="inline-block h-0.5 w-0.5 rounded-full bg-current opacity-50"
              />
            ) : null}
            <a
              href={externalUrl}
              target="_blank"
              rel="noreferrer"
              className="text-text-sub-600 underline decoration-stroke-soft-200 underline-offset-4 transition hover:text-primary-on-surface"
            >
              {intl.formatMessage({
                id: "public.cookies.campaignPage",
                defaultMessage: "Campaign page",
              })}
            </a>
          </>
        ) : null}
      </div>

      {mode === "unresolved" ? (
        <p role="status">{intl.formatMessage({ id: "public.cookies.unavailable" })}</p>
      ) : jar ? (
        <CampaignCookieJarInlineActions key={account} jar={jar} weekly={mode === "weekly"} />
      ) : isLoading ? (
        <EditorialCookieJarActionsSkeleton isConnected={isConnected} />
      ) : (
        <div className="mt-auto rounded-lg border border-stroke-soft-200 bg-bg-white-0 p-4 text-sm text-text-sub-600">
          {intl.formatMessage({
            id: "public.cookies.loadFailed",
            defaultMessage: "This cookie jar could not be loaded. Check the link and try again.",
          })}
        </div>
      )}
    </article>
  );
}

function CampaignCookieJarInlineActions({
  jar,
  weekly,
}: {
  weekly: boolean;
  jar: NonNullable<ReturnType<typeof useCampaignCookieJar>["jar"]>;
}) {
  const { formatMessage, locale } = useIntl();
  const chainId = useCurrentChain();
  const { primaryAddress } = useUser();
  const { loginWithWallet } = useAuth();
  const claimId = useId();
  const depositId = useId();
  const [claimAmount, setClaimAmount] = useState("");
  const [depositAmount, setDepositAmount] = useState("");

  const depositMutation = useCampaignCookieJarDeposit({ errorMode: "inline" });
  const claimMutation = useCampaignCookieJarWithdraw({ errorMode: "inline" });
  const depositMutationError = depositMutation.error;
  const claimMutationError = claimMutation.error;

  const fixedClaim = jar.withdrawalType === "fixed";
  const claimableAmount = getClaimableAmount(jar);
  const decimals = jar.decimals;
  const symbol = jar.symbol;
  const depositState = useFormattedAmountInput(depositAmount, decimals);
  const claimState = useFormattedAmountInput(claimAmount, decimals);
  const depositError = depositState.formatErrorId;
  const claimInputError = fixedClaim ? null : claimState.formatErrorId;
  const depositErrorMessage = depositError
    ? formatMessage({ id: depositError, defaultMessage: "Enter a valid amount." })
    : null;
  const claimInputErrorMessage = claimInputError
    ? formatMessage({ id: claimInputError, defaultMessage: "Enter a valid amount." })
    : null;

  const parsedDeposit = depositState.parsedAmount ?? 0n;
  const parsedClaim = fixedClaim ? claimableAmount : (claimState.parsedAmount ?? 0n);

  const claimTooLarge = !fixedClaim && parsedClaim > 0n && parsedClaim > jar.maxWithdrawal;
  const claimExceedsBalance = parsedClaim > jar.balance;
  const claimErrorMessage = claimTooLarge
    ? formatMessage(
        { id: "public.cookies.claimTooLarge", defaultMessage: "Maximum claim is {amount}." },
        { amount: formatDisplayAmount(jar.maxWithdrawal, decimals, symbol) }
      )
    : claimExceedsBalance
      ? formatMessage({
          id: "public.cookies.claimExceedsBalance",
          defaultMessage: "The jar does not have enough funds for that claim.",
        })
      : claimInputErrorMessage;
  const claimDisabled =
    !primaryAddress ||
    !jar.isEligible ||
    !jar.canClaimNow ||
    parsedClaim <= 0n ||
    claimTooLarge ||
    claimExceedsBalance ||
    Boolean(claimInputError) ||
    claimMutation.isPending;
  const plan = useDepositPlan({
    target: primaryAddress
      ? { kind: "jar", address: jar.jarAddress, asset: jar.assetAddress }
      : null,
    amount: parsedDeposit,
    decimals,
    symbol,
    onLanded: () => setDepositAmount(""),
  });
  const depositDisabled =
    !primaryAddress ||
    parsedDeposit <= 0n ||
    Boolean(depositError) ||
    depositMutation.isPending ||
    plan.isPaused;

  const { data: walletBalance } = useErc20Balance({
    chainId,
    address: primaryAddress as Address | undefined,
    token: jar.assetAddress,
    query: { enabled: Boolean(primaryAddress && jar.assetAddress) },
  });

  useEffect(() => {
    if (!jar || !fixedClaim) return;
    setClaimAmount(formatUnits(claimableAmount, decimals));
  }, [claimableAmount, decimals, fixedClaim, jar]);

  const claimFeedback = useTxErrorMessages(claimMutationError);
  const depositFeedback = useTxErrorMessages(depositMutationError);
  const showClaimError = !weekly && Boolean(claimMutationError);
  const txError = showClaimError ? claimFeedback : depositFeedback;
  const unknownDepositIsHeld =
    plan.unconfirmedIsHeld && depositFeedback.view.kind === "unconfirmed";

  const nextClaimLabel = jar.nextClaimAt ? formatClaimWindow(jar.nextClaimAt, locale) : null;

  const handleClaim = () => {
    if (!primaryAddress) {
      loginWithWallet();
      return;
    }
    if (claimDisabled) return;
    claimMutation.mutate(
      {
        jarAddress: jar.jarAddress,
        amount: parsedClaim,
        purpose: resolveCampaignCookieJarClaimPurpose(formatMessage, jar.strictPurpose),
      },
      {
        onSuccess: () => {
          setClaimAmount(fixedClaim ? formatUnits(claimableAmount, decimals) : "");
        },
      }
    );
  };

  const handleDeposit = () => {
    if (!primaryAddress) {
      loginWithWallet();
      return;
    }
    if (depositDisabled) return;
    depositMutation.mutate(
      {
        jarAddress: jar.jarAddress,
        assetAddress: jar.assetAddress,
        amount: parsedDeposit,
      },
      {
        onSuccess: () => setDepositAmount(""),
      }
    );
  };

  if (!primaryAddress) {
    return (
      <div className="mt-auto grid gap-3 border-t border-stroke-soft-200 pt-4">
        <p className="text-sm leading-[1.5] text-text-sub-600">
          {formatMessage({
            id: "public.cookies.connectHint",
            defaultMessage:
              "Sign in above or connect a wallet to check claim access and add funds.",
          })}
        </p>
        {weekly ? (
          <a href="#campaign-sign-in" className="text-center font-medium underline">
            {formatMessage({ id: "app.login" })}
          </a>
        ) : (
          <WalletConnectButton
            emphasis="secondary"
            className="w-full"
            connectLabel={formatMessage({
              id: "public.cookies.checkClaimAccess",
              defaultMessage: "Check claim access",
            })}
          />
        )}
        <WalletConnectButton
          className="w-full"
          connectLabel={formatMessage({
            id: "public.cookies.addFunds",
            defaultMessage: "Add funds",
          })}
        />
      </div>
    );
  }

  return (
    <div className="mt-auto grid gap-4 border-t border-stroke-soft-200 pt-4">
      {/* Success affordances: a transient toast, not a receipt.
          Display-only — the mutations' own onSuccess callbacks keep owning the
          input resets. */}
      <TransactionSuccessAffordance
        mode="toast"
        show={claimMutation.isSuccess}
        title={formatMessage({
          id: "public.cookies.toast.claimSuccessTitle",
          defaultMessage: "Cookies claimed",
        })}
        message={formatMessage({
          id: "public.cookies.toast.claimSuccessMessage",
          defaultMessage: "The claim went through. Funds are on the way to your wallet.",
        })}
      />
      <TransactionSuccessAffordance
        mode="toast"
        show={depositMutation.isSuccess}
        title={formatMessage({
          id: "public.cookies.toast.depositSuccessTitle",
          defaultMessage: "Deposit received",
        })}
        message={formatMessage({
          id: "public.cookies.toast.depositSuccessMessage",
          defaultMessage: "Thank you! Your deposit is in the jar.",
        })}
      />
      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-3">
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-text-soft-400">
            {formatMessage({ id: "public.cookies.claim", defaultMessage: "Claim" })}
          </p>
          {fixedClaim ? (
            <p className="text-xs text-text-soft-400">
              {formatDisplayAmount(claimableAmount, decimals, symbol)}
            </p>
          ) : null}
        </div>

        <ClaimEligibilityNote jar={jar} nextClaimLabel={nextClaimLabel} />

        {weekly ? (
          <WeeklyStewardClaim
            key={`${chainId}:${jar.jarAddress}:${primaryAddress}`}
            jar={jar}
            account={primaryAddress}
            chainId={chainId}
            claim={claimMutation}
            claimError={
              claimMutationError ? claimFeedback.message || claimFeedback.title : undefined
            }
            disabled={claimDisabled}
          />
        ) : (
          <>
            {!fixedClaim ? (
              <div>
                <label htmlFor={claimId} className="text-sm font-medium text-text-strong-950">
                  {formatMessage({
                    id: "public.cookies.amountToClaim",
                    defaultMessage: "Amount to claim",
                  })}
                </label>
                <FormattedAmountInput
                  id={claimId}
                  value={claimAmount}
                  onValueChange={(value) => {
                    if (claimMutationError) claimMutation.reset();
                    setClaimAmount(value);
                  }}
                  error={claimErrorMessage}
                  errorClassName="mt-3 text-sm text-error-dark"
                  containerClassName="mt-2"
                  placeholder="0.00"
                />
              </div>
            ) : claimErrorMessage ? (
              <p role="alert" className="text-sm text-error-dark">
                {claimErrorMessage}
              </p>
            ) : null}

            <Button
              onClick={handleClaim}
              disabled={claimDisabled}
              loading={claimMutation.isPending}
              className="w-full"
            >
              {formatMessage({
                id: "public.cookies.claimCookie",
                defaultMessage: "Claim Cookie",
              })}
            </Button>
          </>
        )}
      </div>

      <div className="grid gap-3 border-t border-stroke-soft-200 pt-4">
        <div>
          <label htmlFor={depositId} className="text-sm font-medium text-text-strong-950">
            {formatMessage({
              id: "public.cookies.depositAmount",
              defaultMessage: "Deposit amount",
            })}
          </label>
          <FormattedAmountInput
            id={depositId}
            value={depositAmount}
            onValueChange={(value) => {
              if (depositMutationError) depositMutation.reset();
              setDepositAmount(value);
            }}
            error={depositErrorMessage}
            errorClassName="mt-3 text-sm text-error-dark"
            containerClassName="mt-2"
            placeholder="0.00"
          />
        </div>

        {walletBalance ? (
          <p className="text-xs text-text-soft-400">
            {formatMessage(
              {
                id: "public.cookies.walletBalance",
                defaultMessage: "Wallet balance: {amount}",
              },
              { amount: `${walletBalance.formatted} ${walletBalance.symbol}` }
            )}
          </p>
        ) : null}

        {plan.holdFeedback ? (
          <TxHoldFeedback {...plan.holdFeedback} isBusy={depositMutation.isPending} />
        ) : null}
        {plan.signatureLine ? (
          <p className="text-xs text-text-soft-400" aria-live="polite">
            {plan.signatureLine}
          </p>
        ) : null}

        <Button
          onClick={handleDeposit}
          emphasis="secondary"
          disabled={depositDisabled}
          loading={depositMutation.isPending}
          className="w-full"
        >
          {formatMessage({
            id: "public.cookies.deposit",
            defaultMessage: "Deposit",
          })}
        </Button>
      </div>

      <TxInlineFeedback
        visible={showClaimError || (Boolean(depositMutationError) && !unknownDepositIsHeld)}
        severity={txError.view.severity}
        title={txError.title}
        message={txError.message}
        reserveClassName="min-h-0"
      />
    </div>
  );
}
